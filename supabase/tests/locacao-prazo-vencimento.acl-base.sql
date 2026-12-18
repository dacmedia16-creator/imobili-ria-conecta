-- ACL de produção (base 20261112120000, l.160): as 3 funções fechadas a PUBLIC, anon e authenticated.
REVOKE ALL ON FUNCTION public.locacao_contrato_chaves(), public.locacao_contrato_valor_ok(text, text),
  public.locacao_contrato_faltando(public.locacoes) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN PERFORM pg_temp.sonda('antes'); END $$;
