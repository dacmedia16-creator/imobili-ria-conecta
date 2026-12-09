-- Suíte da 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3 — decisões #3417 e #3433).
-- Rodar SEMPRE pelo runner (transação desfeita): bash supabase/tests/run-entrar-como-revogacao.sh <container>
-- Ordem no runner: montagem (F1) -> F1 -> F2 -> F2b -> ESTA migration -> confirmação chave OFF -> rollback
--   -> ESTA migration -> texto do rollback (rb_texto, gerado pelo runner a partir do arquivo REAL) -> suíte.
-- TOTAL = 15 = registrar ok (1) + recusas sem escrita (1) + papéis do navegador (1) + pending recente (1)
--            + bind não persistiu (1) + pending antigo e cruzamento com o vencimento (1)
--            + reserva vencida antes da compensação (1) + vínculo ativo preservado e retorno (1)
--            + idempotência (1) + marca sem intenção / plataforma (1) + status inválido (1) + cron (1)
--            + emissão em trânsito durante o vencimento (1) + emissão em trânsito durante o rollback (1)
--            + sessão marcada criada DEPOIS da conclusão (commit atrasado do Auth) (1).
-- Decisão #3433: sem prazo como garantia. "Concluir" é só marcador de auditoria (linha terminal e Auth relido
-- sem sessão marcada); a varredura revoga SEMPRE qualquer sessão com a marca de qualquer intenção, inclusive
-- concluída. Decisão #3443: o rollback é NÃO destrutivo (recusa sem chave OFF confirmada; impede novas
-- intenções; tabela, reconciliador e cron ficam instalados e seguem revogando depois dele).
-- Rótulos: entrar_como_revogacao.catalogo.txt (kit v3). Saída: só ok/FALHA. Fixtures fictícias ecp-* da
-- montagem da F1. Nenhuma marca, token ou dado pessoal é impresso.
-- "Sessão Auth" aqui = linha em auth.sessions com user_agent, exatamente o que o GoTrue grava no verifyOtp
-- (comprovado no GoTrue v2.197.0 descartável: o User-Agent do /verify vira auth.sessions.user_agent).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.sid(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ecr-sid-' || _k)::uuid $$;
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
-- Registrar a intenção; guarda a marca (só em tabela temporária, nunca impressa).
CREATE TEMP TABLE marcas(k text PRIMARY KEY, marca uuid);
CREATE FUNCTION pg_temp.reg(_k text, _ator text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
  x := pg_temp.svc(format('SELECT public.impersonation_revogar_registrar(%L, %L)', pg_temp.id(_k), pg_temp.u(_ator)));
  IF (x ->> 'ok')::boolean THEN
    INSERT INTO marcas VALUES (_k, (x ->> 'marca')::uuid);
  END IF;
  RETURN coalesce(x ->> 'motivo', 'erro:' || coalesce(x ->> 'erro', '?'));
END $$;
CREATE FUNCTION pg_temp.rec(_k text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT pg_temp.svc(CASE WHEN _k IS NULL THEN 'SELECT public.impersonation_revogar_reconciliar()'
                     ELSE format('SELECT public.impersonation_revogar_reconciliar(%L)', pg_temp.id(_k)) END) $$;
CREATE FUNCTION pg_temp.can(_k text, _ator text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(x ->> 'motivo', 'erro') FROM pg_temp.svc(format('SELECT public.impersonation_cancelar_reserva(%L, %L)',
    pg_temp.id(_k), pg_temp.u(_ator))) x $$;
CREATE FUNCTION pg_temp.ua(_k text) RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT 'entrar-como/' || (SELECT marca FROM marcas WHERE k = _k)::text $$;
-- Sessão Auth criada pelo verifyOtp do servidor (com a marca) ou login normal (user_agent de navegador).
CREATE FUNCTION pg_temp.sess(_s text, _alvo text, _ua text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at, user_agent)
  VALUES (pg_temp.sid(_s), pg_temp.u(_alvo), now(), now(), _ua) $$;
CREATE FUNCTION pg_temp.viva(_s text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT EXISTS (SELECT 1 FROM auth.sessions WHERE id = pg_temp.sid(_s)) $$;
CREATE FUNCTION pg_temp.st(_k text) RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT status FROM public.operational_impersonation_sessions WHERE id = pg_temp.id(_k) $$;
CREATE FUNCTION pg_temp.int(_k text) RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT to_jsonb(v) - 'marca' FROM public.operational_impersonation_revogacao v WHERE v.sessao_id = pg_temp.id(_k) $$;
-- Envelhece a reserva (só nesta transação; expires_at é imutável fora de replica e o CHECK exige
-- expires_at <= requested_at + 30 min, então os dois andam juntos).
CREATE FUNCTION pg_temp.envelhecer(_k text, _min int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE public.operational_impersonation_sessions
     SET requested_at = requested_at - make_interval(mins => _min), expires_at = expires_at - make_interval(mins => _min)
   WHERE id = pg_temp.id(_k);
  SET LOCAL session_replication_role = origin;
END $$;
-- Envelhece TODAS as intenções em 25 h (só nesta transação): condição de idade do rollback (#3433).
CREATE FUNCTION pg_temp.envelhecer_intencoes() RETURNS void LANGUAGE sql AS $$
  UPDATE public.operational_impersonation_revogacao SET registrado_em = registrado_em - interval '25 hours' $$;
-- Confirmação explícita de chave OFF para o rollback (o banco não enxerga a env do servidor).
CREATE FUNCTION pg_temp.chave(_v text) RETURNS void LANGUAGE sql AS
  $$ SELECT set_config('entrar_como.chave_lideres', _v, false) $$;
-- Roda o arquivo REAL de rollback (texto) numa subtransação; devolve 'ok' ou SQLSTATE|mensagem.
CREATE FUNCTION pg_temp.rollback_real() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE (SELECT t FROM rb_texto);
  RETURN 'ok';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE || '|' || SQLERRM;
END $$;
CREATE FUNCTION pg_temp.expirar() RETURNS int LANGUAGE sql AS
  $$ SELECT (pg_temp.svc('SELECT to_jsonb(public.impersonation_expirar())') #>> '{}')::int $$;
-- Foto de "nada gravado": sessões, intenções e auth.sessions (linhas inteiras, só md5).
CREATE FUNCTION pg_temp.fp() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce((SELECT string_agg(s::text, ',' ORDER BY s.id) FROM public.operational_impersonation_sessions s), ''))
      || md5(coalesce((SELECT string_agg(v::text, ',' ORDER BY v.sessao_id) FROM public.operational_impersonation_revogacao v), ''))
      || md5(coalesce((SELECT string_agg(a::text, ',' ORDER BY a.id) FROM auth.sessions a), '')) $$;
CREATE TEMP TABLE c(k text PRIMARY KEY, v text);
GRANT ALL ON c TO authenticated, anon, service_role;

-- ===================== 1 registrar ok =====================
INSERT INTO c SELECT 'r1', pg_temp.res('a1', 'ges', 'cor_g');
INSERT INTO c SELECT 'n_auth', (SELECT count(*) FROM auth.sessions)::text;
INSERT INTO c SELECT 'reg1', pg_temp.reg('a1', 'ges');
SELECT pg_temp.ok(
  (SELECT v FROM c WHERE k = 'r1') = 'ok' AND (SELECT v FROM c WHERE k = 'reg1') = 'ok'
  AND (SELECT marca FROM marcas WHERE k = 'a1') IS NOT NULL
  AND pg_temp.int('a1') ->> 'target_user_id' = pg_temp.u('cor_g')::text
  AND pg_temp.int('a1') ->> 'actor_user_id' = pg_temp.u('ges')::text
  AND pg_temp.int('a1') ->> 'organization_id' = '00000000-0000-4000-8000-000000000001'
  AND (pg_temp.int('a1') ->> 'tentativas')::int = 0 AND pg_temp.int('a1') ->> 'concluido_em' IS NULL
  AND NOT (pg_temp.int('a1') ? 'otp_vence_em')
  AND pg_temp.st('a1') = 'pending'
  AND (SELECT count(*) FROM auth.sessions)::text = (SELECT v FROM c WHERE k = 'n_auth'),
  'registrar: intencao duravel gravada para a reserva pending do proprio lider ANTES de qualquer sessao Auth, marca aleatoria devolvida');

-- ===================== 2 recusas do registrar sem escrita =====================
INSERT INTO c SELECT 'fp2', pg_temp.fp();
INSERT INTO c SELECT 'alheia', pg_temp.reg('a1', 'tl');
INSERT INTO c SELECT 'dup', pg_temp.reg('a1', 'ges');
INSERT INTO c SELECT 'nulo', coalesce(pg_temp.svc('SELECT public.impersonation_revogar_registrar(NULL, NULL)') ->> 'motivo', '?');
INSERT INTO c SELECT 'inexistente', coalesce(pg_temp.svc(format('SELECT public.impersonation_revogar_registrar(%L, %L)',
  md5('ecr-nada')::uuid, pg_temp.u('ges'))) ->> 'motivo', '?');
INSERT INTO c SELECT 'fp2c', pg_temp.fp();
-- Linha da PLATAFORMA (fluxo anterior: INSERT direto do servidor, sem validade).
INSERT INTO ids SELECT 'plat', (pg_temp.svc(format($q$INSERT INTO public.operational_impersonation_sessions
  (organization_id, actor_user_id, target_user_id, status) VALUES ('00000000-0000-4000-8000-000000000001', %L, %L, 'pending')
  RETURNING jsonb_build_object('id', id)$q$, pg_temp.u('plat_p'), pg_temp.u('fin_a'))) ->> 'id')::uuid;
INSERT INTO c SELECT 'fp2b', pg_temp.fp();
INSERT INTO c SELECT 'plat', pg_temp.reg('plat', 'plat_p');
SELECT pg_temp.ok(
  (SELECT v FROM c WHERE k = 'alheia') = 'nao_e_sua' AND (SELECT v FROM c WHERE k = 'dup') = 'ja_registrada'
  AND (SELECT v FROM c WHERE k = 'nulo') = 'parametros' AND (SELECT v FROM c WHERE k = 'inexistente') = 'sessao_inexistente'
  AND (SELECT v FROM c WHERE k = 'plat') = 'so_lider'
  AND pg_temp.id('plat') IS NOT NULL
  AND (SELECT v FROM c WHERE k = 'fp2') = (SELECT v FROM c WHERE k = 'fp2c')
  AND (SELECT v FROM c WHERE k = 'fp2b') = pg_temp.fp()
  AND (SELECT count(*) FROM marcas) = 1,
  'registrar recusa: reserva alheia, duplicada, parametros nulos, inexistente e linha da plataforma -> codigo fixo, nada gravado');

-- ===================== 3 papéis do navegador =====================
INSERT INTO c SELECT 'fp3', pg_temp.fp();
INSERT INTO c SELECT 'nav', string_agg(x, ',' ORDER BY x) FROM (
  SELECT pg_temp.nav('authenticated', pg_temp.u('ges'), format('SELECT public.impersonation_revogar_registrar(%L, %L)', pg_temp.id('a1'), pg_temp.u('ges'))) x
  UNION ALL SELECT pg_temp.nav('authenticated', pg_temp.u('ges'), 'SELECT public.impersonation_revogar_reconciliar()')
  UNION ALL SELECT pg_temp.nav('anon', NULL, 'SELECT public.impersonation_revogar_reconciliar()')
  UNION ALL SELECT pg_temp.nav('anon', NULL, format('SELECT public.impersonation_revogar_registrar(%L, %L)', pg_temp.id('a1'), pg_temp.u('ges')))
  UNION ALL SELECT pg_temp.nav('authenticated', pg_temp.u('ges'), 'SELECT count(*) FROM public.operational_impersonation_revogacao')
  UNION ALL SELECT pg_temp.nav('service_role', NULL, 'SELECT count(*) FROM public.operational_impersonation_revogacao')
  UNION ALL SELECT pg_temp.nav('authenticated', pg_temp.u('ges'), 'DELETE FROM public.operational_impersonation_revogacao')) q;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'nav') = '42501,42501,42501,42501,42501,42501,42501'
  AND (SELECT v FROM c WHERE k = 'fp3') = pg_temp.fp(),
  'papeis: authenticated/anon nao registram nem reconciliam; tabela de intencoes fechada ate para service_role -> 42501, nada gravado');

-- ===================== 4 pending recente: o start pode estar em andamento =====================
SELECT FROM pg_temp.sess('s1', 'cor_g', pg_temp.ua('a1'));             -- criada pelo verifyOtp do servidor
SELECT FROM pg_temp.sess('n1', 'cor_g', 'Mozilla/5.0 (ensaio)');       -- login normal independente do corretor
INSERT INTO c SELECT 'rec4', pg_temp.rec('a1')::text;
SELECT pg_temp.ok((pg_temp.rec('a1') ->> 'abertas')::int = 1
  AND ((SELECT v FROM c WHERE k = 'rec4')::jsonb ->> 'revogadas')::int = 0
  AND ((SELECT v FROM c WHERE k = 'rec4')::jsonb ->> 'ok')::boolean = false
  AND pg_temp.viva('s1') AND pg_temp.viva('n1')
  AND (pg_temp.int('a1') ->> 'tentativas')::int = 0 AND pg_temp.int('a1') ->> 'concluido_em' IS NULL,
  'reconciliar: reserva pending com menos de 2 min nao e tocada (start em andamento); intencao segue aberta, sem tentativa contada');

-- ===================== 5 bind não persistiu, logout falhou: reserva cancelada, reconciliador revoga =====================
SELECT FROM pg_temp.sess('x1', 'cor_t', pg_temp.ua('a1'));             -- mesma marca em OUTRO usuário: não é do alvo
INSERT INTO c SELECT 'can5', pg_temp.can('a1', 'ges');
INSERT INTO c SELECT 'rec5', pg_temp.rec('a1')::text;
INSERT INTO c SELECT 'rec5b', pg_temp.rec('a1')::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'can5') = 'ok' AND pg_temp.st('a1') = 'failed'
  AND (SELECT v FROM c WHERE k = 'rec5')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 1, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'rec5b')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND NOT pg_temp.viva('s1') AND pg_temp.viva('n1') AND pg_temp.viva('x1')
  AND pg_temp.int('a1') ->> 'concluido_em' IS NOT NULL AND (pg_temp.int('a1') ->> 'tentativas')::int = 1,
  'reconciliar: bind nao persistido (failed, sem sid) -> sessao marcada do alvo revogada e conferida no Auth; login independente e marca em outro usuario intactos');

-- ===================== 6 pending antigo: revoga mas só conclui depois de terminal (cruzamento com o vencimento) =====================
INSERT INTO c SELECT 'r6', pg_temp.res('a6', 'tl', 'cor_t') || '|' || pg_temp.reg('a6', 'tl');
SELECT FROM pg_temp.sess('s6', 'cor_t', pg_temp.ua('a6'));
SELECT FROM pg_temp.envelhecer('a6', 3);
INSERT INTO c SELECT 'rec6a', pg_temp.rec(NULL)::text;
INSERT INTO c SELECT 'viva6a', pg_temp.viva('s6')::text;
INSERT INTO c SELECT 'int6a', coalesce(pg_temp.int('a6') ->> 'concluido_em', '-') || '|' || (pg_temp.int('a6') ->> 'tentativas');
SELECT FROM pg_temp.envelhecer('a6', 28);                              -- requested_at -31 min: venceu
INSERT INTO c SELECT 'exp6', pg_temp.expirar()::text;
INSERT INTO c SELECT 'rec6b', pg_temp.rec(NULL)::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'r6') = 'ok|ok'
  AND (SELECT v FROM c WHERE k = 'rec6a')::jsonb = '{"ok": false, "abertas": 1, "revogadas": 1, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'viva6a') = 'false'
  AND (SELECT v FROM c WHERE k = 'int6a') = '-|1'
  AND (SELECT v FROM c WHERE k = 'exp6') = '1' AND pg_temp.st('a6') = 'expired'
  AND (SELECT v FROM c WHERE k = 'rec6b')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND pg_temp.int('a6') ->> 'concluido_em' IS NOT NULL AND (pg_temp.int('a6') ->> 'tentativas')::int = 2
  AND pg_temp.viva('x1'),
  'reconciliar: pending com 2 min ou mais -> revoga a sessao marcada mas so conclui com a linha terminal; apos o vencimento conclui na retentativa');

-- ===================== 7 reserva venceu ANTES da compensação: expirar não acha sid, reconciliador revoga =====================
INSERT INTO c SELECT 'r7', pg_temp.res('a7', 'tl2', 'cor_o') || '|' || pg_temp.reg('a7', 'tl2');
SELECT FROM pg_temp.sess('s7', 'cor_o', pg_temp.ua('a7'));
SELECT FROM pg_temp.sess('n7', 'cor_o', 'Mozilla/5.0 (ensaio)');
SELECT FROM pg_temp.envelhecer('a7', 31);
INSERT INTO c SELECT 'exp7', pg_temp.expirar()::text;
INSERT INTO c SELECT 'viva7', pg_temp.viva('s7')::text;                 -- F1 sozinha não revoga (linha sem sid)
INSERT INTO c SELECT 'rec7', pg_temp.rec(NULL)::text;
INSERT INTO c SELECT 'rec7b', pg_temp.rec(NULL)::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'r7') = 'ok|ok' AND (SELECT v FROM c WHERE k = 'exp7') = '1'
  AND pg_temp.st('a7') = 'expired' AND (SELECT v FROM c WHERE k = 'viva7') = 'true'
  AND (SELECT v FROM c WHERE k = 'rec7')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 1, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'rec7b')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND NOT pg_temp.viva('s7') AND pg_temp.viva('n7') AND pg_temp.int('a7') ->> 'concluido_em' IS NOT NULL,
  'reconciliar: reserva vencida pelo cron da F1 antes da compensacao (sem sid na linha) -> sessao marcada revogada e conferida; login independente intacto');

-- ===================== 8 vínculo ativo preservado; retorno encerra e o reconciliador conclui =====================
INSERT INTO c SELECT 'r8', pg_temp.res('a8', 'ges', 'cor_g') || '|' || pg_temp.reg('a8', 'ges');
SELECT FROM pg_temp.sess('s8', 'cor_g', pg_temp.ua('a8'));
INSERT INTO c SELECT 'vin8', coalesce(pg_temp.svc(format('SELECT public.impersonation_vincular(%L, %L, %L, %L::bytea)',
  pg_temp.id('a8'), pg_temp.sid('s8'), pg_temp.u('cor_g'), sha256('\x08'::bytea))) ->> 'motivo', '?');
SELECT FROM pg_temp.envelhecer('a8', 3);
INSERT INTO c SELECT 'rec8a', pg_temp.rec('a8')::text;
INSERT INTO c SELECT 'viva8a', pg_temp.viva('s8')::text;
INSERT INTO c SELECT 'con8', coalesce(pg_temp.svc(format('SELECT public.impersonation_retorno_consumir(%L, %L::bytea)',
  pg_temp.id('a8'), sha256('\x08'::bytea))) ->> 'motivo', '?');
INSERT INTO c SELECT 'rec8b', pg_temp.rec('a8')::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'r8') = 'ok|ok' AND (SELECT v FROM c WHERE k = 'vin8') = 'ok'
  AND (SELECT v FROM c WHERE k = 'rec8a')::jsonb = '{"ok": false, "abertas": 1, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'viva8a') = 'true'
  AND (SELECT v FROM c WHERE k = 'con8') = 'ok' AND pg_temp.st('a8') = 'ended' AND NOT pg_temp.viva('s8')
  AND (SELECT v FROM c WHERE k = 'rec8b')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND pg_temp.int('a8') ->> 'concluido_em' IS NOT NULL AND pg_temp.viva('n1'),
  'reconciliar: sessao vinculada (active no prazo) preservada; depois do retorno (ended) a intencao conclui sem tocar o login independente');

-- ===================== 9 idempotência =====================
INSERT INTO c SELECT 'fp9', pg_temp.fp();
INSERT INTO c SELECT 'rec9', pg_temp.rec(NULL)::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'rec9')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'fp9') = pg_temp.fp(),
  'reconciliar: sem intencao aberta, repeticao nao grava nada (idempotente)');

-- ===================== 10 marca sem intenção e plataforma: nada tocado =====================
SELECT FROM pg_temp.sess('f10', 'fin_a', 'entrar-como/' || md5('ecr-forjada')::uuid::text);   -- alvo da plataforma
SELECT FROM pg_temp.sess('f10b', 'cor_t', 'entrar-como/' || md5('ecr-forjada')::uuid::text);
INSERT INTO c SELECT 'fp10', pg_temp.fp();
INSERT INTO c SELECT 'rec10', pg_temp.rec(NULL)::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'rec10')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'fp10') = pg_temp.fp() AND pg_temp.viva('f10') AND pg_temp.viva('f10b')
  AND pg_temp.st('plat') = 'pending',
  'reconciliar: user_agent com marca sem intencao registrada e sessao da plataforma nao sao tocados');

-- ===================== 11 status inválido =====================
INSERT INTO c SELECT 'r11', pg_temp.res('a11', 'tl2', 'sub_g');
INSERT INTO c SELECT 'can11', pg_temp.can('a11', 'tl2');
INSERT INTO c SELECT 'fp11', pg_temp.fp();
INSERT INTO c SELECT 'reg11', pg_temp.reg('a11', 'tl2');
INSERT INTO c SELECT 'reg11b', pg_temp.reg('a6', 'tl');                 -- expired
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'r11') = 'ok' AND (SELECT v FROM c WHERE k = 'can11') = 'ok'
  AND (SELECT v FROM c WHERE k = 'reg11') = 'status_invalido' AND (SELECT v FROM c WHERE k = 'reg11b') = 'status_invalido'
  AND (SELECT v FROM c WHERE k = 'fp11') = pg_temp.fp(),
  'registrar recusa: reserva failed ou expired -> status_invalido, nada gravado');

-- ===================== 12 cron =====================
SELECT pg_temp.ok(
  (SELECT count(*) FROM cron.job WHERE jobname = 'impersonation-revogar' AND schedule = '* * * * *'
     AND command = 'select public.impersonation_revogar_reconciliar()') = 1
  AND (SELECT count(*) FROM cron.job WHERE jobname = 'impersonation-expirar') = 1,
  'cron: impersonation-revogar a cada minuto (retentativa duravel) e impersonation-expirar da F1 intacto');

-- ===================== 15 sessão marcada criada DEPOIS da conclusão (decisão #3433) =====================
-- Simula um commit atrasado do Auth: a intenção já foi concluída (marcador) há muito tempo; uma sessão com a
-- marca aparece depois. A varredura do cron (sem argumento) e a chamada imediata (com a sessão) a revogam.
-- Concluir não é desligar: o marcador continua, a contagem de tentativas sobe, nada mais é tocado.
INSERT INTO c SELECT 'conc15', coalesce(pg_temp.int('a7') ->> 'concluido_em', '-');
UPDATE public.operational_impersonation_revogacao
   SET registrado_em = registrado_em - interval '30 days', concluido_em = concluido_em - interval '30 days'
 WHERE sessao_id = pg_temp.id('a7');
INSERT INTO c SELECT 'tent15', pg_temp.int('a7') ->> 'tentativas';
SELECT FROM pg_temp.sess('s15', 'cor_o', pg_temp.ua('a7'));            -- commit atrasado do Auth
SELECT FROM pg_temp.sess('n15', 'cor_o', 'Mozilla/5.0 (ensaio 15)');
SELECT FROM pg_temp.sess('x15', 'cor_g', pg_temp.ua('a7'));            -- mesma marca em OUTRO usuário
INSERT INTO c SELECT 'rec15a', pg_temp.rec(NULL)::text;
INSERT INTO c SELECT 'viva15a', pg_temp.viva('s15')::text;
SELECT FROM pg_temp.sess('s15b', 'cor_o', pg_temp.ua('a7'));           -- mais uma, agora pela chamada imediata
INSERT INTO c SELECT 'rec15b', pg_temp.rec('a7')::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'conc15') <> '-'
  AND (SELECT v FROM c WHERE k = 'rec15a')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 1, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'viva15a') = 'false'
  AND (SELECT v FROM c WHERE k = 'rec15b')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 1, "sem_confirmacao": 0}'::jsonb
  AND NOT pg_temp.viva('s15b') AND pg_temp.viva('n15') AND pg_temp.viva('x15') AND pg_temp.viva('n7')
  AND pg_temp.int('a7') ->> 'concluido_em' IS NOT NULL
  AND (pg_temp.int('a7') ->> 'tentativas')::int = (SELECT v FROM c WHERE k = 'tent15')::int + 2,
  'sessao marcada criada apos a conclusao (commit atrasado): cron e chamada imediata a revogam; login independente intacto');

-- ===================== 13 emissão Auth em trânsito durante o vencimento (decisão #3433) =====================
-- Reserva e intenção gravadas; o verifyOtp ainda não confirmou no GoTrue quando a reserva vence e o cron
-- roda. Sem sessão visível e com a linha terminal, a intenção recebe o MARCADOR de conclusão — mas isso não
-- desliga nada: quando o commit do GoTrue chega, a próxima rodada (cron, sem argumento) revoga a sessão.
INSERT INTO c SELECT 'r13', pg_temp.res('a13', 'ges', 'cor_g') || '|' || pg_temp.reg('a13', 'ges');
SELECT FROM pg_temp.envelhecer('a13', 31);
INSERT INTO c SELECT 'exp13', pg_temp.expirar()::text;
INSERT INTO c SELECT 'rec13a', pg_temp.rec('a13')::text;                -- nenhuma sessão ainda (em trânsito)
INSERT INTO c SELECT 'int13a', coalesce(pg_temp.int('a13') ->> 'concluido_em', '-');
SELECT FROM pg_temp.sess('s13', 'cor_g', pg_temp.ua('a13'));           -- o GoTrue confirma a sessão agora
SELECT FROM pg_temp.sess('n13', 'cor_g', 'Mozilla/5.0 (ensaio 13)');   -- login independente no mesmo instante
INSERT INTO c SELECT 'rec13b', pg_temp.rec(NULL)::text;
INSERT INTO c SELECT 'viva13b', pg_temp.viva('s13')::text;
INSERT INTO c SELECT 'rec13c', pg_temp.rec(NULL)::text;
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'r13') = 'ok|ok' AND (SELECT v FROM c WHERE k = 'exp13') = '1'
  AND pg_temp.st('a13') = 'expired'
  AND (SELECT v FROM c WHERE k = 'rec13a')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'int13a') <> '-'
  AND (SELECT v FROM c WHERE k = 'rec13b')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 1, "sem_confirmacao": 0}'::jsonb
  AND (SELECT v FROM c WHERE k = 'viva13b') = 'false'
  AND (SELECT v FROM c WHERE k = 'rec13c')::jsonb = '{"ok": true, "abertas": 0, "revogadas": 0, "sem_confirmacao": 0}'::jsonb
  AND NOT pg_temp.viva('s13') AND pg_temp.viva('n13') AND pg_temp.viva('n1'),
  'transito no vencimento: reserva expirada sem sessao recebe so o marcador; sessao que chega depois e revogada pela varredura');

-- ===================== 14 emissão Auth em trânsito durante o rollback (decisão #3443) =====================
-- Arquivo REAL de rollback, agora NÃO destrutivo. (a) sem a confirmação de chave OFF: recusa, nada alterado;
-- (b) com a chave OFF confirmada e emissão Auth ainda em trânsito (intenção recente): o rollback roda, impede
-- novas intenções e MANTÉM tabela, reconciliador e cron; (c) DEPOIS do rollback, o commit atrasado do GoTrue
-- (sessão com a marca) e outra de intenção concluída há tempo são revogados pelo reconciliador, que continua
-- instalado; uma nova tentativa de registrar intenção é recusada sem gravar nada; logins independentes vivos.
INSERT INTO c SELECT 'r14', pg_temp.res('a14', 'tl', 'cor_t') || '|' || pg_temp.reg('a14', 'tl') || '|' || pg_temp.can('a14', 'tl');
SELECT FROM pg_temp.chave('');
INSERT INTO c SELECT 'fp14', pg_temp.fp();
INSERT INTO c SELECT 'rb14a', pg_temp.rollback_real();
INSERT INTO c SELECT 'fp14a', pg_temp.fp();
INSERT INTO c SELECT 'grant14a', has_function_privilege('service_role', 'public.impersonation_revogar_registrar(uuid,uuid)', 'EXECUTE')::text;
SELECT FROM pg_temp.chave('off');
INSERT INTO c SELECT 'rb14b', pg_temp.rollback_real();
INSERT INTO c SELECT 'obj14', (to_regclass('public.operational_impersonation_revogacao') IS NOT NULL
  AND (SELECT count(*) FROM cron.job WHERE jobname = 'impersonation-revogar' AND schedule = '* * * * *'
         AND command = 'select public.impersonation_revogar_reconciliar()') = 1
  AND to_regprocedure('public.impersonation_revogar_reconciliar(uuid)') IS NOT NULL
  AND to_regprocedure('public.impersonation_revogar_registrar(uuid,uuid)') IS NOT NULL
  AND has_function_privilege('service_role', 'public.impersonation_revogar_reconciliar(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.impersonation_revogar_registrar(uuid,uuid)', 'EXECUTE')
  AND (SELECT count(*) FROM public.operational_impersonation_revogacao WHERE sessao_id = pg_temp.id('a14')) = 1)::text;
SELECT FROM pg_temp.sess('s14', 'cor_t', pg_temp.ua('a14'));           -- commit do GoTrue chega DEPOIS do rollback
SELECT FROM pg_temp.sess('n14', 'cor_t', 'Mozilla/5.0 (ensaio)');
SELECT FROM pg_temp.sess('s14c', 'cor_g', pg_temp.ua('a8'));           -- idem, de intenção concluída há tempo
INSERT INTO c SELECT 'rec14', pg_temp.rec(NULL)::text;                  -- o cron segue rodando depois do rollback
INSERT INTO c SELECT 'r14n', pg_temp.res('a14n', 'tl2', 'sub_g');
INSERT INTO c SELECT 'fp14n', pg_temp.fp();
INSERT INTO c SELECT 'reg14n', pg_temp.reg('a14n', 'tl2');               -- nova intenção: sem EXECUTE
SELECT FROM pg_temp.chave('');
SELECT pg_temp.ok((SELECT v FROM c WHERE k = 'r14') = 'ok|ok|ok'
  AND (SELECT v FROM c WHERE k = 'rb14a') LIKE 'P0001|rollback_chave_ligada'
  AND (SELECT v FROM c WHERE k = 'fp14') = (SELECT v FROM c WHERE k = 'fp14a')
  AND (SELECT v FROM c WHERE k = 'grant14a') = 'true'
  AND (SELECT v FROM c WHERE k = 'rb14b') = 'ok'
  AND (SELECT v FROM c WHERE k = 'obj14') = 'true'
  AND ((SELECT v FROM c WHERE k = 'rec14')::jsonb ->> 'revogadas')::int = 2
  AND ((SELECT v FROM c WHERE k = 'rec14')::jsonb ->> 'sem_confirmacao')::int = 0
  AND NOT pg_temp.viva('s14') AND NOT pg_temp.viva('s14c')
  AND (SELECT v FROM c WHERE k = 'r14n') = 'ok'
  AND (SELECT v FROM c WHERE k = 'reg14n') = 'erro:42501'
  AND (SELECT v FROM c WHERE k = 'fp14n') = pg_temp.fp()
  AND NOT EXISTS (SELECT 1 FROM marcas WHERE k = 'a14n')
  AND pg_temp.viva('n14') AND pg_temp.viva('n1') AND pg_temp.viva('n13') AND pg_temp.viva('x1')
  AND pg_temp.viva('f10') AND pg_temp.viva('f10b'),
  'transito no rollback: recusa sem chave OFF; nao destrutivo, reconciliador e cron revogam a sessao tardia; nova intencao recusada sem gravar');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
