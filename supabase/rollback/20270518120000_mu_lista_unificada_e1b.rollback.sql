-- Rollback de 20270518120000_mu_lista_unificada_e1b.sql (t_311a2e3c). Devolve as políticas de `sales` ao texto de produção
-- (org_isolation FOR ALL restritiva; sales_select / juridico_returned_sale_read / sales_co_leader_principal_read com as funções
-- antigas) e remove só as funções que a E1b criou. Não perde dado (só política e função).
BEGIN;
DROP POLICY IF EXISTS org_isolation_select ON public.sales;
DROP POLICY IF EXISTS org_isolation_insert ON public.sales;
DROP POLICY IF EXISTS org_isolation_update ON public.sales;
DROP POLICY IF EXISTS org_isolation_delete ON public.sales;
DROP POLICY IF EXISTS org_isolation ON public.sales;
CREATE POLICY org_isolation ON public.sales AS RESTRICTIVE FOR ALL TO authenticated
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
ALTER POLICY sales_select ON public.sales USING (
  (id IN (SELECT public.vendas_visiveis_ids()))
  OR ((((SELECT auth.uid()) = corretor_id) OR ((SELECT auth.uid()) = corretor_captador_id) OR ((SELECT auth.uid()) = corretor_vendedor_id))
      AND (SELECT public.is_active_user((SELECT auth.uid())))));
ALTER POLICY juridico_returned_sale_read ON public.sales USING (id IN (SELECT public.vendas_juridico_certidao_ids()));
ALTER POLICY sales_co_leader_principal_read ON public.sales USING (id IN (SELECT public.vendas_coleader_leitura_ids()));
DROP FUNCTION IF EXISTS public.mu_vendas_coleader_leitura_ids();
DROP FUNCTION IF EXISTS public.mu_vendas_juridico_certidao_ids();
DROP FUNCTION IF EXISTS public.mu_vendas_visiveis_ids();
DROP FUNCTION IF EXISTS public.mu_papel_na_org(uuid, public.app_role[]);
DROP FUNCTION IF EXISTS public.mu_ativo_na_org(uuid);
COMMIT;
