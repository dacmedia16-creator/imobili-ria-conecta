-- Conferência do rollback da 20270408120000 (t_61daf1dc), logo depois dele, pelo runner do kit.
-- Falha FECHADA: qualquer divergência levanta exceção (P0001) e o runner reprova com o SQLSTATE.
--   1) sumiram exatamente as 3 funções e a tabela (com a linha que estava gravada);
--   2) o resto ficou igual: organizações, perfis, vínculos e auditoria com as mesmas contagens;
--      funções do schema public = antes - 3; objetos do schema public = antes - (tabela + pkey + toast... ).
DO $$
DECLARE _c rb_controle;
BEGIN
  SELECT * INTO _c FROM rb_controle;
  IF to_regclass('public.corretor_contratos') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback: tabela ficou' USING ERRCODE = 'P0001';
  END IF;
  IF to_regprocedure('public.contrato_proxima_renovacao(date,smallint,date)') IS NOT NULL
     OR to_regprocedure('public.contratos_corretores_listar(date,date,uuid,boolean)') IS NOT NULL
     OR to_regprocedure('public.contrato_corretor_salvar(uuid,date,smallint)') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback: funcao ficou' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) <> _c.funcoes_public - 3 THEN
    RAISE EXCEPTION 'rollback: apagou ou deixou funcao a mais' USING ERRCODE = 'P0001';
  END IF;
  -- A tabela leva junto só os próprios objetos: ela, a pkey e (se houver) toast/índice do toast.
  IF (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace) <> _c.objetos_public - 2 THEN
    RAISE EXCEPTION 'rollback: apagou ou deixou objeto a mais' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.organizations) <> _c.orgs
     OR (SELECT count(*) FROM public.profiles) <> _c.perfis
     OR (SELECT count(*) FROM public.organization_members) <> _c.membros
     OR (SELECT count(*) FROM public.activity_logs) <> _c.logs THEN
    RAISE EXCEPTION 'rollback: mexeu em dados que nao criou' USING ERRCODE = 'P0001';
  END IF;
END $$;
DROP TABLE rb_controle;
