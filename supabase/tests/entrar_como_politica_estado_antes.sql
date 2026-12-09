-- Prova do rollback (t_0d1e3876), parte 1: fotografa o estado do banco ANTES da migration.
-- Só metadados e contagens/md5 (nenhuma linha de dado pessoal). Ordem no runner:
--   guarda -> ESTE arquivo -> migration -> rollback -> entrar_como_politica_rollback.sql (compara).
CREATE TEMP TABLE ecp_estado_antes AS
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
-- (sem \echo: o runner do kit v2 recusa linha fora do protocolo)
