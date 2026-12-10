-- Fotografia (só md5/contagens) do que F1/F2 tocam na homologação. Sem dado pessoal.
\pset pager off
\pset tuples_only on
SELECT md5(string_agg(x, ',' ORDER BY x)) AS estado FROM (
  SELECT 'fn:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') AS x
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname IN ('audit_operational_impersonation_action', 'login_so_google_hook') OR p.proname LIKE 'impersonation%')
  UNION ALL
  SELECT 'trg:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(oid)) FROM pg_trigger
   WHERE NOT tgisinternal AND (tgrelid IN ('auth.users'::regclass, 'public.profiles'::regclass, 'public.user_roles'::regclass,
         'public.operational_impersonation_sessions'::regclass) OR tgfoid = 'public.audit_operational_impersonation_action()'::regprocedure)
  UNION ALL
  SELECT 'col:' || table_name || ':' || column_name || ':' || data_type FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name LIKE 'operational_impersonation%'
  UNION ALL
  SELECT 'con:' || conname || ':' || md5(pg_get_constraintdef(oid)) FROM pg_constraint
   WHERE conrelid = 'public.operational_impersonation_sessions'::regclass
  UNION ALL
  SELECT 'idx:' || indexname FROM pg_indexes WHERE tablename LIKE 'operational_impersonation%'
  UNION ALL
  SELECT 'cron:' || jobname FROM cron.job WHERE jobname LIKE 'impersonation-%'
  UNION ALL
  SELECT 'tab:' || tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'operational_impersonation%'
  UNION ALL
  SELECT 'equipes:' || (SELECT count(*) FROM public.teams) || ':' || (SELECT count(*) FROM public.team_members) || ':' || (SELECT count(*) FROM public.user_roles) || ':' || (SELECT count(*) FROM public.profiles)
  UNION ALL
  SELECT 'linhas:' || count(*) FROM public.operational_impersonation_sessions
  UNION ALL
  SELECT 'acoes:' || count(*) FROM public.operational_impersonation_actions
  UNION ALL
  SELECT 'usuarios:' || count(*) FROM auth.users
) z WHERE x !~ 'revoga';
SELECT 'gatilhos_auditoria=' || count(*) FROM pg_trigger t WHERE NOT tgisinternal
   AND tgfoid = 'public.audit_operational_impersonation_action()'::regprocedure;
SELECT 'gatilhos_auth_users=' || count(*) FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal;
