-- Suíte B — rollback de lead_mensagens_rls (t_508dca89, spec t_8ba2517e §7). N = 2. Rode pelo runner do kit:
--   PSQL="…" bash runner-sql.sh supabase/tests/lead_mensagens_rls_rollback.sql 2 supabase/tests/lead_mensagens_rls_rollback.catalogo.txt \
--     supabase/tests/lead_mensagens_rls_guarda.sql supabase/migrations/20270416120000_lead_mensagens_rls_so_a_conversa.sql \
--     docs/sql/rollback/20270416120000_lead_mensagens_rls_so_a_conversa.rollback.sql
-- Pré-requisito: guarda (baseline com a política original) → migration → rollback.

SELECT pg_temp.ok(md5(pg_get_expr(p.polqual, p.polrelid)) = b.h AND p.polcmd = 'r' AND p.polpermissive
                  AND p.polroles = ARRAY['authenticated'::regrole]::oid[],
                  'rollback: md5 da politica = original')
  FROM pg_policy p, base_pol b
 WHERE p.polrelid = 'public.lead_mensagens'::regclass AND p.polname = 'lead_mensagens_read';

DO $$ DECLARE _s text; BEGIN
  PERFORM pg_temp.as_user((SELECT uid FROM u WHERE papel = 'tl_a'));
  _s := pg_temp.visiveis();
  RESET ROLE;
  PERFORM pg_temp.ok(_s = (SELECT ids FROM base_vis WHERE papel = 'tl_a') AND _s <> '', 'rollback: visiveis do TL = baseline');
END $$;

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
