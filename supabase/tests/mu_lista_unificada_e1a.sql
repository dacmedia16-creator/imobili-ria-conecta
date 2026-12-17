-- Suíte da E1a (t_8cfdb2e2): chave única + sigla automática + funções mu_*. Só dados fictícios (@example.test).
-- Rodar SEMPRE pelo runner-sql.sh: arquivos = mu_lista_unificada_e1a_antes.sql, a migration e esta suíte; total 37.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue1a-u-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.o(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('mue1a-o-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _sid uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'session_id', _sid)::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('role', 'authenticated', true) $$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true),
         set_config('role', 'anon', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.u(text), pg_temp.o(text) TO authenticated, anon;

-- ---------- Montagem fictícia ----------
INSERT INTO public.organization_groups (id, nome, admins_liberam) VALUES
  (pg_temp.o('G1'), 'Grupo teste 1', true), (pg_temp.o('G2'), 'Grupo teste 2', false);
INSERT INTO public.organizations (id, slug, nome, status, group_id) VALUES
  (pg_temp.o('A'), 'mue1a-a', 'Imobiliária Alfa', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('B'), 'mue1a-b', 'Imobiliária Beta', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('C'), 'mue1a-c', 'Gama', 'ativa', pg_temp.o('G1')),
  (pg_temp.o('E'), 'mue1a-e', 'Delta', 'suspensa', pg_temp.o('G1'));
SET LOCAL session_replication_role = replica;
DO $$ DECLARE k text; BEGIN
  FOREACH k IN ARRAY ARRAY['plat','pa','adm','admg','ges','tl','cor','jur','fin','mu','one','vi','vo','vp'] LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at, created_at, updated_at)
    VALUES (pg_temp.u(k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mue1a-' || k || '@example.test',
            '{}', jsonb_build_object('nome', 'Teste ' || k), now(), now(), now());
    INSERT INTO public.profiles (id, nome, email, organization_id, ativo)
    VALUES (pg_temp.u(k), 'Teste ' || k, 'mue1a-' || k || '@example.test', pg_temp.o('A'), k <> 'vp');
    INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (pg_temp.o('A'), pg_temp.u(k), true, 'cadastro');
  END LOOP;
  INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.u('plat'));
  INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES
    (pg_temp.o('B'), pg_temp.u('admg'), true, 'segunda_unidade'),
    (pg_temp.o('B'), pg_temp.u('mu'), true, 'segunda_unidade'),
    (pg_temp.o('B'), pg_temp.u('vi'), false, 'segunda_unidade'), (pg_temp.o('C'), pg_temp.u('vi'), true, 'segunda_unidade'),
    (pg_temp.o('B'), pg_temp.u('vo'), true, 'segunda_unidade'), (pg_temp.o('E'), pg_temp.u('vo'), true, 'segunda_unidade'),
    (pg_temp.o('B'), pg_temp.u('vp'), true, 'segunda_unidade');
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (pg_temp.u('pa'), 'super_admin', pg_temp.o('A')), (pg_temp.u('adm'), 'admin', pg_temp.o('A')),
    (pg_temp.u('admg'), 'admin', pg_temp.o('A')), (pg_temp.u('admg'), 'admin', pg_temp.o('B')),
    (pg_temp.u('ges'), 'gestor', pg_temp.o('A')), (pg_temp.u('tl'), 'team_leader', pg_temp.o('A')),
    (pg_temp.u('cor'), 'corretor', pg_temp.o('A')), (pg_temp.u('jur'), 'juridico', pg_temp.o('A')),
    (pg_temp.u('fin'), 'financeiro', pg_temp.o('A')), (pg_temp.u('one'), 'corretor', pg_temp.o('A')),
    (pg_temp.u('mu'), 'corretor', pg_temp.o('A')), (pg_temp.u('mu'), 'juridico', pg_temp.o('B')),
    (pg_temp.u('vi'), 'corretor', pg_temp.o('A')), (pg_temp.u('vo'), 'corretor', pg_temp.o('A')), (pg_temp.u('vp'), 'corretor', pg_temp.o('A')),
    -- E2a: mu_orgs_visiveis exige papel na imobiliária; estes papéis mantêm o teste isolando só a condição original (vínculo inativo, imobiliária inativa, contexto de plataforma)
    (pg_temp.u('vi'), 'corretor', pg_temp.o('C')), (pg_temp.u('vo'), 'corretor', pg_temp.o('B')), (pg_temp.u('plat'), 'corretor', pg_temp.o('B'));
END $$;
-- banco de teste restaurado só do schema public: auth.sessions pode não ter not_after (existe na produção); desfeito no ROLLBACK
ALTER TABLE auth.sessions ADD COLUMN IF NOT EXISTS not_after timestamptz;
INSERT INTO auth.sessions (id, user_id) VALUES (pg_temp.o('SESS'), pg_temp.u('plat'));
INSERT INTO public.platform_org_context_sessions (actor_user_id, auth_session_id, organization_id, expires_at)
  VALUES (pg_temp.u('plat'), pg_temp.o('SESS'), pg_temp.o('B'), now() + interval '1 hour');
SET LOCAL session_replication_role = origin;
CREATE FUNCTION pg_temp.vis(_u text, _sid uuid DEFAULT NULL) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE v uuid[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u), _sid);
  v := public.mu_orgs_visiveis('vendas');
  RESET ROLE; RETURN v; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.vis(text, uuid) TO authenticated;

-- ---------- Ligar: 8 papéis negados (42501 e nada gravado) ----------
DO $$ DECLARE l record; s text; BEGIN
  FOR l IN SELECT * FROM (VALUES ('administrador principal A', 'pa'), ('admin A', 'adm'),
      ('admin do grupo nas duas (admins_liberam=true)', 'admg'), ('gestor', 'ges'), ('team_leader', 'tl'),
      ('corretor', 'cor'), ('juridico', 'jur'), ('financeiro', 'fin')) v(lbl, k) LOOP
    PERFORM pg_temp.as_user(pg_temp.u(l.k));
    s := pg_temp.err(format('SELECT public.mu_lista_unificada_definir(%L, true)', pg_temp.u('mu')));
    RESET ROLE;
    PERFORM pg_temp.ok(s = '42501' AND (SELECT count(*) FROM public.mu_lista_unificada) = 0
      AND (SELECT count(*) FROM public.mu_lista_unificada_audit) = 0, 'ligar nega: ' || l.lbl);
  END LOOP;
END $$;
-- sem login (anon): a função nem é executável por anon
SELECT pg_temp.as_anon();
CREATE TEMP TABLE res_anon AS SELECT pg_temp.err(format('SELECT public.mu_lista_unificada_definir(%L, true)', pg_temp.u('mu'))) AS s,
  pg_temp.err('SELECT public.mu_lista_unificada_estado()') AS e;
RESET ROLE;
SELECT pg_temp.ok((SELECT s FROM res_anon) = '42501' AND (SELECT count(*) FROM public.mu_lista_unificada) = 0
  AND (SELECT count(*) FROM public.mu_lista_unificada_audit) = 0, 'ligar nega: sem login (anon)');
-- plataforma em contexto de imobiliária
SELECT pg_temp.as_user(pg_temp.u('plat'), pg_temp.o('SESS'));
CREATE TEMP TABLE res_ctx AS SELECT pg_temp.err(format('SELECT public.mu_lista_unificada_definir(%L, true)', pg_temp.u('mu'))) AS s;
RESET ROLE;
SELECT pg_temp.ok((SELECT s FROM res_ctx) = '42501' AND (SELECT count(*) FROM public.mu_lista_unificada) = 0
  AND (SELECT count(*) FROM public.mu_lista_unificada_audit) = 0, 'ligar nega: plataforma em contexto de imobiliária');
-- pessoa com 1 vínculo
SELECT pg_temp.as_user(pg_temp.u('plat'));
CREATE TEMP TABLE res_um AS SELECT pg_temp.err(format('SELECT public.mu_lista_unificada_definir(%L, true)', pg_temp.u('one'))) AS s;
RESET ROLE;
SELECT pg_temp.ok((SELECT s FROM res_um) = '22023' AND (SELECT count(*) FROM public.mu_lista_unificada) = 0
  AND (SELECT count(*) FROM public.mu_lista_unificada_audit) = 0, 'ligar nega: pessoa com 1 vínculo');

-- orgs: chave desligada = só a sessão (antes de ligar)
SELECT pg_temp.ok(pg_temp.vis('mu') = ARRAY[pg_temp.o('A')], 'orgs: desligada = só sessão');

-- Ligar: positivo (imobiliárias criadas SEM informar sigla: a automática basta)
SELECT pg_temp.as_user(pg_temp.u('plat'));
CREATE TEMP TABLE res_ligar AS SELECT public.mu_lista_unificada_definir(pg_temp.u('mu'), true) AS j;
RESET ROLE;
SELECT pg_temp.ok((SELECT (j ->> 'ok') = '1' FROM res_ligar)
  AND (SELECT count(*) FROM public.mu_lista_unificada WHERE user_id = pg_temp.u('mu') AND ligada AND ligado_por = pg_temp.u('plat') AND area = 'vendas') = 1
  AND (SELECT count(*) FROM public.organizations WHERE id IN (pg_temp.o('A'), pg_temp.o('B')) AND sigla IS NOT NULL) = 2
  AND (SELECT count(*) FROM public.mu_lista_unificada) = 1 AND (SELECT count(*) FROM public.mu_lista_unificada_audit) = 1,
  'ligar: dono da plataforma');

-- orgs com a chave ligada
SELECT pg_temp.ok(pg_temp.vis('mu') @> ARRAY[pg_temp.o('A'), pg_temp.o('B')] AND pg_temp.vis('mu') <@ ARRAY[pg_temp.o('A'), pg_temp.o('B')], 'orgs: ligada = A e B');
SELECT pg_temp.ok(NOT (pg_temp.o('C') = ANY (pg_temp.vis('mu'))), 'orgs: imobiliária C sem vínculo nunca');

-- papel na imobiliária da linha
SELECT pg_temp.as_user(pg_temp.u('mu'));
CREATE TEMP TABLE res_papel AS SELECT
  public.mu_tem_papel_na_org(pg_temp.u('mu'), pg_temp.o('B'), ARRAY['juridico']::public.app_role[]) AS b_vale,
  public.mu_tem_papel_na_org(pg_temp.u('mu'), pg_temp.o('A'), ARRAY['juridico']::public.app_role[]) AS a_nao;
RESET ROLE;
SELECT pg_temp.ok((SELECT b_vale FROM res_papel), 'papel: juridico em B vale em B');
SELECT pg_temp.ok((SELECT a_nao FROM res_papel) IS FALSE, 'papel: juridico em B não vale em A');

-- estado: o próprio vê só o seu; leitura direta da tabela negada
SELECT pg_temp.as_user(pg_temp.u('mu'));
CREATE TEMP TABLE res_est_mu AS SELECT public.mu_lista_unificada_estado() AS j;
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.u('cor'));
CREATE TEMP TABLE res_est_cor AS SELECT public.mu_lista_unificada_estado() AS j,
  pg_temp.err('SELECT count(*) FROM public.mu_lista_unificada') AS leitura_direta;
RESET ROLE;
SELECT pg_temp.ok((SELECT (j ->> 'ligada')::boolean AND jsonb_array_length(j -> 'imobiliarias') = 2
    AND (SELECT bool_and(i ->> 'sigla' ~ '^[A-Z0-9]{2,5}$') FROM jsonb_array_elements(j -> 'imobiliarias') i) FROM res_est_mu)
  AND (SELECT NOT (j ->> 'ligada')::boolean AND jsonb_array_length(j -> 'imobiliarias') = 1
    AND (j -> 'imobiliarias' -> 0 ->> 'organization_id') = pg_temp.o('A')::text FROM res_est_cor)
  AND (SELECT leitura_direta = '42501' FROM res_est_cor), 'estado: vê só o próprio');
SELECT pg_temp.ok((SELECT e FROM res_anon) = '42501', 'estado: sem login nega');

-- orgs: revoke_unit B corta na hora
SELECT pg_temp.as_user(pg_temp.u('plat'));
DO $$ BEGIN PERFORM public.revoke_unit(pg_temp.u('mu'), pg_temp.o('B')); END $$;
RESET ROLE;
SELECT pg_temp.ok(pg_temp.vis('mu') = ARRAY[pg_temp.o('A')], 'orgs: revoke_unit B corta na hora');
SELECT pg_temp.as_user(pg_temp.u('mu'));
CREATE TEMP TABLE res_papel2 AS SELECT public.mu_tem_papel_na_org(pg_temp.u('mu'), pg_temp.o('B'), ARRAY['juridico']::public.app_role[]) AS b;
RESET ROLE;
SELECT pg_temp.ok((SELECT b FROM res_papel2) IS FALSE, 'papel: após revoke B não vale');

-- orgs: outros casos (chave gravada direto, como o dono faria)
INSERT INTO public.mu_lista_unificada (user_id, ligada, ligado_por)
  SELECT pg_temp.u(k), true, pg_temp.u('plat') FROM unnest(ARRAY['vi', 'vo', 'vp', 'plat']) k;
SELECT pg_temp.ok(pg_temp.vis('vi') @> ARRAY[pg_temp.o('A'), pg_temp.o('C')] AND pg_temp.vis('vi') <@ ARRAY[pg_temp.o('A'), pg_temp.o('C')], 'orgs: vínculo inativo fora');
SELECT pg_temp.ok(pg_temp.vis('vo') @> ARRAY[pg_temp.o('A'), pg_temp.o('B')] AND pg_temp.vis('vo') <@ ARRAY[pg_temp.o('A'), pg_temp.o('B')], 'orgs: imobiliária inativa fora');
SELECT pg_temp.ok(pg_temp.vis('vp') = ARRAY[]::uuid[], 'orgs: perfil inativo = vazio');
-- dono da plataforma com chave ligada e 2 vínculos ativos (A e B): sem a guarda de contexto o resultado seria {A,B}
SET LOCAL session_replication_role = replica;
INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (pg_temp.o('B'), pg_temp.u('plat'), true, 'segunda_unidade');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok(pg_temp.vis('plat') @> ARRAY[pg_temp.o('A'), pg_temp.o('B')] AND pg_temp.vis('plat') <@ ARRAY[pg_temp.o('A'), pg_temp.o('B')]
  AND pg_temp.vis('plat', pg_temp.o('SESS')) = ARRAY[pg_temp.o('B')], 'orgs: contexto de plataforma = só ctx');

-- auditoria: desligar grava DESLIGAR (e repetir não duplica); UPDATE/DELETE/TRUNCATE recusados
SELECT pg_temp.as_user(pg_temp.u('plat'));
CREATE TEMP TABLE desl_1 AS SELECT public.mu_lista_unificada_definir(pg_temp.u('mu'), false);
CREATE TEMP TABLE desl_2 AS SELECT public.mu_lista_unificada_definir(pg_temp.u('mu'), false);
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.mu_lista_unificada_audit WHERE acao = 'LIGAR' AND alvo_user_id = pg_temp.u('mu')
    AND ator_user_id = pg_temp.u('plat')) = 1, 'auditoria: ligar grava LIGAR');
SELECT pg_temp.ok((SELECT count(*) FROM public.mu_lista_unificada_audit WHERE acao = 'DESLIGAR' AND alvo_user_id = pg_temp.u('mu')) = 1
  AND (SELECT count(*) FROM public.mu_lista_unificada_audit) = 2
  AND (SELECT NOT ligada FROM public.mu_lista_unificada WHERE user_id = pg_temp.u('mu')), 'auditoria: desligar grava DESLIGAR');
CREATE TEMP TABLE md5_audit AS SELECT md5(string_agg(a::text, '|' ORDER BY id)) AS h FROM public.mu_lista_unificada_audit a;
SELECT pg_temp.ok(pg_temp.err('UPDATE public.mu_lista_unificada_audit SET acao = ''LIGAR'' WHERE true') = '42501'
  AND pg_temp.err('DELETE FROM public.mu_lista_unificada_audit WHERE true') = '42501'
  AND pg_temp.err('TRUNCATE public.mu_lista_unificada_audit') IS NOT NULL
  AND NOT has_table_privilege('authenticated', 'public.mu_lista_unificada_audit', 'TRUNCATE')
  AND NOT has_table_privilege('anon', 'public.mu_lista_unificada_audit', 'TRUNCATE')
  AND NOT has_table_privilege('authenticated', 'public.mu_lista_unificada_audit', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.mu_lista_unificada_audit', 'DELETE')
  AND (SELECT h FROM md5_audit) = (SELECT md5(string_agg(a::text, '|' ORDER BY id)) FROM public.mu_lista_unificada_audit a),
  'auditoria: UPDATE/DELETE recusados');

-- ---------- Sigla automática ----------
INSERT INTO public.organization_groups (id, nome) VALUES (pg_temp.o('G3'), 'Grupo sigla'), (pg_temp.o('G4'), 'Grupo sigla 2');
INSERT INTO public.organizations (id, slug, nome, group_id) VALUES (pg_temp.o('F'), 'mue1a-f', 'Imobiliária Sol Nascente', pg_temp.o('G3'));
SELECT pg_temp.ok((SELECT sigla FROM public.organizations WHERE id = pg_temp.o('F')) = 'SN', 'sigla: gerada no INSERT sem informar');
-- colisão: 153 "Única Escolha" no mesmo grupo + a mesma sigla permitida em OUTRO grupo
INSERT INTO public.organizations (slug, nome, group_id)
  SELECT 'mue1a-ue-' || g, 'Única Escolha', pg_temp.o('G4') FROM generate_series(1, 153) g;
INSERT INTO public.organizations (slug, nome, group_id) VALUES ('mue1a-ue-outro', 'Única Escolha', pg_temp.o('G3'));
SELECT pg_temp.ok((SELECT count(DISTINCT sigla) = 153 AND bool_and(sigla ~ '^[A-Z0-9]{2,5}$') AND count(*) = 153
      FROM public.organizations WHERE group_id = pg_temp.o('G4'))
  AND (SELECT sigla FROM public.organizations WHERE slug = 'mue1a-ue-outro') = 'UE'
  AND (SELECT count(*) FROM public.organizations WHERE group_id = pg_temp.o('G4') AND sigla = 'UE') = 1,
  'sigla: colisão resolvida sozinha (3 "Única Escolha" → UE1/UE2/UE3 ou sufixo, todas distintas)');
-- backfill: existentes sem sigla (gatilho desligado só para montar o cenário), em ordem de criação
ALTER TABLE public.organizations DISABLE TRIGGER mu_org_sigla_insert;
INSERT INTO public.organization_groups (id, nome) VALUES (pg_temp.o('G5'), 'Grupo backfill');
INSERT INTO public.organizations (slug, nome, group_id, created_at)
  SELECT 'mue1a-bf-' || g, CASE WHEN g % 3 = 0 THEN 'Única Escolha' WHEN g % 3 = 1 THEN 'Casa Nova' ELSE 'Xu' END, pg_temp.o('G5'),
         now() - make_interval(secs => 100 - g) FROM generate_series(1, 12) g;
ALTER TABLE public.organizations ENABLE TRIGGER mu_org_sigla_insert;
CREATE TEMP TABLE bf AS SELECT public.mu_sigla_backfill() AS n1;
CREATE TEMP TABLE bf2 AS SELECT public.mu_sigla_backfill() AS n2;
SELECT pg_temp.ok((SELECT n1 FROM bf) = 12 AND (SELECT n2 FROM bf2) = 0
  AND (SELECT count(*) FROM public.organizations WHERE sigla IS NULL) = 0
  AND (SELECT count(DISTINCT sigla) = 12 AND bool_and(sigla ~ '^[A-Z0-9]{2,5}$') FROM public.organizations WHERE group_id = pg_temp.o('G5')),
  'sigla: backfill preenche as existentes sem colisão e sem NULL');
SELECT pg_temp.ok(public.mu_sigla_gerar('Única Escolha 3', NULL) = 'UE3'
  AND public.mu_sigla_gerar('Imobiliária de Ílhéus 12', NULL) ~ '^[A-Z0-9]{2,5}$' AND public.mu_sigla_gerar('X', NULL) ~ '^[A-Z0-9]{2,5}$'
  AND public.mu_sigla_gerar('###', NULL) ~ '^[A-Z0-9]{2,5}$' AND public.mu_sigla_gerar('Ação & Cia', NULL) ~ '^[A-Z0-9]{2,5}$'
  AND public.mu_sigla_gerar('', NULL) ~ '^[A-Z0-9]{2,5}$' AND public.mu_sigla_gerar(NULL, NULL) ~ '^[A-Z0-9]{2,5}$'
  AND public.mu_sigla_gerar('Imobiliária', NULL) ~ '^[A-Z0-9]{2,5}$' AND public.mu_sigla_gerar('7', NULL) ~ '^[A-Z0-9]{2,5}$'
  AND public.mu_sigla_gerar('Companhia Muito Longa Demais Para Caber 99999', NULL) ~ '^[A-Z0-9]{2,5}$',
  'sigla: nome curto, com acento ou só símbolos gera 2–5 [A-Z0-9]');
-- dono edita / edição duplicada / formato inválido / admin da imobiliária
SELECT pg_temp.as_user(pg_temp.u('plat'));
CREATE TEMP TABLE ed AS SELECT public.plataforma_sigla_definir(pg_temp.o('F'), ' ab1 ') AS j;
RESET ROLE;
SELECT pg_temp.ok((SELECT sigla FROM public.organizations WHERE id = pg_temp.o('F')) = 'AB1' AND (SELECT (j ->> 'ok') = '1' FROM ed),
  'sigla: dono edita');
SELECT pg_temp.as_user(pg_temp.u('plat'));
CREATE TEMP TABLE ed2 AS SELECT pg_temp.err(format('SELECT public.plataforma_sigla_definir(%L, %L)',
  (SELECT id FROM public.organizations WHERE slug = 'mue1a-ue-outro'), 'AB1')) AS dup,
  pg_temp.err(format('SELECT public.plataforma_sigla_definir(%L, %L)', pg_temp.o('F'), 'A-1')) AS fmt,
  pg_temp.err(format('SELECT public.plataforma_sigla_definir(%L, %L)', pg_temp.o('F'), 'ABCDEF')) AS longo;
RESET ROLE;
SELECT pg_temp.ok((SELECT dup FROM ed2) = '23505' AND (SELECT sigla FROM public.organizations WHERE slug = 'mue1a-ue-outro') = 'UE',
  'sigla: edição duplicada no grupo');
SELECT pg_temp.ok((SELECT fmt = '23514' AND longo = '23514' FROM ed2) AND (SELECT sigla FROM public.organizations WHERE id = pg_temp.o('F')) = 'AB1',
  'sigla: formato inválido');
SELECT pg_temp.as_user(pg_temp.u('pa'));
CREATE TEMP TABLE ed3 AS SELECT pg_temp.err(format('SELECT public.plataforma_sigla_definir(%L, %L)', pg_temp.o('A'), 'ZZ')) AS a;
RESET ROLE;
SELECT pg_temp.ok((SELECT a = '42501' FROM ed3) AND (SELECT sigla FROM public.organizations WHERE id = pg_temp.o('A')) <> 'ZZ',
  'sigla nega: admin da imobiliária');

-- ---------- Não-regressão ----------
SELECT pg_temp.ok(
  (SELECT h FROM mu_e1a_antes WHERE k = 'fn') = (SELECT md5(string_agg(pg_get_functiondef(p.oid), '|' ORDER BY p.oid::regprocedure::text))
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('has_role', 'has_any_role', 'mt_ctx_org', 'current_org_id'))
  AND (SELECT h FROM mu_e1a_antes WHERE k = 'pol') = (SELECT md5(string_agg(c.relname || '.' || o.polname || '.' || o.polcmd::text || '.' ||
       coalesce(pg_get_expr(o.polqual, o.polrelid), '') || '.' || coalesce(pg_get_expr(o.polwithcheck, o.polrelid), ''), '|' ORDER BY c.relname, o.polname))
     FROM pg_policy o JOIN pg_class c ON c.oid = o.polrelid WHERE c.relnamespace = 'public'::regnamespace),
  'não-regressão: has_role/has_any_role/mt_ctx_org/org_isolation inalterados');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
