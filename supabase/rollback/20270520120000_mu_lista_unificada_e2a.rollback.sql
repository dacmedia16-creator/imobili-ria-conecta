-- Rollback de 20270520120000_mu_lista_unificada_e2a.sql (t_0df6c0bd). Não perde dado (só funções e índice).
-- Remove a RPC e os auxiliares, tira o índice e devolve mu_orgs_visiveis ao texto da E1a (só vínculo ativo, sem exigir papel).
-- Não toca E1a/E1b/E4a nem has_role/has_any_role/mt_ctx_org/current_org_id.
BEGIN;
DROP FUNCTION IF EXISTS public.vendas_lista_unificada(jsonb, jsonb, uuid);
DROP FUNCTION IF EXISTS public.mu_lider_do_corretor(uuid, uuid);
DROP FUNCTION IF EXISTS public.mu_data_venda(uuid);
DROP INDEX IF EXISTS public.idx_sales_org_updated_id;

CREATE OR REPLACE FUNCTION public.mu_orgs_visiveis(_area text)
 RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ctx uuid := public.current_org_id(); _orgs uuid[];
BEGIN
  IF _area IS DISTINCT FROM 'vendas' OR _uid IS NULL OR public.mt_pc_context_org() IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.mu_lista_unificada l WHERE l.user_id = _uid AND l.area = _area AND l.ligada) THEN
    RETURN CASE WHEN _ctx IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[_ctx] END;
  END IF;
  SELECT coalesce(array_agg(m.organization_id ORDER BY m.organization_id), ARRAY[]::uuid[]) INTO _orgs
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
   WHERE m.user_id = _uid AND m.ativo;
  IF cardinality(_orgs) < 2 THEN
    RETURN CASE WHEN _ctx IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[_ctx] END;
  END IF;
  RETURN _orgs;
END $function$;
REVOKE ALL ON FUNCTION public.mu_orgs_visiveis(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_orgs_visiveis(text) TO authenticated, service_role;
COMMIT;
