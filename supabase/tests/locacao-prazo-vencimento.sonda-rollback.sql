DO $$ BEGIN PERFORM pg_temp.sonda('rollback'); END $$;
INSERT INTO rb SELECT 'isencao_multa_meses' = ANY (public.locacao_contrato_chaves()),
  'início do contrato' = ANY (public.locacao_contrato_faltando(l)) FROM public.locacoes l WHERE id = 1;
