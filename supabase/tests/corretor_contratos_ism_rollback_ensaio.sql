-- Ensaio do rollback da 20270415120000 (t_070d6985) com população representativa, ANTES da migration.
-- Ordem no runner: v1 (20270328150000) -> v2 (20270328160000) -> ESTE -> 20270415120000
--   -> corretor_contratos_ism_rollback_linhas.sql -> rollback -> corretor_contratos_ism_rollback_conferir.sql
--   -> 20270415120000 -> 20270415120000 (idempotente) -> suíte.
-- Aqui: grava 3 contratos no formato da v2 (data+meses; só percentual; data+meses+percentual+prazo final) e
-- fotografa (md5) as linhas, o texto de contrato_corretor_salvar e as regras da tabela.
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'teste-ism-rb', 'Imobiliaria Exemplo RB', 'ativa');
INSERT INTO auth.users (id) VALUES ('c0000000-0000-4000-8000-000000000001'), ('c0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-000000000003'), ('c0000000-0000-4000-8000-000000000004'),
  ('c0000000-0000-4000-8000-000000000005');
INSERT INTO public.profiles (id, nome, ativo, organization_id)
  SELECT u, 'Pessoa RB' || right(u::text, 1), true, 'c0000000-0000-4000-8000-0000000000c0'
    FROM unnest(ARRAY['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002',
                      'c0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000004',
                      'c0000000-0000-4000-8000-000000000005']::uuid[]) u;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT 'c0000000-0000-4000-8000-0000000000c0', u, true
    FROM unnest(ARRAY['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002',
                      'c0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000004',
                      'c0000000-0000-4000-8000-000000000005']::uuid[]) u;
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final) VALUES
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000001', DATE '2026-01-10', 12, NULL, NULL),
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000002', NULL, NULL, 45, NULL),
  ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000003', DATE '2025-05-05', 24, 70, DATE '2027-05-05');
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE ism_controle AS
  SELECT (SELECT md5(string_agg(format('%s|%s|%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses,
                                       percentual, prazo_final), ';' ORDER BY organization_id, user_id))
            FROM public.corretor_contratos) AS linhas_v2,
         (SELECT count(*) FROM public.corretor_contratos) AS contratos,
         (SELECT md5(pg_get_functiondef('public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)))
           AS fn_salvar,
         (SELECT md5(pg_get_functiondef('public.contratos_corretores_listar(date,date,uuid,boolean)'::regprocedure)))
           AS fn_listar,
         (SELECT md5(pg_get_functiondef('public.contrato_corretor_percentual_salvar(uuid,smallint,date)'::regprocedure)))
           AS fn_pct,
         (SELECT md5(string_agg(format('%s|%s|%s', a.attname, a.attnotnull, format_type(a.atttypid, a.atttypmod)), ';'
                                ORDER BY a.attnum))
            FROM pg_attribute a WHERE a.attrelid = 'public.corretor_contratos'::regclass AND a.attnum > 0
             AND NOT a.attisdropped) AS colunas,
         (SELECT md5(string_agg(c.conname || '|' || pg_get_constraintdef(c.oid), ';' ORDER BY c.conname))
            FROM pg_constraint c WHERE c.conrelid = 'public.corretor_contratos'::regclass) AS regras,
         (SELECT md5(coalesce(array_to_string(p.proacl, ','), '') || '|' || coalesce(array_to_string(p.proconfig, ','), '')
                     || '|' || p.prosecdef::text || '|' || p.provolatile::text)
            FROM pg_proc p WHERE p.oid = 'public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure) AS atrib_salvar,
         (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) AS funcoes_public,
         (SELECT count(*) FROM public.profiles) AS perfis;
DO $$ BEGIN
  IF (SELECT contratos FROM ism_controle) < 3 THEN
    RAISE EXCEPTION 'ensaio do rollback: linhas da v2 nao gravadas' USING ERRCODE = 'P0001';
  END IF;
END $$;
