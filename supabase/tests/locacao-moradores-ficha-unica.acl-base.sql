-- ACL de produção (base 20261216120000 / 20261112120000): faltando e itens fechadas a PUBLIC, anon e authenticated.
REVOKE ALL ON FUNCTION public.locacao_contrato_faltando(public.locacoes), public.locacao_morador_itens(public.locacoes)
  FROM PUBLIC, anon, authenticated;
DO $$ BEGIN PERFORM pg_temp.sonda('antes'); END $$;
