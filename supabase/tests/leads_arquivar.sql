-- Suíte do "Arquivar" (t_8be64394, migration 20270121120000). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Contas QA da "Agência A (fictícia)": C2 = corretor dono; GE = UE Gestor; ADM = QA A Admin. Leads 100% fictícios.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  C2 uuid := 'ebffaded-075c-493f-89e2-1d3d62901dc4';
  GE uuid := '10000000-0000-4000-8000-000000000002';
  ADM uuid := '7dd997f7-2021-43ea-af9c-e758b826fcfd';
  L1 uuid := (SELECT v FROM _ids WHERE k = 'L1'); L2 uuid := (SELECT v FROM _ids WHERE k = 'L2');
  L3 uuid := (SELECT v FROM _ids WHERE k = 'L3'); L4 uuid := (SELECT v FROM _ids WHERE k = 'L4');
  L5 uuid := (SELECT v FROM _ids WHERE k = 'L5'); L6 uuid := (SELECT v FROM _ids WHERE k = 'L6');
  L7 uuid := (SELECT v FROM _ids WHERE k = 'L7'); CV uuid := (SELECT v FROM _ids WHERE k = 'CV');
  L8 uuid := (SELECT v FROM _ids WHERE k = 'L8'); CV5 uuid := (SELECT v FROM _ids WHERE k = 'CV5');
  MOT uuid := (SELECT id FROM public.lead_motivos_perda WHERE organization_id = A AND ativo ORDER BY ordem LIMIT 1);
  MOT2 uuid := (SELECT id FROM public.lead_motivos_perda WHERE organization_id = A AND ativo ORDER BY ordem DESC LIMIT 1);
  MOT_OUTRA uuid := (SELECT id FROM public.lead_motivos_perda WHERE organization_id <> A AND ativo LIMIT 1);
  _err text; _n int; _l public.leads; _envios_antes bigint; _msgs_antes bigint; _notif_antes bigint; _r jsonb;
BEGIN
  SELECT count(*) INTO _envios_antes FROM public.lead_aquecer_envios;
  SELECT count(*) INTO _msgs_antes FROM public.lead_mensagens;
  SELECT count(*) INTO _notif_antes FROM public.notifications;

  -- 1) Corretor dono: sem motivo recusa; motivo de outra imobiliária recusa; com motivo arquiva.
  PERFORM pg_temp.como(C2);
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_arquivar(L1, NULL, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('sem motivo: recusa', _err LIKE '22023 Informe o motivo do arquivamento%', coalesce(_err, 'passou'));
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_arquivar(L1, MOT_OUTRA, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('motivo de outra imobiliaria: recusa', _err = '22023', coalesce(_err, 'passou'));
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_arquivar(L1, MOT, '  cliente sumiu  '); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  SELECT * INTO _l FROM public.leads WHERE id = L1;
  INSERT INTO _t (nome, ok, info) VALUES ('corretor dono arquiva com motivo',
    _err IS NULL AND _l.arquivado_em IS NOT NULL AND _l.arquivado_motivo_id = MOT AND _l.arquivado_por = C2
      AND _l.arquivado_obs = 'cliente sumiu' AND _l.etapa = 'em_atendimento', coalesce(_err, _l.etapa));
  INSERT INTO _t (nome, ok, info) SELECT 'assistente parada ao arquivar', estado = 'parada' AND motivo_fim = 'parada_manual', estado
    FROM public.lead_conversas WHERE id = CV;
  INSERT INTO _t (nome, ok, info) SELECT 'evento arquivado com o nome do motivo', count(*) = 1, count(*)::text
    FROM public.lead_eventos e JOIN public.lead_motivos_perda m ON m.id = MOT
   WHERE e.lead_id = L1 AND e.tipo = 'arquivado' AND e.para = m.nome AND e.autor_id = C2;
  -- Idempotente.
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_arquivar(L1, MOT2, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'arquivar de novo nao muda nada', _err IS NULL AND arquivado_motivo_id = MOT, coalesce(_err, 'ok')
    FROM public.leads WHERE id = L1;

  -- 2) Corretor: lead de outro (não vê), lead sem aceite, lead ganho.
  FOR _n IN 1..3 LOOP
    _err := NULL; SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.lead_arquivar(CASE _n WHEN 1 THEN L3 WHEN 2 THEN L2 ELSE L4 END, MOT, NULL);
    EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES (CASE _n WHEN 1 THEN 'corretor nao arquiva lead de outro'
      WHEN 2 THEN 'corretor nao arquiva lead sem aceite' ELSE 'lead ganho nao arquiva' END,
      _err = CASE _n WHEN 1 THEN 'P0002' WHEN 2 THEN '42501' ELSE '22023' END, coalesce(_err, 'passou'));
  END LOOP;
  -- 3) Corretor não desarquiva.
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_desarquivar(L1); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('corretor nao desarquiva', _err = '42501', coalesce(_err, 'passou'));
  -- 4) Corretor ainda VÊ o lead arquivado (aba Arquivados) pela RLS.
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = L1 AND arquivado_em IS NOT NULL;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('corretor ve o proprio arquivado (coluna liberada)', _n = 1, _n::text);
  SET LOCAL ROLE authenticated;
  _err := NULL;
  BEGIN PERFORM public.lead_arquivados_reativacao(A); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('lista da reativacao fechada para usuario logado', _err = '42501', coalesce(_err, 'passou'));

  -- 5) Gestor/admin: arquiva lead de corretor; L5 (SAIR em outra imobiliária) e L7 (outro motivo).
  PERFORM pg_temp.como(ADM);
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_arquivar(L5, MOT, NULL); PERFORM public.lead_arquivar(L7, MOT2, NULL);
        PERFORM public.lead_arquivar(L8, MOT, NULL);
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'admin arquiva lead do corretor', _err IS NULL AND count(*) = 3, coalesce(_err, count(*)::text)
    FROM public.leads WHERE id IN (L5, L7, L8) AND arquivado_em IS NOT NULL;

  -- 6) Reativação: só o caminho manual; motivo não é critério; SAIR bloqueado.
  INSERT INTO _t (nome, ok, info) SELECT 'arquivado nunca e escolhido pelo aquecimento automatico',
    NOT public.lead_aquecer_elegivel(l, 30), 'ok' FROM public.leads l WHERE l.id = L1;
  INSERT INTO _t (nome, ok, info) SELECT 'controle nao arquivado continua elegivel', public.lead_aquecer_elegivel(l, 30), 'ok'
    FROM public.leads l WHERE l.id = L6;
  SELECT jsonb_object_agg(r.lead_id::text, jsonb_build_object('apto', r.apto, 'b', r.bloqueio)) INTO _r
    FROM public.lead_arquivados_reativacao(A) r WHERE r.lead_id IN (L1, L5, L7, L6);
  INSERT INTO _t (nome, ok, info) VALUES ('lista da reativacao: L1 e L7 aptos (motivos diferentes), L5 bloqueado por SAIR, L6 fora',
    (_r->L1::text->>'apto')::boolean AND (_r->L7::text->>'apto')::boolean AND _r->L5::text->>'b' = 'sair'
      AND NOT (_r->L5::text->>'apto')::boolean AND NOT _r ? L6::text, _r::text);

  -- 7) Prazos: arquivado não vai ao banco; o controle (igual, não arquivado) vai.
  PERFORM public.leads_processar_prazos();
  INSERT INTO _t (nome, ok, info) SELECT 'prazos: arquivado nao vai ao banco', no_banco_desde IS NULL AND responsavel_id = C2, 'ok'
    FROM public.leads WHERE id = L1;
  INSERT INTO _t (nome, ok, info) SELECT 'prazos: controle nao arquivado vai ao banco', no_banco_desde IS NOT NULL, 'ok'
    FROM public.leads WHERE id = L6;

  -- 8) Gestor de OUTRA equipe não vê o lead (regra de visibilidade de hoje) -> não desarquiva.
  PERFORM pg_temp.como(GE);
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_desarquivar(L1); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('gestor que nao ve o lead nao desarquiva', _err = 'P0002', coalesce(_err, 'passou'));
  -- Gestor/admin que vê o lead desarquiva: volta à lista com o relógio zerado e o evento.
  PERFORM pg_temp.como(ADM);
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_desarquivar(L1); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  SELECT * INTO _l FROM public.leads WHERE id = L1;
  INSERT INTO _t (nome, ok, info) VALUES ('gestor desarquiva (marca limpa, relogio recomeca)',
    _err IS NULL AND _l.arquivado_em IS NULL AND _l.arquivado_motivo_id IS NULL AND _l.ultima_interacao_em > now() - interval '1 minute',
    coalesce(_err, 'ok'));
  INSERT INTO _t (nome, ok, info) SELECT 'evento desarquivado', count(*) = 1, count(*)::text
    FROM public.lead_eventos WHERE lead_id = L1 AND tipo = 'desarquivado' AND autor_id = ADM;
  PERFORM public.leads_processar_prazos();
  INSERT INTO _t (nome, ok, info) SELECT 'desarquivado nao cai no banco na hora', no_banco_desde IS NULL, 'ok' FROM public.leads WHERE id = L1;

  -- 8b) Lead arquivado nunca fica escondido com atividade:
  --  - o cliente respondeu e a conversa voltou a ficar ativa (como faz lead_aquecer_retorno_receber) -> sai do arquivo;
  UPDATE public.lead_conversas SET estado = 'ativa', passo = 'interesse', encerrada_em = NULL WHERE id = CV5;
  INSERT INTO _t (nome, ok, info) SELECT 'conversa reativada tira o lead do arquivo', arquivado_em IS NULL, coalesce(arquivado_em::text, 'ok')
    FROM public.leads WHERE id = L5;
  INSERT INTO _t (nome, ok, info) SELECT 'evento: conversa reativada', count(*) = 1, count(*)::text
    FROM public.lead_eventos WHERE lead_id = L5 AND tipo = 'desarquivado' AND nota LIKE 'O cliente respondeu%';
  --  - o lead mudou de etapa (CRM/ganho/perdido) -> sai do arquivo.
  PERFORM pg_temp.como(ADM);
  _err := NULL; SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_mudar_etapa(L7, 'perdido', MOT, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'mudar etapa tira o lead do arquivo', _err IS NULL AND arquivado_em IS NULL AND etapa = 'perdido',
    coalesce(_err, etapa) FROM public.leads WHERE id = L7;
  -- Arquivar não mexe na etapa nem no responsável (o gatilho não dispara no próprio arquivar).
  INSERT INTO _t (nome, ok, info) SELECT 'L8 continua arquivado', arquivado_em IS NOT NULL, 'ok' FROM public.leads WHERE id = L8;

  -- 9) Nada foi enviado nem avisado.
  INSERT INTO _t (nome, ok, info) SELECT 'nenhum envio/mensagem novo',
    (SELECT count(*) FROM public.lead_aquecer_envios) = _envios_antes AND (SELECT count(*) FROM public.lead_mensagens) = _msgs_antes, 'ok';
  -- Só o aviso que já existe hoje (L6, controle, devolvido ao banco). Nenhum aviso sobre os arquivados.
  INSERT INTO _t (nome, ok, info) SELECT 'nenhum aviso no sino sobre os arquivados', count(*) = 0, count(*)::text
    FROM public.notifications n WHERE n.created_at >= now()
     AND (n.titulo ILIKE '%arquiv%' OR n.mensagem ~ '(Parado|Pediu Sair|Outro Motivo)');
END $$;
