-- Suíte SQL do contrato do corretor (migration 20270328150000, F1 da spec t_c22fe848, cartão t_61daf1dc).
-- Rodar SEMPRE pelo kit (fabrica/kit-testes/runner-sql.sh v3), em banco descartável; nunca em produção:
--   supabase/tests/run-corretor-contratos.sh
-- Dados 100% fictícios criados aqui, dentro da transação desfeita. Saída: só rótulo, ok/FALHA e contagens.
--
-- TOTAL ESPERADO = 115 (lista exata em corretor-contratos.catalogo.txt):
--   10 listar por papel + 9 pendência + 7 filtros + 5 saída + 11 salvar (10 papéis + alvo de outra org)
--   + 2 apagar + 2 auditoria + 8 acesso direto + 8 valores (4 pela função + 4 na tabela) + 10 renovação
--   + 9 data inválida + 7 alvo elegível + 5 mesma pessoa em 2 orgs + 5 plataforma (D8) + 5 fuso
--   + 12 imobiliária e equipes_opcoes (t_6d58d4aa) = 115.
--
-- Imobiliária A: super_admin (sa), admin (ad), staff (st), gestor (ge, líder da equipe 1), team leader
--   (tl, co-líder da equipe 2), coordenador (co), juridico (ju), corretores c1 (contrato há 15 meses, membro
--   da equipe 2 e co-líder da equipe 1), c2 (pendente, equipe 2), cf (contrato que começa daqui a 2 meses), ci (perfil inativo),
--   cv (vínculo inativo na org), pa (dono da plataforma com papel corretor).
-- Imobiliária B: admin (ab) e corretor (cb, com contrato). Sem login: papel anon de verdade.
-- Equipes: A tem t1 "Equipe Um" (líder ge), t2 "Equipe Dois" (sem líder) e t3 "Equipe Dois" HOMÔNIMA (líder tl,
--   co-líder cf); B tem tb "Equipe B" (líder ab) e tb2 "Equipe Um" (mesmo nome da t1 da A, sem líder).
-- Nas duas: dd (corretor na A e na B, contratos diferentes em cada uma); xe (coordenador na A, corretor na B:
--   papel elegível só na outra imobiliária). Plataforma: pl (dono da plataforma, sem vínculo com a A) com sessão
--   psid em "Entrar como" na A e sessão psid2 com o contexto já encerrado (D8).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa SQL e devolve só o SQLSTATE (NULL se passou). Nunca a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.try_listar(_de date, _ate date, _eq uuid, _sp boolean) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.contratos_corretores_listar(_de, _ate, _eq, _sp); RETURN NULL;
EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.try_salvar(_u uuid, _d date, _p integer) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.contrato_corretor_salvar(_u, _d, _p::smallint); RETURN 'sem_erro';
EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Conjunto de user_id devolvido (texto ordenado) e conjunto esperado no mesmo formato.
CREATE FUNCTION pg_temp.ids(_j jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(e->>'user_id', ',' ORDER BY e->>'user_id'), '')
    FROM jsonb_array_elements(_j->'corretores') e $$;
CREATE FUNCTION pg_temp.idset(_u uuid[]) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(x::text, ',' ORDER BY x::text), '') FROM unnest(_u) x $$;
CREATE FUNCTION pg_temp.linha(_j jsonb, _u uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT e FROM jsonb_array_elements(_j->'corretores') e WHERE e->>'user_id' = _u::text $$;
-- Retrato da tabela (md5), lido como postgres, para provar "efeito ausente".
CREATE FUNCTION pg_temp.snap() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(c::text, '|' ORDER BY c.organization_id, c.user_id), ''))
    FROM public.corretor_contratos c $$;
-- _sid: session_id do JWT (só para o contexto da plataforma, D8). mt.ctx zerado: nada de cache entre usuários.
CREATE FUNCTION pg_temp.as_user(_uid uuid, _sid uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
           (json_build_object('sub', _uid, 'role', 'authenticated')::jsonb
            || CASE WHEN _sid IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('session_id', _sid) END)::text, true),
         set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true),
         set_config('mt.ctx', '', true),
         set_config('role', 'authenticated', true) $$;
-- Linhas de auditoria do contrato (todas as orgs), lidas como postgres.
CREATE FUNCTION pg_temp.nlog() RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM public.activity_logs a WHERE a.acao LIKE 'corretor_contrato_%' $$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true),
         set_config('request.jwt.claim.sub', '', true),
         set_config('role', 'anon', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.try_listar(date, date, uuid, boolean),
  pg_temp.try_salvar(uuid, date, integer), pg_temp.ids(jsonb), pg_temp.idset(uuid[]), pg_temp.linha(jsonb, uuid)
  TO authenticated, anon, service_role;

\set org_a 'a0000000-0000-4000-8000-0000000000a0'
\set org_b 'b0000000-0000-4000-8000-0000000000b0'
\set sa 'a0000000-0000-4000-8000-000000000001'
\set ad 'a0000000-0000-4000-8000-000000000002'
\set st 'a0000000-0000-4000-8000-000000000003'
\set ge 'a0000000-0000-4000-8000-000000000004'
\set tl 'a0000000-0000-4000-8000-000000000005'
\set co 'a0000000-0000-4000-8000-000000000006'
\set c1 'a0000000-0000-4000-8000-000000000007'
\set c2 'a0000000-0000-4000-8000-000000000008'
\set cf 'a0000000-0000-4000-8000-000000000009'
\set ci 'a0000000-0000-4000-8000-000000000010'
\set cv 'a0000000-0000-4000-8000-000000000011'
\set ju 'a0000000-0000-4000-8000-000000000012'
\set pa 'a0000000-0000-4000-8000-000000000013'
\set ab 'b0000000-0000-4000-8000-000000000001'
\set cb 'b0000000-0000-4000-8000-000000000002'
\set dd 'd0000000-0000-4000-8000-000000000001'
\set xe 'd0000000-0000-4000-8000-000000000002'
\set pl 'd0000000-0000-4000-8000-000000000003'
\set psid 'd0000000-0000-4000-8000-0000000000e1'
\set psid2 'd0000000-0000-4000-8000-0000000000e2'
\set t1 'a0000000-0000-4000-8000-0000000000f1'
\set t2 'a0000000-0000-4000-8000-0000000000f2'
\set tb 'b0000000-0000-4000-8000-0000000000f1'
\set t3 'a0000000-0000-4000-8000-0000000000f3'
\set tb2 'b0000000-0000-4000-8000-0000000000f2'

-- Montagem (sem gatilhos, só nesta transação) ------------------------------------------------------------
SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje \gset
SELECT ((:'hoje'::date - interval '15 months'))::date AS d_c1, ((:'hoje'::date + interval '2 months'))::date AS d_cf \gset
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (:'org_a', 'teste-contrato-a', 'Imobiliaria Exemplo A', 'ativa'),
  (:'org_b', 'teste-contrato-b', 'Imobiliaria Exemplo B', 'ativa');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'cf', :'ci',
  :'cv', :'ju', :'pa', :'ab', :'cb', :'dd', :'xe', :'pl']::uuid[]);
INSERT INTO public.profiles (id, nome, ativo, organization_id) VALUES
  (:'sa', 'Pessoa SA', true, :'org_a'), (:'ad', 'Pessoa AD', true, :'org_a'), (:'st', 'Pessoa ST', true, :'org_a'),
  (:'ge', 'Pessoa GE', true, :'org_a'), (:'tl', 'Pessoa TL', true, :'org_a'), (:'co', 'Pessoa CO', true, :'org_a'),
  (:'c1', 'Pessoa C1', true, :'org_a'), (:'c2', 'Pessoa C2', true, :'org_a'), (:'cf', 'Pessoa CF', true, :'org_a'),
  (:'ci', 'Pessoa CI', false, :'org_a'), (:'cv', 'Pessoa CV', true, :'org_a'), (:'ju', 'Pessoa JU', true, :'org_a'),
  (:'pa', 'Pessoa PA', true, :'org_a'), (:'ab', 'Pessoa AB', true, :'org_b'), (:'cb', 'Pessoa CB', true, :'org_b'),
  (:'dd', 'Pessoa DD', true, :'org_a'), (:'xe', 'Pessoa XE', true, :'org_a'), (:'pl', 'Pessoa PL', true, :'org_b');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'sa', true), (:'org_a', :'ad', true), (:'org_a', :'st', true), (:'org_a', :'ge', true),
  (:'org_a', :'tl', true), (:'org_a', :'co', true), (:'org_a', :'c1', true), (:'org_a', :'c2', true),
  (:'org_a', :'cf', true), (:'org_a', :'ci', true), (:'org_a', :'cv', false), (:'org_a', :'ju', true),
  (:'org_a', :'pa', true), (:'org_b', :'ab', true), (:'org_b', :'cb', true),
  (:'org_a', :'dd', true), (:'org_b', :'dd', true), (:'org_a', :'xe', true), (:'org_b', :'xe', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'sa', 'super_admin', :'org_a'), (:'ad', 'admin', :'org_a'), (:'st', 'staff', :'org_a'),
  (:'ge', 'gestor', :'org_a'), (:'tl', 'team_leader', :'org_a'), (:'co', 'coordenador', :'org_a'),
  (:'c1', 'corretor', :'org_a'), (:'c2', 'corretor', :'org_a'), (:'cf', 'corretor', :'org_a'),
  (:'ci', 'corretor', :'org_a'), (:'cv', 'corretor', :'org_a'), (:'ju', 'juridico', :'org_a'),
  (:'pa', 'corretor', :'org_a'), (:'ab', 'admin', :'org_b'), (:'cb', 'corretor', :'org_b'),
  (:'dd', 'corretor', :'org_a'), (:'dd', 'corretor', :'org_b'), (:'xe', 'coordenador', :'org_a'),
  (:'xe', 'corretor', :'org_b');
INSERT INTO public.platform_admins (user_id) VALUES (:'pa'), (:'pl');
INSERT INTO auth.sessions (id, user_id) VALUES (:'psid', :'pl'), (:'psid2', :'pl');
INSERT INTO public.platform_org_context_sessions (actor_user_id, auth_session_id, organization_id, expires_at, ended_at)
  VALUES (:'pl', :'psid', :'org_a', now() + interval '1 hour', NULL),
         (:'pl', :'psid2', :'org_a', now() + interval '1 hour', now());
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
  (:'t1', :'ge', 'Equipe Um', :'org_a'), (:'t2', NULL, 'Equipe Dois', :'org_a'), (:'tb', :'ab', 'Equipe B', :'org_b'),
  (:'t3', :'tl', 'Equipe Dois', :'org_a'), (:'tb2', NULL, 'Equipe Um', :'org_b');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'c1', :'t2', :'org_a'), (:'c2', :'t2', :'org_a'), (:'cb', :'tb', :'org_b');
-- team_members.membro_id é único: c1 entra na 2ª equipe como co-líder (caso "2 equipes").
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES
  (:'t2', :'tl', :'org_a'), (:'t1', :'c1', :'org_a'), (:'t3', :'cf', :'org_a');
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) VALUES
  (:'org_a', :'c1', :'d_c1', 12), (:'org_a', :'cf', :'d_cf', 12), (:'org_b', :'cb', DATE '2026-01-01', 12),
  (:'org_a', :'dd', DATE '2025-01-01', 12), (:'org_b', :'dd', DATE '2024-06-01', 24);
SET LOCAL session_replication_role = origin;

-- Listagens de referência, lidas uma vez por papel autorizado (o resto da suíte só compara).
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_ad \gset
SELECT public.contratos_corretores_listar(_so_pendentes => true) AS l_pend \gset
SELECT public.contratos_corretores_listar(_de => (:'hoje'::date - 30)) AS l_de \gset
SELECT public.contratos_corretores_listar(_ate => :'hoje'::date) AS l_ate \gset
SELECT public.contratos_corretores_listar(_equipe => :'t1'::uuid) AS l_t1 \gset
SELECT public.contratos_corretores_listar(_equipe => :'t2'::uuid) AS l_t2 \gset
SELECT public.contratos_corretores_listar(_equipe => :'tb'::uuid) AS l_tb \gset
SELECT public.contratos_corretores_listar(_equipe => :'t3'::uuid) AS l_t3 \gset
SELECT public.contratos_corretores_listar(_de => (:'hoje'::date - 30), _ate => (:'hoje'::date + 365),
                                          _equipe => :'t3'::uuid, _so_pendentes => false) AS l_combo \gset
RESET ROLE;
SELECT pg_temp.as_user(:'sa');
SELECT public.contratos_corretores_listar() AS l_sa \gset
RESET ROLE;
SELECT pg_temp.as_user(:'st');
SELECT public.contratos_corretores_listar() AS l_st \gset
RESET ROLE;
SELECT pg_temp.as_user(:'ab');
SELECT public.contratos_corretores_listar() AS l_ab \gset
RESET ROLE;
SELECT pg_temp.idset(ARRAY[:'c1', :'cf', :'c2', :'ge', :'tl', :'dd']::uuid[]) AS esperado_a \gset

-- 1) LISTAR por papel (10) -------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.ids(:'l_sa') = :'esperado_a', 'listar ve: super_admin (so a propria org)');
SELECT pg_temp.ok(pg_temp.ids(:'l_ad') = :'esperado_a', 'listar ve: admin (so a propria org)');
SELECT pg_temp.ok(pg_temp.ids(:'l_st') = :'esperado_a', 'listar ve: staff (so a propria org)');
SELECT pg_temp.as_user(:'ge');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'listar nega 42501: gestor');
RESET ROLE;
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'listar nega 42501: team_leader');
RESET ROLE;
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'listar nega 42501: coordenador');
RESET ROLE;
SELECT pg_temp.as_user(:'c1');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'listar nega 42501: corretor (com contrato proprio)');
RESET ROLE;
SELECT pg_temp.as_user(:'cb');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'listar nega 42501: corretor de outra org');
RESET ROLE;
-- Admin de outra org: a organização vem da sessão; ele só alcança a própria (B), nunca a A.
-- Na B: cb, dd (contrato da B) e xe (pendente: corretor só na B). Ninguém só da A.
SELECT pg_temp.ok(pg_temp.ids(:'l_ab') = pg_temp.idset(ARRAY[:'cb', :'dd', :'xe']::uuid[])
                  AND (:'l_ab'::jsonb->>'total_pendentes')::int = 1, 'listar admin de outra org nao ve a org A');
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'listar nega 42501: anon (sem login)');
RESET ROLE;

-- 2) PENDÊNCIA (9) ---------------------------------------------------------------------------------------
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'c2')->>'pendente')::boolean, 'pendente: corretor ativo sem linha');
SELECT pg_temp.ok(NOT (pg_temp.linha(:'l_ad', :'c1')->>'pendente')::boolean, 'pendente: corretor com linha nao fica pendente');
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'ge')->>'pendente')::boolean, 'pendente: gestor sem linha (resposta 1 de Denis)');
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'tl')->>'pendente')::boolean, 'pendente: team_leader sem linha (resposta 1 de Denis)');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'sa') IS NULL AND pg_temp.linha(:'l_ad', :'ad') IS NULL
                  AND pg_temp.linha(:'l_ad', :'st') IS NULL AND pg_temp.linha(:'l_ad', :'co') IS NULL
                  AND pg_temp.linha(:'l_ad', :'ju') IS NULL AND pg_temp.linha(:'l_ad', :'xe') IS NULL,
                  'pendente: super_admin/admin/staff/coordenador/juridico fora');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'ci') IS NULL, 'pendente: corretor com perfil inativo fora');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'cv') IS NULL, 'pendente: corretor com vinculo inativo na org fora');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'pa') IS NULL, 'pendente: dono da plataforma fora');
SELECT pg_temp.ok((:'l_ad'::jsonb->>'total_pendentes')::int = 3 AND (:'l_t1'::jsonb->>'total_pendentes')::int = 3,
                  'pendente: total_pendentes = 3 (sem outra org, sem filtros)');

-- 3) FILTROS (7) -----------------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.ids(:'l_de') = pg_temp.idset(ARRAY[:'cf']::uuid[]), 'filtro de: so contrato a partir da data');
SELECT pg_temp.ok(pg_temp.ids(:'l_ate') = pg_temp.idset(ARRAY[:'c1', :'dd']::uuid[]), 'filtro ate: so contrato ate a data');
SELECT pg_temp.ok(pg_temp.ids(:'l_t1') = pg_temp.idset(ARRAY[:'ge', :'c1']::uuid[]), 'filtro equipe: lider e membro');
SELECT pg_temp.ok(pg_temp.ids(:'l_t2') = pg_temp.idset(ARRAY[:'tl', :'c1', :'c2']::uuid[]), 'filtro equipe: co-lider e membros');
SELECT pg_temp.ok(pg_temp.ids(:'l_tb') = '', 'filtro equipe de outra org: nada');
SELECT pg_temp.ok(pg_temp.ids(:'l_pend') = pg_temp.idset(ARRAY[:'c2', :'ge', :'tl']::uuid[]), 'filtro so pendentes');
SELECT pg_temp.ok((SELECT count(*) FROM jsonb_array_elements(:'l_ad'::jsonb->'corretores') e
                    WHERE e->>'user_id' = :'c1') = 1
                  AND jsonb_array_length(pg_temp.linha(:'l_ad', :'c1')->'equipes') = 2, 'filtro: 2 equipes aparece uma vez');

-- 4) SAÍDA (5) -------------------------------------------------------------------------------------------
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'c1')->>'tempo_de_casa_meses')::int = 15, 'saida: tempo de casa em meses');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'cf')->'tempo_de_casa_meses' = 'null'::jsonb
                  AND (pg_temp.linha(:'l_ad', :'cf')->>'proxima_renovacao')::date = (:'d_cf'::date + interval '12 months')::date,
                  'saida: contrato futuro sem tempo de casa e renovacao = data + prazo');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'c2')->'data_contrato' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c2')->'prazo_meses' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c2')->'proxima_renovacao' = 'null'::jsonb, 'saida: pendente sem data, prazo e renovacao');
SELECT pg_temp.ok((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(pg_temp.linha(:'l_ad', :'c1')) k)
                  = ARRAY['data_contrato', 'equipes', 'nome', 'pendente', 'prazo_meses', 'proxima_renovacao',
                          'tempo_de_casa_meses', 'user_id'], 'saida: so as colunas do relatorio (sem email/telefone/cpf)');
SELECT pg_temp.ok((:'l_ad'::jsonb->>'hoje')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date, 'saida: hoje = dia de Sao Paulo');

-- 5) SALVAR por papel (11) -------------------------------------------------------------------------------
-- Negativos primeiro, todos sobre c2 (pendente): 42501 E a tabela continua igual (md5).
SELECT pg_temp.snap() AS s0 \gset
SELECT pg_temp.as_user(:'st');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: staff');
SELECT pg_temp.as_user(:'ge');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: gestor');
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: team_leader');
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: coordenador');
SELECT pg_temp.as_user(:'c2');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: corretor (o proprio)');
SELECT pg_temp.as_user(:'cb');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: corretor de outra org');
SELECT pg_temp.as_user(:'ab');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: admin de outra org');
SELECT pg_temp.as_anon();
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: anon (sem login)');
-- Admin da A tentando gravar em pessoa da B (alvo de outra org).
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'cb', DATE '2026-01-10', 24) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0', 'salvar nega 42501 sem efeito: alvo de outra org');
-- Positivos: super_admin cria, admin altera.
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2' AND c.data_contrato = DATE '2026-01-10'
                      AND c.prazo_meses = 12 AND c.criado_por = :'sa' AND c.atualizado_por = :'sa'),
                  'salvar pode: super_admin grava a linha');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-02-01', 24) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2' AND c.data_contrato = DATE '2026-02-01'
                      AND c.prazo_meses = 24 AND c.criado_por = :'sa' AND c.atualizado_por = :'ad'),
                  'salvar pode: admin altera a linha');

-- 6) APAGAR (null, null) (2) + AUDITORIA (2) ------------------------------------------------------------
SELECT pg_temp.snap() AS s1 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s1', 'apagar nega 42501: admin e linha mantida');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c2', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND NOT EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2'), 'apagar pode: super_admin volta a pendente');
SELECT pg_temp.ok((SELECT count(*) FROM public.activity_logs a WHERE a.organization_id = :'org_a'
                    AND a.acao = 'corretor_contrato_salvo' AND a.payload->>'alvo' = :'c2') = 2
                  AND NOT EXISTS (SELECT 1 FROM public.activity_logs a WHERE a.acao LIKE 'corretor_contrato_%'
                    AND a.organization_id = :'org_a'
                    AND (a.payload ? 'data_contrato' OR a.payload::text LIKE '%2026-0%')),
                  'auditoria: salvar registrado sem a data');
SELECT pg_temp.ok((SELECT count(*) FROM public.activity_logs a WHERE a.organization_id = :'org_a'
                    AND a.acao = 'corretor_contrato_apagado' AND a.autor_id = :'sa' AND a.payload->>'alvo' = :'c2') = 1
                  AND (SELECT count(*) FROM public.activity_logs a WHERE a.acao LIKE 'corretor_contrato_%'
                        AND a.organization_id IN (:'org_a', :'org_b')) = 3,
                  'auditoria: apagar registrado e negados nao gravam');

-- 7) ACESSO DIRETO à tabela (8) -------------------------------------------------------------------------
SELECT pg_temp.snap() AS s2 \gset
SELECT pg_temp.as_user(:'c1');
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.corretor_contratos') = '42501', 'direto SELECT nega: corretor');
RESET ROLE;
SELECT pg_temp.as_user(:'ge');
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.corretor_contratos') = '42501', 'direto SELECT nega: gestor');
RESET ROLE;
SELECT pg_temp.as_user(:'st');
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.corretor_contratos') = '42501', 'direto SELECT nega: staff');
RESET ROLE;
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.corretor_contratos') = '42501', 'direto SELECT nega: admin');
RESET ROLE;
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.corretor_contratos') = '42501', 'direto SELECT nega: anon');
RESET ROLE;
SELECT pg_temp.as_user(:'ad');
SELECT coalesce(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) '
                          'VALUES (%L, %L, DATE %L, 12)', :'org_a', :'c2', '2026-01-10')), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'direto INSERT nega: admin');
SELECT pg_temp.as_user(:'ad');
SELECT coalesce(pg_temp.err('UPDATE public.corretor_contratos SET prazo_meses = 6'), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'direto UPDATE nega: admin');
SELECT pg_temp.as_user(:'ad');
SELECT coalesce(pg_temp.err('DELETE FROM public.corretor_contratos'), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'direto DELETE nega: admin');

-- 8) VALORES (8): pela função (admin) e direto na tabela (o servidor grava como service_role na criação) --
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 0) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s2', 'valores funcao: prazo 0 recusado');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', 121) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s2', 'valores funcao: prazo 121 recusado');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', DATE '2026-01-10', NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s2', 'valores funcao: data sem prazo recusada');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', NULL, 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s2', 'valores funcao: prazo sem data recusado');
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) '
                  'VALUES (%L, %L, DATE %L, 0)', :'org_a', :'c2', '2026-01-10')) = '23514', 'valores tabela: prazo 0 recusado');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) '
                  'VALUES (%L, %L, DATE %L, 121)', :'org_a', :'c2', '2026-01-10')) = '23514', 'valores tabela: prazo 121 recusado');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) '
                  'VALUES (%L, %L, DATE %L, NULL)', :'org_a', :'c2', '2026-01-10')) = '23502', 'valores tabela: data sem prazo recusada');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) '
                  'VALUES (%L, %L, NULL, 12)', :'org_a', :'c2')) = '23502', 'valores tabela: prazo sem data recusado');
RESET ROLE;

-- 9) RENOVAÇÃO em série, com _hoje fixo (10) ------------------------------------------------------------
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2026-03-15', 12::smallint, DATE '2026-12-09') = DATE '2027-03-15',
                  'renovacao: 15/03/2026 + 12 = 15/03/2027');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2025-03-15', 12::smallint, DATE '2026-04-01') = DATE '2027-03-15',
                  'renovacao: 1a ja passou vai para a 2a da serie');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2025-03-15', 12::smallint, DATE '2026-03-15') = DATE '2026-03-15',
                  'renovacao: hoje e o dia da renovacao = hoje');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2027-02-01', 12::smallint, DATE '2026-12-09') = DATE '2028-02-01',
                  'renovacao: contrato futuro = data + prazo');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2026-01-31', 1::smallint, DATE '2026-02-01') = DATE '2026-02-28',
                  'renovacao: 31/01 + 1 mes = 28/02');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2026-01-31', 1::smallint, DATE '2026-03-01') = DATE '2026-03-31',
                  'renovacao: serie conta da data original (31/01 + 2 meses = 31/03)');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2026-01-10', 6::smallint, DATE '2026-12-09') = DATE '2027-01-10',
                  'renovacao: prazo 6');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2020-05-05', 36::smallint, DATE '2026-12-09') = DATE '2029-05-05',
                  'renovacao: prazo 36');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2026-01-31', 1::smallint, DATE '2026-04-30') = DATE '2026-04-30',
                  'renovacao: prazo 1 mes a mes');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2020-05-05', 36::smallint)
                  = public.contrato_proxima_renovacao(DATE '2020-05-05', 36::smallint, (now() AT TIME ZONE 'America/Sao_Paulo')::date),
                  'renovacao: hoje padrao = dia de Sao Paulo');

-- 10) DATA INVÁLIDA (9): função (22023 sem linha nem auditoria), tabela (service_role), auxiliar e controle --
SELECT pg_temp.snap() AS s3 \gset
SELECT pg_temp.nlog() AS n3 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', DATE 'infinity', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int,
                  'data invalida funcao: infinity recusada 22023 sem linha nem auditoria');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c2', DATE '-infinity', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int,
                  'data invalida funcao: -infinity recusada 22023 sem linha nem auditoria');
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses) '
                  'VALUES (%L, %L, DATE %L, 12)', :'org_a', :'c2', 'infinity')) = '23514', 'data invalida tabela: infinity recusada (service_role)');
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.corretor_contratos SET data_contrato = DATE %L WHERE organization_id = %L',
                  '-infinity', :'org_a')) = '23514', 'data invalida tabela: -infinity recusada (service_role)');
RESET ROLE;
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE 'infinity', 12::smallint, DATE '2026-12-09') IS NULL
                  AND public.contrato_proxima_renovacao(DATE '-infinity', 12::smallint, DATE '2026-12-09') IS NULL,
                  'data invalida auxiliar: data infinity/-infinity = sem renovacao (NULL, sem erro)');
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2026-01-10', 12::smallint, DATE 'infinity') IS NULL
                  AND public.contrato_proxima_renovacao(DATE '2026-01-10', 0::smallint, DATE '2026-12-09') IS NULL
                  AND public.contrato_proxima_renovacao(DATE '2026-01-10', 121::smallint, DATE '2026-12-09') IS NULL,
                  'data invalida auxiliar: hoje infinito ou prazo fora de 1-120 = NULL');
SELECT pg_temp.ok(pg_temp.err('SELECT public.contrato_proxima_renovacao(DATE ''300000-01-01'', 12::smallint, DATE ''2026-12-09'')') IS NULL
                  AND public.contrato_proxima_renovacao(DATE '300000-01-01', 12::smallint, DATE '2026-12-09') IS NULL,
                  'data invalida auxiliar: data no limite do calendario = NULL sem erro');
SELECT pg_temp.as_user(:'ad');
SELECT coalesce(pg_temp.try_listar(NULL, NULL, NULL, false), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro', 'data invalida controle: listagem segue normal depois das recusas');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', DATE '2030-01-01', 12) AS e \gset
SELECT public.contratos_corretores_listar() AS l_fut \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (pg_temp.linha(:'l_fut', :'c2')->>'proxima_renovacao')::date = DATE '2031-01-01'
                  AND pg_temp.linha(:'l_fut', :'c2')->'tempo_de_casa_meses' = 'null'::jsonb,
                  'data valida futura: admin grava 2030 e a lista mostra a renovacao');

-- 11) ALVO ELEGÍVEL (7): só corretor/gestor/team_leader ativos NESTA imobiliária ------------------------------
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'ge', DATE '2025-05-05', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'ge' AND c.prazo_meses = 12), 'alvo pode: admin grava para gestor');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'tl', DATE '2025-06-06', 24) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'tl' AND c.prazo_meses = 24),
                  'alvo pode: super_admin grava para team_leader');
SELECT pg_temp.snap() AS s4 \gset
SELECT pg_temp.nlog() AS n4 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'ju', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s4' AND pg_temp.nlog() = :'n4'::int,
                  'alvo nega 42501 sem efeito: juridico da org');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'xe', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s4' AND pg_temp.nlog() = :'n4'::int,
                  'alvo nega 42501 sem efeito: papel corretor so na outra org');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'ci', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s4' AND pg_temp.nlog() = :'n4'::int,
                  'alvo nega 42501 sem efeito: perfil inativo');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'cv', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s4' AND pg_temp.nlog() = :'n4'::int,
                  'alvo nega 42501 sem efeito: vinculo inativo');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'st', DATE '2026-01-10', 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s4' AND pg_temp.nlog() = :'n4'::int,
                  'alvo nega 42501 sem efeito: staff (papel nao elegivel)');

-- 12) MESMA PESSOA EM DUAS IMOBILIÁRIAS (5): dd tem contrato na A (2025-01-01/12) e na B (2024-06-01/24) -----
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'dd')->>'data_contrato')::date = DATE '2025-01-01'
                  AND (pg_temp.linha(:'l_ad', :'dd')->>'prazo_meses')::int = 12,
                  'multiorg leitura: admin A ve so o contrato da A da pessoa dupla');
SELECT pg_temp.ok((pg_temp.linha(:'l_ab', :'dd')->>'data_contrato')::date = DATE '2024-06-01'
                  AND (pg_temp.linha(:'l_ab', :'dd')->>'prazo_meses')::int = 24,
                  'multiorg leitura: admin B ve so o contrato da B da mesma pessoa');
SELECT pg_temp.nlog() AS n5 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'dd', DATE '2025-02-02', 6) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND (SELECT c.data_contrato = DATE '2025-02-02' AND c.prazo_meses = 6 FROM public.corretor_contratos c
                        WHERE c.organization_id = :'org_a' AND c.user_id = :'dd')
                  AND (SELECT c.data_contrato = DATE '2024-06-01' AND c.prazo_meses = 24 FROM public.corretor_contratos c
                        WHERE c.organization_id = :'org_b' AND c.user_id = :'dd')
                  AND (SELECT count(*) FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_salvo'
                        AND a.payload->>'alvo' = :'dd' AND a.organization_id = :'org_a') = 1
                  AND pg_temp.nlog() = :'n5'::int + 1,
                  'multiorg alteracao: admin A altera so a linha da A, B preservada');
SELECT pg_temp.as_user(:'ab');
SELECT pg_temp.try_salvar(:'dd', DATE '2024-07-07', 36) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND (SELECT c.data_contrato = DATE '2024-07-07' AND c.prazo_meses = 36 FROM public.corretor_contratos c
                        WHERE c.organization_id = :'org_b' AND c.user_id = :'dd')
                  AND (SELECT c.data_contrato = DATE '2025-02-02' AND c.prazo_meses = 6 FROM public.corretor_contratos c
                        WHERE c.organization_id = :'org_a' AND c.user_id = :'dd')
                  AND (SELECT count(*) FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_salvo'
                        AND a.payload->>'alvo' = :'dd' AND a.organization_id = :'org_b') = 1,
                  'multiorg alteracao: admin B altera so a linha da B, A preservada');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'dd', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND NOT EXISTS (SELECT 1 FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'dd')
                  AND EXISTS (SELECT 1 FROM public.corretor_contratos c WHERE c.organization_id = :'org_b' AND c.user_id = :'dd'
                               AND c.data_contrato = DATE '2024-07-07'),
                  'multiorg apagar: super_admin A apaga so a linha da A, B preservada');

-- 13) PLATAFORMA "Entrar como" (D8) (5): pl é dono da plataforma SEM vínculo com a A ---------------------------
-- Contexto válido = sessão auth viva + platform_org_context_sessions aberta e no prazo (padrão do createUser).
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_ctrl \gset
RESET ROLE;
SELECT pg_temp.as_user(:'pl', :'psid');
SELECT coalesce(pg_temp.try_listar(NULL, NULL, NULL, false), 'sem_erro') AS e \gset
SELECT public.contratos_corretores_listar() AS l_pl \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND pg_temp.ids(:'l_pl') = pg_temp.ids(:'l_ctrl'),
                  'plataforma (D8) listar pode: contexto valido na A ve a A');
SELECT pg_temp.as_user(:'pl');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'plataforma (D8) listar nega 42501: sem contexto');
RESET ROLE;
SELECT pg_temp.as_user(:'pl', :'psid2');
SELECT pg_temp.ok(pg_temp.try_listar(NULL, NULL, NULL, false) = '42501', 'plataforma (D8) listar nega 42501: contexto encerrado');
RESET ROLE;
SELECT pg_temp.snap() AS s6 \gset
SELECT pg_temp.nlog() AS n6 \gset
SELECT pg_temp.as_user(:'pl');
SELECT pg_temp.try_salvar(:'c2', DATE '2029-01-01', 6) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s6' AND pg_temp.nlog() = :'n6'::int,
                  'plataforma (D8) salvar nega 42501 sem efeito: sem contexto');
SELECT pg_temp.as_user(:'pl', :'psid');
SELECT pg_temp.try_salvar(:'c2', DATE '2029-01-01', 6) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2' AND c.data_contrato = DATE '2029-01-01'
                      AND c.atualizado_por = :'pl')
                  AND (SELECT count(*) FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_salvo'
                        AND a.autor_id = :'pl' AND a.organization_id = :'org_a') = 1,
                  'plataforma (D8) salvar pode: contexto valido grava na A com auditoria na A');

-- 14) FUSO (5): oráculo independente = relógio UTC - 3h (São Paulo sem horário de verão desde 2019) ---------
SELECT ((now() AT TIME ZONE 'UTC') - interval '3 hours')::date AS sp_oraculo \gset
SET LOCAL TimeZone = 'Etc/GMT-14';
SELECT current_date AS cd_mais14 \gset
SELECT public.contrato_proxima_renovacao(DATE '2020-05-05', 1::smallint) AS ren_mais14 \gset
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_mais14 \gset
RESET ROLE;
SET LOCAL TimeZone = 'Etc/GMT+12';
SELECT current_date AS cd_menos12 \gset
SELECT public.contrato_proxima_renovacao(DATE '2020-05-05', 1::smallint) AS ren_menos12 \gset
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_menos12 \gset
RESET ROLE;
SET LOCAL TimeZone = 'UTC';
SELECT pg_temp.ok((:'l_mais14'::jsonb->>'hoje')::date = :'sp_oraculo'::date,
                  'fuso: hoje do relatorio = dia SP (oraculo UTC-3) com sessao em UTC+14');
SELECT pg_temp.ok((:'l_menos12'::jsonb->>'hoje')::date = :'sp_oraculo'::date,
                  'fuso: hoje do relatorio = dia SP (oraculo UTC-3) com sessao em UTC-12');
-- UTC+14 e UTC-12 ficam 17h e 9h distantes de SP: a qualquer hora, pelo menos uma tem dia diferente do SP.
SELECT pg_temp.ok(:'cd_mais14'::date <> :'sp_oraculo'::date OR :'cd_menos12'::date <> :'sp_oraculo'::date,
                  'fuso: virada garantida (uma das sessoes tem dia diferente do SP)');
SELECT pg_temp.ok(:'ren_mais14'::date = public.contrato_proxima_renovacao(DATE '2020-05-05', 1::smallint, :'sp_oraculo'::date)
                  AND :'ren_menos12'::date = :'ren_mais14'::date,
                  'fuso: renovacao padrao usa o dia SP com sessao em UTC+14 e UTC-12');
-- Instante fixo 10/12/2026 01:30 UTC = 09/12/2026 22:30 em SP: renovação de 09/12 é HOJE em SP (e não 2027).
SELECT pg_temp.ok(public.contrato_proxima_renovacao(DATE '2025-12-09', 12::smallint,
                    (TIMESTAMPTZ '2026-12-10 01:30:00+00' AT TIME ZONE 'America/Sao_Paulo')::date) = DATE '2026-12-09'
                  AND public.contrato_proxima_renovacao(DATE '2025-12-09', 12::smallint,
                    (TIMESTAMPTZ '2026-12-10 01:30:00+00' AT TIME ZONE 'UTC')::date) = DATE '2027-12-09',
                  'fuso: 01h30 UTC de 10/12 = 09/12 em SP, renovacao no proprio dia SP');

-- 15) IMOBILIÁRIA E EQUIPES_OPCOES (12) (t_6d58d4aa) ------------------------------------------------------------
-- Esperado: todas as equipes da org atual, ordem nome, lider_nome (nulo por último), id. Homônimas com ids distintos.
SELECT jsonb_build_array(
         jsonb_build_object('id', :'t3'::uuid, 'nome', 'Equipe Dois', 'lider_nome', 'Pessoa TL'),
         jsonb_build_object('id', :'t2'::uuid, 'nome', 'Equipe Dois', 'lider_nome', NULL),
         jsonb_build_object('id', :'t1'::uuid, 'nome', 'Equipe Um', 'lider_nome', 'Pessoa GE')) AS opc_a \gset
SELECT jsonb_build_array(
         jsonb_build_object('id', :'tb'::uuid, 'nome', 'Equipe B', 'lider_nome', 'Pessoa AB'),
         jsonb_build_object('id', :'tb2'::uuid, 'nome', 'Equipe Um', 'lider_nome', NULL)) AS opc_b \gset
SELECT pg_temp.ok(:'l_st'::jsonb->>'imobiliaria' = 'Imobiliaria Exemplo A' AND :'l_st'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb,
                  'equipes opcoes: staff recebe imobiliaria e equipes da propria org');
SELECT pg_temp.ok(:'l_ad'::jsonb->>'imobiliaria' = 'Imobiliaria Exemplo A' AND :'l_ad'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb,
                  'equipes opcoes: admin recebe imobiliaria e equipes da propria org');
SELECT pg_temp.ok(:'l_sa'::jsonb->>'imobiliaria' = 'Imobiliaria Exemplo A' AND :'l_sa'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb,
                  'equipes opcoes: super_admin recebe imobiliaria e equipes da propria org');
SELECT pg_temp.ok(:'l_pl'::jsonb->>'imobiliaria' = 'Imobiliaria Exemplo A' AND :'l_pl'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb,
                  'equipes opcoes: plataforma (D8) com contexto valido recebe a A');
SELECT pg_temp.ok(:'l_ab'::jsonb->>'imobiliaria' = 'Imobiliaria Exemplo B' AND :'l_ab'::jsonb->'equipes_opcoes' = :'opc_b'::jsonb,
                  'equipes opcoes: admin da B recebe so o nome e as equipes da B');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'l_ad'::jsonb->'equipes_opcoes') e
                               WHERE e->>'id' IN (:'tb', :'tb2'))
                  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'l_ab'::jsonb->'equipes_opcoes') e
                                   WHERE e->>'id' IN (:'t1', :'t2', :'t3'))
                  AND :'l_ad'::jsonb->>'imobiliaria' <> :'l_ab'::jsonb->>'imobiliaria',
                  'equipes opcoes: A e B nao veem equipes nem nome uma da outra (mesmo nome de equipe)');
SELECT pg_temp.ok((SELECT count(*) FROM jsonb_array_elements(:'l_ad'::jsonb->'equipes_opcoes') e WHERE e->>'nome' = 'Equipe Dois') = 2
                  AND (SELECT count(DISTINCT e->>'id') FROM jsonb_array_elements(:'l_ad'::jsonb->'equipes_opcoes') e
                        WHERE e->>'nome' = 'Equipe Dois') = 2,
                  'equipes opcoes: homonimas aparecem com ids distintos');
SELECT pg_temp.ok(pg_temp.ids(:'l_t3') = pg_temp.idset(ARRAY[:'tl', :'cf']::uuid[])
                  AND pg_temp.ids(:'l_t2') = pg_temp.idset(ARRAY[:'tl', :'c1', :'c2']::uuid[]),
                  'equipes opcoes: filtro pelo id de cada homonima separa as pessoas');
SELECT pg_temp.ok((SELECT count(*) FROM jsonb_array_elements(:'l_t1'::jsonb->'corretores') e WHERE e->>'user_id' = :'c1') = 1
                  AND (SELECT count(*) FROM jsonb_array_elements(:'l_t2'::jsonb->'corretores') e WHERE e->>'user_id' = :'c1') = 1
                  AND (SELECT count(*) FROM jsonb_array_elements(:'l_ad'::jsonb->'corretores') e WHERE e->>'user_id' = :'c1') = 1,
                  'equipes opcoes: pessoa em 2 equipes aparece uma vez e casa com o filtro de qualquer uma');
SELECT pg_temp.ok(:'l_pend'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb AND :'l_de'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb
                  AND :'l_ate'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb AND :'l_t1'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb
                  AND :'l_t2'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb AND :'l_t3'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb
                  AND :'l_combo'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb AND :'l_tb'::jsonb->'equipes_opcoes' = :'opc_a'::jsonb
                  AND :'l_combo'::jsonb->>'imobiliaria' = 'Imobiliaria Exemplo A'
                  AND pg_temp.ids(:'l_combo') = pg_temp.idset(ARRAY[:'cf']::uuid[]),
                  'equipes opcoes: iguais com e sem filtros (de, ate, equipe, so pendentes)');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'l_ad'::jsonb->'equipes_opcoes') e
                               WHERE (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) k) <> ARRAY['id', 'lider_nome', 'nome']),
                  'equipes opcoes: so id, nome e lider_nome (sem email/telefone/cpf)');
SELECT pg_temp.ok((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'l_ad'::jsonb) k)
                  = ARRAY['corretores', 'equipes_opcoes', 'hoje', 'imobiliaria', 'total_pendentes'],
                  'saida topo: campos antigos mantidos + imobiliaria e equipes_opcoes');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
