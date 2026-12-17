-- E1b (t_311a2e3c): auxiliares + fixture fictícia (@example.test) + FOTO ANTES da migration (oráculo de equivalência).
-- Roda ANTES das migrations E1a e E1b (runner, mesma transação): a foto usa as políticas ANTIGAS de produção.
CREATE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue1b-u-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.o(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue1b-o-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.s(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue1b-s-' || _k)::uuid $$;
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
  (pg_temp.o('G1'), 'Grupo teste 1b', true), (pg_temp.o('G2'), 'Grupo teste 2b', false);
INSERT INTO public.organizations (id, slug, nome, status, group_id) VALUES
  (pg_temp.o('A'), 'mue1b-a', 'Imobiliária Alfa 1b', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('B'), 'mue1b-b', 'Imobiliária Beta 1b', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('C'), 'mue1b-c', 'Gama 1b', 'ativa', pg_temp.o('G2'));
SET LOCAL session_replication_role = replica;
-- k, imobiliária de origem. Papéis e vínculos logo abaixo.
DO $$ DECLARE v record; BEGIN
  FOR v IN SELECT * FROM (VALUES ('P','A'),('Q','A'),('a2','A'),('badm','B'),('bfin','B'),('bges','B'),('bges2','B'),
      ('btl','B'),('btl2','B'),('bcor','B'),('bcor2','B'),('bjur','B'),('cadm','C'),('ccor','C')) x(k, org) LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (pg_temp.u(v.k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mue1b-' || v.k || '@example.test',
            '{}', jsonb_build_object('nome', 'Teste ' || v.k), now(), now());
    INSERT INTO public.profiles (id, nome, email, organization_id, ativo)
    VALUES (pg_temp.u(v.k), 'Teste ' || v.k, 'mue1b-' || v.k || '@example.test', pg_temp.o(v.org), true);
    INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (pg_temp.o(v.org), pg_temp.u(v.k), true, 'cadastro');
  END LOOP;
END $$;
INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES
  (pg_temp.o('B'), pg_temp.u('P'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('Q'), true, 'segunda_unidade');
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.u('P'), 'corretor', pg_temp.o('A')), (pg_temp.u('P'), 'juridico', pg_temp.o('B')),
  (pg_temp.u('Q'), 'admin', pg_temp.o('A')), (pg_temp.u('Q'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('a2'), 'corretor', pg_temp.o('A')),
  (pg_temp.u('badm'), 'admin', pg_temp.o('B')), (pg_temp.u('bfin'), 'financeiro', pg_temp.o('B')),
  (pg_temp.u('bges'), 'gestor', pg_temp.o('B')), (pg_temp.u('bges2'), 'gestor', pg_temp.o('B')),
  (pg_temp.u('btl'), 'team_leader', pg_temp.o('B')), (pg_temp.u('btl2'), 'team_leader', pg_temp.o('B')),
  (pg_temp.u('bcor'), 'corretor', pg_temp.o('B')), (pg_temp.u('bcor2'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('bjur'), 'juridico', pg_temp.o('B')),
  (pg_temp.u('cadm'), 'admin', pg_temp.o('C')), (pg_temp.u('ccor'), 'corretor', pg_temp.o('C'));
-- Equipes em B: T1 (gestor bges, TL btl co-lidera) com o corretor dono de B1; T2 (gestor bges2, TL btl2) sem B1.
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
  (pg_temp.o('T1'), pg_temp.u('bges'), 'Equipe 1b', pg_temp.o('B')), (pg_temp.o('T2'), pg_temp.u('bges2'), 'Equipe 2b', pg_temp.o('B'));
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
  (pg_temp.o('T1'), pg_temp.u('bcor'), pg_temp.o('B')), (pg_temp.o('T2'), pg_temp.u('bcor2'), pg_temp.o('B'));
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES
  (pg_temp.o('T1'), pg_temp.u('btl'), pg_temp.o('B')), (pg_temp.o('T2'), pg_temp.u('btl2'), pg_temp.o('B'));
-- Vendas: A1 (corretor P), A2 (a2), B1 (bcor, enviada_juridico), B2 (bcor2, rascunho), B3 (Q), C1 (ccor).
INSERT INTO public.sales (id, corretor_id, status, organization_id) VALUES
  (pg_temp.s('A1'), pg_temp.u('P'), 'enviada_revisao', pg_temp.o('A')),
  (pg_temp.s('A2'), pg_temp.u('a2'), 'enviada_revisao', pg_temp.o('A')),
  (pg_temp.s('B1'), pg_temp.u('bcor'), 'enviada_juridico', pg_temp.o('B')),
  (pg_temp.s('B2'), pg_temp.u('bcor2'), 'rascunho', pg_temp.o('B')),
  (pg_temp.s('B3'), pg_temp.u('Q'), 'enviada_revisao', pg_temp.o('B')),
  (pg_temp.s('C1'), pg_temp.u('ccor'), 'enviada_revisao', pg_temp.o('C'));
INSERT INTO public.sale_juridico_reached (sale_id, organization_id) VALUES (pg_temp.s('B1'), pg_temp.o('B'));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE fx (l text PRIMARY KEY, id uuid);
INSERT INTO fx SELECT k, pg_temp.s(k) FROM unnest(ARRAY['A1','A2','B1','B2','B3','C1']) k;
GRANT SELECT ON fx TO authenticated, anon;
-- Vendas da fixture que a pessoa enxerga, em rótulos ordenados. Cada chamada é UMA consulta (contexto lido na hora).
CREATE FUNCTION pg_temp.ids(_u text, _sid uuid DEFAULT NULL) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v text[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u), _sid);
  SELECT coalesce(array_agg(f.l ORDER BY f.l), ARRAY[]::text[]) INTO v FROM public.sales s JOIN fx f ON f.id = s.id;
  RESET ROLE; RETURN v; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ids(text, uuid) TO authenticated;

-- FOTO ANTES (política antiga de produção): ids por pessoa com a chave desligada.
CREATE TEMP TABLE eq_antes AS
SELECT k, pg_temp.ids(k) AS l FROM unnest(ARRAY['P','Q','a2','badm','bfin','bges','bges2','btl','btl2','bcor','bcor2','bjur','cadm','ccor']) k;
