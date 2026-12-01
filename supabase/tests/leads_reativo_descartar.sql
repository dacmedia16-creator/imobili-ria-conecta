-- Suíte do "Descartar" da Reativação (t_bc62f5dc, migration 20270118120000). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Contas QA da "Agência A (fictícia)": UE Admin 10000000 = DONO do Reativo; QA A Admin 7dd997f7 = outro admin;
-- QA A Corretor Dois ebffaded = corretor. Leads 100% fictícios. Pré-requisitos do runner: _t, _ids, pg_temp.como.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  DONO uuid := '10000000-0000-4000-8000-000000000001';
  ADM uuid := '7dd997f7-2021-43ea-af9c-e758b826fcfd';
  C2  uuid := 'ebffaded-075c-493f-89e2-1d3d62901dc4';
  LR uuid := (SELECT v FROM _ids WHERE k = 'LR'); LS uuid := (SELECT v FROM _ids WHERE k = 'LS');
  LN uuid := (SELECT v FROM _ids WHERE k = 'LN'); CV uuid := (SELECT v FROM _ids WHERE k = 'CV');
  CVN uuid := (SELECT v FROM _ids WHERE k = 'CVN');
  MOT uuid; MOT_OUTRA uuid; _n int; _err text; _j jsonb; _l public.leads; _txt text; _ctx jsonb;
BEGIN
  SELECT count(*) INTO _n FROM public.lead_motivos_perda WHERE organization_id = A AND ativo;
  INSERT INTO _t (nome, ok, info) VALUES ('motivos de perda padrao existem na imobiliaria do Reativo', _n >= 7, 'n=' || _n);
  SELECT id INTO MOT FROM public.lead_motivos_perda WHERE organization_id = A AND ativo AND nome = 'Desistiu';
  SELECT id INTO MOT_OUTRA FROM public.lead_motivos_perda WHERE organization_id <> A AND ativo LIMIT 1;

  -- 1) Permissão: só o dono do Reativo (outro admin e corretor recebem 42501).
  FOREACH _txt IN ARRAY ARRAY[ADM::text, C2::text] LOOP
    _err := NULL;
    PERFORM pg_temp.como(_txt::uuid);
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.lead_reativo_descartar(LR, MOT, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('nao-dono nao descarta (' || left(_txt, 8) || ')', _err = '42501', coalesce(_err, 'passou'));
  END LOOP;

  PERFORM pg_temp.como(DONO);
  -- 2) Motivo obrigatório e da própria imobiliária.
  _err := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_reativo_descartar(LR, NULL, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('sem motivo: recusa', _err LIKE '22023 Informe o motivo%', coalesce(_err, 'passou'));
  _err := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_reativo_descartar(LR, MOT_OUTRA, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('motivo de outra imobiliaria: recusa', _err = '22023' OR MOT_OUTRA IS NULL, coalesce(_err, 'passou'));
  -- 3) Só quem respondeu com interesse.
  _err := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_reativo_descartar(LS, MOT, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('lead sem interesse (aguardando) nao e descartado aqui', _err = '22023', coalesce(_err, 'passou'));
  -- 4) Descarta: etapa perdido + motivo + obs; conversa parada; evento na linha do tempo.
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_reativo_descartar(LR, MOT, 'Teste: cliente comprou em outra');
  RESET ROLE;
  SELECT * INTO _l FROM public.leads WHERE id = LR;
  INSERT INTO _t (nome, ok, info) VALUES ('descartado: etapa perdido com motivo e obs',
    _l.etapa = 'perdido' AND _l.motivo_perda_id = MOT AND _l.motivo_perda_obs = 'Teste: cliente comprou em outra'
    AND _l.reativo_distribuido_em IS NULL AND _l.responsavel_id IS NOT DISTINCT FROM (SELECT v FROM _ids WHERE k = 'RESP'),
    _l.etapa || '/' || coalesce(_l.motivo_perda_obs, '-'));
  INSERT INTO _t (nome, ok, info) SELECT 'descartado: assistente parada (conversa nao ativa)', estado = 'parada', estado
    FROM public.lead_conversas WHERE id = CV;
  SELECT count(*) INTO _n FROM public.lead_eventos WHERE lead_id = LR AND tipo = 'etapa' AND para = 'perdido' AND autor_id = DONO
     AND nota LIKE '%Motivo: Desistiu%';
  INSERT INTO _t (nome, ok, info) VALUES ('descartado: evento na linha do tempo com o motivo', _n = 1, 'n=' || _n);
  -- 5) Página: o lead vem com etapa e motivo (a tela tira de "interesse"); outro admin continua sem ver.
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  SELECT x INTO _j FROM jsonb_array_elements(public.lead_reativo_pagina()) x WHERE x->>'id' = LR::text;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('pagina devolve etapa perdido e motivo', _j->>'etapa' = 'perdido'
    AND _j->>'motivo_perda' = 'Desistiu' AND _j->>'situacao' = 'retomado', coalesce(_j::text, 'sem linha'));
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = LR;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('descartado continua oculto para outro admin', _n = 0, 've=' || _n);
  -- 6) Repetir o descarte é inofensivo.
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  _txt := public.lead_reativo_descartar(LR, MOT, NULL);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('descartar de novo: idempotente', _txt = 'perdido', _txt);

  -- 7) Cliente descartado escreve de novo (mesmo caminho do webhook: lead_ia_registrar_cliente, sem usuário logado).
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM public.notifications WHERE organization_id = A AND titulo = 'Cliente descartado escreveu de novo';
  _ctx := public.lead_ia_registrar_cliente(CV, 'oi, mudei de ideia, quero ver casas', 'recebida');
  SELECT * INTO _l FROM public.leads WHERE id = LR;
  INSERT INTO _t (nome, ok, info) VALUES ('escreveu de novo: volta para novo (interesse), sem motivo',
    _l.etapa = 'novo' AND _l.motivo_perda_id IS NULL AND _l.reativo_distribuido_em IS NULL, _l.etapa);
  SELECT count(*) INTO _n FROM public.lead_mensagens WHERE conversa_id = CV AND autor = 'cliente' AND texto = 'oi, mudei de ideia, quero ver casas';
  INSERT INTO _t (nome, ok, info) VALUES ('escreveu de novo: mensagem gravada na conversa', _n = 1, 'n=' || _n);
  INSERT INTO _t (nome, ok, info) VALUES ('escreveu de novo: assistente NAO responde sozinha', _ctx->>'estado' = 'parada', _ctx->>'estado');
  SELECT count(*) INTO _n FROM public.notifications WHERE user_id = DONO AND organization_id = A AND titulo = 'Cliente descartado escreveu de novo';
  INSERT INTO _t (nome, ok, info) VALUES ('escreveu de novo: dono avisado no sino',
    _n = 1 OR NOT public.lead_pode_ser_responsavel(DONO, A), 'n=' || _n || ' pode=' || public.lead_pode_ser_responsavel(DONO, A));
  SELECT count(*) INTO _n FROM public.lead_eventos WHERE lead_id = LR AND tipo = 'etapa' AND de = 'perdido' AND para = 'novo';
  INSERT INTO _t (nome, ok, info) VALUES ('escreveu de novo: evento de reabertura', _n = 1, 'n=' || _n);

  -- 8) SAIR depois do descarte NÃO reabre.
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_reativo_descartar(LR, MOT, NULL);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM public.lead_ia_registrar_cliente(CV, 'SAIR', 'recebida');
  INSERT INTO _t (nome, ok, info) SELECT 'SAIR depois do descarte: continua descartado', etapa = 'perdido', etapa FROM public.leads WHERE id = LR;

  -- 9) Lead comum (fora da reativação) perdido que recebe mensagem: nada muda.
  UPDATE public.leads SET etapa = 'perdido', motivo_perda_id = MOT WHERE id = LN;
  PERFORM public.lead_ia_registrar_cliente(CVN, 'oi', 'recebida');
  INSERT INTO _t (nome, ok, info) SELECT 'lead comum perdido + mensagem: nao reabre', etapa = 'perdido', etapa FROM public.leads WHERE id = LN;

  -- 10) Grants: anon não executa; reabrir não é chamável por usuário.
  INSERT INTO _t (nome, ok, info) VALUES ('anon nao executa descartar; ninguem chama reabrir',
    NOT has_function_privilege('anon', 'public.lead_reativo_descartar(uuid,uuid,text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.lead_reativo_reabrir()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.lead_reativo_descartar(uuid,uuid,text)', 'EXECUTE'), 'ok');
END $$;
