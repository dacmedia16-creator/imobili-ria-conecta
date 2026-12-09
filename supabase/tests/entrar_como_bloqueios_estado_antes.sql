-- Prova do rollback da F2 (t_08e59420), parte 1: fotografa o estado ANTES da 20270402120000.
-- Só metadados, contagens e md5 (nenhuma linha de dado pessoal). Ordem no runner:
--   guarda -> [montagem -> legado] -> F1 -> ESTE arquivo -> F2 -> [atividade] -> rollback F2 -> comparação.
-- As linhas de auditoria gravadas DEPOIS da fotografia (atividade com a F2) ficam fora do md5: o rollback
-- não as apaga (só perde a coluna changed_columns), e as linhas anteriores têm de continuar iguais.
CREATE TEMP TABLE ecb_corte AS
SELECT (SELECT coalesce(max(id), 0) FROM public.operational_impersonation_actions) AS max_acao,
       (SELECT coalesce(array_agg(id), '{}'::uuid[]) FROM public.operational_impersonation_sessions) AS sessoes;
-- (sessões criadas depois da fotografia, pela atividade com a F2, ficam fora do md5; as anteriores, iguais)
CREATE FUNCTION pg_temp.ecb_estado() RETURNS TABLE (chave text, valor text) LANGUAGE sql AS $$
SELECT 'fn:' || p.oid::regprocedure::text,
       md5(pg_get_functiondef(p.oid)) || '|' || pg_get_userbyid(p.proowner) || '|' || coalesce(p.proacl::text, '')
       || '|' || coalesce(p.proconfig::text, '') || '|' || p.provolatile::text || '|' || p.prosecdef::text
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND (p.proname IN ('audit_operational_impersonation_action', 'login_so_google_hook')
        OR p.proname LIKE 'impersonation%')
UNION ALL
SELECT 'trg:' || tgrelid::regclass::text || ':' || tgname, md5(pg_get_triggerdef(oid)) || '|' || tgenabled::text
  FROM pg_trigger
 WHERE NOT tgisinternal
   AND (tgrelid IN ('auth.users'::regclass, 'public.profiles'::regclass, 'public.user_roles'::regclass,
                    'public.operational_impersonation_sessions'::regclass,
                    'public.operational_impersonation_actions'::regclass)
        OR tgfoid = 'public.audit_operational_impersonation_action()'::regprocedure)
UNION ALL
SELECT 'col:' || table_name || ':' || column_name, data_type || '|' || is_nullable || '|' || coalesce(column_default, '')
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name LIKE 'operational_impersonation%'
UNION ALL
SELECT 'idx:' || c.relname, md5(pg_get_indexdef(c.oid))
  FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
 WHERE i.indrelid IN ('public.operational_impersonation_sessions'::regclass, 'public.operational_impersonation_actions'::regclass)
UNION ALL
SELECT 'grant:' || grantee || ':' || table_name || ':' || privilege_type, 'x'
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name LIKE 'operational_impersonation%'
UNION ALL
SELECT 'linhas:sessoes', md5(coalesce(string_agg(id::text || '|' || status || '|' || coalesce(ended_at::text, '-')
         || '|' || coalesce(auth_session_id::text, '-'), ',' ORDER BY id), ''))
  FROM public.operational_impersonation_sessions WHERE id IN (SELECT unnest(sessoes) FROM ecb_corte)
UNION ALL
SELECT 'linhas:acoes_antes', md5(coalesce(string_agg(id::text || '|' || impersonation_session_id::text || '|' || table_name
         || '|' || operation || '|' || coalesce(record_id, '-'), ',' ORDER BY id), ''))
  FROM public.operational_impersonation_actions WHERE id <= (SELECT max_acao FROM ecb_corte)
UNION ALL
SELECT 'linhas:auth.users', md5(coalesce(string_agg(id::text || '|' || coalesce(email, '') || '|' || coalesce(phone, ''),
         ',' ORDER BY id), '')) FROM auth.users
$$;
CREATE TEMP TABLE ecb_estado_antes AS SELECT * FROM pg_temp.ecb_estado();
