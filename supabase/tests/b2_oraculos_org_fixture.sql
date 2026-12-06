-- Lote B2 (t_2566b491): fixture sintética org A × org B + 1 super admin da plataforma. Dados fictícios.
-- Usada por supabase/tests/run-b2-oraculos-org.sh dentro de BEGIN … ROLLBACK. Nunca produção.
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _fx (k text PRIMARY KEY, v uuid);
INSERT INTO _fx (k, v) VALUES
  ('org_a', 'b2000000-0000-4000-8000-0000000000a0'), ('org_b', 'b2000000-0000-4000-8000-0000000000b0'),
  ('corretor_a', 'b2000000-0000-4000-8000-00000000a001'), ('admin_a', 'b2000000-0000-4000-8000-00000000a002'),
  ('gestor_a', 'b2000000-0000-4000-8000-00000000a003'),
  -- admin da org A que TAMBÉM é admin da plataforma (platform_admins): alvo do "quem é admin?"
  ('plat_a', 'b2000000-0000-4000-8000-00000000a004'),
  ('corretor_b', 'b2000000-0000-4000-8000-00000000b001'), ('admin_b', 'b2000000-0000-4000-8000-00000000b002'),
  -- super admin da plataforma sem vínculo de imobiliária (como em produção)
  ('plat', 'b2000000-0000-4000-8000-0000000000ff'),
  ('sale_a', 'b2000000-0000-4000-8000-00000000a101'), ('sale_b', 'b2000000-0000-4000-8000-00000000b101');
CREATE FUNCTION pg_temp.fx(_k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM _fx WHERE k = _k $$;

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.fx('org_a'), 'teste-b2-a', 'Imobiliaria B2 A', 'ativa'),
  (pg_temp.fx('org_b'), 'teste-b2-b', 'Imobiliaria B2 B', 'ativa');
INSERT INTO auth.users (id) SELECT v FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT LIKE 'sale_%';
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT v, 'Pessoa ' || k, k || '@b2.test', true,
         -- plat: perfil de origem em B (coluna NOT NULL), sem vínculo ativo em nenhuma imobiliária.
         CASE WHEN k LIKE '%_b' OR k = 'plat' THEN pg_temp.fx('org_b') ELSE pg_temp.fx('org_a') END
    FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT LIKE 'sale_%';
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (pg_temp.fx('org_a'), pg_temp.fx('corretor_a'), true), (pg_temp.fx('org_a'), pg_temp.fx('admin_a'), true),
  (pg_temp.fx('org_a'), pg_temp.fx('gestor_a'), true), (pg_temp.fx('org_a'), pg_temp.fx('plat_a'), true),
  (pg_temp.fx('org_b'), pg_temp.fx('corretor_b'), true), (pg_temp.fx('org_b'), pg_temp.fx('admin_b'), true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.fx('corretor_a'), 'corretor', pg_temp.fx('org_a')), (pg_temp.fx('admin_a'), 'admin', pg_temp.fx('org_a')),
  (pg_temp.fx('gestor_a'), 'gestor', pg_temp.fx('org_a')), (pg_temp.fx('plat_a'), 'admin', pg_temp.fx('org_a')),
  (pg_temp.fx('corretor_b'), 'corretor', pg_temp.fx('org_b')), (pg_temp.fx('admin_b'), 'admin', pg_temp.fx('org_b'));
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (pg_temp.fx('org_a'), 'academia', true), (pg_temp.fx('org_b'), 'academia', true),
  (pg_temp.fx('org_a'), 'vouchers_fotos', true), (pg_temp.fx('org_b'), 'vouchers_fotos', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = EXCLUDED.enabled;
INSERT INTO public.sales (id, organization_id, corretor_id, codigo_interno, status) VALUES
  (pg_temp.fx('sale_a'), pg_temp.fx('org_a'), pg_temp.fx('corretor_a'), '102000001-1', 'rascunho'),
  (pg_temp.fx('sale_b'), pg_temp.fx('org_b'), pg_temp.fx('corretor_b'), '102000002-1', 'rascunho');
INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.fx('plat')), (pg_temp.fx('plat_a'));
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.ok(_nome text, _c boolean, _info text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO _t (nome, ok, info) VALUES (_nome, coalesce(_c, false), _info) $$;

-- Avalia _expr como _quem: chave da fixture (usuário logado, papel authenticated), 'srv' (postgres sem usuário,
-- ex.: gatilho/cron), 'svc' (service_role sem usuário) ou 'anon'. {chave} vira o uuid da fixture.
-- Erro vira 'erro:<SQLSTATE>'; NULL vira '∅'.
CREATE FUNCTION pg_temp.v(_quem text, _expr text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text; _sql text := _expr; _f record;
BEGIN
  FOR _f IN SELECT k, v FROM _fx LOOP _sql := replace(_sql, '{' || _f.k || '}', '''' || _f.v || '''::uuid'); END LOOP;
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  IF _quem = 'srv' THEN
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  ELSIF _quem = 'svc' THEN
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true); PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE service_role;
  ELSIF _quem = 'anon' THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE anon;
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.fx(_quem), 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', pg_temp.fx(_quem)::text, true);
    SET LOCAL ROLE authenticated;
  END IF;
  BEGIN EXECUTE 'SELECT (' || _sql || ')::text' INTO _r;
  EXCEPTION WHEN OTHERS THEN _r := 'erro:' || SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  RETURN coalesce(_r, '∅');
END $c$;

-- Observações (quem, expressão, valor esperado DEPOIS quando há asserção explícita; muda = negativo novo).
CREATE TEMP TABLE _obs_def (k serial PRIMARY KEY, grupo text, quem text, expr text, depois text, muda boolean DEFAULT false);
INSERT INTO _obs_def (grupo, quem, expr, depois, muda) VALUES
  -- Negativos novos (outra imobiliária). Os 4 primeiros são a reprodução do diagnóstico.
  ('outra_org', 'corretor_b', 'academia.user_role({corretor_a})', '∅', true),
  ('outra_org', 'corretor_b', 'academia.is_platform_admin({plat_a})', 'false', true),
  ('outra_org', 'corretor_b', 'public.is_platform_super_admin({plat_a})', 'false', true),
  ('outra_org', 'corretor_b', 'public.photo_modulo_ligado({org_a})', 'false', true),
  ('outra_org', 'corretor_b', 'academia.user_role({admin_a})', '∅', true),
  ('outra_org', 'corretor_b', 'public.is_platform_super_admin({plat})', 'false', true),
  ('outra_org', 'corretor_b', 'academia.is_platform_admin({plat})', 'false', true),
  ('outra_org', 'corretor_a', 'academia.user_role({corretor_b})', '∅', true),
  ('outra_org', 'admin_a', 'academia.user_role({corretor_b})', '∅', true),
  ('outra_org', 'admin_a', 'academia.user_role({admin_b})', '∅', true),
  ('outra_org', 'corretor_a', 'public.photo_modulo_ligado({org_b})', 'false', true),
  ('outra_org', 'admin_b', 'academia.is_platform_admin({plat_a})', 'false', true),
  -- t_871047b3: admin da plataforma com vínculo na A, consultado da B -> NULL/false.
  ('outra_org', 'corretor_b', 'academia.user_role({plat_a})', '∅', true),
  ('outra_org', 'admin_b', 'public.is_platform_super_admin({plat_a})', 'false', true),
  -- Vendas de outra imobiliária: já false hoje pela herança (org_isolation); continua false.
  ('outra_org', 'corretor_b', 'public.is_sale_corretor({corretor_a}, {sale_a})', 'false', false),
  ('outra_org', 'corretor_b', 'public.is_sale_responsavel({corretor_a}, {sale_a})', 'false', false),
  ('outra_org', 'corretor_a', 'public.is_sale_corretor({corretor_b}, {sale_b})', 'false', false),
  -- Mesma imobiliária, outra pessoa: papel correto.
  ('mesma_org', 'corretor_a', 'academia.user_role({admin_a})', 'admin', false),
  ('mesma_org', 'corretor_a', 'academia.user_role({gestor_a})', 'manager', false),
  ('mesma_org', 'admin_a', 'academia.user_role({corretor_a})', 'student', false),
  ('mesma_org', 'corretor_b', 'academia.user_role({admin_b})', 'admin', false),
  -- t_871047b3: plat_a é admin da A e também da plataforma. Na MESMA imobiliária nada muda: continua 'platform'
  -- (e true nos oráculos de admin da plataforma), exatamente como em produção.
  ('mesma_org', 'corretor_a', 'academia.user_role({plat_a})', 'platform', false),
  ('mesma_org', 'admin_a', 'academia.user_role({plat_a})', 'platform', false),
  ('mesma_org', 'corretor_a', 'academia.is_platform_admin({plat_a})', 'true', false),
  ('mesma_org', 'admin_a', 'public.is_platform_super_admin({plat_a})', 'true', false),
  ('mesma_org', 'admin_a', '(SELECT string_agg(l.role, '','' ORDER BY l.user_id) FROM academia.list_org_people() l)', 'student,admin,manager,platform', false),
  -- _user = auth.uid(): inalterado.
  ('proprio', 'corretor_a', 'academia.user_role({corretor_a})', 'student', false),
  ('proprio', 'admin_a', 'academia.user_role({admin_a})', 'admin', false),
  ('proprio', 'gestor_a', 'academia.user_role({gestor_a})', 'manager', false),
  ('proprio', 'corretor_b', 'academia.user_role({corretor_b})', 'student', false),
  ('proprio', 'plat', 'academia.user_role({plat})', 'platform', false),
  ('proprio', 'plat_a', 'academia.user_role({plat_a})', 'platform', false),
  ('proprio', 'corretor_a', 'academia.is_platform_admin({corretor_a})', 'false', false),
  ('proprio', 'plat', 'academia.is_platform_admin({plat})', 'true', false),
  ('proprio', 'plat_a', 'academia.is_platform_admin({plat_a})', 'true', false),
  ('proprio', 'plat', 'public.is_platform_super_admin({plat})', 'true', false),
  ('proprio', 'plat', 'public.is_platform_super_admin()', 'true', false),
  ('proprio', 'corretor_a', 'public.is_platform_super_admin()', 'false', false),
  ('proprio', 'corretor_a', 'academia.my_context()', NULL, false),
  ('proprio', 'admin_a', 'academia.my_context()', NULL, false),
  ('proprio', 'gestor_a', 'academia.my_context()', NULL, false),
  ('proprio', 'plat', 'academia.my_context()', NULL, false),
  ('proprio', 'corretor_b', 'academia.my_context()', NULL, false),
  ('proprio', 'corretor_a', 'academia.current_role()', 'student', false),
  ('proprio', 'admin_a', 'academia.is_platform()', 'false', false),
  ('proprio', 'plat', 'academia.is_platform()', 'true', false),
  ('proprio', 'gestor_a', 'academia.managed_org()', NULL, false),
  ('proprio', 'corretor_a', 'public.academia_has_active_adm_access()', NULL, false),
  ('proprio', 'corretor_a', 'public.photo_modulo_ligado({org_a})', 'true', false),
  ('proprio', 'corretor_b', 'public.photo_modulo_ligado({org_b})', 'true', false),
  ('proprio', 'corretor_a', 'public.vouchers_fotos_enabled()', 'true', false),
  ('proprio', 'corretor_a', 'public.is_sale_corretor({corretor_a}, {sale_a})', 'true', false),
  ('proprio', 'corretor_a', 'public.is_sale_responsavel({corretor_a}, {sale_a})', 'true', false),
  ('proprio', 'corretor_b', 'public.is_sale_corretor({corretor_b}, {sale_b})', 'true', false),
  ('proprio', 'corretor_a', 'public.can_edit_sale_stage({corretor_a}, {sale_a})', NULL, false),
  -- Admin da plataforma continua vendo tudo.
  ('plataforma', 'plat', 'academia.user_role({corretor_a})', 'student', false),
  ('plataforma', 'plat', 'academia.user_role({corretor_b})', 'student', false),
  ('plataforma', 'plat', 'academia.user_role({admin_a})', 'admin', false),
  ('plataforma', 'plat', 'academia.is_platform_admin({plat_a})', 'true', false),
  ('plataforma', 'plat', 'public.is_platform_super_admin({plat_a})', 'true', false),
  ('plataforma', 'plat', 'public.photo_modulo_ligado({org_a})', 'true', false),
  ('plataforma', 'plat', 'public.photo_modulo_ligado({org_b})', 'true', false),
  ('plataforma', 'plat_a', 'academia.user_role({corretor_b})', 'student', false);
-- Sem usuário (postgres = gatilho/cron; service_role = servidor): inalterado.
-- is_sale_* sem usuário dá false HOJE em produção: sale_corretores/sale_responsaveis têm dono mt_1b_definer e herdam a
-- org_isolation com current_org_id() nulo (é o defeito do Lote A, PR #513). O B2 não muda isso (asserção INALTERADO).
INSERT INTO _obs_def (grupo, quem, expr, depois)
  SELECT 'sem_usuario', q, e, d FROM (VALUES ('srv'), ('svc')) a(q), (VALUES
    ('academia.user_role({corretor_a})', 'student'), ('academia.user_role({corretor_b})', 'student'),
    ('academia.user_role({plat_a})', 'platform'), ('academia.is_platform_admin({plat_a})', 'true'),
    ('public.is_platform_super_admin({plat_a})', 'true'), ('public.is_platform_super_admin({corretor_a})', 'false'),
    ('public.photo_modulo_ligado({org_a})', 'true'), ('public.photo_modulo_ligado({org_b})', 'true'),
    ('public.is_sale_corretor({corretor_a}, {sale_a})', 'false'), ('public.is_sale_responsavel({corretor_b}, {sale_b})', 'false'))
    b(e, d);

CREATE TEMP TABLE _obs (fase text, k int, valor text, PRIMARY KEY (fase, k));
CREATE FUNCTION pg_temp.foto(_fase text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _o record;
BEGIN
  FOR _o IN SELECT * FROM _obs_def ORDER BY k LOOP
    INSERT INTO _obs VALUES (_fase, _o.k, pg_temp.v(_o.quem, _o.expr));
  END LOOP;
END $$;

-- S1: sem a org_isolation herdada (simula a herança quebrada: dono trocado ou política afrouxada).
CREATE FUNCTION pg_temp.s1(_quem text, _expr text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _r text;
BEGIN
  DROP POLICY org_isolation ON public.sales;
  DROP POLICY org_isolation ON public.sale_commission_extras;
  _r := pg_temp.v(_quem, _expr);
  RAISE EXCEPTION 'S1#%#', _r;  -- desfaz o DROP POLICY (o valor sai pela mensagem)
EXCEPTION WHEN raise_exception THEN
  RETURN substring(SQLERRM FROM 'S1#(.*)#');
END $$;

-- Impressão digital do catálogo: corpo + dono + EXECUTE de public/academia e todas as políticas.
CREATE FUNCTION pg_temp.fp(_fora regprocedure[] DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
    SELECT 'fn:' || p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce(p.proacl::text, '')
           || ':' || md5(pg_get_functiondef(p.oid)) x
      FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'academia'::regnamespace) AND p.prokind = 'f'
       AND NOT (p.oid = ANY (_fora))
    UNION ALL SELECT 'pol:' || schemaname || '.' || tablename || '.' || policyname || ':' || coalesce(qual, '') || ':'
           || coalesce(with_check, '') FROM pg_policies) s), ''))
$$;
CREATE FUNCTION pg_temp.fp_pol() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT md5(string_agg(schemaname || '.' || tablename || '.' || policyname || ':' || coalesce(qual, '') || ':'
         || coalesce(with_check, '') || ':' || array_to_string(roles, ','), ',' ORDER BY schemaname, tablename, policyname))
    FROM pg_policies $$;
CREATE FUNCTION pg_temp.anon_exec() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT string_agg(p.oid::regprocedure::text, ';' ORDER BY p.oid::regprocedure::text) FROM pg_proc p
   WHERE p.pronamespace IN ('public'::regnamespace, 'academia'::regnamespace) AND has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') $$;
