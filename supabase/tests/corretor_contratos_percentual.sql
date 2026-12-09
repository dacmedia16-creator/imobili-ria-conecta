-- Suíte SQL do contrato do corretor v2 (migration 20270328160000, spec t_3fcef02a, cartão t_7729fdfd).
-- Rodar SEMPRE pelo kit (fabrica/kit-testes/runner-sql.sh v3), em banco descartável; nunca em produção:
--   supabase/tests/run-corretor-contratos-percentual.sh
-- Dados 100% fictícios criados aqui, dentro da transação desfeita. Saída: só rótulo, ok/FALHA e contagens.
--
-- TOTAL ESPERADO = 96 (lista exata em corretor-contratos-percentual.catalogo.txt):
--   10 listar por papel + 13 salvar percentual por papel (8 negativos + alvo de outra org + 2 positivos
--   + 2 plataforma) + 2 auditoria + 8 acesso direto + 11 valores pela função + 8 valores na tabela
--   + 10 aviso (função, _hoje fixo) + 7 aviso na lista + 6 pendência + 3 estagiário + 6 compatibilidade com a v1
--   + 3 apagar (legado) + 2 mesma pessoa em 2 orgs + 2 fuso (sessão) + 5 fuso (instante fixo) = 96.
--
-- Imobiliária A: super_admin (sa), admin (ad), staff (st), gestor (ge), team leader (tl), coordenador (co),
--   corretores c1..c8, ci (perfil inativo), cv (vínculo inativo), e1/e2 estagiários ATIVOS (vínculo e perfil
--   ativos, sem papel corretor/gestor/team_leader: o ADM MAX não tem papel nem campo "estagiário", então
--   estagiário = pessoa ativa fora desses 3 papéis; e1 com linha legada 70% hoje+10, e2 sem linha). Imobiliária B: admin (ab), corretor (cb).
--   dd: corretor nas duas. pl: dono da plataforma sem vínculo, com sessão "Entrar como" na A (psid).
-- Contratos (hoje = dia SP):
--   c1 70% prazo hoje+20 (aviso_30), c3 60% hoje+45 (aviso_60), c4 70% hoje-1 (vencido), c5 40% com data,
--   c6 60% sem prazo e sem data, c7 45% sem data, c8 só data (sem percentual), tl 60% hoje+90 (sem aviso),
--   c2 e ge sem linha; ci/cv 70% hoje+10 (fora: inativos); dd A 45% / B 70% hoje+5; cb (B) 70% hoje+5.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.err_con(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _c text;
BEGIN EXECUTE _sql; RETURN 'sem_erro';
EXCEPTION WHEN others THEN GET STACKED DIAGNOSTICS _c = CONSTRAINT_NAME; RETURN SQLSTATE || ':' || coalesce(_c, ''); END $$;
CREATE FUNCTION pg_temp.try_listar() RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.contratos_corretores_listar(); RETURN 'sem_erro';
EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.try_pct(_u uuid, _p integer, _f date) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.contrato_corretor_percentual_salvar(_u, _p::smallint, _f); RETURN 'sem_erro';
EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.try_salvar(_u uuid, _d date, _p integer) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.contrato_corretor_salvar(_u, _d, _p::smallint); RETURN 'sem_erro';
EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.ids(_j jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(e->>'user_id', ',' ORDER BY e->>'user_id'), '')
    FROM jsonb_array_elements(_j->'corretores') e $$;
CREATE FUNCTION pg_temp.idset(_u uuid[]) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(x::text, ',' ORDER BY x::text), '') FROM unnest(_u) x $$;
CREATE FUNCTION pg_temp.linha(_j jsonb, _u uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT e FROM jsonb_array_elements(_j->'corretores') e WHERE e->>'user_id' = _u::text $$;
CREATE FUNCTION pg_temp.snap() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(c::text, '|' ORDER BY c.organization_id, c.user_id), ''))
    FROM public.corretor_contratos c $$;
CREATE FUNCTION pg_temp.nlog() RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM public.activity_logs a WHERE a.acao LIKE 'corretor_contrato_%' $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _sid uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
           (json_build_object('sub', _uid, 'role', 'authenticated')::jsonb
            || CASE WHEN _sid IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('session_id', _sid) END)::text, true),
         set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true),
         set_config('mt.ctx', '', true),
         set_config('role', 'authenticated', true) $$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true),
         set_config('request.jwt.claim.sub', '', true),
         set_config('role', 'anon', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.err_con(text), pg_temp.try_listar(),
  pg_temp.try_pct(uuid, integer, date), pg_temp.try_salvar(uuid, date, integer), pg_temp.ids(jsonb),
  pg_temp.idset(uuid[]), pg_temp.linha(jsonb, uuid) TO authenticated, anon, service_role;

\set org_a 'a0000000-0000-4000-8000-0000000000a0'
\set org_b 'b0000000-0000-4000-8000-0000000000b0'
\set sa 'a0000000-0000-4000-8000-000000000001'
\set ad 'a0000000-0000-4000-8000-000000000002'
\set st 'a0000000-0000-4000-8000-000000000003'
\set ge 'a0000000-0000-4000-8000-000000000004'
\set tl 'a0000000-0000-4000-8000-000000000005'
\set co 'a0000000-0000-4000-8000-000000000006'
\set c1 'a0000000-0000-4000-8000-000000000101'
\set c2 'a0000000-0000-4000-8000-000000000102'
\set c3 'a0000000-0000-4000-8000-000000000103'
\set c4 'a0000000-0000-4000-8000-000000000104'
\set c5 'a0000000-0000-4000-8000-000000000105'
\set c6 'a0000000-0000-4000-8000-000000000106'
\set c7 'a0000000-0000-4000-8000-000000000107'
\set c8 'a0000000-0000-4000-8000-000000000108'
\set ci 'a0000000-0000-4000-8000-000000000110'
\set cv 'a0000000-0000-4000-8000-000000000111'
\set e1 'a0000000-0000-4000-8000-000000000121'
\set e2 'a0000000-0000-4000-8000-000000000122'
\set ab 'b0000000-0000-4000-8000-000000000001'
\set cb 'b0000000-0000-4000-8000-000000000002'
\set dd 'd0000000-0000-4000-8000-000000000001'
\set pl 'd0000000-0000-4000-8000-000000000003'
\set psid 'd0000000-0000-4000-8000-0000000000e1'

-- Montagem (sem gatilhos, só nesta transação) ------------------------------------------------------------
SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje \gset
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (:'org_a', 'teste-pct-a', 'Imobiliaria Exemplo A', 'ativa'),
  (:'org_b', 'teste-pct-b', 'Imobiliaria Exemplo B', 'ativa');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'c3', :'c4',
  :'c5', :'c6', :'c7', :'c8', :'ci', :'cv', :'e1', :'e2', :'ab', :'cb', :'dd', :'pl']::uuid[]);
INSERT INTO public.profiles (id, nome, ativo, organization_id)
  SELECT u, 'Pessoa ' || right(u::text, 3), u <> :'ci'::uuid,
         CASE WHEN u::text LIKE 'b%' OR u = :'pl'::uuid THEN :'org_b'::uuid ELSE :'org_a'::uuid END
    FROM unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7',
                      :'c8', :'ci', :'cv', :'e1', :'e2', :'ab', :'cb', :'dd', :'pl']::uuid[]) u;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT :'org_a', u, u <> :'cv'::uuid
    FROM unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7',
                      :'c8', :'ci', :'cv', :'e1', :'e2', :'dd']::uuid[]) u;
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_b', :'ab', true), (:'org_b', :'cb', true), (:'org_b', :'dd', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'sa', 'super_admin', :'org_a'), (:'ad', 'admin', :'org_a'), (:'st', 'staff', :'org_a'),
  (:'ge', 'gestor', :'org_a'), (:'tl', 'team_leader', :'org_a'), (:'co', 'coordenador', :'org_a'),
  (:'ab', 'admin', :'org_b'), (:'cb', 'corretor', :'org_b'), (:'dd', 'corretor', :'org_b');
INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT u, 'corretor', :'org_a'
    FROM unnest(ARRAY[:'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7', :'c8', :'ci', :'cv', :'dd']::uuid[]) u;
INSERT INTO public.platform_admins (user_id) VALUES (:'pl');
INSERT INTO auth.sessions (id, user_id) VALUES (:'psid', :'pl');
INSERT INTO public.platform_org_context_sessions (actor_user_id, auth_session_id, organization_id, expires_at, ended_at)
  VALUES (:'pl', :'psid', :'org_a', now() + interval '1 hour', NULL);
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final) VALUES
  (:'org_a', :'c1', :'hoje'::date - 450, 12, 70, :'hoje'::date + 20),
  (:'org_a', :'c3', :'hoje'::date - 400, 12, 60, :'hoje'::date + 45),
  (:'org_a', :'c4', :'hoje'::date - 800, 24, 70, :'hoje'::date - 1),
  (:'org_a', :'c5', :'hoje'::date - 100, 12, 40, NULL),
  (:'org_a', :'c6', NULL, NULL, 60, NULL),
  (:'org_a', :'c7', NULL, NULL, 45, NULL),
  (:'org_a', :'c8', :'hoje'::date - 50, 12, NULL, NULL),
  (:'org_a', :'tl', NULL, NULL, 60, :'hoje'::date + 90),
  (:'org_a', :'ci', NULL, NULL, 70, :'hoje'::date + 10),
  (:'org_a', :'cv', NULL, NULL, 70, :'hoje'::date + 10),
  (:'org_a', :'e1', NULL, NULL, 70, :'hoje'::date + 10),
  (:'org_a', :'dd', DATE '2025-01-01', 12, 45, NULL),
  (:'org_b', :'dd', DATE '2024-06-01', 24, 70, :'hoje'::date + 5),
  (:'org_b', :'cb', DATE '2026-01-01', 12, 70, :'hoje'::date + 5);
SET LOCAL session_replication_role = origin;

-- Listagens de referência, lidas uma vez por papel autorizado.
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_ad \gset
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
SELECT pg_temp.idset(ARRAY[:'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7', :'c8', :'ge', :'tl', :'dd']::uuid[]) AS esperado_a \gset

-- 1) LISTAR por papel (10) -------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.ids(:'l_sa') = :'esperado_a' AND pg_temp.linha(:'l_sa', :'c1')->>'percentual' = '70'
                  AND (pg_temp.linha(:'l_sa', :'c1')->>'prazo_final')::date = :'hoje'::date + 20
                  AND (pg_temp.linha(:'l_sa', :'c1')->>'data_contrato')::date = :'hoje'::date - 450
                  AND pg_temp.linha(:'l_sa', :'c6')->'prazo_final' = 'null'::jsonb
                  AND pg_temp.linha(:'l_sa', :'c6')->'data_contrato' = 'null'::jsonb,
                  'listar ve: super_admin (percentual e prazo da propria org)');
SELECT pg_temp.ok(pg_temp.ids(:'l_ad') = :'esperado_a' AND pg_temp.linha(:'l_ad', :'c1')->>'percentual' = '70'
                  AND (pg_temp.linha(:'l_ad', :'c1')->>'prazo_final')::date = :'hoje'::date + 20
                  AND (pg_temp.linha(:'l_ad', :'c1')->>'data_contrato')::date = :'hoje'::date - 450
                  AND pg_temp.linha(:'l_ad', :'c6')->'prazo_final' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c6')->'data_contrato' = 'null'::jsonb,
                  'listar ve: admin (percentual e prazo da propria org)');
SELECT pg_temp.ok(pg_temp.ids(:'l_st') = :'esperado_a' AND pg_temp.linha(:'l_st', :'c1')->>'percentual' = '70'
                  AND (pg_temp.linha(:'l_st', :'c1')->>'prazo_final')::date = :'hoje'::date + 20
                  AND (pg_temp.linha(:'l_st', :'c1')->>'data_contrato')::date = :'hoje'::date - 450
                  AND pg_temp.linha(:'l_st', :'c6')->'prazo_final' = 'null'::jsonb
                  AND pg_temp.linha(:'l_st', :'c6')->'data_contrato' = 'null'::jsonb,
                  'listar ve: staff (so leitura)');
SELECT pg_temp.as_user(:'ge');
SELECT pg_temp.ok(pg_temp.try_listar() = '42501', 'listar nega 42501: gestor');
RESET ROLE;
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.ok(pg_temp.try_listar() = '42501', 'listar nega 42501: team_leader');
RESET ROLE;
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.ok(pg_temp.try_listar() = '42501', 'listar nega 42501: coordenador');
RESET ROLE;
SELECT pg_temp.as_user(:'c1');
SELECT pg_temp.ok(pg_temp.try_listar() = '42501', 'listar nega 42501: corretor (com percentual proprio)');
RESET ROLE;
SELECT pg_temp.as_user(:'cb');
SELECT pg_temp.ok(pg_temp.try_listar() = '42501', 'listar nega 42501: corretor de outra org');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.ids(:'l_ab') = pg_temp.idset(ARRAY[:'cb', :'dd']::uuid[])
                  AND pg_temp.linha(:'l_ab', :'c1') IS NULL, 'listar admin de outra org nao ve a org A');
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(pg_temp.try_listar() = '42501', 'listar nega 42501: anon (sem login)');
RESET ROLE;

-- 2) SALVAR PERCENTUAL por papel (13) -------------------------------------------------------------------
-- Negativos sobre c2 (sem linha): 42501 E tabela (md5) e auditoria iguais.
SELECT pg_temp.snap() AS s0 \gset
SELECT pg_temp.nlog() AS n0 \gset
SELECT pg_temp.as_user(:'st');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: staff');
SELECT pg_temp.as_user(:'ge');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: gestor');
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: team_leader');
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: coordenador');
SELECT pg_temp.as_user(:'c2');
SELECT pg_temp.try_pct(:'c2', 70, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: corretor (o proprio)');
SELECT pg_temp.as_user(:'cb');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: corretor de outra org');
SELECT pg_temp.as_user(:'ab');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: admin de outra org');
SELECT pg_temp.as_anon();
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: anon (sem login)');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'cb', 40, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'salvar pct nega 42501 sem efeito: alvo de outra org');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_pct(:'c2', 60, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2' AND c.percentual = 60
                      AND c.prazo_final = :'hoje'::date + 100 AND c.data_contrato IS NULL
                      AND c.criado_por = :'sa' AND c.atualizado_por = :'sa'),
                  'salvar pct pode: super_admin grava percentual e prazo final');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'c2', 70, :'hoje'::date + 200) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2' AND c.percentual = 70
                      AND c.prazo_final = :'hoje'::date + 200 AND c.criado_por = :'sa' AND c.atualizado_por = :'ad'),
                  'salvar pct pode: admin altera percentual e prazo final');
SELECT pg_temp.snap() AS s1 \gset
SELECT pg_temp.nlog() AS n1 \gset
SELECT pg_temp.as_user(:'pl');
SELECT pg_temp.try_pct(:'c2', 45, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s1' AND pg_temp.nlog() = :'n1'::int,
                  'salvar pct plataforma (D8) nega 42501 sem efeito: sem contexto');
SELECT pg_temp.as_user(:'pl', :'psid');
SELECT pg_temp.try_pct(:'c2', 45, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2' AND c.percentual = 45
                      AND c.prazo_final IS NULL AND c.atualizado_por = :'pl'),
                  'salvar pct plataforma (D8) pode: contexto valido grava na A');

-- 3) AUDITORIA (2) ---------------------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT count(*) FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_percentual_salvo'
                    AND a.organization_id = :'org_a' AND a.payload->>'alvo' = :'c2') = 3
                  AND (SELECT count(*) FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_percentual_salvo') = 3,
                  'auditoria: 3 gravacoes registradas e negadas nao gravam');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_percentual_salvo'
                              AND a.payload::text ~ '[0-9]{4}-[0-9]{2}-[0-9]{2}')
                  AND (SELECT a.payload->>'percentual_antes' = '60' AND a.payload->>'percentual' = '70'
                              AND (a.payload->>'tinha_prazo_final')::boolean AND a.autor_id = :'ad'
                         FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_percentual_salvo'
                          AND a.autor_id = :'ad'),
                  'auditoria: percentual antes/depois sem nenhuma data');

-- 4) ACESSO DIRETO à tabela (8) -------------------------------------------------------------------------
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
SELECT coalesce(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, percentual) '
                          'VALUES (%L, %L, 40)', :'org_a', :'ge')), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'direto INSERT nega: admin');
SELECT pg_temp.as_user(:'ad');
SELECT coalesce(pg_temp.err('UPDATE public.corretor_contratos SET percentual = 70'), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'direto UPDATE nega: admin');
SELECT pg_temp.as_user(:'ad');
SELECT coalesce(pg_temp.err('DELETE FROM public.corretor_contratos'), 'sem_erro') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'direto DELETE nega: admin');

-- 5) VALORES pela função (11), como admin -----------------------------------------------------------------
SELECT pg_temp.snap() AS s3 \gset
SELECT pg_temp.nlog() AS n3 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 50, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int, 'valores: percentual 50 recusado sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int, 'valores: percentual vazio recusado sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 40, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int, 'valores: 40 com prazo final recusado');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 45, :'hoje'::date + 100) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int, 'valores: 45 com prazo final recusado');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'c5', 60, :'hoje'::date - 200) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int, 'valores: prazo final antes da data de inicio recusado');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 60, DATE 'infinity') AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s3' AND pg_temp.nlog() = :'n3'::int, 'valores: prazo final infinito recusado');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 60, :'hoje'::date + 300) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.percentual = 60 AND c.prazo_final = :'hoje'::date + 300
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'ge'),
                  'valores: 60 com prazo final aceito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 70, :'hoje'::date + 301) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.percentual = 70 AND c.prazo_final = :'hoje'::date + 301
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'ge'),
                  'valores: 70 com prazo final aceito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 60, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.percentual = 60 AND c.prazo_final IS NULL
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'ge'),
                  'valores: 60 sem prazo final aceito (pendencia)');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'ge', 70, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.percentual = 70 AND c.prazo_final IS NULL
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'ge'),
                  'valores: 70 sem prazo final aceito (pendencia)');
-- c1: 70% com prazo e data/prazo em meses da v1. Troca para 40: prazo final apagado, data e meses intactos.
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'c1', 40, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.percentual = 40 AND c.prazo_final IS NULL
                    AND c.data_contrato = :'hoje'::date - 450 AND c.prazo_meses = 12
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c1'),
                  'valores: troca 70 para 40 apaga o prazo final e preserva a data');
-- Volta c1 ao estado da montagem para as seções seguintes.
SELECT pg_temp.as_user(:'ad');
SELECT public.contrato_corretor_percentual_salvar(:'c1', 70::smallint, :'hoje'::date + 20);
RESET ROLE;

-- 6) VALORES na tabela (5), como service_role (o servidor) ------------------------------------------------
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, percentual) '
                  'VALUES (%L, %L, 50)', :'org_a', :'co')) = '23514', 'tabela: percentual 50 recusado');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, percentual, prazo_final) '
                  'VALUES (%L, %L, 40, DATE %L)', :'org_a', :'co', '2027-01-01')) = '23514', 'tabela: 40 com prazo final recusado');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final) '
                  'VALUES (%L, %L, DATE %L, 12, 60, DATE %L)', :'org_a', :'co', '2026-05-05', '2026-05-04')) = '23514',
                  'tabela: prazo final antes do inicio recusado');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id) VALUES (%L, %L)',
                  :'org_a', :'co')) = '23514', 'tabela: linha sem nenhum dado recusada');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, percentual) '
                  'VALUES (%L, %L, DATE %L, 40)', :'org_a', :'co', '2026-05-05')) = '23514', 'tabela: data sem prazo em meses recusada');
RESET ROLE;
-- Linha no formato da v1 (c8: data + meses, percentual NULL). Escrita privilegiada (service_role) pondo prazo
-- final sem percentual: recusada pela regra corretor_contratos_prazo_final_so_60_70, linha intacta.
SELECT pg_temp.snap() AS s3b \gset
SET LOCAL ROLE service_role;
SELECT pg_temp.err_con(format('UPDATE public.corretor_contratos SET prazo_final = DATE %L '
                  'WHERE organization_id = %L AND user_id = %L', '2099-06-30', :'org_a', :'c8')) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '23514:corretor_contratos_prazo_final_so_60_70' AND pg_temp.snap() = :'s3b'
                  AND (SELECT c.percentual IS NULL AND c.prazo_final IS NULL AND c.data_contrato = :'hoje'::date - 50
                         FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c8'),
                  'tabela: linha v1 sem percentual com prazo final recusada 23514 sem alteracao');
SET LOCAL ROLE service_role;
SELECT pg_temp.err_con(format('UPDATE public.corretor_contratos SET percentual = 60, prazo_final = DATE %L '
                  'WHERE organization_id = %L AND user_id = %L', '2099-06-30', :'org_a', :'c8')) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND (SELECT c.percentual = 60 AND c.prazo_final = DATE '2099-06-30' AND c.data_contrato = :'hoje'::date - 50
                         FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c8'),
                  'tabela: mesma linha v1 com 60 e prazo final aceita (controle)');
-- Devolve c8 ao estado da montagem (só data, sem percentual) para as seções seguintes.
SET LOCAL ROLE service_role;
UPDATE public.corretor_contratos SET percentual = NULL, prazo_final = NULL
 WHERE organization_id = :'org_a' AND user_id = :'c8';
RESET ROLE;
SELECT pg_temp.ok(pg_temp.snap() = :'s3b', 'tabela: c8 de volta ao estado da montagem');

-- 7) AVISO (função) com _hoje fixo = 09/12/2026 (10) --------------------------------------------------------
SELECT pg_temp.ok(public.contrato_aviso_prazo(60::smallint, DATE '2027-02-08', DATE '2026-12-09') IS NULL,
                  'aviso: 61 dias antes = sem aviso');
SELECT pg_temp.ok(public.contrato_aviso_prazo(60::smallint, DATE '2027-02-07', DATE '2026-12-09') = 'aviso_60',
                  'aviso: 60 dias antes = 1o aviso');
SELECT pg_temp.ok(public.contrato_aviso_prazo(70::smallint, DATE '2027-01-09', DATE '2026-12-09') = 'aviso_60',
                  'aviso: 31 dias antes = 1o aviso');
SELECT pg_temp.ok(public.contrato_aviso_prazo(70::smallint, DATE '2027-01-08', DATE '2026-12-09') = 'aviso_30',
                  'aviso: 30 dias antes = 2o aviso');
SELECT pg_temp.ok(public.contrato_aviso_prazo(60::smallint, DATE '2026-12-09', DATE '2026-12-09') = 'aviso_30',
                  'aviso: vence hoje = 2o aviso (ainda nao vencido)');
SELECT pg_temp.ok(public.contrato_aviso_prazo(70::smallint, DATE '2026-12-08', DATE '2026-12-09') = 'vencido',
                  'aviso: venceu ontem = vencido');
SELECT pg_temp.ok(public.contrato_aviso_prazo(40::smallint, DATE '2026-12-20', DATE '2026-12-09') IS NULL
                  AND public.contrato_aviso_prazo(45::smallint, DATE '2026-12-01', DATE '2026-12-09') IS NULL,
                  'aviso: 40 e 45 nunca');
SELECT pg_temp.ok(public.contrato_aviso_prazo(NULL::smallint, DATE '2026-12-20', DATE '2026-12-09') IS NULL,
                  'aviso: sem percentual nunca');
SELECT pg_temp.ok(public.contrato_aviso_prazo(60::smallint, NULL, DATE '2026-12-09') IS NULL
                  AND public.contrato_aviso_prazo(70::smallint, NULL, DATE '2026-12-09') IS NULL,
                  'aviso: 60/70 sem prazo final nunca');
-- Virada de mês/ano: 31/12 -> 30/01 = 30 dias; 31/01 = 31 dias.
SELECT pg_temp.ok(public.contrato_aviso_prazo(60::smallint, DATE '2027-01-30', DATE '2026-12-31') = 'aviso_30'
                  AND public.contrato_aviso_prazo(60::smallint, DATE '2027-01-31', DATE '2026-12-31') = 'aviso_60'
                  AND public.contrato_aviso_prazo(60::smallint, DATE '2027-03-01', DATE '2026-12-31') = 'aviso_60'
                  AND public.contrato_aviso_prazo(60::smallint, DATE '2027-03-02', DATE '2026-12-31') IS NULL,
                  'aviso: virada de mes e ano conta dias de calendario');

-- 8) AVISO na lista (7) -----------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'c1')->>'aviso_prazo' = 'aviso_30', 'lista aviso: 70 com prazo em 20 dias = 2o aviso');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'c3')->>'aviso_prazo' = 'aviso_60', 'lista aviso: 60 com prazo em 45 dias = 1o aviso');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'c4')->>'aviso_prazo' = 'vencido', 'lista aviso: 70 vencido ontem = vencido');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'tl')->'aviso_prazo' = 'null'::jsonb, 'lista aviso: 60 com prazo em 90 dias = sem aviso');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'c5')->'aviso_prazo' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c7')->'aviso_prazo' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c8')->'aviso_prazo' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c6')->'aviso_prazo' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ad', :'c2')->'aviso_prazo' = 'null'::jsonb,
                  'lista aviso: 40/45, sem percentual e 60 sem prazo nunca');
-- Contagem da A: c1 (30), c3 (60), c4 (vencido). ci/cv (inativos, 10 dias) e dd/cb da B ficam fora.
SELECT pg_temp.ok(:'l_ad'::jsonb->'avisos' = '{"aviso_60": 1, "aviso_30": 1, "vencido": 1}'::jsonb
                  AND :'l_sa'::jsonb->'avisos' = :'l_ad'::jsonb->'avisos' AND :'l_st'::jsonb->'avisos' = :'l_ad'::jsonb->'avisos',
                  'lista aviso: contagem da A sem inativos nem outra org');
SELECT pg_temp.ok(:'l_ab'::jsonb->'avisos' = '{"aviso_60": 0, "aviso_30": 2, "vencido": 0}'::jsonb,
                  'lista aviso: contagem da B so com a B');

-- 9) PENDÊNCIA (6) ----------------------------------------------------------------------------------------
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'c2')->>'sem_percentual')::boolean
                  AND (pg_temp.linha(:'l_ad', :'ge')->>'sem_percentual')::boolean
                  AND (pg_temp.linha(:'l_ad', :'c8')->>'sem_percentual')::boolean
                  AND NOT (pg_temp.linha(:'l_ad', :'c5')->>'sem_percentual')::boolean,
                  'pendencia: sem percentual (sem linha ou so data)');
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'c6')->>'sem_prazo_final')::boolean
                  AND NOT (pg_temp.linha(:'l_ad', :'c7')->>'sem_prazo_final')::boolean
                  AND NOT (pg_temp.linha(:'l_ad', :'c1')->>'sem_prazo_final')::boolean
                  AND NOT (pg_temp.linha(:'l_ad', :'c2')->>'sem_prazo_final')::boolean,
                  'pendencia: 60/70 sem prazo final (45 e sem percentual nao entram)');
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'c6')->>'sem_data_inicio')::boolean
                  AND (pg_temp.linha(:'l_ad', :'c2')->>'sem_data_inicio')::boolean
                  AND NOT (pg_temp.linha(:'l_ad', :'c5')->>'sem_data_inicio')::boolean,
                  'pendencia: sem data de inicio');
SELECT pg_temp.ok(:'l_ad'::jsonb->'pendencias' = '{"sem_percentual": 3, "sem_prazo_final": 1, "sem_data_inicio": 5}'::jsonb,
                  'pendencia: contagens da A (3 sem percentual, 1 sem prazo, 5 sem inicio)');
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'ci') IS NULL AND pg_temp.linha(:'l_ad', :'cv') IS NULL,
                  'pendencia: perfil inativo e vinculo inativo fora da lista e das contagens');
SELECT pg_temp.ok(:'l_ab'::jsonb->'pendencias' = '{"sem_percentual": 0, "sem_prazo_final": 0, "sem_data_inicio": 0}'::jsonb,
                  'pendencia: outra org conta so a propria');

-- 9b) ESTAGIÁRIO fora (3): e1 (linha legada 70% hoje+10 = seria aviso_30 e sem data) e e2 (sem linha = seria
-- sem percentual), ambos com vínculo e perfil ATIVOS. Se entrassem, aviso_30 iria a 2, sem_percentual a 4 e
-- sem_data_inicio a 6/7 nas contagens já conferidas acima; aqui a ausência é conferida por id e por papel.
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'e1') IS NULL AND pg_temp.linha(:'l_ad', :'e2') IS NULL
                  AND pg_temp.linha(:'l_sa', :'e1') IS NULL AND pg_temp.linha(:'l_sa', :'e2') IS NULL
                  AND pg_temp.linha(:'l_st', :'e1') IS NULL AND pg_temp.linha(:'l_st', :'e2') IS NULL,
                  'estagiario: ativo fora da lista (admin, super_admin, staff)');
SELECT pg_temp.ok((:'l_ad'::jsonb->'avisos'->>'aviso_30')::int = 1
                  AND (:'l_ad'::jsonb->'pendencias'->>'sem_percentual')::int = 3
                  AND (:'l_ad'::jsonb->'pendencias'->>'sem_data_inicio')::int = 5
                  AND (:'l_ad'::jsonb->>'total_pendentes')::int = 5
                  AND jsonb_array_length(:'l_ad'::jsonb->'corretores') = 11,
                  'estagiario: fora das contagens (avisos, pendencias, total)');
SELECT pg_temp.snap() AS s9 \gset
SELECT pg_temp.nlog() AS n9 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'e1', 40, NULL) AS e_a \gset
SELECT pg_temp.try_pct(:'e2', 60, :'hoje'::date + 100) AS e_b \gset
SELECT pg_temp.try_salvar(:'e2', :'hoje'::date - 10, 12) AS e_c \gset
RESET ROLE;
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_pct(:'e2', 70, NULL) AS e_d \gset
RESET ROLE;
SELECT pg_temp.ok(:'e_a' = '42501' AND :'e_b' = '42501' AND :'e_c' = '42501' AND :'e_d' = '42501'
                  AND pg_temp.snap() = :'s9' AND pg_temp.nlog() = :'n9'::int,
                  'estagiario: gravacao recusada 42501 sem efeito (admin e super_admin)');

-- 10) COMPATIBILIDADE com a v1 (6) -------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(pg_temp.linha(:'l_ad', :'c1')) k)
                  = ARRAY['aviso_prazo', 'data_contrato', 'equipes', 'nome', 'pendente', 'percentual', 'prazo_final',
                          'prazo_meses', 'proxima_renovacao', 'sem_data_inicio', 'sem_percentual', 'sem_prazo_final',
                          'tempo_de_casa_meses', 'user_id']
                  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'l_ad'::jsonb) k)
                  = ARRAY['avisos', 'corretores', 'equipes_opcoes', 'hoje', 'imobiliaria', 'pendencias', 'total_pendentes'],
                  'v1: chaves antigas mantidas + novas (sem email/telefone/cpf)');
SELECT pg_temp.ok((:'l_ad'::jsonb->>'total_pendentes')::int = 5
                  AND (pg_temp.linha(:'l_ad', :'c6')->>'pendente')::boolean
                  AND NOT (pg_temp.linha(:'l_ad', :'c8')->>'pendente')::boolean,
                  'v1: pendente = sem data (linha so com percentual continua pendente)');
SELECT pg_temp.ok((pg_temp.linha(:'l_ad', :'c8')->>'proxima_renovacao')::date
                  = public.contrato_proxima_renovacao(:'hoje'::date - 50, 12::smallint, :'hoje'::date)
                  AND pg_temp.linha(:'l_ad', :'c6')->'proxima_renovacao' = 'null'::jsonb,
                  'v1: renovacao em meses segue igual');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c1', :'hoje'::date - 10, 6) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 10 AND c.prazo_meses = 6
                    AND c.percentual = 70 AND c.prazo_final = :'hoje'::date + 20
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c1'),
                  'v1: salvar data e prazo preserva percentual e prazo final');
SELECT pg_temp.snap() AS s4 \gset
SELECT pg_temp.nlog() AS n4 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c1', :'hoje'::date + 21, 6) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s4' AND pg_temp.nlog() = :'n4'::int,
                  'v1: data de inicio depois do prazo final recusada sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 5, 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 5 AND c.percentual = 60
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c6'),
                  'v1: salvar data em linha so com percentual completa a linha');

-- 11) APAGAR data/prazo (legado, só super_admin) (3) ------------------------------------------------------
SELECT pg_temp.snap() AS s5 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c8', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s5', 'apagar nega 42501: admin e linha mantida');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c8', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND NOT EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c8'),
                  'apagar pode: super_admin apaga linha sem percentual');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c1', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato IS NULL AND c.prazo_meses IS NULL AND c.percentual = 70
                    AND c.prazo_final = :'hoje'::date + 20
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c1'),
                  'apagar pode: super_admin limpa so a data e mantem percentual e prazo final');

-- 12) MESMA PESSOA EM DUAS IMOBILIÁRIAS (2) ----------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.linha(:'l_ad', :'dd')->>'percentual' = '45' AND pg_temp.linha(:'l_ad', :'dd')->'prazo_final' = 'null'::jsonb
                  AND pg_temp.linha(:'l_ab', :'dd')->>'percentual' = '70'
                  AND (pg_temp.linha(:'l_ab', :'dd')->>'prazo_final')::date = :'hoje'::date + 5,
                  'multiorg leitura: cada admin ve so o percentual da propria org');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_pct(:'dd', 60, :'hoje'::date + 400) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND (SELECT c.percentual = 60 FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'dd')
                  AND (SELECT c.percentual = 70 AND c.prazo_final = :'hoje'::date + 5 FROM public.corretor_contratos c
                        WHERE c.organization_id = :'org_b' AND c.user_id = :'dd'),
                  'multiorg alteracao: admin A muda so a linha da A, B preservada');

-- 13) FUSO (2): oráculo independente = relógio UTC - 3h (SP sem horário de verão desde 2019) -----------------
SELECT ((now() AT TIME ZONE 'UTC') - interval '3 hours')::date AS sp_oraculo \gset
SET LOCAL TimeZone = 'Etc/GMT-14';
SELECT public.contrato_aviso_prazo(60::smallint, ((now() AT TIME ZONE 'UTC') - interval '3 hours')::date + 30) AS av_mais14 \gset
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_mais14 \gset
RESET ROLE;
SET LOCAL TimeZone = 'Etc/GMT+12';
SELECT public.contrato_aviso_prazo(60::smallint, ((now() AT TIME ZONE 'UTC') - interval '3 hours')::date + 30) AS av_menos12 \gset
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_menos12 \gset
RESET ROLE;
SET LOCAL TimeZone = 'UTC';
SELECT pg_temp.ok((:'l_mais14'::jsonb->>'hoje')::date = :'sp_oraculo'::date
                  AND (:'l_menos12'::jsonb->>'hoje')::date = :'sp_oraculo'::date,
                  'fuso: hoje da lista = dia SP com sessao em UTC+14 e UTC-12');
SELECT pg_temp.ok(:'av_mais14' = 'aviso_30' AND :'av_menos12' = 'aviso_30',
                  'fuso: aviso padrao conta a partir do dia SP (30 dias = 2o aviso)');

-- 14) FUSO com INSTANTE FIXO (5): o relógio (public.contrato_agora) é congelado dentro desta transação desfeita.
--   A = 2026-12-10 01:30 UTC = 09/12 22:30 em SP  -> dia UTC já virou (10/12), dia SP ainda é 09/12.
--   B = 2026-12-10 03:30 UTC = 10/12 00:30 em SP  -> controle: dia SP também virou.
-- c3 recebe prazo final 09/12/2026 (vence "hoje" em A; vencido em B). Com dia UTC, A daria 'vencido' e
-- hoje=10/12: os testes reprovam em qualquer horário de execução (não dependem do relógio real).
SET LOCAL TimeZone = 'UTC';
SET LOCAL session_replication_role = replica;
UPDATE public.corretor_contratos SET prazo_final = DATE '2026-12-09'
 WHERE organization_id = :'org_a' AND user_id = :'c3';
SET LOCAL session_replication_role = origin;
CREATE OR REPLACE FUNCTION public.contrato_agora()
RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT timestamptz '2026-12-10 01:30:00+00' $$;
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_fa \gset
RESET ROLE;
SELECT public.contrato_aviso_prazo(60::smallint, DATE '2026-12-09') AS av_a_hoje \gset
SELECT public.contrato_aviso_prazo(70::smallint, DATE '2027-01-09') AS av_a_31 \gset
CREATE OR REPLACE FUNCTION public.contrato_agora()
RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT timestamptz '2026-12-10 03:30:00+00' $$;
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l_fb \gset
RESET ROLE;
SELECT public.contrato_aviso_prazo(60::smallint, DATE '2026-12-09') AS av_b_hoje \gset
SELECT public.contrato_aviso_prazo(70::smallint, DATE '2027-01-09') AS av_b_31 \gset
SELECT pg_temp.ok((:'l_fa'::jsonb->>'hoje')::date = DATE '2026-12-09',
                  'fuso fixo: 01h30 UTC (22h30 SP) lista hoje = 09/12 (dia SP, nao o UTC)');
SELECT pg_temp.ok(:'av_a_hoje' = 'aviso_30' AND :'av_a_31' = 'aviso_60',
                  'fuso fixo: 01h30 UTC aviso padrao vence hoje = 2o aviso e 31 dias = 1o aviso');
SELECT pg_temp.ok(pg_temp.linha(:'l_fa', :'c3')->>'aviso_prazo' = 'aviso_30'
                  AND (pg_temp.linha(:'l_fa', :'c3')->>'prazo_final')::date = DATE '2026-12-09',
                  'fuso fixo: 01h30 UTC lista prazo de 09/12 ainda nao vencido');
SELECT pg_temp.ok((:'l_fb'::jsonb->>'hoje')::date = DATE '2026-12-10'
                  AND :'av_b_hoje' = 'vencido' AND :'av_b_31' = 'aviso_30',
                  'fuso fixo controle: 03h30 UTC (00h30 SP) hoje = 10/12, vencido e 30 dias = 2o aviso');
SELECT pg_temp.ok(pg_temp.linha(:'l_fb', :'c3')->>'aviso_prazo' = 'vencido'
                  AND (pg_temp.linha(:'l_fb', :'c3')->>'prazo_final')::date = DATE '2026-12-09',
                  'fuso fixo controle: 03h30 UTC lista prazo de 09/12 vencido');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
