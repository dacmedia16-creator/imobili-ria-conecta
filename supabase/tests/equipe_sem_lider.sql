-- Suíte "equipe sem líder" (migration 20270127120000, t_182cb2f2).
-- Transação revertida, banco local descartável ou homologação; nunca produção. Dados fictícios.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

\set org_a 'a3000000-0000-4000-8000-0000000000a0'
\set admin 'a3000000-0000-4000-8000-000000000001'
\set dono 'a3000000-0000-4000-8000-000000000009'
\set gestor 'a3000000-0000-4000-8000-000000000002'
\set tl 'a3000000-0000-4000-8000-000000000003'
\set c1 'a3000000-0000-4000-8000-000000000005'
\set c2 'a3000000-0000-4000-8000-000000000006'
\set eqg 'a3000000-0000-4000-8000-00000000e001'
\set eqs 'a3000000-0000-4000-8000-00000000e002'
\set eqx 'a3000000-0000-4000-8000-00000000e003'
\set eqd 'a3000000-0000-4000-8000-00000000e004'
\set eqn 'a3000000-0000-4000-8000-00000000e005'

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES (:'org_a', 'teste-esl-a', 'Imobiliaria ESL A', 'ativa');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'admin', :'dono', :'gestor', :'tl', :'c1', :'c2']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (:'admin', 'Adm ESL', 'adm@esl.test', true, :'org_a'),
  (:'dono', 'Dono ESL', 'dono@esl.test', true, :'org_a'),
  (:'gestor', 'Gestor ESL', 'gestor@esl.test', true, :'org_a'),
  (:'tl', 'TL ESL', 'tl@esl.test', true, :'org_a'),
  (:'c1', 'Ana ESL', 'c1@esl.test', true, :'org_a'),
  (:'c2', 'Bia ESL', 'c2@esl.test', true, :'org_a');
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT :'org_a'::uuid, unnest(ARRAY[:'admin', :'dono', :'gestor', :'tl', :'c1', :'c2']::uuid[]), true;
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'admin', 'admin', :'org_a'), (:'dono', 'super_admin', :'org_a'), (:'gestor', 'gestor', :'org_a'),
  (:'tl', 'team_leader', :'org_a'), (:'c1', 'corretor', :'org_a'), (:'c2', 'corretor', :'org_a');
-- Equipe do gestor (eqg) com a Ana. Equipe sem líder (eqs) criada já com a Bia como membro (cenário real:
-- admin cria a equipe, põe os corretores e define o líder depois).
INSERT INTO public.teams (id, nome, organization_id, lider_id, parent_team_id) VALUES
  (:'eqg', 'Equipe do Gestor', :'org_a', :'gestor', NULL);
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES (:'eqg', :'c1', :'org_a');
SET LOCAL session_replication_role = origin;

SET LOCAL ROLE authenticated;

-- 1) Admin cria equipe SEM líder, põe membro e depois define o líder ---------------------------------------
SELECT pg_temp.as_user(:'admin');
SELECT pg_temp.ok(pg_temp.err(format(
  'INSERT INTO public.teams (id, nome, lider_id) VALUES (%L, %L, NULL)', :'eqs', 'Equipe Sem Lider')) IS NULL,
  'admin cria equipe sem lider');
SELECT pg_temp.ok((SELECT lider_id IS NULL AND organization_id = :'org_a' FROM public.teams WHERE id = :'eqs'),
  'equipe sem lider gravada com lider NULL na org do admin');
SELECT pg_temp.ok(pg_temp.err(format(
  'INSERT INTO public.team_members (team_id, membro_id) VALUES (%L, %L)', :'eqs', :'c2')) IS NULL,
  'admin poe corretor na equipe sem lider');
SELECT pg_temp.ok(pg_temp.err(format(
  'UPDATE public.teams SET lider_id = %L WHERE id = %L', :'c1', :'eqs')) LIKE '23514%',
  'definir depois: corretor (sem papel gestor/TL) continua recusado como lider (23514)');
SELECT pg_temp.ok(pg_temp.err(format(
  'UPDATE public.teams SET lider_id = %L WHERE id = %L', :'tl', :'eqs')) IS NULL,
  'definir depois: admin poe o TL como lider');
SELECT pg_temp.ok((SELECT lider_id = :'tl' FROM public.teams WHERE id = :'eqs'), 'lider gravado = TL');
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.teams SET lider_id = NULL WHERE id = %L', :'eqs')) IS NULL,
  'admin remove o lider (volta a sem lider)');
SELECT pg_temp.ok((SELECT lider_id IS NULL FROM public.teams WHERE id = :'eqs'), 'equipe voltou a sem lider');

SELECT pg_temp.as_user(:'dono');
SELECT pg_temp.ok(pg_temp.err(format(
  'INSERT INTO public.teams (id, nome, lider_id) VALUES (%L, %L, NULL)', :'eqn', 'Equipe Nova Dono')) IS NULL,
  'super_admin (administrador principal) tambem cria equipe sem lider');

-- 2) Gestor não-admin: não cria nem deixa equipe sem líder --------------------------------------------------
SELECT pg_temp.as_user(:'gestor');
SELECT pg_temp.ok(pg_temp.err(format(
  'INSERT INTO public.teams (id, nome, lider_id) VALUES (%L, %L, NULL)', :'eqx', 'Do Gestor Sem Lider')) LIKE '42501%',
  'gestor NAO cria equipe sem lider (42501)');
SELECT pg_temp.ok(pg_temp.err(format(
  'INSERT INTO public.teams (id, nome, lider_id, parent_team_id) VALUES (%L, %L, NULL, %L)', :'eqx', 'Sub Sem Lider', :'eqg')) LIKE '42501%',
  'gestor NAO cria sub-equipe sem lider na propria equipe (42501)');
SELECT pg_temp.ok(pg_temp.err(format(
  'INSERT INTO public.teams (id, nome, lider_id, parent_team_id) VALUES (%L, %L, %L, %L)', :'eqd', 'Sub Do Gestor', :'gestor', :'eqg')) IS NULL,
  'gestor continua criando sub-equipe se nomeando lider (regra antiga intacta)');
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.teams SET lider_id = NULL WHERE id = %L', :'eqg')) LIKE '42501%',
  'gestor NAO tira o lider da propria equipe (42501)');
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.teams SET lider_id = NULL WHERE id = %L', :'eqd')) LIKE '42501%',
  'gestor NAO tira o lider da sub-equipe dele (42501)');

-- 3) Equipe sem líder não dá acesso a ninguém que não é admin -----------------------------------------------
SELECT pg_temp.ok((SELECT count(*) FROM public.teams WHERE id = :'eqs') = 0, 'gestor NAO ve a equipe sem lider');
SELECT pg_temp.ok(NOT public.leads_team_or_parent(:'eqs', :'gestor'), 'gestor NAO lidera a equipe sem lider');
SELECT pg_temp.ok(NOT public.sees_team(:'eqs', :'gestor'), 'sees_team(gestor, sem lider) = false');
SELECT pg_temp.ok(NOT public.is_lead_of(:'gestor', :'c2'), 'gestor NAO vira lider da Bia (membro da sem lider)');
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.teams SET nome = %L WHERE id = %L', 'x', :'eqs')) IS NULL
  AND (SELECT count(*) FROM public.teams WHERE id = :'eqs') = 0, 'update do gestor na equipe sem lider nao pega nenhuma linha');
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.ok((SELECT count(*) FROM public.teams WHERE id = :'eqs') = 0, 'TL NAO ve a equipe sem lider');
SELECT pg_temp.ok(NOT public.painel_equipe_permitido(:'eqs'), 'TL NAO abre o painel da equipe sem lider');
SELECT pg_temp.as_user(:'c2');
SELECT pg_temp.ok((SELECT count(*) FROM public.teams WHERE id = :'eqs') = 1, 'membro (Bia) ve a propria equipe sem lider');
SELECT pg_temp.ok(NOT public.leads_team_or_parent(:'eqs', :'c2'), 'membro NAO vira lider da equipe sem lider');

-- 4) Painéis e cálculos não quebram ----------------------------------------------------------------------------
SELECT pg_temp.as_user(:'admin');
SELECT pg_temp.ok(public.painel_equipe_permitido(:'eqs'), 'admin abre o painel da equipe sem lider');
SELECT pg_temp.ok(pg_temp.err('SELECT public.painel_equipe_equipes()') IS NULL, 'painel_equipe_equipes roda com equipe sem lider');
SELECT pg_temp.ok((SELECT bool_and((x->>'minha') IS NOT NULL) FROM jsonb_array_elements(public.painel_equipe_equipes()) x),
  'painel_equipe_equipes: minha nunca NULL (equipe sem lider nao sobe pro topo)');
SELECT pg_temp.ok((SELECT (x->>'minha')::boolean = false AND x->'lider_id' = 'null'::jsonb
  FROM jsonb_array_elements(public.painel_equipe_equipes()) x WHERE x->>'id' = :'eqs'), 'equipe sem lider: minha=false, lider_id=null');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.painel_equipe_dados(%L, date_trunc(''month'', now())::date)', :'eqs')) IS NULL,
  'painel_equipe_dados roda para equipe sem lider (admin)');
SELECT pg_temp.ok((SELECT count(*) FROM jsonb_array_elements(public.equipe_vigencias()) v
  WHERE v->>'team_id' = :'eqs' AND v->'membro_id' = 'null'::jsonb) = 0, 'equipe_vigencias nao gera linha com membro NULL');
SELECT pg_temp.ok(pg_temp.err('SELECT * FROM public.list_active_team_leaders()') IS NULL, 'list_active_team_leaders roda');

RESET ROLE;
SELECT CASE WHEN ok THEN 'ok ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' FALHAS=' || count(*) FILTER (WHERE NOT ok) FROM r;
