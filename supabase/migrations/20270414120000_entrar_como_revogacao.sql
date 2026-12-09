-- 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3 — decisão MAX Principal sobre o escalonamento
-- #3417). SÓ BANCO, ADITIVA: nenhuma função/gatilho/tabela da F1, F2 ou F2b é redefinida.
-- Problema: se a sessão Auth do alvo é criada pelo verifyOtp do servidor e o vínculo (bind F2b) não persiste,
-- a revogação dependia do logout no GoTrue ou de uma gravação posterior do sid — ambos podem falhar.
-- Solução: a intenção de revogar é DURÁVEL e registrada ANTES de a sessão Auth existir, e um reconciliador no
-- banco revoga e CONFIRMA no próprio Auth, com retentativa.
--   1) impersonation_revogar_registrar(sessão, ator): chamada pelo servidor logo depois da reserva e ANTES do
--      generateLink/verifyOtp. Grava (commit) uma intenção ligada à reserva de líder pending sem sid e devolve
--      uma MARCA aleatória (uuid gerado aqui). O servidor manda o verifyOtp com User-Agent
--      'entrar-como/<marca>': o GoTrue grava esse texto em auth.sessions.user_agent NA MESMA transação em que
--      cria a sessão. Assim a sessão nasce rastreável, sem depender de nenhuma gravação posterior.
--      Falha ao registrar = o servidor aborta antes de qualquer sessão Auth.
--   2) impersonation_revogar_reconciliar(sessão | NULL): para cada intenção aberta, apaga em auth.sessions as
--      sessões do ALVO com a marca (user_agent exato) — exceto a sessão legitimamente vinculada a uma linha
--      'active' ainda no prazo (essa é governada pela F1/F2b: expirar/retorno). Reserva pending só é
--      reconciliada depois de 2 min (start em andamento; se mesmo assim a sessão sumir, o bind F2b recusa com
--      sid_invalido e nada é entregue). Depois de apagar, RELÊ auth.sessions: a intenção só é concluída
--      (concluido_em) quando a linha está em estado terminal, a JANELA DO OTP já passou (otp_vence_em + 2 min,
--      decisão #3424) E não sobra nenhuma sessão com a marca. Senão soma uma tentativa e fica aberta (o cron
--      revisita a cada minuto, mesmo com a reserva terminal). Estado terminal da reserva ou log nunca valem
--      como prova. Devolve {ok, revogadas, abertas, sem_confirmacao}; sem_confirmacao = intenções desta
--      rodada cuja revogação no Auth NÃO foi confirmada (adiadas ou com sessão marcada viva). NULL = todas.
--   Janela do OTP (decisão #3424): a condição para concluir é TEMPO, sem trava com o GoTrue. otp_vence_em =
--      registrado_em + 24 h + 1 min. 24 h = teto da "Email OTP expiration" do Supabase (acima disso só pela
--      Management API, desaconselhado; o padrão é 1 h): nenhum token emitido para esta intenção pode virar
--      sessão depois desse instante. +1 min: o servidor só consome o link se a emissão (generateLink)
--      terminar até 60 s depois de começar a registrar a intenção; senão aborta sem verifyOtp. +2 min de
--      margem no reconciliador cobrem o commit do GoTrue em trânsito e diferença de relógio. Se o projeto
--      algum dia usar OTP acima de 24 h, esta constante tem de subir junto.
--   Rollback (decisão #3424): recusa ('rollback_revogacao_aberta') enquanto existir intenção não concluída;
--      nunca remove a recuperação com emissão possível em trânsito.
-- Apagar auth.sessions é a revogação no Auth: os refresh tokens caem em cascata (FK do GoTrue) e o GoTrue
-- passa a responder session_not_found para o access token (mesma revogação da F1 impersonation_expirar).
-- O login normal do corretor nunca é tocado: não tem a marca (nonce de 128 bits que só o servidor conhece).
-- Plataforma, chave OFF e linhas legadas: nada muda (registrar recusa; sem intenção nada é reconciliado).
-- Cron 'impersonation-revogar' a cada minuto (só se pg_cron existir, como a F1).
-- Rollback: supabase/rollback/20270414120000_entrar_como_revogacao.sql (só roda com todas as intenções
-- concluídas; recusa com mensagem fixa enquanto houver alguma aberta; testado com e sem população).
-- NÃO aplicar em produção antes da publicação final do "Entrar como" (checklist + "sim" de Denis).
-- Sem BEGIN/COMMIT próprios.

-- 1) Intenções de revogação. Fechada para todos os papéis; acesso só pelas funções abaixo.
CREATE TABLE IF NOT EXISTS public.operational_impersonation_revogacao (
  sessao_id       uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_user_id   uuid NOT NULL,
  target_user_id  uuid NOT NULL,
  marca           uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  registrado_em   timestamptz NOT NULL DEFAULT now(),
  -- Fim do tempo em que um token emitido para esta intenção ainda pode virar sessão (decisão #3424).
  otp_vence_em    timestamptz NOT NULL DEFAULT now() + interval '24 hours 1 minute',
  tentativas      integer NOT NULL DEFAULT 0,
  ultima_tentativa timestamptz,
  concluido_em    timestamptz,
  CONSTRAINT operational_impersonation_revogacao_janela_ck
    CHECK (otp_vence_em >= registrado_em + interval '24 hours 1 minute'),
  CONSTRAINT operational_impersonation_revogacao_sessao_fk
    FOREIGN KEY (sessao_id, organization_id)
    REFERENCES public.operational_impersonation_sessions (id, organization_id)
);
CREATE INDEX IF NOT EXISTS operational_impersonation_revogacao_abertas_idx
  ON public.operational_impersonation_revogacao (registrado_em) WHERE concluido_em IS NULL;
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

-- 3) Reconciliador (cron e chamada imediata do servidor). Respostas: {ok, revogadas, abertas}.
--    _sessao NULL = todas as intenções abertas; senão só a da sessão pedida.
CREATE OR REPLACE FUNCTION public.impersonation_revogar_reconciliar(_sessao uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _r record; _ua text; _n integer; _total integer := 0; _abertas integer := 0; _resta boolean;
        _sem integer := 0;
BEGIN
  FOR _r IN
    SELECT v.sessao_id, v.target_user_id, v.marca, v.otp_vence_em, s.status, s.auth_session_id, s.expires_at,
           s.requested_at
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
            -- sid já gravado na linha (bind ou contingência) e linha terminal: revoga mesmo sem a marca
            OR (a.id = _r.auth_session_id AND _r.status IN ('failed', 'ended', 'expired')))
       -- a sessão vinculada a uma linha ativa e no prazo é da F1/F2b (expirar/retorno), não daqui
       AND NOT (_r.status = 'active' AND _r.expires_at > now() AND a.id = _r.auth_session_id);
    GET DIAGNOSTICS _n = ROW_COUNT;
    _total := _total + _n;
    -- Confirmação NO AUTH: relê auth.sessions; só conclui com linha terminal, janela do OTP encerrada
    -- (nenhuma emissão em trânsito pode mais criar sessão: decisão #3424) e nenhuma sessão marcada viva.
    -- A sessão vinculada a linha active no prazo não conta como "viva sem confirmação" (é governada pela F1).
    _resta := EXISTS (SELECT 1 FROM auth.sessions a
                       WHERE a.user_id = _r.target_user_id
                         AND (a.user_agent = _ua OR a.id = _r.auth_session_id));
    IF EXISTS (SELECT 1 FROM auth.sessions a
                WHERE a.user_id = _r.target_user_id
                  AND (a.user_agent = _ua OR a.id = _r.auth_session_id)
                  AND NOT (_r.status = 'active' AND _r.expires_at > now() AND a.id = _r.auth_session_id)) THEN
      _sem := _sem + 1;
    END IF;
    IF _r.status IN ('failed', 'ended', 'expired') AND now() > _r.otp_vence_em + interval '2 minutes'
       AND NOT _resta THEN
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
