-- E4a (t_f3f0d643): auxiliares + fixture fictícia (@example.test) + FOTO ANTES da migration (oráculo de equivalência).
-- Roda ANTES das migrations E1a e E4a (runner, mesma transação): a foto usa a política ANTIGA de produção.
CREATE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue4a-u-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.o(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue4a-o-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.n(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue4a-n-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _sid uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'session_id', _sid)::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('role', 'authenticated', true) $$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true),
         set_config('role', 'anon', true) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;

INSERT INTO public.organization_groups (id, nome, admins_liberam) VALUES
  (pg_temp.o('G1'), 'Grupo teste 4a', true), (pg_temp.o('G2'), 'Grupo teste 4a-2', false);
INSERT INTO public.organizations (id, slug, nome, status, group_id) VALUES
  (pg_temp.o('A'), 'mue4a-a', 'Imobiliária Alfa 4a', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('B'), 'mue4a-b', 'Imobiliária Beta 4a', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('C'), 'mue4a-c', 'Gama 4a', 'ativa', pg_temp.o('G2'));
SET LOCAL session_replication_role = replica;
-- P (corretor A + corretor B), Q (admin A + corretor B), a2 (só A), bcor (só B), solo (só A, chave ligada sem 2ª imobiliária), cadm/ccor (só C).
DO $$ DECLARE v record; BEGIN
  FOR v IN SELECT * FROM (VALUES ('P','A'),('Q','A'),('a2','A'),('bcor','B'),('solo','A'),('sp','A'),('cadm','C'),('ccor','C')) x(k, org) LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (pg_temp.u(v.k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mue4a-' || v.k || '@example.test',
            '{}', jsonb_build_object('nome', 'Teste ' || v.k), now(), now());
    INSERT INTO public.profiles (id, nome, email, organization_id, ativo)
    VALUES (pg_temp.u(v.k), 'Teste ' || v.k, 'mue4a-' || v.k || '@example.test', pg_temp.o(v.org), true);
    INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (pg_temp.o(v.org), pg_temp.u(v.k), true, 'cadastro');
  END LOOP;
END $$;
INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES
  (pg_temp.o('B'), pg_temp.u('P'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('Q'), true, 'segunda_unidade'),
  (pg_temp.o('B'), pg_temp.u('sp'), true, 'segunda_unidade');  -- sp: vínculo em B SEM papel em B (E2a)
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.u('P'), 'corretor', pg_temp.o('A')), (pg_temp.u('P'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('Q'), 'admin', pg_temp.o('A')), (pg_temp.u('Q'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('a2'), 'corretor', pg_temp.o('A')), (pg_temp.u('bcor'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('solo'), 'corretor', pg_temp.o('A')), (pg_temp.u('sp'), 'corretor', pg_temp.o('A')),
  (pg_temp.u('cadm'), 'admin', pg_temp.o('C')), (pg_temp.u('ccor'), 'corretor', pg_temp.o('C'));
-- Avisos (rótulo = dono + imobiliária): PA, PB (de P), QA, QB (de Q), a2A, bcB, soloA, ccC.
INSERT INTO public.notifications (id, user_id, tipo, titulo, organization_id) VALUES
  (pg_temp.n('PA'), pg_temp.u('P'), 'teste', 'aviso PA', pg_temp.o('A')),
  (pg_temp.n('PB'), pg_temp.u('P'), 'teste', 'aviso PB', pg_temp.o('B')),
  (pg_temp.n('QA'), pg_temp.u('Q'), 'teste', 'aviso QA', pg_temp.o('A')),
  (pg_temp.n('QB'), pg_temp.u('Q'), 'teste', 'aviso QB', pg_temp.o('B')),
  (pg_temp.n('a2A'), pg_temp.u('a2'), 'teste', 'aviso a2A', pg_temp.o('A')),
  (pg_temp.n('bcB'), pg_temp.u('bcor'), 'teste', 'aviso bcB', pg_temp.o('B')),
  (pg_temp.n('soloA'), pg_temp.u('solo'), 'teste', 'aviso soloA', pg_temp.o('A')),
  (pg_temp.n('spA'), pg_temp.u('sp'), 'teste', 'aviso spA', pg_temp.o('A')),
  (pg_temp.n('spB'), pg_temp.u('sp'), 'teste', 'aviso spB', pg_temp.o('B')),
  (pg_temp.n('ccC'), pg_temp.u('ccor'), 'teste', 'aviso ccC', pg_temp.o('C'));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE fx (l text PRIMARY KEY, id uuid);
INSERT INTO fx SELECT k, pg_temp.n(k) FROM unnest(ARRAY['PA','PB','QA','QB','a2A','bcB','soloA','spA','spB','ccC']) k;
GRANT SELECT ON fx TO authenticated, anon;
-- Avisos da fixture que a pessoa enxerga, em rótulos ordenados. Cada chamada é UMA consulta (contexto lido na hora).
CREATE FUNCTION pg_temp.ids(_u text, _sid uuid DEFAULT NULL) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v text[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u), _sid);
  SELECT coalesce(array_agg(f.l ORDER BY f.l), ARRAY[]::text[]) INTO v FROM public.notifications s JOIN fx f ON f.id = s.id;
  RESET ROLE; RETURN v; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ids(text, uuid) TO authenticated;

-- FOTO ANTES (política antiga de produção): ids por pessoa com a chave desligada.
CREATE TEMP TABLE eq_antes AS
SELECT k, pg_temp.ids(k) AS l FROM unnest(ARRAY['P','Q','a2','bcor','solo','sp','cadm','ccor']) k;
