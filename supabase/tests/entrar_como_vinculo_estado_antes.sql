-- Prova do rollback da F2b (t_aa17eb0f), parte 1: fotografa o estado ANTES da 20270413120000 (com F1+F2).
-- Só metadados, contagens e md5 (nenhuma linha de dado pessoal). Ordem no runner:
--   [montagem -> legado] -> F1 -> F2 -> ESTE arquivo -> F2b -> [população] -> rollback F2b -> comparação.
-- Funções da F1/F2 e o hook entram pelo md5 de pg_get_functiondef (fingerprint) + dono + ACL + atributos.
-- As linhas de sessão criadas DEPOIS da fotografia (população com a F2b) ficam fora: o rollback não as apaga
-- (são linhas normais da F1); as anteriores têm de continuar iguais.
CREATE TEMP TABLE ecv_corte AS
SELECT (SELECT coalesce(array_agg(id), '{}'::uuid[]) FROM public.operational_impersonation_sessions) AS sessoes;
CREATE FUNCTION pg_temp.ecv_estado() RETURNS TABLE (chave text, valor text) LANGUAGE sql AS $$
SELECT 'fn:' || p.oid::regprocedure::text,
       md5(pg_get_functiondef(p.oid)) || '|' || pg_get_userbyid(p.proowner) || '|' || coalesce(p.proacl::text, '')
       || '|' || coalesce(p.proconfig::text, '') || '|' || p.provolatile::text || '|' || p.prosecdef::text
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND (p.proname IN ('audit_operational_impersonation_action', 'login_so_google_hook', 'user_org', 'is_lead_of')
        OR p.proname LIKE 'impersonation%')
UNION ALL
SELECT 'trg:' || (SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = tgrelid) || ':' || tgname, md5(pg_get_triggerdef(oid)) || '|' || tgenabled::text
  FROM pg_trigger
 WHERE NOT tgisinternal
   AND tgrelid IN ('auth.users'::regclass, 'auth.sessions'::regclass, 'public.profiles'::regclass,
                   'public.user_roles'::regclass, 'public.operational_impersonation_sessions'::regclass,
                   'public.operational_impersonation_actions'::regclass)
UNION ALL
SELECT 'col:' || table_name || ':' || column_name, data_type || '|' || is_nullable || '|' || coalesce(column_default, '')
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name LIKE 'operational_impersonation%'
UNION ALL
SELECT 'con:' || conrelid::regclass::text || ':' || conname, md5(pg_get_constraintdef(oid))
  FROM pg_constraint
 WHERE conrelid IN ('public.operational_impersonation_sessions'::regclass, 'public.operational_impersonation_actions'::regclass)
UNION ALL
SELECT 'idx:' || c.relname, md5(pg_get_indexdef(c.oid))
  FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
 WHERE i.indrelid IN ('public.operational_impersonation_sessions'::regclass, 'public.operational_impersonation_actions'::regclass)
UNION ALL
SELECT 'rel:' || c.oid::regclass::text, c.relkind::text
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'operational_impersonation%'
UNION ALL
SELECT 'grant:' || grantee || ':' || table_name || ':' || privilege_type, 'x'
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name LIKE 'operational_impersonation%'
UNION ALL
SELECT 'cron:' || jobname, md5(schedule || '|' || command) FROM cron.job WHERE jobname LIKE 'impersonation%'
UNION ALL
SELECT 'linhas:sessoes', md5(coalesce(string_agg(id::text || '|' || status || '|' || coalesce(ended_at::text, '-')
         || '|' || coalesce(auth_session_id::text, '-') || '|' || coalesce(expires_at::text, '-') || '|' || legado::text,
         ',' ORDER BY id), ''))
  FROM public.operational_impersonation_sessions WHERE id IN (SELECT unnest(sessoes) FROM ecv_corte)
UNION ALL
SELECT 'linhas:auth.users', md5(coalesce(string_agg(id::text || '|' || coalesce(email, '') || '|' || coalesce(phone, ''),
         ',' ORDER BY id), '')) FROM auth.users
$$;
CREATE TEMP TABLE ecv_estado_antes AS SELECT * FROM pg_temp.ecv_estado();
-- Sessões Auth que já existiam (legado/plataforma da montagem): o rollback não pode tocá-las.
CREATE TEMP TABLE ecv_auth_antes AS SELECT a.id, md5(a::text) AS m FROM auth.sessions a;
-- O que a população (se houver) cria com a F2b e o estado final esperado depois do rollback (sem população: vazio).
CREATE TEMP TABLE ecv_pop (sessao_id uuid, status_final text, auth_id uuid, auth_existe boolean);
