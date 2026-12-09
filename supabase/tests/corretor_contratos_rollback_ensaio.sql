-- Ensaio do rollback da 20270328150000 (t_61daf1dc) COM dados: grava 1 contrato fictício e 1 auditoria antes
-- do rollback e guarda contagens de controle. Roda pelo runner do kit, dentro da transação desfeita.
-- Ordem no runner: migration -> ESTE -> rollback -> corretor_contratos_rollback_conferir.sql -> migration -> migration.
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'teste-contrato-rb', 'Imobiliaria Exemplo RB', 'ativa');
INSERT INTO auth.users (id) VALUES ('c0000000-0000-4000-8000-000000000001');
INSERT INTO public.profiles (id, nome, ativo, organization_id)
  VALUES ('c0000000-0000-4000-8000-000000000001', 'Pessoa RB', true, 'c0000000-0000-4000-8000-0000000000c0');
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000001', true);
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000001', DATE '2026-01-10', 12);
INSERT INTO public.activity_logs (organization_id, autor_id, acao, payload)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', NULL, 'corretor_contrato_salvo', '{"ensaio": true}');
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE rb_controle AS
  SELECT (SELECT count(*) FROM public.corretor_contratos) AS contratos,
         (SELECT count(*) FROM public.organizations) AS orgs,
         (SELECT count(*) FROM public.profiles) AS perfis,
         (SELECT count(*) FROM public.organization_members) AS membros,
         (SELECT count(*) FROM public.activity_logs) AS logs,
         (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) AS funcoes_public,
         (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace) AS objetos_public;
DO $$ BEGIN
  IF (SELECT contratos FROM rb_controle) <> 1 THEN
    RAISE EXCEPTION 'ensaio do rollback: linha de contrato nao gravada' USING ERRCODE = 'P0001';
  END IF;
END $$;
