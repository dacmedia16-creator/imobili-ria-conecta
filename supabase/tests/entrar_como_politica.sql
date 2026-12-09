-- Suíte da 20270329120000_entrar_como_politica (cartão t_0d1e3876, F1 da SPEC t_00bd5f3c §9).
-- Rodar SEMPRE pelo runner (transação desfeita): bash supabase/tests/run-entrar-como-politica.sh
-- Ordem no runner: guarda -> montagem -> legado (sessões antigas da plataforma) -> migration -> rollback ->
-- migration -> ESTA suíte.
-- TOTAL = 52 = 31 pode_entrar (22 + 7 + 2) + 4 gatilho do ator + 2 validade + 3 expirar + 1 sem cadeia
--            + 1 uma sessão por alvo + 8 RPC de auditoria + 2 grants.
-- Rodada 2 (revisão 1): o legado da plataforma fica intacto (sem validade, nunca 'expired'); a cadeia é
-- recusada também na ativação pending -> active; a auditoria devolve as ações (tabela/operação/registro).
-- Rodada 3 (revisão 2): D9 vale para toda sessão nova (plataforma também); exceção só para linhas legado=true;
-- corte de idade de 30 min para sessão sem validade. Rótulos: entrar_como_politica.catalogo.txt (kit v3).
-- Concorrência com duas transações: run-entrar-como-concorrencia.sh (banco descartável).
-- Saída: só nome, ok/FALHA.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('mt.ctx', '', true),
         set_config('role', 'authenticated', true) $$;
-- Como o servidor do ADM grava/consulta: service_role, sem JWT de usuário.
CREATE FUNCTION pg_temp.as_servidor() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true),
         set_config('mt.ctx', '', true), set_config('role', 'service_role', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text) TO authenticated, anon, service_role;

-- ===================== 31 pode_entrar =====================
CREATE TEMP TABLE m_pode(caso text, ator text, alvo text, espera bool);
INSERT INTO m_pode VALUES
  -- 22 = {gestor, TL} × 11 alvos
  ('gestor -> corretor da propria equipe',          'ges', 'cor_g',  true),
  ('gestor -> corretor da equipe-filha (lider mae)', 'ges', 'sub_g',  true),
  ('gestor -> corretor de outra equipe',            'ges', 'cor_o',  false),
  ('gestor -> corretor de outra org',               'ges', 'cor_b',  false),
  ('gestor -> corretor inativo da equipe',          'ges', 'in_g',   false),
  ('gestor -> TL da equipe (igual, Q1)',            'ges', 'tl_g',   false),
  ('gestor -> admin da equipe',                     'ges', 'adm_g',  false),
  ('gestor -> super_admin da equipe',               'ges', 'sa_g',   false),
  ('gestor -> plataforma da equipe',                'ges', 'plat_g', false),
  ('gestor -> corretor+financeiro (Q6)',            'ges', 'mix_g',  false),
  ('gestor -> a si mesmo',                          'ges', 'ges',    false),
  ('TL -> corretor da propria equipe',              'tl',  'cor_t',  true),
  ('TL -> corretor da equipe em que e auxiliar',    'tl',  'aux_t',  true),
  ('TL -> corretor de outra equipe',                'tl',  'cor_o',  false),
  ('TL -> corretor de outra org',                   'tl',  'cor_b',  false),
  ('TL -> corretor inativo da equipe',              'tl',  'in_t',   false),
  ('TL -> gestor da equipe (igual)',                'tl',  'ges_t',  false),
  ('TL -> admin da equipe',                         'tl',  'adm_t',  false),
  ('TL -> super_admin da equipe',                   'tl',  'sa_t',   false),
  ('TL -> plataforma da equipe',                    'tl',  'plat_t', false),
  ('TL -> corretor+juridico (Q6)',                  'tl',  'mix_t',  false),
  ('TL -> a si mesmo',                              'tl',  'tl',     false),
  -- 7 atores sem direito × corretor da equipe do gestor
  ('ator corretor -> corretor',                     'cor_o', 'cor_g', false),
  ('ator admin (+gestor auxiliar, Q2) -> corretor', 'adm_a', 'cor_g', false),
  ('ator super_admin (+TL auxiliar, Q2) -> corretor','sa_a', 'cor_g', false),
  ('ator financeiro -> corretor',                   'fin_a', 'cor_g', false),
  ('ator juridico -> corretor',                     'jur_a', 'cor_g', false),
  ('ator sem login (nulo) -> corretor',             NULL,    'cor_g', false),
  ('ator gestor de outra org -> corretor',          'ges_b', 'cor_g', false),
  -- 2 plataforma
  ('plataforma -> corretor da org',                 'plat_p', 'cor_g', true),
  ('plataforma -> super_admin',                     'plat_p', 'sa_g',  false);

DO $$ DECLARE l record; v bool; BEGIN
  FOR l IN SELECT * FROM m_pode LOOP
    PERFORM pg_temp.as_servidor();
    v := public.impersonation_pode_entrar(CASE WHEN l.ator IS NULL THEN NULL ELSE pg_temp.u(l.ator) END, pg_temp.u(l.alvo));
    RESET ROLE;
    PERFORM pg_temp.ok(v IS NOT DISTINCT FROM l.espera, 'pode_entrar: ' || l.caso);
  END LOOP;
END $$;


-- ===================== 4 gatilho do ator (servidor grava a sessão) =====================
CREATE FUNCTION pg_temp.sessao(_ator text, _alvo text, _extra text DEFAULT '') RETURNS text LANGUAGE plpgsql AS $$
DECLARE e text;
BEGIN
  PERFORM pg_temp.as_servidor();
  e := pg_temp.err(format(
    'INSERT INTO public.operational_impersonation_sessions (organization_id, actor_user_id, target_user_id, status%s) '
    'SELECT p.organization_id, %L, %L, %L%s FROM public.profiles p WHERE p.id = %L',
    CASE WHEN _extra = '' THEN '' ELSE ', ' || split_part(_extra, '=', 1) END,
    pg_temp.u(_ator), pg_temp.u(_alvo), 'pending',
    CASE WHEN _extra = '' THEN '' ELSE ', ' || split_part(_extra, '=', 2) END, pg_temp.u(_alvo)));
  RESET ROLE;
  RETURN e;
END $$;
CREATE FUNCTION pg_temp.qtd(_alvo text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u(_alvo) $$;
-- Fotografia do legado (sessões antigas da plataforma) logo após a migration.
CREATE TEMP TABLE legado_antes AS
SELECT id, status, expires_at, ended_at FROM public.operational_impersonation_sessions
 WHERE id IN (SELECT md5('ecp-sess-' || k)::uuid FROM unnest(ARRAY['lg1','lg2','lg3','lg4','lg5']) k);
CREATE FUNCTION pg_temp.legado_intacto() RETURNS boolean LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM legado_antes) = 5
     AND (SELECT count(*) FROM legado_antes WHERE expires_at IS NULL) = 5
     AND NOT EXISTS (SELECT 1 FROM legado_antes l JOIN public.operational_impersonation_sessions s ON s.id = l.id
                      WHERE s.status IS DISTINCT FROM l.status OR s.expires_at IS NOT NULL
                         OR s.ended_at IS DISTINCT FROM l.ended_at)
     AND (SELECT count(*) FROM auth.sessions WHERE id IN (md5('ecp-lg1')::uuid, md5('ecp-lg2')::uuid, md5('ecp-lg3')::uuid)) = 3 $$;

SELECT pg_temp.ok(pg_temp.sessao('ges', 'cor_g') IS NULL AND pg_temp.qtd('cor_g') = 1, 'gatilho: gestor grava sessao no corretor da equipe');
SELECT pg_temp.ok(pg_temp.sessao('tl', 'cor_t') IS NULL AND pg_temp.qtd('cor_t') = 1, 'gatilho: TL grava sessao no corretor da equipe');
SELECT pg_temp.ok(pg_temp.sessao('ges', 'cor_o') = '42501' AND pg_temp.qtd('cor_o') = 0, 'gatilho: gestor fora da equipe 42501 e nada gravado');
SELECT pg_temp.ok(pg_temp.sessao('cor_o', 'cor_g') = '42501'
  AND (SELECT count(*) FROM public.operational_impersonation_sessions WHERE actor_user_id = pg_temp.u('cor_o')) = 0,
  'gatilho: corretor 42501 e nada gravado');

-- ===================== 2 validade =====================
SELECT pg_temp.ok((SELECT expires_at = requested_at + interval '30 minutes' FROM public.operational_impersonation_sessions
  WHERE target_user_id = pg_temp.u('cor_g')), 'validade: expires_at padrao = pedido + 30 min');
SELECT pg_temp.ok(pg_temp.sessao('tl2', 'sub_g', 'expires_at=now() + interval ''31 minutes''') = '23514'
  AND pg_temp.qtd('sub_g') = 0, 'validade: mais de 30 min 23514 e nada gravado');

-- ===================== 3 expirar =====================
-- Sessão de líder vencida (pedida há 40 min) do TL2 no corretor da equipe-filha, ativa e com sessão do Auth.
-- Sessão no prazo do TL (cor_t) ativada (pending -> active) com sessão do Auth. Legado da plataforma presente.
DO $$ BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
    (md5('ecp-auth-venc')::uuid, pg_temp.u('sub_g'), now(), now()),
    (md5('ecp-auth-prazo')::uuid, pg_temp.u('cor_t'), now(), now());
  PERFORM pg_temp.as_servidor();
  INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status, requested_at, started_at, auth_session_id)
  SELECT p.organization_id, pg_temp.u('tl2'), p.id, 'active', now() - interval '40 minutes', now() - interval '39 minutes',
         md5('ecp-auth-venc')::uuid
    FROM public.profiles p WHERE p.id = pg_temp.u('sub_g');
  UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now(), auth_session_id = md5('ecp-auth-prazo')::uuid
   WHERE target_user_id = pg_temp.u('cor_t');
  RESET ROLE;
END $$;

CREATE TEMP TABLE exp1 AS SELECT public.impersonation_expirar() AS n;
SELECT pg_temp.ok((SELECT n FROM exp1) = 1
  AND (SELECT status FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u('sub_g')) = 'expired'
  AND NOT EXISTS (SELECT 1 FROM auth.sessions WHERE id = md5('ecp-auth-venc')::uuid),
  'expirar: vencida vira expired e a sessao do Auth do alvo some');
SELECT pg_temp.ok((SELECT status FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u('cor_t')) = 'active'
  AND (SELECT status FROM public.operational_impersonation_sessions WHERE target_user_id = pg_temp.u('cor_g')) = 'pending'
  AND EXISTS (SELECT 1 FROM auth.sessions WHERE id = md5('ecp-auth-prazo')::uuid)
  AND pg_temp.legado_intacto(),
  'expirar: dentro do prazo e legado da plataforma (sem validade, alvo duplicado) nao tocam');
-- Repetir não muda nada; e o "Voltar para minha conta" de hoje (restore: pending/active -> ended, servidor)
-- continua encerrando a sessão legada da plataforma de 40 min.
CREATE FUNCTION pg_temp.restore_legado() RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint;
BEGIN
  PERFORM pg_temp.as_servidor();
  WITH u AS (UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now()
              WHERE id = md5('ecp-sess-lg1')::uuid AND target_user_id = pg_temp.u('fin_a')
                AND status IN ('pending', 'active') RETURNING 1)
  SELECT count(*) INTO c FROM u;
  RESET ROLE;
  RETURN c;
END $$;
CREATE TEMP TABLE exp2 AS SELECT public.impersonation_expirar() AS n;
CREATE TEMP TABLE exp2b AS SELECT pg_temp.legado_intacto() AS li,
  (SELECT count(*) FROM public.operational_impersonation_sessions WHERE status = 'expired') AS nexp,
  EXISTS (SELECT 1 FROM auth.sessions WHERE id = md5('ecp-auth-prazo')::uuid) AS prazo_vivo;
CREATE TEMP TABLE exp2c AS SELECT pg_temp.restore_legado() AS restaurou;
SELECT pg_temp.ok((SELECT n FROM exp2) = 0
  AND (SELECT li AND nexp = 1 AND prazo_vivo FROM exp2b)
  AND (SELECT restaurou FROM exp2c) = 1,
  'expirar: repetir e inofensivo e o restore legado da plataforma segue encerrando');

-- ===================== 1 sem cadeia + 1 uma sessão por alvo =====================
-- (a) INSERT: TL já está como cor_t -> não inicia outra. (b) ATIVAÇÃO pending -> active: uma pending do TL
-- que entrou por uma corrida (simulada aqui desligando o gatilho só para gravá-la; a corrida real com duas
-- transações está em run-entrar-como-concorrencia.sh) é recusada ao ativar e continua pending.
DO $$ BEGIN
  ALTER TABLE public.operational_impersonation_sessions DISABLE TRIGGER trg_02_impersonation_validade;
  INSERT INTO public.operational_impersonation_sessions (id, organization_id, actor_user_id, target_user_id, status, expires_at)
  SELECT md5('ecp-sess-corrida')::uuid, p.organization_id, pg_temp.u('tl'), p.id, 'pending', now() + interval '30 minutes'
    FROM public.profiles p WHERE p.id = pg_temp.u('aux_t');
  ALTER TABLE public.operational_impersonation_sessions ENABLE TRIGGER trg_02_impersonation_validade;
END $$;
CREATE FUNCTION pg_temp.ativar(_id uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE e text;
BEGIN
  PERFORM pg_temp.as_servidor();
  e := pg_temp.err(format('UPDATE public.operational_impersonation_sessions SET status = %L, started_at = now() WHERE id = %L', 'active', _id));
  RESET ROLE;
  RETURN e;
END $$;
CREATE TEMP TABLE cadeia AS
SELECT pg_temp.ativar(md5('ecp-sess-corrida')::uuid) AS e_ativar,
       (SELECT status FROM public.operational_impersonation_sessions WHERE id = md5('ecp-sess-corrida')::uuid) AS st_depois;
DELETE FROM public.operational_impersonation_sessions WHERE id = md5('ecp-sess-corrida')::uuid;
SELECT pg_temp.ok((SELECT public.impersonation_pode_entrar(pg_temp.u('tl'), pg_temp.u('aux_t')))
  AND pg_temp.sessao('tl', 'aux_t') = '42501' AND pg_temp.qtd('aux_t') = 0
  AND (SELECT e_ativar FROM cadeia) = '42501' AND (SELECT st_depois FROM cadeia) = 'pending',
  'sem cadeia: TL ja como outro nao inicia nem ativa outra (42501, nada muda)');
-- Uma sessão por alvo vale para TODA sessão nova (líder e plataforma): 23505 e nada gravado. Corte de idade:
-- uma sessão esquecida (legado marcado pela migration, active há 3 h, sem validade) não bloqueia o líder.
DO $$ BEGIN
  ALTER TABLE public.operational_impersonation_sessions DISABLE TRIGGER trg_02_impersonation_validade;
  INSERT INTO public.operational_impersonation_sessions
    (id, organization_id, actor_user_id, target_user_id, status, requested_at, started_at, legado)
  SELECT md5('ecp-sess-esquecida')::uuid, p.organization_id, pg_temp.u('plat_g'), p.id, 'active',
         now() - interval '3 hours', now() - interval '3 hours', true
    FROM public.profiles p WHERE p.id = pg_temp.u('sub_g');
  ALTER TABLE public.operational_impersonation_sessions ENABLE TRIGGER trg_02_impersonation_validade;
END $$;
CREATE TEMP TABLE alvo(k text, v text);
INSERT INTO alvo VALUES ('e_lider', pg_temp.sessao('ges', 'cor_g'));
INSERT INTO alvo VALUES ('e_plat', pg_temp.sessao('plat_t', 'cor_g'));
INSERT INTO alvo VALUES ('n_cor_g', pg_temp.qtd('cor_g')::text);
INSERT INTO alvo VALUES ('e_esquecida', pg_temp.sessao('tl2', 'sub_g'));
INSERT INTO alvo SELECT 'nova_tl2', count(*)::text FROM public.operational_impersonation_sessions
  WHERE actor_user_id = pg_temp.u('tl2') AND target_user_id = pg_temp.u('sub_g') AND status = 'pending'
    AND NOT legado AND expires_at IS NOT NULL;
INSERT INTO alvo SELECT 'esquecida', status || '|' || legado::text FROM public.operational_impersonation_sessions
  WHERE id = md5('ecp-sess-esquecida')::uuid;
-- Rodada 4 (revisão 3): sessão NOVA da plataforma (legado = false, sem validade) ativa há 3 h continua
-- ocupando o alvo (o corte de 30 min é só do legado). Prova nas duas camadas: gatilho (mensagem própria) e
-- índice (gatilho desligado só para essa tentativa). Nada gravado nas duas.
CREATE FUNCTION pg_temp.errm(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || '|' || SQLERRM; END $$;
DO $$ BEGIN
  PERFORM pg_temp.as_servidor();
  INSERT INTO public.operational_impersonation_sessions
    (id, organization_id, actor_user_id, target_user_id, status, requested_at)
  SELECT md5('ecp-sess-plat3h')::uuid, p.organization_id, pg_temp.u('plat_g'), p.id, 'pending', now() - interval '3 hours'
    FROM public.profiles p WHERE p.id = pg_temp.u('jur_a');
  UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now() - interval '3 hours'
   WHERE id = md5('ecp-sess-plat3h')::uuid;
  RESET ROLE;
END $$;
CREATE FUNCTION pg_temp.ins_jur(_ator text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.operational_impersonation_sessions (organization_id, actor_user_id, target_user_id, status) '
                'SELECT p.organization_id, %L, p.id, %L FROM public.profiles p WHERE p.id = %L',
                pg_temp.u(_ator), 'pending', pg_temp.u('jur_a')) $$;
INSERT INTO alvo SELECT 'plat3h', status || '|' || legado::text || '|' || (expires_at IS NULL)::text
  FROM public.operational_impersonation_sessions WHERE id = md5('ecp-sess-plat3h')::uuid;
INSERT INTO alvo VALUES ('n_jur_antes', pg_temp.qtd('jur_a')::text);
DO $$ DECLARE e_gat text; e_idx text; BEGIN
  PERFORM pg_temp.as_servidor();
  e_gat := pg_temp.errm(pg_temp.ins_jur('plat_t'));
  RESET ROLE;
  ALTER TABLE public.operational_impersonation_sessions DISABLE TRIGGER trg_02_impersonation_validade;
  PERFORM pg_temp.as_servidor();
  e_idx := pg_temp.errm(pg_temp.ins_jur('plat_t'));
  RESET ROLE;
  ALTER TABLE public.operational_impersonation_sessions ENABLE TRIGGER trg_02_impersonation_validade;
  INSERT INTO alvo VALUES ('e_plat3h_gat', e_gat), ('e_plat3h_idx', e_idx);
END $$;
INSERT INTO alvo VALUES ('n_jur_depois', pg_temp.qtd('jur_a')::text);
SELECT pg_temp.ok((SELECT v FROM alvo WHERE k = 'e_lider') = '23505' AND (SELECT v FROM alvo WHERE k = 'e_plat') = '23505'
  AND (SELECT v FROM alvo WHERE k = 'n_cor_g') = '1'
  AND (SELECT v FROM alvo WHERE k = 'e_esquecida') IS NULL AND (SELECT v FROM alvo WHERE k = 'nova_tl2') = '1'
  AND (SELECT v FROM alvo WHERE k = 'esquecida') = 'active|true'
  AND (SELECT v FROM alvo WHERE k = 'plat3h') = 'active|false|true'
  AND (SELECT v FROM alvo WHERE k = 'e_plat3h_gat') = '23505|impersonacao_alvo_ocupado'
  AND (SELECT v FROM alvo WHERE k = 'e_plat3h_idx') LIKE '23505|%operational_impersonation_um_alvo_idx%'
  AND (SELECT v FROM alvo WHERE k = 'n_jur_depois') = (SELECT v FROM alvo WHERE k = 'n_jur_antes'),
  'uma sessao por alvo: lider e plataforma 23505 sem gravar; plataforma nova ativa ha 3 h segue ocupando (gatilho e indice); legado esquecido (3 h) nao bloqueia');

-- ===================== 8 RPC de auditoria =====================
-- Sessão de líder na org B e ações auditadas nas duas orgs (só tabela/operação/registro; sem valores).
DO $$ BEGIN
  IF pg_temp.sessao('ges_b', 'cor_b') IS NOT NULL THEN
    RAISE EXCEPTION 'montagem: sessao da org B nao gravada';
  END IF;
  INSERT INTO public.operational_impersonation_actions (impersonation_session_id, actor_user_id, target_user_id, table_name, operation, record_id)
  SELECT s.id, s.actor_user_id, s.target_user_id, x.t, x.o, x.r
    FROM public.operational_impersonation_sessions s
    JOIN (VALUES ('cor_t', 'clientes', 'INSERT', 'ecp-reg-a1'), ('cor_t', 'metas', 'UPDATE', 'ecp-reg-a2'),
                 ('cor_b', 'sales', 'UPDATE', 'ecp-reg-b1')) AS x(alvo, t, o, r)
      ON s.target_user_id = pg_temp.u(x.alvo) AND s.status IN ('pending', 'active');
  IF (SELECT count(*) FROM public.operational_impersonation_actions WHERE record_id LIKE 'ecp-reg-%') <> 3 THEN
    RAISE EXCEPTION 'montagem: acoes auditadas incompletas';
  END IF;
END $$;
CREATE TEMP TABLE aud(org text, n bigint);
INSERT INTO aud SELECT 'A', count(*) FROM public.operational_impersonation_sessions WHERE organization_id = '00000000-0000-4000-8000-000000000001';
INSERT INTO aud SELECT 'B', count(*) FROM public.operational_impersonation_sessions WHERE organization_id = '2a000000-0000-4000-8000-0000000000b0';
INSERT INTO aud SELECT 'todas', count(*) FROM public.operational_impersonation_sessions;
GRANT SELECT ON aud TO authenticated, anon;

-- Lê a RPC como _who (com contexto de usuário) e devolve só números/booleanos.
CREATE TEMP TABLE leu(who text, org uuid, sessao uuid, alvo uuid, acao jsonb);
GRANT ALL ON leu TO authenticated, service_role;
CREATE FUNCTION pg_temp.aud_le(_who text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_who));
  INSERT INTO leu SELECT _who, x.organization_id, x.sessao_id, x.target_user_id, j
    FROM public.impersonation_auditoria_ler() x LEFT JOIN LATERAL jsonb_array_elements(x.acoes) j ON true;
  RESET ROLE;
END $$;
CREATE FUNCTION pg_temp.aud_err(_who text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE e text;
BEGIN
  IF _who IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true),
            set_config('mt.ctx', '', true), set_config('role', 'anon', true);
  ELSE
    PERFORM pg_temp.as_user(pg_temp.u(_who));
  END IF;
  e := pg_temp.err('SELECT * FROM public.impersonation_auditoria_ler()');
  RESET ROLE;
  RETURN e;
END $$;
-- Sessões que a pessoa viu, por org; ações vistas por registro.
CREATE FUNCTION pg_temp.ses(_who text, _org text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(DISTINCT sessao) FROM leu WHERE who = _who AND (_org IS NULL OR org = _org::uuid) $$;
CREATE FUNCTION pg_temp.fora(_who text, _org text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(DISTINCT sessao) FROM leu WHERE who = _who AND org <> _org::uuid $$;
CREATE FUNCTION pg_temp.viu(_who text, _reg text, _tab text, _op text) RETURNS boolean LANGUAGE sql AS $$
  SELECT count(*) = 1 FROM leu WHERE who = _who AND acao ->> 'registro' = _reg AND acao ->> 'tabela' = _tab
     AND acao ->> 'operacao' = _op AND (acao ->> 'em') IS NOT NULL
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(acao) k) = ARRAY['em', 'operacao', 'registro', 'tabela'] $$;
CREATE FUNCTION pg_temp.nviu(_who text, _reg text) RETURNS boolean LANGUAGE sql AS $$
  SELECT NOT EXISTS (SELECT 1 FROM leu WHERE who = _who AND acao ->> 'registro' = _reg) $$;
SELECT pg_temp.aud_le(x) FROM unnest(ARRAY['adm_a', 'sa_a', 'plat_p', 'adm_b', 'adm_m']) x;
\set fa '00000000-0000-4000-8000-000000000001'
\set fb '2a000000-0000-4000-8000-0000000000b0'

SELECT pg_temp.ok((SELECT n FROM aud WHERE org = 'A') > 0
  AND pg_temp.ses('adm_a', :'fa') = (SELECT n FROM aud WHERE org = 'A') AND pg_temp.fora('adm_a', :'fa') = 0
  AND pg_temp.viu('adm_a', 'ecp-reg-a1', 'clientes', 'INSERT') AND pg_temp.viu('adm_a', 'ecp-reg-a2', 'metas', 'UPDATE')
  AND pg_temp.nviu('adm_a', 'ecp-reg-b1'),
  'auditoria: admin le sessoes e acoes so da propria org');
SELECT pg_temp.ok(pg_temp.ses('sa_a', :'fa') = (SELECT n FROM aud WHERE org = 'A') AND pg_temp.fora('sa_a', :'fa') = 0
  AND pg_temp.viu('sa_a', 'ecp-reg-a1', 'clientes', 'INSERT') AND pg_temp.nviu('sa_a', 'ecp-reg-b1'),
  'auditoria: super_admin le sessoes e acoes so da propria org');
SELECT pg_temp.ok((SELECT n FROM aud WHERE org = 'B') > 0
  AND pg_temp.ses('plat_p', NULL) = (SELECT n FROM aud WHERE org = 'todas')
  AND pg_temp.viu('plat_p', 'ecp-reg-a1', 'clientes', 'INSERT') AND pg_temp.viu('plat_p', 'ecp-reg-b1', 'sales', 'UPDATE'),
  'auditoria: plataforma le sessoes e acoes de todas');
SELECT pg_temp.ok(pg_temp.aud_err('ges') = '42501', 'auditoria: gestor 42501');
SELECT pg_temp.ok(pg_temp.aud_err('tl') = '42501', 'auditoria: TL 42501');
SELECT pg_temp.ok(pg_temp.aud_err('cor_t') = '42501', 'auditoria: corretor (alvo) 42501');
SELECT pg_temp.ok(pg_temp.aud_err(NULL) = '42501', 'auditoria: sem login 42501');
SELECT pg_temp.ok(pg_temp.ses('adm_b', :'fa') = 0 AND pg_temp.ses('adm_b', :'fb') = (SELECT n FROM aud WHERE org = 'B')
  AND pg_temp.viu('adm_b', 'ecp-reg-b1', 'sales', 'UPDATE') AND pg_temp.nviu('adm_b', 'ecp-reg-a1')
  AND pg_temp.ses('adm_m', :'fa') = 0 AND pg_temp.ses('adm_m', :'fb') = (SELECT n FROM aud WHERE org = 'B')
  AND pg_temp.nviu('adm_m', 'ecp-reg-a1') AND pg_temp.nviu('adm_m', 'ecp-reg-a2'),
  'auditoria: admin de outra org e admin multiunidade na unidade B nao veem a org A');

-- ===================== 2 grants =====================
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.operational_impersonation_sessions', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.operational_impersonation_actions', 'SELECT'),
  'grants: authenticated sem SELECT nas duas tabelas');
SELECT pg_temp.ok(NOT has_table_privilege('anon', 'public.operational_impersonation_sessions', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.operational_impersonation_actions', 'SELECT'),
  'grants: anon sem SELECT nas duas tabelas');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
