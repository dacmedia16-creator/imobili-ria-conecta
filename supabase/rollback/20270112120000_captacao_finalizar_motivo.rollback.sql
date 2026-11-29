-- Rollback de 20270112120000_captacao_finalizar_motivo (t_bea96dd2): volta exclusive_archive e minhas_captacoes aos corpos de produção de
-- 29/11/2026 (pós #439), remove as 3 funções novas, a regra e as 4 colunas.
-- ATENÇÃO: captação finalizada continua ARQUIVADA (archived_at fica) — o motivo some com as colunas; para
-- guardar, exporte antes: SELECT id, finalizada_motivo, finalizada_descricao, finalizada_at, finalizada_by
--   FROM public.exclusive_captures WHERE finalizada_at IS NOT NULL;
BEGIN;

DROP FUNCTION IF EXISTS public.minhas_captacoes(integer, integer);
CREATE OR REPLACE FUNCTION public.minhas_captacoes(_dias integer DEFAULT 30, _min_views integer DEFAULT 50)
 RETURNS TABLE(capture_id uuid, imovel text, status text, listing_code text, coletado_em date, views integer, contacts integer, parado boolean, vence_em date, dias_restantes integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _d int := greatest(7, least(coalesce(_dias, 30), 90)); _mv int := greatest(0, least(coalesce(_min_views, 50), 100000));
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH caps AS (
    -- t_b7ee343b: vendida aparece como 'vendida' (sem 'parado' e sem vencimento da exclusividade).
    SELECT c.id, c.organization_id,
      CASE WHEN c.status = 'aprovada' AND public.exclusive_captacao_vendida(c.id) THEN 'vendida' ELSE c.status END AS status,
      c.form_data, c.signed_on,
      nullif(concat_ws(' — ', nullif(btrim(c.form_data->'imovel'->>'tipo_imovel'), ''),
        nullif(btrim(c.form_data->'imovel'->>'bairro'), '')), '') AS imovel
      FROM public.exclusive_captures c
     WHERE c.captor_id = _me AND c.organization_id = public.current_org_id()
       AND c.archived_at IS NULL AND c.discarded_at IS NULL
       AND public.exclusive_can_view(c.id, _me)),
  lk AS (
    SELECT DISTINCT ON (l.capture_id) l.capture_id, l.listing_code, l.code_key, l.organization_id
      FROM public.exclusive_listing_links l JOIN caps ON caps.id = l.capture_id
     WHERE l.status IN ('ativo', 'aguardando_gestor') ORDER BY l.capture_id, l.linked_at DESC),
  -- Último snapshot válido de cada portal do anúncio.
  ult AS (
    SELECT DISTINCT ON (lk.capture_id, s.portal) lk.capture_id, s.portal, s.collected_on, s.window_kind,
           s.views, s.contacts
      FROM lk JOIN public.portal_listing_snapshots s
        ON s.organization_id = lk.organization_id AND public.portal_code_key(s.listing_code) = lk.code_key
     WHERE s.error IS NULL
     ORDER BY lk.capture_id, s.portal, s.collected_on DESC),
  -- Números do período por portal: last30 direto; acumulado = atual menos a coleta de _d dias antes.
  per AS (
    SELECT ult.capture_id, ult.collected_on,
      CASE WHEN ult.window_kind = 'last30' AND _d = 30 THEN ult.views
           WHEN ult.window_kind = 'cumulative' AND b.views IS NOT NULL THEN greatest(0, ult.views - b.views) END AS v,
      CASE WHEN ult.window_kind = 'last30' AND _d = 30 THEN ult.contacts
           WHEN ult.window_kind = 'cumulative' AND b.contacts IS NOT NULL THEN greatest(0, ult.contacts - b.contacts) END AS ct
      FROM ult JOIN lk ON lk.capture_id = ult.capture_id
      LEFT JOIN LATERAL (
        SELECT s.views, s.contacts FROM public.portal_listing_snapshots s
         WHERE s.organization_id = lk.organization_id AND public.portal_code_key(s.listing_code) = lk.code_key
           AND s.portal = ult.portal AND s.error IS NULL AND s.window_kind = 'cumulative'
           AND s.collected_on <= ult.collected_on - _d
         ORDER BY s.collected_on DESC LIMIT 1) b ON ult.window_kind = 'cumulative'),
  tot AS (
    SELECT per.capture_id, max(per.collected_on) AS coletado,
      CASE WHEN bool_and(per.v IS NOT NULL) THEN sum(per.v)::int END AS v,
      CASE WHEN bool_and(per.ct IS NOT NULL) THEN sum(per.ct)::int END AS ct
      FROM per GROUP BY per.capture_id)
  SELECT caps.id, caps.imovel, caps.status, lk.listing_code, tot.coletado, tot.v, tot.ct,
         CASE WHEN caps.status = 'vendida' OR tot.v IS NULL OR tot.ct IS NULL THEN NULL
              ELSE (tot.v < _mv AND tot.ct = 0) END,
         venc.fim, (venc.fim - _hoje)
    FROM caps
    LEFT JOIN lk ON lk.capture_id = caps.id
    LEFT JOIN tot ON tot.capture_id = caps.id
    LEFT JOIN LATERAL (
      -- t_b7ee343b: prazo vazio ('') dava erro 22P02 na lista inteira; o CASE garante a regex antes do ::int.
      SELECT caps.signed_on + pz.n AS fim
        FROM (SELECT CASE WHEN coalesce(caps.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^[0-9]{1,4}$'
                          THEN (caps.form_data->'condicoes'->>'prazo_dias_numero')::int END AS n) pz
       WHERE caps.status = 'aprovada' AND caps.signed_on IS NOT NULL AND pz.n > 0) venc ON true
   ORDER BY (caps.status = 'aprovada') DESC, (caps.status = 'vendida'), venc.fim NULLS LAST, caps.imovel;
END $function$;

REVOKE ALL ON FUNCTION public.minhas_captacoes(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.minhas_captacoes(integer, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.exclusive_archive(_id uuid, _action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _contract boolean;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  -- Rascunho manual: o contrato anexado não foi gerado pelo sistema, então ainda pode ser excluído.
  _contract := _c.status <> 'rascunho' OR (NOT _c.manual AND EXISTS (SELECT 1 FROM public.exclusive_documents
    WHERE capture_id = _id AND kind IN ('gerado','assinado')));
  IF _action = 'excluir' THEN
    IF _contract THEN RAISE EXCEPTION 'Captação com contrato gerado não pode ser excluída; use Arquivar'; END IF;
    UPDATE public.exclusive_captures SET discarded_at = now(), discarded_by = auth.uid(), updated_at = now() WHERE id = _id;
  ELSIF _action = 'arquivar' THEN
    IF NOT _contract THEN RAISE EXCEPTION 'Rascunho sem contrato: use Excluir'; END IF;
    IF _c.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Captação já arquivada'; END IF;
    UPDATE public.exclusive_captures SET archived_at = now(), archived_by = auth.uid(), updated_at = now() WHERE id = _id;
  ELSIF _action = 'desarquivar' THEN
    IF _c.archived_at IS NULL THEN RAISE EXCEPTION 'Captação não está arquivada'; END IF;
    UPDATE public.exclusive_captures SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = _id;
  ELSE RAISE EXCEPTION 'Ação inválida'; END IF;
  INSERT INTO public.exclusive_history(capture_id, actor_id, action) VALUES (_id, auth.uid(), _action);
END $function$;

DROP FUNCTION IF EXISTS public.exclusive_finalizar(uuid, text, text);
DROP FUNCTION IF EXISTS public.exclusive_reabrir(uuid);
DROP FUNCTION IF EXISTS public.exclusive_finalizar_rotulo(text);
ALTER TABLE public.exclusive_captures DROP CONSTRAINT IF EXISTS exclusive_captures_finalizada_check;
ALTER TABLE public.exclusive_captures
  DROP COLUMN IF EXISTS finalizada_motivo,
  DROP COLUMN IF EXISTS finalizada_descricao,
  DROP COLUMN IF EXISTS finalizada_at,
  DROP COLUMN IF EXISTS finalizada_by;

NOTIFY pgrst, 'reload schema';

COMMIT;
