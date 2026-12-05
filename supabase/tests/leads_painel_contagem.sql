-- Suíte de leads_painel_contagem (t_2cffae73, migration 20270215120000). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Pré-requisitos: _t, _ids, pg_temp.como, pg_temp.cont e leads_painel_contagem_base.sql. Só contagens.
-- Esperado (admin AA da org A): base = A1, A2(banco), A4, A5, A6, A7, A9 + 520 extras (A3 arquivado e A8 Reativação fora).
DO $$
DECLARE
  A uuid := 'a1c00000-0000-4000-8000-0000000000a0'; B uuid := 'b1c00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a1c00000-0000-4000-8000-000000000001'; GA uuid := 'a1c00000-0000-4000-8000-000000000002';
  C1 uuid := 'a1c00000-0000-4000-8000-000000000003'; GO uuid := 'a1c00000-0000-4000-8000-000000000004';
  C2 uuid := 'a1c00000-0000-4000-8000-000000000005'; LA uuid := 'a1c00000-0000-4000-8000-000000000006';
  FA uuid := 'a1c00000-0000-4000-8000-000000000007'; FI uuid := 'a1c00000-0000-4000-8000-000000000009';
  BA uuid := 'b1c00000-0000-4000-8000-000000000001'; CB uuid := 'b1c00000-0000-4000-8000-000000000002';
  r jsonb; r2 jsonb; _err text; _n int; _a8 uuid;
  com_aa jsonb; com_ga jsonb; com_go jsonb; com_c1 jsonb; sem_aa jsonb; sem_ga jsonb; sem_go jsonb; sem_c1 jsonb;
BEGIN
  -- 0) Reativação = só o dono do Reativo (Denis, 05/12/2026). Aqui ninguém é dono (reativo_dono_id NULL): admin,
  --    gestor, TL e corretor recebem contagens IDÊNTICAS com e sem os leads R1..R3 (e A8) da Reativação na fixture.
  com_aa := pg_temp.cont(AA); com_ga := pg_temp.cont(GA); com_go := pg_temp.cont(GO); com_c1 := pg_temp.cont(C1);
  BEGIN
    SET LOCAL session_replication_role = replica;
    DELETE FROM public.leads WHERE id IN (SELECT v FROM _ids WHERE k IN ('R1', 'R2', 'R3', 'A8'));
    SET LOCAL session_replication_role = origin;
    sem_aa := pg_temp.cont(AA); sem_ga := pg_temp.cont(GA); sem_go := pg_temp.cont(GO); sem_c1 := pg_temp.cont(C1);
    RAISE EXCEPTION 'desfaz_sem_reativacao';  -- volta os leads apagados (savepoint do bloco)
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  SELECT count(*) INTO _n FROM public.leads WHERE id IN (SELECT v FROM _ids WHERE k IN ('R1', 'R2', 'R3', 'A8'));
  INSERT INTO _t (nome, ok, info) VALUES ('controle: leads da Reativacao de volta depois da comparacao', _n = 4, _n::text);
  INSERT INTO _t (nome, ok, info) VALUES ('Reativacao: admin NAO dono = contagem sem os leads da Reativacao', com_aa = sem_aa, com_aa::text);
  INSERT INTO _t (nome, ok, info) VALUES ('Reativacao: gestor = contagem sem os leads da Reativacao', com_ga = sem_ga, com_ga::text);
  INSERT INTO _t (nome, ok, info) VALUES ('Reativacao: team leader = contagem sem os leads da Reativacao', com_go = sem_go, com_go::text);
  INSERT INTO _t (nome, ok, info) VALUES ('Reativacao: corretor C1 (responsavel de R2/R3) = contagem sem eles', com_c1 = sem_c1, com_c1::text);
  -- Sobreposição Reativação × banco: R1 está no banco e sem responsável; não entra no no_banco (A2 + AB = 2, não 3).
  SELECT count(*) INTO _n FROM public.leads WHERE organization_id = A AND arquivado_em IS NULL AND no_banco_desde IS NOT NULL;
  INSERT INTO _t (nome, ok, info) VALUES ('Reativacao no banco sem dono (R1) fora do no_banco (geral e venda)',
    _n = 3 AND (com_aa->>'no_banco')::int = 2 AND (com_aa->'por_transacao'->'venda'->>'no_banco')::int = 2,
    'banco na tabela=' || _n || ' rpc=' || (com_aa->>'no_banco'));

  -- 1) Admin vê a imobiliária inteira, sem limite de 500.
  r := pg_temp.cont(AA);
  INSERT INTO _t (nome, ok, info) VALUES ('admin: numeros da org inteira (526 > 500)',
    r @> '{"total":526,"abertos":524,"ganhos":1,"perdidos":1,"sem_responsavel":1,"no_banco":2,"taxa_ganho":50}', r::text);
  INSERT INTO _t (nome, ok, info) VALUES ('admin: total = abertos + ganhos + perdidos',
    (r->>'total')::int = (r->>'abertos')::int + (r->>'ganhos')::int + (r->>'perdidos')::int, r->>'total');
  INSERT INTO _t (nome, ok, info) VALUES ('admin: por_etapa sem o banco nem arquivado',
    r->'por_etapa' = '{"novo":522,"em_atendimento":1,"proposta":1,"ganho":1,"perdido":1}', (r->'por_etapa')::text);
  INSERT INTO _t (nome, ok, info) VALUES ('admin: por_transacao (locacao = A9; venda = resto)',
    r->'por_transacao'->'locacao' @> '{"total":1,"abertos":1,"no_banco":0}'
      AND r->'por_transacao'->'venda' @> '{"total":525,"no_banco":2}',
    (r->'por_transacao')::text);
  -- Leads no banco (A2, AB) e arquivado (A3) não entram em abertos; Reativação (A8) fica fora.
  INSERT INTO _t (nome, ok, info) VALUES ('banco e arquivado fora de abertos; Reativacao fora de tudo',
    (r->>'abertos')::int = 524 AND (r->>'no_banco')::int = 2, r->>'abertos');
  -- Paridade com a consulta direta da SPEC 8.1 (como postgres, regra da Reativação do banco).
  SELECT count(*) INTO _n FROM public.leads
   WHERE organization_id = A AND arquivado_em IS NULL AND NOT (reativacao AND reativo_distribuido_em IS NULL)
     AND no_banco_desde IS NULL;
  INSERT INTO _t (nome, ok, info) VALUES ('paridade: RPC = consulta direta da SPEC 8.1', (r->>'total')::int = _n, _n::text);
  -- Filtro "Meus" pelo admin.
  r2 := pg_temp.cont(AA, C1);
  INSERT INTO _t (nome, ok, info) VALUES ('admin com _responsavel = C1: so os do C1',
    r2 @> '{"total":3,"abertos":1,"ganhos":1,"perdidos":1,"no_banco":1}', r2::text);

  -- 2) Gestor vê a equipe que lidera (C1) + os próprios (A9); não vê C2 nem os sem responsável.
  --    SPEC 9.1: gestor recebe "No banco" (AB, do C1), no geral e por transação.
  r := pg_temp.cont(GA);
  INSERT INTO _t (nome, ok, info) VALUES ('gestor: so a propria equipe e os proprios, com no_banco',
    r @> '{"total":4,"abertos":2,"ganhos":1,"perdidos":1,"no_banco":1,"sem_responsavel":0}'
      AND r->'por_transacao'->'venda' @> '{"no_banco":1}' AND r->'por_transacao'->'locacao' @> '{"no_banco":0}', r::text);
  -- 3) Team Leader vê a equipe dele (C2: A6 + 520); sem a chave no_banco (SPEC 9.1: só admin/gestor).
  r := pg_temp.cont(GO);
  INSERT INTO _t (nome, ok, info) VALUES ('team leader: so a propria equipe (nao ve a do gestor GA)',
    r @> '{"total":521,"abertos":521,"ganhos":0}', r::text);
  INSERT INTO _t (nome, ok, info) VALUES ('team leader: NAO recebe no_banco (geral nem por transacao)',
    NOT (r ? 'no_banco') AND NOT (r->'por_transacao'->'venda' ? 'no_banco')
      AND NOT (r->'por_transacao'->'locacao' ? 'no_banco'), r::text);
  -- 4) Corretor só os seus.
  r := pg_temp.cont(C1);
  INSERT INTO _t (nome, ok, info) VALUES ('corretor C1: so os proprios',
    r @> '{"total":3,"abertos":1,"ganhos":1,"perdidos":1,"taxa_ganho":50}', r::text);
  -- NEGATIVO SPEC 9.1: C1 é dono de AB (no banco) e a RLS lhe mostra esse lead, mas a RPC não revela a contagem.
  PERFORM pg_temp.como(C1);
  _a8 := (SELECT v FROM _ids WHERE k = 'AB');  -- id lido antes de trocar de papel (_ids é tabela temporária do postgres)
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = _a8;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('controle: corretor C1 enxerga pela RLS o proprio lead no banco (AB)', _n = 1, _n::text);
  INSERT INTO _t (nome, ok, info) VALUES ('corretor dono com lead no banco: RPC NAO revela no_banco (geral nem por transacao)',
    NOT (r ? 'no_banco') AND NOT (r->'por_transacao'->'venda' ? 'no_banco')
      AND NOT (r->'por_transacao'->'locacao' ? 'no_banco') AND r::text NOT LIKE '%no_banco%', r::text);
  r := pg_temp.cont(C1, C2);
  INSERT INTO _t (nome, ok, info) VALUES ('corretor C1 pedindo os do C2: zero (RLS)', r @> '{"total":0,"abertos":0}', r::text);
  r := pg_temp.cont(C2);
  INSERT INTO _t (nome, ok, info) VALUES ('corretor C2: nao ve os do C1', r @> '{"total":521,"ganhos":0,"perdidos":0}', r::text);
  -- 5) Só-Locação e só-fotógrafo recebem erro; financeiro sem acesso a leads não vê nenhum.
  r := pg_temp.cont(LA);
  INSERT INTO _t (nome, ok, info) VALUES ('so-Locacao: erro 42501', r->>'erro' = '42501', r::text);
  r := pg_temp.cont(FA);
  INSERT INTO _t (nome, ok, info) VALUES ('so-fotografo: erro 42501', r->>'erro' = '42501', r::text);
  r := pg_temp.cont(FI);
  INSERT INTO _t (nome, ok, info) VALUES ('financeiro sem papel de leads: zero leads e sem no_banco',
    r @> '{"total":0}' AND r::text NOT LIKE '%no_banco%', r::text);
  -- 6) anon não executa.
  _err := NULL;
  SET LOCAL ROLE anon;
  BEGIN PERFORM public.leads_painel_contagem(NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('anon: sem permissao (42501)', _err = '42501', coalesce(_err, 'passou'));
  -- 7) Módulo Leads desligado: erro.
  UPDATE public.organization_modules SET enabled = false WHERE organization_id = A AND module = 'leads';
  r := pg_temp.cont(AA);
  INSERT INTO _t (nome, ok, info) VALUES ('modulo leads desligado: erro 42501', r->>'erro' = '42501', r::text);
  UPDATE public.organization_modules SET enabled = true WHERE organization_id = A AND module = 'leads';

  -- 8) NEGATIVO 2 organizações (SPEC 7.2): B ganha 10 leads; A continua idêntico; B vê só B.
  r := pg_temp.cont(AA);
  r2 := pg_temp.cont(BA);
  INSERT INTO _t (nome, ok, info) VALUES ('org B antes: admin B ve zero', r2 @> '{"total":0,"no_banco":0}', r2::text);
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, responsavel_id, no_banco_desde, motivo_perda_id, simulado)
  SELECT B, 'Teste Painel B ' || g, '159000091' || lpad(g::text, 2, '0'), 'manual', CASE WHEN g <= 2 THEN 'ganho' WHEN g = 3 THEN 'perdido' ELSE 'novo' END,
         CASE WHEN g = 10 THEN NULL ELSE CB END, CASE WHEN g = 10 THEN now() END,
         CASE WHEN g = 3 THEN (SELECT v FROM _ids WHERE k = 'MB') END, false
    FROM generate_series(1, 10) g;
  INSERT INTO _t (nome, ok, info) SELECT '2 orgs: admin de A identico depois dos 10 leads de B', pg_temp.cont(AA) = r, (pg_temp.cont(AA))::text;
  r2 := pg_temp.cont(BA);
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de B ve so B',
    r2 @> '{"total":9,"abertos":6,"ganhos":2,"perdidos":1,"no_banco":1,"taxa_ganho":67}', r2::text);
  -- Admin de A pedindo o corretor de B: zero (filtro de organização + RLS).
  r2 := pg_temp.cont(AA, CB);
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de A pedindo o corretor de B = zero', r2 @> '{"total":0,"no_banco":0}', r2::text);
  r2 := pg_temp.cont(CB);
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: corretor de B ve so os seus (nao ve A), sem no_banco',
    r2 @> '{"total":9}' AND NOT (r2 ? 'no_banco'), r2::text);

  -- 9) Dono da Reativação: a RLS entrega A8 a ele, mas a contagem tira (mesma regra da tela, foraDoReativo).
  UPDATE public.lead_config SET reativo_dono_id = AA WHERE organization_id = A;
  PERFORM pg_temp.como(AA);
  _a8 := (SELECT v FROM _ids WHERE k = 'A8');
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = _a8;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('controle: dono da Reativacao enxerga A8 pela RLS', _n = 1, _n::text);
  INSERT INTO _t (nome, ok, info) SELECT 'dono da Reativacao: contagem igual (A8 fora)', pg_temp.cont(AA) = r, (pg_temp.cont(AA))::text;
  -- 9b) Dono × R1 (Reativação + no banco + sem responsável; devolução 4 do revisor / decisão do MAX Principal):
  --     com reativo_dono_id = AA, a RLS entrega R1 ao dono, mas a RPC chamada por ele devolve os MESMOS números
  --     (total, abertos, ganhos, perdidos, no_banco geral e por transação) da fixture sem os leads da Reativação.
  PERFORM pg_temp.como(AA);
  _a8 := (SELECT v FROM _ids WHERE k = 'R1');
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads
   WHERE id = _a8 AND reativacao AND no_banco_desde IS NOT NULL AND responsavel_id IS NULL;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('controle: dono da Reativacao enxerga R1 (Reativacao + banco + sem dono) pela RLS', _n = 1, _n::text);
  com_aa := pg_temp.cont(AA);
  BEGIN
    SET LOCAL session_replication_role = replica;
    DELETE FROM public.leads WHERE id IN (SELECT v FROM _ids WHERE k IN ('R1', 'R2', 'R3', 'A8'));
    SET LOCAL session_replication_role = origin;
    sem_aa := pg_temp.cont(AA);
    RAISE EXCEPTION 'desfaz_sem_reativacao_dono';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  INSERT INTO _t (nome, ok, info) VALUES ('dono da Reativacao (ve R1): total/abertos/ganhos/perdidos/no_banco geral e por transacao = fixture sem Reativacao',
    sem_aa IS NOT NULL
      AND (com_aa->>'total') = (sem_aa->>'total') AND (com_aa->>'abertos') = (sem_aa->>'abertos')
      AND (com_aa->>'ganhos') = (sem_aa->>'ganhos') AND (com_aa->>'perdidos') = (sem_aa->>'perdidos')
      AND (com_aa->>'no_banco') IS NOT NULL AND (com_aa->>'no_banco') = (sem_aa->>'no_banco')
      AND (com_aa->'por_transacao'->'venda') = (sem_aa->'por_transacao'->'venda')
      AND (com_aa->'por_transacao'->'locacao') = (sem_aa->'por_transacao'->'locacao')
      AND (com_aa->'por_transacao'->'venda'->>'no_banco') IS NOT NULL
      AND (com_aa->'por_transacao'->'locacao'->>'no_banco') IS NOT NULL,
    'com=' || com_aa::text || ' sem=' || coalesce(sem_aa::text, 'null'));
  INSERT INTO _t (nome, ok, info) VALUES ('dono da Reativacao: JSON inteiro identico ao da fixture sem Reativacao; R1 fora do no_banco (2, nao 3)',
    com_aa = sem_aa AND (com_aa->>'no_banco')::int = 2 AND (com_aa->'por_transacao'->'venda'->>'no_banco')::int = 2,
    'no_banco=' || (com_aa->>'no_banco'));
  UPDATE public.lead_config SET reativo_dono_id = NULL WHERE organization_id = A;
  -- Distribuído: sai do Reativo e passa a contar como lead normal do corretor.
  SET LOCAL session_replication_role = replica;
  UPDATE public.leads SET reativo_distribuido_em = now(), responsavel_id = C1 WHERE id = (SELECT v FROM _ids WHERE k = 'A8');
  SET LOCAL session_replication_role = origin;
  r2 := pg_temp.cont(AA);
  INSERT INTO _t (nome, ok, info) VALUES ('Reativacao distribuida passa a contar (+1 aberto)',
    (r2->>'abertos')::int = (r->>'abertos')::int + 1, r2->>'abertos');

  -- 10) Só leitura: nenhuma linha de leads mudou por chamar a função.
  INSERT INTO _t (nome, ok, info) SELECT 'funcao e SECURITY INVOKER, STABLE e sem anon',
    NOT p.prosecdef AND p.provolatile = 's' AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE'), coalesce(p.proacl::text, '')
    FROM pg_proc p WHERE p.oid = 'public.leads_painel_contagem(uuid)'::regprocedure;
END $$;
