-- Suíte SQL: início gravável SEM prazo em meses (migration 20270415120000, cartão t_070d6985, adendo do MAX Principal
-- de 09/12/2026 à spec t_3fcef02a). Rodar SEMPRE pelo kit (fabrica/kit-testes/runner-sql.sh v3), em banco
-- descartável; nunca em produção: supabase/tests/run-corretor-contratos-inicio-sem-meses.sh
-- Dados 100% fictícios criados aqui, dentro da transação desfeita. Saída: só rótulo, ok/FALHA e contagens.
--
-- TOTAL ESPERADO = 34 (lista exata em corretor-contratos-inicio-sem-meses.catalogo.txt):
--   matriz "gravar início sem meses" 14 = 2 pode (super_admin, admin) + 2 plataforma (sem contexto nega, com
--     "Entrar como" pode) + 10 negativos sem efeito (staff, gestor, team_leader, coordenador, corretor o próprio,
--     corretor de outra org, admin de outra org, anon sem login, alvo de outra org, alvo estagiário)
--   + 8 valores (só data em linha com percentual; pessoa sem linha; meses existentes mantidos; meses sem data
--     recusado; meses fora de 1..120 recusado; data infinita recusada; início depois do prazo final recusado;
--     data e meses da v1 iguais)
--   + 3 apagar (legado: admin nega; super_admin limpa e mantém percentual; super_admin apaga linha sem percentual)
--   + 3 tabela (meses sem data 23514 com o nome da regra; data sem meses aceita; regra nova da migration)
--   + 4 lista (sai de "sem data de início"; sem renovação; contagem do banco; mantém percentual/prazo final)
--   + 1 auditoria (sem data, prazo_meses null) + 1 multiorg (só a linha da org atual) = 34.
--
-- Imobiliária A: super_admin (sa), admin (ad), staff (st), gestor (ge), team leader (tl), coordenador (co),
--   corretores c1..c8, e2 estagiário ATIVO (vínculo e perfil ativos, sem papel corretor/gestor/team_leader).
--   Imobiliária B: admin (ab), corretor (cb). dd: corretor nas duas. pl: plataforma com "Entrar como" na A (psid).
-- Contratos (hoje = dia SP): c1 70% início hoje-450/12m prazo final hoje+20; c3 60% sem data e sem prazo final;
--   c5 40% início hoje-100/12m; c6 45% sem data; c7 70% sem data, prazo final hoje+30; c8 só data hoje-50/24m;
--   c2/c4/ge sem linha; dd A 45% sem data / B 70% início 2024-06-01/24m; cb (B) 70% sem data.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.err_con(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _c text;
BEGIN EXECUTE _sql; RETURN 'sem_erro';
EXCEPTION WHEN others THEN GET STACKED DIAGNOSTICS _c = CONSTRAINT_NAME; RETURN SQLSTATE || ':' || coalesce(_c, ''); END $$;
CREATE FUNCTION pg_temp.try_salvar(_u uuid, _d date, _p integer) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.contrato_corretor_salvar(_u, _d, _p::smallint); RETURN 'sem_erro';
EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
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
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err_con(text), pg_temp.try_salvar(uuid, date, integer),
  pg_temp.linha(jsonb, uuid) TO authenticated, anon, service_role;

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
  (:'org_a', 'teste-ism-a', 'Imobiliaria Exemplo A', 'ativa'),
  (:'org_b', 'teste-ism-b', 'Imobiliaria Exemplo B', 'ativa');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'c3', :'c4',
  :'c5', :'c6', :'c7', :'c8', :'e2', :'ab', :'cb', :'dd', :'pl']::uuid[]);
INSERT INTO public.profiles (id, nome, ativo, organization_id)
  SELECT u, 'Pessoa ' || right(u::text, 3), true,
         CASE WHEN u::text LIKE 'b%' OR u = :'pl'::uuid THEN :'org_b'::uuid ELSE :'org_a'::uuid END
    FROM unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7',
                      :'c8', :'e2', :'ab', :'cb', :'dd', :'pl']::uuid[]) u;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT :'org_a', u, true
    FROM unnest(ARRAY[:'sa', :'ad', :'st', :'ge', :'tl', :'co', :'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7',
                      :'c8', :'e2', :'dd']::uuid[]) u;
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_b', :'ab', true), (:'org_b', :'cb', true), (:'org_b', :'dd', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'sa', 'super_admin', :'org_a'), (:'ad', 'admin', :'org_a'), (:'st', 'staff', :'org_a'),
  (:'ge', 'gestor', :'org_a'), (:'tl', 'team_leader', :'org_a'), (:'co', 'coordenador', :'org_a'),
  (:'ab', 'admin', :'org_b'), (:'cb', 'corretor', :'org_b'), (:'dd', 'corretor', :'org_b');
INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT u, 'corretor', :'org_a'
    FROM unnest(ARRAY[:'c1', :'c2', :'c3', :'c4', :'c5', :'c6', :'c7', :'c8', :'dd']::uuid[]) u;
INSERT INTO public.platform_admins (user_id) VALUES (:'pl');
INSERT INTO auth.sessions (id, user_id) VALUES (:'psid', :'pl');
INSERT INTO public.platform_org_context_sessions (actor_user_id, auth_session_id, organization_id, expires_at, ended_at)
  VALUES (:'pl', :'psid', :'org_a', now() + interval '1 hour', NULL);
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final) VALUES
  (:'org_a', :'c1', :'hoje'::date - 450, 12, 70, :'hoje'::date + 20),
  (:'org_a', :'c3', NULL, NULL, 60, NULL),
  (:'org_a', :'c5', :'hoje'::date - 100, 12, 40, NULL),
  (:'org_a', :'c6', NULL, NULL, 45, NULL),
  (:'org_a', :'c7', NULL, NULL, 70, :'hoje'::date + 30),
  (:'org_a', :'c8', :'hoje'::date - 50, 24, NULL, NULL),
  (:'org_a', :'dd', NULL, NULL, 45, NULL),
  (:'org_b', :'dd', DATE '2024-06-01', 24, 70, :'hoje'::date + 5),
  (:'org_b', :'cb', NULL, NULL, 70, NULL);
SET LOCAL session_replication_role = origin;

-- Lista antes (admin A): contagem "sem data de início" de referência.
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l0 \gset
RESET ROLE;

-- 1) MATRIZ "gravar início sem meses" (14) ---------------------------------------------------------------
-- Negativos sobre c6 (45%, sem data): 42501 E tabela (md5) e auditoria iguais.
SELECT pg_temp.snap() AS s0 \gset
SELECT pg_temp.nlog() AS n0 \gset
SELECT pg_temp.as_user(:'st');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: staff');
SELECT pg_temp.as_user(:'ge');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: gestor');
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: team_leader');
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: coordenador');
SELECT pg_temp.as_user(:'c6');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: corretor (o proprio)');
SELECT pg_temp.as_user(:'cb');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: corretor de outra org');
SELECT pg_temp.as_user(:'ab');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: admin de outra org');
SELECT pg_temp.as_anon();
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: anon (sem login)');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'cb', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: alvo de outra org');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'e2', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int, 'inicio sem meses nega 42501 sem efeito: alvo estagiario');
SELECT pg_temp.as_user(:'pl');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s0' AND pg_temp.nlog() = :'n0'::int,
                  'inicio sem meses plataforma (D8) nega 42501 sem efeito: sem contexto');
-- Positivos: super_admin grava em c6 (linha só com percentual 45); admin em c3 (60% sem prazo final).
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 10 AND c.prazo_meses IS NULL
                    AND c.percentual = 45 AND c.prazo_final IS NULL AND c.atualizado_por = :'sa'
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c6'),
                  'inicio sem meses pode: super_admin grava so a data');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c3', :'hoje'::date - 20, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 20 AND c.prazo_meses IS NULL
                    AND c.percentual = 60 AND c.prazo_final IS NULL AND c.atualizado_por = :'ad'
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c3'),
                  'inicio sem meses pode: admin grava so a data');
SELECT pg_temp.as_user(:'pl', :'psid');
SELECT pg_temp.try_salvar(:'c4', :'hoje'::date - 30, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 30 AND c.prazo_meses IS NULL
                    AND c.percentual IS NULL AND c.atualizado_por = :'pl'
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c4'),
                  'inicio sem meses plataforma (D8) pode: com Entrar como valido');

-- 2) VALORES (8) -------------------------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT c.percentual = 45 AND c.prazo_meses IS NULL
                     FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c6'),
                  'valor: so data em linha com percentual mantem percentual e nao inventa meses');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c2', :'hoje'::date - 5, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 5 AND c.prazo_meses IS NULL
                    AND c.percentual IS NULL AND c.prazo_final IS NULL AND c.criado_por = :'ad'
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c2'),
                  'valor: pessoa sem linha ganha so a data de inicio');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c8', :'hoje'::date - 60, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 60 AND c.prazo_meses = 24
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c8'),
                  'valor: mudar so a data mantem os meses que ja existiam');
SELECT pg_temp.snap() AS s1 \gset
SELECT pg_temp.nlog() AS n1 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c6', NULL, 12) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s1' AND pg_temp.nlog() = :'n1'::int,
                  'valor: meses sem data recusado 22023 sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c6', :'hoje'::date - 10, 0) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s1' AND pg_temp.nlog() = :'n1'::int,
                  'valor: meses fora de 1 a 120 recusado 22023 sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c6', 'infinity'::date, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s1' AND pg_temp.nlog() = :'n1'::int,
                  'valor: data infinita recusada 22023 sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c7', :'hoje'::date + 31, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '22023' AND pg_temp.snap() = :'s1' AND pg_temp.nlog() = :'n1'::int,
                  'valor: inicio sem meses depois do prazo final recusado 22023 sem efeito');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c5', :'hoje'::date - 90, 6) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato = :'hoje'::date - 90 AND c.prazo_meses = 6
                    AND c.percentual = 40 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c5'),
                  'valor: data e meses juntos (chamada da v1) seguem iguais');

-- 3) APAGAR (legado, só super_admin) (3) ---------------------------------------------------------------------
SELECT pg_temp.snap() AS s2 \gset
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'c6', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = '42501' AND pg_temp.snap() = :'s2', 'apagar nega 42501: admin e linha mantida');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c6', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND (SELECT c.data_contrato IS NULL AND c.prazo_meses IS NULL AND c.percentual = 45
                    FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'c6'),
                  'apagar pode: super_admin limpa a data sem meses e mantem o percentual');
SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.try_salvar(:'c2', NULL, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro' AND NOT EXISTS (SELECT 1 FROM public.corretor_contratos c
                    WHERE c.organization_id = :'org_a' AND c.user_id = :'c2'),
                  'apagar pode: super_admin apaga linha so com data e sem percentual');

-- 4) TABELA (3) ------------------------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.err_con(format('UPDATE public.corretor_contratos SET data_contrato = NULL '
                    'WHERE organization_id = %L AND user_id = %L', :'org_a', :'c1'))
                  = '23514:corretor_contratos_data_prazo_juntos',
                  'tabela: meses sem data recusado 23514 pela regra data_prazo_juntos');
-- UPDATE numa instrução e conferência na seguinte (a mesma instrução não enxerga o efeito da função).
SELECT pg_temp.err_con(format('UPDATE public.corretor_contratos SET prazo_meses = NULL '
                    'WHERE organization_id = %L AND user_id = %L', :'org_a', :'c5')) AS e \gset
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND (SELECT c.prazo_meses IS NULL AND c.data_contrato IS NOT NULL FROM public.corretor_contratos c
                        WHERE c.organization_id = :'org_a' AND c.user_id = :'c5'),
                  'tabela: data sem meses aceita');
SELECT pg_temp.ok((SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
                     WHERE c.conrelid = 'public.corretor_contratos'::regclass
                       AND c.conname = 'corretor_contratos_data_prazo_juntos')
                  = 'CHECK (((prazo_meses IS NULL) OR (data_contrato IS NOT NULL)))',
                  'tabela: regra data_prazo_juntos = meses so com data');

-- 5) LISTA (4) -------------------------------------------------------------------------------------------------
SELECT pg_temp.as_user(:'ad');
SELECT public.contratos_corretores_listar() AS l1 \gset
SELECT public.contratos_corretores_listar(_so_pendentes => true) AS l1p \gset
RESET ROLE;
SELECT pg_temp.ok(NOT (pg_temp.linha(:'l1', :'c3')->>'pendente')::boolean
                  AND NOT (pg_temp.linha(:'l1', :'c3')->>'sem_data_inicio')::boolean
                  AND pg_temp.linha(:'l1p', :'c3') IS NULL AND pg_temp.linha(:'l0', :'c3') IS NOT NULL
                  AND (pg_temp.linha(:'l0', :'c3')->>'pendente')::boolean,
                  'lista: inicio sem meses sai de sem data de inicio');
SELECT pg_temp.ok(pg_temp.linha(:'l1', :'c3')->'proxima_renovacao' = 'null'::jsonb
                  AND pg_temp.linha(:'l1', :'c3')->'prazo_meses' = 'null'::jsonb
                  AND (pg_temp.linha(:'l1', :'c3')->>'data_contrato')::date = :'hoje'::date - 20,
                  'lista: inicio sem meses nao tem renovacao em meses');
-- Contagem do banco (oráculo pela montagem): antes c2, c3, c4, c6, c7, ge, tl, dd = 8; depois c3 e c4 ganharam
-- início sem meses; c2 e c6 ganharam e depois foram apagados (super_admin) → c2, c6, c7, ge, tl, dd = 6.
SELECT pg_temp.ok((:'l0'::jsonb->'pendencias'->>'sem_data_inicio')::int = 8
                  AND (:'l1'::jsonb->'pendencias'->>'sem_data_inicio')::int = 6,
                  'lista: contagem sem data de inicio vem do banco (8 -> 6)');
SELECT pg_temp.ok(pg_temp.linha(:'l1', :'c3')->>'percentual' = '60'
                  AND (pg_temp.linha(:'l1', :'c3')->>'sem_prazo_final')::boolean
                  AND (pg_temp.linha(:'l1', :'c4')->>'sem_percentual')::boolean,
                  'lista: inicio sem meses mantem percentual e pendencias de prazo final');

-- 6) AUDITORIA (1) e MULTIORG (1) ---------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT a.payload = jsonb_build_object('alvo', :'c3'::uuid, 'tinha_contrato', false, 'prazo_meses', NULL)
                     AND a.autor_id = :'ad'::uuid
                     FROM public.activity_logs a WHERE a.acao = 'corretor_contrato_salvo'
                      AND a.payload->>'alvo' = :'c3' ORDER BY a.created_at DESC LIMIT 1),
                  'auditoria: inicio sem meses registra sem data e prazo_meses null');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.try_salvar(:'dd', :'hoje'::date - 15, NULL) AS e \gset
RESET ROLE;
SELECT pg_temp.ok(:'e' = 'sem_erro'
                  AND (SELECT c.data_contrato = :'hoje'::date - 15 AND c.prazo_meses IS NULL
                         FROM public.corretor_contratos c WHERE c.organization_id = :'org_a' AND c.user_id = :'dd')
                  AND (SELECT c.data_contrato = DATE '2024-06-01' AND c.prazo_meses = 24 AND c.percentual = 70
                         FROM public.corretor_contratos c WHERE c.organization_id = :'org_b' AND c.user_id = :'dd'),
                  'multiorg: admin A grava inicio so na linha da A, B preservada');

-- Resultado ------------------------------------------------------------------------------------------------
SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
