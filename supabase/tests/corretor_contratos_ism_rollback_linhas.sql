-- Ensaio do rollback da 20270415120000 (t_070d6985), DEPOIS dela: confere que a migration não mudou nenhuma linha
-- e grava dados que só ela permite (data de início SEM meses):
--   RB2 (só 45%) ganha início sem meses        -> o rollback devolve a linha exatamente ao estado da v2;
--   RB4 (sem linha) ganha só início sem meses  -> linha nova desta migration; o rollback a apaga.
DO $$ BEGIN
  IF (SELECT md5(string_agg(format('%s|%s|%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses,
                                   percentual, prazo_final), ';' ORDER BY organization_id, user_id))
        FROM public.corretor_contratos) IS DISTINCT FROM (SELECT linhas_v2 FROM ism_controle) THEN
    RAISE EXCEPTION 'migration mudou linhas existentes' USING ERRCODE = 'P0001';
  END IF;
END $$;
UPDATE public.corretor_contratos SET data_contrato = DATE '2026-03-01'
 WHERE user_id = 'c0000000-0000-4000-8000-000000000002';
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato)
  VALUES ('c0000000-0000-4000-8000-0000000000c0', 'c0000000-0000-4000-8000-000000000004', DATE '2026-02-02');
DO $$ BEGIN
  IF (SELECT count(*) FROM public.corretor_contratos WHERE data_contrato IS NOT NULL AND prazo_meses IS NULL) <> 2 THEN
    RAISE EXCEPTION 'ensaio do rollback: linhas sem meses nao gravadas' USING ERRCODE = 'P0001';
  END IF;
END $$;
