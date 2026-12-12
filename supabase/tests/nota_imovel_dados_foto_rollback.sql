-- Suíte nota_imovel_dados (t_1bac7401): roda DEPOIS de [migration F3, rollback F3] e ANTES de reaplicar a F3.
-- Fotografa o catálogo do schema public sem a F3 para a suíte comparar com o de antes da migration. Não imprime nada.
INSERT INTO _foto VALUES ('catalogo_pos_rollback', pg_temp.catalogo()),
  ('funcao_pos_rollback', (to_regprocedure('public.nota_imovel_dados(uuid)') IS NULL)::text);
