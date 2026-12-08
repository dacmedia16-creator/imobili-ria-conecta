-- Gestão Diária, trava D2 (t_3fb22707): fixture sintética org A × org B. Dados fictícios. Só dentro de
-- BEGIN … ROLLBACK (supabase/tests/run-gestao-diaria-trava.sh). Nunca produção.
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _fx (k text PRIMARY KEY, v uuid);
INSERT INTO _fx (k, v) VALUES
  ('org_a', 'd2000000-0000-4000-8000-0000000000a0'), ('org_b', 'd2000000-0000-4000-8000-0000000000b0'),
  ('cor_a', 'd2000000-0000-4000-8000-00000000a001'), ('tl_a', 'd2000000-0000-4000-8000-00000000a002'),
  ('ges_a', 'd2000000-0000-4000-8000-00000000a003'), ('adm_a', 'd2000000-0000-4000-8000-00000000a004'),
  ('sa_a', 'd2000000-0000-4000-8000-00000000a005'),
  -- admin que também é corretor na MESMA org: continua lançando (opção 2 de Denis)
  ('admcor_a', 'd2000000-0000-4000-8000-00000000a006'),
  -- super_admin que também é gestor na MESMA org: continua lançando
  ('sages_a', 'd2000000-0000-4000-8000-00000000a007'),
  -- corretor em A que é admin SÓ na org B: em A lança (o portão olha a org do registro)
  ('cruz', 'd2000000-0000-4000-8000-00000000a008'),
  -- admin em A que é corretor SÓ na org B: em A é admin puro -> recusado
  ('admcruz', 'd2000000-0000-4000-8000-00000000a009'),
  ('ina_a', 'd2000000-0000-4000-8000-00000000a00a'),
  -- financeiro em A que é admin SÓ na org B: em A não é admin -> o portão não se aplica (lança como hoje)
  ('finadm', 'd2000000-0000-4000-8000-00000000a00b'),
  ('cor_b', 'd2000000-0000-4000-8000-00000000b001');
CREATE FUNCTION pg_temp.fx(_k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM _fx WHERE k = _k $$;

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.fx('org_a'), 'teste-gd-a', 'Imobiliaria GD A', 'ativa'),
  (pg_temp.fx('org_b'), 'teste-gd-b', 'Imobiliaria GD B', 'ativa');
INSERT INTO auth.users (id) SELECT v FROM _fx WHERE k NOT LIKE 'org_%';
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT v, 'Pessoa ' || k, k || '@gd.test', k <> 'ina_a',
         CASE WHEN k = 'cor_b' THEN pg_temp.fx('org_b') ELSE pg_temp.fx('org_a') END
    FROM _fx WHERE k NOT LIKE 'org_%';
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT pg_temp.fx('org_a'), v, true FROM _fx WHERE k NOT LIKE 'org_%' AND k <> 'cor_b';
-- Um vínculo por usuário (organization_members_one_org_per_user): cruz/admcruz ficam membros de A; o papel na
-- org B existe só em user_roles, que é o que o portão lê.
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (pg_temp.fx('org_b'), pg_temp.fx('cor_b'), true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.fx('cor_a'), 'corretor', pg_temp.fx('org_a')), (pg_temp.fx('tl_a'), 'team_leader', pg_temp.fx('org_a')),
  (pg_temp.fx('ges_a'), 'gestor', pg_temp.fx('org_a')), (pg_temp.fx('adm_a'), 'admin', pg_temp.fx('org_a')),
  (pg_temp.fx('sa_a'), 'super_admin', pg_temp.fx('org_a')),
  (pg_temp.fx('admcor_a'), 'admin', pg_temp.fx('org_a')), (pg_temp.fx('admcor_a'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('sages_a'), 'super_admin', pg_temp.fx('org_a')), (pg_temp.fx('sages_a'), 'gestor', pg_temp.fx('org_a')),
  (pg_temp.fx('cruz'), 'corretor', pg_temp.fx('org_a')), (pg_temp.fx('cruz'), 'admin', pg_temp.fx('org_b')),
  (pg_temp.fx('admcruz'), 'admin', pg_temp.fx('org_a')), (pg_temp.fx('admcruz'), 'corretor', pg_temp.fx('org_b')),
  (pg_temp.fx('ina_a'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('finadm'), 'financeiro', pg_temp.fx('org_a')), (pg_temp.fx('finadm'), 'admin', pg_temp.fx('org_b')),
  (pg_temp.fx('cor_b'), 'corretor', pg_temp.fx('org_b'));
-- Meu Plano ligado só na org B (prova que a regra "visita" do corpo de produção continua valendo).
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (pg_temp.fx('org_a'), 'meu_plano_2027', false), (pg_temp.fx('org_b'), 'meu_plano_2027', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = EXCLUDED.enabled;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.ok(_nome text, _c boolean, _info text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO _t (nome, ok, info) VALUES (_nome, coalesce(_c, false), _info) $$;

-- Executa _sql como _quem (chave da fixture = usuário logado; 'anon'; 'srv' = sem usuário, ex. importação).
-- {chave} vira o uuid da fixture. Devolve 'ok:<linhas afetadas>' ou 'erro:<SQLSTATE>'.
CREATE FUNCTION pg_temp.como(_quem text, _sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _f record; _s text := _sql; _n bigint;
BEGIN
  FOR _f IN SELECT k, v FROM _fx LOOP _s := replace(_s, '{' || _f.k || '}', '''' || _f.v || '''::uuid'); END LOOP;
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  BEGIN
    IF _quem = 'srv' THEN
      PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
    ELSIF _quem = 'anon' THEN
      PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); PERFORM set_config('request.jwt.claim.sub', '', true);
      SET LOCAL ROLE anon;
    ELSE
      PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.fx(_quem), 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', pg_temp.fx(_quem)::text, true);
      SET LOCAL ROLE authenticated;
    END IF;
    EXECUTE _s;
    GET DIAGNOSTICS _n = ROW_COUNT;
    RESET ROLE;
    RETURN 'ok:' || _n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN 'erro:' || SQLSTATE;
  END;
END $c$;

-- Uma linha de diário criada direto (sem usuário), para os testes de apagar registro alheio.
CREATE FUNCTION pg_temp.linha(_k text, _org text) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.carreira_diario (organization_id, user_id, tipo, quantidade)
  VALUES (pg_temp.fx(_org), pg_temp.fx(_k), 'ligacao', 1) RETURNING id $$;
