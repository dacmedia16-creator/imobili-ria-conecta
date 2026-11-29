-- Suíte das tarefas do lead no CRM (t_e2f9a8f3, migration 20270109120000). Roda na HOMOLOGAÇÃO.
-- Tudo numa transação desfeita pelo runner (ROLLBACK no fim): nada fica gravado. Leads 100% fictícios.
-- Contas QA reais da "Agência A (fictícia)":
--   admin  QA A Admin          7dd997f7  -> vê tudo da imobiliária (inclusive sem responsável)
--   gestor QA A Gestor         cab7391a  -> lidera a equipe com QA A Corretor Dois
--   TL     QA A Corretor Um    5745cbff  -> lidera a equipe com QA A Corretor Tres
--   corretor QA A Corretor Dois ebffaded / QA A Corretor Tres a742cfda -> só os próprios
-- Pré-requisito: a temp _t (n, nome, ok, info) e _antes (quem, chave, valor) criadas pelo runner.
CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('mt.ctx', '', true);
END $$;

DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  B uuid := '2a000000-0000-4000-8000-0000000000b0';
  ADM uuid := '7dd997f7-2021-43ea-af9c-e758b826fcfd';
  GES uuid := 'cab7391a-463f-4d97-b99b-ced6e4696796';
  TL  uuid := '5745cbff-22b6-4a28-a515-dd6706504b8b';
  C2  uuid := 'ebffaded-075c-493f-89e2-1d3d62901dc4';
  C3  uuid := 'a742cfda-4731-4fa8-989a-374d2fdf0820';
  L2 uuid; L3 uuid; LU uuid; L0 uuid; LN uuid; LB uuid; T2 uuid; T3 uuid; TX uuid;
  _vis text; _err text; _n int; _r record; _j jsonb; _ok boolean;
BEGIN
  -- Leads fictícios (antes de ligar o módulo, para nenhum gatilho de distribuição/IA agir).
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa, responsavel_id, aceito_em)
  VALUES (A, 'Teste Tarefa C2', 'tarefa.teste@exemplo.invalid', 'manual', 'em_atendimento', C2, now()) RETURNING id INTO L2;
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa, responsavel_id, aceito_em)
  VALUES (A, 'Teste Tarefa C3', 'tarefa.teste@exemplo.invalid', 'manual', 'em_atendimento', C3, now()) RETURNING id INTO L3;
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa, responsavel_id, aceito_em)
  VALUES (A, 'Teste Tarefa TL', 'tarefa.teste@exemplo.invalid', 'manual', 'em_atendimento', TL, now()) RETURNING id INTO LU;
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa)
  VALUES (A, 'Teste Tarefa sem resp', 'tarefa.teste@exemplo.invalid', 'manual', 'novo') RETURNING id INTO L0;
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa, responsavel_id)
  VALUES (A, 'Teste Tarefa C2 sem aceite', 'tarefa.teste@exemplo.invalid', 'manual', 'novo', C2) RETURNING id INTO LN;
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa)
  VALUES (B, 'Teste Tarefa org B', 'tarefa.teste@exemplo.invalid', 'manual', 'novo') RETURNING id INTO LB;
  INSERT INTO _l VALUES ('L2', L2), ('L3', L3), ('LU', LU), ('L0', L0), ('LN', LN), ('LB', LB);
  -- Uma tarefa em cada lead (gravada pelo servidor).
  INSERT INTO public.lead_tarefas (organization_id, lead_id, titulo, responsavel_id, criado_por)
  SELECT CASE WHEN k = 'LB' THEN B ELSE A END, id, 'Tarefa ' || k, NULL, NULL FROM _l;
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;

  -- 1-5. Quem vê quais tarefas (= quem vê quais leads).
  FOR _r IN SELECT * FROM (VALUES ('corretor Dois', C2, 'L2,LN'), ('corretor Tres', C3, 'L3'),
                                  ('TL (lider de Tres)', TL, 'L3,LU'), ('gestor (lider de Dois)', GES, 'L2,LN'),
                                  ('admin', ADM, 'L0,L2,L3,LN,LU')) v(quem, uid, esperado) LOOP
    PERFORM pg_temp.como(_r.uid);
    SET LOCAL ROLE authenticated;
    SELECT string_agg(l.k, ',' ORDER BY l.k) INTO _vis FROM public.lead_tarefas t JOIN _l l ON l.id = t.lead_id;
    -- Nunca mais do que os leads que já vê: tarefa visível sem o lead visível = 0.
    SELECT count(*) INTO _n FROM public.lead_tarefas t WHERE t.lead_id NOT IN (SELECT id FROM public.leads);
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('ve so as tarefas esperadas: ' || _r.quem,
      coalesce(_vis, '') = _r.esperado AND _n = 0, coalesce(_vis, '-') || ' / fora_da_visao=' || _n);
  END LOOP;

  -- 6. Navegador não grava direto na tabela (só SELECT).
  PERFORM pg_temp.como(C2);
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.lead_tarefas (organization_id, lead_id, titulo) VALUES (A, L2, 'direto');
    _err := 'gravou';
  EXCEPTION WHEN insufficient_privilege THEN _err := '42501';
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('insert direto recusado', _err = '42501', _err);
  BEGIN
    SET LOCAL ROLE authenticated;
    UPDATE public.lead_tarefas SET concluida = true WHERE lead_id = L2;
    _err := 'gravou';
  EXCEPTION WHEN insufficient_privilege THEN _err := '42501';
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('update direto recusado', _err = '42501', _err);
  BEGIN
    SET LOCAL ROLE authenticated;
    DELETE FROM public.lead_tarefas WHERE lead_id = L2;
    _err := 'apagou';
  EXCEPTION WHEN insufficient_privilege THEN _err := '42501';
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('delete direto recusado', _err = '42501', _err);

  -- 7. Corretor cria tarefa no próprio lead; não cria no lead de outro.
  PERFORM pg_temp.como(C2);
  SET LOCAL ROLE authenticated;
  T2 := public.lead_tarefa_criar(L2, '  Ligar para o cliente  ', current_date - 2);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'corretor cria tarefa no proprio lead',
    titulo = 'Ligar para o cliente' AND responsavel_id = C2 AND criado_por = C2 AND NOT concluida, titulo
    FROM public.lead_tarefas WHERE id = T2;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_criar(L3, 'Invadir');
    _err := 'criou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('corretor nao cria em lead de outro', _err = 'P0002', _err);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_criar(LN, 'Antes do aceite');
    _err := 'criou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('sem aceite nao cria tarefa', _err = '42501', _err);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_criar(L2, 'Para outro', NULL, C3);
    _err := 'criou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('responsavel da tarefa so eu ou o do lead', _err = '22023', _err);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_criar(L2, '   ');
    _err := 'criou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('titulo vazio recusado', _err = '22023', _err);

  -- 8. Concluir / reabrir / excluir a própria tarefa.
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_tarefa_concluir(T2, true);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'corretor conclui a propria tarefa',
    concluida AND concluida_por = C2 AND concluida_em IS NOT NULL, concluida::text FROM public.lead_tarefas WHERE id = T2;
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_tarefa_concluir(T2, false);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'corretor reabre a propria tarefa',
    NOT concluida AND concluida_por IS NULL AND concluida_em IS NULL, concluida::text FROM public.lead_tarefas WHERE id = T2;

  -- 9. Outro corretor não mexe (nem vê o lead); líder vê mas não mexe na tarefa de outro.
  PERFORM pg_temp.como(C3);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_excluir(T2);
    _err := 'excluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('outro corretor nao exclui tarefa alheia', _err = 'P0002', _err);
  SET LOCAL ROLE authenticated;
  T3 := public.lead_tarefa_criar(L3, 'Tarefa do Tres', current_date + 1);
  RESET ROLE;
  PERFORM pg_temp.como(TL);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_concluir(T3, true);
    _err := 'concluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('lider nao conclui tarefa criada pelo corretor', _err = '42501', _err);
  -- Líder cria tarefa para o corretor responsável do lead: o corretor passa a poder concluir.
  SET LOCAL ROLE authenticated;
  TX := public.lead_tarefa_criar(L3, 'Pedido do lider', NULL, C3);
  RESET ROLE;
  PERFORM pg_temp.como(C3);
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_tarefa_concluir(TX, true);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'responsavel conclui tarefa criada pelo lider', concluida, concluida::text
    FROM public.lead_tarefas WHERE id = TX;
  -- Gestor não vê o lead do Tres (outra equipe): não cria nem exclui lá.
  PERFORM pg_temp.como(GES);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_criar(L3, 'Gestor de fora');
    _err := 'criou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('gestor nao cria em lead fora da equipe', _err = 'P0002', _err);
  -- Admin vê tudo, mas a tarefa de outro não é dele: não exclui.
  PERFORM pg_temp.como(ADM);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_excluir(T3);
    _err := 'excluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('admin nao exclui tarefa de outro', _err = '42501', _err);
  SET LOCAL ROLE authenticated;
  TX := public.lead_tarefa_criar(L0, 'Admin no lead sem responsavel');
  PERFORM public.lead_tarefa_excluir(TX);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'admin cria e exclui a propria tarefa', count(*) = 0, count(*)::text
    FROM public.lead_tarefas WHERE id = TX;

  -- 9b. Tarefa órfã (sem criador nem responsável, gravada pelo servidor): o responsável do lead conclui; outro não.
  SELECT id INTO TX FROM public.lead_tarefas WHERE lead_id = L3 AND titulo = 'Tarefa L3';
  PERFORM pg_temp.como(TL);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_concluir(TX, true);
    _err := 'concluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('tarefa orfa: lider nao conclui', _err = '42501', _err);
  PERFORM pg_temp.como(C3);
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_tarefa_concluir(TX, true);
  PERFORM public.lead_tarefa_concluir(TX, false);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) SELECT 'tarefa orfa: responsavel do lead conclui/reabre', NOT concluida, concluida::text
    FROM public.lead_tarefas WHERE id = TX;
  -- 9c. Sem aceite: o responsável não conclui tarefa que o líder criou para ele (aceite antes de atender).
  PERFORM pg_temp.como(GES);
  SET LOCAL ROLE authenticated;
  TX := public.lead_tarefa_criar(LN, 'Pedido do gestor', NULL, C2);
  RESET ROLE;
  PERFORM pg_temp.como(C2);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_concluir(TX, true);
    _err := 'concluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('sem aceite nao conclui tarefa', _err = '42501', _err);
  -- 9d. Id inexistente e lead fora da visão dão a mesma resposta (não revela se existe).
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_excluir(gen_random_uuid());
    _err := 'excluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ':' || SQLERRM;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('id inexistente = mesma resposta de fora da visao',
    _err = 'P0002:Lead nao encontrado', _err);
  SELECT id INTO TX FROM public.lead_tarefas WHERE lead_id = L3 AND titulo = 'Tarefa L3';
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_excluir(TX);
    _err := 'excluiu';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ':' || SQLERRM;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('tarefa de lead fora da visao: P0002 Lead nao encontrado',
    _err = 'P0002:Lead nao encontrado', _err);

  -- 10. Resumo do quadro numa consulta: total/concluídas/próximo prazo pendente; só o que vê.
  PERFORM pg_temp.como(C2);
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_tarefa_criar(L2, 'Segunda', current_date + 5);
  TX := public.lead_tarefa_criar(L2, 'Terceira', current_date - 10);
  PERFORM public.lead_tarefa_concluir(TX, true);
  SELECT jsonb_object_agg(l.k, jsonb_build_array(r.total, r.concluidas, r.proximo_prazo - current_date)) INTO _j
    FROM public.lead_tarefas_resumo(ARRAY[L2, L3, LU, L0, LN, LB]) r JOIN _l l ON l.id = r.lead_id;
  RESET ROLE;
  -- L2: 'Tarefa L2' + Ligar (-2) + Segunda (+5) + Terceira (concluída) = 4 / 1 / prazo -2.
  -- LN: 'Tarefa LN' + 'Pedido do gestor' (9c) = 2 / 0 / sem prazo.
  INSERT INTO _t (nome, ok, info) VALUES ('resumo do quadro (corretor)',
    _j = '{"L2": [4, 1, -2], "LN": [2, 0, null]}'::jsonb, _j::text);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM count(*) FROM public.lead_tarefas_resumo(array_fill(L2, ARRAY[1001]));
    _err := 'aceitou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('resumo recusa lista acima de 1000', _err = '22023', _err);
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM count(*) FROM public.lead_tarefas_resumo(ARRAY[L2]);
    _err := 'executou';
  EXCEPTION WHEN insufficient_privilege THEN _err := '42501';
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('anonimo nao chama o resumo', _err = '42501', _err);

  -- 11. Módulo Leads desligado: nada aparece e não cria.
  UPDATE public.organization_modules SET enabled = false WHERE organization_id = A AND module = 'leads';
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.lead_tarefas;
  RESET ROLE;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_tarefa_criar(L0, 'Modulo off');
    _err := 'criou';
  EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('modulo desligado: nada visivel e nao cria', _n = 0 AND _err = '42501',
    _n || ' / ' || _err);
  UPDATE public.organization_modules SET enabled = true WHERE organization_id = A AND module = 'leads';

  -- 12. lead_opcoes: mesmas pessoas de antes, agora com avatar_url (comparado com _antes, se houver).
  FOR _r IN SELECT * FROM (VALUES ('admin', ADM), ('gestor', GES), ('TL', TL), ('corretor', C2)) v(quem, uid) LOOP
    PERFORM pg_temp.como(_r.uid);
    SET LOCAL ROLE authenticated;
    _j := public.lead_opcoes();
    RESET ROLE;
    SELECT bool_and(e ? 'avatar_url'), string_agg(e->>'id', ',' ORDER BY e->>'id') INTO _ok, _vis
      FROM jsonb_array_elements(_j->'responsaveis') e;
    INSERT INTO _t (nome, ok, info) SELECT 'lead_opcoes com foto e mesmas pessoas: ' || _r.quem,
      coalesce(_ok, true) AND (NOT EXISTS (SELECT 1 FROM _antes WHERE quem = _r.quem)
        OR (SELECT valor FROM _antes WHERE quem = _r.quem AND chave = 'ids') IS NOT DISTINCT FROM _vis)
      AND (NOT EXISTS (SELECT 1 FROM _antes WHERE quem = _r.quem)
        OR (SELECT valor FROM _antes WHERE quem = _r.quem AND chave = 'capturas') = (_j->'capturas')::text),
      coalesce(jsonb_array_length(_j->'responsaveis'), 0) || ' pessoas'
      || CASE WHEN EXISTS (SELECT 1 FROM _antes WHERE quem = _r.quem) THEN ' (comparado com antes)' ELSE '' END;
  END LOOP;
END $$;
