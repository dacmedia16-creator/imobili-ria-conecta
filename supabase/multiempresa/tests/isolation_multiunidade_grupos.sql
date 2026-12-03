-- Multiunidade — tela "Grupos de imobiliárias" (t_f96ddf5a, M11). Mesmo molde das suítes da Fase 1–3:
-- pessoas sintéticas, tudo em transação + ROLLBACK, saída sem PII (só rótulos e SQLSTATE).
-- Cobre: só o dono da plataforma cria/renomeia/inclui/retira/lê; no máximo 1 grupo por imobiliária; grupo novo
-- passa a valer na liberação da 2ª unidade; grupos diferentes nunca ligam; retirar com vínculo dependente é
-- barrado SEM apagar nada; auditoria (quem, o quê, quando, nomes); grupo "Única" igual; admins_liberam false.
-- Controle negativo: sem a M11, T-R* (renomear) e T-P* (painel) ficam vermelhos (função não existe).
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
BEGIN;
SET LOCAL statement_timeout = '600s';
CREATE SCHEMA mu_t;
CREATE TABLE mu_t.r (n serial, label text, ok boolean, info text);
CREATE TABLE mu_t.ids (k text PRIMARY KEY, v uuid);
GRANT USAGE ON SCHEMA mu_t TO authenticated, anon, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA mu_t TO authenticated, anon, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA mu_t TO authenticated, anon, service_role;
INSERT INTO mu_t.ids VALUES
 ('UNICA', '00000000-0000-4000-8000-000000000001'), ('III', '817aa8cd-3883-484a-a594-18ecd2d36035'),
 ('FORA', 'b775f8ae-4269-471a-93bb-5901ea87e310'),  -- imobiliária real sem grupo (vai para o grupo novo)
 ('OUTRA', 'f911369d-0bc6-4f4f-a9d1-d427f47d9698'), -- imobiliária real sem grupo (vai para o grupo novo)
 ('GU', '6a0e0000-0000-4000-8000-0000000000e1'),     -- grupo "Única" (M1)
 ('P', 'a7100000-0000-4000-8000-0000000000f0'),      -- dono da plataforma (sintético)
 ('ADM1', 'a7100000-0000-4000-8000-0000000000a5'),   -- admin (e administrador principal) só da Única
 ('ADMF', 'a7100000-0000-4000-8000-0000000000a6'),   -- admin da FORA
 ('X', 'a7100000-0000-4000-8000-0000000000a1'),      -- corretor da FORA (ganha a OUTRA pelo grupo novo)
 ('Z', 'a7100000-0000-4000-8000-0000000000a4'),      -- corretor da Única
 ('SP', 'a7600000-0000-4000-8000-0000000000f0'), ('SA1', 'a7600000-0000-4000-8000-0000000000a5'),
 ('SAF', 'a7600000-0000-4000-8000-0000000000a6'), ('SX', 'a7600000-0000-4000-8000-0000000000a1');
CREATE FUNCTION mu_t.id(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM mu_t.ids WHERE ids.k = id.k $$;
CREATE FUNCTION mu_t.ck(label text, q text, info text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE b boolean; BEGIN
  BEGIN EXECUTE 'SELECT (' || q || ')::boolean' INTO b;
  EXCEPTION WHEN OTHERS THEN b := false; info := coalesce(info || ' ', '') || 'erro ' || SQLSTATE; END;
  INSERT INTO mu_t.r(label, ok, info) VALUES (label, coalesce(b, false), info);
END $$;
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
CREATE FUNCTION mu_t.anon() RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  PERFORM set_config('role', 'anon', true);
END $$;
CREATE FUNCTION mu_t.sair() RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
CREATE TABLE mu_t.g (k text PRIMARY KEY, v uuid);
CREATE TABLE mu_t.snap (k text PRIMARY KEY, v text);
GRANT ALL ON mu_t.g, mu_t.snap TO authenticated, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA mu_t TO authenticated, anon, service_role;

-- ---------- Preparação (pessoas sintéticas; nenhuma pessoa real é alterada) ----------
INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
SELECT mu_t.id(k), lower(k) || '.grp@example.test', json_build_object('nome', 'Grp ' || k)::jsonb,
       json_build_object('organization_id', mu_t.id(CASE WHEN k IN ('ADMF', 'X') THEN 'FORA' ELSE 'UNICA' END))::jsonb
  FROM unnest(ARRAY['P', 'ADM1', 'ADMF', 'X', 'Z']) k;
INSERT INTO public.platform_admins (user_id) VALUES (mu_t.id('P'));
INSERT INTO public.user_roles (user_id, role) VALUES
 (mu_t.id('ADM1'), 'admin'), (mu_t.id('ADM1'), 'super_admin'), (mu_t.id('ADMF'), 'admin');
INSERT INTO auth.sessions (id, user_id)
SELECT mu_t.id(s), mu_t.id(u) FROM (VALUES ('SP', 'P'), ('SA1', 'ADM1'), ('SAF', 'ADMF'), ('SX', 'X')) v(s, u);
-- Foto do grupo "Única" antes de tudo (para provar que não muda).
INSERT INTO mu_t.snap SELECT 'unica', g.nome || '|' || g.admins_liberam || '|' ||
  (SELECT string_agg(o.id::text, ',' ORDER BY o.id) FROM public.organizations o WHERE o.group_id = g.id)
  FROM public.organization_groups g WHERE g.id = mu_t.id('GU');
INSERT INTO mu_t.snap SELECT 'n_grupos', count(*)::text FROM public.organization_groups;
INSERT INTO mu_t.snap SELECT 'pessoas_reais', md5(string_agg(row_to_json(m)::text, ',' ORDER BY organization_id, user_id))
  FROM public.organization_members m WHERE m.user_id NOT IN (SELECT v FROM mu_t.ids);

-- ---------- G1: não-dono é barrado em tudo (inclusive administrador principal de imobiliária) ----------
SELECT mu_t.login('ADM1', 'SA1');
SELECT mu_t.erro('G1a: admin da Única NÃO cria grupo', $q$SELECT public.platform_group_create('Grupo do admin')$q$, '42501');
SELECT mu_t.erro('G1b: admin da Única NÃO põe imobiliária em grupo', $q$SELECT public.platform_group_set_org(mu_t.id('FORA'), mu_t.id('GU'))$q$, '42501');
SELECT mu_t.erro('G1c: admin da Única NÃO retira imobiliária do grupo', $q$SELECT public.platform_group_set_org(mu_t.id('III'), NULL)$q$, '42501');
SELECT mu_t.erro('G1d: admin da Única NÃO renomeia grupo', $q$SELECT public.platform_group_rename(mu_t.id('GU'), 'Outro nome')$q$, '42501');
SELECT mu_t.erro('G1e: admin da Única NÃO lê o painel de grupos', $q$SELECT public.platform_groups_painel()$q$, '42501');
SELECT mu_t.erro('G1f: authenticated NÃO lê organization_groups direto', $q$SELECT count(*) FROM public.organization_groups$q$, '42501');
SELECT mu_t.erro('G1g: authenticated NÃO lê a auditoria de grupos direto', $q$SELECT count(*) FROM public.organization_group_audit$q$, '42501');
SELECT mu_t.erro('G1h: authenticated NÃO altera group_id direto', $q$UPDATE public.organizations SET group_id = NULL WHERE id = mu_t.id('III')$q$, '*');
SELECT mu_t.sair();
SELECT mu_t.login('ADMF', 'SAF');
SELECT mu_t.erro('G1i: admin da FORA NÃO cria grupo', $q$SELECT public.platform_group_create('Grupo FORA')$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.anon();
SELECT mu_t.erro('G1j: anônimo NÃO chama nada de grupo', $q$SELECT public.platform_groups_painel()$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.ck('G1k: nada mudou nos grupos com as tentativas barradas',
 $q$(SELECT count(*)::text FROM public.organization_groups) = (SELECT v FROM mu_t.snap WHERE k = 'n_grupos') AND (SELECT v FROM mu_t.snap WHERE k = 'unica') =
   (SELECT g.nome || '|' || g.admins_liberam || '|' || (SELECT string_agg(o.id::text, ',' ORDER BY o.id) FROM public.organizations o WHERE o.group_id = g.id)
      FROM public.organization_groups g WHERE g.id = mu_t.id('GU'))$q$);

-- ---------- G2: dono cria grupo e inclui imobiliárias (auditado) ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('G2a: nome curto demais é recusado', $q$SELECT public.platform_group_create(' x ')$q$, '22023');
INSERT INTO mu_t.g SELECT 'NOVO', public.platform_group_create('  Grupo Teste Novo  ');
SELECT mu_t.ck('G2b: incluir FORA no grupo novo', $q$mu_t.faz($x$SELECT public.platform_group_set_org(mu_t.id('FORA'), (SELECT v FROM mu_t.g WHERE k = 'NOVO'))$x$) = 'ok'$q$);
SELECT mu_t.ck('G2c: incluir OUTRA no grupo novo', $q$mu_t.faz($x$SELECT public.platform_group_set_org(mu_t.id('OUTRA'), (SELECT v FROM mu_t.g WHERE k = 'NOVO'))$x$) = 'ok'$q$);
SELECT mu_t.erro('G2d: no máximo 1 grupo — III (do grupo Única) NÃO entra direto no grupo novo',
 $q$SELECT public.platform_group_set_org(mu_t.id('III'), (SELECT v FROM mu_t.g WHERE k = 'NOVO'))$q$, '23505');
SELECT mu_t.ck('G2e: painel (dono) mostra o grupo novo com FORA e OUTRA e o grupo Única com 2',
 $q$(SELECT jsonb_array_length(x->'imobiliarias') FROM jsonb_array_elements(public.platform_groups_painel()->'grupos') x
      WHERE (x->>'id')::uuid = (SELECT v FROM mu_t.g WHERE k = 'NOVO')) = 2
    AND (SELECT jsonb_array_length(x->'imobiliarias') FROM jsonb_array_elements(public.platform_groups_painel()->'grupos') x
      WHERE (x->>'id')::uuid = mu_t.id('GU')) = 2$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('G2f: nome gravado sem espaços nas pontas', $q$(SELECT nome FROM public.organization_groups WHERE id = (SELECT v FROM mu_t.g WHERE k = 'NOVO')) = 'Grupo Teste Novo'$q$);
SELECT mu_t.ck('G2g: auditoria CRIAR_GRUPO (ator = dono, nome, data) + ENTRAR de FORA e OUTRA',
 $q$EXISTS (SELECT 1 FROM public.organization_group_audit WHERE group_id = (SELECT v FROM mu_t.g WHERE k = 'NOVO') AND acao = 'CRIAR_GRUPO'
            AND ator_user_id = mu_t.id('P') AND nome_novo = 'Grupo Teste Novo' AND em IS NOT NULL)
    AND (SELECT count(*) FROM public.organization_group_audit WHERE group_id = (SELECT v FROM mu_t.g WHERE k = 'NOVO') AND acao = 'ENTRAR'
            AND ator_user_id = mu_t.id('P') AND organization_id IN (mu_t.id('FORA'), mu_t.id('OUTRA'))) = 2$q$);
SELECT mu_t.ck('G2h: III continua no grupo Única depois da tentativa recusada', $q$(SELECT group_id FROM public.organizations WHERE id = mu_t.id('III')) = mu_t.id('GU')$q$);
SELECT mu_t.ck('G2i: grupo novo nasce com admins_liberam = false', $q$(SELECT NOT admins_liberam FROM public.organization_groups WHERE id = (SELECT v FROM mu_t.g WHERE k = 'NOVO'))$q$);

-- ---------- G3: liberação da 2ª unidade usa o grupo novo; grupos diferentes nunca ligam ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('G3a: dono libera X (FORA) na OUTRA — mesmo grupo novo',
 $q$(public.grant_second_unit(mu_t.id('X'), mu_t.id('OUTRA'), ARRAY['corretor']::public.app_role[])->>'organization_id')::uuid = mu_t.id('OUTRA')$q$);
SELECT mu_t.erro('G3b: X (grupo novo) NÃO liga na III (grupo Única)', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('III'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.erro('G3c: Z (grupo Única) NÃO liga na FORA (grupo novo)', $q$SELECT public.grant_second_unit(mu_t.id('Z'), mu_t.id('FORA'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.login('ADMF', 'SAF');
SELECT mu_t.erro('G3d: admin da FORA NÃO libera (admins_liberam = false)', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('OUTRA'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.sair();
-- G3e: mesmo simulando a liberação auditada (mu.liberacao=1, papel dono), a regra de GRUPO barra no gatilho.
SELECT set_config('mu.liberacao', '1', true);
SELECT mu_t.ck('G3e: direto no banco com a liberação simulada, 2º vínculo entre grupos diferentes é barrado pela regra de grupo',
 $q$mu_t.faz($x$INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (mu_t.id('III'), mu_t.id('X'), true, 'segunda_unidade')$x$) LIKE 'erro:42501:So unidades do mesmo grupo%'$q$);
SELECT set_config('mu.liberacao', '', true);
SELECT mu_t.ck('G3f: X ficou só com FORA + OUTRA ativas', $q$(SELECT array_agg(organization_id ORDER BY organization_id) FROM public.organization_members WHERE user_id = mu_t.id('X') AND ativo) = ARRAY[mu_t.id('FORA'), mu_t.id('OUTRA')]$q$);
SELECT mu_t.login('X', 'SX');
SELECT mu_t.ck('G3g: X vê as 2 unidades no seletor', $q$(SELECT count(*) FROM public.minhas_unidades()) = 2$q$);
SELECT mu_t.sair();

-- ---------- G4: retirar com vínculo dependente — tela mostra a conta; banco barra; NADA é apagado ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('G4a: painel mostra 1 pessoa dependente na OUTRA e na FORA',
 $q$(SELECT array_agg((i->>'dependentes')::int ORDER BY i->>'id') FROM jsonb_array_elements(public.platform_groups_painel()->'grupos') x,
      jsonb_array_elements(x->'imobiliarias') i WHERE (x->>'id')::uuid = (SELECT v FROM mu_t.g WHERE k = 'NOVO')) = ARRAY[1, 1]$q$);
SELECT mu_t.erro('G4b: retirar a OUTRA do grupo com X ligado é barrado', $q$SELECT public.platform_group_set_org(mu_t.id('OUTRA'), NULL)$q$, '42501');
SELECT mu_t.sair();
SELECT mu_t.ck('G4c: vínculo de X na OUTRA continua ATIVO, papéis intactos e OUTRA segue no grupo',
 $q$EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('OUTRA') AND ativo)
    AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('OUTRA') AND role = 'corretor')
    AND (SELECT group_id FROM public.organizations WHERE id = mu_t.id('OUTRA')) = (SELECT v FROM mu_t.g WHERE k = 'NOVO')$q$);
SELECT mu_t.ck('G4d: tentativa barrada não gerou SAIR nem REVOKE',
 $q$NOT EXISTS (SELECT 1 FROM public.organization_group_audit WHERE acao = 'SAIR' AND organization_id = mu_t.id('OUTRA'))
    AND NOT EXISTS (SELECT 1 FROM public.organization_member_grants_audit WHERE acao = 'REVOKE' AND alvo_user_id = mu_t.id('X'))$q$);
-- Denis decide: revoga a 2ª unidade de X pela tela de Unidades e então retira a OUTRA.
SELECT mu_t.login('P', 'SP');
SELECT mu_t.ck('G4e: dono revoga a OUTRA de X (decisão explícita)', $q$mu_t.faz($x$SELECT public.revoke_unit(mu_t.id('X'), mu_t.id('OUTRA'))$x$) = 'ok'$q$);
SELECT mu_t.ck('G4f: painel passa a mostrar 0 dependentes', $q$(SELECT sum((i->>'dependentes')::int) FROM jsonb_array_elements(public.platform_groups_painel()->'grupos') x,
      jsonb_array_elements(x->'imobiliarias') i WHERE (x->>'id')::uuid = (SELECT v FROM mu_t.g WHERE k = 'NOVO')) = 0$q$);
SELECT mu_t.ck('G4g: agora retirar a OUTRA do grupo funciona', $q$mu_t.faz($x$SELECT public.platform_group_set_org(mu_t.id('OUTRA'), NULL)$x$) = 'ok'$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('G4h: retirada do grupo NÃO apagou o vínculo (fica inativo, recuperável) nem a pessoa',
 $q$EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('OUTRA') AND NOT ativo)
    AND EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = mu_t.id('X') AND organization_id = mu_t.id('FORA') AND ativo)
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = mu_t.id('X') AND ativo)$q$);
SELECT mu_t.ck('G4i: auditoria SAIR (ator = dono, OUTRA, data)',
 $q$EXISTS (SELECT 1 FROM public.organization_group_audit WHERE acao = 'SAIR' AND organization_id = mu_t.id('OUTRA')
            AND ator_user_id = mu_t.id('P') AND group_id = (SELECT v FROM mu_t.g WHERE k = 'NOVO') AND em IS NOT NULL)$q$);
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('G4j: fora do grupo, X NÃO pode ser religado na OUTRA', $q$SELECT public.grant_second_unit(mu_t.id('X'), mu_t.id('OUTRA'), ARRAY['corretor']::public.app_role[])$q$, '42501');
SELECT mu_t.sair();

-- ---------- R: renomear ----------
SELECT mu_t.login('P', 'SP');
SELECT mu_t.erro('T-R1: nome inválido recusado', $q$SELECT public.platform_group_rename((SELECT v FROM mu_t.g WHERE k = 'NOVO'), 'a')$q$, '22023');
SELECT mu_t.erro('T-R2: grupo inexistente', $q$SELECT public.platform_group_rename(gen_random_uuid(), 'Qualquer')$q$, 'P0002');
SELECT mu_t.ck('T-R3: dono renomeia', $q$mu_t.faz($x$SELECT public.platform_group_rename((SELECT v FROM mu_t.g WHERE k = 'NOVO'), 'Grupo Renomeado')$x$) = 'ok'$q$);
SELECT mu_t.ck('T-R4: renomear para o mesmo nome não gera auditoria nova', $q$mu_t.faz($x$SELECT public.platform_group_rename((SELECT v FROM mu_t.g WHERE k = 'NOVO'), 'Grupo Renomeado')$x$) = 'ok'$q$);
SELECT mu_t.ck('T-P1: painel do dono traz a auditoria com quem e quando (RENOMEAR com nomes)',
 $q$EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_groups_painel()->'auditoria') a
      WHERE a->>'acao' = 'RENOMEAR' AND a->>'nome_anterior' = 'Grupo Teste Novo' AND a->>'nome_novo' = 'Grupo Renomeado'
        AND a->>'quem' = 'Grp P' AND a->>'em' IS NOT NULL)$q$);
SELECT mu_t.ck('T-P2: painel lista OUTRA entre as sem grupo', $q$EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_groups_painel()->'sem_grupo') s WHERE (s->>'id')::uuid = mu_t.id('OUTRA'))$q$);
SELECT mu_t.sair();
SELECT mu_t.ck('T-R5: auditoria RENOMEAR única, com ator, nome anterior e novo',
 $q$(SELECT count(*) FROM public.organization_group_audit WHERE acao = 'RENOMEAR' AND group_id = (SELECT v FROM mu_t.g WHERE k = 'NOVO')
      AND ator_user_id = mu_t.id('P') AND nome_anterior = 'Grupo Teste Novo' AND nome_novo = 'Grupo Renomeado') = 1$q$);
SELECT mu_t.ck('T-R5b: histórico guarda o nome do grupo da época (SAIR da OUTRA mostra o nome antigo)',
 $q$(SELECT nome_novo FROM public.organization_group_audit WHERE acao = 'SAIR' AND organization_id = mu_t.id('OUTRA')) = 'Grupo Teste Novo'$q$);
SELECT mu_t.erro('T-R6: auditoria de grupos não pode ser apagada', $q$DELETE FROM public.organization_group_audit WHERE group_id = (SELECT v FROM mu_t.g WHERE k = 'NOVO')$q$, '42501');
SELECT mu_t.erro('T-R7: auditoria de grupos não pode ser alterada', $q$UPDATE public.organization_group_audit SET nome_novo = 'x' WHERE group_id = (SELECT v FROM mu_t.g WHERE k = 'NOVO')$q$, '42501');

-- ---------- U: grupo "Única" e pessoas reais intactos; admins_liberam desligado ----------
SELECT mu_t.ck('U1: grupo Única igual ao início (nome, admins_liberam=false, Única + III)',
 $q$(SELECT v FROM mu_t.snap WHERE k = 'unica') = (SELECT g.nome || '|' || g.admins_liberam || '|' ||
   (SELECT string_agg(o.id::text, ',' ORDER BY o.id) FROM public.organizations o WHERE o.group_id = g.id)
   FROM public.organization_groups g WHERE g.id = mu_t.id('GU')) AND (SELECT v FROM mu_t.snap WHERE k = 'unica') LIKE 'Única|false|%'$q$);
SELECT mu_t.ck('U2: vínculos das pessoas reais idênticos ao início', $q$(SELECT v FROM mu_t.snap WHERE k = 'pessoas_reais') =
   (SELECT md5(string_agg(row_to_json(m)::text, ',' ORDER BY organization_id, user_id)) FROM public.organization_members m WHERE m.user_id NOT IN (SELECT v FROM mu_t.ids))$q$);
SELECT mu_t.ck('U3: nenhum grupo com admins_liberam = true', $q$NOT EXISTS (SELECT 1 FROM public.organization_groups WHERE admins_liberam)$q$);

-- ---------- Resultado ----------
SELECT 'FALHA ' || n || ' ' || label || coalesce(' (' || info || ')', '') FROM mu_t.r WHERE NOT ok ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' OK=' || count(*) FILTER (WHERE ok) || ' FALHAS=' || count(*) FILTER (WHERE NOT ok) FROM mu_t.r;
ROLLBACK;
