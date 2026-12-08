-- Suíte da 20270329120000_entrar_como_politica (cartão t_0d1e3876, F1 da SPEC t_00bd5f3c §9).
-- Rodar SEMPRE pelo runner do kit (transação desfeita, só homologação):
--   bash supabase/tests/run-entrar-como-politica.sh
-- TOTAL = 52 = 31 pode_entrar (22 + 7 + 2) + 4 gatilho do ator + 2 validade + 3 expirar + 1 sem cadeia
--            + 1 uma sessão por alvo + 8 RPC de auditoria + 2 grants.
-- Fixtures fictícias (ecp-*@example.test) nas agências de homologação A e B. Saída: só nome, ok/FALHA.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('mt.ctx', '', true),
         set_config('role', 'authenticated', true) $$;
-- Como o servidor do ADM grava/consulta: service_role, sem JWT de usuário.
CREATE FUNCTION pg_temp.as_servidor() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true),
         set_config('mt.ctx', '', true), set_config('role', 'service_role', true) $$;
CREATE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ecp-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.t(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ecp-team-' || _k)::uuid $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text), pg_temp.u(text)
  TO authenticated, anon, service_role;

-- ===================== MONTAGEM (fictícia) =====================
DO $$
DECLARE
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '2a000000-0000-4000-8000-0000000000b0';
  k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['ges','tl','tl2','cor_g','in_g','tl_g','adm_g','sa_g','plat_g','mix_g','sub_g',
    'cor_t','in_t','ges_t','adm_t','sa_t','plat_t','mix_t','aux_t','cor_o','adm_a','sa_a','fin_a','jur_a',
    'plat_p','ges_b','cor_b','adm_b'] LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                            email_confirmed_at, created_at, updated_at)
    VALUES (pg_temp.u(k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'ecp-' || k || '@example.test',
            jsonb_build_object('organization_id', CASE WHEN k IN ('ges_b','cor_b','adm_b') THEN b ELSE a END),
            jsonb_build_object('nome', 'Teste ' || k), now(), now(), now());
  END LOOP;
  -- handle_new_user já deu 'corretor' a todos; troca os papéis de quem não é só corretor.
  DELETE FROM public.user_roles WHERE user_id IN (SELECT pg_temp.u(x) FROM unnest(ARRAY['ges','tl','tl2',
    'tl_g','adm_g','sa_g','ges_t','adm_t','sa_t','adm_a','sa_a','fin_a','jur_a','ges_b','adm_b']) x);
  INSERT INTO public.user_roles (organization_id, user_id, role) VALUES
    (a, pg_temp.u('ges'), 'gestor'), (a, pg_temp.u('tl'), 'team_leader'), (a, pg_temp.u('tl2'), 'team_leader'),
    (a, pg_temp.u('tl_g'), 'team_leader'), (a, pg_temp.u('adm_g'), 'admin'), (a, pg_temp.u('sa_g'), 'super_admin'),
    (a, pg_temp.u('mix_g'), 'financeiro'),
    (a, pg_temp.u('ges_t'), 'gestor'), (a, pg_temp.u('adm_t'), 'admin'), (a, pg_temp.u('sa_t'), 'super_admin'),
    (a, pg_temp.u('mix_t'), 'juridico'),
    (a, pg_temp.u('adm_a'), 'admin'), (a, pg_temp.u('adm_a'), 'gestor'),          -- Q2: admin + gestor
    (a, pg_temp.u('sa_a'), 'super_admin'), (a, pg_temp.u('sa_a'), 'team_leader'),  -- Q2: super_admin + TL
    (a, pg_temp.u('fin_a'), 'financeiro'), (a, pg_temp.u('jur_a'), 'juridico'),
    (b, pg_temp.u('ges_b'), 'gestor'), (b, pg_temp.u('adm_b'), 'admin');
  INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.u('plat_g')), (pg_temp.u('plat_t')), (pg_temp.u('plat_p'));

  INSERT INTO public.teams (id, organization_id, lider_id, nome) VALUES
    (pg_temp.t('g'), a, pg_temp.u('ges'), 'ECP gestor'),
    (pg_temp.t('t'), a, pg_temp.u('tl'), 'ECP tl'),
    (pg_temp.t('aux'), a, pg_temp.u('tl2'), 'ECP auxiliar'),
    (pg_temp.t('o'), a, pg_temp.u('tl2'), 'ECP outra'),
    (pg_temp.t('b'), b, pg_temp.u('ges_b'), 'ECP B');
  INSERT INTO public.teams (id, organization_id, lider_id, nome, parent_team_id) VALUES
    (pg_temp.t('gsub'), a, pg_temp.u('tl2'), 'ECP filha', pg_temp.t('g'));
  INSERT INTO public.team_co_leaders (organization_id, team_id, user_id) VALUES
    (a, pg_temp.t('aux'), pg_temp.u('tl')),     -- TL é líder auxiliar da equipe 'aux'
    (a, pg_temp.t('g'), pg_temp.u('adm_a')),    -- admin+gestor é auxiliar da equipe do gestor (Q2)
    (a, pg_temp.t('g'), pg_temp.u('sa_a'));     -- super_admin+TL idem
  INSERT INTO public.team_members (organization_id, team_id, membro_id)
  SELECT a, pg_temp.t('g'), pg_temp.u(x) FROM unnest(ARRAY['cor_g','in_g','tl_g','adm_g','sa_g','plat_g','mix_g']) x;
  INSERT INTO public.team_members (organization_id, team_id, membro_id)
  SELECT a, pg_temp.t('t'), pg_temp.u(x) FROM unnest(ARRAY['cor_t','in_t','ges_t','adm_t','sa_t','plat_t','mix_t']) x;
  INSERT INTO public.team_members (organization_id, team_id, membro_id) VALUES
    (a, pg_temp.t('gsub'), pg_temp.u('sub_g')), (a, pg_temp.t('aux'), pg_temp.u('aux_t')),
    (a, pg_temp.t('o'), pg_temp.u('cor_o')), (b, pg_temp.t('b'), pg_temp.u('cor_b'));

  -- Inativos (o gatilho de profiles exige um admin: usa o admin da agência, só nesta transação).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('adm_g'), 'role', 'authenticated')::text, true);
  PERFORM set_config('mt.ctx', '', true);
  UPDATE public.profiles SET ativo = false WHERE id IN (pg_temp.u('in_g'), pg_temp.u('in_t'));
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
END $$;

-- ===================== 31 pode_entrar =====================
CREATE TEMP TABLE m_pode(caso text, ator text, alvo text, espera bool);
INSERT INTO m_pode VALUES
  -- 22 = {gestor, TL} × 11 alvos
  ('gestor -> corretor da propria equipe',          'ges', 'cor_g',  true),
  ('gestor -> corretor da equipe-filha (lider mae)', 'ges', 'sub_g',  true),
  ('gestor -> corretor de outra equipe',            'ges', 'cor_o',  false),
  ('gestor -> corretor de outra org',               'ges', 'cor_b',  false),
  ('gestor -> corretor inativo da equipe',          'ges', 'in_g',   false),
  ('gestor -> TL da equipe (igual, Q1)',            'ges', 'tl_g',   false),
  ('gestor -> admin da equipe',                     'ges', 'adm_g',  false),
  ('gestor -> super_admin da equipe',               'ges', 'sa_g',   false),
  ('gestor -> plataforma da equipe',                'ges', 'plat_g', false),
  ('gestor -> corretor+financeiro (Q6)',            'ges', 'mix_g',  false),
  ('gestor -> a si mesmo',                          'ges', 'ges',    false),
  ('TL -> corretor da propria equipe',              'tl',  'cor_t',  true),
  ('TL -> corretor da equipe em que e auxiliar',    'tl',  'aux_t',  true),
  ('TL -> corretor de outra equipe',                'tl',  'cor_o',  false),
  ('TL -> corretor de outra org',                   'tl',  'cor_b',  false),
  ('TL -> corretor inativo da equipe',              'tl',  'in_t',   false),
  ('TL -> gestor da equipe (igual)',                'tl',  'ges_t',  false),
  ('TL -> admin da equipe',                         'tl',  'adm_t',  false),
  ('TL -> super_admin da equipe',                   'tl',  'sa_t',   false),
  ('TL -> plataforma da equipe',                    'tl',  'plat_t', false),
  ('TL -> corretor+juridico (Q6)',                  'tl',  'mix_t',  false),
  ('TL -> a si mesmo',                              'tl',  'tl',     false),
  -- 7 atores sem direito × corretor da equipe do gestor
  ('ator corretor -> corretor',                     'cor_o', 'cor_g', false),
  ('ator admin (+gestor auxiliar, Q2) -> corretor', 'adm_a', 'cor_g', false),
  ('ator super_admin (+TL auxiliar, Q2) -> corretor','sa_a', 'cor_g', false),
  ('ator financeiro -> corretor',                   'fin_a', 'cor_g', false),
  ('ator juridico -> corretor',                     'jur_a', 'cor_g', false),
  ('ator sem login (nulo) -> corretor',             NULL,    'cor_g', false),
  ('ator gestor de outra org -> corretor',          'ges_b', 'cor_g', false),
  -- 2 plataforma
  ('plataforma -> corretor da org',                 'plat_p', 'cor_g', true),
  ('plataforma -> super_admin',                     'plat_p', 'sa_g',  false);

DO $$ DECLARE l record; v bool; BEGIN
  FOR l IN SELECT * FROM m_pode LOOP
    PERFORM pg_temp.as_servidor();
    v := public.impersonation_pode_entrar(CASE WHEN l.ator IS NULL THEN NULL ELSE pg_temp.u(l.ator) END, pg_temp.u(l.alvo));
    RESET ROLE;
    PERFORM pg_temp.ok(v IS NOT DISTINCT FROM l.espera, 'pode_entrar: ' || l.caso);
  END LOOP;
END $$;

-- ===================== 4 gatilho do ator (servidor grava a sessão) =====================
CREATE FUNCTION pg_temp.sessao(_ator text, _alvo text, _extra text DEFAULT '') RETURNS text LANGUAGE plpgsql AS $$
DECLARE e text;
BEGIN
  PERFORM pg_temp.as_servidor();
  e := pg_temp.err(format(
    'INSERT INTO public.operational_impersonation_sessions (organization_id, actor_user_id, target_user_id, status%s) '
    'SELECT p.organization_id, %L, %L, %L%s FROM public.profiles p WHERE p.id = %L',
    CASE WHEN _extra = '' THEN '' ELSE ', ' || split_part(_extra, '=', 1) END,
    pg_temp.u(_ator), pg_temp.u(_alvo), 'pending',
    CASE WHEN _extra = '' THEN '' ELSE ', ' || split_part(_extra, '=', 2) END, pg_temp.u(_alvo)));
  RESET ROLE;
  RETURN e;
END $$;
CREATE FUNCTION pg_temp.qtd(_alvo text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u(_alvo) $$;

SELECT pg_temp.ok(pg_temp.sessao('ges', 'cor_g') IS NULL AND pg_temp.qtd('cor_g') = 1, 'gatilho: gestor grava sessao no corretor da equipe');
SELECT pg_temp.ok(pg_temp.sessao('tl', 'cor_t') IS NULL AND pg_temp.qtd('cor_t') = 1, 'gatilho: TL grava sessao no corretor da equipe');
SELECT pg_temp.ok(pg_temp.sessao('ges', 'cor_o') = '42501' AND pg_temp.qtd('cor_o') = 0, 'gatilho: gestor fora da equipe 42501 e nada gravado');
SELECT pg_temp.ok(pg_temp.sessao('cor_o', 'cor_g') = '42501'
  AND (SELECT count(*) FROM public.operational_impersonation_sessions WHERE actor_user_id = pg_temp.u('cor_o')) = 0,
  'gatilho: corretor 42501 e nada gravado');

-- ===================== 2 validade =====================
SELECT pg_temp.ok((SELECT expires_at = requested_at + interval '30 minutes' FROM public.operational_impersonation_sessions
  WHERE target_user_id = pg_temp.u('cor_g')), 'validade: expires_at padrao = pedido + 30 min');
SELECT pg_temp.ok(pg_temp.sessao('plat_p', 'mix_g', 'expires_at=now() + interval ''31 minutes''') = '23514'
  AND pg_temp.qtd('mix_g') = 0, 'validade: mais de 30 min 23514 e nada gravado');

-- ===================== 3 expirar =====================
-- Sessão vencida (pedida há 40 min) do gestor no corretor da equipe-filha, ativa e com sessão do Auth.
-- Sessão no prazo do TL (cor_t) ativa e com sessão do Auth.
DO $$ BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
    (md5('ecp-auth-venc')::uuid, pg_temp.u('sub_g'), now(), now()),
    (md5('ecp-auth-prazo')::uuid, pg_temp.u('cor_t'), now(), now());
END $$;
DO $$ BEGIN
  IF pg_temp.sessao('ges', 'sub_g', 'requested_at=now() - interval ''40 minutes''') IS NOT NULL THEN
    RAISE EXCEPTION 'montagem: sessao vencida nao gravada';   -- erro de montagem derruba a suíte
  END IF;
  UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now(), auth_session_id = md5('ecp-auth-venc')::uuid
   WHERE target_user_id = pg_temp.u('sub_g');
  UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now(), auth_session_id = md5('ecp-auth-prazo')::uuid
   WHERE target_user_id = pg_temp.u('cor_t');
END $$;

CREATE TEMP TABLE exp1 AS SELECT public.impersonation_expirar() AS n;
SELECT pg_temp.ok((SELECT n FROM exp1) = 1
  AND (SELECT status FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u('sub_g')) = 'expired'
  AND NOT EXISTS (SELECT 1 FROM auth.sessions WHERE id = md5('ecp-auth-venc')::uuid),
  'expirar: vencida vira expired e a sessao do Auth do alvo some');
SELECT pg_temp.ok((SELECT status FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u('cor_t')) = 'active'
  AND (SELECT status FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u('cor_g')) = 'pending'
  AND EXISTS (SELECT 1 FROM auth.sessions WHERE id = md5('ecp-auth-prazo')::uuid),
  'expirar: dentro do prazo nao toca');
SELECT pg_temp.ok(public.impersonation_expirar() = 0
  AND (SELECT count(*) FROM public.operational_impersonation_sessions WHERE status = 'expired' AND target_user_id IN (SELECT pg_temp.u(x) FROM unnest(ARRAY['sub_g','cor_t','cor_g']) x)) = 1
  AND EXISTS (SELECT 1 FROM auth.sessions WHERE id = md5('ecp-auth-prazo')::uuid),
  'expirar: repetir e inofensivo');

-- ===================== 1 sem cadeia + 1 uma sessão por alvo =====================
SELECT pg_temp.ok((SELECT public.impersonation_pode_entrar(pg_temp.u('tl'), pg_temp.u('aux_t')))
  AND pg_temp.sessao('tl', 'aux_t') = '42501' AND pg_temp.qtd('aux_t') = 0,
  'sem cadeia: TL ja como outro nao inicia outra (42501, nada gravado)');
SELECT pg_temp.ok(pg_temp.sessao('ges', 'cor_g') = '23505' AND pg_temp.qtd('cor_g') = 1,
  'uma sessao por alvo: segunda no mesmo alvo 23505');

-- ===================== 8 RPC de auditoria =====================
DO $$ BEGIN
  IF pg_temp.sessao('ges_b', 'cor_b') IS NOT NULL THEN
    RAISE EXCEPTION 'montagem: sessao da org B nao gravada';
  END IF;
END $$;
CREATE TEMP TABLE aud(org text, n bigint);
INSERT INTO aud SELECT 'A', count(*) FROM public.operational_impersonation_sessions WHERE organization_id = '00000000-0000-4000-8000-000000000001';
INSERT INTO aud SELECT 'B', count(*) FROM public.operational_impersonation_sessions WHERE organization_id = '2a000000-0000-4000-8000-0000000000b0';
INSERT INTO aud SELECT 'todas', count(*) FROM public.operational_impersonation_sessions;
GRANT SELECT ON aud TO authenticated, anon;

CREATE FUNCTION pg_temp.aud_le(_who text, _filtro text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint;
BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_who));
  c := pg_temp.n('SELECT 1 FROM public.impersonation_auditoria_ler() x WHERE ' || _filtro);
  RESET ROLE;
  RETURN c;
END $$;
CREATE FUNCTION pg_temp.aud_err(_who text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE e text;
BEGIN
  IF _who IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true),
            set_config('mt.ctx', '', true), set_config('role', 'anon', true);
  ELSE
    PERFORM pg_temp.as_user(pg_temp.u(_who));
  END IF;
  e := pg_temp.err('SELECT * FROM public.impersonation_auditoria_ler()');
  RESET ROLE;
  RETURN e;
END $$;
-- org A em texto para o filtro
\set fa '''00000000-0000-4000-8000-000000000001'''
\set fb '''2a000000-0000-4000-8000-0000000000b0'''

SELECT pg_temp.ok((SELECT n FROM aud WHERE org = 'A') > 0
  AND pg_temp.aud_le('adm_a', 'x.organization_id = ' || :'fa') = (SELECT n FROM aud WHERE org = 'A')
  AND pg_temp.aud_le('adm_a', 'x.organization_id <> ' || :'fa') = 0, 'auditoria: admin le so a propria org');
SELECT pg_temp.ok(pg_temp.aud_le('sa_a', 'x.organization_id = ' || :'fa') = (SELECT n FROM aud WHERE org = 'A')
  AND pg_temp.aud_le('sa_a', 'x.organization_id <> ' || :'fa') = 0, 'auditoria: super_admin le so a propria org');
SELECT pg_temp.ok((SELECT n FROM aud WHERE org = 'B') > 0
  AND pg_temp.aud_le('plat_p', 'true') = (SELECT n FROM aud WHERE org = 'todas'), 'auditoria: plataforma le todas');
SELECT pg_temp.ok(pg_temp.aud_err('ges') = '42501', 'auditoria: gestor 42501');
SELECT pg_temp.ok(pg_temp.aud_err('tl') = '42501', 'auditoria: TL 42501');
SELECT pg_temp.ok(pg_temp.aud_err('cor_g') = '42501', 'auditoria: corretor (alvo) 42501');
SELECT pg_temp.ok(pg_temp.aud_err(NULL) = '42501', 'auditoria: sem login 42501');
SELECT pg_temp.ok(pg_temp.aud_le('adm_b', 'x.organization_id = ' || :'fa') = 0
  AND pg_temp.aud_le('adm_b', 'x.organization_id = ' || :'fb') = (SELECT n FROM aud WHERE org = 'B'),
  'auditoria: admin de outra org nao ve a org A');

-- ===================== 2 grants =====================
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.operational_impersonation_sessions', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.operational_impersonation_actions', 'SELECT'),
  'grants: authenticated sem SELECT nas duas tabelas');
SELECT pg_temp.ok(NOT has_table_privilege('anon', 'public.operational_impersonation_sessions', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.operational_impersonation_actions', 'SELECT'),
  'grants: anon sem SELECT nas duas tabelas');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
