-- Zera ACLs herdadas dos default privileges do container (só na cópia local descartável),
-- para depois aplicar SOMENTE os GRANT/REVOKE do dump de produção.
UPDATE pg_catalog.pg_class SET relacl = NULL
 WHERE relnamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace);
UPDATE pg_catalog.pg_proc SET proacl = NULL
 WHERE pronamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace)
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=pg_proc.oid AND d.deptype='e');
UPDATE pg_catalog.pg_attribute SET attacl = NULL
 WHERE attrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'auth'::regnamespace,'storage'::regnamespace));
UPDATE pg_catalog.pg_type SET typacl = NULL
 WHERE typnamespace = 'public'::regnamespace;
DELETE FROM pg_catalog.pg_default_acl
 WHERE defaclnamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace);
