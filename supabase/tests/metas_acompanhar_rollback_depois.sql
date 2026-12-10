-- Suíte metas_acompanhar.sql (t_adae31fd), passo "depois do rollback": roda como postgres DEPOIS do rollback e
-- ANTES de reaplicar a migration. Não imprime nada.
INSERT INTO acomp_foto VALUES ('depois', pg_temp.acomp_md5_catalogo(), pg_temp.acomp_md5_dados(), pg_temp.acomp_ajuste(),
  to_regprocedure('public.metas_acompanhar_andamento(uuid)') IS NOT NULL);
