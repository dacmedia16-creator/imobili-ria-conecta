\pset format unaligned
\pset tuples_only on
\pset recordsep '\n@@@@\n'
SELECT p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'||E'\n'||pg_get_functiondef(p.oid)
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prokind='f'
   AND pg_get_functiondef(p.oid) ~* 'organization_members|from\s+(public\.)?profiles'
   AND pg_get_functiondef(p.oid) ~* 'organization_id';
