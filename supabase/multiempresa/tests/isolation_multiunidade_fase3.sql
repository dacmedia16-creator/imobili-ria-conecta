-- Multiunidade FASE 3 (t_bd292506): o que a TELA usa — seletor (minhas_unidades/trocar_unidade) e liberação da
-- 2ª unidade (grant_second_unit/revoke_unit com papéis OBRIGATÓRIOS, M10). Mesma preparação sintética das
-- suítes da Fase 1/2; tudo em transação + ROLLBACK; saída sem PII.
-- Controle negativo: sem a M10, "liberar sem papéis" COPIA os papéis da origem (T2a e T7e ficam vermelhos).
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

-- ======================= FASE 3 (t_bd292506): tela =======================
-- ---------- T1: seletor — quem tem 1 unidade não vê seletor ----------
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('T1: X com 1 unidade: minhas_unidades = 1 (seletor oculto)', $q$(SELECT count(*) FROM public.minhas_unidades()) = 1$q$);
SELECT mu_t.ck('T1: unidade_atual.varias = false para 1 unidade', $q$(public.unidade_atual()->>'varias')::boolean IS FALSE$q$);
SELECT mu_t.sair();

-- ---------- T2: papéis obrigatórios (M10) ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('T2a: dono NÃO libera sem informar papéis (nada é copiado da origem)', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'))$q$, '22023');
SELECT mu_t.erro('T2b: dono NÃO libera com lista de papéis vazia', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY[]::public.app_role[])$q$, '22023');
SELECT mu_t.erro('T2c: lista com papel nulo é recusada', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY[NULL]::public.app_role[])$q$, '42501');
SELECT mu_t.sair();
-- Conferências no banco (fora do login: a RLS esconde essas tabelas de quem está logado).
SELECT mu_t.ck('T2d: tentativas recusadas não criaram vínculo nem auditoria',
 $q$NOT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III'))
    AND NOT EXISTS (SELECT 1 FROM public.organization_member_grants_audit WHERE alvo_user_id = mu_t.id('X'))$q$);
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('T2e: dono libera Y (admin na Única) na III só como corretor',
 $q$(public.grant_second_unit(mu_t.id('Y'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])->'papeis') = '["corretor"]'$q$);
SELECT mu_t.ck('T2f: dono libera X na III com os papéis escolhidos (só gestor)',
 $q$(public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['gestor']::public.app_role[])->'papeis') = '["gestor"]'$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('T2g: admin NÃO veio junto para Y na III (só corretor gravado)',
 $q$(SELECT array_agg(role::text ORDER BY role::text) FROM public.user_roles WHERE user_id = mu_t.id('Y') AND organization_id = mu_t.id('III')) = ARRAY['corretor']$q$);
SELECT mu_t.ck('T2h: X na III ficou só com gestor (corretor da origem NÃO foi copiado)',
 $q$(SELECT array_agg(role::text ORDER BY role::text) FROM public.user_roles WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III')) = ARRAY['gestor']$q$);

-- ---------- T3: liberação negada a não-dono (inclusive admin de uma unidade) ----------
SELECT mu_t.login('ADM1', 'SA1');
SELECT mu_t.erro('T3a: admin só da Única NÃO libera (mesmo com papéis)', $q$SELECT public.grant_second_unit(mu_t.id('Z'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.erro('T3b: admin só da Única NÃO retira', $q$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('III'))$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.login('ADM3', 'SA3');
SELECT mu_t.erro('T3c: admin só da III NÃO libera', $q$SELECT public.grant_second_unit(mu_t.id('Z'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.login('Y', 'SY');
SELECT mu_t.erro('T3d: admin da Única que é corretor na III NÃO libera', $q$SELECT public.grant_second_unit(mu_t.id('Z'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.login('X', 'S1');
SELECT mu_t.erro('T3e: a própria pessoa NÃO se libera', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('FORA'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.ck('T3f: authenticated não lê a auditoria nem os grupos direto (só pelo servidor do dono)',
 $q$NOT has_table_privilege('authenticated', 'public.organization_member_grants_audit', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.organization_groups', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.organization_groups', 'SELECT')$q$);

-- ---------- T4: registro de auditoria (quem liberou, quem recebeu, quando) ----------
SELECT mu_t.ck('T4a: GRANT de X registrado: ator = dono (plataforma), alvo = X, III, origem Única, papéis, data',
 $q$EXISTS (SELECT 1 FROM public.organization_member_grants_audit a WHERE a.acao = 'GRANT' AND a.ator_user_id = mu_t.id('P')
     AND a.ator_plataforma AND a.alvo_user_id = mu_t.id('X') AND a.organization_id = mu_t.id('III')
     AND a.origem_organization_id = mu_t.id('UNICA') AND a.papeis = ARRAY['gestor'] AND a.em IS NOT NULL)$q$);
SELECT mu_t.ck('T4b: vínculo guarda liberado_por/liberado_em (mostrado na tela)',
 $q$EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III')
     AND liberado_por = mu_t.id('P') AND liberado_em IS NOT NULL AND origem = 'segunda_unidade' AND ativo)$q$);
SELECT mu_t.erro('T4c: auditoria não pode ser apagada', $q$DELETE FROM public.organization_member_grants_audit WHERE alvo_user_id = mu_t.id('X')$q$, '42501');

-- ---------- T5: seletor com 2 unidades — troca registrada e dados certos ----------
SELECT mu_t.login('X', 'S1');
SELECT mu_t.ck('T5a: X com 2 unidades: minhas_unidades = 2 e unidade_atual.varias = true',
 $q$(SELECT count(*) FROM public.minhas_unidades()) = 2 AND (public.unidade_atual()->>'varias')::boolean$q$);
SELECT mu_t.ck('T5b: atual = Única (origem) antes de trocar',
 $q$(SELECT organization_id FROM public.minhas_unidades() WHERE atual) = mu_t.id('UNICA')$q$);
INSERT INTO mu_t.v SELECT 'X_unica', mu_t.varre(mu_t.id('UNICA'));
SELECT mu_t.ck('T5c: na Única: 0 linhas da III visíveis', $q$(SELECT (j->>'vazamentos')::int = 0 AND (j->>'proprias')::bigint > 0 FROM mu_t.v WHERE ctx = 'X_unica')$q$,
 (SELECT j::text FROM mu_t.v WHERE ctx = 'X_unica'));
SELECT mu_t.ck('T5d: troca para a III', $q$(public.trocar_unidade(mu_t.id('III'))->>'organization_id')::uuid = mu_t.id('III')$q$);
SELECT mu_t.ck('T5e: minhas_unidades marca a III como atual', $q$(SELECT organization_id FROM public.minhas_unidades() WHERE atual) = mu_t.id('III')$q$);
INSERT INTO mu_t.v SELECT 'X_iii', mu_t.varre(mu_t.id('III'));
SELECT mu_t.ck('T5f: na III: 0 linhas da Única visíveis e vê dados da III', $q$(SELECT (j->>'vazamentos')::int = 0 AND (j->>'proprias')::bigint > 0 FROM mu_t.v WHERE ctx = 'X_iii')$q$,
 (SELECT j::text FROM mu_t.v WHERE ctx = 'X_iii'));
SELECT mu_t.ck('T5g: papéis visíveis para a tela na III = só os da III (gestor)',
 $q$(SELECT array_agg(role::text ORDER BY role::text) FROM public.user_roles WHERE user_id = mu_t.id('X')) = ARRAY['gestor']$q$);
SELECT mu_t.ck('T5h: has_role corretor = false na III (corretor é papel só da Única)', $q$NOT public.has_role(mu_t.id('X'), 'corretor')$q$);
SELECT mu_t.ck('T5i: volta para a Única', $q$(public.trocar_unidade(mu_t.id('UNICA'))->>'organization_id')::uuid = mu_t.id('UNICA')$q$);
SELECT mu_t.ck('T5j: papéis da Única voltam a valer na Única', $q$public.has_role(mu_t.id('X'), 'corretor')$q$);
SELECT mu_t.erro('T5k: NÃO troca para unidade sem vínculo (Volute)', $q$SELECT public.trocar_unidade(mu_t.id('FORA'))$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.ck('T5l: as trocas ficaram registradas (Única->III->Única)',
 $q$(SELECT count(*) FROM public.user_org_context_actions WHERE user_id = mu_t.id('X') AND acao = 'TROCA') = 2
    AND EXISTS (SELECT 1 FROM public.user_org_context_actions WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III') AND organizacao_anterior = mu_t.id('UNICA'))$q$);
SELECT mu_t.ck('T5m: a tabela de trocas não é lida/alterada pelo usuário',
 $q$NOT has_table_privilege('authenticated', 'public.user_org_context_actions', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.user_org_context_actions', 'INSERT')$q$);

-- ---------- T6: dono da plataforma (sem vínculo extra) não ganha seletor ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('T6a: dono não tem 2 unidades (seletor oculto)', $q$(SELECT count(*) FROM public.minhas_unidades()) <= 1$q$);
SELECT mu_t.sair();

-- ---------- T7: retirar é recuperável ----------
SELECT mu_t.login('X', 'S2');
SELECT mu_t.ck('T7-prep: sessão 2 de X na III', $q$(public.trocar_unidade(mu_t.id('III'))->>'organization_id')::uuid = mu_t.id('III')$q$);
SELECT mu_t.sair();
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('T7a: dono retira a III de X', $q$mu_t.faz($x$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('III'))$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.login('X', 'S2');
SELECT mu_t.ck('T7b: a sessão que estava na III cai na Única e o seletor some', $q$public.current_org_id() = mu_t.id('UNICA') AND (SELECT count(*) FROM public.minhas_unidades()) = 1$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('T7c: REVOKE registrado com ator, alvo e papéis retirados',
 $q$EXISTS (SELECT 1 FROM public.organization_member_grants_audit WHERE acao = 'REVOKE' AND ator_user_id = mu_t.id('P')
     AND alvo_user_id = mu_t.id('X') AND organization_id = mu_t.id('III') AND papeis = ARRAY['gestor'])$q$);
SELECT mu_t.ck('T7d: vínculo fica guardado inativo (recuperável), pessoa continua ativa',
 $q$EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('III') AND NOT ativo)
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = mu_t.id('X') AND ativo)$q$);
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('T7e: reliberar também exige papéis', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'))$q$, '22023');
SELECT mu_t.ck('T7f: reliberar com papel escolhido reativa o mesmo vínculo (sem duplicar)',
 $q$(public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])->'papeis') = '["corretor"]'
    AND (SELECT count(*) FROM public.organization_members WHERE user_id = mu_t.id('X')) = 2$q$);
SELECT mu_t.sair();

-- ---------- Decisão de Denis (02/12): admins_liberam continua desligado ----------
SELECT mu_t.ck('admins_liberam = false no grupo Única', $q$(SELECT NOT admins_liberam FROM public.organization_groups WHERE nome = 'Única')$q$);

-- ---------- Resultado ----------
SELECT 'FALHA ' || n || ' ' || label || coalesce(' (' || info || ')', '') FROM mu_t.r WHERE NOT ok ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' OK=' || count(*) FILTER (WHERE ok) || ' FALHAS=' || count(*) FILTER (WHERE NOT ok) FROM mu_t.r;
ROLLBACK;
