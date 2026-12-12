-- Rollback da migration 20270420120000_nota_imovel_respostas (Nota do imóvel F2, cartão t_2274a578).
-- Remove só o que a migration criou: a função nota_imovel_responder e a tabela nota_imovel_respostas (com a policy).
-- Perde-se apenas o que a própria feature gravou (respostas T3/T5); nenhum dado existente é tocado.
-- Depois do rollback a tela cai para "Falta responder", sem erro (SPEC t_cdf9952f §6-F2, D9).
-- Prova: supabase/tests/nota_imovel_respostas.sql, rótulo "regra: rollback devolve o catálogo igual ao inicial".
BEGIN;
DROP FUNCTION IF EXISTS public.nota_imovel_responder(uuid, smallint, smallint);
DROP TABLE IF EXISTS public.nota_imovel_respostas;
COMMIT;
