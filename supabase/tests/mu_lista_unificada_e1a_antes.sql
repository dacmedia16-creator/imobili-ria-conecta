-- E1a (t_8cfdb2e2): foto das funções/políticas que a migration NÃO pode mudar. Roda ANTES da migration (runner, mesma transação).
CREATE TEMP TABLE mu_e1a_antes AS
SELECT 'fn' AS k,
       md5(string_agg(pg_get_functiondef(p.oid), '|' ORDER BY p.oid::regprocedure::text)) AS h
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('has_role', 'has_any_role', 'mt_ctx_org', 'current_org_id')
UNION ALL
SELECT 'pol', md5(string_agg(c.relname || '.' || o.polname || '.' || o.polcmd::text || '.' || coalesce(pg_get_expr(o.polqual, o.polrelid), '') || '.' ||
       coalesce(pg_get_expr(o.polwithcheck, o.polrelid), ''), '|' ORDER BY c.relname, o.polname))
  FROM pg_policy o JOIN pg_class c ON c.oid = o.polrelid WHERE c.relnamespace = 'public'::regnamespace;
