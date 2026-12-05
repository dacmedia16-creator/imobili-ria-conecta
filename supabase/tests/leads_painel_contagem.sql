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
BEGIN
  -- 1) Admin vê a imobiliária inteira, sem limite de 500.
  r := pg_temp.cont(AA);
  INSERT INTO _t (nome, ok, info) VALUES ('admin: numeros da org inteira (526 > 500)',
    r @> '{"total":526,"abertos":524,"ganhos":1,"perdidos":1,"sem_responsavel":1,"no_banco":1,"taxa_ganho":50}', r::text);
  INSERT INTO _t (nome, ok, info) VALUES ('admin: total = abertos + ganhos + perdidos',
    (r->>'total')::int = (r->>'abertos')::int + (r->>'ganhos')::int + (r->>'perdidos')::int, r->>'total');
  INSERT INTO _t (nome, ok, info) VALUES ('admin: por_etapa sem o banco nem arquivado',
    r->'por_etapa' = '{"novo":522,"em_atendimento":1,"proposta":1,"ganho":1,"perdido":1}', (r->'por_etapa')::text);
  INSERT INTO _t (nome, ok, info) VALUES ('admin: por_transacao (locacao = A9; venda = resto)',
    r->'por_transacao'->'locacao' @> '{"total":1,"abertos":1}' AND r->'por_transacao'->'venda' @> '{"total":525,"no_banco":1}',
    (r->'por_transacao')::text);
  -- Lead no banco (A2) e arquivado (A3) não entram em abertos; Reativação (A8) fica fora.
  INSERT INTO _t (nome, ok, info) VALUES ('banco e arquivado fora de abertos; Reativacao fora de tudo',
    (r->>'abertos')::int = 524 AND (r->>'no_banco')::int = 1, r->>'abertos');
  -- Paridade com a consulta direta da SPEC 8.1 (como postgres, regra da Reativação do banco).
  SELECT count(*) INTO _n FROM public.leads
   WHERE organization_id = A AND arquivado_em IS NULL AND NOT (reativacao AND reativo_distribuido_em IS NULL)
     AND no_banco_desde IS NULL;
  INSERT INTO _t (nome, ok, info) VALUES ('paridade: RPC = consulta direta da SPEC 8.1', (r->>'total')::int = _n, _n::text);
  -- Filtro "Meus" pelo admin.
  r2 := pg_temp.cont(AA, C1);
  INSERT INTO _t (nome, ok, info) VALUES ('admin com _responsavel = C1: so os do C1',
    r2 @> '{"total":3,"abertos":1,"ganhos":1,"perdidos":1}', r2::text);

  -- 2) Gestor vê a equipe que lidera (C1) + os próprios (A9); não vê C2 nem os sem responsável.
  r := pg_temp.cont(GA);
  INSERT INTO _t (nome, ok, info) VALUES ('gestor: so a propria equipe e os proprios',
    r @> '{"total":4,"abertos":2,"ganhos":1,"perdidos":1,"no_banco":0,"sem_responsavel":0}', r::text);
  -- 3) Team Leader vê a equipe dele (C2: A6 + 520).
  r := pg_temp.cont(GO);
  INSERT INTO _t (nome, ok, info) VALUES ('team leader: so a propria equipe (nao ve a do gestor GA)',
    r @> '{"total":521,"abertos":521,"ganhos":0}', r::text);
  -- 4) Corretor só os seus.
  r := pg_temp.cont(C1);
  INSERT INTO _t (nome, ok, info) VALUES ('corretor C1: so os proprios',
    r @> '{"total":3,"abertos":1,"ganhos":1,"perdidos":1,"taxa_ganho":50,"no_banco":0}', r::text);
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
  INSERT INTO _t (nome, ok, info) VALUES ('financeiro sem papel de leads: zero leads', r @> '{"total":0,"no_banco":0}', r::text);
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
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: corretor de B ve so os seus (nao ve A)', r2 @> '{"total":9,"no_banco":0}', r2::text);

  -- 9) Dono da Reativação: a RLS entrega A8 a ele, mas a contagem tira (mesma regra da tela, foraDoReativo).
  UPDATE public.lead_config SET reativo_dono_id = AA WHERE organization_id = A;
  PERFORM pg_temp.como(AA);
  _a8 := (SELECT v FROM _ids WHERE k = 'A8');
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = _a8;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('controle: dono da Reativacao enxerga A8 pela RLS', _n = 1, _n::text);
  INSERT INTO _t (nome, ok, info) SELECT 'dono da Reativacao: contagem igual (A8 fora)', pg_temp.cont(AA) = r, (pg_temp.cont(AA))::text;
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
