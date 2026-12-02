-- Inventário: funções do schema public que leem a unidade da pessoa (organization_members / profiles.organization_id)
-- sem passar por mt_ctx_org/current_org_id. Saída: nome|lê_om|lê_profiles_org|usa_ctx|limit1|definer
SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS fn,
       (pg_get_functiondef(p.oid) ~* 'organization_members') AS le_om,
       (pg_get_functiondef(p.oid) ~* 'profiles[^;]*organization_id|organization_id[^;]*from\s+(public\.)?profiles') AS le_prof,
       (pg_get_functiondef(p.oid) ~* 'mt_ctx_org|current_org_id|user_org\(') AS usa_ctx,
       (pg_get_functiondef(p.oid) ~* 'limit\s+1') AS limit1,
       p.prosecdef AS definer
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.prokind = 'f'
   AND pg_get_functiondef(p.oid) ~* 'organization_members|from\s+(public\.)?profiles'
   AND pg_get_functiondef(p.oid) ~* 'organization_id'
 ORDER BY 1;
