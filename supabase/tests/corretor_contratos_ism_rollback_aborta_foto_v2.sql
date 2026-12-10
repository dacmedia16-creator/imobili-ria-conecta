-- Ensaio "rollback aborta" da 20270415120000 (t_070d6985): foto da regra e da função NO ESTADO DA v2
-- (20270328160000), antes da migration. Usada pelo controle da suíte corretor_contratos_ism_rollback_aborta.sql.
-- Ordem no runner: v1 -> v2 -> ESTE -> 20270415120000 -> rollback embutido como texto -> suíte.
CREATE TEMP TABLE rba_v2 AS
  SELECT (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
           WHERE c.conrelid = 'public.corretor_contratos'::regclass
             AND c.conname = 'corretor_contratos_data_prazo_juntos') AS regra,
         (SELECT md5(pg_get_functiondef('public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)))
           AS fn_salvar;
