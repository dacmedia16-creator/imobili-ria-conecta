-- Rollback da migration 20270415120000 (Metas 2027 · Acompanhar F1, t_adae31fd).
-- Remove SÓ a função nova. Não toca metas_quadro_ajuste/historico, planos (carreira_plano), vendas nem permissões
-- de outros objetos.
DROP FUNCTION IF EXISTS public.metas_acompanhar_andamento(uuid);
