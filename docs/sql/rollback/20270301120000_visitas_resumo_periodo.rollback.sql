-- Rollback do PR4b (cartão t_0d0024f6): remove o resumo de visitas comprovadas × declaradas.
-- Efeito: o bloco "Visitas" da tela Desempenho mostra o aviso de erro amigável, sem números (fail-closed).
-- Não há dado a desfazer (a migration só cria uma função de leitura).
-- Depois de aplicar, apagar a linha 20270301120000 de supabase_migrations.schema_migrations.
BEGIN;
DROP FUNCTION IF EXISTS public.visitas_resumo_periodo(date, date);
COMMIT;
