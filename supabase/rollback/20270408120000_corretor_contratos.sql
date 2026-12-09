-- Rollback da 20270408120000_corretor_contratos (t_61daf1dc).
-- Remove SÓ o que a migration criou: as 3 funções e a tabela public.corretor_contratos (os dados de contrato
-- só existem por esta entrega). Não toca em nenhuma outra tabela/função. As linhas de auditoria em
-- activity_logs ('corretor_contrato_salvo' / 'corretor_contrato_apagado') ficam: são histórico.
-- Idempotente (IF EXISTS). Ensaiado em supabase/tests/run-corretor-contratos.sh (com linha gravada).
DROP FUNCTION IF EXISTS public.contrato_corretor_salvar(uuid, date, smallint);
DROP FUNCTION IF EXISTS public.contratos_corretores_listar(date, date, uuid, boolean);
DROP FUNCTION IF EXISTS public.contrato_proxima_renovacao(date, smallint, date);
DROP TABLE IF EXISTS public.corretor_contratos;
