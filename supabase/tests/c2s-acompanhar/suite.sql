-- t_0602913e (F1 C2S acompanhar). Suíte do kit da fábrica: rode SÓ pelo runner-sql.sh (ver run.sh ao lado).
-- Laboratório: clone de ESTRUTURA do public (pg_restore --schema-only), sem dado real. Tudo fictício e desfeito.
-- Ordem no runner: antes.sql → migration → rollback → volta.sql → migration de novo → esta suíte.
-- Saída: só rótulo + ok/FALHA + TOTAL. Nenhuma linha de tabela, nome, telefone ou e-mail.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
CREATE FUNCTION pg_temp.id(k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('c2sacomp:' || k)::uuid $$;
CREATE FUNCTION pg_temp.as_user(k text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u uuid := CASE WHEN k IS NULL THEN NULL ELSE pg_temp.id(k) END;
        papel text := CASE WHEN k IS NULL THEN 'anon' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('mt.ctx', '', true), set_config('mt.ctx_m', '', true),
          set_config('request.jwt.claim.sub', coalesce(u::text, ''), true),
          set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', u, 'role', papel))::text, true);
  EXECUTE format('SET LOCAL ROLE %I', papel);
END $$;
CREATE FUNCTION pg_temp.sair() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('mt.ctx', '', true), set_config('mt.ctx_m', '', true),
          set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;

-- Ensaio do rollback (aplica → reverte → aplica), registrado por volta.sql.
INSERT INTO r SELECT ok, caso FROM ensaio;

-- ------------------------------------------------------------------ montagem (fictícia)
\set tok_a 'tokAcompanharAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
\set tok_u 'tokUnicaDesligadaUUUUUUUUUUUUUUUUUUUUUUUUUUUUU'
CREATE TEMP TABLE atores(k text PRIMARY KEY, org text, papel public.app_role, nome text);
INSERT INTO atores VALUES
  ('admin_a', 'a', 'admin', 'Admin A'), ('gestor_a', 'a', 'gestor', 'Gestor A'), ('tl_a', 'a', 'team_leader', 'Lider A'),
  ('c1', 'a', 'corretor', 'Corretor Um'), ('c2', 'a', 'corretor', 'Corretor Dois'),
  ('admin_b', 'b', 'admin', 'Admin B'), ('gestor_b', 'b', 'gestor', 'Gestor B'),
  ('cu', 'u', 'corretor', 'Corretor Unica'), ('admin_u', 'u', 'admin', 'Admin U');
GRANT SELECT ON atores TO PUBLIC;
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations(id, slug, nome, status) SELECT pg_temp.id(o), 'teste-c2s-' || o, 'Teste ' || o, 'ativa'
  FROM unnest('{a,b,u}'::text[]) o;
INSERT INTO auth.users(id, email) SELECT pg_temp.id(k), k || '@exemplo.invalid' FROM atores;
INSERT INTO public.profiles(id, organization_id, ativo, nome, email)
  SELECT pg_temp.id(k), pg_temp.id(org), true, nome, k || '@exemplo.invalid' FROM atores;
INSERT INTO public.organization_members(organization_id, user_id, ativo) SELECT pg_temp.id(org), pg_temp.id(k), true FROM atores;
INSERT INTO public.user_roles(organization_id, user_id, role) SELECT pg_temp.id(org), pg_temp.id(k), papel FROM atores;
INSERT INTO public.organization_modules(organization_id, module, enabled)
  SELECT pg_temp.id(o), 'leads', true FROM unnest('{a,b,u}'::text[]) o;
INSERT INTO public.teams(id, organization_id, lider_id, nome) VALUES (pg_temp.id('time_tl'), pg_temp.id('a'), pg_temp.id('tl_a'), 'Time TL');
INSERT INTO public.team_members(team_id, membro_id, organization_id) VALUES (pg_temp.id('time_tl'), pg_temp.id('c1'), pg_temp.id('a'));
INSERT INTO public.lead_config(organization_id, c2s_token_hash, c2s_desde, c2s_aviso_whats, ia_ativa, aquecer_ativo)
  VALUES (pg_temp.id('a'), encode(extensions.digest(:'tok_a', 'sha256'), 'hex'), '2026-12-01 00:00:00+00', true, false, false),
         (pg_temp.id('u'), encode(extensions.digest(:'tok_u', 'sha256'), 'hex'), '2026-12-01 00:00:00+00', true, false, false),
         (pg_temp.id('b'), NULL, NULL, false, false, false);
INSERT INTO public.lead_motivos_perda(id, organization_id, nome, ativo) VALUES (pg_temp.id('mot_outro'), pg_temp.id('a'), 'Outro', true);
-- Controles da matriz: lead de c1 (próprio) e lead comum sem dono (sem marca do C2S).
INSERT INTO public.leads(id, organization_id, nome, origem, telefone, etapa, funil, responsavel_id, atribuido_em, aceito_em, sem_prazo)
  VALUES (pg_temp.id('l_c1'), pg_temp.id('a'), 'Controle', 'manual', '1100000001', 'novo', 'venda', pg_temp.id('c1'), now(), now(), true),
         (pg_temp.id('l_semdono'), pg_temp.id('a'), 'Controle', 'manual', '1100000002', 'novo', 'venda', NULL, NULL, NULL, true);
SET LOCAL session_replication_role = origin;

-- Payload do C2S no formato real (export da Única, só estrutura). Cliente fictício.
CREATE FUNCTION pg_temp.p(ext text, upd text, seller jsonb, extra jsonb DEFAULT '{}'::jsonb, criado text DEFAULT '2026-12-10T10:00:00Z')
 RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('data', jsonb_build_object('id', ext, 'attributes',
    jsonb_strip_nulls(jsonb_build_object('created_at', criado, 'updated_at', upd,
      'customer', jsonb_build_object('name', 'Cliente Ficticio ' || ext, 'phone', '5515999990001', 'email', 'cli.' || ext || '@exemplo.invalid'),
      'seller', seller,
      'lead_status', jsonb_build_object('id', 1, 'alias', 'under_negotiation', 'name', 'Em negociação'),
      'archive_details', jsonb_build_object('archived', false), 'done_details', jsonb_build_object('done', false))) || extra))
$$;
CREATE FUNCTION pg_temp.s(k text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('id', 'sid-' || k, 'email', k || '@exemplo.invalid', 'name', 'Nome C2S ' || k, 'is_recipient', true) $$;
-- Cada chamada fica num comando próprio e a conferência no comando seguinte: subconsulta direta no MESMO comando
-- usaria a foto do banco anterior à chamada e não enxergaria o que ela gravou.
CREATE TEMP TABLE respostas(n serial, r text);
CREATE FUNCTION pg_temp.rec(tok text, pl jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x text;
BEGIN
  PERFORM pg_temp.sair();
  x := public.lead_c2s_receber(tok, pl)->>'r';
  INSERT INTO respostas(r) VALUES (x);
  RETURN x;
END $$;
CREATE FUNCTION pg_temp.ultima() RETURNS text LANGUAGE sql AS $$ SELECT r FROM respostas ORDER BY n DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.l(ext text) RETURNS public.leads LANGUAGE sql AS $$
  SELECT * FROM public.leads WHERE origem = 'c2s' AND externo_id = ext $$;
CREATE FUNCTION pg_temp.nev(ext text, _tipo text, _nota text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.lead_eventos e JOIN public.leads l ON l.id = e.lead_id
   WHERE l.origem = 'c2s' AND l.externo_id = ext AND e.tipo = _tipo AND e.nota IS NOT DISTINCT FROM _nota $$;

-- Foto do estado (sem ids gerados) para comparar o corpo de produção com o novo, com a chave desligada.
CREATE FUNCTION pg_temp.foto() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat_ws('|',
    (SELECT string_agg((to_jsonb(l) - 'id')::text, ',' ORDER BY l.externo_id, l.nome) FROM public.leads l WHERE l.origem = 'c2s'),
    (SELECT string_agg((to_jsonb(e) - 'id' - 'lead_id')::text || l.externo_id, ',' ORDER BY l.externo_id, e.tipo, e.nota, e.para)
       FROM public.lead_eventos e JOIN public.leads l ON l.id = e.lead_id WHERE l.origem = 'c2s'),
    (SELECT string_agg((to_jsonb(a) - 'id' - 'lead_id')::text, ',' ORDER BY a.evento, a.user_id) FROM public.lead_avisos_corretor a),
    (SELECT string_agg((to_jsonb(n) - 'id')::text, ',' ORDER BY n.user_id, n.titulo) FROM public.notifications n),
    (SELECT string_agg(to_jsonb(g)::text, ',' ORDER BY g.organization_id, g.motivo) FROM public.lead_c2s_ignorados g),
    (SELECT string_agg(to_jsonb(o)::text, ',' ORDER BY o.organization_id, o.origem) FROM public.lead_origens o),
    (SELECT string_agg(to_jsonb(f)::text, ',' ORDER BY f.forma) FROM public.lead_c2s_formato f),
    (SELECT string_agg((to_jsonb(m) - 'id')::text, ',' ORDER BY m.nome) FROM public.lead_motivos_perda m)))
$$;
-- Roda o MESMO evento no corpo de produção (pg_temp.receber_antes) e no novo, cada um numa subtransação desfeita.
CREATE FUNCTION pg_temp.igual_producao(tok text, pl jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE ra jsonb; rb jsonb; fa text; fb text;
BEGIN
  PERFORM pg_temp.sair();
  BEGIN ra := pg_temp.receber_antes(tok, pl); fa := pg_temp.foto(); RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
  BEGIN rb := public.lead_c2s_receber(tok, pl); fb := pg_temp.foto(); RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
  INSERT INTO respostas(r) VALUES (rb->>'r');
  RETURN ra IS NOT NULL AND ra = rb AND fa = fb;
END $$;

-- ================================================================== 1) chave: liga/desliga só admin, auditoria, painel
SELECT pg_temp.as_user('gestor_a');
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(true)') = '42501', 'liga: gestor recebe 42501');
SELECT pg_temp.sair();
SELECT pg_temp.as_user('tl_a');
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(true)') = '42501', 'liga: team leader recebe 42501');
SELECT pg_temp.sair();
SELECT pg_temp.as_user('c1');
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(true)') = '42501', 'liga: corretor recebe 42501');
SELECT pg_temp.sair();
SELECT pg_temp.as_user(NULL);
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(true)') = '42501', 'liga: sem login (anon) recebe 42501');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT NOT c2s_acompanhar AND c2s_acompanhar_por IS NULL FROM public.lead_config WHERE organization_id = pg_temp.id('a'))
                  AND (SELECT count(*) FROM public.lead_c2s_acompanhar_log) = 0, 'liga: negados não mudam nada nem auditam');
CREATE TEMP TABLE acao(k text, cod text);
GRANT ALL ON acao TO PUBLIC;
SELECT pg_temp.as_user('admin_b');
INSERT INTO acao SELECT 'admin_b', pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(true)');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT cod IS NULL FROM acao WHERE k = 'admin_b')
  AND (SELECT NOT c2s_acompanhar FROM public.lead_config WHERE organization_id = pg_temp.id('a'))
  AND (SELECT c2s_acompanhar FROM public.lead_config WHERE organization_id = pg_temp.id('b')),
  'liga: admin de outra imobiliária só mexe na dela');
SELECT pg_temp.as_user('admin_a');
INSERT INTO acao SELECT 'admin_a', pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(false)');
INSERT INTO acao SELECT 'admin_a2', pg_temp.err('SELECT public.lead_c2s_acompanhar_configurar(true)');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT count(*) FROM acao WHERE k IN ('admin_a', 'admin_a2') AND cod IS NULL) = 2
  AND (SELECT c2s_acompanhar AND c2s_acompanhar_por = pg_temp.id('admin_a') AND c2s_acompanhar_em IS NOT NULL
         FROM public.lead_config WHERE organization_id = pg_temp.id('a')), 'liga: admin da imobiliária liga');
SELECT pg_temp.as_user('admin_a');
SELECT pg_temp.ok((public.lead_origens_painel()->>'c2s_acompanhar')::boolean
  AND public.lead_origens_painel()->>'c2s_acompanhar_por' = 'Admin A'
  AND (public.lead_origens_painel()->>'c2s_acompanhar_em') IS NOT NULL
  AND jsonb_array_length(public.lead_origens_painel()->'origens') = 5, 'painel: devolve chave, nome de quem e quando');
SELECT pg_temp.sair();
SELECT pg_temp.as_user('gestor_a');
SELECT pg_temp.ok(pg_temp.err('SELECT public.lead_origens_painel()') = '42501', 'painel: gestor continua sem acesso');
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_c2s_acompanhar_log WHERE organization_id = pg_temp.id('a')) = 2
  AND (SELECT string_agg(ativo::text, ',' ORDER BY id) FROM public.lead_c2s_acompanhar_log WHERE organization_id = pg_temp.id('a')) = 'false,true'
  AND (SELECT bool_and(user_id = pg_temp.id('admin_a') AND em IS NOT NULL) FROM public.lead_c2s_acompanhar_log WHERE organization_id = pg_temp.id('a'))
  AND (SELECT count(*) FROM public.lead_c2s_acompanhar_log WHERE organization_id = pg_temp.id('b')) = 1,
  'liga: auditoria guarda quem, quando e valor de cada mudança');
SELECT pg_temp.as_user('admin_a');
SELECT pg_temp.ok(pg_temp.err('SELECT count(*) FROM public.lead_c2s_acompanhar_log') = '42501'
  AND pg_temp.err('SELECT count(*) FROM public.lead_c2s_formato') = '42501',
  'liga: auditoria e formato recusam leitura direta do admin (42501)');
SELECT pg_temp.sair();
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.lead_c2s_acompanhar_log', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.lead_c2s_formato', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.lead_c2s_formato', 'SELECT')
  AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.lead_c2s_formato'::regclass)
  AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.lead_c2s_acompanhar_log'::regclass),
  'formato e auditoria: RLS ligada e só service_role');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.lead_c2s_atualizar(public.lead_config,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.lead_c2s_acompanhar_configurar(boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.lead_c2s_formato_contar(uuid,jsonb,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.lead_c2s_receber(text,jsonb)', 'EXECUTE'),
  'funções internas só para o servidor');

-- ================================================================== 2) chave DESLIGADA (Única) = corpo de produção
SELECT pg_temp.ok(pg_temp.igual_producao(:'tok_u', pg_temp.p('u-novo', '2026-12-10T11:00:00Z', pg_temp.s('cu'))),
  'desligada: lead novo igual à produção');
SELECT FROM pg_temp.rec(:'tok_u', pg_temp.p('u-exist', '2026-12-10T11:00:00Z', pg_temp.s('cu')));
SELECT pg_temp.ok(pg_temp.igual_producao(:'tok_u', pg_temp.p('u-exist', '2026-12-11T11:00:00Z', pg_temp.s('admin_u'),
                    '{"archive_details":{"archived":true},"lead_status":{"alias":"lost"}}'))
  AND pg_temp.igual_producao(:'tok_u', pg_temp.p('u-exist', '2026-12-11T11:00:00Z', NULL, '{"done_details":{"done":true}}')),
  'desligada: lead existente = duplicado igual à produção (troca, arquivo, ganho ignorados)');
SELECT pg_temp.ok(pg_temp.igual_producao(:'tok_u', pg_temp.p('u-semcad', '2026-12-10T11:00:00Z', pg_temp.s('ninguem'))),
  'desligada: corretor sem cadastro = sem_corretor igual à produção');
SELECT pg_temp.ok(pg_temp.igual_producao(:'tok_u', pg_temp.p('u-vazio', '2026-12-10T11:00:00Z', NULL))
  AND pg_temp.igual_producao(:'tok_u', pg_temp.p('u-vazio2', '2026-12-10T11:00:00Z', '{"id":"","email":"","name":""}')),
  'desligada: seller vazio = sem_corretor igual à produção');
SELECT pg_temp.ok(pg_temp.igual_producao(:'tok_u', pg_temp.p('u-antigo', '2026-12-10T11:00:00Z', pg_temp.s('cu'), '{}', '2026-11-01T10:00:00Z'))
  AND pg_temp.igual_producao(:'tok_u', '{"data":{"id":"u-inv"}}')
  AND pg_temp.igual_producao(:'tok_u', jsonb_set(pg_temp.p('u-sc', '2026-12-10T11:00:00Z', pg_temp.s('cu')), '{data,attributes,customer}', '{}')),
  'desligada: antigo, inválido e sem contato iguais à produção');
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_c2s_formato WHERE organization_id = pg_temp.id('u')) = 0
  AND (SELECT c2s_sem_dono IS NULL AND c2s_atualizado_em IS NULL FROM pg_temp.l('u-exist'))
  AND (SELECT responsavel_id = pg_temp.id('cu') FROM pg_temp.l('u-exist')),
  'desligada: nada novo gravado (formato, marca, ordem)');

-- ================================================================== 4) chave ligada + lead desconhecido
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'ok'
  AND (SELECT responsavel_id = pg_temp.id('c1') AND sem_prazo AND aceito_em IS NOT NULL AND c2s_sem_dono IS NULL
              AND c2s_atualizado_em = '2026-12-10T11:00:00Z' FROM pg_temp.l('a1'))
  AND (SELECT count(*) FROM public.lead_avisos_corretor a WHERE a.lead_id = (pg_temp.l('a1')).id AND a.evento = 'c2s' AND a.user_id = pg_temp.id('c1')) = 1,
  'ligada, lead novo: seller casou entra como hoje');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a-bol', '2026-12-10T11:00:00Z', NULL));
SELECT pg_temp.ok(pg_temp.ultima() = 'ok'
  AND (SELECT responsavel_id IS NULL AND c2s_sem_dono = 'bolsao' AND sem_prazo AND no_banco_desde IS NULL FROM pg_temp.l('a-bol'))
  AND pg_temp.nev('a-bol', 'atribuido', 'C2S: no bolsão') = 1
  AND (SELECT count(*) FROM public.lead_avisos_corretor a WHERE a.lead_id = (pg_temp.l('a-bol')).id) = 0,
  'ligada, lead novo: seller vazio entra no bolsão sem aviso');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a-sc', '2026-12-10T11:00:00Z', pg_temp.s('ninguem')));
SELECT pg_temp.ok(pg_temp.ultima() = 'ok'
  AND (SELECT responsavel_id IS NULL AND c2s_sem_dono = 'sem_cadastro' FROM pg_temp.l('a-sc'))
  AND (SELECT n FROM public.lead_c2s_ignorados WHERE organization_id = pg_temp.id('a')) = 1,
  'ligada, lead novo: corretor sem cadastro entra marcado e é contado');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a-antigo', '2026-12-10T11:00:00Z', NULL, '{}', '2026-11-01T10:00:00Z'));
SELECT pg_temp.ok(pg_temp.ultima() = 'antigo'
  AND pg_temp.l('a-antigo') IS NULL, 'ligada, lead novo: antes de c2s_desde continua antigo');

-- ================================================================== 3) chave ligada + lead já existente
-- a) ordem / idempotência
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-10T11:00:00Z', pg_temp.s('c2')));
SELECT pg_temp.ok(pg_temp.ultima() = 'repetido'
  AND (SELECT responsavel_id = pg_temp.id('c1') FROM pg_temp.l('a1')), 'repetido: mesmo updated_at não muda nada');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-10T12:00:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'sem_mudanca'
  AND (SELECT c2s_atualizado_em = '2026-12-10T12:00:00Z' AND responsavel_id = pg_temp.id('c1') FROM pg_temp.l('a1')),
  'mesmo dono: só avança c2s_atualizado_em');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', NULL, pg_temp.s('c2')));
SELECT pg_temp.ok(pg_temp.ultima() = 'sem_mudanca'
  AND (SELECT responsavel_id = pg_temp.id('c1') AND c2s_atualizado_em = '2026-12-10T12:00:00Z' FROM pg_temp.l('a1')),
  'sem updated_at válido: não muda o dono');
-- e) troca de dono c1 → c2
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-10T13:00:00Z', pg_temp.s('c2')));
SELECT pg_temp.ok(pg_temp.ultima() = 'atualizado'
  AND (SELECT responsavel_id = pg_temp.id('c2') AND sem_prazo AND aceito_em = now() AND atribuido_em = now()
              AND prazo_aceite_ate IS NULL AND no_banco_desde IS NULL AND tentativas_aceite = 1 FROM pg_temp.l('a1'))
  AND (SELECT count(*) FROM public.lead_eventos e WHERE e.lead_id = (pg_temp.l('a1')).id AND e.tipo = 'atribuido'
         AND e.de = pg_temp.id('c1')::text AND e.para = pg_temp.id('c2')::text AND e.nota = 'C2S: transferido no C2S') = 1
  AND (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.id('c2') AND tipo = 'lead') = 1
  AND (SELECT count(*) FROM public.lead_avisos_corretor a WHERE a.lead_id = (pg_temp.l('a1')).id AND a.evento = 'transferencia'
         AND a.user_id = pg_temp.id('c2') AND a.status = 'pendente') = 1,
  'troca de dono: sem prazo, aceito, evento, notificação e aviso transferência');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-10T12:30:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'repetido'
  AND (SELECT responsavel_id = pg_temp.id('c2') AND c2s_atualizado_em = '2026-12-10T13:00:00Z' FROM pg_temp.l('a1')),
  'fora de ordem: evento mais antigo não regride o dono');
UPDATE public.lead_avisos_corretor SET status = 'enviando' WHERE lead_id = (pg_temp.l('a1')).id AND evento = 'transferencia';
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-10T14:00:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'atualizado'
  AND (SELECT responsavel_id = pg_temp.id('c1') FROM pg_temp.l('a1'))
  AND (SELECT a.user_id = pg_temp.id('c2') AND a.status = 'enviando' FROM public.lead_avisos_corretor a
        WHERE a.lead_id = (pg_temp.l('a1')).id AND a.evento = 'transferencia'),
  'troca de dono: aviso que está saindo (enviando) não é reaberto');
UPDATE public.lead_config SET c2s_aviso_whats = false WHERE organization_id = pg_temp.id('a');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a2', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a2', '2026-12-10T12:00:00Z', pg_temp.s('c2')));
SELECT pg_temp.ok(pg_temp.ultima() = 'atualizado'
  AND (SELECT responsavel_id = pg_temp.id('c2') FROM pg_temp.l('a2'))
  AND (SELECT count(*) FROM public.lead_avisos_corretor a WHERE a.lead_id = (pg_temp.l('a2')).id) = 0,
  'troca de dono: sem c2s_aviso_whats não enfileira WhatsApp');
UPDATE public.lead_config SET c2s_aviso_whats = true WHERE organization_id = pg_temp.id('a');
-- f) bolsão
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a3', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
CREATE TEMP TABLE conta AS SELECT (SELECT count(*) FROM public.notifications) AS notif, (SELECT count(*) FROM public.lead_avisos_corretor) AS avisos;
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a3', '2026-12-10T12:00:00Z', '{"id":null,"email":"","name":"  "}'));
SELECT pg_temp.ok(pg_temp.ultima() = 'bolsao'
  AND (SELECT responsavel_id IS NULL AND c2s_sem_dono = 'bolsao' AND sem_prazo AND no_banco_desde IS NULL AND aceito_em IS NULL
              AND prazo_aceite_ate IS NULL FROM pg_temp.l('a3'))
  AND (SELECT count(*) FROM public.lead_eventos e WHERE e.lead_id = (pg_temp.l('a3')).id AND e.tipo = 'atribuido'
         AND e.de = pg_temp.id('c1')::text AND e.para IS NULL AND e.nota = 'C2S: no bolsão') = 1
  AND (SELECT count(*) FROM public.notifications) = (SELECT notif FROM conta)
  AND (SELECT count(*) FROM public.lead_avisos_corretor) = (SELECT avisos FROM conta),
  'bolsão: seller vazio tira o dono, sem prazo, sem notificação e sem WhatsApp');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a3', '2026-12-10T12:10:00Z', NULL));
SELECT pg_temp.ok(pg_temp.ultima() = 'sem_mudanca'
  AND pg_temp.nev('a3', 'atribuido', 'C2S: no bolsão') = 1, 'bolsão: seller ausente de novo não duplica evento');
DO $prazos$
DECLARE antes text; depois text;
BEGIN
  SELECT (to_jsonb(l))::text INTO antes FROM public.leads l WHERE origem = 'c2s' AND externo_id = 'a3';
  BEGIN
    PERFORM public.leads_processar_prazos();
    SELECT (to_jsonb(l))::text INTO depois FROM public.leads l WHERE origem = 'c2s' AND externo_id = 'a3';
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
  PERFORM pg_temp.ok(antes = depois, 'bolsão: rotina de prazos não leva ao banco nem ao rodízio');
END $prazos$;
-- h) pega do bolsão e recepcionista
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a3', '2026-12-10T13:00:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'atualizado'
  AND (SELECT responsavel_id = pg_temp.id('c1') AND c2s_sem_dono IS NULL AND aceito_em IS NOT NULL FROM pg_temp.l('a3'))
  AND (SELECT count(*) FROM public.lead_eventos e WHERE e.lead_id = (pg_temp.l('a3')).id AND e.tipo = 'atribuido'
         AND e.de IS NULL AND e.para = pg_temp.id('c1')::text AND e.nota = 'C2S: transferido no C2S') = 1
  AND (SELECT count(*) FROM public.lead_avisos_corretor a WHERE a.lead_id = (pg_temp.l('a3')).id AND a.evento = 'transferencia'
         AND a.user_id = pg_temp.id('c1') AND a.status = 'pendente') = 1,
  'pega do bolsão: corretor pega no C2S, sai do bolsão com aviso');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a-bol', '2026-12-10T13:00:00Z', pg_temp.s('c2')));
SELECT pg_temp.ok(pg_temp.ultima() = 'atualizado'
  AND (SELECT responsavel_id = pg_temp.id('c2') AND c2s_sem_dono IS NULL AND sem_prazo FROM pg_temp.l('a-bol'))
  AND (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.id('c2') AND mensagem LIKE '%sem prazo de aceite%') >= 2
  AND (SELECT count(*) FROM public.lead_avisos_corretor a WHERE a.lead_id = (pg_temp.l('a-bol')).id AND a.evento = 'transferencia'
         AND a.user_id = pg_temp.id('c2')) = 1,
  'recepcionista atribui: bolsão → dono pelo C2S, com notificação e aviso');
-- g) sem cadastro
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a2', '2026-12-10T13:00:00Z', pg_temp.s('ninguem')));
SELECT pg_temp.ok(pg_temp.ultima() = 'bolsao'
  AND (SELECT responsavel_id IS NULL AND c2s_sem_dono = 'sem_cadastro' AND sem_prazo FROM pg_temp.l('a2'))
  AND (SELECT n FROM public.lead_c2s_ignorados WHERE organization_id = pg_temp.id('a')) = 2
  AND pg_temp.nev('a2', 'atribuido', 'C2S: corretor do C2S sem cadastro no Hub') = 1,
  'sem cadastro: novo dono sem cadastro fica sem dono, marcado e contado');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a-sc', '2026-12-10T13:00:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'atualizado'
  AND (SELECT responsavel_id = pg_temp.id('c1') AND c2s_sem_dono IS NULL FROM pg_temp.l('a-sc')),
  'sem cadastro → dono válido: marca sai e segue a troca');
-- Hub: gestor/admin atribui pelo Hub um lead marcado: a marca sai junto (gatilho).
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a-hub', '2026-12-10T11:00:00Z', NULL));
CREATE TEMP TABLE ids AS SELECT externo_id AS ext, id FROM public.leads WHERE origem = 'c2s';
GRANT SELECT ON ids TO PUBLIC;
SELECT pg_temp.as_user('admin_a');
INSERT INTO acao SELECT 'hub_atribuir', pg_temp.err(format('SELECT public.lead_atribuir(%L, %L)', (SELECT id FROM ids WHERE ext = 'a-hub'), pg_temp.id('c2')));
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT cod IS NULL FROM acao WHERE k = 'hub_atribuir'), 'Hub: admin atribui lead do bolsão');
SELECT pg_temp.ok((SELECT responsavel_id = pg_temp.id('c2') AND c2s_sem_dono IS NULL FROM pg_temp.l('a-hub')),
  'Hub: marca do C2S sai quando o lead ganha dono');
-- b) arquivado
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a4', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a4', '2026-12-10T12:00:00Z', pg_temp.s('c2'),
                    '{"archive_details":{"archived":true,"archive_notes":"nota fictícia"},"lead_status":{"id":3,"alias":"lost","name":"Arquivado"}}'));
SELECT pg_temp.ok(pg_temp.ultima() = 'arquivado'
  AND (SELECT arquivado_em = now() AND arquivado_por IS NULL AND c2s_arquivado_em = arquivado_em AND arquivado_obs IS NULL
              AND responsavel_id = pg_temp.id('c1') FROM pg_temp.l('a4'))
  AND (SELECT m.nome = 'Arquivado no C2S' AND m.ativo FROM public.lead_motivos_perda m WHERE m.id = (pg_temp.l('a4')).arquivado_motivo_id)
  AND (SELECT count(*) FROM public.lead_eventos e WHERE e.lead_id = (pg_temp.l('a4')).id AND e.tipo = 'arquivado'
         AND e.para = 'Arquivado no C2S' AND e.nota = 'C2S: arquivado no C2S' AND e.autor_id IS NULL) = 1,
  'arquivado: arquiva com motivo do C2S, sem autor e sem mexer no dono');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a5', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a5', '2026-12-10T12:00:00Z', pg_temp.s('c1'), '{"lead_status":{"alias":"lost"}}'));
SELECT pg_temp.ok(pg_temp.ultima() = 'arquivado'
  AND (SELECT count(*) FROM public.lead_motivos_perda WHERE organization_id = pg_temp.id('a') AND nome = 'Arquivado no C2S') = 1
  AND (SELECT arquivado_motivo_id FROM pg_temp.l('a5')) = (SELECT arquivado_motivo_id FROM pg_temp.l('a4')),
  'arquivado: alias lost também arquiva e o motivo é reaproveitado');
SELECT pg_temp.ok((SELECT conname FROM pg_constraint WHERE conrelid = 'public.leads'::regclass AND conname = 'leads_arquivado_tem_motivo') IS NOT NULL
  AND (SELECT count(*) FROM public.leads WHERE (arquivado_em IS NULL) <> (arquivado_motivo_id IS NULL)) = 0,
  'arquivado: respeita leads_arquivado_tem_motivo');
-- d) reaberto
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a4', '2026-12-10T13:00:00Z', pg_temp.s('c1')));
SELECT pg_temp.ok(pg_temp.ultima() = 'reaberto'
  AND (SELECT arquivado_em IS NULL AND arquivado_motivo_id IS NULL AND c2s_arquivado_em IS NULL AND responsavel_id = pg_temp.id('c1')
         FROM pg_temp.l('a4'))
  AND pg_temp.nev('a4', 'desarquivado', 'C2S: reaberto no C2S') = 1,
  'reaberto: C2S reabre o que ele mesmo arquivou');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a6', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
INSERT INTO ids SELECT externo_id, id FROM public.leads WHERE origem = 'c2s' AND externo_id = 'a6';
SELECT pg_temp.as_user('admin_a');
INSERT INTO acao SELECT 'hub_arquivar', pg_temp.err(format('SELECT public.lead_arquivar(%L, %L, NULL)', (SELECT id FROM ids WHERE ext = 'a6'), pg_temp.id('mot_outro')));
SELECT pg_temp.sair();
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a6', '2026-12-10T12:00:00Z', pg_temp.s('c2')));
SELECT pg_temp.ok(pg_temp.ultima() = 'sem_mudanca'
  AND (SELECT cod IS NULL FROM acao WHERE k = 'hub_arquivar')
  AND (SELECT arquivado_em IS NOT NULL AND arquivado_por = pg_temp.id('admin_a') AND responsavel_id = pg_temp.id('c1') FROM pg_temp.l('a6')),
  'reaberto: arquivo feito por pessoa no Hub não é desfeito');
-- c) ganho
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a5', '2026-12-10T13:00:00Z', pg_temp.s('c1'),
                    '{"done_details":{"done":true},"lead_status":{"id":2,"alias":"converted","name":"Negócio fechado"}}'));
SELECT pg_temp.ok(pg_temp.ultima() = 'ganho'
  AND (SELECT etapa = 'ganho' AND arquivado_em IS NULL AND c2s_arquivado_em IS NULL AND sale_id IS NULL FROM pg_temp.l('a5'))
  AND (SELECT count(*) FROM public.lead_eventos e WHERE e.lead_id = (pg_temp.l('a5')).id AND e.tipo = 'etapa'
         AND e.de = 'novo' AND e.para = 'ganho' AND e.nota = 'C2S: negócio fechado') = 1,
  'ganho: negócio fechado leva a ganho com evento (e sai do arquivo)');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a7', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a7', '2026-12-10T12:00:00Z', pg_temp.s('c1'), '{"lead_status":{"alias":"converted"}}'));
SELECT pg_temp.ok(pg_temp.ultima() = 'ganho'
  AND (SELECT etapa = 'ganho' AND sale_id IS NULL FROM pg_temp.l('a7'))
  AND (SELECT count(*) FROM public.sales) = 0,
  'ganho: alias converted também, sem criar venda');
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a7', '2026-12-10T13:00:00Z', pg_temp.s('c1'), '{"archive_details":{"archived":true}}'));
SELECT pg_temp.ok(pg_temp.ultima() = 'sem_mudanca'
  AND (SELECT arquivado_em IS NULL AND etapa = 'ganho' FROM pg_temp.l('a7')),
  'arquivado: lead ganho no Hub não arquiva');
-- desligar não apaga nada (a9 fica arquivado pelo C2S; a2 fica marcado sem cadastro)
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a9', '2026-12-10T11:00:00Z', pg_temp.s('c1')));
SELECT FROM pg_temp.rec(:'tok_a', pg_temp.p('a9', '2026-12-10T12:00:00Z', pg_temp.s('c1'), '{"archive_details":{"archived":true}}'));
SELECT pg_temp.as_user('admin_a');
SELECT FROM public.lead_c2s_acompanhar_configurar(false);
SELECT pg_temp.sair();
SELECT pg_temp.ok((SELECT count(*) FROM public.leads WHERE c2s_sem_dono IS NOT NULL) = 1
  AND (SELECT count(*) FROM public.leads WHERE c2s_arquivado_em IS NOT NULL) = 1
  AND pg_temp.rec(:'tok_a', pg_temp.p('a1', '2026-12-11T13:00:00Z', NULL)) = 'duplicado'
  AND (SELECT responsavel_id = pg_temp.id('c1') FROM pg_temp.l('a1')),
  'desligar: não apaga nada e volta ao duplicado de hoje');
SELECT pg_temp.as_user('admin_a');
SELECT FROM public.lead_c2s_acompanhar_configurar(true);
SELECT pg_temp.sair();

-- ================================================================== 6) contagem técnica do formato
SELECT FROM pg_temp.rec(:'tok_a', jsonb_set(pg_temp.p('a8', '2026-12-10T11:00:00Z', NULL), '{hook_action}', '"on_update_lead"'));
SELECT pg_temp.ok((SELECT bool_and(forma ~ '^[a-z_]{1,40}$') FROM public.lead_c2s_formato)
  AND (SELECT array_agg(DISTINCT forma ORDER BY forma) FROM public.lead_c2s_formato WHERE organization_id = pg_temp.id('a'))
      @> ARRAY['archived', 'done', 'seller_casou', 'seller_sem_cadastro', 'seller_vazio', 'status_converted', 'status_lost',
               'status_under_negotiation', 'tem_hook_action']
  AND (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_c2s_formato') = 5,
  'formato: só org, dia, forma e n, com as etiquetas esperadas');
SELECT pg_temp.ok((SELECT n FROM public.lead_c2s_formato WHERE organization_id = pg_temp.id('a') AND forma = 'tem_hook_action') = 1
  AND (SELECT count(*) FROM public.lead_c2s_formato WHERE organization_id = pg_temp.id('u')) = 0,
  'formato: hook_action só contado, nunca usado; Única sem contagem');

-- ================================================================== LGPD e respostas
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_eventos e JOIN public.leads l ON l.id = e.lead_id
                    WHERE l.origem = 'c2s' AND (e.nota ~* 'Cliente Ficticio|5515999990001|exemplo\.invalid|nota fictícia'
                                                OR e.para ~* 'Cliente Ficticio|exemplo\.invalid')) = 0
  AND (SELECT count(*) FROM public.lead_c2s_formato WHERE forma ~* 'ficticio|exemplo|[0-9]') = 0,
  'LGPD: eventos e contagem sem dado do cliente');
SELECT pg_temp.ok((SELECT bool_and(r IN ('ok', 'duplicado', 'antigo', 'sem_contato', 'sem_corretor', 'invalido', 'atualizado', 'repetido',
                                         'bolsao', 'arquivado', 'ganho', 'reaberto', 'sem_mudanca')) FROM respostas)
  AND (SELECT count(DISTINCT r) FROM respostas WHERE r IN ('atualizado', 'repetido', 'bolsao', 'arquivado', 'ganho', 'reaberto', 'sem_mudanca')) = 7,
  'respostas: só códigos do mapa 200 da rota, os 7 novos exercitados');

-- ================================================================== 5) matriz de visibilidade (RLS de leads, como authenticated)
-- Marcados pelo C2S neste ponto: a2 (sem_cadastro) e a8 (bolsão). Controles: l_semdono (sem dono, sem marca) e l_c1.
CREATE TEMP TABLE matriz(papel text, k text, ve_marcados int, ve_semdono int, ve_proprio int);
INSERT INTO matriz VALUES
  ('admin da imobiliária', 'admin_a', 2, 1, 1),
  ('gestor da imobiliária', 'gestor_a', 2, 0, 0),
  ('team leader', 'tl_a', 0, 0, 1),
  ('corretor', 'c1', 0, 0, 1),
  ('outro corretor', 'c2', 0, 0, 0),
  ('admin de outra imobiliária', 'admin_b', 0, 0, 0),
  ('gestor de outra imobiliária', 'gestor_b', 0, 0, 0),
  ('sem login', NULL, 0, 0, 0);
GRANT SELECT ON matriz TO PUBLIC;
SELECT pg_temp.ok((SELECT count(*) FROM public.leads WHERE c2s_sem_dono IS NOT NULL) = 2, 'matriz: fixture com 2 leads marcados');
DO $m$ DECLARE l record; vm bigint; vs bigint; vp bigint; BEGIN
  FOR l IN SELECT * FROM matriz LOOP
    BEGIN
      PERFORM pg_temp.as_user(l.k);
      vm := pg_temp.n('SELECT 1 FROM public.leads WHERE c2s_sem_dono IS NOT NULL');
      vs := pg_temp.n(format('SELECT 1 FROM public.leads WHERE id = %L', pg_temp.id('l_semdono')));
      vp := pg_temp.n(format('SELECT 1 FROM public.leads WHERE id = %L', pg_temp.id('l_c1')));
    EXCEPTION WHEN insufficient_privilege THEN
      -- sem login: a tabela nem abre (42501) = não vê nada
      vm := 0; vs := 0; vp := 0;
    END;
    PERFORM pg_temp.sair();
    PERFORM pg_temp.ok(vm = l.ve_marcados, 'ver bolsão/sem cadastro: ' || l.papel);
    PERFORM pg_temp.ok(vs = l.ve_semdono AND vp = l.ve_proprio, 'ver sem dono comum e controle: ' || l.papel);
  END LOOP;
END $m$;

-- Relatório (não mude).
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
