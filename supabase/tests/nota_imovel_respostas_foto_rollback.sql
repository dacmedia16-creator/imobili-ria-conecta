-- Suíte nota_imovel_respostas (t_2274a578): roda DEPOIS de [migration, rollback] e ANTES de reaplicar a migration.
-- Fotografa o catálogo do schema public sem a F2 para a suíte comparar com o de antes da migration. Não imprime nada.
INSERT INTO _foto VALUES ('catalogo_pos_rollback', pg_temp.catalogo()),
  ('tabela_pos_rollback', (to_regclass('public.nota_imovel_respostas') IS NULL)::text),
  ('funcao_pos_rollback', (to_regprocedure('public.nota_imovel_responder(uuid,smallint,smallint)') IS NULL)::text);
