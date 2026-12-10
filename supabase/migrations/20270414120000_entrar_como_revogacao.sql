-- 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3 — decisões MAX Principal #3417 e #3433).
-- SÓ BANCO, ADITIVA: nenhuma função/gatilho/tabela da F1, F2 ou F2b é redefinida.
-- Problema: se a sessão Auth do alvo é criada pelo verifyOtp do servidor e o vínculo (bind F2b) não persiste,
-- a revogação dependia do logout no GoTrue ou de uma gravação posterior do sid — ambos podem falhar.
-- Solução: a intenção de revogar é DURÁVEL e registrada ANTES de a sessão Auth existir, e um reconciliador no
-- banco revoga e CONFIRMA no próprio Auth, com retentativa — PARA SEMPRE (decisão #3433).
--   1) impersonation_revogar_registrar(sessão, ator): chamada pelo servidor logo depois da reserva e ANTES do
--      generateLink/verifyOtp. Grava (commit) uma intenção ligada à reserva de líder pending sem sid e devolve
--      uma MARCA aleatória (uuid gerado aqui). O servidor manda o verifyOtp com User-Agent
--      'entrar-como/<marca>': o GoTrue grava esse texto em auth.sessions.user_agent NA MESMA transação em que
--      cria a sessão. Assim a sessão nasce rastreável, sem depender de nenhuma gravação posterior.
--      Falha ao registrar = o servidor aborta antes de qualquer sessão Auth.
--   2) impersonation_revogar_reconciliar(sessão | NULL): VARREDURA PERMANENTE. Para TODAS as intenções
--      registradas — abertas OU já concluídas — apaga em auth.sessions as sessões do ALVO com a marca
--      (user_agent exato), exceto a sessão legitimamente vinculada a uma linha 'active' ainda no prazo (essa é
--      governada pela F1/F2b: expirar/retorno). Reserva pending só é tocada depois de 2 min (start em
--      andamento; se mesmo assim a sessão sumir, o bind F2b recusa com sid_invalido e nada é entregue).
--      Depois de apagar, RELÊ auth.sessions. "Concluir" (concluido_em) é SÓ marcador de auditoria: linha
--      terminal e nenhuma sessão marcada viva nesta leitura. Concluir NUNCA desliga a cobertura: uma sessão
--      marcada que o Auth confirme depois (commit atrasado) é revogada na rodada seguinte do cron.
--      Não há prazo como garantia (decisão #3433): nem a expiração do OTP nem o tempo até o commit do Auth
--      são verificáveis daqui. Estado terminal da reserva ou log nunca valem como prova.
--      Devolve {ok, revogadas, abertas, sem_confirmacao}; abertas = intenções ainda sem o marcador;
--      sem_confirmacao = intenções desta rodada cuja revogação NÃO foi confirmada nesta leitura (pending
--      recente adiada ou sessão marcada ainda viva). NULL = todas.
--   Rollback (decisão #3443): NÃO destrutivo. Exige confirmação explícita de chave OFF, impede novas
--      intenções (REVOKE do registrar) e roda uma varredura; tabela, reconciliador, cron e funções FICAM.
--      Rastro e recuperação são permanentes; remover exige cartão próprio com prova de drenagem do Auth.
-- Apagar auth.sessions é a revogação no Auth: os refresh tokens caem em cascata (FK do GoTrue) e o GoTrue
-- passa a responder session_not_found para o access token (mesma revogação da F1 impersonation_expirar).
-- O login normal do corretor nunca é tocado: não tem a marca (nonce de 128 bits que só o servidor conhece).
-- Plataforma, chave OFF e linhas legadas: nada muda (registrar recusa; sem intenção nada é reconciliado).
-- Cron 'impersonation-revogar' a cada minuto (só se pg_cron existir, como a F1).
-- Rollback (não destrutivo): supabase/rollback/20270414120000_entrar_como_revogacao.sql (testado com e sem
-- população). Reversão padrão = desligar a chave ENTRAR_COMO_LIDERES; a recuperação continua instalada.
-- NÃO aplicar em produção antes da publicação final do "Entrar como" (checklist + "sim" de Denis).
-- Sem BEGIN/COMMIT próprios.

-- 1) Intenções de revogação. Fechada para todos os papéis; acesso só pelas funções abaixo.
--    A linha NUNCA é apagada: é o rastro permanente que a varredura usa (marca -> alvo).
CREATE TABLE IF NOT EXISTS public.operational_impersonation_revogacao (
  sessao_id       uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_user_id   uuid NOT NULL,
  target_user_id  uuid NOT NULL,
  marca           uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  registrado_em   timestamptz NOT NULL DEFAULT now(),
  tentativas      integer NOT NULL DEFAULT 0,
  ultima_tentativa timestamptz,
  concluido_em    timestamptz,   -- só marcador de auditoria (decisão #3433); não desliga a varredura
  CONSTRAINT operational_impersonation_revogacao_sessao_fk
    FOREIGN KEY (sessao_id, organization_id)
    REFERENCES public.operational_impersonation_sessions (id, organization_id)
);
CREATE INDEX IF NOT EXISTS operational_impersonation_revogacao_abertas_idx
  ON public.operational_impersonation_revogacao (registrado_em) WHERE concluido_em IS NULL;
CREATE INDEX IF NOT EXISTS operational_impersonation_revogacao_alvo_idx
  ON public.operational_impersonation_revogacao (target_user_id);
ALTER TABLE public.operational_impersonation_revogacao OWNER TO postgres;
ALTER TABLE public.operational_impersonation_revogacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.operational_impersonation_revogacao FROM PUBLIC, anon, authenticated, service_role;

-- 2) Registrar a intenção (antes do verifyOtp). Respostas: {ok, motivo, marca}.
--    motivo: ok | parametros | sessao_inexistente | nao_e_sua | so_lider | status_invalido | ja_registrada
CREATE OR REPLACE FUNCTION public.impersonation_revogar_registrar(_sessao uuid, _ator uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _s public.operational_impersonation_sessions%rowtype; _m uuid;
BEGIN
  IF _sessao IS NULL OR _ator IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'parametros');
  END IF;
  SELECT * INTO _s FROM public.operational_impersonation_sessions WHERE id = _sessao FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sessao_inexistente');
  END IF;
  IF _s.actor_user_id <> _ator THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'nao_e_sua');
  END IF;
  IF _s.legado OR _s.expires_at IS NULL
     OR EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _s.actor_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'so_lider');
  END IF;
  IF _s.status <> 'pending' OR _s.auth_session_id IS NOT NULL OR _s.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'status_invalido');
  END IF;
  IF EXISTS (SELECT 1 FROM public.operational_impersonation_revogacao WHERE sessao_id = _s.id) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'ja_registrada');
  END IF;
  INSERT INTO public.operational_impersonation_revogacao (sessao_id, organization_id, actor_user_id, target_user_id)
  VALUES (_s.id, _s.organization_id, _s.actor_user_id, _s.target_user_id)
  RETURNING marca INTO _m;
  RETURN jsonb_build_object('ok', true, 'motivo', 'ok', 'marca', _m);
END $function$;
ALTER FUNCTION public.impersonation_revogar_registrar(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_revogar_registrar(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_revogar_registrar(uuid, uuid) TO service_role;

-- 3) Reconciliador (cron e chamada imediata do servidor). Respostas: {ok, revogadas, abertas, sem_confirmacao}.
--    _sessao NULL = todas as intenções; senão só a da sessão pedida.
CREATE OR REPLACE FUNCTION public.impersonation_revogar_reconciliar(_sessao uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _r record; _ua text; _n integer; _total integer := 0; _abertas integer := 0; _sem integer := 0;
BEGIN
  -- a) Varredura PERMANENTE das intenções já concluídas (decisão #3433): concluir foi só um marcador.
  --    Linha concluída estava terminal (status terminal não volta), então nenhuma sessão é protegida.
  --    Sessão marcada que o Auth confirmou DEPOIS da conclusão (commit atrasado) cai aqui.
  WITH d AS (
    DELETE FROM auth.sessions a
     USING public.operational_impersonation_revogacao v
     WHERE v.concluido_em IS NOT NULL AND (_sessao IS NULL OR v.sessao_id = _sessao)
       AND a.user_id = v.target_user_id AND a.user_agent = 'entrar-como/' || v.marca::text
    RETURNING v.sessao_id
  ), u AS (
    UPDATE public.operational_impersonation_revogacao x
       SET tentativas = tentativas + 1, ultima_tentativa = now()
     WHERE x.sessao_id IN (SELECT sessao_id FROM d)
    RETURNING 1
  )
  SELECT count(*) INTO _n FROM d;
  _total := _total + _n;

  -- b) Intenções ainda sem o marcador.
  FOR _r IN
    SELECT v.sessao_id, v.target_user_id, v.marca, s.status, s.auth_session_id, s.expires_at, s.requested_at
      FROM public.operational_impersonation_revogacao v
      JOIN public.operational_impersonation_sessions s ON s.id = v.sessao_id
     WHERE v.concluido_em IS NULL AND (_sessao IS NULL OR v.sessao_id = _sessao)
     ORDER BY v.registrado_em
       FOR UPDATE OF v, s
  LOOP
    -- pending recente: o start pode estar entre o verifyOtp e o bind; espera 2 min (continua aberta).
    IF _r.status = 'pending' AND _r.requested_at > now() - interval '2 minutes' THEN
      _abertas := _abertas + 1;
      _sem := _sem + 1;
      CONTINUE;
    END IF;
    _ua := 'entrar-como/' || _r.marca::text;
    DELETE FROM auth.sessions a
     WHERE a.user_id = _r.target_user_id
       AND (a.user_agent = _ua
            -- sid já gravado na linha (bind) e linha terminal: revoga mesmo sem a marca
            OR (a.id = _r.auth_session_id AND _r.status IN ('failed', 'ended', 'expired')))
       -- a sessão vinculada a uma linha ativa e no prazo é da F1/F2b (expirar/retorno), não daqui
       AND NOT (_r.status = 'active' AND _r.expires_at > now() AND a.id = _r.auth_session_id);
    GET DIAGNOSTICS _n = ROW_COUNT;
    _total := _total + _n;
    -- Confirmação NO AUTH: relê auth.sessions. Sem prazo como condição (decisão #3433).
    IF EXISTS (SELECT 1 FROM auth.sessions a
                WHERE a.user_id = _r.target_user_id
                  AND (a.user_agent = _ua OR a.id = _r.auth_session_id)
                  AND NOT (_r.status = 'active' AND _r.expires_at > now() AND a.id = _r.auth_session_id)) THEN
      _sem := _sem + 1;
    END IF;
    IF _r.status IN ('failed', 'ended', 'expired')
       AND NOT EXISTS (SELECT 1 FROM auth.sessions a
                        WHERE a.user_id = _r.target_user_id
                          AND (a.user_agent = _ua OR a.id = _r.auth_session_id)) THEN
      UPDATE public.operational_impersonation_revogacao
         SET concluido_em = now(), tentativas = tentativas + 1, ultima_tentativa = now()
       WHERE sessao_id = _r.sessao_id;
    ELSE
      UPDATE public.operational_impersonation_revogacao
         SET tentativas = tentativas + 1, ultima_tentativa = now()
       WHERE sessao_id = _r.sessao_id;
      _abertas := _abertas + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', _abertas = 0, 'revogadas', _total, 'abertas', _abertas,
                            'sem_confirmacao', _sem);
END $function$;
ALTER FUNCTION public.impersonation_revogar_reconciliar(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_revogar_reconciliar(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_revogar_reconciliar(uuid) TO service_role;

-- 4) Cron a cada minuto (sem pg_cron, só a chamada imediata do servidor).
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-revogar';
    PERFORM cron.schedule('impersonation-revogar', '* * * * *', 'select public.impersonation_revogar_reconciliar()');
  END IF;
END $cron$;
