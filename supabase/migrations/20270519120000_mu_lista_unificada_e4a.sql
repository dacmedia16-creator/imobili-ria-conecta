-- ADM MAX — Lista de Vendas Multiunidade, fatia E4a — cartão t_f3f0d643 (tópico 6238) — aprovada por Denis em 17/12/2026.
-- Spec: fabrica-specs/t_84eebb81/SPEC.md §4 D8, §6 "Critério E4a", §7. SÓ BANCO, DESLIGADO: sem tela (sininho é a E4b).
-- Mesma chave da E1a (mu_lista_unificada), sem 2ª chave: ligar/desligar a lista liga/desliga o sininho junto.
-- `notifications`: org_isolation (restritiva, FOR ALL, imobiliária da sessão) é desdobrada em 4 restritivas.
--   SELECT  -> imobiliárias da chave (mu_orgs_visiveis('vendas')): chave desligada = só a da sessão (idêntico a hoje).
--   INSERT/UPDATE/DELETE -> corpo idêntico ao de hoje (imobiliária da sessão).
-- As permissivas (notif_self SELECT = só o aviso do próprio usuário; notif_insert; notif_update_self) NÃO mudam: aviso de
-- outra pessoa nunca aparece. Não perde dado, só política. Depende da E1a (mu_orgs_visiveis).
-- Desfazer: supabase/rollback/20270519120000_mu_lista_unificada_e4a.rollback.sql
BEGIN;
DROP POLICY IF EXISTS org_isolation ON public.notifications;
DROP POLICY IF EXISTS org_isolation_select ON public.notifications;
DROP POLICY IF EXISTS org_isolation_insert ON public.notifications;
DROP POLICY IF EXISTS org_isolation_update ON public.notifications;
DROP POLICY IF EXISTS org_isolation_delete ON public.notifications;
CREATE POLICY org_isolation_select ON public.notifications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (organization_id = ANY ((SELECT public.mu_orgs_visiveis('vendas'))::uuid[]));
CREATE POLICY org_isolation_insert ON public.notifications AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY org_isolation_update ON public.notifications AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY org_isolation_delete ON public.notifications AS RESTRICTIVE FOR DELETE TO authenticated
  USING (organization_id = (SELECT public.current_org_id()));
COMMIT;
