-- Um ator real (uid/org via -v): conta linhas de OUTRA org visíveis em cada tabela public com organization_id+RLS.
-- READ ONLY + ROLLBACK. Saída sem PII: org(8)|papel|tabela|fora|ctx_ok|erro
\pset format unaligned
\pset tuples_only on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '240s';
SELECT set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT 'CTX|' || :'papel' || '|' || (public.current_org_id() = :'org'::uuid)::text;
SELECT 'TAB|' || c.oid::regclass::text || '|' ||
       CASE WHEN has_table_privilege('authenticated', c.oid, 'SELECT')
            THEN (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %s WHERE organization_id IS DISTINCT FROM %L::uuid', c.oid::regclass, :'org'), false, true, '')))[1]::text
            ELSE 'sem_grant' END
  FROM pg_class c
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
 ORDER BY 1;
ROLLBACK;
