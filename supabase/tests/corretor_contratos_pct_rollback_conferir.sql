-- Conferência do rollback da 20270415120000 (t_7729fdfd), logo depois dele. Falha FECHADA (P0001).
--   1) funções novas sumiram; listar/salvar têm o MESMO texto da v1 (md5 do pg_get_functiondef);
--   2) colunas e regras da tabela iguais às da v1 (md5);
--   3) linhas da v1 iguais (md5), linha só da v2 apagada; nada mais mudou.
DO $$
DECLARE _c rb_controle;
BEGIN
  SELECT * INTO _c FROM rb_controle;
  IF to_regprocedure('public.contrato_corretor_percentual_salvar(uuid,smallint,date)') IS NOT NULL
     OR to_regprocedure('public.contrato_aviso_prazo(smallint,date,date)') IS NOT NULL
     OR to_regprocedure('public.contrato_hoje_sp(timestamptz)') IS NOT NULL
     OR to_regprocedure('public.contrato_agora()') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback: funcao nova ficou' USING ERRCODE = 'P0001';
  END IF;
  IF md5(pg_get_functiondef('public.contratos_corretores_listar(date,date,uuid,boolean)'::regprocedure)) <> _c.fn_listar
     OR md5(pg_get_functiondef('public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)) <> _c.fn_salvar THEN
    RAISE EXCEPTION 'rollback: funcao da v1 diferente' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT md5(string_agg(format('%s|%s|%s', a.attname, a.attnotnull, format_type(a.atttypid, a.atttypmod)), ';'
                            ORDER BY a.attnum))
        FROM pg_attribute a WHERE a.attrelid = 'public.corretor_contratos'::regclass AND a.attnum > 0
         AND NOT a.attisdropped) <> _c.colunas
     OR (SELECT md5(string_agg(c.conname || '|' || pg_get_constraintdef(c.oid), ';' ORDER BY c.conname))
           FROM pg_constraint c WHERE c.conrelid = 'public.corretor_contratos'::regclass) <> _c.regras THEN
    RAISE EXCEPTION 'rollback: colunas ou regras diferentes da v1' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT md5(string_agg(format('%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses), ';'
                            ORDER BY organization_id, user_id)) FROM public.corretor_contratos) <> _c.linhas_v1
     OR (SELECT count(*) FROM public.corretor_contratos) <> _c.contratos THEN
    RAISE EXCEPTION 'rollback: linhas diferentes da v1' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) <> _c.funcoes_public
     OR (SELECT count(*) FROM public.organizations) <> _c.orgs
     OR (SELECT count(*) FROM public.profiles) <> _c.perfis
     OR (SELECT count(*) FROM public.organization_members) <> _c.membros THEN
    RAISE EXCEPTION 'rollback: mexeu em algo que nao criou' USING ERRCODE = 'P0001';
  END IF;
END $$;
-- Limpa o ensaio (a suíte usa outros ids; a transação do runner desfaz tudo no fim).
DELETE FROM public.corretor_contratos WHERE organization_id = 'c0000000-0000-4000-8000-0000000000c0';
DROP TABLE rb_controle;
