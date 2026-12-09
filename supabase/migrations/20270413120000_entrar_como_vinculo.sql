-- 20270413120000_entrar_como_vinculo (cartão t_aa17eb0f, fatia F2b da SPEC t_00bd5f3c + adendo #3344,
-- decisão de arquitetura t_6ce31b40). SÓ BANCO. Depende da F1 (20270329120000) e da F2 (20270412120000).
-- Dá ao servidor (F3) uma transição atômica que VINCULA a sessão Auth do alvo à linha de auditoria ANTES de
-- qualquer token chegar ao navegador, e uma prova de retorno one-shot que não depende de pending sem sid.
--
--   1) impersonation_reservar(ator, alvo): cria a linha 'pending' ANTES do generateLink. Só líder (ator que
--      não é plataforma). Org = user_org(ator) (a mesma que a política valida). O banco arbitra D9 (gatilhos
--      da F1, trava por pessoa). Prazo = requested_at + 30 min (F1), expires_at imutável (F1), vencida em
--      expires_at <= now().
--   2) impersonation_vincular(sessão, sid, alvo, prova): sob FOR UPDATE na linha exige pending sem sid, prazo
--      estritamente futuro, sid nunca usado e auth.sessions(id = sid, user_id = alvo) existente, TRAVADA com
--      FOR KEY SHARE até o commit (uma exclusão concorrente da sessão Auth espera o vínculo terminar, ou, se
--      vier antes, o vínculo vê a sessão sumida e recusa). Revalida impersonation_pode_entrar e org da linha =
--      user_org(ator). Grava auth_session_id, status 'active', started_at e a prova de retorno (só hash).
--      Recusa = código fixo, nada gravado. O sid vem EXCLUSIVAMENTE do verifyOtp feito pelo servidor (F3),
--      nunca do navegador; não há conferência de created_at (relógios do GoTrue e do banco podem divergir) e
--      nada é associado só por target_user_id: o login normal do corretor no intervalo nunca recebe marca.
--   3) impersonation_cancelar_reserva(sessão, ator): falha de emissão/consumo/bind. Encerra SÓ a reserva de
--      LÍDER do próprio ator ainda pending sem sid ('failed'), com a mesma trava por pessoa do D9 (a nova
--      tentativa logo depois espera o cancelamento e passa). NUNCA toca auth.sessions: a revogação da sessão
--      emitida e não vinculada é do servidor, pelo logout no GoTrue com o PRÓPRIO token devolvido pelo seu
--      verifyOtp (o único vínculo verificável com a tentativa). Vale também quando o cron venceu a reserva
--      antes (aqui a resposta é 'ja_encerrada', nada gravado). Plataforma, legado e reserva alheia: recusa.
--   4) impersonation_retorno_consumir(sessão, prova): valida hash + vínculo (sessão+sid+ator+alvo+início),
--      janela canônica = início + 24 h (fronteira inclusiva: início + 24 h <= now() = fora; não estende os
--      30 min), consome uma vez (sem replay), funciona com auth.sessions já apagada, deixa a linha em estado
--      terminal ('ended', ou mantém 'expired' se o cron venceu antes) e apaga auth.sessions(sid, alvo).
--      NÃO reavalia acesso ao alvo: devolve só o ator.
-- Prova de retorno: o SEGREDO (32 bytes aleatórios do servidor, cookie __Host-) nunca chega ao banco. O
-- servidor manda _prova = sha256(segredo) (32 bytes, tratado como credencial: nunca em log); o banco guarda
-- sha256(_prova || vínculo), com o início da sessão no vínculo (o prazo de 24 h sai dele e não pode ser
-- editado sem invalidar a prova). Nenhuma função grava segredo, prova ou hash em auditoria/log.
-- Plataforma e linhas legadas: nada muda. Reservar/vincular/cancelar recusam a plataforma e linhas sem
-- validade; o fluxo atual da plataforma (INSERT/UPDATE direto do servidor) segue igual.
-- Nenhuma função da F1/F2 é redefinida. Linha pending/expired SEM sid nunca tem prova => retorno recusado
-- ('sem_prova'); a volta é o login Google normal.
-- Rollback: supabase/rollback/20270413120000_entrar_como_vinculo.sql (encerra e revoga os vínculos F2b ainda
-- abertos antes de apagar as provas; testado com e sem população).
-- NÃO aplicar em produção sem o "sim" de Denis. Sem BEGIN/COMMIT próprios.

-- 1) Prova de retorno (só hash). Fechada para todos os papéis; acesso só pelas funções abaixo.
CREATE TABLE IF NOT EXISTS public.operational_impersonation_retorno (
  sessao_id        uuid PRIMARY KEY,
  organization_id  uuid NOT NULL,
  actor_user_id    uuid NOT NULL,
  target_user_id   uuid NOT NULL,
  auth_session_id  uuid NOT NULL UNIQUE,
  prova_hash       bytea NOT NULL CHECK (octet_length(prova_hash) = 32),
  iniciado_em      timestamptz NOT NULL,
  recuperavel_ate  timestamptz NOT NULL,
  consumido_em     timestamptz,
  CONSTRAINT operational_impersonation_retorno_janela_check
    CHECK (recuperavel_ate = iniciado_em + interval '24 hours'),
  CONSTRAINT operational_impersonation_retorno_sessao_fk
    FOREIGN KEY (sessao_id, organization_id)
    REFERENCES public.operational_impersonation_sessions (id, organization_id)
);
-- Sem FK para auth.sessions de propósito: a prova tem de sobreviver à exclusão da sessão Auth.
ALTER TABLE public.operational_impersonation_retorno OWNER TO postgres;
ALTER TABLE public.operational_impersonation_retorno ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.operational_impersonation_retorno FROM PUBLIC, anon, authenticated, service_role;

-- 2) Hash do vínculo (interno: só o dono executa). O início entra como época em microssegundos (texto
--    estável, independe de DateStyle/fuso); a janela de 24 h é constante e sai do início.
CREATE OR REPLACE FUNCTION public.impersonation_retorno_hash(_prova bytea, _sessao uuid, _sid uuid, _ator uuid,
                                                            _alvo uuid, _inicio timestamptz)
 RETURNS bytea
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT pg_catalog.sha256(_prova || pg_catalog.convert_to(
           'entrar_como_retorno|v2|' || _sessao::text || '|' || _sid::text || '|' || _ator::text || '|'
           || _alvo::text || '|' || EXTRACT(epoch FROM _inicio)::text || '|janela=86400',
           'UTF8'))
$function$;
ALTER FUNCTION public.impersonation_retorno_hash(bytea, uuid, uuid, uuid, uuid, timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_retorno_hash(bytea, uuid, uuid, uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3) Reserva (antes do generateLink). Respostas: {ok, motivo, sessao_id}.
--    motivo: ok | parametros | so_lider | sem_permissao | alvo_ocupado | em_cadeia
CREATE OR REPLACE FUNCTION public.impersonation_reservar(_ator uuid, _alvo uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _org uuid; _id uuid;
BEGIN
  IF _ator IS NULL OR _alvo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'parametros');
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _ator) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'so_lider');
  END IF;
  _org := public.user_org(_ator);
  IF _org IS NULL OR NOT coalesce(public.impersonation_pode_entrar(_ator, _alvo), false) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_permissao');
  END IF;
  BEGIN
    INSERT INTO public.operational_impersonation_sessions (organization_id, actor_user_id, target_user_id, status)
    VALUES (_org, _ator, _alvo, 'pending')
    RETURNING id INTO _id;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'motivo', 'alvo_ocupado');
    WHEN insufficient_privilege THEN
      RETURN jsonb_build_object('ok', false, 'motivo',
        CASE WHEN SQLERRM = 'impersonacao_em_cadeia' THEN 'em_cadeia' ELSE 'sem_permissao' END);
  END;
  RETURN jsonb_build_object('ok', true, 'motivo', 'ok', 'sessao_id', _id);
END $function$;
ALTER FUNCTION public.impersonation_reservar(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_reservar(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_reservar(uuid, uuid) TO service_role;

-- 4) Vínculo (bind). Respostas: {ok, motivo}.
--    motivo: ok | parametros | prova_invalida | sessao_inexistente | alvo_divergente | status_invalido |
--            sem_validade | prazo_vencido | sid_invalido | sid_em_uso | so_lider | sem_permissao | org_divergente
--            | alvo_ocupado | em_cadeia
CREATE OR REPLACE FUNCTION public.impersonation_vincular(_sessao uuid, _sid uuid, _alvo uuid, _prova bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _s public.operational_impersonation_sessions%rowtype; _ini timestamptz := now();
BEGIN
  IF _sessao IS NULL OR _sid IS NULL OR _alvo IS NULL OR _prova IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'parametros');
  END IF;
  IF octet_length(_prova) <> 32 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'prova_invalida');
  END IF;
  SELECT * INTO _s FROM public.operational_impersonation_sessions WHERE id = _sessao FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sessao_inexistente');
  END IF;
  IF _s.target_user_id <> _alvo THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'alvo_divergente');
  END IF;
  IF _s.status <> 'pending' OR _s.auth_session_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'status_invalido');
  END IF;
  IF _s.legado OR _s.expires_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_validade');
  END IF;
  IF _s.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'prazo_vencido');
  END IF;
  -- sid já usado por qualquer linha (inclusive encerrada) ou prova: nunca reaproveitado.
  IF EXISTS (SELECT 1 FROM public.operational_impersonation_sessions o WHERE o.auth_session_id = _sid)
     OR EXISTS (SELECT 1 FROM public.operational_impersonation_retorno t WHERE t.auth_session_id = _sid) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sid_em_uso');
  END IF;
  -- A sessão Auth tem de existir e ser DESTE alvo (id E user_id), e fica TRAVADA (FOR KEY SHARE) até o commit:
  -- um DELETE concorrente (logout, expiração do GoTrue) espera; se ele veio antes, a linha não é vista.
  PERFORM 1 FROM auth.sessions a WHERE a.id = _sid AND a.user_id = _s.target_user_id FOR KEY SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sid_invalido');
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _s.actor_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'so_lider');
  END IF;
  -- Revalida papel/equipe/ativo na ativação (a reserva pode ter minutos).
  IF NOT coalesce(public.impersonation_pode_entrar(_s.actor_user_id, _s.target_user_id), false) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_permissao');
  END IF;
  -- Org da linha = org que a política validou (multiunidade: nunca a 2ª org só do JWT/navegador).
  IF _s.organization_id IS DISTINCT FROM public.user_org(_s.actor_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'org_divergente');
  END IF;

  -- Ativação: os gatilhos da F1 revalidam D9/prazo com trava por pessoa. Recusa deles = código fixo e nada
  -- gravado (o bloco desfaz o UPDATE e o INSERT juntos).
  BEGIN
    UPDATE public.operational_impersonation_sessions
       SET auth_session_id = _sid, status = 'active', started_at = _ini
     WHERE id = _s.id;
    INSERT INTO public.operational_impersonation_retorno
      (sessao_id, organization_id, actor_user_id, target_user_id, auth_session_id, prova_hash, iniciado_em,
       recuperavel_ate)
    VALUES
      (_s.id, _s.organization_id, _s.actor_user_id, _s.target_user_id, _sid,
       public.impersonation_retorno_hash(_prova, _s.id, _sid, _s.actor_user_id, _s.target_user_id, _ini),
       _ini, _ini + interval '24 hours');
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'motivo',
        CASE WHEN SQLERRM = 'impersonacao_alvo_ocupado' THEN 'alvo_ocupado' ELSE 'sid_em_uso' END);
    WHEN insufficient_privilege THEN
      RETURN jsonb_build_object('ok', false, 'motivo',
        CASE SQLERRM WHEN 'impersonacao_em_cadeia' THEN 'em_cadeia'
                     WHEN 'impersonacao_expirada' THEN 'prazo_vencido'
                     ELSE 'sem_permissao' END);
  END;
  RETURN jsonb_build_object('ok', true, 'motivo', 'ok');
END $function$;
ALTER FUNCTION public.impersonation_vincular(uuid, uuid, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_vincular(uuid, uuid, uuid, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_vincular(uuid, uuid, uuid, bytea) TO service_role;

-- 5) Cancelar a PRÓPRIA reserva de líder (falha de emissão/consumo/bind). Respostas: {ok, motivo}.
--    motivo: ok | parametros | sessao_inexistente | nao_e_sua | so_lider | ja_encerrada | status_invalido
--    Nunca toca auth.sessions (ver cabeçalho: a revogação é do servidor, pelo logout com o próprio token).
CREATE OR REPLACE FUNCTION public.impersonation_cancelar_reserva(_sessao uuid, _ator uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _s public.operational_impersonation_sessions%rowtype; _a bigint; _b bigint;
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
  -- Só reserva de líder (com validade, não legada, ator que não é plataforma).
  IF _s.legado OR _s.expires_at IS NULL
     OR EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _s.actor_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'so_lider');
  END IF;
  IF _s.auth_session_id IS NULL AND _s.status IN ('failed', 'expired', 'ended') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'ja_encerrada');
  END IF;
  IF _s.status <> 'pending' OR _s.auth_session_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'status_invalido');
  END IF;
  -- Mesma trava por pessoa do D9 (F1): uma nova reserva concorrente do mesmo alvo/ator espera este
  -- cancelamento e, depois do commit, enxerga o alvo livre.
  _a := hashtextextended('impersonation:' || _s.actor_user_id::text, 0);
  _b := hashtextextended('impersonation:' || _s.target_user_id::text, 0);
  PERFORM pg_advisory_xact_lock(least(_a, _b));
  PERFORM pg_advisory_xact_lock(greatest(_a, _b));
  UPDATE public.operational_impersonation_sessions
     SET status = 'failed', ended_at = now()
   WHERE id = _s.id;
  RETURN jsonb_build_object('ok', true, 'motivo', 'ok');
END $function$;
ALTER FUNCTION public.impersonation_cancelar_reserva(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_cancelar_reserva(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_cancelar_reserva(uuid, uuid) TO service_role;

-- 6) Consumo da prova de retorno (one-shot). Respostas: {ok, motivo, ator}.
--    motivo: ok | parametros | sem_prova | prova_invalida | ja_usada | fora_da_janela
--    Não reavalia acesso ao alvo. Funciona com auth.sessions já apagada. Concorrência com
--    impersonation_expirar: as duas travam a mesma linha; quem chega depois vê o estado terminal do outro.
CREATE OR REPLACE FUNCTION public.impersonation_retorno_consumir(_sessao uuid, _prova bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _t public.operational_impersonation_retorno%rowtype; _s public.operational_impersonation_sessions%rowtype;
BEGIN
  IF _sessao IS NULL OR _prova IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'parametros');
  END IF;
  -- Trava a linha da sessão PRIMEIRO (mesma ordem do expirar, que trava só a sessão): sem impasse.
  SELECT * INTO _s FROM public.operational_impersonation_sessions s WHERE s.id = _sessao FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_prova');
  END IF;
  SELECT * INTO _t FROM public.operational_impersonation_retorno WHERE sessao_id = _sessao FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sem_prova');
  END IF;
  -- Hash com o vínculo inteiro, inclusive o início (de onde sai o prazo): mexer no início/prazo invalida.
  IF octet_length(_prova) <> 32
     OR _t.prova_hash <> public.impersonation_retorno_hash(_prova, _t.sessao_id, _t.auth_session_id,
                                                           _t.actor_user_id, _t.target_user_id, _t.iniciado_em)
     OR _t.recuperavel_ate IS DISTINCT FROM _t.iniciado_em + interval '24 hours'
     -- O vínculo da prova tem de ser o da linha (sid, ator, alvo, início).
     OR _s.auth_session_id IS DISTINCT FROM _t.auth_session_id
     OR _s.actor_user_id IS DISTINCT FROM _t.actor_user_id
     OR _s.target_user_id IS DISTINCT FROM _t.target_user_id
     OR _s.started_at IS DISTINCT FROM _t.iniciado_em THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'prova_invalida');
  END IF;
  IF _t.consumido_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'ja_usada');
  END IF;
  -- Janela canônica: início + 24 h (fronteira inclusiva).
  IF _t.iniciado_em + interval '24 hours' <= now() THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'fora_da_janela');
  END IF;

  UPDATE public.operational_impersonation_retorno SET consumido_em = now() WHERE sessao_id = _t.sessao_id;
  IF _s.status IN ('pending', 'active') THEN
    UPDATE public.operational_impersonation_sessions
       SET status = 'ended', ended_at = coalesce(ended_at, now())
     WHERE id = _t.sessao_id;
  END IF;
  DELETE FROM auth.sessions a WHERE a.id = _t.auth_session_id AND a.user_id = _t.target_user_id;
  RETURN jsonb_build_object('ok', true, 'motivo', 'ok', 'ator', _t.actor_user_id);
END $function$;
ALTER FUNCTION public.impersonation_retorno_consumir(uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_retorno_consumir(uuid, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_retorno_consumir(uuid, bytea) TO service_role;
