-- t_15752e22 (F4a C2S chave por imobiliária). Suíte do kit da fábrica: rode SÓ pelo runner-sql.sh (ver run.sh ao lado).
-- Laboratório: clone de ESTRUTURA do public, sem dado real. Valores de chave SINTÉTICOS e obviamente falsos.
-- Ordem no runner: antes.sql → F1 → migration → rollback → volta.sql → migration de novo → esta suíte.
-- Saída: só rótulo + ok/FALHA + TOTAL. Nenhuma linha de tabela, nome, telefone, e-mail ou chave.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.id(k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('c2schave:' || k)::uuid $$;
CREATE FUNCTION pg_temp.as_user(k text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u uuid := CASE WHEN k IS NULL THEN NULL ELSE pg_temp.id(k) END;
        papel text := CASE WHEN k IS NULL THEN 'anon' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('mt.ctx', '', true), set_config('mt.ctx_m', '', true),
          set_config('request.jwt.claim.sub', coalesce(u::text, ''), true),
          set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', u, 'role', papel))::text, true);
  EXECUTE format('SET LOCAL ROLE %I', papel);
END $$;
CREATE FUNCTION pg_temp.como_servico() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
END $$;
CREATE FUNCTION pg_temp.sair() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('mt.ctx', '', true), set_config('mt.ctx_m', '', true),
          set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;

INSERT INTO r SELECT ok, caso FROM ensaio;

-- ------------------------------------------------------------------ montagem (fictícia)
\set tok_a 'tokChaveAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
\set tok_b 'tokChaveBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
\set tok_u 'tokChaveUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUU'
\set chave_a 'CHAVE-FALSA-SINTETICA-ORG-A-0001'
\set chave_a2 'CHAVE-FALSA-SINTETICA-ORG-A-0002'
\set chave_b 'CHAVE-FALSA-SINTETICA-ORG-B-0001'
CREATE TEMP TABLE atores(k text PRIMARY KEY, org text, papel public.app_role, nome text);
INSERT INTO atores VALUES
  ('admin_a', 'a', 'admin', 'Admin A'), ('gestor_a', 'a', 'gestor', 'Gestor A'), ('tl_a', 'a', 'team_leader', 'Lider A'),
  ('c1', 'a', 'corretor', 'Corretor Um'), ('admin_b', 'b', 'admin', 'Admin B'), ('admin_u', 'u', 'admin', 'Admin U');
GRANT SELECT ON atores TO PUBLIC;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, email) SELECT pg_temp.id(k), k || '@exemplo.invalid' FROM atores;
INSERT INTO public.profiles(id, organization_id, ativo, nome, email)
  SELECT pg_temp.id(k), pg_temp.id(org), true, nome, k || '@exemplo.invalid' FROM atores;
INSERT INTO public.organization_members(organization_id, user_id, ativo) SELECT pg_temp.id(org), pg_temp.id(k), true FROM atores;
INSERT INTO public.user_roles(organization_id, user_id, role) SELECT pg_temp.id(org), pg_temp.id(k), papel FROM atores;
SET LOCAL session_replication_role = origin;

-- ------------------------------------------------------------------ migração dos dados existentes
SELECT pg_temp.ok((SELECT c2s_chave_servidor FROM public.lead_config WHERE organization_id = pg_temp.id('u'))
  AND NOT (SELECT c2s_chave_servidor FROM public.lead_config WHERE organization_id = pg_temp.id('a'))
  AND NOT (SELECT c2s_chave_servidor FROM public.lead_config WHERE organization_id = pg_temp.id('b')),
  'migração: só quem já buscava com a chave do servidor é marcado');

-- ------------------------------------------------------------------ gravar / trocar / remover (só admin via ator validado)
SELECT pg_temp.como_servico();
SELECT public.lead_c2s_chave_gravar(pg_temp.id('a'), pg_temp.id('admin_a'), :'chave_a');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT c2s_api_secret_id IS NOT NULL AND c2s_api_set_at IS NOT NULL AND c2s_api_set_por = pg_temp.id('admin_a')
                     AND c2s_busca_api FROM public.lead_config WHERE organization_id = pg_temp.id('a')), 'gravar: admin grava e fica configurada');
SELECT pg_temp.ok((SELECT s.decrypted_secret = :'chave_a' FROM public.lead_config c JOIN vault.decrypted_secrets s ON s.id = c.c2s_api_secret_id
                    WHERE c.organization_id = pg_temp.id('a')), 'gravar: valor decifrado no Vault confere');
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_config WHERE to_jsonb(lead_config)::text LIKE '%CHAVE-FALSA%') = 0,
  'gravar: valor nunca aparece em texto aberto na tabela lead_config');
SELECT pg_temp.como_servico();
SELECT public.lead_c2s_chave_gravar(pg_temp.id('a'), pg_temp.id('admin_a'), :'chave_a2');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT s.decrypted_secret = :'chave_a2' FROM public.lead_config c JOIN vault.decrypted_secrets s ON s.id = c.c2s_api_secret_id
                    WHERE c.organization_id = pg_temp.id('a'))
  AND (SELECT count(*) FROM vault.secrets WHERE name = 'c2s_api_' || pg_temp.id('a')::text) = 1, 'trocar: mesmo segredo atualizado, sem duplicar no Vault');
SELECT pg_temp.como_servico();
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('gestor_a'), :'chave_a')) = '42501',
  'gravar: gestor como ator recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('tl_a'), :'chave_a')) = '42501',
  'gravar: team leader como ator recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('c1'), :'chave_a')) = '42501',
  'gravar: corretor como ator recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('admin_b'), :'chave_b')) = '42501',
  'gravar: admin de outra imobiliária não grava na A');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, NULL, %L)', pg_temp.id('a'), :'chave_a')) = '42501',
  'gravar: sem ator recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('admin_a'), 'curta')) = '22023'
  AND pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('admin_a'), 'com espaco no meio da chave 123')) = '22023',
  'gravar: valor curto ou com espaço é recusado (22023)');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT s.decrypted_secret = :'chave_a2' FROM public.lead_config c JOIN vault.decrypted_secrets s ON s.id = c.c2s_api_secret_id
                    WHERE c.organization_id = pg_temp.id('a')), 'gravar: negados não mudam a chave nem auditam');

SELECT pg_temp.como_servico();
SELECT public.lead_c2s_chave_gravar(pg_temp.id('b'), pg_temp.id('admin_b'), :'chave_b');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.id = c.c2s_api_secret_id) = :'chave_b'
                     AND c.c2s_api_secret_id IS DISTINCT FROM (SELECT c2s_api_secret_id FROM public.lead_config WHERE organization_id = pg_temp.id('a'))
                   FROM public.lead_config c WHERE c.organization_id = pg_temp.id('b')), 'gravar: org B guarda a própria chave, em segredo separado');

-- ------------------------------------------------------------------ status sem valor, painel
SELECT pg_temp.como_servico();
CREATE TEMP TABLE st AS SELECT public.lead_c2s_chave_status(pg_temp.id('a')) AS j;
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT (j->>'configurada')::boolean AND j->>'por' = 'Admin A' AND j->>'em' IS NOT NULL FROM st), 'status: devolve configurada, quando e quem (nome)');
SELECT pg_temp.ok((SELECT j::text NOT LIKE '%CHAVE-FALSA%' AND NOT (j ? 'chave') AND NOT (j ? 'valor') AND NOT (j ? 'secret_id') FROM st), 'status: nunca traz o valor nem o id do segredo');
SELECT pg_temp.ok((SELECT NOT (public.lead_c2s_chave_status(pg_temp.id('u'))->>'configurada')::boolean), 'status: org sem chave própria aparece como não configurada');
SELECT pg_temp.as_user('admin_a');
CREATE TEMP TABLE pn AS SELECT public.lead_origens_painel() AS j;
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT (j->>'c2s_chave_configurada')::boolean AND j->>'c2s_chave_por' = 'Admin A' AND j::text NOT LIKE '%CHAVE-FALSA%' FROM pn),
  'painel: admin vê status da chave, sem o valor');
SELECT pg_temp.as_user('admin_b');
CREATE TEMP TABLE pn_b AS SELECT public.lead_origens_painel() AS j;
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT (j->>'c2s_chave_configurada')::boolean AND j->>'c2s_chave_por' = 'Admin B' FROM pn_b),
  'painel: admin da B vê só a chave da B (outra imobiliária)');
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_origens_painel()') IS NOT NULL, 'painel: sem login não abre');

-- ------------------------------------------------------------------ obter (só service_role) e escolha da fonte
SELECT pg_temp.como_servico();
CREATE TEMP TABLE ob AS SELECT 'a' AS k, public.lead_c2s_chave_obter(:'tok_a') AS j
  UNION ALL SELECT 'b', public.lead_c2s_chave_obter(:'tok_b')
  UNION ALL SELECT 'u', public.lead_c2s_chave_obter(:'tok_u')
  UNION ALL SELECT 'zero', public.lead_c2s_chave_obter('tokDesconhecidoDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD')
  UNION ALL SELECT 'ruim', public.lead_c2s_chave_obter('curto');
GRANT SELECT ON ob TO PUBLIC;
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT j->>'fonte' = 'propria' AND j->>'chave' = :'chave_a2' FROM ob WHERE k = 'a'), 'obter: token da A devolve a chave da A');
SELECT pg_temp.ok((SELECT j->>'fonte' = 'propria' AND j->>'chave' = :'chave_b' FROM ob WHERE k = 'b'), 'obter: token da B devolve a chave da B, nunca a da A');
SELECT pg_temp.ok((SELECT j->>'fonte' = 'servidor' AND NOT (j ? 'chave') FROM ob WHERE k = 'u'), 'obter: org que já usava a chave do servidor, sem chave própria → fonte servidor (Única inalterada)');
SELECT pg_temp.ok((SELECT j->>'fonte' = 'nenhuma' FROM ob WHERE k = 'zero') AND (SELECT j->>'fonte' = 'nenhuma' FROM ob WHERE k = 'ruim'),
  'obter: token desconhecido ou malformado → nenhuma');
-- org sem nada: remove a chave da B → B nunca usa a global nem a chave da A
SELECT pg_temp.como_servico();
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_remover(%L, %L)', pg_temp.id('b'), pg_temp.id('admin_a'))) = '42501',
  'remover: admin de outra imobiliária não remove a chave da B');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_remover(%L, %L)', pg_temp.id('a'), pg_temp.id('gestor_a'))) = '42501',
  'remover: gestor como ator recebe 42501');
SELECT pg_temp.ok((SELECT s.decrypted_secret = :'chave_b' FROM public.lead_config c JOIN vault.decrypted_secrets s ON s.id = c.c2s_api_secret_id
                    WHERE c.organization_id = pg_temp.id('b')), 'remover: negado não apagou nada');
CREATE TEMP TABLE rm AS SELECT public.lead_c2s_chave_remover(pg_temp.id('b'), pg_temp.id('admin_b')) AS removeu,
  public.lead_c2s_chave_remover(pg_temp.id('b'), pg_temp.id('admin_b')) AS removeu_de_novo;
CREATE TEMP TABLE ob2 AS SELECT public.lead_c2s_chave_obter(:'tok_b') AS j;
GRANT SELECT ON rm, ob2 TO PUBLIC;
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT removeu AND NOT removeu_de_novo FROM rm)
  AND (SELECT c2s_api_secret_id IS NULL AND c2s_api_set_at IS NULL AND NOT c2s_busca_api FROM public.lead_config WHERE organization_id = pg_temp.id('b'))
  AND (SELECT count(*) FROM vault.secrets WHERE name = 'c2s_api_' || pg_temp.id('b')::text) = 0, 'remover: apaga do Vault, zera colunas, repetir é inofensivo');
SELECT pg_temp.ok((SELECT j->>'fonte' = 'nenhuma' AND NOT (j ? 'chave') FROM ob2), 'obter: org sem chave própria e sem marca do servidor → nenhuma (nunca a global nem a da A)');

-- ------------------------------------------------------------------ acesso: authenticated e anon negados
SELECT pg_temp.as_user('admin_a');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_obter(%L)', :'tok_a')) = '42501', 'obter: admin autenticado recebe 42501 (só service_role)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('admin_a'), :'chave_a')) = '42501', 'gravar: admin autenticado não chama a RPC direto (42501)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_status(%L)', pg_temp.id('a'))) = '42501', 'status: authenticated recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_da_org(%L, %L)', pg_temp.id('a'), pg_temp.id('admin_a'))) = '42501', 'chave_da_org: authenticated recebe 42501');
SELECT pg_temp.ok(pg_temp.err('SELECT c2s_api_secret_id FROM public.lead_config') = '42501', 'tabela: authenticated não lê o id do segredo (42501)');
SELECT pg_temp.ok(pg_temp.err('SELECT * FROM public.lead_c2s_chave_log') = '42501', 'auditoria: authenticated não lê (42501)');
SELECT pg_temp.ok(pg_temp.err('SELECT decrypted_secret FROM vault.decrypted_secrets') IS NOT NULL, 'vault: authenticated não lê segredos decifrados');
SELECT pg_temp.sair();
SELECT pg_temp.as_user(NULL);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_obter(%L)', :'tok_a')) = '42501', 'obter: sem login (anon) recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('admin_a'), :'chave_a')) = '42501', 'gravar: sem login (anon) recebe 42501');
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_c2s_chave_autorizar()') = '42501', 'autorizar: sem login recebe 42501');
SELECT pg_temp.sair();

-- ------------------------------------------------------------------ autorizar (JWT): matriz por papel e organização
CREATE TEMP TABLE matriz(papel text, k text, esperado uuid);
INSERT INTO matriz VALUES
  ('admin', 'admin_a', pg_temp.id('a')), ('gestor', 'gestor_a', NULL), ('team leader', 'tl_a', NULL), ('corretor', 'c1', NULL),
  ('admin de outra imobiliária (B)', 'admin_b', pg_temp.id('b'));
DO $m$ DECLARE l record; v uuid; e text; BEGIN
  FOR l IN SELECT * FROM matriz LOOP
    PERFORM pg_temp.as_user(l.k);
    e := NULL; v := NULL;
    BEGIN v := public.lead_c2s_chave_autorizar(); EXCEPTION WHEN insufficient_privilege THEN e := '42501'; END;
    PERFORM pg_temp.sair();
    IF l.esperado IS NULL THEN
      PERFORM pg_temp.ok(e = '42501' AND v IS NULL, 'autorizar: ' || l.papel || ' recebe 42501');
    ELSE
      PERFORM pg_temp.ok(e IS NULL AND v = l.esperado, 'autorizar: ' || l.papel || ' recebe a própria imobiliária');
    END IF;
  END LOOP;
END $m$;

-- ------------------------------------------------------------------ link e assinatura (RPCs da server function)
SELECT pg_temp.como_servico();
SELECT public.lead_c2s_token_definir(pg_temp.id('a'), pg_temp.id('admin_a'), encode(extensions.digest('tokNovoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'sha256'), 'hex'));
SELECT public.lead_c2s_assinatura_registrar(pg_temp.id('a'), pg_temp.id('admin_a'), ARRAY['on_create_lead', 'on_update_lead', 'on_close_lead'], 'ok');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_token_definir(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('gestor_a'), repeat('a', 64))) = '42501',
  'link: gestor como ator recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_assinatura_registrar(%L, %L, %L, %L)', pg_temp.id('a'), pg_temp.id('admin_a'), '{on_xxx}', 'ok')) = '22023',
  'assinatura: ação desconhecida recusada (22023)');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT c2s_token_hash = encode(extensions.digest('tokNovoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'sha256'), 'hex')
                     AND c2s_assinaturas = ARRAY['on_create_lead', 'on_update_lead', 'on_close_lead'] AND c2s_assinado_em IS NOT NULL
                   FROM public.lead_config WHERE organization_id = pg_temp.id('a')), 'link: grava só o hash novo e as ações assinadas');
SELECT pg_temp.como_servico();
SELECT public.lead_c2s_assinatura_registrar(pg_temp.id('a'), pg_temp.id('admin_a'), '{}', 'chave_invalida');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT c2s_api_invalida FROM public.lead_config WHERE organization_id = pg_temp.id('a'))
  AND (SELECT (public.lead_c2s_chave_status(pg_temp.id('a')))->>'chave_invalida' = 'true'), 'assinatura: chave recusada pelo C2S marca chave_invalida');

-- ------------------------------------------------------------------ auditoria sem valor
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_c2s_chave_log WHERE organization_id = pg_temp.id('a') AND acao IN ('gravada', 'trocada')) = 2
  AND (SELECT count(*) FROM public.lead_c2s_chave_log WHERE organization_id = pg_temp.id('b') AND acao = 'removida' AND user_id = pg_temp.id('admin_b')) = 1,
  'auditoria: grava quem, quando e o quê (gravada/trocada/removida)');
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_c2s_chave_log WHERE to_jsonb(lead_c2s_chave_log)::text LIKE '%CHAVE-FALSA%') = 0
  AND (SELECT count(*) FROM public.lead_c2s_chave_log WHERE to_jsonb(lead_c2s_chave_log)::text LIKE '%tokNovo%') = 0, 'auditoria: nunca guarda a chave nem o link');
SELECT pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.lead_c2s_chave_log'::regclass)
  AND NOT has_table_privilege('authenticated', 'public.lead_c2s_chave_log', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.lead_c2s_chave_log', 'SELECT'), 'auditoria: RLS ligada e só service_role');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'lead\_c2s\_chave\_%'
    AND p.proname <> 'lead_c2s_chave_autorizar' AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))),
  'acesso: nenhuma RPC da chave (fora autorizar) executável por authenticated/anon');

-- ------------------------------------------------------------------ Única inalterada: a F1 segue recebendo igual
SELECT pg_temp.ok((SELECT j->>'fonte' = 'servidor' FROM ob WHERE k = 'u')
  AND (SELECT c2s_busca_api AND c2s_chave_servidor AND c2s_api_secret_id IS NULL FROM public.lead_config WHERE organization_id = pg_temp.id('u')),
  'Única: segue com busca pela API e a chave do servidor, sem chave própria');

-- ------------------------------------------------------------------ t_2666f43c: super admin da PLATAFORMA em qualquer imobiliária
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, email) VALUES (pg_temp.id('plataforma'), 'plataforma@exemplo.invalid');
INSERT INTO public.profiles(id, organization_id, ativo, nome, email) VALUES (pg_temp.id('plataforma'), pg_temp.id('u'), true, 'Plataforma', 'plataforma@exemplo.invalid');
INSERT INTO public.platform_admins(user_id) VALUES (pg_temp.id('plataforma'));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.como_servico();
SELECT public.lead_c2s_chave_gravar(pg_temp.id('b'), pg_temp.id('plataforma'), :'chave_b');
SELECT public.lead_c2s_token_definir(pg_temp.id('b'), pg_temp.id('plataforma'), repeat('b', 64));
SELECT public.lead_c2s_assinatura_registrar(pg_temp.id('b'), pg_temp.id('plataforma'), ARRAY['on_create_lead'], 'ok');
SELECT pg_temp.ok((SELECT length(public.lead_c2s_chave_da_org(pg_temp.id('b'), pg_temp.id('plataforma'))) > 0), 'plataforma: super admin lê a chave da org para assinar');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('a'), pg_temp.id('plataforma'), :'chave_a')) IS NULL, 'plataforma: super admin grava em qualquer imobiliária (A, sem papel nela)');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT c2s_api_secret_id IS NOT NULL AND c2s_api_set_por = pg_temp.id('plataforma') AND c2s_busca_api FROM public.lead_config WHERE organization_id = pg_temp.id('b'))
  AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = pg_temp.id('plataforma')), 'plataforma: gravou na B sem ter papel na B (nem em lugar nenhum)');
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_c2s_chave_log WHERE user_id = pg_temp.id('plataforma') AND organization_id = pg_temp.id('b') AND acao IN ('gravada', 'link_gerado', 'assinatura_ok')) = 3,
  'plataforma: auditoria registra o ator real (gravada, link e assinatura)');
SELECT pg_temp.como_servico();
SELECT pg_temp.ok(public.lead_c2s_chave_remover(pg_temp.id('b'), pg_temp.id('plataforma')), 'plataforma: super admin remove a chave');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', md5('org-inexistente')::uuid, pg_temp.id('plataforma'), :'chave_a')) = '42501', 'plataforma: organização inexistente recebe 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('b'), pg_temp.id('admin_a'), :'chave_b')) = '42501', 'plataforma: admin comum de outra imobiliária segue com 42501');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_remover(%L, %L)', pg_temp.id('b'), pg_temp.id('c1'))) = '42501', 'plataforma: corretor segue com 42501 (remover)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_token_definir(%L, %L, %L)', pg_temp.id('b'), pg_temp.id('c1'), repeat('c', 64))) = '42501', 'plataforma: corretor segue com 42501 (link)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('b'), pg_temp.id('plataforma'), 'curta')) = '22023', 'plataforma: validação do valor continua valendo (22023)');
SELECT pg_temp.sair();
SELECT pg_temp.as_user('plataforma');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.lead_c2s_chave_gravar(%L, %L, %L)', pg_temp.id('b'), pg_temp.id('plataforma'), :'chave_b')) = '42501', 'plataforma: RPC segue fechada ao navegador (authenticated 42501)');
SELECT pg_temp.sair();

-- Relatório (não mude).
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
