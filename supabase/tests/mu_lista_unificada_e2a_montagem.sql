-- E2a (t_0df6c0bd): auxiliares + fixture fictícia (@example.test) + FOTO ANTES da lista de hoje (oráculo de equivalência) + md5 das funções que não podem mudar.
-- Roda ANTES das migrations E1a, E1b, E4a e E2a (runner, mesma transação): a foto usa a lista e as políticas ATUAIS de produção.
CREATE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue2a-u-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.o(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue2a-o-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.s(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue2a-s-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _sid uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'session_id', _sid)::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('role', 'authenticated', true) $$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true),
         set_config('role', 'anon', true) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;

-- md5 do que a E2a NÃO pode mudar (prova depois, na suíte)
CREATE TEMP TABLE md5_antes AS
SELECT p.proname, md5(p.prosrc) AS m FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('has_role','has_any_role','mt_ctx_org','current_org_id');

INSERT INTO public.organization_groups (id, nome, admins_liberam) VALUES (pg_temp.o('G1'), 'Grupo teste 2a', true), (pg_temp.o('G2'), 'Grupo teste 2a-2', false);
INSERT INTO public.organizations (id, slug, nome, status, group_id) VALUES
  (pg_temp.o('A'), 'mue2a-a', 'Imobiliária Alfa 2a', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('B'), 'mue2a-b', 'Imobiliária Beta 2a', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('C'), 'mue2a-c', 'Gama 2a', 'ativa', pg_temp.o('G2'));
SET LOCAL session_replication_role = replica;
-- P (corretor A + corretor B), Q (admin A + corretor B), sp (corretor A, vínculo em B SEM papel em B), a2 (só A), bcor (só B),
-- gA/gB (líderes de equipe em A/B), solo (só A), cadm/ccor (só C).
DO $$ DECLARE v record; BEGIN
  FOR v IN SELECT * FROM (VALUES ('P','A'),('Q','A'),('sp','A'),('a2','A'),('bcor','B'),('gA','A'),('gB','B'),('solo','A'),('gj','A'),('cadm','C'),('ccor','C'),
    ('ad','A'),('gm','A'),('ju','A'),('co','A'),('fi','A'),('ft','A'),('lo','A'),('lid','B'),('lc','B')) x(k, org) LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (pg_temp.u(v.k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mue2a-' || v.k || '@example.test',
            '{}', jsonb_build_object('nome', 'Teste ' || v.k), now(), now());
    INSERT INTO public.profiles (id, nome, email, organization_id, ativo)
    VALUES (pg_temp.u(v.k), 'Teste ' || v.k, 'mue2a-' || v.k || '@example.test', pg_temp.o(v.org), true);
    INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (pg_temp.o(v.org), pg_temp.u(v.k), true, 'cadastro');
  END LOOP;
END $$;
INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES
  (pg_temp.o('B'), pg_temp.u('P'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('Q'), true, 'segunda_unidade'),
  (pg_temp.o('B'), pg_temp.u('sp'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('gj'), true, 'segunda_unidade'),
  (pg_temp.o('B'), pg_temp.u('ad'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('gm'), true, 'segunda_unidade'),
  (pg_temp.o('B'), pg_temp.u('ju'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('co'), true, 'segunda_unidade'),
  (pg_temp.o('B'), pg_temp.u('fi'), true, 'segunda_unidade'), (pg_temp.o('B'), pg_temp.u('ft'), true, 'segunda_unidade'),
  (pg_temp.o('B'), pg_temp.u('lo'), true, 'segunda_unidade');
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.u('P'), 'corretor', pg_temp.o('A')), (pg_temp.u('P'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('Q'), 'admin', pg_temp.o('A')), (pg_temp.u('Q'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('sp'), 'corretor', pg_temp.o('A')),   -- sp: nenhum papel em B
  (pg_temp.u('a2'), 'corretor', pg_temp.o('A')), (pg_temp.u('bcor'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('gA'), 'gestor', pg_temp.o('A')), (pg_temp.u('gB'), 'gestor', pg_temp.o('B')),
  (pg_temp.u('solo'), 'corretor', pg_temp.o('A')),
  (pg_temp.u('gj'), 'juridico', pg_temp.o('A')), (pg_temp.u('gj'), 'corretor', pg_temp.o('B')),  -- gj: jurídico em A, só corretor em B
  -- papel ELEVADO só em B (em A são corretores; fotógrafo e locação só têm esse papel nas duas)
  (pg_temp.u('ad'), 'corretor', pg_temp.o('A')), (pg_temp.u('ad'), 'admin', pg_temp.o('B')),
  (pg_temp.u('gm'), 'corretor', pg_temp.o('A')), (pg_temp.u('gm'), 'gestor', pg_temp.o('B')),
  (pg_temp.u('ju'), 'corretor', pg_temp.o('A')), (pg_temp.u('ju'), 'juridico', pg_temp.o('B')),
  (pg_temp.u('co'), 'corretor', pg_temp.o('A')), (pg_temp.u('co'), 'team_leader', pg_temp.o('B')),
  (pg_temp.u('fi'), 'corretor', pg_temp.o('A')), (pg_temp.u('fi'), 'financeiro', pg_temp.o('B')),
  (pg_temp.u('ft'), 'fotografo', pg_temp.o('A')), (pg_temp.u('ft'), 'fotografo', pg_temp.o('B')),
  (pg_temp.u('lo'), 'locacao', pg_temp.o('A')), (pg_temp.u('lo'), 'locacao', pg_temp.o('B')),
  (pg_temp.u('lid'), 'corretor', pg_temp.o('B')), (pg_temp.u('lc'), 'corretor', pg_temp.o('B')),
  (pg_temp.u('cadm'), 'admin', pg_temp.o('C')), (pg_temp.u('ccor'), 'corretor', pg_temp.o('C'));
-- Equipes: A (líder gA) tem P; B (líder gB) tem P, Q e bcor.
INSERT INTO public.teams (id, organization_id, lider_id) VALUES (pg_temp.s('TA'), pg_temp.o('A'), pg_temp.u('gA')), (pg_temp.s('TB'), pg_temp.o('B'), pg_temp.u('gB'));
INSERT INTO public.teams (id, organization_id, lider_id) VALUES (pg_temp.s('TG'), pg_temp.o('B'), pg_temp.u('gm')), (pg_temp.s('TC'), pg_temp.o('B'), pg_temp.u('lc'));
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
  (pg_temp.s('TG'), pg_temp.u('lid'), pg_temp.o('B')),
  (pg_temp.s('TA'), pg_temp.u('P'), pg_temp.o('A')),
  (pg_temp.s('TB'), pg_temp.u('Q'), pg_temp.o('B')), (pg_temp.s('TB'), pg_temp.u('bcor'), pg_temp.o('B'));
-- team_members aceita 1 equipe por pessoa: em B, P entra como co-líder de TB (o líder dele em B continua sendo gB).
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES (pg_temp.s('TB'), pg_temp.u('P'), pg_temp.o('B')), (pg_temp.s('TC'), pg_temp.u('co'), pg_temp.o('B'));
-- Vendas (rótulo = imobiliária + número). updated_at: sB2 = sB3 (empate, desempata por id) para provar a ordem estável.
INSERT INTO public.sales (id, corretor_id, organization_id, status, imovel_id, valor_negociado, updated_at, created_at) VALUES
  (pg_temp.s('A1'), pg_temp.u('P'),    pg_temp.o('A'), 'rascunho',       'IMV-A1', 100, '2027-03-05 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('A2'), pg_temp.u('a2'),   pg_temp.o('A'), 'enviada_revisao','IMV-A2', 200, '2027-03-04 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('A3'), pg_temp.u('a2'),   pg_temp.o('A'), 'aprovada_gestor','IMV-A3', 300, '2027-03-03 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B1'), pg_temp.u('P'),    pg_temp.o('B'), 'enviada_revisao','IMV-B1', 400, '2027-03-06 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B2'), pg_temp.u('bcor'), pg_temp.o('B'), 'rascunho',       'IMV-B2', 500, '2027-03-02 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B3'), pg_temp.u('bcor'), pg_temp.o('B'), 'rascunho',       'IMV-B3', 600, '2027-03-02 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B4'), pg_temp.u('bcor'), pg_temp.o('B'), 'cancelada',      'IMV-B4', 700, '2027-03-01 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B5'), pg_temp.u('Q'),    pg_temp.o('B'), 'rascunho',       'IMV-B5', 800, '2027-03-07 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('C1'), pg_temp.u('ccor'), pg_temp.o('C'), 'rascunho',       'IMV-C1', 900, '2027-03-08 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B7'), pg_temp.u('gj'),   pg_temp.o('B'), 'aprovada_gestor','IMV-B7', 1200, '2027-03-11 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('A4'), pg_temp.u('sp'),   pg_temp.o('A'), 'rascunho',       'IMV-A4', 1000, '2027-03-09 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('B6'), pg_temp.u('sp'),   pg_temp.o('B'), 'rascunho',       'IMV-B6', 1100, '2027-03-10 12:00+00', '2027-03-01 12:00+00'),
  -- BL: de lid (liderado de gm em B), em revisão. BLC: do líder lc (co-líder: co). BF: de sp (sem papel em B), em análise do financeiro.
  -- BFT: do fotógrafo em B; BLO: da pessoa só locação em B.
  (pg_temp.s('BL'),  pg_temp.u('lid'), pg_temp.o('B'), 'enviada_revisao','IMV-BL', 1300, '2027-03-12 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('BLC'), pg_temp.u('lc'),  pg_temp.o('B'), 'rascunho',       'IMV-BLC',1400, '2027-03-13 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('BF'),  pg_temp.u('sp')  ,pg_temp.o('B'), 'ocorrencia_analise_financeiro','IMV-BF',1500, '2027-03-14 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('BFT'), pg_temp.u('ft'),  pg_temp.o('B'), 'rascunho',       'IMV-BFT',1600, '2027-03-15 12:00+00', '2027-03-01 12:00+00'),
  (pg_temp.s('BLO'), pg_temp.u('lo'),  pg_temp.o('B'), 'rascunho',       'IMV-BLO',1800, '2027-03-17 12:00+00', '2027-03-01 12:00+00');
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE fx (l text PRIMARY KEY, id uuid);
INSERT INTO fx SELECT k, pg_temp.s(k) FROM unnest(ARRAY['A1','A2','A3','B1','B2','B3','B4','B5','B6','B7','A4','C1','BL','BLC','BF','BFT','BLO']) k;
GRANT SELECT ON fx TO authenticated, anon;
-- Vendas da fixture que a pessoa enxerga pela lista DE HOJE (list_vendas_comerciais_paginadas), em rótulos ordenados. Uma chamada = uma consulta.
CREATE FUNCTION pg_temp.hoje(_u text) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v text[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u));
  SELECT coalesce(array_agg(f.l ORDER BY f.l), ARRAY[]::text[]) INTO v
    FROM jsonb_array_elements((public.list_vendas_comerciais_paginadas(0, 50))->'rows') r JOIN fx f ON f.id = (r->>'id')::uuid;
  RESET ROLE; RETURN v; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.hoje(text) TO authenticated;

-- FOTO ANTES (política e lista antigas de produção), chave desligada para todos.
CREATE TEMP TABLE eq_antes AS
SELECT k, pg_temp.hoje(k) AS l FROM unnest(ARRAY['P','Q','sp','a2','bcor','gA','gB','solo','gj','cadm','ccor']) k;
