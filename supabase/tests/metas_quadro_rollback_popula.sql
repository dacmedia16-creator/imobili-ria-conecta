-- Ensaio do rollback (t_9c25788e), passo 2: população representativa PELAS FUNÇÕES (como no uso real), depois da
-- migration: 3 ajustes e 6 linhas de histórico, com os 3 papéis (diretoria, gestor, TL). Não imprime nada.
CREATE FUNCTION pg_temp.rb_as(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('mt.ctx', '', true),
         set_config('role', 'authenticated', true) $$;
DO $$ BEGIN
  PERFORM pg_temp.rb_as(pg_temp.id('adm'));
  PERFORM public.metas_quadro_ajustar(pg_temp.id('c_sem'), 2027, 'vgc', 80000);     -- diretoria
  PERFORM public.metas_quadro_ajustar(pg_temp.id('c_sem'), 2027, 'vgc', 85000.5);   -- diretoria (antes -> depois)
  PERFORM pg_temp.rb_as(pg_temp.id('gest_a'));
  PERFORM public.metas_quadro_ajustar(pg_temp.id('c_a1'), 2027, 'captacoes', 14);   -- gestor
  PERFORM public.metas_quadro_ajustar(pg_temp.id('c_a1'), 2027, 'ticket', 420000);  -- gestor
  PERFORM pg_temp.rb_as(pg_temp.id('tl_b'));
  PERFORM public.metas_quadro_ajustar(pg_temp.id('c_b1'), 2027, 'transacoes', 7);   -- TL
  PERFORM public.metas_quadro_ajustar(pg_temp.id('c_b1'), 2027, 'transacoes', NULL);-- TL apaga (volta ao original)
  RESET ROLE;
END $$;
INSERT INTO rb_foto VALUES ('populado', NULL, NULL,
  (SELECT count(*) FROM public.metas_quadro_ajuste), (SELECT count(*) FROM public.metas_quadro_historico));
