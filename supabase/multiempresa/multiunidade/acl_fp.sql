SELECT json_build_object(
 'anon_tabelas', (SELECT count(*) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v','m','p')
     AND (has_table_privilege('anon',c.oid,'SELECT') OR has_table_privilege('anon',c.oid,'INSERT') OR has_table_privilege('anon',c.oid,'UPDATE') OR has_table_privilege('anon',c.oid,'DELETE'))),
 'anon_seq', (SELECT count(*) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND CASE WHEN c.relkind='S' THEN has_sequence_privilege('anon',c.oid,'USAGE') ELSE false END),
 'anon_funcs', (SELECT count(*) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND has_function_privilege('anon',p.oid,'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')),
 'auth_funcs', (SELECT count(*) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND has_function_privilege('authenticated',p.oid,'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')),
 'acl_tab_md5', (SELECT md5(string_agg(x, ',' ORDER BY x)) FROM (SELECT c.relname||':'||a.grantee::regrole::text||':'||a.privilege_type x FROM pg_class c, aclexplode(c.relacl) a WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v','S') AND a.grantee<>0) s),
 'acl_fn_md5', (SELECT md5(string_agg(x, ',' ORDER BY x)) FROM (SELECT p.oid::regprocedure::text||':'||coalesce(p.proacl::text,'-')||':'||p.proowner::regrole::text x FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')) s),
 'pol_md5', (SELECT md5(string_agg(schemaname||'.'||tablename||'.'||policyname||':'||cmd||':'||array_to_string(roles,',')||':'||coalesce(qual,'')||':'||coalesce(with_check,''), ',' ORDER BY schemaname, tablename, policyname)) FROM pg_policies WHERE schemaname='public'),
 'fn_body_md5', (SELECT md5(string_agg(p.oid::regprocedure::text||md5(p.prosrc)||p.prosecdef::text||coalesce(p.proconfig::text,''), ',' ORDER BY p.oid::regprocedure::text)) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')),
 'defacl', (SELECT string_agg(defaclrole::regrole::text||'/'||coalesce(defaclnamespace::regnamespace::text,'-')||'/'||defaclobjtype::text||'/'||defaclacl::text, ' ; ' ORDER BY 1) FROM pg_default_acl WHERE defaclnamespace='public'::regnamespace OR defaclnamespace=0),
 'pub_realtime', (SELECT string_agg(tablename, ',' ORDER BY tablename) FROM pg_publication_tables WHERE pubname='supabase_realtime')
) AS r;
