-- "Finalizar captação" com motivo obrigatório (Denis 29/11/2026, tópico 6238, t_bea96dd2). RASCUNHO: aplicar só
-- com "pode publicar" de Denis.
--
-- Motivos (lista fechada): venda_fora (Venda feita fora do sistema), fim_exclusividade (Fim da exclusividade),
-- cancelada (Captação cancelada: proprietário desistiu ou cancelou), outros (exige descrição curta, 3 a 200 letras).
-- Quem pode (decisão de Denis 29/11): corretor dono da captação (captor_id) ou gestor/TL líder/admin da
-- imobiliária (exclusive_is_manager), sempre dentro da organização atual (exclusive_can_view). Outra imobiliária: não.
-- Só captação 'aprovada', não arquivada, não finalizada e não vendida pelo sistema (essa já se encerra sozinha, #439).
--
-- Efeito: finalizar grava motivo/descrição/quem/quando E marca archived_at/archived_by. Todas as cobranças já
-- ignoram a arquivada (Minha carreira, 1:1, painel do gestor, Reunião de 45 dias, avisos automáticos, farol), então
-- a finalizada sai de todas sem mexer nelas. Nenhuma ação do plano é apagada nem marcada como feita.
-- Igual à arquivada, ela também sai do mapa, das oportunidades e da distribuição de leads pelo código do anúncio
-- (essas rotinas filtram archived_at). Aplicar ANTES do deploy do front (o NOTIFY recarrega o PostgREST).
-- Reabrir (mesmas pessoas) limpa as duas marcas: volta a cobrar. "Desarquivar" recusa a finalizada (use Reabrir).
-- "Arquivar" continua igual. minhas_captacoes passa a devolver as finalizadas com status 'finalizada' + motivo.
-- Histórico: exclusive_history 'finalizada' (detail = rótulo do motivo [+ ": descrição"]) e 'reaberta'.
-- Rollback: supabase/rollback/20270112120000_captacao_finalizar_motivo.rollback.sql
BEGIN;

ALTER TABLE public.exclusive_captures
  ADD COLUMN IF NOT EXISTS finalizada_motivo text,
  ADD COLUMN IF NOT EXISTS finalizada_descricao text,
  ADD COLUMN IF NOT EXISTS finalizada_at timestamptz,
  ADD COLUMN IF NOT EXISTS finalizada_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.exclusive_captures DROP CONSTRAINT IF EXISTS exclusive_captures_finalizada_check;
ALTER TABLE public.exclusive_captures
  ADD CONSTRAINT exclusive_captures_finalizada_check CHECK (
    (finalizada_at IS NULL AND finalizada_motivo IS NULL AND finalizada_descricao IS NULL AND finalizada_by IS NULL)
    OR (finalizada_at IS NOT NULL AND finalizada_by IS NOT NULL AND archived_at IS NOT NULL
        AND finalizada_motivo IN ('venda_fora', 'fim_exclusividade', 'cancelada', 'outros')
        -- descrição só em "Outros" (obrigatória lá)
        AND ((finalizada_motivo = 'outros' AND char_length(finalizada_descricao) BETWEEN 3 AND 200)
             OR (finalizada_motivo <> 'outros' AND finalizada_descricao IS NULL))));

CREATE OR REPLACE FUNCTION public.exclusive_finalizar_rotulo(_motivo text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE _motivo
    WHEN 'venda_fora' THEN 'Venda feita fora do sistema'
    WHEN 'fim_exclusividade' THEN 'Fim da exclusividade'
    WHEN 'cancelada' THEN 'Captação cancelada (proprietário desistiu ou cancelou)'
    WHEN 'outros' THEN 'Outros' END
$function$;

CREATE OR REPLACE FUNCTION public.exclusive_finalizar(_id uuid, _motivo text, _descricao text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _c public.exclusive_captures%ROWTYPE;
  _d text := nullif(btrim(regexp_replace(coalesce(_descricao, ''), '[[:space:] ]+', ' ', 'g')), '');
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  -- exclusive_can_view já confere organização atual, usuário ativo e módulo ligado.
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, _me) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF _c.captor_id <> _me AND NOT public.exclusive_is_manager(_id, _me) THEN
    RAISE EXCEPTION 'Só o corretor da captação ou o gestor/administrador pode finalizar' USING ERRCODE = '42501';
  END IF;
  IF public.exclusive_finalizar_rotulo(_motivo) IS NULL THEN RAISE EXCEPTION 'Escolha o motivo da finalização'; END IF;
  IF _motivo <> 'outros' THEN _d := NULL;  -- descrição só vale em "Outros"
  ELSIF _d IS NULL OR char_length(_d) < 3 OR _d !~ '[[:alnum:]]' THEN
    RAISE EXCEPTION 'Em "Outros", descreva o motivo (mínimo 3 letras)';
  ELSIF char_length(_d) > 200 THEN RAISE EXCEPTION 'Descrição muito longa (máximo 200 letras)';
  END IF;
  IF _c.finalizada_at IS NOT NULL THEN RAISE EXCEPTION 'Captação já finalizada'; END IF;
  IF _c.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Captação arquivada: desarquive antes de finalizar'; END IF;
  IF _c.status <> 'aprovada' THEN RAISE EXCEPTION 'Só captação aprovada pode ser finalizada'; END IF;
  IF public.exclusive_captacao_vendida(_id) THEN
    RAISE EXCEPTION 'Captação já encerrada pela venda no sistema';
  END IF;
  UPDATE public.exclusive_captures
     SET finalizada_motivo = _motivo, finalizada_descricao = _d, finalizada_at = now(), finalizada_by = _me,
         archived_at = now(), archived_by = _me, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.exclusive_history(capture_id, actor_id, action, detail)
  VALUES (_id, _me, 'finalizada', public.exclusive_finalizar_rotulo(_motivo) || coalesce(': ' || _d, ''));
END $function$;

CREATE OR REPLACE FUNCTION public.exclusive_reabrir(_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _c public.exclusive_captures%ROWTYPE;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, _me) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF _c.captor_id <> _me AND NOT public.exclusive_is_manager(_id, _me) THEN
    RAISE EXCEPTION 'Só o corretor da captação ou o gestor/administrador pode reabrir' USING ERRCODE = '42501';
  END IF;
  IF _c.finalizada_at IS NULL THEN RAISE EXCEPTION 'Captação não está finalizada'; END IF;
  UPDATE public.exclusive_captures
     SET finalizada_motivo = NULL, finalizada_descricao = NULL, finalizada_at = NULL, finalizada_by = NULL,
         archived_at = NULL, archived_by = NULL, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.exclusive_history(capture_id, actor_id, action, detail)
  VALUES (_id, _me, 'reaberta', 'Estava finalizada: ' || public.exclusive_finalizar_rotulo(_c.finalizada_motivo));
END $function$;

REVOKE ALL ON FUNCTION public.exclusive_finalizar_rotulo(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_finalizar_rotulo(text) TO service_role;
REVOKE ALL ON FUNCTION public.exclusive_finalizar(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_finalizar(uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.exclusive_reabrir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_reabrir(uuid) TO authenticated, service_role;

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
    -- t_bea96dd2: finalizada só volta por "Reabrir" (limpa o motivo junto).
    IF _c.finalizada_at IS NOT NULL THEN RAISE EXCEPTION 'Captação finalizada: use Reabrir captação'; END IF;
    UPDATE public.exclusive_captures SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = _id;
  ELSE RAISE EXCEPTION 'Ação inválida'; END IF;
  INSERT INTO public.exclusive_history(capture_id, actor_id, action) VALUES (_id, auth.uid(), _action);
END $function$;

-- Tipo de retorno muda (2 colunas novas): DROP + CREATE. Nenhum objeto depende da função.
DROP FUNCTION IF EXISTS public.minhas_captacoes(integer, integer);
CREATE OR REPLACE FUNCTION public.minhas_captacoes(_dias integer DEFAULT 30, _min_views integer DEFAULT 50)
 RETURNS TABLE(capture_id uuid, imovel text, status text, listing_code text, coletado_em date, views integer, contacts integer, parado boolean, vence_em date, dias_restantes integer, finalizada_motivo text, finalizada_descricao text)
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
      -- t_bea96dd2: finalizada aparece como 'finalizada' (com motivo), sem 'parado' e sem vencimento.
      -- Vendida pelo sistema tem prioridade (venda ligada depois da finalização).
      CASE WHEN c.status = 'aprovada' AND public.exclusive_captacao_vendida(c.id) THEN 'vendida'
           WHEN c.finalizada_at IS NOT NULL THEN 'finalizada' ELSE c.status END AS status,
      c.form_data, c.signed_on, c.finalizada_motivo, c.finalizada_descricao,
      nullif(concat_ws(' — ', nullif(btrim(c.form_data->'imovel'->>'tipo_imovel'), ''),
        nullif(btrim(c.form_data->'imovel'->>'bairro'), '')), '') AS imovel
      FROM public.exclusive_captures c
     WHERE c.captor_id = _me AND c.organization_id = public.current_org_id()
       AND (c.archived_at IS NULL OR c.finalizada_at IS NOT NULL) AND c.discarded_at IS NULL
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
         CASE WHEN caps.status IN ('vendida', 'finalizada') OR tot.v IS NULL OR tot.ct IS NULL THEN NULL
              ELSE (tot.v < _mv AND tot.ct = 0) END,
         venc.fim, (venc.fim - _hoje), caps.finalizada_motivo, caps.finalizada_descricao
    FROM caps
    LEFT JOIN lk ON lk.capture_id = caps.id
    LEFT JOIN tot ON tot.capture_id = caps.id
    LEFT JOIN LATERAL (
      -- t_b7ee343b: prazo vazio ('') dava erro 22P02 na lista inteira; o CASE garante a regex antes do ::int.
      SELECT caps.signed_on + pz.n AS fim
        FROM (SELECT CASE WHEN coalesce(caps.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^[0-9]{1,4}$'
                          THEN (caps.form_data->'condicoes'->>'prazo_dias_numero')::int END AS n) pz
       WHERE caps.status = 'aprovada' AND caps.signed_on IS NOT NULL AND pz.n > 0) venc ON true
   ORDER BY (caps.status = 'aprovada') DESC, (caps.status IN ('vendida', 'finalizada')), venc.fim NULLS LAST, caps.imovel;
END $function$;

REVOKE ALL ON FUNCTION public.minhas_captacoes(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.minhas_captacoes(integer, integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
