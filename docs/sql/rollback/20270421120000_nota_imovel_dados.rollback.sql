-- Rollback da migration 20270421120000_nota_imovel_dados (Nota do imóvel F3, cartão t_1bac7401).
-- Remove só o que a migration criou: a função de leitura nota_imovel_dados. Nenhum dado é tocado
-- (a função só lê). Depois do rollback a tela fica sem selo e sem erro (SPEC t_cdf9952f §6-F3, D9).
-- Prova: supabase/tests/nota_imovel_dados.sql, rótulo
--   "regra: não altera dados existentes (md5 das tabelas lidas) e rollback devolve o catálogo".
BEGIN;
DROP FUNCTION IF EXISTS public.nota_imovel_dados(uuid);
NOTIFY pgrst, 'reload schema';
COMMIT;
