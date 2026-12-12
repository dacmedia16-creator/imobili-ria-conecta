-- Guarda da suíte portal_imovelweb_180d (cartão t_dc641893, spec t_0bc8ce51 §7 e §12 F1). Roda ANTES da migration,
-- pelo runner do kit, dentro da transação DESFEITA. Monta dados 100% fictícios (2 imobiliárias, ids fixos) e grava o
-- BASELINE da definição vigente (portal_ingest, portal_mark_failed, colunas, CHECKs e políticas da tabela).
-- Não imprime nada (o runner só aceita linhas do protocolo).
--
-- Pessoas (org A): admin, gestor (lidera o dono), gestor_sv (gestor sem vínculo com o dono: lidera "outro"),
--   dono (corretor dono do anúncio, ID RE/MAX 639990001), outro (corretor), contratos (locação + setor de contratos),
--   corretor_loc (corretor da locação: corretor + locação), vistoria (locação + vistoria/seguro).
-- Org B: admin_b (admin de OUTRA imobiliária) e dono_b (corretor de B, ID 639990002). Sem login = papel anon.
-- Linha ANTIGA: semana 2026-01-05 do Imovelweb gravada pelo portal_ingest VIGENTE (antes da migration).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
-- Executa e devolve só o SQLSTATE (NULL = passou). Nunca a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Executa e devolve o SQLSTATE e o nome da constraint violada ('23514:<nome>'), ou NULL se passou.
CREATE FUNCTION pg_temp.errc(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c text;
BEGIN EXECUTE _sql; RETURN NULL;
EXCEPTION WHEN others THEN GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME; RETURN SQLSTATE || ':' || coalesce(c, ''); END $$;
-- Valor escalar de uma consulta (ou 'e=<SQLSTATE>'). Consultas a colunas novas passam por aqui (sem abortar a suíte
-- quando a migration falta: o controle negativo precisa terminar com relatório).
CREATE FUNCTION pg_temp.v(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN EXECUTE _sql INTO s; RETURN s; EXCEPTION WHEN others THEN RETURN 'e=' || SQLSTATE; END $$;
-- Age como usuário logado (uid) ou sem login (uid NULL => papel anon, sem sub). Limpa o cache de contexto da org.
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  IF _uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'anon', true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.errc(text), pg_temp.v(text)
  TO authenticated, anon;

-- ---------- Pessoas e imobiliárias fictícias ----------
CREATE TEMP TABLE u(k text PRIMARY KEY, uid uuid, org text, papeis text[], loc text, remax text);
INSERT INTO u VALUES
  ('admin',        'adc64100-0000-4000-8000-000000000001', 'A', '{admin}',           NULL,        NULL),
  ('gestor',       'adc64100-0000-4000-8000-000000000002', 'A', '{gestor}',          NULL,        NULL),
  ('gestor_sv',    'adc64100-0000-4000-8000-000000000003', 'A', '{gestor}',          NULL,        NULL),
  ('dono',         'adc64100-0000-4000-8000-000000000004', 'A', '{corretor}',        NULL,        '639990001'),
  ('outro',        'adc64100-0000-4000-8000-000000000005', 'A', '{corretor}',        NULL,        '639990003'),
  ('contratos',    'adc64100-0000-4000-8000-000000000006', 'A', '{locacao}',         'contratos', NULL),
  ('corretor_loc', 'adc64100-0000-4000-8000-000000000007', 'A', '{corretor,locacao}', NULL,       NULL),
  ('vistoria',     'adc64100-0000-4000-8000-000000000008', 'A', '{locacao}',         'vistoria',  NULL),
  ('admin_b',      'bdc64100-0000-4000-8000-000000000001', 'B', '{admin}',           NULL,        NULL),
  ('dono_b',       'bdc64100-0000-4000-8000-000000000002', 'B', '{corretor}',        NULL,        '639990002');
CREATE TEMP TABLE ids(k text PRIMARY KEY, id uuid);
INSERT INTO ids VALUES ('A', 'adc64100-0000-4000-8000-0000000000a0'), ('B', 'bdc64100-0000-4000-8000-0000000000b0'),
  ('time_dono', 'adc64100-0000-4000-8000-0000000000e1'), ('time_outro', 'adc64100-0000-4000-8000-0000000000e2');
GRANT SELECT ON u, ids TO authenticated, anon;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT coalesce((SELECT uid FROM u WHERE k = _k), (SELECT id FROM ids WHERE k = _k)) $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(text), pg_temp.as_user(uuid) TO authenticated, anon;

SET LOCAL session_replication_role = replica;   -- sem gatilhos de aviso/sincronização nas inserções de montagem
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.id('A'), 'teste-tdc64-a', 'Imobiliaria Ficticia TDC64 A', 'ativa'),
  (pg_temp.id('B'), 'teste-tdc64-b', 'Imobiliaria Ficticia TDC64 B', 'ativa');
INSERT INTO public.organization_modules (organization_id, module, enabled)
  VALUES (pg_temp.id('A'), 'feedback_proprietario', true), (pg_temp.id('B'), 'feedback_proprietario', true);
INSERT INTO auth.users (id) SELECT uid FROM u;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id, remax_id)
  SELECT uid, 'Pessoa Ficticia TDC64 ' || k, 'tdc64-' || replace(k, '_', '-') || '@exemplo.test', true,
         pg_temp.id(org), remax FROM u;
INSERT INTO public.organization_members (organization_id, user_id, ativo) SELECT pg_temp.id(org), uid, true FROM u;
INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT uid, p::public.app_role, pg_temp.id(org) FROM u, unnest(papeis) p;
INSERT INTO public.locacao_papeis (organization_id, user_id, papel)
  SELECT pg_temp.id(org), uid, loc FROM u WHERE loc IS NOT NULL;
-- Times: gestor lidera o dono; gestor_sv lidera só o "outro" (gestor SEM vínculo com o dono).
INSERT INTO public.teams (id, nome, lider_id, organization_id) VALUES
  (pg_temp.id('time_dono'), 'Time Ficticio TDC64 1', pg_temp.id('gestor'), pg_temp.id('A')),
  (pg_temp.id('time_outro'), 'Time Ficticio TDC64 2', pg_temp.id('gestor_sv'), pg_temp.id('A'));
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
  (pg_temp.id('time_dono'), pg_temp.id('dono'), pg_temp.id('A')),
  (pg_temp.id('time_outro'), pg_temp.id('outro'), pg_temp.id('A'));
SET LOCAL session_replication_role = origin;

-- ---------- Linha ANTIGA (portal_ingest vigente, antes da migration) ----------
DO $do$ BEGIN PERFORM public.portal_ingest(pg_temp.id('A'), 'imovelweb', '2026-01-05', 'last30',
  '[{"code":"639990001-1","external_id":"3009266501","views":50,"contacts":2,"impressions":900,"from":"2025-12-06","to":"2026-01-05"},
    {"code":"639990001-2","error":"HTTP 500"}]'::jsonb, 2, now()); END $do$;

-- ---------- Baseline da definição vigente ----------
CREATE TEMP TABLE base AS SELECT
  'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid AS ingest_oid,
  (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p
    WHERE p.oid = 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure) AS ingest_md5,
  (SELECT concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), p.prosecdef,
            p.provolatile, coalesce(p.proconfig::text, ''), coalesce(p.proacl::text, ''), p.proowner::regrole::text,
            p.prolang, p.proisstrict, p.proparallel)
     FROM pg_proc p WHERE p.oid = 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure)
    AS ingest_attrs,
  (SELECT md5(pg_get_functiondef(p.oid)) || '|' || coalesce(p.proacl::text, '') || '|' || coalesce(p.proconfig::text, '')
     FROM pg_proc p WHERE p.oid = 'public.portal_mark_failed(uuid,text,date,text)'::regprocedure) AS mark_failed,
  (SELECT md5(string_agg(c.relname || '.' || p.polname || '|' || p.polcmd::text || '|' || p.polpermissive || '|' ||
            p.polroles::text || '|' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' ||
            coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), E'\n' ORDER BY c.relname, p.polname))
     FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
    WHERE p.polrelid IN ('public.portal_listing_snapshots'::regclass, 'public.portal_collection_runs'::regclass)) AS politicas,
  (SELECT md5(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' ||
            coalesce(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum))
     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = 'public.portal_listing_snapshots'::regclass AND a.attnum > 0 AND NOT a.attisdropped) AS colunas,
  (SELECT md5(string_agg(conname || ':' || pg_get_constraintdef(oid), ',' ORDER BY conname))
     FROM pg_constraint WHERE conrelid = 'public.portal_listing_snapshots'::regclass) AS constraints,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint
    WHERE conrelid = 'public.portal_listing_snapshots'::regclass AND conname = 'portal_listing_snapshots_window_kind_check')
    AS window_kind,
  (SELECT coalesce(relacl::text, '') FROM pg_class WHERE oid = 'public.portal_listing_snapshots'::regclass) AS tab_acl,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'portal_ingest') AS ingest_sobrecargas,
  -- Linha antiga (30 dias): md5 de todos os campos de antes da migration.
  (SELECT md5(string_agg(concat_ws('|', listing_code, external_id, broker_id, window_kind, window_from, window_to,
            impressions, views, contacts, contacts_detail, error), ';' ORDER BY listing_code))
     FROM public.portal_listing_snapshots WHERE organization_id = pg_temp.id('A') AND collected_on = '2026-01-05')
    AS linha_antiga,
  (SELECT count(*) FROM public.portal_listing_snapshots WHERE organization_id = pg_temp.id('A')
      AND collected_on = '2026-01-05') AS linha_antiga_n;
GRANT SELECT ON base TO authenticated, anon;
