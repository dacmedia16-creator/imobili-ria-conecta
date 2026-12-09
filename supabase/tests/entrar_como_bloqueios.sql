-- Suíte da 20270402120000_entrar_como_bloqueios (cartão t_08e59420, F2 da SPEC t_00bd5f3c §9).
-- Rodar SEMPRE pelo runner (transação desfeita): bash supabase/tests/run-entrar-como-bloqueios.sh
-- Ordem no runner: guarda -> montagem (F1) -> F1 -> F2 -> rollback F2 -> F2 -> ESTA suíte.
-- TOTAL = 25 = 8 auth.users + 2 ended/expired + 3 profiles + 3 user_roles + 9 auditoria/hook/cobertura/RLS.
-- Rótulos: entrar_como_bloqueios.catalogo.txt (kit v3). Saída: só nome, ok/FALHA. Fixtures fictícias
-- (ecp-*@example.test, telefones 5500000000xxx) nas agências de homologação A e B.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa e devolve 'SQLSTATE|mensagem' (só as mensagens fixas das funções; nunca impresso).
CREATE FUNCTION pg_temp.e(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || '|' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.e(text), pg_temp.n(text) TO authenticated, anon, service_role;
-- Navegador do alvo: JWT com sub + session_id (a marca da sessão "entrar como").
CREATE FUNCTION pg_temp.como(_uid uuid, _sid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated',
                    'session_id', _sid)::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('mt.ctx', '', true),
         set_config('role', 'authenticated', true) $$;
-- Mesma marca, mas executando como dono (caminho de uma função SECURITY DEFINER chamada pelo alvo).
CREATE FUNCTION pg_temp.como_definer(_uid uuid, _sid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated',
                    'session_id', _sid)::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('mt.ctx', '', true) $$;
-- GoTrue grava auth.users sem JWT.
CREATE FUNCTION pg_temp.sem_jwt() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true),
         set_config('mt.ctx', '', true) $$;
-- Executa _sql como o navegador do alvo e volta ao dono.
CREATE FUNCTION pg_temp.e_como(_alvo text, _sid text, _sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x text;
BEGIN
  PERFORM pg_temp.como(pg_temp.u(_alvo), md5('ecb-' || _sid)::uuid);
  x := pg_temp.e(_sql);
  RESET ROLE; PERFORM pg_temp.sem_jwt();
  RETURN x;
END $$;
CREATE FUNCTION pg_temp.e_gotrue(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x text;
BEGIN RESET ROLE; PERFORM pg_temp.sem_jwt(); x := pg_temp.e(_sql); RETURN x; END $$;
CREATE FUNCTION pg_temp.au(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(email, '') || '|' || coalesce(phone, '') || '|' || coalesce(encrypted_password, '') || '|'
             || coalesce(email_change, '') || '|' || coalesce(phone_change, ''))
    FROM auth.users WHERE id = pg_temp.u(_k) $$;
CREATE FUNCTION pg_temp.acoes(_sid text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.operational_impersonation_actions a
    JOIN public.operational_impersonation_sessions s ON s.id = a.impersonation_session_id
   WHERE s.auth_session_id = md5('ecb-' || _sid)::uuid $$;

-- ===================== MONTAGEM DAS SESSÕES (servidor, service_role) =====================
--  g   : gestor -> cor_g, active, no prazo           (bloqueios + auditoria)
--  t   : TL     -> cor_t, ended                       (ended permite; escrita e renovação recusadas)
--  s   : TL2    -> sub_g, expired                     (expired permite; renovação recusada)
--  v   : TL2    -> cor_o, active mas vencida (pedida há 40 min, cron ainda não passou)
--  x   : TL     -> aux_t, active; o TL perde a equipe durante a sessão (§10)
--  p   : plataforma -> mix_g, active (sem validade, como hoje)
DO $$
DECLARE k text;
BEGIN
  -- Usuário extra só para o DELETE de controle (sem sessão).
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  VALUES (pg_temp.u('del_x'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ecp-del_x@example.test', jsonb_build_object('organization_id', '00000000-0000-4000-8000-000000000001'::uuid),
          jsonb_build_object('nome', 'Teste del_x'), now(), now(), now());
  FOREACH k IN ARRAY ARRAY['g','t','s','v','x','p'] LOOP
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
    VALUES (md5('ecb-' || k)::uuid,
            pg_temp.u(CASE k WHEN 'g' THEN 'cor_g' WHEN 't' THEN 'cor_t' WHEN 's' THEN 'sub_g'
                             WHEN 'v' THEN 'cor_o' WHEN 'x' THEN 'aux_t' ELSE 'mix_g' END), now(), now());
  END LOOP;
  PERFORM set_config('role', 'service_role', true);
  INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status, requested_at, started_at, auth_session_id)
  SELECT p.organization_id, pg_temp.u(x.ator), p.id, 'active', now() - x.idade, now() - x.idade,
         md5('ecb-' || x.k)::uuid
    FROM (VALUES ('g', 'ges', 'cor_g', interval '1 minute'),
                 ('t', 'tl', 'cor_t', interval '5 minutes'),
                 ('s', 'tl2', 'sub_g', interval '40 minutes'),
                 ('p', 'plat_p', 'mix_g', interval '2 minutes')) AS x(k, ator, alvo, idade)
    JOIN public.profiles p ON p.id = pg_temp.u(x.alvo);
  -- ended (restore de hoje) e expired (cron).
  UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now()
   WHERE auth_session_id = md5('ecb-t')::uuid;
  PERFORM public.impersonation_expirar();   -- s (40 min) -> expired e apaga a auth.sessions dela
  -- Depois do 'ended' do TL, o TL entra no auxiliar; o TL2 (livre) tem uma ativa já vencida em cor_o.
  INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status, requested_at, started_at, auth_session_id)
  SELECT p.organization_id, pg_temp.u(x.ator), p.id, 'active', now() - x.idade, now() - x.idade,
         md5('ecb-' || x.k)::uuid
    FROM (VALUES ('x', 'tl', 'aux_t', interval '1 minute'),
                 ('v', 'tl2', 'cor_o', interval '40 minutes')) AS x(k, ator, alvo, idade)
    JOIN public.profiles p ON p.id = pg_temp.u(x.alvo);
  RESET ROLE;
  IF (SELECT count(*) FROM public.operational_impersonation_sessions
          WHERE auth_session_id IN (SELECT md5('ecb-' || z.y)::uuid FROM unnest(ARRAY['g','t','s','v','x','p']) z(y))) <> 6
     OR (SELECT status FROM public.operational_impersonation_sessions WHERE auth_session_id = md5('ecb-g')::uuid) <> 'active'
     OR (SELECT status FROM public.operational_impersonation_sessions WHERE auth_session_id = md5('ecb-t')::uuid) <> 'ended'
     OR (SELECT status FROM public.operational_impersonation_sessions WHERE auth_session_id = md5('ecb-s')::uuid) <> 'expired'
     OR (SELECT status FROM public.operational_impersonation_sessions WHERE auth_session_id = md5('ecb-v')::uuid) <> 'active' THEN
    RAISE EXCEPTION 'montagem: sessoes incompletas';
  END IF;
END $$;

-- ===================== 8 auth.users (GoTrue: sem JWT) =====================
-- Cada escrita roda num comando e a conferência em OUTRO comando (o comando enxerga o banco do seu início).
CREATE TEMP TABLE x(k text PRIMARY KEY, e text);
CREATE TEMP TABLE au_antes AS SELECT k, pg_temp.au(k) AS h FROM unnest(ARRAY['cor_g','cor_b']) k;
CREATE FUNCTION pg_temp.au_igual(_k text) RETURNS boolean LANGUAGE sql AS $$
  SELECT pg_temp.au(_k) = (SELECT h FROM au_antes WHERE k = _k) $$;

SELECT pg_temp.ok(
  pg_temp.e_gotrue(format('UPDATE auth.users SET email = %L WHERE id = %L', 'ecp-novo-g@example.test', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.e_gotrue(format('UPDATE auth.users SET email_change = %L, email_change_token_new = %L, email_change_sent_at = now() WHERE id = %L',
                              'ecp-novo-g@example.test', 'tok-ecb', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.au_igual('cor_g'),
  'auth.users com sessao ativa: e-mail (inclui email_change) bloqueado e nada muda');
INSERT INTO x SELECT 'email_change_b', pg_temp.e_gotrue(format('UPDATE auth.users SET email_change = %L, email_change_token_new = %L, email_change_sent_at = now() WHERE id = %L',
                          'ecp-novo-b@example.test', 'tok-ecb', pg_temp.u('cor_b')));
INSERT INTO x SELECT 'email_b', pg_temp.e_gotrue(format('UPDATE auth.users SET email = %L WHERE id = %L', 'ecp-novo-b@example.test', pg_temp.u('cor_b')));
SELECT pg_temp.ok(
  (SELECT count(*) FROM x WHERE k IN ('email_change_b', 'email_b') AND e IS NULL) = 2
  AND (SELECT email = 'ecp-novo-b@example.test' AND email_change = 'ecp-novo-b@example.test' FROM auth.users WHERE id = pg_temp.u('cor_b')),
  'auth.users sem sessao (controle): e-mail e email_change gravam');
SELECT pg_temp.ok(
  pg_temp.e_gotrue(format('UPDATE auth.users SET phone = %L WHERE id = %L', '5500000000101', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.e_gotrue(format('UPDATE auth.users SET phone_change = %L, phone_change_token = %L WHERE id = %L', '5500000000102', 'tok', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.au_igual('cor_g'),
  'auth.users com sessao ativa: telefone (inclui phone_change) bloqueado e nada muda');
INSERT INTO x SELECT 'phone_b', pg_temp.e_gotrue(format('UPDATE auth.users SET phone = %L WHERE id = %L', '5500000000103', pg_temp.u('cor_b')));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'phone_b') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'phone_b')
  AND (SELECT phone FROM auth.users WHERE id = pg_temp.u('cor_b')) = '5500000000103',
  'auth.users sem sessao (controle): telefone grava');
SELECT pg_temp.ok(
  pg_temp.e_gotrue(format('UPDATE auth.users SET encrypted_password = %L WHERE id = %L', '$2a$10$ecbecbecbecbecbecbecbeO', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.au_igual('cor_g'),
  'auth.users com sessao ativa: senha bloqueada e nada muda');
INSERT INTO x SELECT 'senha_b', pg_temp.e_gotrue(format('UPDATE auth.users SET encrypted_password = %L WHERE id = %L', '$2a$10$ecbecbecbecbecbecbecbeO', pg_temp.u('cor_b')));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'senha_b') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'senha_b')
  AND (SELECT encrypted_password FROM auth.users WHERE id = pg_temp.u('cor_b')) = '$2a$10$ecbecbecbecbecbecbecbeO',
  'auth.users sem sessao (controle): senha grava');
SELECT pg_temp.ok(
  pg_temp.e_gotrue(format('DELETE FROM auth.users WHERE id = %L', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND EXISTS (SELECT 1 FROM auth.users WHERE id = pg_temp.u('cor_g'))
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = pg_temp.u('cor_g')),
  'auth.users com sessao ativa: DELETE bloqueado e a conta continua');
INSERT INTO x SELECT 'del_x', pg_temp.e_gotrue(format('DELETE FROM auth.users WHERE id = %L', pg_temp.u('del_x')));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'del_x') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'del_x')
  AND NOT EXISTS (SELECT 1 FROM auth.users WHERE id = pg_temp.u('del_x')),
  'auth.users sem sessao (controle): DELETE apaga');

-- ===================== 2 ended / expired permitem =====================
INSERT INTO x SELECT 'ended_t', pg_temp.e_gotrue(format('UPDATE auth.users SET phone = %L, email = %L WHERE id = %L', '5500000000104', 'ecp-novo-t@example.test', pg_temp.u('cor_t')));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'ended_t') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'ended_t')
  AND (SELECT phone FROM auth.users WHERE id = pg_temp.u('cor_t')) = '5500000000104',
  'auth.users com sessao ended: alteracao permitida');
INSERT INTO x SELECT 'expired_s', pg_temp.e_gotrue(format('UPDATE auth.users SET phone = %L, email = %L WHERE id = %L', '5500000000105', 'ecp-novo-s@example.test', pg_temp.u('sub_g')));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'expired_s') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'expired_s')
  AND (SELECT phone FROM auth.users WHERE id = pg_temp.u('sub_g')) = '5500000000105',
  'auth.users com sessao expired: alteracao permitida');

-- ===================== 3 profiles (marca da sessão no JWT) =====================
CREATE TEMP TABLE pf_antes AS SELECT telefone, email FROM public.profiles WHERE id = pg_temp.u('cor_g');
SELECT pg_temp.ok(
  pg_temp.e_como('cor_g', 'g', format('UPDATE public.profiles SET telefone = %L WHERE id = %L', '5500000000106', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND (SELECT telefone FROM public.profiles WHERE id = pg_temp.u('cor_g')) IS NOT DISTINCT FROM (SELECT telefone FROM pf_antes),
  'profiles com sessao marcada: telefone bloqueado e nada muda');
SELECT pg_temp.ok(
  pg_temp.e_como('cor_g', 'g', format('UPDATE public.profiles SET email = %L WHERE id = %L', 'ecp-outro@example.test', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND (SELECT email FROM public.profiles WHERE id = pg_temp.u('cor_g')) IS NOT DISTINCT FROM (SELECT email FROM pf_antes),
  'profiles com sessao marcada: e-mail bloqueado e nada muda');
INSERT INTO x SELECT 'pf_ig', pg_temp.e_como('cor_g', 'g', format('UPDATE public.profiles SET pagina_pessoal_url = %L WHERE id = %L', 'https://ecb.example.test/ig', pg_temp.u('cor_g')));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'pf_ig') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'pf_ig')
  AND (SELECT pagina_pessoal_url FROM public.profiles WHERE id = pg_temp.u('cor_g')) = 'https://ecb.example.test/ig',
  'profiles com sessao marcada: outra coluna grava');

-- ===================== 3 user_roles (marca da sessão no JWT) =====================
-- UPDATE pelo caminho que a RLS libera ao próprio corretor (preferência de aviso); INSERT e DELETE pelo
-- caminho de uma função SECURITY DEFINER (dono, RLS não se aplica): quem barra é o gatilho, não a RLS.
CREATE TEMP TABLE ur_antes AS SELECT md5(string_agg(id::text || role::text || notificar_whatsapp::text, ',' ORDER BY id)) h,
  count(*) c FROM public.user_roles WHERE user_id = pg_temp.u('cor_g');
CREATE FUNCTION pg_temp.ur_igual() RETURNS boolean LANGUAGE sql AS $$
  SELECT (SELECT md5(string_agg(id::text || role::text || notificar_whatsapp::text, ',' ORDER BY id))
            FROM public.user_roles WHERE user_id = pg_temp.u('cor_g')) = (SELECT h FROM ur_antes) $$;
CREATE FUNCTION pg_temp.e_definer(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE x text;
BEGIN
  RESET ROLE; PERFORM pg_temp.como_definer(pg_temp.u('cor_g'), md5('ecb-g')::uuid);
  x := pg_temp.e(_sql); PERFORM pg_temp.sem_jwt(); RETURN x;
END $$;
SELECT pg_temp.ok(
  pg_temp.e_definer(format('INSERT INTO public.user_roles (organization_id, user_id, role) SELECT organization_id, id, %L FROM public.profiles WHERE id = %L',
                           'gestor', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.ur_igual(),
  'user_roles com sessao marcada: insert bloqueado e nada muda');
SELECT pg_temp.ok(
  pg_temp.e_como('cor_g', 'g', format('UPDATE public.user_roles SET notificar_whatsapp = NOT notificar_whatsapp WHERE user_id = %L', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.ur_igual(),
  'user_roles com sessao marcada: update bloqueado e nada muda');
SELECT pg_temp.ok(
  pg_temp.e_definer(format('DELETE FROM public.user_roles WHERE user_id = %L', pg_temp.u('cor_g'))) = '42501|entrar_como_bloqueado'
  AND pg_temp.ur_igual() AND (SELECT c FROM ur_antes) >= 1,
  'user_roles com sessao marcada: delete bloqueado e nada muda');

-- ===================== 9 auditoria, hook, cobertura, RLS =====================
-- 1) Escrita recusada: sessão vencida (ainda active), encerrada, e líder que perdeu a equipe (§10).
CREATE TEMP TABLE cl_antes AS SELECT count(*) c FROM public.clientes;
CREATE TEMP TABLE ac_antes AS SELECT count(*) c FROM public.operational_impersonation_actions;
DELETE FROM public.team_co_leaders WHERE team_id = pg_temp.t('aux') AND user_id = pg_temp.u('tl');
SELECT pg_temp.ok(
  pg_temp.e_como('cor_o', 'v', format('INSERT INTO public.clientes (nome) VALUES (%L)', 'ECB-VALOR-V')) = '42501|sessao_como_expirada'
  AND pg_temp.e_como('cor_t', 't', format('INSERT INTO public.clientes (nome) VALUES (%L)', 'ECB-VALOR-T')) = '42501|sessao_como_expirada'
  AND pg_temp.e_como('aux_t', 'x', format('INSERT INTO public.clientes (nome) VALUES (%L)', 'ECB-VALOR-X')) = '42501|sessao_como_expirada'
  AND (SELECT count(*) FROM public.clientes) = (SELECT c FROM cl_antes)
  AND (SELECT count(*) FROM public.operational_impersonation_actions) = (SELECT c FROM ac_antes),
  'auditoria: escrita com sessao vencida, encerrada ou sem direito -> sessao_como_expirada e nada gravado');

-- 2) Escrita no prazo: auditada (ator, alvo, tabela, operação, registro).
CREATE TEMP TABLE cl_g AS SELECT gen_random_uuid() AS id;
CREATE TEMP TABLE esc_g (passo int, e text);
INSERT INTO esc_g SELECT 1, pg_temp.e_como('cor_g', 'g', format('INSERT INTO public.clientes (id, nome, telefone, email) VALUES (%L, %L, %L, %L)',
  (SELECT id FROM cl_g), 'ECB-VALOR-NOME', '5500000000999', 'ecb-valor@example.test'));
INSERT INTO esc_g SELECT 2, pg_temp.e_como('cor_g', 'g', format('UPDATE public.clientes SET nome = %L WHERE id = %L', 'ECB-VALOR-NOVO', (SELECT id FROM cl_g)));
SELECT pg_temp.ok((SELECT count(*) FROM esc_g WHERE e IS NULL) = 2
  AND (SELECT nome FROM public.clientes WHERE id = (SELECT id FROM cl_g)) = 'ECB-VALOR-NOVO'
  AND EXISTS (SELECT 1 FROM public.operational_impersonation_actions a
               JOIN public.operational_impersonation_sessions s ON s.id = a.impersonation_session_id
              WHERE s.auth_session_id = md5('ecb-g')::uuid AND a.actor_user_id = pg_temp.u('ges')
                AND a.target_user_id = pg_temp.u('cor_g') AND a.table_name = 'clientes' AND a.operation = 'INSERT'
                AND a.record_id = (SELECT id FROM cl_g)::text)
  AND EXISTS (SELECT 1 FROM public.operational_impersonation_actions a
              WHERE a.actor_user_id = pg_temp.u('ges') AND a.target_user_id = pg_temp.u('cor_g')
                AND a.table_name = 'clientes' AND a.operation = 'UPDATE' AND a.record_id = (SELECT id FROM cl_g)::text),
  'auditoria: escrita no prazo registrada com ator, alvo, tabela, operacao e registro');

-- 3) changed_columns: só nomes de colunas reais da tabela; UPDATE traz a coluna mudada e não a intocada.
SELECT pg_temp.ok(
  (SELECT bool_and(a.changed_columns IS NOT NULL
        AND a.changed_columns <@ (SELECT array_agg(column_name::text) FROM information_schema.columns
                                   WHERE table_schema = 'public' AND table_name = 'clientes'))
     FROM public.operational_impersonation_actions a WHERE a.record_id = (SELECT id FROM cl_g)::text)
  AND (SELECT changed_columns @> ARRAY['nome', 'telefone', 'email'] FROM public.operational_impersonation_actions
        WHERE record_id = (SELECT id FROM cl_g)::text AND operation = 'INSERT')
  AND (SELECT 'nome' = ANY(changed_columns) AND NOT ('telefone' = ANY(changed_columns))
         FROM public.operational_impersonation_actions WHERE record_id = (SELECT id FROM cl_g)::text AND operation = 'UPDATE'),
  'auditoria: changed_columns so com nomes de colunas (insert e update)');

-- 4) Nenhum valor gravado: nenhuma linha de auditoria contém os valores escritos.
SELECT pg_temp.ok(pg_temp.acoes('g') >= 2 AND NOT EXISTS (
    SELECT 1 FROM public.operational_impersonation_actions a
     WHERE to_jsonb(a)::text ~* '(ECB-VALOR|5500000000999|ecb-valor@|ecb\.example\.test)'),
  'auditoria: nenhum valor gravado na auditoria');

-- 5) Cobertura por regra: zero tabelas públicas graváveis por authenticated sem o gatilho.
SELECT pg_temp.ok(
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND c.relname NOT IN ('operational_impersonation_sessions', 'operational_impersonation_actions')
      AND (has_table_privilege('authenticated', c.oid, 'INSERT') OR has_table_privilege('authenticated', c.oid, 'UPDATE')
           OR has_table_privilege('authenticated', c.oid, 'DELETE'))
      AND (NOT c.relrowsecurity OR EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polpermissive
             AND p.polcmd IN ('a', 'w', 'd', '*')
             AND (p.polroles @> ARRAY[0::oid] OR p.polroles @> ARRAY['authenticated'::regrole::oid])))
      AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal
             AND t.tgfoid = 'public.audit_operational_impersonation_action()'::regprocedure
             AND t.tgtype & 28 = 28 AND t.tgtype & 1 = 1)) = 0
  AND (SELECT count(DISTINCT t.tgrelid) FROM pg_trigger t
        WHERE t.tgfoid = 'public.audit_operational_impersonation_action()'::regprocedure AND NOT t.tgisinternal) > 20
  AND (SELECT count(*) FROM pg_trigger t
        WHERE t.tgfoid = 'public.audit_operational_impersonation_action()'::regprocedure AND NOT t.tgisinternal
          AND t.tgrelid IN ('public.operational_impersonation_sessions'::regclass, 'public.operational_impersonation_actions'::regclass)) = 0,
  'cobertura: zero tabelas gravaveis por authenticated sem gatilho de auditoria');

-- 6/7) Hook do Auth: renovação recusada para sessão encerrada/vencida; renova sessão normal.
CREATE FUNCTION pg_temp.hook(_alvo text, _sid uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.login_so_google_hook(jsonb_build_object('user_id', pg_temp.u(_alvo), 'authentication_method', 'token_refresh',
    'claims', jsonb_build_object('sub', pg_temp.u(_alvo), 'session_id', _sid, 'role', 'authenticated',
                                 'amr', jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', 1))))) $$;
SELECT pg_temp.ok(
  (pg_temp.hook('cor_t', md5('ecb-t')::uuid) -> 'error' ->> 'http_code') = '403'
  AND (pg_temp.hook('sub_g', md5('ecb-s')::uuid) -> 'error' ->> 'http_code') = '403'
  AND (pg_temp.hook('cor_o', md5('ecb-v')::uuid) -> 'error' ->> 'http_code') = '403'
  AND NOT (pg_temp.hook('cor_t', md5('ecb-t')::uuid) ? 'claims'),
  'hook: recusa renovar sessao encerrada ou vencida (403, sem claims)');
SELECT pg_temp.ok(
  (pg_temp.hook('cor_g', md5('ecb-g')::uuid) -> 'claims' ->> 'session_id') = md5('ecb-g')::uuid::text
  AND NOT (pg_temp.hook('cor_g', md5('ecb-g')::uuid) ? 'error')
  AND (pg_temp.hook('cor_b', md5('ecb-sem-sessao')::uuid) -> 'claims' ->> 'session_id') = md5('ecb-sem-sessao')::uuid::text
  AND (public.login_so_google_hook(jsonb_build_object('user_id', pg_temp.u('cor_b'), 'authentication_method', 'password',
         'claims', jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password'))))) -> 'error' ->> 'http_code') = '403',
  'hook: renova sessao normal e no prazo; senha continua recusada');

-- 8) Sessão da plataforma (sem validade, como hoje) segue auditada.
CREATE TEMP TABLE cl_p AS SELECT gen_random_uuid() AS id;
INSERT INTO x SELECT 'plat', pg_temp.e_como('mix_g', 'p', format('INSERT INTO public.clientes (id, nome) VALUES (%L, %L)', (SELECT id FROM cl_p), 'ECB-VALOR-P'));
SELECT pg_temp.ok(
  (SELECT e FROM x WHERE k = 'plat') IS NULL AND EXISTS (SELECT 1 FROM x WHERE k = 'plat')
  AND EXISTS (SELECT 1 FROM public.operational_impersonation_actions a
               WHERE a.actor_user_id = pg_temp.u('plat_p') AND a.target_user_id = pg_temp.u('mix_g')
                 AND a.table_name = 'clientes' AND a.operation = 'INSERT' AND a.record_id = (SELECT id FROM cl_p)::text
                 AND 'nome' = ANY(a.changed_columns)),
  'auditoria: sessao da plataforma segue auditada');

-- 9) Quem entrou só enxerga/age como o alvo (RLS do corretor): não vê papéis de outros nem a outra
--    imobiliária, e não altera o perfil de outro corretor.
CREATE FUNCTION pg_temp.rls_alvo() RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_roles bigint; v_roles_meus bigint; v_b bigint; v_upd bigint; v_cli_b bigint;
BEGIN
  PERFORM pg_temp.como(pg_temp.u('cor_g'), md5('ecb-g')::uuid);
  SELECT count(*), count(*) FILTER (WHERE user_id = pg_temp.u('cor_g')) INTO v_roles, v_roles_meus FROM public.user_roles;
  SELECT count(*) INTO v_b FROM public.profiles WHERE organization_id = '2a000000-0000-4000-8000-0000000000b0';
  WITH u AS (UPDATE public.profiles SET pagina_pessoal_url = 'https://ecb.example.test/x' WHERE id = pg_temp.u('cor_t') RETURNING 1)
  SELECT count(*) INTO v_upd FROM u;
  SELECT count(*) INTO v_cli_b FROM public.clientes WHERE organization_id = '2a000000-0000-4000-8000-0000000000b0';
  RESET ROLE; PERFORM pg_temp.sem_jwt();
  RETURN v_roles = v_roles_meus AND v_roles_meus >= 1 AND v_b = 0 AND v_upd = 0 AND v_cli_b = 0;
END $$;
SELECT pg_temp.ok(pg_temp.rls_alvo()
  AND (SELECT pagina_pessoal_url FROM public.profiles WHERE id = pg_temp.u('cor_t')) IS DISTINCT FROM 'https://ecb.example.test/x',
  'RLS: quem entrou so enxerga e altera o que o alvo enxerga');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
