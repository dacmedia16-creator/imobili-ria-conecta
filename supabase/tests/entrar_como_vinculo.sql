-- Suíte da 20270413120000_entrar_como_vinculo (cartão t_aa17eb0f, F2b da SPEC t_00bd5f3c + adendo #3344).
-- Rodar SEMPRE pelo runner (transação desfeita): bash supabase/tests/run-entrar-como-vinculo.sh <container>
-- Ordem no runner: montagem (F1) -> F1 -> F2 -> F2b -> rollback F2b -> F2b -> ESTA suíte.
-- TOTAL = 20 = bind ok (1) + recusas do bind sem escrita (9) + reserva D9 (1) + cancelar a própria (1)
--            + prova de retorno (5) + pending/expired sem sid (1) + restore x expirar (1) + plataforma (1).
-- Rótulos: entrar_como_vinculo.catalogo.txt (kit v3). Saída: só nome, ok/FALHA. Fixtures fictícias
-- (ecp-*@example.test) da montagem da F1, agências A e B. Nenhum segredo, prova ou hash é impresso.
-- As chamadas às RPCs vão por pg_temp.svc (role service_role, JWT só com role, como o servidor): erro vira
-- {"erro": SQLSTATE}, então na base F2 (sem as RPCs) a suíte termina e marca FALHA em vez de abortar.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.sid(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ecv-sid-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.pv(_k text) RETURNS bytea LANGUAGE sql IMMUTABLE AS
  $$ SELECT sha256(convert_to('ecv-prova-' || _k, 'UTF8')) $$;   -- "prova" = sha256(segredo) que o servidor manda
-- Servidor (service_role). Devolve o jsonb da RPC ou {"erro": SQLSTATE}.
CREATE FUNCTION pg_temp.svc(_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('role', 'service_role', true);
  BEGIN
    EXECUTE _sql INTO x;
  EXCEPTION WHEN others THEN
    x := jsonb_build_object('erro', SQLSTATE);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
  RETURN x;
END $$;
-- Navegador (authenticated com JWT do usuário, ou anon). Devolve SQLSTATE ou 'sem_erro'.
CREATE FUNCTION pg_temp.nav(_papel text, _uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x text := 'sem_erro';
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', _papel)::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('role', _papel, true);
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN others THEN
    x := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('mt.ctx', '', true);
  RETURN x;
END $$;
CREATE TEMP TABLE ids(k text PRIMARY KEY, id uuid);
GRANT ALL ON ids TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.res(_k text, _ator text, _alvo text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
  x := pg_temp.svc(format('SELECT public.impersonation_reservar(%L, %L)', pg_temp.u(_ator), pg_temp.u(_alvo)));
  IF _k IS NOT NULL AND (x ->> 'ok')::boolean THEN
    INSERT INTO ids VALUES (_k, (x ->> 'sessao_id')::uuid);
  END IF;
  RETURN coalesce(x ->> 'motivo', 'erro:' || coalesce(x ->> 'erro', '?'));
END $$;
CREATE FUNCTION pg_temp.vin(_sessao uuid, _sid uuid, _alvo text, _prova bytea) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(x ->> 'motivo', 'erro:' || coalesce(x ->> 'erro', '?'))
    FROM pg_temp.svc(format('SELECT public.impersonation_vincular(%L, %L, %L, %L::bytea)',
                            _sessao, _sid, pg_temp.u(_alvo), _prova)) x $$;
CREATE FUNCTION pg_temp.can(_sessao uuid, _ator text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(x ->> 'motivo', 'erro:' || coalesce(x ->> 'erro', '?'))
    FROM pg_temp.svc(format('SELECT public.impersonation_cancelar_reserva(%L, %L)', _sessao, pg_temp.u(_ator))) x $$;
CREATE FUNCTION pg_temp.con(_sessao uuid, _prova bytea) RETURNS jsonb LANGUAGE sql AS $$
  SELECT pg_temp.svc(format('SELECT public.impersonation_retorno_consumir(%L, %L::bytea)', _sessao, _prova)) $$;
CREATE FUNCTION pg_temp.conm(_sessao uuid, _prova bytea) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(x ->> 'motivo', 'erro:' || coalesce(x ->> 'erro', '?')) FROM pg_temp.con(_sessao, _prova) x $$;
-- Sessão Auth fictícia (o que o verifyOtp do servidor cria).
CREATE FUNCTION pg_temp.auth_sess(_k text, _alvo text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (pg_temp.sid(_k), pg_temp.u(_alvo), now(), now()) $$;
CREATE FUNCTION pg_temp.tem_auth(_k text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT EXISTS (SELECT 1 FROM auth.sessions WHERE id = pg_temp.sid(_k)) $$;
CREATE FUNCTION pg_temp.st(_sessao uuid) RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT status FROM public.operational_impersonation_sessions WHERE id = _sessao $$;
-- Foto de "nada gravado": sessões (estado completo), provas (se a tabela existir) e auth.sessions.
-- Linhas INTEIRAS (row::text) de sessões, ações auditadas, provas (se a tabela existir) e auth.sessions, só em md5.
CREATE FUNCTION pg_temp.fp() RETURNS text LANGUAGE plpgsql AS $$
DECLARE a text; b text := '-'; c text; d text;
BEGIN
  SELECT md5(coalesce(string_agg(s::text, ',' ORDER BY s.id), '')) INTO a FROM public.operational_impersonation_sessions s;
  IF to_regclass('public.operational_impersonation_retorno') IS NOT NULL THEN
    EXECUTE $q$SELECT md5(coalesce(string_agg(t::text, ',' ORDER BY t.sessao_id), ''))
                 FROM public.operational_impersonation_retorno t$q$ INTO b;
  END IF;
  SELECT md5(coalesce(string_agg(x::text, ',' ORDER BY x.id), '')) INTO c FROM auth.sessions x;
  SELECT md5(coalesce(string_agg(y::text, ',' ORDER BY y::text), '')) INTO d FROM public.operational_impersonation_actions y;
  RETURN a || '#' || b || '#' || c || '#' || d;
END $$;
CREATE FUNCTION pg_temp.n_ret() RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint := -1;
BEGIN
  IF to_regclass('public.operational_impersonation_retorno') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.operational_impersonation_retorno' INTO n;
  END IF;
  RETURN n;
END $$;
CREATE FUNCTION pg_temp.ret(_sessao uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
  IF to_regclass('public.operational_impersonation_retorno') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT to_jsonb(t) - ''prova_hash'' || jsonb_build_object(''hash_hex'', encode(t.prova_hash, ''hex''))
             FROM public.operational_impersonation_retorno t WHERE t.sessao_id = $1' INTO x USING _sessao;
  RETURN x;
END $$;
CREATE TEMP TABLE foto(k text PRIMARY KEY, v text);
-- Negativos: foto IMEDIATAMENTE antes e depois de CADA chamada; se algo foi gravado, o motivo ganha '+escreveu'.
CREATE FUNCTION pg_temp.vin_n(_sessao uuid, _sid uuid, _alvo text, _prova bytea) RETURNS text LANGUAGE plpgsql AS $$
DECLARE a text := pg_temp.fp(); m text;
BEGIN
  m := pg_temp.vin(_sessao, _sid, _alvo, _prova);
  RETURN m || CASE WHEN pg_temp.fp() = a THEN '' ELSE '+escreveu' END;
END $$;
CREATE FUNCTION pg_temp.conm_n(_sessao uuid, _prova bytea) RETURNS text LANGUAGE plpgsql AS $$
DECLARE a text := pg_temp.fp(); m text;
BEGIN
  m := pg_temp.conm(_sessao, _prova);
  RETURN m || CASE WHEN pg_temp.fp() = a THEN '' ELSE '+escreveu' END;
END $$;
CREATE FUNCTION pg_temp.res_n(_ator text, _alvo text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE a text := pg_temp.fp(); m text;
BEGIN
  m := pg_temp.res(NULL, _ator, _alvo);
  RETURN m || CASE WHEN pg_temp.fp() = a THEN '' ELSE '+escreveu' END;
END $$;
CREATE FUNCTION pg_temp.can_n(_sessao uuid, _ator text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE a text := pg_temp.fp(); m text;
BEGIN
  m := pg_temp.can(_sessao, _ator);
  RETURN m || CASE WHEN pg_temp.fp() = a THEN '' ELSE '+escreveu' END;
END $$;
CREATE FUNCTION pg_temp.nav_n(_papel text, _uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE a text := pg_temp.fp(); m text;
BEGIN
  m := pg_temp.nav(_papel, _uid, _sql);
  RETURN m || CASE WHEN pg_temp.fp() = a THEN '' ELSE '+escreveu' END;
END $$;
CREATE FUNCTION pg_temp.foto(_k text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO foto VALUES (_k, pg_temp.fp()) ON CONFLICT (k) DO UPDATE SET v = excluded.v $$;
CREATE FUNCTION pg_temp.igual(_k text) RETURNS boolean LANGUAGE sql AS $$ SELECT v = pg_temp.fp() FROM foto WHERE k = _k $$;

-- ===================== 1 bind ok =====================
CREATE TEMP TABLE t1 (passo text PRIMARY KEY, v text);
INSERT INTO t1 SELECT 'res', pg_temp.res('g1', 'ges', 'cor_g');
SELECT FROM pg_temp.auth_sess('g1', 'cor_g');   -- sessão criada pelo verifyOtp do servidor
SELECT FROM pg_temp.auth_sess('gn', 'cor_g');   -- login NORMAL do corretor no intervalo (não pode receber marca)
INSERT INTO t1 SELECT 'antes', pg_temp.st(pg_temp.id('g1')) || '|' || (SELECT coalesce(auth_session_id::text, '-')
  FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('g1'));
INSERT INTO t1 SELECT 'vin', pg_temp.vin(pg_temp.id('g1'), pg_temp.sid('g1'), 'cor_g', pg_temp.pv('g1'));
SELECT pg_temp.ok(
  (SELECT v FROM t1 WHERE passo = 'res') = 'ok'
  AND (SELECT v FROM t1 WHERE passo = 'antes') = 'pending|-'
  AND (SELECT v FROM t1 WHERE passo = 'vin') = 'ok'
  AND EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s
               WHERE s.id = pg_temp.id('g1') AND s.status = 'active' AND s.auth_session_id = pg_temp.sid('g1')
                 AND s.started_at = now() AND s.actor_user_id = pg_temp.u('ges') AND s.target_user_id = pg_temp.u('cor_g')
                 AND s.expires_at = s.requested_at + interval '30 minutes' AND s.expires_at > now() AND NOT s.legado
                 AND s.organization_id = '00000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.operational_impersonation_sessions WHERE auth_session_id = pg_temp.sid('gn'))
  AND (pg_temp.ret(pg_temp.id('g1')) ->> 'auth_session_id')::uuid = pg_temp.sid('g1')
  AND (pg_temp.ret(pg_temp.id('g1')) ->> 'actor_user_id')::uuid = pg_temp.u('ges')
  AND (pg_temp.ret(pg_temp.id('g1')) ->> 'iniciado_em')::timestamptz = now()
  AND (pg_temp.ret(pg_temp.id('g1')) ->> 'recuperavel_ate')::timestamptz = now() + interval '24 hours'
  AND (pg_temp.ret(pg_temp.id('g1')) ->> 'consumido_em') IS NULL
  AND decode(pg_temp.ret(pg_temp.id('g1')) ->> 'hash_hex', 'hex') <> pg_temp.pv('g1')
  AND decode(pg_temp.ret(pg_temp.id('g1')) ->> 'hash_hex', 'hex') <> sha256(pg_temp.pv('g1'))
  AND pg_temp.tem_auth('gn'),
  'bind ok: reserva pending antes do link, vinculo grava sid, active, started_at e so o hash da prova (login normal intocado)');

-- ===================== 9 recusas do bind, nada gravado =====================
SELECT FROM pg_temp.res('t1', 'tl', 'cor_t');
-- sid de outro usuário: a sessão do login normal de cor_g oferecida para o alvo cor_t.
SELECT FROM pg_temp.foto('r1');
SELECT pg_temp.ok(pg_temp.vin_n(pg_temp.id('t1'), pg_temp.sid('gn'), 'cor_t', pg_temp.pv('t1')) = 'sid_invalido'
  AND pg_temp.igual('r1') AND pg_temp.st(pg_temp.id('t1')) = 'pending',
  'bind recusa: sid de outro usuario -> sid_invalido, nada gravado');
SELECT FROM pg_temp.foto('r2');
SELECT pg_temp.ok(pg_temp.vin_n(pg_temp.id('t1'), pg_temp.sid('nao-existe'), 'cor_t', pg_temp.pv('t1')) = 'sid_invalido'
  AND pg_temp.igual('r2') AND pg_temp.st(pg_temp.id('t1')) = 'pending',
  'bind recusa: sid inexistente -> sid_invalido, nada gravado');
-- sid já usado: sessão antiga da plataforma (ended) no mesmo alvo com esse sid.
SELECT FROM pg_temp.auth_sess('told', 'cor_t');
SELECT FROM pg_temp.svc(format($q$INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status, auth_session_id, started_at, ended_at)
  SELECT p.organization_id, %L, p.id, 'ended', %L, now() - interval '2 hours', now() - interval '1 hour'
    FROM public.profiles p WHERE p.id = %L RETURNING jsonb_build_object('id', id)$q$,
  pg_temp.u('plat_p'), pg_temp.sid('told'), pg_temp.u('cor_t')));
INSERT INTO ids SELECT 'told', id FROM public.operational_impersonation_sessions WHERE auth_session_id = pg_temp.sid('told');
SELECT FROM pg_temp.foto('r3');
SELECT pg_temp.ok(pg_temp.vin_n(pg_temp.id('t1'), pg_temp.sid('told'), 'cor_t', pg_temp.pv('t1')) = 'sid_em_uso'
  AND pg_temp.vin_n(pg_temp.id('t1'), pg_temp.sid('g1'), 'cor_t', pg_temp.pv('t1')) = 'sid_em_uso'
  AND pg_temp.igual('r3') AND pg_temp.st(pg_temp.id('t1')) = 'pending',
  'bind recusa: sid ja usado (linha encerrada ou ativa) -> sid_em_uso, nada gravado');
-- status ≠ pending: a ativa (g1) e a encerrada (told).
SELECT FROM pg_temp.auth_sess('g2', 'cor_g');
SELECT FROM pg_temp.auth_sess('t2', 'cor_t');
SELECT FROM pg_temp.foto('r4');
SELECT pg_temp.ok(pg_temp.vin_n(pg_temp.id('g1'), pg_temp.sid('g2'), 'cor_g', pg_temp.pv('g2')) = 'status_invalido'
  AND pg_temp.vin_n(pg_temp.id('told'), pg_temp.sid('t2'), 'cor_t', pg_temp.pv('t2')) = 'status_invalido'
  AND pg_temp.igual('r4'),
  'bind recusa: status diferente de pending (active, ended) -> status_invalido, nada gravado');
-- prazo vencido exatamente na fronteira: requested_at = now() - 30 min => expires_at = now().
SELECT FROM pg_temp.svc(format($q$INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status, requested_at)
  SELECT p.organization_id, %L, p.id, 'pending', now() - interval '30 minutes'
    FROM public.profiles p WHERE p.id = %L RETURNING jsonb_build_object('id', id)$q$,
  pg_temp.u('tl2'), pg_temp.u('cor_o')));
INSERT INTO ids SELECT 'fr', id FROM public.operational_impersonation_sessions
 WHERE actor_user_id = pg_temp.u('tl2') AND target_user_id = pg_temp.u('cor_o') AND status = 'pending';
SELECT FROM pg_temp.auth_sess('fr', 'cor_o');
SELECT FROM pg_temp.foto('r5');
SELECT pg_temp.ok((SELECT expires_at = now() FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('fr'))
  AND pg_temp.vin_n(pg_temp.id('fr'), pg_temp.sid('fr'), 'cor_o', pg_temp.pv('fr')) = 'prazo_vencido'
  AND pg_temp.igual('r5') AND pg_temp.st(pg_temp.id('fr')) = 'pending',
  'bind recusa: prazo vencido exatamente na fronteira (expires_at = now()) -> prazo_vencido, nada gravado');
-- líder perdeu o papel (outra agência B, gestor -> sem gestor) entre a reserva e o vínculo.
SELECT FROM pg_temp.res('b1', 'ges_b', 'cor_b');
SELECT FROM pg_temp.auth_sess('b1', 'cor_b');
DELETE FROM public.user_roles WHERE user_id = pg_temp.u('ges_b') AND role = 'gestor';
SELECT FROM pg_temp.foto('r6');
SELECT pg_temp.ok(pg_temp.id('b1') IS NOT NULL
  AND pg_temp.vin_n(pg_temp.id('b1'), pg_temp.sid('b1'), 'cor_b', pg_temp.pv('b1')) = 'sem_permissao'
  AND pg_temp.igual('r6') AND pg_temp.st(pg_temp.id('b1')) = 'pending',
  'bind recusa: lider perdeu o papel -> sem_permissao, nada gravado');
-- líder perdeu a equipe (TL deixa de ser auxiliar da equipe do alvo).
SELECT FROM pg_temp.can(pg_temp.id('t1'), 'tl');
SELECT FROM pg_temp.res('x1', 'tl', 'aux_t');
SELECT FROM pg_temp.auth_sess('x1', 'aux_t');
DELETE FROM public.team_co_leaders WHERE team_id = pg_temp.t('aux') AND user_id = pg_temp.u('tl');
SELECT FROM pg_temp.foto('r7');
SELECT pg_temp.ok(pg_temp.id('x1') IS NOT NULL
  AND pg_temp.vin_n(pg_temp.id('x1'), pg_temp.sid('x1'), 'aux_t', pg_temp.pv('x1')) = 'sem_permissao'
  AND pg_temp.igual('r7') AND pg_temp.st(pg_temp.id('x1')) = 'pending',
  'bind recusa: lider perdeu a equipe -> sem_permissao, nada gravado');
SELECT FROM pg_temp.can(pg_temp.id('x1'), 'tl');
-- org divergente: linha gravada na 2ª unidade do alvo (B), mas a política valida o líder na A.
DO $$ BEGIN
  PERFORM set_config('mu.liberacao', '1', true);
  INSERT INTO public.organization_members (organization_id, user_id, ativo, origem)
  VALUES ('2a000000-0000-4000-8000-0000000000b0', pg_temp.u('sub_g'), true, 'segunda_unidade');
  PERFORM set_config('mu.liberacao', '', true);
END $$;
SELECT FROM pg_temp.svc(format($q$INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status)
  VALUES ('2a000000-0000-4000-8000-0000000000b0', %L, %L, 'pending') RETURNING jsonb_build_object('id', id)$q$,
  pg_temp.u('tl2'), pg_temp.u('sub_g')));
INSERT INTO ids SELECT 'od', id FROM public.operational_impersonation_sessions
 WHERE actor_user_id = pg_temp.u('tl2') AND target_user_id = pg_temp.u('sub_g') AND status = 'pending';
SELECT FROM pg_temp.auth_sess('od', 'sub_g');
SELECT FROM pg_temp.foto('r8');
SELECT pg_temp.ok((SELECT organization_id FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('od'))
                    = '2a000000-0000-4000-8000-0000000000b0'
  AND pg_temp.vin_n(pg_temp.id('od'), pg_temp.sid('od'), 'sub_g', pg_temp.pv('od')) = 'org_divergente'
  AND pg_temp.igual('r8') AND pg_temp.st(pg_temp.id('od')) = 'pending',
  'bind recusa: org da linha diferente da org validada (user_org do lider) -> org_divergente, nada gravado');
SELECT FROM pg_temp.can(pg_temp.id('od'), 'tl2');
-- chamada pelo navegador (authenticated e anon): sem EXECUTE nas RPCs nem leitura da tabela de provas.
SELECT FROM pg_temp.res('n1', 'tl', 'cor_t');
SELECT FROM pg_temp.auth_sess('n1', 'cor_t');
SELECT FROM pg_temp.foto('r9');
CREATE TEMP TABLE nav_r (k text PRIMARY KEY, e text);
GRANT ALL ON nav_r TO authenticated, anon, service_role;
INSERT INTO nav_r SELECT 'vin_auth', pg_temp.nav_n('authenticated', pg_temp.u('tl'), format(
  'SELECT public.impersonation_vincular(%L, %L, %L, %L::bytea)', pg_temp.id('n1'), pg_temp.sid('n1'), pg_temp.u('cor_t'), pg_temp.pv('n1')));
INSERT INTO nav_r SELECT 'vin_anon', pg_temp.nav_n('anon', NULL, format(
  'SELECT public.impersonation_vincular(%L, %L, %L, %L::bytea)', pg_temp.id('n1'), pg_temp.sid('n1'), pg_temp.u('cor_t'), pg_temp.pv('n1')));
INSERT INTO nav_r SELECT 'res_auth', pg_temp.nav_n('authenticated', pg_temp.u('ges'), format(
  'SELECT public.impersonation_reservar(%L, %L)', pg_temp.u('ges'), pg_temp.u('in_g')));
INSERT INTO nav_r SELECT 'can_auth', pg_temp.nav_n('authenticated', pg_temp.u('tl'), format(
  'SELECT public.impersonation_cancelar_reserva(%L, %L)', pg_temp.id('n1'), pg_temp.u('tl')));
INSERT INTO nav_r SELECT 'con_auth', pg_temp.nav_n('authenticated', pg_temp.u('ges'), format(
  'SELECT public.impersonation_retorno_consumir(%L, %L::bytea)', pg_temp.id('g1'), pg_temp.pv('g1')));
INSERT INTO nav_r SELECT 'ler_auth', pg_temp.nav_n('authenticated', pg_temp.u('ges'), 'SELECT count(*) FROM public.operational_impersonation_retorno');
SELECT pg_temp.ok((SELECT count(*) FROM nav_r WHERE e = '42501') = 6
  AND pg_temp.igual('r9') AND pg_temp.st(pg_temp.id('n1')) = 'pending',
  'bind recusa: chamada por authenticated/anon (vincular, reservar, cancelar, consumir, ler provas) -> 42501, nada gravado');
SELECT FROM pg_temp.can(pg_temp.id('n1'), 'tl');

-- ===================== 1 reserva concorrente / D9 =====================
CREATE TEMP TABLE d9 (k text PRIMARY KEY, v text);
INSERT INTO d9 SELECT 'primeira', pg_temp.res('d1', 'tl2', 'sub_g');   -- TL2 reserva sub_g (equipe-filha)
SELECT FROM pg_temp.foto('d9');
INSERT INTO d9 SELECT 'ocupado', pg_temp.res_n('ges', 'sub_g');     -- gestor da equipe-mãe no mesmo alvo
INSERT INTO d9 SELECT 'cadeia', pg_temp.res_n('tl2', 'cor_o');      -- TL2 já tem reserva aberta
INSERT INTO d9 SELECT 'plataforma', pg_temp.res_n('plat_p', 'cor_t');
INSERT INTO d9 SELECT 'outra_org', pg_temp.res_n('tl', 'cor_b');
SELECT pg_temp.ok((SELECT v FROM d9 WHERE k = 'primeira') = 'ok'
  AND (SELECT v FROM d9 WHERE k = 'ocupado') = 'alvo_ocupado'
  AND (SELECT v FROM d9 WHERE k = 'cadeia') = 'em_cadeia'
  AND (SELECT v FROM d9 WHERE k = 'plataforma') = 'so_lider'
  AND (SELECT v FROM d9 WHERE k = 'outra_org') = 'sem_permissao'
  AND pg_temp.igual('d9') AND pg_temp.st(pg_temp.id('d1')) = 'pending',
  'reserva: D9 arbitrado pelo banco (alvo ocupado, cadeia), plataforma e outra org recusadas, nada gravado');
SELECT FROM pg_temp.can(pg_temp.id('d1'), 'tl2');

-- ===================== 1 cancelar a própria reserva =====================
-- O cancelamento só encerra a reserva de LÍDER do próprio ator e NUNCA toca auth.sessions: a sessão emitida
-- pelo verifyOtp do servidor é revogada pelo servidor (logout com o próprio token; ensaio GoTrue), e um login
-- independente do mesmo corretor fica intacto. Plataforma, alheia, ativa e reserva já vencida pelo cron:
-- recusa com foto imediata (nada gravado).
CREATE TEMP TABLE cr (k text PRIMARY KEY, v text);
SELECT FROM pg_temp.res('c1', 'tl', 'cor_t');
SELECT FROM pg_temp.auth_sess('c1', 'cor_t');           -- sessão emitida pelo servidor cujo vínculo falhou
SELECT FROM pg_temp.auth_sess('cn', 'cor_t');           -- login normal independente do MESMO corretor
SELECT FROM pg_temp.svc(format($q$INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status)
  SELECT p.organization_id, %L, p.id, 'pending' FROM public.profiles p WHERE p.id = %L
  RETURNING jsonb_build_object('id', id)$q$, pg_temp.u('plat_p'), pg_temp.u('fin_a')));   -- plataforma, sem sid
INSERT INTO ids SELECT 'pf', id FROM public.operational_impersonation_sessions
 WHERE actor_user_id = pg_temp.u('plat_p') AND target_user_id = pg_temp.u('fin_a') AND status = 'pending';
CREATE TEMP TABLE g1_antes AS SELECT md5(s::text) m FROM public.operational_impersonation_sessions s WHERE id = pg_temp.id('g1');
INSERT INTO cr SELECT 'outro_ator', pg_temp.can_n(pg_temp.id('c1'), 'ges');
INSERT INTO cr SELECT 'ativa', pg_temp.can_n(pg_temp.id('g1'), 'ges');
INSERT INTO cr SELECT 'plataforma', pg_temp.can_n(pg_temp.id('pf'), 'plat_p');
-- cron primeiro: a reserva da fronteira ('fr', sem sid) vence agora; o cancelamento depois não grava nada.
INSERT INTO cr SELECT 'expirar', (SELECT public.impersonation_expirar())::text;
INSERT INTO cr SELECT 'cron_primeiro', pg_temp.can_n(pg_temp.id('fr'), 'tl2');
INSERT INTO cr SELECT 'propria', pg_temp.can(pg_temp.id('c1'), 'tl');
INSERT INTO cr SELECT 'repete', pg_temp.can_n(pg_temp.id('c1'), 'tl');
INSERT INTO cr SELECT 'nova', pg_temp.res('c2', 'tl', 'cor_t');
SELECT pg_temp.ok((SELECT v FROM cr WHERE k = 'outro_ator') = 'nao_e_sua'
  AND (SELECT v FROM cr WHERE k = 'ativa') = 'status_invalido'
  AND (SELECT v FROM cr WHERE k = 'plataforma') = 'so_lider'
  AND (SELECT v FROM cr WHERE k = 'expirar') = '1'
  AND (SELECT v FROM cr WHERE k = 'cron_primeiro') = 'ja_encerrada'
  AND pg_temp.st(pg_temp.id('fr')) = 'expired' AND pg_temp.tem_auth('fr')
  AND (SELECT v FROM cr WHERE k = 'propria') = 'ok'
  AND (SELECT v FROM cr WHERE k = 'repete') = 'ja_encerrada'
  AND EXISTS (SELECT 1 FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('c1')
                AND status = 'failed' AND ended_at = now() AND auth_session_id IS NULL)
  AND pg_temp.tem_auth('c1') AND pg_temp.tem_auth('cn')
  AND NOT EXISTS (SELECT 1 FROM public.operational_impersonation_sessions
                   WHERE auth_session_id IN (pg_temp.sid('c1'), pg_temp.sid('cn')))
  AND (SELECT md5(s::text) FROM public.operational_impersonation_sessions s WHERE id = pg_temp.id('g1')) = (SELECT m FROM g1_antes)
  AND pg_temp.tem_auth('g1') AND pg_temp.tem_auth('gn')
  AND pg_temp.st(pg_temp.id('pf')) = 'pending'
  AND (SELECT v FROM cr WHERE k = 'nova') = 'ok' AND pg_temp.id('c2') <> pg_temp.id('c1')
  AND pg_temp.st(pg_temp.id('c2')) = 'pending',
  'cancelar: so reserva do proprio lider vira failed; auth.sessions intacta; alheia/ativa/plataforma/vencida pelo cron recusadas sem escrita; nova tentativa livre');

-- ===================== 5 prova de retorno =====================
SELECT FROM pg_temp.foto('p3');
SELECT pg_temp.ok(pg_temp.conm_n(pg_temp.id('g1'), pg_temp.pv('errada')) = 'prova_invalida'
  AND pg_temp.conm_n(pg_temp.id('g1'), substring(pg_temp.pv('g1') FROM 1 FOR 31)) = 'prova_invalida'
  AND pg_temp.conm_n(pg_temp.id('g1'), sha256(pg_temp.pv('g1'))) = 'prova_invalida'
  AND pg_temp.conm_n(pg_temp.id('c2'), pg_temp.pv('g1')) = 'sem_prova'
  AND pg_temp.igual('p3') AND pg_temp.st(pg_temp.id('g1')) = 'active',
  'retorno: hash errado (outra prova, tamanho errado, prova de outra sessao) -> recusado, nada consumido');
CREATE TEMP TABLE p1 AS SELECT pg_temp.con(pg_temp.id('g1'), pg_temp.pv('g1')) x;
SELECT pg_temp.ok((SELECT x ->> 'motivo' FROM p1) = 'ok'
  AND (SELECT (x ->> 'ator')::uuid FROM p1) = pg_temp.u('ges')
  AND (SELECT x FROM p1) - 'ok' - 'motivo' - 'ator' = '{}'::jsonb
  AND EXISTS (SELECT 1 FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('g1')
                AND status = 'ended' AND ended_at = now())
  AND (pg_temp.ret(pg_temp.id('g1')) ->> 'consumido_em')::timestamptz = now()
  AND NOT pg_temp.tem_auth('g1') AND pg_temp.tem_auth('gn'),
  'retorno: consome ok (devolve so o ator, linha ended, sessao Auth do alvo apagada, login normal intocado)');
SELECT FROM pg_temp.foto('p2');
SELECT pg_temp.ok(pg_temp.conm_n(pg_temp.id('g1'), pg_temp.pv('g1')) = 'ja_usada' AND pg_temp.igual('p2'),
  'retorno: replay da mesma prova -> ja_usada, nada muda');
-- fora da janela de 24 h, SEM editar a janela assinada: vínculos que COMEÇARAM no passado (linha 'expired'
-- com sid, started_at = início, e a prova calculada pela própria função do banco sobre esse início):
--   w0 começou há exatamente 24 h (fronteira inclusiva) -> fora_da_janela;
--   w1 começou há 24 h - 1 µs -> ainda dentro -> ok;
--   w0 com início E prazo empurrados 1 h para frente (sessão e prova) -> prova_invalida (o início está no hash).
CREATE FUNCTION pg_temp.vinc_antigo(_k text, _ator text, _alvo text, _ini timestamptz) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _id uuid;
BEGIN
  IF to_regprocedure('public.impersonation_retorno_hash(bytea,uuid,uuid,uuid,uuid,timestamptz)') IS NULL THEN
    RETURN;   -- base sem a F2b: o caso falha adiante
  END IF;
  _id := (pg_temp.svc(format($q$INSERT INTO public.operational_impersonation_sessions
      (organization_id, actor_user_id, target_user_id, status, auth_session_id, requested_at, started_at, ended_at)
    SELECT p.organization_id, %L, p.id, 'expired', %L, %L::timestamptz - interval '1 minute', %L, %L::timestamptz + interval '29 minutes'
      FROM public.profiles p WHERE p.id = %L RETURNING jsonb_build_object('id', id)$q$,
    pg_temp.u(_ator), pg_temp.sid(_k), _ini, _ini, _ini, pg_temp.u(_alvo))) ->> 'id')::uuid;
  INSERT INTO ids VALUES (_k, _id);
  EXECUTE $q$INSERT INTO public.operational_impersonation_retorno
      (sessao_id, organization_id, actor_user_id, target_user_id, auth_session_id, prova_hash, iniciado_em, recuperavel_ate)
    SELECT s.id, s.organization_id, s.actor_user_id, s.target_user_id, s.auth_session_id,
           public.impersonation_retorno_hash($2, s.id, s.auth_session_id, s.actor_user_id, s.target_user_id, $3),
           $3, $3 + interval '24 hours'
      FROM public.operational_impersonation_sessions s WHERE s.id = $1$q$ USING _id, pg_temp.pv(_k), _ini;
END $$;
SELECT FROM pg_temp.vinc_antigo('w0', 'ges', 'cor_g', now() - interval '24 hours');
SELECT FROM pg_temp.vinc_antigo('w1', 'tl', 'cor_t', now() - interval '24 hours' + interval '1 microsecond');
CREATE TEMP TABLE p4 (k text PRIMARY KEY, v text);
INSERT INTO p4 SELECT 'fronteira', pg_temp.conm_n(pg_temp.id('w0'), pg_temp.pv('w0'));
SET LOCAL session_replication_role = replica;
UPDATE public.operational_impersonation_sessions SET started_at = started_at + interval '1 hour' WHERE id = pg_temp.id('w0');
DO $$ BEGIN
  IF to_regclass('public.operational_impersonation_retorno') IS NOT NULL THEN
    EXECUTE 'UPDATE public.operational_impersonation_retorno
                SET iniciado_em = iniciado_em + interval ''1 hour'', recuperavel_ate = recuperavel_ate + interval ''1 hour''
              WHERE sessao_id = $1' USING pg_temp.id('w0');
  END IF;
END $$;
SET LOCAL session_replication_role = origin;
INSERT INTO p4 SELECT 'editada', pg_temp.conm_n(pg_temp.id('w0'), pg_temp.pv('w0'));
INSERT INTO p4 SELECT 'dentro', pg_temp.conm(pg_temp.id('w1'), pg_temp.pv('w1'));
SELECT pg_temp.ok((SELECT v FROM p4 WHERE k = 'fronteira') = 'fora_da_janela'
  AND (SELECT v FROM p4 WHERE k = 'editada') = 'prova_invalida'
  AND (pg_temp.ret(pg_temp.id('w0')) ->> 'consumido_em') IS NULL
  AND (SELECT v FROM p4 WHERE k = 'dentro') = 'ok'
  AND (pg_temp.ret(pg_temp.id('w1')) ->> 'consumido_em')::timestamptz = now()
  AND pg_temp.st(pg_temp.id('w0')) = 'expired' AND pg_temp.st(pg_temp.id('w1')) = 'expired',
  'retorno: janela 24 h: inicio+24h exato -> fora_da_janela; 1 us antes -> ok; inicio/prazo editados -> prova_invalida; recusas sem escrita');
-- depois de auth.sessions apagada (ex.: logout do GoTrue ou expiração).
SELECT FROM pg_temp.res('a1', 'ges', 'sub_g');
SELECT FROM pg_temp.auth_sess('a1', 'sub_g');
CREATE TEMP TABLE p5 (k text PRIMARY KEY, v text);
INSERT INTO p5 SELECT 'vin', pg_temp.vin(pg_temp.id('a1'), pg_temp.sid('a1'), 'sub_g', pg_temp.pv('a1'));
DELETE FROM auth.sessions WHERE id = pg_temp.sid('a1');
INSERT INTO p5 SELECT 'con', pg_temp.con(pg_temp.id('a1'), pg_temp.pv('a1')) ->> 'motivo';
SELECT pg_temp.ok((SELECT v FROM p5 WHERE k = 'vin') = 'ok' AND (SELECT v FROM p5 WHERE k = 'con') = 'ok'
  AND pg_temp.st(pg_temp.id('a1')) = 'ended'
  AND (pg_temp.ret(pg_temp.id('a1')) ->> 'consumido_em') IS NOT NULL,
  'retorno: funciona depois de auth.sessions apagada (linha ended, prova consumida)');

-- ===================== 1 pending/expired sem sid nunca habilita retorno =====================
CREATE TEMP TABLE ls (k text PRIMARY KEY, v text);
SELECT FROM pg_temp.res('l1', 'tl2', 'cor_o');            -- reserva de líder, ainda sem sid
SELECT FROM pg_temp.foto('l');
INSERT INTO ls SELECT 'pend_lider', pg_temp.conm_n(pg_temp.id('l1'), pg_temp.pv('l1'));
INSERT INTO ls SELECT 'pend_plat', pg_temp.conm_n(pg_temp.id('pf'), pg_temp.pv('pf'));
INSERT INTO ls SELECT 'expirada', pg_temp.conm_n(pg_temp.id('fr'), pg_temp.pv('fr'));   -- vencida pelo cron (bloco do cancelamento)
INSERT INTO ls SELECT 'falhou', pg_temp.conm_n(pg_temp.id('c1'), pg_temp.pv('c1'));
INSERT INTO ls SELECT 'vin_expirada', pg_temp.vin_n(pg_temp.id('fr'), pg_temp.sid('fr'), 'cor_o', pg_temp.pv('fr'));
SELECT pg_temp.ok(pg_temp.id('l1') IS NOT NULL
  AND (SELECT count(*) FROM ls WHERE k IN ('pend_lider', 'pend_plat', 'expirada', 'falhou') AND v = 'sem_prova') = 4
  AND (SELECT v FROM ls WHERE k = 'vin_expirada') = 'status_invalido'
  AND pg_temp.igual('l')
  AND pg_temp.st(pg_temp.id('fr')) = 'expired' AND pg_temp.st(pg_temp.id('l1')) = 'pending'
  AND pg_temp.st(pg_temp.id('pf')) = 'pending',
  'legado: pending/expired/failed sem sid nunca habilitam retorno (sem_prova), nada muda');

-- ===================== 1 restore x expirar =====================
-- A: o cron vence primeiro; o retorno ainda funciona (janela de 24 h) e a linha fica 'expired'.
-- B: o retorno vence primeiro; o cron não toca a linha 'ended'.
-- O prazo é trazido para now() só nesta transação (session_replication_role, porque expires_at é imutável).
CREATE TEMP TABLE rx (k text PRIMARY KEY, v text);
SELECT FROM pg_temp.auth_sess('l1', 'cor_o');
INSERT INTO rx SELECT 'vin_a', pg_temp.vin(pg_temp.id('l1'), pg_temp.sid('l1'), 'cor_o', pg_temp.pv('l1'));
SELECT FROM pg_temp.res('k1', 'ges', 'cor_g');
SELECT FROM pg_temp.auth_sess('k1', 'cor_g');
INSERT INTO rx SELECT 'vin_b', pg_temp.vin(pg_temp.id('k1'), pg_temp.sid('k1'), 'cor_g', pg_temp.pv('k1'));
SET LOCAL session_replication_role = replica;
UPDATE public.operational_impersonation_sessions SET expires_at = now() WHERE id = pg_temp.id('l1');
SET LOCAL session_replication_role = origin;
INSERT INTO rx SELECT 'exp_a', (SELECT public.impersonation_expirar())::text;
INSERT INTO rx SELECT 'fim_a_antes', (SELECT ended_at::text FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('l1'));
INSERT INTO rx SELECT 'con_a', pg_temp.conm(pg_temp.id('l1'), pg_temp.pv('l1'));
INSERT INTO rx SELECT 'con_b', pg_temp.conm(pg_temp.id('k1'), pg_temp.pv('k1'));
SET LOCAL session_replication_role = replica;
UPDATE public.operational_impersonation_sessions SET expires_at = now() WHERE id = pg_temp.id('k1');
SET LOCAL session_replication_role = origin;
INSERT INTO rx SELECT 'exp_b', (SELECT public.impersonation_expirar())::text;
INSERT INTO rx SELECT 'replay_a', pg_temp.conm(pg_temp.id('l1'), pg_temp.pv('l1'));
SELECT pg_temp.ok((SELECT v FROM rx WHERE k = 'vin_a') = 'ok' AND (SELECT v FROM rx WHERE k = 'vin_b') = 'ok'
  AND (SELECT v FROM rx WHERE k = 'exp_a') = '1' AND (SELECT v FROM rx WHERE k = 'con_a') = 'ok'
  AND pg_temp.st(pg_temp.id('l1')) = 'expired'
  AND (SELECT ended_at::text FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('l1')) = (SELECT v FROM rx WHERE k = 'fim_a_antes')
  AND (SELECT v FROM rx WHERE k = 'con_b') = 'ok' AND (SELECT v FROM rx WHERE k = 'exp_b') = '0'
  AND pg_temp.st(pg_temp.id('k1')) = 'ended'
  AND (SELECT v FROM rx WHERE k = 'replay_a') = 'ja_usada'
  AND NOT pg_temp.tem_auth('l1') AND NOT pg_temp.tem_auth('k1'),
  'restore x expirar: um so vence, estado final coerente nas duas ordens (expired ou ended), prova usada uma vez');

-- ===================== 1 plataforma (chave OFF) intacta =====================
CREATE TEMP TABLE pl (k text PRIMARY KEY, v text);
SELECT FROM pg_temp.auth_sess('pf', 'fin_a');
INSERT INTO pl SELECT 'reservar', pg_temp.res(NULL, 'plat_p', 'jur_a');
INSERT INTO pl SELECT 'vincular', pg_temp.vin(pg_temp.id('pf'), pg_temp.sid('pf'), 'fin_a', pg_temp.pv('pf'));
INSERT INTO pl SELECT 'finalize', pg_temp.svc(format($q$UPDATE public.operational_impersonation_sessions
    SET status = 'active', auth_session_id = %L, started_at = now() WHERE id = %L RETURNING jsonb_build_object('st', status)$q$,
  pg_temp.sid('pf'), pg_temp.id('pf'))) ->> 'st';
INSERT INTO pl SELECT 'end', pg_temp.svc(format($q$UPDATE public.operational_impersonation_sessions
    SET status = 'ended', ended_at = now() WHERE id = %L RETURNING jsonb_build_object('st', status)$q$, pg_temp.id('pf'))) ->> 'st';
SELECT pg_temp.ok((SELECT v FROM pl WHERE k = 'reservar') = 'so_lider'
  AND (SELECT v FROM pl WHERE k = 'vincular') = 'sem_validade'
  AND (SELECT v FROM pl WHERE k = 'finalize') = 'active' AND (SELECT v FROM pl WHERE k = 'end') = 'ended'
  AND (SELECT expires_at FROM public.operational_impersonation_sessions WHERE id = pg_temp.id('pf')) IS NULL
  AND pg_temp.ret(pg_temp.id('pf')) IS NULL AND pg_temp.n_ret() >= 0,
  'plataforma (chave OFF): fluxo anterior start/finalize/end igual, sem validade; RPCs novas recusam a plataforma');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
