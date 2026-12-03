-- Desfaz 20270204120000_plataforma_org_teste (t_222ac343). Só remove a marcação e a função de alternância;
-- nenhum outro dado da imobiliária é tocado. Depois do rollback, o painel volta a contar todas as imobiliárias
-- (o código novo lê eh_teste: reverta o commit antes ou junto).
BEGIN;
DROP FUNCTION IF EXISTS public.platform_set_organization_test(uuid, boolean);
ALTER TABLE public.organizations DROP COLUMN IF EXISTS eh_teste;
DO $h$ BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270204120000';
  END IF;
END $h$;
COMMIT;
