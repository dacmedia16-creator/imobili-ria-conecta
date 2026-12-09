-- Ensaio do rollback da 20270415120000 (t_7729fdfd) com população representativa.
-- Ordem no runner: 20270328150000 (v1) -> ESTE -> 20270415120000 (v2) -> corretor_contratos_pct_rollback_v2.sql
--   -> rollback -> corretor_contratos_pct_rollback_conferir.sql -> v2 -> v2 (idempotente) -> suíte.
-- Aqui: grava 2 contratos da v1 (formato antigo) e fotografa (md5) as linhas e o texto das 2 funções da v1.
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'teste-contrato-rb', 'Imobiliaria Exemplo RB', 'ativa');
INSERT INTO auth.users (id) VALUES ('c0000000-0000-4000-8000-000000000001'), ('c0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-000000000003');
INSERT INTO public.profiles (id, nome, ativo, organization_id) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'Pessoa RB1', true, 'c0000000-0000-4000-8000-0000000000c0'),
  ('c0000000-0000-4000-8000-000000000002', 'Pessoa RB2', true, 'c0000000-0000-4000-8000-0000000000c0'),
  ('c0000000-0000-4000-8000-000000000003', 'Pessoa RB3', true, 'c0000000-0000-4000-8000-0000000000c0');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000001', true),
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000002', true),
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000003', true);
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) VALUES
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000001', DATE '2026-01-10', 12),
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000002', DATE '2025-05-05', 24);
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE rb_controle AS
  SELECT (SELECT md5(string_agg(format('%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses), ';'
                                ORDER BY organization_id, user_id))
            FROM public.corretor_contratos) AS linhas_v1,
         (SELECT count(*) FROM public.corretor_contratos) AS contratos,
         (SELECT md5(pg_get_functiondef('public.contratos_corretores_listar(date,date,uuid,boolean)'::regprocedure)))
           AS fn_listar,
         (SELECT md5(pg_get_functiondef('public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)))
           AS fn_salvar,
         (SELECT md5(string_agg(format('%s|%s|%s', a.attname, a.attnotnull, format_type(a.atttypid, a.atttypmod)), ';'
                                ORDER BY a.attnum))
            FROM pg_attribute a WHERE a.attrelid = 'public.corretor_contratos'::regclass AND a.attnum > 0
             AND NOT a.attisdropped) AS colunas,
         (SELECT md5(string_agg(c.conname || '|' || pg_get_constraintdef(c.oid), ';' ORDER BY c.conname))
            FROM pg_constraint c WHERE c.conrelid = 'public.corretor_contratos'::regclass) AS regras,
         (SELECT count(*) FROM public.organizations) AS orgs,
         (SELECT count(*) FROM public.profiles) AS perfis,
         (SELECT count(*) FROM public.organization_members) AS membros,
         (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) AS funcoes_public;
DO $$ BEGIN
  IF (SELECT contratos FROM rb_controle) <> 2 THEN
    RAISE EXCEPTION 'ensaio do rollback: linhas da v1 nao gravadas' USING ERRCODE = 'P0001';
  END IF;
END $$;
