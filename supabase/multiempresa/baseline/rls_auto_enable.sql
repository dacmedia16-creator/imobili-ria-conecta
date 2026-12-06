-- BASELINE (fotografia), NÃO é migration. Lote B1 (t_89181a4f / t_4ad3bce7), A1-05/A1-09.
-- DDL atual de produção lido em 06/12/2026 com pg_get_functiondef (só SELECT). Não existe outra fonte no repo.
-- md5(pg_get_functiondef) = 6998ea6b4c2480f5d2e34b5dcf3f8d36 | dono: postgres | ACL: {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,mt_1b_definer=X/postgres}
-- Fica fora de supabase/migrations de propósito, para não criar nova divergência no histórico.
-- Ver docs/seguranca/inventario-corpos-funcoes-2026-12.md.

-- Event trigger que usa a função (estado em produção, evtenabled=O):
-- CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
--   WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
--   EXECUTE FUNCTION public.rls_auto_enable();

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;
