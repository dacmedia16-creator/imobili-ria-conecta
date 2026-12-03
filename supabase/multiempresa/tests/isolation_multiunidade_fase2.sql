-- Multiunidade FASE 2 (t_40749e8f): o servidor usa a unidade ATIVA da sessão em cada ponto alterado (M9 + org-scope).
-- Mesma preparação sintética da isolation_multiunidade.sql (Fase 1); tudo em transação + ROLLBACK; saída sem PII.
-- Controle negativo: sem a M9, S2 (cadastro na 2ª unidade) e S3 (autor na 2ª unidade) ficam VERMELHOS.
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

-- ======================= FASE 2 (t_40749e8f): servidor usa a unidade ATIVA =======================
-- No app, carreira_plano_admin_log é chamada por funções SECURITY DEFINER (carreira_plano_admin_salvar/usar_meta)
-- com o JWT de quem age; authenticated não a executa direto. Este invólucro reproduz essa chamada.
CREATE FUNCTION mu_t.log_def(_org uuid, _acao text, _payload jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER
  AS $$ SELECT public.carreira_plano_admin_log(_org, _acao, _payload) $$;
GRANT EXECUTE ON FUNCTION mu_t.log_def(uuid, text, jsonb) TO authenticated;
-- Libera X (corretor+gestor da Única) na III pelo dono da plataforma (mesma regra da Fase 1).
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('prep: dono libera X na III', $q$(public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['corretor','gestor']::public.app_role[])->'papeis') @> '["gestor"]'$q$);
SELECT mu_t.ck('prep: dono libera Y na III só como corretor',
 $q$(public.grant_second_unit(mu_t.id('Y'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])->'papeis') = '["corretor"]'$q$);
SELECT mu_t.sair();

-- ---------- Ponto S1: resolveActiveOrg / resolveCallerScope (src/lib/org-scope.ts) ----------
-- O servidor lê os vínculos com service_role e, com 2+, pergunta current_org_id com o JWT de quem chama.
SELECT mu_t.servidor();
SELECT mu_t.ck('S1: servidor vê 2 vínculos ativos de X (maybeSingle antigo quebraria)',
 $q$(SELECT count(*) FROM public.organization_members WHERE user_id = mu_t.id('X') AND ativo) = 2$q$);
SELECT mu_t.sair();
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('S1: JWT de X sem escolha -> current_org_id = Única (origem)', $q$public.current_org_id() = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('S1: troca para a III', $q$(public.trocar_unidade(mu_t.id('III'))->>'organization_id')::uuid = mu_t.id('III')$q$);
SELECT mu_t.ck('S1: troca reflete no servidor (current_org_id = III na mesma sessão)', $q$public.current_org_id() = mu_t.id('III')$q$);
SELECT mu_t.ck('S1: platform_current_org = null para X (não é contexto da plataforma)', $q$public.platform_current_org() IS NULL$q$);
SELECT mu_t.sair();

-- ---------- Ponto S2: cadastro_equipe_destino (cadastro de usuário pela unidade ativa) ----------
-- createAgencyUser chama esta função com _org = unidade ativa (III). Antes da M9 ela exigia profiles.organization_id = _org.
SELECT mu_t.servidor();
SELECT mu_t.ck('S2: X (gestor na III) pode cadastrar corretor na III',
 $q$mu_t.faz($x$SELECT public.cadastro_equipe_destino(mu_t.id('X'), mu_t.id('III'), 'corretor')$x$) = 'ok'$q$);
SELECT mu_t.ck('S2: X continua podendo cadastrar na Única (origem)',
 $q$mu_t.faz($x$SELECT public.cadastro_equipe_destino(mu_t.id('X'), mu_t.id('UNICA'), 'corretor')$x$) = 'ok'$q$);
SELECT mu_t.erro('S2: X NÃO cadastra na Volute (sem vínculo)', $q$SELECT public.cadastro_equipe_destino(mu_t.id('X'), mu_t.id('FORA'), 'corretor')$q$, '42501');
SELECT mu_t.erro('S2: Y (só corretor na III) NÃO cadastra na III', $q$SELECT public.cadastro_equipe_destino(mu_t.id('Y'), mu_t.id('III'), 'corretor')$q$, '42501');
SELECT mu_t.erro('S2: X NÃO cria admin na III (gestor só cria corretor)', $q$SELECT public.cadastro_equipe_destino(mu_t.id('X'), mu_t.id('III'), 'admin')$q$, '42501');
SELECT mu_t.sair();
-- Pessoa desativada continua barrada (a prova de pessoa ativa foi mantida).
-- enforce_profiles_ativo_lock só deixa mudar ativo pelo fluxo de usuário; aqui (pessoa sintética, transação com
-- ROLLBACK) a preparação desliga os gatilhos só para este UPDATE.
SET LOCAL session_replication_role = replica;
UPDATE public.profiles SET ativo = false WHERE id = mu_t.id('X');
SET LOCAL session_replication_role = origin;
SELECT mu_t.ck('S2: prep desativa X', $q$(SELECT ativo IS FALSE FROM public.profiles WHERE id = mu_t.id('X'))$q$);
SELECT mu_t.servidor();
SELECT mu_t.erro('S2: X desativado NÃO cadastra em nenhuma unidade', $q$SELECT public.cadastro_equipe_destino(mu_t.id('X'), mu_t.id('III'), 'corretor')$q$, '42501');
SELECT mu_t.sair();
SET LOCAL session_replication_role = replica;
UPDATE public.profiles SET ativo = true WHERE id = mu_t.id('X');
SET LOCAL session_replication_role = origin;

-- ---------- Ponto S3/S4: carreira_plano_admin_log / carreira_plano_reabrir (autor do histórico) ----------
-- Antes da M9, quem age na 2ª unidade ficava como autor NULO (perfil é da origem). Agora o autor é registrado e a
-- linha nasce na unidade ATIVA; nada vai para a outra unidade.
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('S3: X na III grava histórico do Meu Plano na III com autor = X',
 $q$mu_t.faz($x$SELECT mu_t.log_def(public.current_org_id(), 'mu_teste_fase2', '{}'::jsonb)$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('S3: linha do histórico está na III e tem autor X',
 $q$EXISTS (SELECT 1 FROM public.activity_logs WHERE acao = 'mu_teste_fase2' AND organization_id = mu_t.id('III') AND autor_id = mu_t.id('X'))$q$);
SELECT mu_t.ck('S3: nada gravado na Única (unidade não ativa)',
 $q$NOT EXISTS (SELECT 1 FROM public.activity_logs WHERE acao = 'mu_teste_fase2' AND organization_id <> mu_t.id('III'))$q$);
SELECT mu_t.login('X', 'S2');
SELECT mu_t.ck('S3: outra sessão de X na Única grava na Única com autor X',
 $q$public.current_org_id() = mu_t.id('UNICA') OR (public.trocar_unidade(mu_t.id('UNICA'))->>'organization_id')::uuid = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('S3: gravação na sessão 2 (Única)',
 $q$mu_t.faz($x$SELECT mu_t.log_def(public.current_org_id(), 'mu_teste_fase2_b', '{}'::jsonb)$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('S3: sessão 2 gravou só na Única (autor X)',
 $q$(SELECT count(*) FROM public.activity_logs WHERE acao = 'mu_teste_fase2_b' AND organization_id = mu_t.id('UNICA') AND autor_id = mu_t.id('X')) = 1
    AND NOT EXISTS (SELECT 1 FROM public.activity_logs WHERE acao = 'mu_teste_fase2_b' AND organization_id <> mu_t.id('UNICA'))$q$);
SELECT mu_t.login('ADM3', 'SA3');
SELECT mu_t.ck('S3: pessoa de 1 unidade (admin da III) grava o histórico',
 $q$mu_t.faz($x$SELECT mu_t.log_def(public.current_org_id(), 'mu_teste_fase2_c', '{}'::jsonb)$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('S3: pessoa de 1 unidade continua autor na própria unidade (conferido pelo servidor)',
 $q$EXISTS (SELECT 1 FROM public.activity_logs WHERE acao = 'mu_teste_fase2_c' AND organization_id = mu_t.id('III') AND autor_id = mu_t.id('ADM3'))$q$,
 (SELECT coalesce(string_agg(coalesce((autor_id = mu_t.id('ADM3'))::text, 'autor_nulo') || '/' || (organization_id = mu_t.id('III'))::text, ','), 'sem_linha')
    FROM public.activity_logs WHERE acao = 'mu_teste_fase2_c'));
SELECT mu_t.ck('S4: carreira_plano_reabrir usa a mesma prova de vínculo ativo (definição)',
 $q$pg_get_functiondef('public.carreira_plano_reabrir(uuid,integer,text)'::regprocedure) ~ 'organization_members om WHERE om.user_id = _me AND om.organization_id = _org AND om.ativo'
    AND pg_get_functiondef('public.carreira_plano_reabrir(uuid,integer,text)'::regprocedure) !~ 'pr.organization_id = _org'$q$);

-- ---------- Gravação na unidade errada é barrada (gatilho do banco, com JWT na III) ----------
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('X na III: inserir histórico forçando a Única é recusado',
 $q$mu_t.faz($x$INSERT INTO public.activity_logs (autor_id, acao, payload, organization_id) VALUES (mu_t.id('X'), 'mu_teste_errada', '{}', mu_t.id('UNICA'))$x$) LIKE 'erro:%'
    AND NOT EXISTS (SELECT 1 FROM public.activity_logs WHERE acao = 'mu_teste_errada')$q$);
SELECT mu_t.sair();

-- ---------- Revogação: servidor volta a 1 unidade na hora ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('rev: dono revoga a III de X', $q$mu_t.faz($x$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('III'))$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.servidor();
SELECT mu_t.ck('rev: servidor vê 1 vínculo ativo de X', $q$(SELECT count(*) FROM public.organization_members WHERE user_id = mu_t.id('X') AND ativo) = 1$q$);
SELECT mu_t.erro('rev: X NÃO cadastra mais na III', $q$SELECT public.cadastro_equipe_destino(mu_t.id('X'), mu_t.id('III'), 'corretor')$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('rev: sessão que estava na III cai na Única', $q$public.current_org_id() = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('rev: histórico na III com autor X agora sai com autor nulo (não é mais membro)',
 $q$mu_t.faz($x$SELECT mu_t.log_def(mu_t.id('III'), 'mu_teste_fase2_rev', '{}'::jsonb)$x$) ~ '^(ok|erro:)'
    AND NOT EXISTS (SELECT 1 FROM public.activity_logs WHERE acao = 'mu_teste_fase2_rev' AND autor_id = mu_t.id('X'))$q$);
SELECT mu_t.sair();

-- ---------- Decisão de Denis (02/12): admins_liberam continua desligado ----------
SELECT mu_t.ck('admins_liberam = false no grupo Única (só o dono da plataforma libera)',
 $q$(SELECT NOT admins_liberam FROM public.organization_groups WHERE nome = 'Única')$q$);

-- ---------- Resultado ----------
SELECT 'FALHA ' || n || ' ' || label || coalesce(' (' || info || ')', '') FROM mu_t.r WHERE NOT ok ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' OK=' || count(*) FILTER (WHERE ok) || ' FALHAS=' || count(*) FILTER (WHERE NOT ok) FROM mu_t.r;
ROLLBACK;
