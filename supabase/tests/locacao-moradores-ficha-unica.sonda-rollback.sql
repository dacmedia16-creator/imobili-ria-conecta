DO $$ BEGIN PERFORM pg_temp.sonda('rollback'); END $$;
INSERT INTO rb SELECT
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'locacoes' AND column_name = 'locatario_nao_mora'),
  'moradores' = ANY (public.locacao_contrato_faltando(l)),
  coalesce((SELECT array_length(public.locacao_morador_itens(x), 1) FROM public.locacoes x WHERE x.id = '00000000-0000-4000-8000-000000000002'), 0)
FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000001';
