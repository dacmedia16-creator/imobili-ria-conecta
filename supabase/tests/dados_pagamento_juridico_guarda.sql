-- Guarda da suíte dados-pagamento-juridico (cartão t_419563a9, spec t_e86e5e32 §8.1). Roda ANTES da migration,
-- pelo runner do kit, dentro da transação DESFEITA. Monta dados 100% fictícios (2 imobiliárias, ids fixos) e grava o
-- BASELINE da definição vigente (policies das duas tabelas, RPC venda_dados_pagamento e salvar_dados_pagamento_venda).
-- Não imprime nada (o runner só aceita linhas do protocolo).
--
-- Fixtures:
--   org A: admin, super_admin, financeiro, juridico, gestor, tl (team_leader), dono (corretor), outro (corretor),
--          sem_cad (corretor sem cadastro bancário), jur_inativo (juridico com perfil inativo).
--   org B: admin_b, juridico_b.
--   Cadastro bancário (corretor_dados_pagamento) para todos, menos sem_cad. Valores sintéticos distinguíveis por pessoa.
--   Venda A1 (contrato_assinado): captador=dono, vendedor=outro, líder captador=gestor, líder vendedor=tl.
--     Cópia por venda (sale_dados_pagamento) para os 4, com valores DIFERENTES do cadastro (prefixo V).
--   Venda A2 (rascunho): mesma equipe; cópia por venda para dono e outro.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
-- Executa e devolve só o SQLSTATE (NULL = passou). Nunca a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Executa e devolve 'n=<linhas afetadas>' ou 'e=<SQLSTATE>'.
CREATE FUNCTION pg_temp.linhas(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c bigint;
BEGIN EXECUTE _sql; GET DIAGNOSTICS c = ROW_COUNT; RETURN 'n=' || c;
EXCEPTION WHEN others THEN RETURN 'e=' || SQLSTATE; END $$;
-- Valor escalar de uma consulta (ou 'e=<SQLSTATE>').
CREATE FUNCTION pg_temp.v(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN EXECUTE _sql INTO s; RETURN s; EXCEPTION WHEN others THEN RETURN 'e=' || SQLSTATE; END $$;
-- Age como usuário logado (uid) ou anônimo (uid NULL => papel anon, sem sub). Limpa o cache de contexto da org.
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
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.linhas(text), pg_temp.v(text)
  TO authenticated, anon;

-- ---------- Pessoas e vendas fictícias ----------
CREATE TEMP TABLE u(k text PRIMARY KEY, uid uuid, org text, papel text, ativo bool, i int);
INSERT INTO u VALUES
  ('admin',       'a4190000-0000-4000-8000-000000000001', 'A', 'admin',       true,  1),
  ('super_admin', 'a4190000-0000-4000-8000-000000000002', 'A', 'super_admin', true,  2),
  ('financeiro',  'a4190000-0000-4000-8000-000000000003', 'A', 'financeiro',  true,  3),
  ('juridico',    'a4190000-0000-4000-8000-000000000004', 'A', 'juridico',    true,  4),
  ('gestor',      'a4190000-0000-4000-8000-000000000005', 'A', 'gestor',      true,  5),
  ('tl',          'a4190000-0000-4000-8000-000000000006', 'A', 'team_leader', true,  6),
  ('dono',        'a4190000-0000-4000-8000-000000000007', 'A', 'corretor',    true,  7),
  ('outro',       'a4190000-0000-4000-8000-000000000008', 'A', 'corretor',    true,  8),
  ('sem_cad',     'a4190000-0000-4000-8000-000000000009', 'A', 'corretor',    true,  9),
  ('jur_inativo', 'a4190000-0000-4000-8000-00000000000a', 'A', 'juridico',    false, 10),
  ('admin_b',     'b4190000-0000-4000-8000-000000000001', 'B', 'admin',       true,  11),
  ('juridico_b',  'b4190000-0000-4000-8000-000000000002', 'B', 'juridico',    true,  12);
CREATE TEMP TABLE ids(k text PRIMARY KEY, id uuid);
INSERT INTO ids VALUES
  ('A',  'a4190000-0000-4000-8000-0000000000a0'), ('B',  'b4190000-0000-4000-8000-0000000000b0'),
  ('A1', 'a4190000-0000-4000-8000-0000000000c1'), ('A2', 'a4190000-0000-4000-8000-0000000000c2');
GRANT SELECT ON u, ids TO authenticated, anon;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT coalesce((SELECT uid FROM u WHERE k = _k), (SELECT id FROM ids WHERE k = _k)) $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(text), pg_temp.as_user(uuid) TO authenticated, anon;

SET LOCAL session_replication_role = replica;   -- sem gatilhos de aviso/transição nas inserções de montagem
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.id('A'), 'teste-t419-a', 'Imobiliaria Ficticia T419 A', 'ativa'),
  (pg_temp.id('B'), 'teste-t419-b', 'Imobiliaria Ficticia T419 B', 'ativa');
INSERT INTO auth.users (id) SELECT uid FROM u;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT uid, 'Pessoa Ficticia T419 ' || k, 't419-' || replace(k, '_', '-') || '@exemplo.test', ativo, pg_temp.id(org) FROM u;
INSERT INTO public.organization_members (organization_id, user_id, ativo) SELECT pg_temp.id(org), uid, true FROM u;
INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT uid, papel::public.app_role, pg_temp.id(org) FROM u;
-- Cadastro bancário (prefixo C), todos menos sem_cad.
INSERT INTO public.corretor_dados_pagamento (organization_id, user_id, recebe_pela_imobiliaria, titular, documento,
    tipo_conta, banco, agencia, conta, pix_tipo, pix_chave)
  SELECT pg_temp.id(org), uid, false, 'Titular Ficticio ' || i, '9990000' || lpad(i::text, 4, '0'),
         'corrente', 'Banco Ficticio', '7' || lpad(i::text, 4, '0'), 'C' || lpad(i::text, 6, '0') || '-1',
         'email', 'pix-cad-' || i || '@exemplo.test'
    FROM u WHERE k <> 'sem_cad';
-- Vendas: A1 liberada ao jurídico, A2 em rascunho.
INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_vendedor_id,
                          lider_captador_id, lider_vendedor_id, status)
  SELECT pg_temp.id(s), pg_temp.id('A'), pg_temp.id('dono'), pg_temp.id('dono'), pg_temp.id('outro'),
         pg_temp.id('gestor'), pg_temp.id('tl'), st::public.sale_status
    FROM (VALUES ('A1', 'contrato_assinado'), ('A2', 'rascunho')) v(s, st);
-- Cópia por venda (prefixo V; diferente do cadastro).
INSERT INTO public.sale_dados_pagamento (organization_id, sale_id, user_id, modo, titular, documento, tipo_conta,
    banco, agencia, conta, pix_tipo, pix_chave, preenchido_por, preenchido_em)
  SELECT pg_temp.id('A'), pg_temp.id(s), u.uid, 'conta_propria', 'Titular Venda ' || u.i, '8880000' || lpad(u.i::text, 4, '0'),
         'poupanca', 'Banco Venda', '6' || lpad(u.i::text, 4, '0'), 'V' || lpad(u.i::text, 6, '0') || '-' || right(s, 1),
         'email', 'pix-venda-' || u.i || '-' || lower(s) || '@exemplo.test', u.uid, now()
    FROM u JOIN (VALUES ('A1', 'dono'), ('A1', 'outro'), ('A1', 'gestor'), ('A1', 'tl'), ('A2', 'dono'), ('A2', 'outro')) v(s, k)
      ON v.k = u.k;
SET LOCAL session_replication_role = origin;

-- ---------- Valores esperados (lidos como superusuário, antes da migration) ----------
-- Assinatura do cadastro completo da org A e da cópia completa por venda (md5 sobre os campos sensíveis).
CREATE TEMP TABLE esp AS SELECT
  (SELECT md5(string_agg(user_id || '|' || documento || '|' || agencia || '|' || conta || '|' || pix_chave, ';' ORDER BY user_id))
     FROM public.corretor_dados_pagamento WHERE organization_id = pg_temp.id('A')) AS cdp_a,
  (SELECT count(*) FROM public.corretor_dados_pagamento WHERE organization_id = pg_temp.id('A')) AS cdp_a_n,
  (SELECT md5(string_agg(user_id || '|' || documento || '|' || agencia || '|' || conta || '|' || pix_chave, ';' ORDER BY sale_id, user_id))
     FROM public.sale_dados_pagamento WHERE organization_id = pg_temp.id('A')) AS sdp_a,
  (SELECT md5(string_agg(user_id || '|' || documento || '|' || agencia || '|' || conta || '|' || pix_chave, ';' ORDER BY sale_id, user_id))
     FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A1')) AS sdp_a1;
GRANT SELECT ON esp TO authenticated, anon;
-- Cópia da venda A1 por pessoa (o que a RPC devolve completo).
CREATE TEMP TABLE esp_a1 AS
  SELECT user_id, titular, banco, documento, agencia, conta, pix_chave
    FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A1');
GRANT SELECT ON esp_a1 TO authenticated, anon;

-- ---------- Baseline da definição vigente ----------
-- Fingerprint (md5 com polcmd::text e ORDER BY explícito) por política das duas tabelas.
CREATE TEMP TABLE base_pol AS
  SELECT p.polrelid::regclass::text AS tab, p.polname::text AS nome,
         md5(p.polcmd::text || '|' || p.polpermissive || '|' || p.polroles::text || '|' ||
             coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) AS h
    FROM pg_policy p
   WHERE p.polrelid IN ('public.corretor_dados_pagamento'::regclass, 'public.sale_dados_pagamento'::regclass);
CREATE TEMP TABLE base_fn AS
  SELECT p.oid::regprocedure::text AS f, md5(pg_get_functiondef(p.oid)) AS def, coalesce(p.proacl::text, '') AS acl,
         pg_get_function_result(p.oid) AS res, p.prosecdef, p.provolatile, coalesce(p.proconfig::text, '') AS cfg
    FROM pg_proc p
   WHERE p.oid IN ('public.venda_dados_pagamento(uuid)'::regprocedure,
                   'public.salvar_dados_pagamento_venda(uuid,uuid,text,boolean,jsonb,boolean)'::regprocedure,
                   'public.can_view_sale(uuid,uuid)'::regprocedure);
GRANT SELECT ON base_pol, base_fn TO authenticated, anon;
