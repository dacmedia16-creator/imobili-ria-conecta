-- Reversão da 20270110130000_ligacao_automatica_anuncio (t_e697af31).
--
-- Emergência (só parar de ligar, sem mexer em nada mais) — basta isto:
--   ALTER TABLE public.remax_site_runs DISABLE TRIGGER zz_remax_site_runs_auto_ligar;
--   ALTER TABLE public.remax_xml_runs DISABLE TRIGGER zz_remax_xml_runs_auto_ligar;
--   ALTER TABLE public.exclusive_captures DISABLE TRIGGER zz_exclusive_captures_auto_ligar;
--   ALTER TABLE public.exclusive_captures DISABLE TRIGGER zz_exclusive_captures_auto_ligar_ins;
--
-- Reversão completa (abaixo): desliga os gatilhos, APAGA os vínculos com origem automática (ativos e desfeitos,
-- inclusive os que o captador manteve sem desfazer — conferir antes com
-- "SELECT count(*) FROM exclusive_listing_links WHERE origem='automatica' AND status='ativo'") e os avisos
-- 'anuncio_ligado_auto', e volta as funções/colunas ao estado anterior. O histórico da captação
-- (exclusive_history 'anuncio_ligado_auto'/'anuncio_auto_desfeito') fica como registro do que aconteceu.
-- Vínculos manuais não são tocados. Atenção: reaplicar a migration depois desta reversão pode religar pares que
-- tinham sido desfeitos (o registro do Desfazer é apagado aqui).
BEGIN;

DROP TRIGGER IF EXISTS zz_remax_site_runs_auto_ligar ON public.remax_site_runs;
DROP TRIGGER IF EXISTS zz_remax_xml_runs_auto_ligar ON public.remax_xml_runs;
DROP TRIGGER IF EXISTS zz_exclusive_captures_auto_ligar ON public.exclusive_captures;
DROP TRIGGER IF EXISTS zz_exclusive_captures_auto_ligar_ins ON public.exclusive_captures;

DELETE FROM public.exclusive_listing_links WHERE origem = 'automatica';
DELETE FROM public.notifications WHERE tipo = 'anuncio_ligado_auto';

DROP FUNCTION IF EXISTS public.remax_auto_ligar_trg();
DROP FUNCTION IF EXISTS public.remax_auto_ligar(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.remax_auto_candidatos(uuid, uuid);
DROP FUNCTION IF EXISTS public.exclusive_listing_auto_desfazer(uuid);

-- exclusive_listing_context: versão anterior (sem 'origem'), idêntica à de produção antes desta migration.
CREATE OR REPLACE FUNCTION public.exclusive_listing_context(_capture uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _prefix text; _link jsonb; _sug jsonb; _latest date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _capture;
  IF NOT FOUND OR NOT public.exclusive_can_view(_capture, auth.uid()) THEN
    RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '42501';
  END IF;
  SELECT remax_id INTO _prefix FROM public.profiles WHERE id = _c.captor_id AND organization_id = _c.organization_id;
  SELECT to_jsonb(x) INTO _link FROM (
    SELECT l.id, l.listing_code, l.status, l.outro_id, l.linked_at, l.decided_at,
           (SELECT nome FROM public.profiles WHERE id = l.linked_by) AS linked_by_nome,
           (SELECT nome FROM public.profiles WHERE id = l.decided_by) AS decided_by_nome,
           public.exclusive_listing_seen(l.organization_id, l.code_key) AS seen
      FROM public.exclusive_listing_links l
     WHERE l.capture_id = _capture
     ORDER BY (l.status IN ('ativo', 'aguardando_gestor')) DESC, coalesce(l.decided_at, l.linked_at) DESC
     LIMIT 1) x;
  SELECT max(collected_on) INTO _latest FROM public.portal_listing_snapshots WHERE organization_id = _c.organization_id;
  IF _prefix IS NOT NULL AND _latest IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(x ORDER BY x.views DESC NULLS LAST, x.code), '[]') INTO _sug FROM (
      SELECT min(s.listing_code) AS code, jsonb_agg(DISTINCT s.portal) AS portals,
             sum(s.views) FILTER (WHERE s.error IS NULL) AS views
        FROM public.portal_listing_snapshots s
       WHERE s.organization_id = _c.organization_id AND s.collected_on = _latest AND s.remax_id = _prefix
         AND NOT EXISTS (SELECT 1 FROM public.exclusive_listing_links l
                          WHERE l.organization_id = s.organization_id AND l.code_key = public.portal_code_key(s.listing_code)
                            AND l.status IN ('ativo', 'aguardando_gestor'))
       GROUP BY public.portal_code_key(s.listing_code)
       LIMIT 30) x;
  END IF;
  RETURN jsonb_build_object('prefix', _prefix, 'link', _link, 'suggestions', coalesce(_sug, '[]'::jsonb),
    'latest_collection', _latest, 'next_monday', public.exclusive_proxima_segunda(),
    'can_link', _c.status = 'aprovada' AND _c.archived_at IS NULL,
    'is_manager', public.exclusive_is_manager(_capture, auth.uid()));
END $function$;

-- remax_valor: versão anterior (dá erro em formatos como '9.999,999,99').
CREATE OR REPLACE FUNCTION public.remax_valor(_t text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN v ~ ',' THEN nullif(replace(replace(v, '.', ''), ',', '.'), '')::numeric
              WHEN v ~ '^[0-9]+$' THEN v::numeric
              WHEN v ~ '^[0-9]{1,3}(\.[0-9]{3})+$' THEN replace(v, '.', '')::numeric
              WHEN v ~ '^[0-9]+\.[0-9]{1,2}$' THEN v::numeric END
  FROM (SELECT nullif(regexp_replace(coalesce(_t, ''), '[^0-9,.]', '', 'g'), '') v) x
$function$;

DROP INDEX IF EXISTS public.exclusive_listing_links_auto_idx;
ALTER TABLE public.exclusive_listing_links
  DROP CONSTRAINT IF EXISTS exclusive_listing_links_origem_check,
  DROP CONSTRAINT IF EXISTS exclusive_listing_links_regra_check,
  DROP CONSTRAINT IF EXISTS exclusive_listing_links_fonte_check,
  DROP COLUMN IF EXISTS origem,
  DROP COLUMN IF EXISTS regra,
  DROP COLUMN IF EXISTS fonte;

COMMIT;
