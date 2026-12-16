-- t_0602913e: roda DEPOIS da migration e ANTES do rollback (devolução do revisor, item 1).
-- Cria, só no laboratório e fictício, um lead que ficou no bolsão antes do rollback. volta.sql confere que, depois do
-- rollback, dar dono a ele funciona (a CHECK leads_c2s_sem_dono_check não pode ficar órfã) e apaga o fixture.
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations(id, slug, nome, status) VALUES ('c2c2c2c2-0000-4000-8000-000000000001', 'teste-c2s-rb', 'Teste rb', 'ativa');
INSERT INTO auth.users(id, email) VALUES ('c2c2c2c2-0000-4000-8000-000000000002', 'rb@exemplo.invalid');
INSERT INTO public.profiles(id, organization_id, ativo, nome, email)
  VALUES ('c2c2c2c2-0000-4000-8000-000000000002', 'c2c2c2c2-0000-4000-8000-000000000001', true, 'Corretor rb', 'rb@exemplo.invalid');
INSERT INTO public.organization_members(organization_id, user_id, ativo)
  VALUES ('c2c2c2c2-0000-4000-8000-000000000001', 'c2c2c2c2-0000-4000-8000-000000000002', true);
INSERT INTO public.leads(id, organization_id, nome, origem, telefone, etapa, funil, responsavel_id, sem_prazo, c2s_sem_dono)
  VALUES ('c2c2c2c2-0000-4000-8000-000000000003', 'c2c2c2c2-0000-4000-8000-000000000001', 'Controle rollback', 'manual', '1100000009',
          'novo', 'venda', NULL, true, 'bolsao');
SET LOCAL session_replication_role = origin;
