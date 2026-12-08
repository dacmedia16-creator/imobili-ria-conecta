-- Gestão Diária, painel por corretor (t_15372fcf): fixture sintética org A × org B. Dados FICTÍCIOS.
-- Só dentro de BEGIN … ROLLBACK (supabase/tests/run-gestao-diaria-painel.sh). Nunca produção.
-- Meses relativos ao dia de hoje (SP): m0 = mês atual, m1 = mês anterior (mês das contagens).
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _fx (k text PRIMARY KEY, v uuid);
INSERT INTO _fx (k, v) VALUES
  ('org_a', 'e3000000-0000-4000-8000-0000000000a0'), ('org_b', 'e3000000-0000-4000-8000-0000000000b0'),
  ('t1', 'e3000000-0000-4000-8000-0000000000e1'), ('t2', 'e3000000-0000-4000-8000-0000000000e2'),
  ('t3', 'e3000000-0000-4000-8000-0000000000e3'), ('tb', 'e3000000-0000-4000-8000-0000000000eb'),
  ('c1', 'e3000000-0000-4000-8000-00000000a001'),   -- corretor da T1
  ('c2', 'e3000000-0000-4000-8000-00000000a002'),   -- corretor da T2
  ('c3', 'e3000000-0000-4000-8000-00000000a003'),   -- corretor da T3 (sem lançamento: aparece com zeros)
  ('csem', 'e3000000-0000-4000-8000-00000000a004'), -- corretor sem equipe ("Sem equipe", só empresa toda)
  ('tl1', 'e3000000-0000-4000-8000-00000000a005'),  -- team leader, líder da T1
  ('g1', 'e3000000-0000-4000-8000-00000000a006'),   -- gestor, líder da T2
  ('g0', 'e3000000-0000-4000-8000-00000000a007'),   -- gestor sem equipe
  ('tl0', 'e3000000-0000-4000-8000-00000000a008'),  -- team leader sem equipe
  ('adm', 'e3000000-0000-4000-8000-00000000a009'),  -- admin puro
  ('sa', 'e3000000-0000-4000-8000-00000000a00a'),   -- super_admin (dono) puro
  ('fin', 'e3000000-0000-4000-8000-00000000a00b'),  -- financeiro
  ('ina', 'e3000000-0000-4000-8000-00000000a00c'),  -- corretor inativo
  ('admb', 'e3000000-0000-4000-8000-00000000b001'), -- admin da org B
  ('corb', 'e3000000-0000-4000-8000-00000000b002'), -- corretor da org B (equipe TB)
  ('cl1', 'e3000000-0000-4000-8000-00000000a00d');  -- co-líder (team_leader) da T1 via team_co_leaders, não titular
CREATE FUNCTION pg_temp.fx(_k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM _fx WHERE k = _k $$;
CREATE TEMP TABLE _mes AS
  SELECT date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date AS m0,
         (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) - interval '1 month')::date AS m1,
         date_trunc('year', (now() AT TIME ZONE 'America/Sao_Paulo'))::date AS jan;
CREATE FUNCTION pg_temp.m(_k text) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE _k WHEN 'm0' THEN m0 WHEN 'm1' THEN m1 WHEN 'jan' THEN jan END FROM _mes $$;

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.fx('org_a'), 'teste-gdp-a', 'Imobiliaria GDP A', 'ativa'),
  (pg_temp.fx('org_b'), 'teste-gdp-b', 'Imobiliaria GDP B', 'ativa');
INSERT INTO auth.users (id) SELECT v FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT LIKE 't_' ON CONFLICT DO NOTHING;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT v, 'Pessoa ' || k, k || '@gdp.test', k <> 'ina',
         CASE WHEN k IN ('admb', 'corb') THEN pg_temp.fx('org_b') ELSE pg_temp.fx('org_a') END
    FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT IN ('t1', 't2', 't3', 'tb');
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('admb', 'corb') THEN pg_temp.fx('org_b') ELSE pg_temp.fx('org_a') END, v, true
    FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT IN ('t1', 't2', 't3', 'tb');
INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.fx(k), r::public.app_role, pg_temp.fx(o) FROM (VALUES
    ('c1', 'corretor', 'org_a'), ('c2', 'corretor', 'org_a'), ('c3', 'corretor', 'org_a'),
    ('csem', 'corretor', 'org_a'), ('tl1', 'team_leader', 'org_a'), ('g1', 'gestor', 'org_a'),
    ('g0', 'gestor', 'org_a'), ('tl0', 'team_leader', 'org_a'), ('adm', 'admin', 'org_a'),
    ('sa', 'super_admin', 'org_a'), ('fin', 'financeiro', 'org_a'), ('ina', 'corretor', 'org_a'),
    ('cl1', 'team_leader', 'org_a'),
    ('admb', 'admin', 'org_b'), ('corb', 'corretor', 'org_b')) AS x(k, r, o);
INSERT INTO public.teams (id, nome, lider_id, organization_id, created_at) VALUES
  (pg_temp.fx('t1'), 'GDP Equipe 1', pg_temp.fx('tl1'), pg_temp.fx('org_a'), now() - interval '3 years'),
  (pg_temp.fx('t2'), 'GDP Equipe 2', pg_temp.fx('g1'), pg_temp.fx('org_a'), now() - interval '3 years'),
  (pg_temp.fx('t3'), 'GDP Equipe 3', NULL, pg_temp.fx('org_a'), now() - interval '3 years'),
  (pg_temp.fx('tb'), 'GDP Equipe B', pg_temp.fx('admb'), pg_temp.fx('org_b'), now() - interval '3 years');
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
  (pg_temp.fx('t1'), pg_temp.fx('c1'), pg_temp.fx('org_a')), (pg_temp.fx('t2'), pg_temp.fx('c2'), pg_temp.fx('org_a')),
  (pg_temp.fx('t3'), pg_temp.fx('c3'), pg_temp.fx('org_a')), (pg_temp.fx('tb'), pg_temp.fx('corb'), pg_temp.fx('org_b'));
INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, organization_id) VALUES
  (pg_temp.fx('c1'), pg_temp.fx('t1'), now() - interval '2 years', pg_temp.fx('org_a')),
  (pg_temp.fx('c2'), pg_temp.fx('t2'), now() - interval '2 years', pg_temp.fx('org_a')),
  (pg_temp.fx('c3'), pg_temp.fx('t3'), now() - interval '2 years', pg_temp.fx('org_a')),
  (pg_temp.fx('tl1'), pg_temp.fx('t1'), now() - interval '2 years', pg_temp.fx('org_a')),
  (pg_temp.fx('g1'), pg_temp.fx('t2'), now() - interval '2 years', pg_temp.fx('org_a')),
  (pg_temp.fx('cl1'), pg_temp.fx('t1'), now() - interval '2 years', pg_temp.fx('org_a')),
  (pg_temp.fx('corb'), pg_temp.fx('tb'), now() - interval '2 years', pg_temp.fx('org_b'));

-- Co-líder com VÍNCULO EXPLÍCITO (team_co_leaders), sem ser o lider_id da equipe.
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id)
  VALUES (pg_temp.fx('t1'), pg_temp.fx('cl1'), pg_temp.fx('org_a'));

-- Diário (fora do trigger de validação, que limita o dia a hoje-31: a fixture precisa de meses passados).
INSERT INTO public.carreira_diario (organization_id, user_id, dia, tipo, quantidade)
  SELECT pg_temp.fx(o), pg_temp.fx(k), d, t, q FROM (VALUES
    -- c1 no mês m1: 1º dia e último dia contam; último dia de m1-1 e 1º dia de m0 NÃO contam.
    ('org_a', 'c1', pg_temp.m('m1'), 'ligacao', 2),
    ('org_a', 'c1', (pg_temp.m('m0') - 1), 'ligacao', 3),
    ('org_a', 'c1', (pg_temp.m('m1') - 1), 'ligacao', 100),
    ('org_a', 'c1', pg_temp.m('m0'), 'ligacao', 150),
    ('org_a', 'c1', pg_temp.m('m1') + 9, 'v1', 5),
    ('org_a', 'c1', pg_temp.m('m1') + 9, 'visita', 7),            -- tipo antigo: fora do painel
    ('org_a', 'c1', pg_temp.m('m1') + 10, 'visita_comprador', 1),
    -- virada de ano: 31/12 do ano anterior e 1º/01 do ano atual (tipo v2 só aqui)
    ('org_a', 'c1', (pg_temp.m('jan') - 1), 'v2', 11),
    ('org_a', 'c1', pg_temp.m('jan'), 'v2', 13),
    ('org_a', 'c2', pg_temp.m('m1') + 4, 'acm', 4),
    ('org_a', 'tl1', pg_temp.m('m1') + 4, 'ligacao', 6),
    ('org_a', 'g1', pg_temp.m('m1') + 4, 'ligacao', 8),
    ('org_a', 'csem', pg_temp.m('m1') + 4, 'ligacao', 10),
    ('org_a', 'adm', pg_temp.m('m1') + 4, 'ligacao', 50),           -- admin puro: não aparece no painel
    ('org_b', 'corb', pg_temp.m('m1') + 4, 'ligacao', 9)) AS x(o, k, d, t, q);

-- Captações exclusivas (critério de meu_diario_contagens).
INSERT INTO public.exclusive_captures (organization_id, captor_id, created_by, template, status, signed_on,
                                       captador_original_id, discarded_at)
  SELECT pg_temp.fx('org_a'), pg_temp.fx(cap), pg_temp.fx(cap), 'campolim', st, s, pg_temp.fx(orig), desc_
    FROM (VALUES
      ('c1', 'aprovada', pg_temp.m('m1') + 14, NULL, NULL::timestamptz),           -- conta (c1)
      ('c2', 'aprovada', pg_temp.m('m1') + 2, 'c1', NULL::timestamptz),            -- transferida: conta p/ c1
      ('c1', 'aprovada', pg_temp.m('m0'), NULL, NULL::timestamptz),                -- mês seguinte: não
      ('c1', 'aprovada', pg_temp.m('m1') + 3, NULL, now()),                        -- descartada: não
      ('c1', 'rascunho', pg_temp.m('m1') + 3, NULL, NULL::timestamptz),            -- não aprovada: não
      ('c2', 'aprovada', (pg_temp.m('m0') - 1), NULL, NULL::timestamptz))          -- c2, último dia de m1: conta
      AS x(cap, st, s, orig, desc_);

-- Vendas (critério de metas_equipe_realizado: lados, pela data da assinatura em SP).
CREATE TEMP TABLE _v (k text, sale uuid, occ uuid, cap text, ven text, st text, em timestamptz);
INSERT INTO _v VALUES
  ('s1', gen_random_uuid(), gen_random_uuid(), 'c1', 'c2', 'contrato_assinado', (pg_temp.m('m1') + 9)::timestamp AT TIME ZONE 'America/Sao_Paulo' + interval '12 hours'),
  ('s2', gen_random_uuid(), gen_random_uuid(), 'c1', 'c1', 'contrato_assinado', (pg_temp.m('m1') + 19)::timestamp AT TIME ZONE 'America/Sao_Paulo' + interval '12 hours'),
  ('s3', gen_random_uuid(), gen_random_uuid(), 'c1', 'c1', 'cancelada', (pg_temp.m('m1') + 9)::timestamp AT TIME ZONE 'America/Sao_Paulo' + interval '12 hours'),
  -- 23:30 do último dia de m1-1 em São Paulo (02:30 UTC do 1º dia de m1): é do mês ANTERIOR a m1.
  ('s4', gen_random_uuid(), gen_random_uuid(), 'c1', 'c1', 'contrato_assinado', pg_temp.m('m1')::timestamp AT TIME ZONE 'UTC' + interval '2 hours 30 minutes');
INSERT INTO public.sales (id, corretor_id, organization_id, status, corretor_captador_id, corretor_vendedor_id,
                          valor_negociado, valor_total_comissao)
  SELECT sale, pg_temp.fx(ven), pg_temp.fx('org_a'), st::public.sale_status, pg_temp.fx(cap), pg_temp.fx(ven), 500000, 25000 FROM _v;
INSERT INTO public.sale_status_history (sale_id, para, organization_id, created_at)
  SELECT sale, 'contrato_assinado', pg_temp.fx('org_a'), em FROM _v;
INSERT INTO public.occurrences (id, sale_id, organization_id) SELECT occ, sale, pg_temp.fx('org_a') FROM _v;
INSERT INTO public.occurrence_commissions (occurrence_id, papel, user_id, valor, organization_id)
  SELECT occ, 'corretor_captador', pg_temp.fx(cap), 1000, pg_temp.fx('org_a') FROM _v
  UNION ALL SELECT occ, 'corretor_vendedor', pg_temp.fx(ven), 1000, pg_temp.fx('org_a') FROM _v WHERE cap <> ven;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.ok(_nome text, _c boolean, _info text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO _t (nome, ok, info) VALUES (_nome, coalesce(_c, false), _info) $$;

-- Roda o painel como _quem ('anon' = sem login). Devolve jsonb: lista de linhas ou {"erro": SQLSTATE}.
CREATE FUNCTION pg_temp.painel(_quem text, _mes date, _eq uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb;
BEGIN
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  BEGIN
    IF _quem = 'anon' THEN
      PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); PERFORM set_config('request.jwt.claim.sub', '', true);
      SET LOCAL ROLE anon;
    ELSE
      PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.fx(_quem), 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', pg_temp.fx(_quem)::text, true);
      SET LOCAL ROLE authenticated;
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) INTO _r FROM public.gestao_diaria_painel(_mes, _eq) p;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN _r;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN jsonb_build_object('erro', SQLSTATE);
  END;
END $c$;
CREATE FUNCTION pg_temp.erro(_r jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(_r) = 'object' THEN _r ->> 'erro' END $$;
-- Linha de uma pessoa no resultado (NULL se não estiver).
CREATE FUNCTION pg_temp.de(_r jsonb, _k text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT x FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_r) = 'array' THEN _r ELSE '[]' END) x
   WHERE x ->> 'user_id' = pg_temp.fx(_k)::text $$;
-- Chaves da fixture presentes no resultado, ordenadas (ex.: 'c1,tl1').
CREATE FUNCTION pg_temp.quem(_r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(f.k, ',' ORDER BY f.k), '') FROM _fx f
   WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_r) = 'array' THEN _r ELSE '[]' END) x
                  WHERE x ->> 'user_id' = f.v::text) $$;
CREATE FUNCTION pg_temp.n(_r jsonb) RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(_r) = 'array' THEN jsonb_array_length(_r) END $$;
-- Gente "estranha" ao resultado de org A (fixture de produção restaurada no banco tem outras pessoas da org real;
-- a fixture usa orgs próprias, então só gente da fixture pode aparecer).
CREATE FUNCTION pg_temp.so_fixture(_r jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_r) = 'array' THEN _r ELSE '[]' END) x
                      WHERE NOT EXISTS (SELECT 1 FROM _fx f WHERE f.v::text = x ->> 'user_id')) $$;
