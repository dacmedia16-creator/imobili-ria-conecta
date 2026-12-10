-- Ensaio do rollback da 20270415120000 (t_070d6985), DEPOIS dela: confere que a migration não mudou nenhuma linha.
-- Caminho LIMPO (sem nenhuma data de início sem meses): o rollback seguinte tem de voltar tudo ao estado da v2.
-- Com linhas de início sem meses o rollback ABORTA sem alterar nada (3ª devolução do PR #576); isso é provado em
-- supabase/tests/run-corretor-contratos-ism-rollback-aborta.sh (com e sem percentual).
DO $$ BEGIN
  IF (SELECT md5(string_agg(format('%s|%s|%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses,
                                   percentual, prazo_final), ';' ORDER BY organization_id, user_id))
        FROM public.corretor_contratos) IS DISTINCT FROM (SELECT linhas_v2 FROM ism_controle) THEN
    RAISE EXCEPTION 'migration mudou linhas existentes' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.corretor_contratos WHERE data_contrato IS NOT NULL AND prazo_meses IS NULL) <> 0 THEN
    RAISE EXCEPTION 'ensaio do rollback: caminho limpo tem linha sem meses' USING ERRCODE = 'P0001';
  END IF;
END $$;
