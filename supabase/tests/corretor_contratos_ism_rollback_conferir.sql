-- Conferência do rollback da 20270415120000 (t_070d6985), logo depois dele. Falha FECHADA (P0001).
--   1) contrato_corretor_salvar com o MESMO texto e atributos da v2; listar e salvar percentual intocados;
--   2) colunas e regras da tabela iguais às da v2 (md5);
--   3) linhas iguais às da v2 (md5): RB2 voltou a só percentual, RB4 apagada; nada mais mudou.
DO $$
DECLARE _c ism_controle;
BEGIN
  SELECT * INTO _c FROM ism_controle;
  IF md5(pg_get_functiondef('public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)) <> _c.fn_salvar
     OR md5(pg_get_functiondef('public.contratos_corretores_listar(date,date,uuid,boolean)'::regprocedure)) <> _c.fn_listar
     OR md5(pg_get_functiondef('public.contrato_corretor_percentual_salvar(uuid,smallint,date)'::regprocedure)) <> _c.fn_pct
     OR (SELECT md5(coalesce(array_to_string(p.proacl, ','), '') || '|' || coalesce(array_to_string(p.proconfig, ','), '')
                    || '|' || p.prosecdef::text || '|' || p.provolatile::text)
           FROM pg_proc p WHERE p.oid = 'public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)
        <> _c.atrib_salvar THEN
    RAISE EXCEPTION 'rollback: funcao diferente da v2' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT md5(string_agg(format('%s|%s|%s', a.attname, a.attnotnull, format_type(a.atttypid, a.atttypmod)), ';'
                            ORDER BY a.attnum))
        FROM pg_attribute a WHERE a.attrelid = 'public.corretor_contratos'::regclass AND a.attnum > 0
         AND NOT a.attisdropped) <> _c.colunas
     OR (SELECT md5(string_agg(c.conname || '|' || pg_get_constraintdef(c.oid), ';' ORDER BY c.conname))
           FROM pg_constraint c WHERE c.conrelid = 'public.corretor_contratos'::regclass) <> _c.regras THEN
    RAISE EXCEPTION 'rollback: colunas ou regras diferentes da v2' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT md5(string_agg(format('%s|%s|%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses,
                                   percentual, prazo_final), ';' ORDER BY organization_id, user_id))
        FROM public.corretor_contratos) <> _c.linhas_v2
     OR (SELECT count(*) FROM public.corretor_contratos) <> _c.contratos THEN
    RAISE EXCEPTION 'rollback: linhas diferentes da v2' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) <> _c.funcoes_public
     OR (SELECT count(*) FROM public.profiles) <> _c.perfis THEN
    RAISE EXCEPTION 'rollback: mexeu em algo que nao criou' USING ERRCODE = 'P0001';
  END IF;
END $$;
-- Limpa o ensaio (a suíte usa outros ids; a transação do runner desfaz tudo no fim).
DELETE FROM public.corretor_contratos WHERE organization_id = 'c0000000-0000-4000-8000-0000000000c0';
DROP TABLE ism_controle;
