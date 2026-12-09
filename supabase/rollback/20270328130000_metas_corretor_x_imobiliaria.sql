-- Rollback da migration 20270328130000 (Metas 2027 — Corretor × Imobiliária, F1, t_9c25788e).
-- Remove SÓ o que a migration criou: 3 funções e 2 tabelas (com os ajustes e o histórico gravados nelas).
-- Nenhuma tabela/função existente é tocada. Ensaiado com 3 ajustes e 6 linhas de histórico
-- (supabase/tests/metas_quadro_rollback.sql: md5 das tabelas existentes e das funções igual antes/depois).
-- ATENÇÃO: apaga os ajustes e o histórico da imobiliária. Rodar só com "sim" de Denis.
BEGIN;

DROP FUNCTION IF EXISTS public.metas_quadro_historico_ler(integer, uuid);
DROP FUNCTION IF EXISTS public.metas_quadro_ajustar(uuid, integer, text, numeric);
DROP FUNCTION IF EXISTS public.metas_quadro_ajustes_ler(integer, uuid);
DROP TABLE IF EXISTS public.metas_quadro_historico;
DROP TABLE IF EXISTS public.metas_quadro_ajuste;

COMMIT;
