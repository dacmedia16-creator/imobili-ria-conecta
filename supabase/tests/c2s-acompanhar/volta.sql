-- t_0602913e: roda DEPOIS do rollback e ANTES de reaplicar a migration (ensaio aplica → reverte → aplica).
INSERT INTO ensaio SELECT 'rollback: corpos de produção de volta (md5)',
  md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) = (SELECT receber FROM foto_antes)
  AND md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) = (SELECT painel FROM foto_antes);
INSERT INTO ensaio SELECT 'rollback: política leads_read de volta',
  (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy WHERE polrelid = 'public.leads'::regclass AND polname = 'leads_read')
    = (SELECT pol FROM foto_antes);
INSERT INTO ensaio SELECT 'rollback: funções novas removidas e ACL das antigas igual',
  NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN
     ('lead_c2s_atualizar', 'lead_c2s_formato_contar', 'lead_c2s_seller_vazio', 'lead_c2s_acompanhar_configurar', 'lead_c2s_sem_dono_limpar'))
  AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgname = 'lead_c2s_sem_dono_limpar')
  AND (SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), ',' ORDER BY p.oid::regprocedure::text)
         FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'lead%') = (SELECT acl_funcoes FROM foto_antes);
INSERT INTO ensaio SELECT 'rollback: parte 1 não apaga colunas nem tabelas',
  EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'c2s_sem_dono')
  AND to_regclass('public.lead_c2s_formato') IS NOT NULL AND to_regclass('public.lead_c2s_acompanhar_log') IS NOT NULL;
-- Devolução do revisor: lead que ficou no bolsão antes do rollback consegue ganhar dono depois dele (sem 23514 órfão),
-- Depois o fixture é apagado para não entrar na suíte.
DO $d$
BEGIN
  UPDATE public.leads SET responsavel_id = 'c2c2c2c2-0000-4000-8000-000000000002' WHERE id = 'c2c2c2c2-0000-4000-8000-000000000003';
  INSERT INTO ensaio VALUES ('rollback: lead que estava no bolsão aceita dono depois dele (sem CHECK órfã)',
    NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'leads_c2s_sem_dono_check' AND conrelid = 'public.leads'::regclass)
    AND (SELECT responsavel_id IS NOT NULL FROM public.leads WHERE id = 'c2c2c2c2-0000-4000-8000-000000000003'));
EXCEPTION WHEN check_violation THEN
  INSERT INTO ensaio VALUES ('rollback: lead que estava no bolsão aceita dono depois dele (sem CHECK órfã)', false);
END $d$;
SET LOCAL session_replication_role = replica;
DELETE FROM public.leads WHERE id = 'c2c2c2c2-0000-4000-8000-000000000003';
DELETE FROM public.organization_members WHERE user_id = 'c2c2c2c2-0000-4000-8000-000000000002';
DELETE FROM public.profiles WHERE id = 'c2c2c2c2-0000-4000-8000-000000000002';
DELETE FROM auth.users WHERE id = 'c2c2c2c2-0000-4000-8000-000000000002';
DELETE FROM public.organizations WHERE id = 'c2c2c2c2-0000-4000-8000-000000000001';
SET LOCAL session_replication_role = origin;
