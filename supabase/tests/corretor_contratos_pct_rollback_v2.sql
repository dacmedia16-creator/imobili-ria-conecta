-- Ensaio do rollback da 20270328160000 (t_7729fdfd), depois da v2: grava dados no formato novo.
--   RB1 (linha da v1) ganha percentual 60 + prazo final  -> depois do rollback volta exatamente ao da v1.
--   RB3 (sem linha na v1) ganha só percentual 40          -> linha nova da v2; o rollback a apaga.
-- Confere também que a v2 não mudou nenhuma linha da v1 ao ser aplicada.
DO $$ BEGIN
  IF (SELECT md5(string_agg(format('%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses), ';'
                            ORDER BY organization_id, user_id)) FROM public.corretor_contratos)
     IS DISTINCT FROM (SELECT linhas_v1 FROM rb_controle)
     OR EXISTS (SELECT 1 FROM public.corretor_contratos WHERE percentual IS NOT NULL OR prazo_final IS NOT NULL) THEN
    RAISE EXCEPTION 'v2 mudou linhas da v1' USING ERRCODE = 'P0001';
  END IF;
END $$;
UPDATE public.corretor_contratos SET percentual = 60, prazo_final = DATE '2027-06-30'
 WHERE user_id = 'c0000000-0000-4000-8000-000000000001';
INSERT INTO public.corretor_contratos (organization_id, user_id, percentual)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000003', 40);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.corretor_contratos) <> 3
     OR (SELECT count(*) FROM public.corretor_contratos WHERE percentual IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'ensaio do rollback: linhas da v2 nao gravadas' USING ERRCODE = 'P0001';
  END IF;
END $$;
