-- Rollback de 20270322120000_leads_contatos_abertos_gin.sql (t_2dc48306). Só remove o índice.
-- Atenção: sem o índice a rodada do aquecimento volta a ~13 s e estoura o limite de 8 s (57014).
DROP INDEX IF EXISTS public.leads_contatos_abertos_gin;
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270322120000';
