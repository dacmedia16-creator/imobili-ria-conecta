-- Prova do rollback (t_0d1e3876), parte 2: depois de aplicar a migration e o rollback, o estado é IGUAL ao
-- fotografado em entrar_como_politica_estado_antes.sql (metadados + md5 das linhas de sessões, ações e
-- auth.sessions). Rodado com e sem o legado (sessão de 40 min com Auth, alvo duplicado, pending, ended). TOTAL = 4.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

CREATE TEMP TABLE ecp_estado_depois AS
SELECT 'col:' || column_name AS chave,
       data_type || '|' || is_nullable || '|' || coalesce(column_default, '') AS valor
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'operational_impersonation_sessions'
UNION ALL
SELECT 'con:' || conname, md5(pg_get_constraintdef(oid))
  FROM pg_constraint WHERE conrelid = 'public.operational_impersonation_sessions'::regclass
UNION ALL
SELECT 'idx:' || c.relname, md5(pg_get_indexdef(c.oid))
  FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
 WHERE i.indrelid = 'public.operational_impersonation_sessions'::regclass
UNION ALL
SELECT 'trg:' || tgname, md5(pg_get_triggerdef(oid))
  FROM pg_trigger WHERE tgrelid = 'public.operational_impersonation_sessions'::regclass AND NOT tgisinternal
UNION ALL
SELECT 'fn:' || p.oid::regprocedure::text,
       md5(pg_get_functiondef(p.oid)) || '|' || pg_get_userbyid(p.proowner) || '|' || coalesce(p.proacl::text, '')
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'impersonation%'
UNION ALL
SELECT 'cron:' || jobname, schedule || '|' || command FROM cron.job
UNION ALL
SELECT 'grant:' || grantee || ':' || table_name || ':' || privilege_type, 'x'
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name LIKE 'operational_impersonation%'
UNION ALL
SELECT 'linhas:status:' || status, count(*)::text FROM public.operational_impersonation_sessions GROUP BY status
UNION ALL
SELECT 'linhas:auth.sessions', count(*)::text FROM auth.sessions
UNION ALL
SELECT 'linhas:md5:sessoes', md5(coalesce(string_agg(id::text || '|' || status || '|' || coalesce(ended_at::text, '-')
         || '|' || coalesce(started_at::text, '-') || '|' || coalesce(auth_session_id::text, '-'), ',' ORDER BY id), ''))
  FROM public.operational_impersonation_sessions
UNION ALL
SELECT 'linhas:md5:acoes', md5(coalesce(string_agg(id::text || '|' || impersonation_session_id::text, ',' ORDER BY id), ''))
  FROM public.operational_impersonation_actions
UNION ALL
SELECT 'linhas:md5:auth.sessions', md5(coalesce(string_agg(id::text, ',' ORDER BY id), '')) FROM auth.sessions;

SELECT pg_temp.ok((SELECT count(*) FROM ecp_estado_antes) > 10, 'rollback: fotografia do antes nao vazia');
SELECT pg_temp.ok(NOT EXISTS (SELECT chave, valor FROM ecp_estado_antes EXCEPT SELECT chave, valor FROM ecp_estado_depois)
  AND NOT EXISTS (SELECT chave, valor FROM ecp_estado_depois EXCEPT SELECT chave, valor FROM ecp_estado_antes),
  'rollback: estado depois = estado antes (colunas, CHECKs, indices, gatilhos, funcoes, cron, grants, linhas)');
SELECT pg_temp.ok(md5(pg_get_functiondef('public.impersonation_actor_plataforma()'::regprocedure)) = 'adbb97ed68c487824107b3b45fc66de4',
  'rollback: gatilho do ator volta ao md5 de producao');
SELECT pg_temp.ok(to_regprocedure('public.impersonation_pode_entrar(uuid,uuid)') IS NULL
  AND to_regprocedure('public.impersonation_expirar()') IS NULL
  AND to_regprocedure('public.impersonation_auditoria_ler()') IS NULL
  AND NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'impersonation-expirar'),
  'rollback: funcoes novas e cron removidos');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
