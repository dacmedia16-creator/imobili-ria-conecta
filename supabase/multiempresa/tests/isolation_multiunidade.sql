-- Multiunidade (Fase 1, t_3279eaa2): pessoa com 2 unidades do mesmo grupo (Única + Única Escolha III).
-- Usa as unidades REAIS (com os dados reais da cópia) e pessoas SINTÉTICAS (a7xxxxxx, @example.test).
-- Tudo em transação + ROLLBACK. Saída sem PII: TOTAL=n OK=n FALHAS=n e contagens.
-- Controle negativo: ANTES das migrations M1–M8 esta suíte tem de ficar VERMELHA (sem quebrar no meio):
-- toda verificação roda por SQL dinâmico e erro conta como falha.
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
BEGIN;
SET LOCAL statement_timeout = '600s';
CREATE SCHEMA mu_t;
CREATE TABLE mu_t.r (n serial, label text, ok boolean, info text);
CREATE TABLE mu_t.ids (k text PRIMARY KEY, v uuid);
CREATE TABLE mu_t.v (ctx text, j jsonb);
GRANT USAGE ON SCHEMA mu_t TO authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA mu_t TO authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA mu_t TO authenticated, service_role;
INSERT INTO mu_t.ids VALUES
 ('UNICA', '00000000-0000-4000-8000-000000000001'), ('III', '817aa8cd-3883-484a-a594-18ecd2d36035'),
 ('FORA', 'b775f8ae-4269-471a-93bb-5901ea87e310'), -- RE/MAX Volute: fora do grupo Única
 ('P', 'a7000000-0000-4000-8000-0000000000f0'),    -- dono da plataforma (sintético)
 ('X', 'a7000000-0000-4000-8000-0000000000a1'),    -- corretor+gestor da Única que ganha a III
 ('Y', 'a7000000-0000-4000-8000-0000000000a2'),    -- admin da Única; na III só corretor
 ('Y2', 'a7000000-0000-4000-8000-0000000000a3'),   -- admin da Única que vira admin também da III
 ('Z', 'a7000000-0000-4000-8000-0000000000a4'),    -- corretor da Única (alvo do admin das duas)
 ('ADM1', 'a7000000-0000-4000-8000-0000000000a5'), -- admin só da Única
 ('ADM3', 'a7000000-0000-4000-8000-0000000000b1'), -- admin só da III
 ('S1', 'a7500000-0000-4000-8000-000000000001'), ('S2', 'a7500000-0000-4000-8000-000000000002'),
 ('SP', 'a7500000-0000-4000-8000-0000000000f0'), ('SY', 'a7500000-0000-4000-8000-0000000000a2'),
 ('SY2', 'a7500000-0000-4000-8000-0000000000a3'), ('SA1', 'a7500000-0000-4000-8000-0000000000a5'),
 ('SA3', 'a7500000-0000-4000-8000-0000000000b1');
CREATE FUNCTION mu_t.id(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM mu_t.ids WHERE ids.k = id.k $$;
CREATE FUNCTION mu_t.ck(label text, q text, info text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE b boolean; BEGIN
  BEGIN EXECUTE 'SELECT (' || q || ')::boolean' INTO b;
  EXCEPTION WHEN OTHERS THEN b := false; info := coalesce(info || ' ', '') || 'erro ' || SQLSTATE; END;
  INSERT INTO mu_t.r(label, ok, info) VALUES (label, coalesce(b, false), info);
END $$;
-- Espera erro com SQLSTATE (ou qualquer erro se esperado = '*'); sucesso inesperado conta como falha.
CREATE FUNCTION mu_t.erro(label text, q text, esperado text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE st text := 'ok'; BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  INSERT INTO mu_t.r(label, ok, info) VALUES (label, st <> 'ok' AND (esperado = '*' OR st = esperado), 'sqlstate=' || st);
END $$;
CREATE FUNCTION mu_t.faz(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN 'erro:' || SQLSTATE || ':' || left(SQLERRM, 120); END $$;
CREATE FUNCTION mu_t.login(u text, s text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mu_t.id(u), 'role', 'authenticated',
    'session_id', mu_t.id(s))::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $$;
CREATE FUNCTION mu_t.servidor() RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('role', 'service_role', true);
END $$;
CREATE FUNCTION mu_t.sair() RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
-- Varredura (como o usuário logado, RLS valendo): em quantas tabelas com organization_id+RLS ele vê linha de
-- OUTRA unidade (vazamento) e quantas linhas da própria unidade ele vê (controle positivo).
CREATE FUNCTION mu_t.varre(_org uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t regclass; n bigint; vaz int := 0; tabs int := 0; prop bigint := 0; lst text[] := '{}';
BEGIN
  FOR t IN SELECT c.oid::regclass FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity ORDER BY 1 LOOP
    IF NOT has_table_privilege('authenticated', t, 'SELECT') THEN CONTINUE; END IF;
    tabs := tabs + 1;
    -- Exceção única e explícita: em organization_members a pessoa vê os PRÓPRIOS vínculos (política já existente
    -- user_id = uid(), usada por minhas_unidades). Não é dado da outra unidade; o resto da tabela continua barrado.
    EXECUTE format('SELECT count(*) FROM %s x WHERE organization_id IS DISTINCT FROM %L::uuid%s', t, _org,
      CASE WHEN t = 'public.organization_members'::regclass THEN ' AND x.user_id IS DISTINCT FROM auth.uid()' ELSE '' END) INTO n;
    IF n > 0 THEN vaz := vaz + 1; lst := lst || t::text; END IF;
    EXECUTE format('SELECT count(*) FROM %s WHERE organization_id = %L::uuid', t, _org) INTO n;
    prop := prop + n;
  END LOOP;
  RETURN jsonb_build_object('tabelas', tabs, 'vazamentos', vaz, 'proprias', prop, 'onde', to_jsonb(lst));
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA mu_t TO authenticated, service_role;

-- ---------- Preparação (pessoas sintéticas; nenhuma pessoa real é alterada) ----------
INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
SELECT mu_t.id(k), lower(k) || '.mu@example.test', json_build_object('nome', 'Mu ' || k)::jsonb,
       json_build_object('organization_id', mu_t.id(CASE WHEN k = 'ADM3' THEN 'III' ELSE 'UNICA' END))::jsonb
  FROM unnest(ARRAY['P', 'X', 'Y', 'Y2', 'Z', 'ADM1', 'ADM3']) k;
INSERT INTO public.platform_admins (user_id) VALUES (mu_t.id('P'));
INSERT INTO public.user_roles (user_id, role) VALUES
 (mu_t.id('X'), 'gestor'), (mu_t.id('Y'), 'admin'), (mu_t.id('Y2'), 'admin'), (mu_t.id('ADM1'), 'admin'), (mu_t.id('ADM3'), 'admin');
INSERT INTO auth.sessions (id, user_id)
SELECT mu_t.id(s), mu_t.id(u) FROM (VALUES ('S1', 'X'), ('S2', 'X'), ('SP', 'P'), ('SY', 'Y'), ('SY2', 'Y2'), ('SA1', 'ADM1'), ('SA3', 'ADM3')) v(s, u);

-- ---------- Estrutura ----------
SELECT mu_t.ck('M1: grupo Única com Única + Única III',
 $q$(SELECT count(*) FROM public.organizations o JOIN public.organization_groups g ON g.id = o.group_id
     WHERE g.nome = 'Única' AND o.id IN (mu_t.id('UNICA'), mu_t.id('III'))) = 2$q$);
SELECT mu_t.ck('M1: Volute fora do grupo', $q$(SELECT group_id IS NULL FROM public.organizations WHERE id = mu_t.id('FORA'))$q$);
SELECT mu_t.ck('M2: trava 1-unidade-por-pessoa removida',
 $q$NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_members_one_org_per_user')$q$);
SELECT mu_t.ck('M4: papel único por (pessoa, unidade, papel)',
 $q$EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_user_org_role_key')
    AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_user_id_role_key')$q$);
SELECT mu_t.ck('M5: 40 FKs apontam para o vínculo e 0 para profiles(id, organization_id)',
 $q$(SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.organization_members'::regclass AND array_length(conkey, 1) = 2) = 40
    AND (SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.profiles'::regclass AND array_length(conkey, 1) = 2) = 0
    AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.organization_members'::regclass AND NOT convalidated)$q$);
SELECT mu_t.ck('M2/M6: auditorias fechadas ao app (anon/authenticated sem acesso)',
 $q$NOT has_table_privilege('authenticated', 'public.organization_member_grants_audit', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.organization_member_grants_audit', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.user_org_context_actions', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.user_org_context_sessions', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.organization_groups', 'INSERT')$q$);
SELECT mu_t.ck('RPCs novas: authenticated executa, anon não',
 $q$has_function_privilege('authenticated', 'public.trocar_unidade(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.trocar_unidade(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.grant_second_unit(uuid,uuid,public.app_role[])', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.revoke_unit(uuid,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.minhas_unidades()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.mu_admin_ativo_em(uuid,uuid)', 'EXECUTE')$q$);

-- ---------- Liberação: quem NÃO pode ----------
SELECT mu_t.login('ADM1', 'SA1');
SELECT mu_t.erro('admin só da Única NÃO libera X na III', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'))$q$, '42501');
SELECT mu_t.login('ADM3', 'SA3');
SELECT mu_t.erro('admin só da III NÃO puxa X da Única', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'))$q$, '42501');
SELECT mu_t.login('X', 'S1');
SELECT mu_t.erro('a própria pessoa NÃO se libera', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'))$q$, '42501');
SELECT mu_t.erro('pessoa de 1 unidade NÃO troca para unidade sem vínculo', $q$SELECT public.trocar_unidade(mu_t.id('III'))$q$, '42501');
SELECT mu_t.ck('antes da liberação X vê só a Única', $q$public.current_org_id() = mu_t.id('UNICA')$q$);
SELECT mu_t.sair();
SELECT mu_t.servidor();
SELECT mu_t.erro('servidor NÃO cria 2º vínculo direto na tabela', $q$INSERT INTO public.organization_members(organization_id, user_id) VALUES (mu_t.id('III'), mu_t.id('X'))$q$, '*');
SELECT mu_t.erro('servidor NÃO forja a marca de liberação', $q$SELECT set_config('mu.liberacao', '1', true);
  INSERT INTO public.organization_members(organization_id, user_id) VALUES (mu_t.id('III'), mu_t.id('X'))$q$, '*');
SELECT mu_t.sair();
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('dono da plataforma NÃO liga unidades de grupos diferentes', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('FORA'))$q$, '42501');

-- ---------- Liberação pelo dono da plataforma ----------
SELECT mu_t.ck('dono da plataforma libera X na III (papéis escolhidos: corretor+gestor)',
 $q$(public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['corretor','gestor']::public.app_role[])->'papeis') @> '["corretor","gestor"]'$q$);
SELECT mu_t.erro('liberar de novo a mesma unidade é recusado', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])$q$, '22023');
SELECT mu_t.ck('dono libera Y na III só como corretor',
 $q$(public.grant_second_unit(mu_t.id('Y'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])->'papeis') = '["corretor"]'$q$);
SELECT mu_t.ck('dono libera Y2 na III como admin',
 $q$(public.grant_second_unit(mu_t.id('Y2'), mu_t.id('III'), ARRAY['admin']::public.app_role[])->'papeis') = '["admin"]'$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('auditoria GRANT gravada (quem liberou, quem recebeu, unidade, quando)',
 $q$EXISTS (SELECT 1 FROM public.organization_member_grants_audit a WHERE a.acao = 'GRANT' AND a.ator_user_id = mu_t.id('P')
     AND a.alvo_user_id = mu_t.id('X') AND a.organization_id = mu_t.id('III') AND a.origem_organization_id = mu_t.id('UNICA')
     AND a.ator_plataforma AND a.em IS NOT NULL)$q$);
SELECT mu_t.ck('vínculo novo marcado como segunda_unidade e liberado_por', $q$EXISTS (SELECT 1 FROM public.organization_members
   WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III') AND ativo AND origem = 'segunda_unidade' AND liberado_por = mu_t.id('P'))$q$);
SELECT mu_t.ck('auditoria só aceita inclusão (UPDATE recusado)',
 $q$mu_t.faz($x$UPDATE public.organization_member_grants_audit SET acao = 'REVOKE' WHERE alvo_user_id = mu_t.id('X')$x$) LIKE 'erro:42501%'$q$);
SELECT mu_t.ck('perfil de X continua com a Única como origem',
 $q$(SELECT organization_id FROM public.profiles WHERE id = mu_t.id('X')) = mu_t.id('UNICA')$q$);

-- ---------- X com 2 unidades: vê só a ativa ----------
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('sem escolha, X abre na unidade de origem (Única)', $q$public.current_org_id() = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('minhas_unidades lista as 2', $q$(SELECT count(*) FROM public.minhas_unidades()) = 2$q$);
INSERT INTO mu_t.v SELECT 'X_unica', mu_t.varre(mu_t.id('UNICA'));
SELECT mu_t.ck('X na Única: 0 tabelas com linha de outra unidade', $q$(SELECT (j->>'vazamentos')::int = 0 FROM mu_t.v WHERE ctx = 'X_unica')$q$,
  (SELECT j::text FROM mu_t.v WHERE ctx = 'X_unica'));
SELECT mu_t.ck('X na Única: controle positivo (vê dados reais da Única)', $q$(SELECT (j->>'proprias')::bigint > 0 FROM mu_t.v WHERE ctx = 'X_unica')$q$);
SELECT mu_t.ck('troca para a III', $q$(public.trocar_unidade(mu_t.id('III'))->>'organization_id')::uuid = mu_t.id('III')$q$);
SELECT mu_t.ck('depois da troca, contexto = III', $q$public.current_org_id() = mu_t.id('III')$q$);
INSERT INTO mu_t.v SELECT 'X_iii', mu_t.varre(mu_t.id('III'));
SELECT mu_t.ck('X na III: 0 tabelas com linha de outra unidade', $q$(SELECT (j->>'vazamentos')::int = 0 FROM mu_t.v WHERE ctx = 'X_iii')$q$,
  (SELECT j::text FROM mu_t.v WHERE ctx = 'X_iii'));
SELECT mu_t.ck('X na III: controle positivo (vê dados reais da III)', $q$(SELECT (j->>'proprias')::bigint > 0 FROM mu_t.v WHERE ctx = 'X_iii')$q$);
SELECT mu_t.ck('X na III: papel gestor vale na III', $q$public.has_role(mu_t.id('X'), 'gestor')$q$);
SELECT mu_t.erro('X NÃO troca para unidade sem vínculo (Volute)', $q$SELECT public.trocar_unidade(mu_t.id('FORA'))$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.ck('troca auditada (anterior Única -> III, sessão de login)',
 $q$EXISTS (SELECT 1 FROM public.user_org_context_actions a JOIN public.user_org_context_sessions s ON s.id = a.context_session_id
    WHERE a.user_id = mu_t.id('X') AND a.organization_id = mu_t.id('III') AND a.organizacao_anterior = mu_t.id('UNICA')
      AND a.acao = 'TROCA' AND s.auth_session_id = mu_t.id('S1'))$q$);
SELECT mu_t.ck('auditoria de troca só aceita inclusão (DELETE recusado)',
 $q$mu_t.faz($x$DELETE FROM public.user_org_context_actions WHERE user_id = mu_t.id('X')$x$) LIKE 'erro:42501%'$q$);
SELECT mu_t.login('X', 'S2');
SELECT mu_t.ck('outra sessão de login abre na última usada (III)', $q$public.current_org_id() = mu_t.id('III')$q$);
SELECT mu_t.ck('X troca de volta para a Única na sessão 2', $q$(public.trocar_unidade(mu_t.id('UNICA'))->>'organization_id')::uuid = mu_t.id('UNICA')$q$);
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('a sessão 1 continua na III (escolha é por sessão)', $q$public.current_org_id() = mu_t.id('III')$q$);
SELECT mu_t.sair();

-- ---------- Papéis por unidade: admin numa não vira admin na outra ----------
SELECT mu_t.login('Y', 'SY');
SELECT mu_t.ck('Y na Única é admin', $q$public.current_org_id() = mu_t.id('UNICA') AND public.has_role(mu_t.id('Y'), 'admin')$q$);
SELECT mu_t.ck('Y troca para a III', $q$(public.trocar_unidade(mu_t.id('III'))->>'organization_id')::uuid = mu_t.id('III')$q$);
SELECT mu_t.ck('Y na III NÃO é admin (só corretor)', $q$NOT public.has_role(mu_t.id('Y'), 'admin') AND public.has_role(mu_t.id('Y'), 'corretor')
   AND NOT public.has_any_role(mu_t.id('Y'), ARRAY['admin', 'super_admin']::public.app_role[])$q$);
SELECT mu_t.ck('Y na III NÃO lê papéis da Única', $q$NOT EXISTS (SELECT 1 FROM public.user_roles WHERE organization_id = mu_t.id('UNICA'))$q$);
SELECT mu_t.ck('Y na III NÃO concede papel na III (não é admin lá)',
 $q$mu_t.faz($x$INSERT INTO public.user_roles(user_id, role, organization_id) VALUES (mu_t.id('X'), 'financeiro', mu_t.id('III'))$x$) LIKE 'erro:%'$q$);
SELECT mu_t.sair();

-- ---------- Visão da III sobre a pessoa de fora ----------
SELECT mu_t.login('ADM3', 'SA3');
SELECT mu_t.ck('admin da III enxerga o perfil de X (membro da III)', $q$EXISTS (SELECT 1 FROM public.profiles WHERE id = mu_t.id('X'))$q$);
SELECT mu_t.ck('user_org(X) visto da III = III', $q$public.user_org(mu_t.id('X')) = mu_t.id('III')$q$);
SELECT mu_t.ck('admin da III NÃO altera o perfil de X (perfil é da origem)',
 $q$mu_t.faz($x$UPDATE public.profiles SET nome = 'Mu alterado' WHERE id = mu_t.id('X')$x$) ~ '^(ok$|erro:42501)'
    AND (SELECT nome FROM public.profiles WHERE id = mu_t.id('X')) <> 'Mu alterado'$q$);
SELECT mu_t.ck('admin da III NÃO vê o perfil de Z (só da Única)', $q$NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = mu_t.id('Z'))$q$);
SELECT mu_t.erro('admin só da III NÃO revoga', $q$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('III'))$q$, '42501');
SELECT mu_t.sair();

-- ---------- Admin ATIVO das duas unidades ----------
SELECT mu_t.login('Y2', 'SY2');
SELECT mu_t.erro('admin das duas NÃO libera enquanto o grupo não permitir', $q$SELECT public.grant_second_unit(mu_t.id('Z'), mu_t.id('III'))$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.faz($q$UPDATE public.organization_groups SET admins_liberam = true WHERE nome = 'Única'$q$);
SELECT mu_t.login('Y2', 'SY2');
SELECT mu_t.erro('admin das duas NÃO concede papel admin', $q$SELECT public.grant_second_unit(mu_t.id('Z'), mu_t.id('III'), ARRAY['admin']::public.app_role[])$q$, '42501');
SELECT mu_t.ck('admin das duas libera Z na III (grupo permite)', $q$(public.grant_second_unit(mu_t.id('Z'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])->'papeis') = '["corretor"]'$q$);
SELECT mu_t.sair();
SELECT mu_t.login('ADM1', 'SA1');
SELECT mu_t.erro('com o grupo permitindo, admin de 1 unidade continua NÃO liberando', $q$SELECT public.grant_second_unit(mu_t.id('Y'), mu_t.id('III'))$q$, '*');
SELECT mu_t.sair();

-- ---------- Revogação corta na hora ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('unidade de origem NÃO é revogável por aqui', $q$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('UNICA'))$q$, '22023');
SELECT mu_t.ck('dono da plataforma revoga a III de X', $q$mu_t.faz($x$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('III'))$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('sessão que estava na III cai para a Única na hora', $q$public.current_org_id() = mu_t.id('UNICA')$q$);
INSERT INTO mu_t.v SELECT 'X_revogado', mu_t.varre(mu_t.id('UNICA'));
SELECT mu_t.ck('depois da revogação: 0 linhas da III visíveis', $q$(SELECT (j->>'vazamentos')::int = 0 FROM mu_t.v WHERE ctx = 'X_revogado')$q$,
  (SELECT j::text FROM mu_t.v WHERE ctx = 'X_revogado'));
SELECT mu_t.erro('depois da revogação X NÃO volta para a III', $q$SELECT public.trocar_unidade(mu_t.id('III'))$q$, '42501');
SELECT mu_t.ck('minhas_unidades volta a 1', $q$(SELECT count(*) FROM public.minhas_unidades()) = 1$q$);
SELECT mu_t.sair();
SELECT mu_t.login('ADM3', 'SA3');
SELECT mu_t.ck('III deixa de ver o perfil de X', $q$NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = mu_t.id('X')) AND public.user_org(mu_t.id('X')) IS NULL$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('revogação apaga papéis da III, encerra a sessão e audita',
 $q$NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III'))
    AND NOT EXISTS (SELECT 1 FROM public.user_org_context_sessions WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III') AND ended_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.organization_member_grants_audit WHERE acao = 'REVOKE' AND alvo_user_id = mu_t.id('X')
                AND organization_id = mu_t.id('III') AND papeis @> ARRAY['corretor', 'gestor'])$q$);
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('reliberar reativa o mesmo vínculo (sem duplicar)', $q$(public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])->>'organization_id')::uuid = mu_t.id('III')
   AND (SELECT count(*) FROM public.organization_members WHERE user_id = mu_t.id('X')) = 2$q$);
SELECT mu_t.sair();

-- ---------- M8: auth/satélites não movem quem tem 2 unidades ----------
SELECT mu_t.ck('app_metadata (mesmo marcado como recém-criado) NÃO move quem tem 2 unidades',
 $q$mu_t.faz($x$SELECT set_config('mt.pending_new_user', mu_t.id('X')::text, true);
      UPDATE auth.users SET raw_app_meta_data = json_build_object('organization_id', mu_t.id('FORA'))::jsonb WHERE id = mu_t.id('X')$x$) = 'ok'
    AND (SELECT count(*) FROM public.organization_members WHERE user_id = mu_t.id('X') AND ativo) = 2
    AND (SELECT organization_id FROM public.profiles WHERE id = mu_t.id('X')) = mu_t.id('UNICA')$q$);
SELECT set_config('mt.pending_new_user', '', true);
SELECT mu_t.ck('satélites: estado desejado de X = 1 linha, unidade de origem',
 $q$(SELECT count(*) FROM public.sync_estado_desejado(ARRAY[mu_t.id('X')], NULL)) = 1
    AND (SELECT org_id FROM public.sync_estado_desejado(ARRAY[mu_t.id('X')], NULL)) = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('servidor: user_org(X) = origem, nunca "qualquer uma"', $q$public.user_org(mu_t.id('X')) = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('trocar o grupo da III com gente ligada é recusado',
 $q$mu_t.faz($x$UPDATE public.organizations SET group_id = NULL WHERE id = mu_t.id('III')$x$) LIKE 'erro:42501%'$q$);

-- ---------- Resultado ----------
SELECT 'VARREDURA|' || ctx || '|tabelas=' || (j->>'tabelas') || '|vazamentos=' || (j->>'vazamentos') || '|linhas_proprias=' || (j->>'proprias') FROM mu_t.v ORDER BY ctx;
SELECT 'FALHA ' || n || ' ' || label || coalesce(' (' || info || ')', '') FROM mu_t.r WHERE NOT ok ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' OK=' || count(*) FILTER (WHERE ok) || ' FALHAS=' || count(*) FILTER (WHERE NOT ok) FROM mu_t.r;
ROLLBACK;
