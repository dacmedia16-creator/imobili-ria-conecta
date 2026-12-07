-- Rollback do PR4a (cartão t_abacb0b6): remove o rótulo derivado de distrato.
-- Efeito: o site volta a mostrar "Cancelada" para toda venda cancelada (fail-closed: o front trata a falta da função
-- como "sem rótulo"). Não há dado a desfazer (a migration só cria uma função de leitura).
-- Depois de aplicar, apagar a linha 20270226140000 de supabase_migrations.schema_migrations.
BEGIN;
DROP FUNCTION IF EXISTS public.venda_tipo_encerramento(uuid);
COMMIT;
