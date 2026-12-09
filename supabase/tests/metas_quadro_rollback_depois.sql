-- Ensaio do rollback (t_9c25788e), passo 3: fotografia DEPOIS do rollback (antes de reaplicar a migration).
-- Não imprime nada. Tabelas/funções novas ausentes = contagem -1 nas colunas ajustes/historicos.
INSERT INTO rb_foto VALUES ('depois', pg_temp.rb_md5_dados(), pg_temp.rb_md5_catalogo(),
  CASE WHEN to_regclass('public.metas_quadro_ajuste') IS NULL THEN -1 ELSE 0 END
    + CASE WHEN to_regclass('public.metas_quadro_historico') IS NULL THEN 0 ELSE 100 END,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'metas\_quadro\_%')::int);
