-- Rollback de 20270519120000_mu_lista_unificada_e4a.sql (t_f3f0d643). Devolve `notifications` ao texto de produção
-- (org_isolation FOR ALL restritiva, imobiliária da sessão). Não perde dado (só política). Não toca a E1a nem a E1b.
BEGIN;
DROP POLICY IF EXISTS org_isolation_select ON public.notifications;
DROP POLICY IF EXISTS org_isolation_insert ON public.notifications;
DROP POLICY IF EXISTS org_isolation_update ON public.notifications;
DROP POLICY IF EXISTS org_isolation_delete ON public.notifications;
DROP POLICY IF EXISTS org_isolation ON public.notifications;
CREATE POLICY org_isolation ON public.notifications AS RESTRICTIVE FOR ALL TO authenticated
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
COMMIT;
