-- Dados 100% fictícios da suíte run-minha-producao-listas-org.sh (PR2a, t_19dc1a2c). Duas imobiliárias novas (A e B),
-- ids inventados. Roda como postgres dentro da transação DESFEITA do runner (gatilhos desligados só na carga).
--   A: AA admin · C1 corretor (equipe TA) · L1 team_leader, líder de TA · IN corretor sem equipe (só indica) ·
--      CO lançamento (coordena) · G1 gestor sem equipe · SE corretor sem equipe · C2 corretor (equipe TB, sem venda) ·
--      L2 team_leader, líder de TB · TT corretor de TESTE (@teste.com.br) · LA só-Locação ·
--      MU corretor com casa em A e vínculo extra ativo em B (multiunidade).
--   B: BA admin · CB corretor · GB gestor · LB team_leader, líder de TBB.
-- Vendas (período = ontem..hoje em São Paulo), todas em A salvo VB1:
--   V1 padrão: C1 captador 5000 + C1 vendedor 4000 (2 papéis, 1 venda) + L1 lider_captador 500 + IN indicador_vendedor 300
--   V2 lançamento: C1 corretor_vendedor 6000 + CO coordenador_lancamento 800
--   V3 padrão: SE captador 3000 + SE vendedor 2000 + G1 gestor 200 + indicador SEM cadastro (user_id nulo) 999
--   VB1 (org B): CB captador 7000 + CB vendedor 7000
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE _per AS SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date - 1) AS de,
                                 (now() AT TIME ZONE 'America/Sao_Paulo')::date AS ate;
INSERT INTO _ids VALUES
  ('A', 'a2c00000-0000-4000-8000-0000000000a0'), ('B', 'b2c00000-0000-4000-8000-0000000000b0'),
  ('AA', 'a2c00000-0000-4000-8000-000000000001'), ('C1', 'a2c00000-0000-4000-8000-000000000002'),
  ('L1', 'a2c00000-0000-4000-8000-000000000003'), ('IN', 'a2c00000-0000-4000-8000-000000000004'),
  ('CO', 'a2c00000-0000-4000-8000-000000000005'), ('G1', 'a2c00000-0000-4000-8000-000000000006'),
  ('SE', 'a2c00000-0000-4000-8000-000000000007'), ('C2', 'a2c00000-0000-4000-8000-000000000008'),
  ('L2', 'a2c00000-0000-4000-8000-000000000009'), ('TT', 'a2c00000-0000-4000-8000-00000000000a'),
  ('LA', 'a2c00000-0000-4000-8000-00000000000b'), ('MU', 'a2c00000-0000-4000-8000-00000000000c'),
  ('BA', 'b2c00000-0000-4000-8000-000000000001'), ('CB', 'b2c00000-0000-4000-8000-000000000002'),
  ('GB', 'b2c00000-0000-4000-8000-000000000003'), ('LB', 'b2c00000-0000-4000-8000-000000000004'),
  ('TA', 'a2c00000-0000-4000-8000-0000000000e1'), ('TB', 'a2c00000-0000-4000-8000-0000000000e2'),
  ('TBB', 'b2c00000-0000-4000-8000-0000000000e1');
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = _k $$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
  _u text; _s uuid; _o uuid;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-minha-producao-a', 'Imobiliaria Ficticia Producao A', 'ativa'),
    (B, 'teste-minha-producao-b', 'Imobiliaria Ficticia Producao B', 'ativa');
  INSERT INTO auth.users (id)
  SELECT pg_temp.id(k) FROM unnest(ARRAY['AA','C1','L1','IN','CO','G1','SE','C2','L2','TT','LA','MU','BA','CB','GB','LB']) k;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k,
         CASE WHEN k = 'TT' THEN 'producao-tt@teste.com.br' ELSE 'producao-' || lower(k) || '@exemplo.test' END, true,
         CASE WHEN k IN ('BA','CB','GB','LB') THEN B ELSE A END
    FROM unnest(ARRAY['AA','C1','L1','IN','CO','G1','SE','C2','L2','TT','LA','MU','BA','CB','GB','LB']) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('BA','CB','GB','LB') THEN B ELSE A END, pg_temp.id(k), true
    FROM unnest(ARRAY['AA','C1','L1','IN','CO','G1','SE','C2','L2','TT','LA','MU','BA','CB','GB','LB']) k;
  -- Multiunidade (já existe na produção, M7): a homologação ainda tem a trava de 1 org por pessoa; ela sai SÓ nesta
  -- transação desfeita para o MU ter vínculo extra ativo em B.
  ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS organization_members_one_org_per_user;
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (B, pg_temp.id('MU'), true);
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] IN ('BA','CB','GB','LB') THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','C1:corretor','L1:team_leader','IN:corretor',
      'CO:lancamento','G1:gestor','SE:corretor','C2:corretor','L2:team_leader','TT:corretor','LA:locacao','MU:corretor',
      'BA:admin','CB:corretor','GB:gestor','LB:team_leader']) r) s;
  INSERT INTO public.teams (id, nome, lider_id, organization_id) VALUES
    (pg_temp.id('TA'), 'Equipe Ficticia TA', pg_temp.id('L1'), A),
    (pg_temp.id('TB'), 'Equipe Ficticia TB', pg_temp.id('L2'), A),
    (pg_temp.id('TBB'), 'Equipe Ficticia TBB', pg_temp.id('LB'), B);
  INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('C1'), A), (pg_temp.id('TB'), pg_temp.id('C2'), A), (pg_temp.id('TBB'), pg_temp.id('CB'), B);
  INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, origem, organization_id) VALUES
    (pg_temp.id('C1'), pg_temp.id('TA'), now() - interval '30 days', 'carga_inicial', A),
    (pg_temp.id('C2'), pg_temp.id('TB'), now() - interval '30 days', 'carga_inicial', A),
    (pg_temp.id('CB'), pg_temp.id('TBB'), now() - interval '30 days', 'carga_inicial', B);

  -- Vendas: (chave, org, modalidade, código, corretor do cadastro, linhas papel:pessoa:valor; pessoa '-' = sem cadastro)
  FOR _u, _s IN SELECT * FROM (VALUES ('V1', gen_random_uuid()), ('V2', gen_random_uuid()), ('V3', gen_random_uuid()),
                                      ('VB1', gen_random_uuid())) v LOOP
    INSERT INTO _ids VALUES (_u, _s);
  END LOOP;
  INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_vendedor_id, status, modalidade,
    codigo_interno, imovel_id, valor_negociado, valor_total_comissao, data_assinatura)
  VALUES
    (pg_temp.id('V1'), A, pg_temp.id('C1'), pg_temp.id('C1'), pg_temp.id('C1'), 'contrato_assinado', 'padrao', '999999941-1', 'QA-PROD-V1', 500000, 9800, (now() AT TIME ZONE 'America/Sao_Paulo')::date),
    (pg_temp.id('V2'), A, pg_temp.id('CO'), NULL, NULL, 'ocorrencia_analise_financeiro', 'lancamento', '999999942-1', 'QA-PROD-V2', 600000, 6800, (now() AT TIME ZONE 'America/Sao_Paulo')::date),
    (pg_temp.id('V3'), A, pg_temp.id('SE'), pg_temp.id('SE'), pg_temp.id('SE'), 'contrato_assinado', 'padrao', '999999943-1', 'QA-PROD-V3', 300000, 6199, (now() AT TIME ZONE 'America/Sao_Paulo')::date),
    (pg_temp.id('VB1'), B, pg_temp.id('CB'), pg_temp.id('CB'), pg_temp.id('CB'), 'contrato_assinado', 'padrao', '999999944-1', 'QA-PROD-VB1', 700000, 14000, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  INSERT INTO public.sale_status_history (sale_id, organization_id, para, created_at)
  SELECT pg_temp.id(x[1]), pg_temp.id(x[2]), x[3]::public.sale_status, now() - interval '1 minute'
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['V1:A:contrato_assinado', 'V2:A:contrato_assinado',
      'V2:A:ocorrencia_analise_financeiro', 'V3:A:contrato_assinado', 'VB1:B:contrato_assinado']) r) s;
  FOR _u IN SELECT unnest(ARRAY['V1', 'V2', 'V3', 'VB1']) LOOP
    _o := gen_random_uuid();
    INSERT INTO _ids VALUES ('O' || _u, _o);
    INSERT INTO public.occurrences (id, sale_id, organization_id, status, valor_comissao)
    VALUES (_o, pg_temp.id(_u), CASE WHEN _u = 'VB1' THEN B ELSE A END, 'pendente', 10000);
  END LOOP;
  INSERT INTO public.occurrence_commissions (occurrence_id, organization_id, papel, user_id, valor, sem_cadastro_confirmado)
  SELECT pg_temp.id('O' || x[1]), CASE WHEN x[1] = 'VB1' THEN B ELSE A END, x[2],
         CASE WHEN x[3] = '-' THEN NULL ELSE pg_temp.id(x[3]) END, x[4]::numeric, x[3] = '-'
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY[
      'V1:corretor_captador:C1:5000', 'V1:corretor_vendedor:C1:4000', 'V1:lider_captador:L1:500',
      'V1:indicador_vendedor:IN:300',
      'V2:corretor_vendedor:C1:6000', 'V2:coordenador_lancamento:CO:800',
      'V3:corretor_captador:SE:3000', 'V3:corretor_vendedor:SE:2000', 'V3:gestor:G1:200', 'V3:indicador_captador:-:999',
      'VB1:corretor_captador:CB:7000', 'VB1:corretor_vendedor:CB:7000']) r) s;
  -- Lançamento: o vendedor também fica em sale_commission_extras (como nos casos reais), o que lhe dá visão da venda.
  INSERT INTO public.sale_commission_extras (sale_id, organization_id, papel, user_id, origem, lado, valor)
  VALUES (pg_temp.id('V2'), A, 'corretor_vendedor', pg_temp.id('C1'), 'vendedor', 'vendedor', 6000);
END $$;
SET LOCAL session_replication_role = origin;

-- Helpers: chamar uma RPC como uma pessoa (role authenticated + claims) e devolver jsonb; erro vira {"erro": SQLSTATE}.
CREATE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true); END $c$;
CREATE FUNCTION pg_temp.rpc(_k text, _sql text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  PERFORM pg_temp.como(pg_temp.id(_k)); SET LOCAL ROLE authenticated;
  BEGIN EXECUTE _sql INTO _r; EXCEPTION WHEN OTHERS THEN _r := jsonb_build_object('erro', SQLSTATE); END;
  RESET ROLE; RETURN _r; END $c$;
-- Lista de pessoas como chaves da fixture (ex.: ["C1","IN"]); quem não é da fixture vira "outro:<org>".
CREATE FUNCTION pg_temp.lista(_k text, _fn text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  _r := pg_temp.rpc(_k, format('SELECT coalesce(jsonb_agg(id), ''[]'') FROM public.%I()', _fn));
  IF _r ? 'erro' THEN RETURN _r; END IF;
  RETURN (SELECT coalesce(jsonb_agg(DISTINCT coalesce(i.k, 'outro:' || coalesce(p.organization_id::text, '?')) ORDER BY
            coalesce(i.k, 'outro:' || coalesce(p.organization_id::text, '?'))), '[]')
            FROM jsonb_array_elements_text(_r) e(v) LEFT JOIN _ids i ON i.v = e.v::uuid
            LEFT JOIN public.profiles p ON p.id = e.v::uuid);
END $c$;
-- Ranking "Minha produção" como mapa chave -> {v: vendas, c: comissão, cc: como corretor}.
CREATE FUNCTION pg_temp.prod(_k text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  _r := pg_temp.rpc(_k, format('SELECT public.desempenho_ranking_corretor_proprio_periodo(%L, %L)',
                                (SELECT de FROM _per), (SELECT ate FROM _per)));
  IF _r ? 'erro' THEN RETURN _r; END IF;
  RETURN (SELECT coalesce(jsonb_object_agg(coalesce(i.k, 'outro'), jsonb_build_object('v', (x->>'vendas_fechadas')::int,
            'c', (x->>'comissao')::numeric, 'cc', (x->>'comissao_como_corretor')::numeric)), '{}')
            FROM jsonb_array_elements(_r) x LEFT JOIN _ids i ON i.v = (x->>'corretor_id')::uuid);
END $c$;
-- Detalhe "Minha produção" de _alvo pedido por _k: {n: linhas, c: soma da comissão}.
CREATE FUNCTION pg_temp.det(_k text, _alvo text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  _r := pg_temp.rpc(_k, format('SELECT public.desempenho_detalhe_corretor_proprio_periodo(%L, %L, %L)',
                                (SELECT de FROM _per), (SELECT ate FROM _per), pg_temp.id(_alvo)));
  IF _r ? 'erro' THEN RETURN _r; END IF;
  RETURN jsonb_build_object('n', jsonb_array_length(_r),
                            'c', coalesce((SELECT sum((x->>'valor_comissao')::numeric) FROM jsonb_array_elements(_r) x), 0));
END $c$;
-- Meu Realizado da própria pessoa: {v, c}.
CREATE FUNCTION pg_temp.real(_k text) RETURNS jsonb LANGUAGE plpgsql AS $c$
BEGIN
  RETURN pg_temp.rpc(_k, format('SELECT jsonb_build_object(''v'', vendas, ''c'', comissao) FROM public.meu_realizado(%L, %L)',
                                 (SELECT de FROM _per), (SELECT ate FROM _per)));
END $c$;
-- Ranking de equipes (Desempenho) como mapa linha -> {v, c}; equipes pela chave da fixture.
CREATE FUNCTION pg_temp.equipes(_k text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  _r := pg_temp.rpc(_k, format('SELECT public.desempenho_ranking_periodo(%L, %L)', (SELECT de FROM _per), (SELECT ate FROM _per)));
  IF _r IS NULL OR _r ? 'erro' THEN RETURN coalesce(_r, 'null'::jsonb); END IF;
  RETURN jsonb_build_object(
    'linhas', (SELECT coalesce(jsonb_object_agg(CASE WHEN x->>'linha' = 'equipe' THEN coalesce(i.k, 'outra') ELSE x->>'linha' END,
                 jsonb_build_object('v', (x->>'vendas_fechadas')::int, 'c', (x->>'comissao')::numeric)), '{}')
                 FROM jsonb_array_elements(_r->'ranking_equipe') x LEFT JOIN _ids i ON i.v = (x->>'team_id')::uuid),
    'soma_linhas', (SELECT coalesce(sum((x->>'comissao')::numeric), 0) FROM jsonb_array_elements(_r->'ranking_equipe') x),
    'soma_pessoas', (SELECT coalesce(sum((x->>'comissao')::numeric), 0) FROM jsonb_array_elements(_r->'ranking_corretor') x));
END $c$;

INSERT INTO _t (nome, ok, info) SELECT 'controle: 4 vendas ficticias validas no periodo (3 em A, 1 em B)', count(*) = 4, count(*)::text
  FROM public.vendas_comerciais_validas() v
 WHERE v.sale_id IN (SELECT v FROM _ids WHERE k IN ('V1', 'V2', 'V3', 'VB1'))
   AND v.venda_em >= ((SELECT de FROM _per)::timestamp AT TIME ZONE 'America/Sao_Paulo');
INSERT INTO _t (nome, ok, info) SELECT 'controle: equipe vigente C1=TA, L1=TA, SE/IN/G1 sem equipe',
  public.equipe_vigente(pg_temp.id('C1'), now()) = pg_temp.id('TA') AND public.equipe_vigente(pg_temp.id('L1'), now()) = pg_temp.id('TA')
  AND public.equipe_vigente(pg_temp.id('SE'), now()) IS NULL AND public.equipe_vigente(pg_temp.id('IN'), now()) IS NULL
  AND public.equipe_vigente(pg_temp.id('G1'), now()) IS NULL, 'ok';
