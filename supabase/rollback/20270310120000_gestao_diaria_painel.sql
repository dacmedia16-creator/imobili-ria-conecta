-- Rollback da migration 20270310120000_gestao_diaria_painel (t_15372fcf). A função é nova: nenhuma função de produção
-- foi alterada, então desfazer = apagar a função e o registro da versão. Nenhum dado é tocado.
BEGIN;
DROP FUNCTION IF EXISTS public.gestao_diaria_painel(date, uuid);
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270310120000';
DO $$
BEGIN
  IF to_regprocedure('public.gestao_diaria_painel(date, uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback falhou: gestao_diaria_painel ainda existe';
  END IF;
END $$;
COMMIT;
