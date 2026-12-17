-- 20270513120000_entrar_como_prazo_plataforma (cartão t_954c72ae, Denis 17/12/2026: "não pode deixar acontecer").
-- SÓ BANCO. Corrige o travamento do "Entrar como": a entrada do administrador da plataforma nascia SEM prazo
-- (expires_at NULL), ficava "aberta para sempre" e todas as entradas novas do mesmo admin caíam em
-- impersonacao_em_cadeia (42501 -> 403).
--   1) impersonation_sessao_validade(): toda sessão nova (plataforma ou líder) recebe expires_at =
--      requested_at + 30 min (o CHECK da F1 já limita a 30 min). Nunca NULL em linha nova.
--   2) impersonation_expirar() (cron a cada minuto): também encerra (status 'expired') pending/active SEM
--      expires_at com mais de 30 min, inclusive legado. Só muda status/ended_at; nenhuma linha apagada.
--   3) Entrada nova do mesmo administrador da plataforma encerra automaticamente a anterior que ficou aberta
--      (status 'ended') e revoga a sessão do alvo no Auth. Líder (gestor/TL) não é afetado.
-- Não mexe em preço, papéis, permissões nem em outras tabelas. Não apaga linhas (só auth.sessions do alvo da
-- entrada encerrada/vencida, como a expiração já fazia).
-- Rollback: supabase/rollback/20270513120000_entrar_como_prazo_plataforma.sql. Sem BEGIN/COMMIT próprios.

CREATE OR REPLACE FUNCTION public.impersonation_sessao_validade()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE _a bigint; _b bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.legado := false;   -- só a migration marca legado
    -- Toda entrada nova tem prazo (30 min), inclusive a do administrador da plataforma. Nunca NULL.
    NEW.expires_at := coalesce(NEW.expires_at, NEW.requested_at + interval '30 minutes');
  ELSE
    IF NEW.legado IS DISTINCT FROM OLD.legado THEN
      RAISE EXCEPTION 'impersonacao_legado' USING ERRCODE = '42501';
    END IF;
    IF OLD.expires_at IS NOT NULL AND NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
      RAISE EXCEPTION 'impersonacao_validade' USING ERRCODE = '42501';
    END IF;
    IF OLD.status IN ('ended', 'failed', 'expired') AND NEW.status IN ('pending', 'active') THEN
      RAISE EXCEPTION 'impersonacao_reabrir' USING ERRCODE = '42501';
    END IF;
    -- Só revalida quando a linha passa a ficar aberta (ativação) ou muda de pessoa; legado não.
    IF OLD.legado
       OR NEW.status NOT IN ('pending', 'active')
       OR (NEW.status IS NOT DISTINCT FROM OLD.status
           AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
           AND NEW.target_user_id IS NOT DISTINCT FROM OLD.target_user_id) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.status NOT IN ('pending', 'active') THEN
    RETURN NEW;
  END IF;

  -- Ativar (ou reabrir por mudança de pessoa) uma sessão com validade já vencida: recusado.
  IF TG_OP = 'UPDATE' AND NEW.expires_at IS NOT NULL AND NEW.expires_at <= now() THEN
    RAISE EXCEPTION 'impersonacao_expirada' USING ERRCODE = '42501';
  END IF;
  _a := hashtextextended('impersonation:' || NEW.actor_user_id::text, 0);
  _b := hashtextextended('impersonation:' || NEW.target_user_id::text, 0);
  PERFORM pg_advisory_xact_lock(least(_a, _b));
  PERFORM pg_advisory_xact_lock(greatest(_a, _b));

  -- Entrada nova do MESMO administrador da plataforma: a anterior que ficou aberta é encerrada aqui
  -- (status 'ended', nada apagado) e a sessão do alvo no Auth é revogada, como na expiração. Líder não
  -- entra aqui (a entrada dele segue a regra de cadeia abaixo).
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = NEW.actor_user_id) THEN
    WITH encerradas AS (
      UPDATE public.operational_impersonation_sessions s
         SET status = 'ended', ended_at = coalesce(s.ended_at, now())
       WHERE s.id <> NEW.id AND s.actor_user_id = NEW.actor_user_id
         AND s.status IN ('pending', 'active')
       RETURNING s.auth_session_id, s.target_user_id
    )
    DELETE FROM auth.sessions a
     USING encerradas e
     WHERE e.auth_session_id IS NOT NULL AND a.id = e.auth_session_id AND a.user_id = e.target_user_id;
  END IF;

  -- 1º alvo ocupado (dois cliques no mesmo alvo = 23505), depois cadeia entre pessoas diferentes.
  IF EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s
              WHERE s.id <> NEW.id AND s.status IN ('pending', 'active')
                AND CASE WHEN s.expires_at IS NOT NULL THEN s.expires_at > now()
                         WHEN s.legado THEN s.requested_at > now() - interval '30 minutes'
                         ELSE true END
                AND s.target_user_id = NEW.target_user_id) THEN
    RAISE EXCEPTION 'impersonacao_alvo_ocupado' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s
              WHERE s.id <> NEW.id AND s.status IN ('pending', 'active')
                AND CASE WHEN s.expires_at IS NOT NULL THEN s.expires_at > now()
                         WHEN s.legado THEN s.requested_at > now() - interval '30 minutes'
                         ELSE true END
                AND (s.actor_user_id = NEW.actor_user_id
                     OR s.target_user_id = NEW.actor_user_id
                     OR s.actor_user_id = NEW.target_user_id)) THEN
    RAISE EXCEPTION 'impersonacao_em_cadeia' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
ALTER FUNCTION public.impersonation_sessao_validade() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_sessao_validade() FROM PUBLIC, anon, authenticated;

-- Expiração: agora cobre linhas sem prazo (inclusive legado). Idempotente; devolve quantas encerrou agora.
CREATE OR REPLACE FUNCTION public.impersonation_expirar()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE _n integer;
BEGIN
  WITH vencidas AS (
    UPDATE public.operational_impersonation_sessions s
       SET status = 'expired', ended_at = coalesce(s.ended_at, now())
     WHERE s.status IN ('pending', 'active')
       AND ((s.expires_at IS NOT NULL AND s.expires_at <= now())
            -- sem prazo (legado ou antiga da plataforma): vence 30 min depois do pedido
            OR (s.expires_at IS NULL AND s.requested_at <= now() - interval '30 minutes'))
     RETURNING s.auth_session_id, s.target_user_id
  ), apagadas AS (
    DELETE FROM auth.sessions a
     USING vencidas v
     WHERE v.auth_session_id IS NOT NULL AND a.id = v.auth_session_id AND a.user_id = v.target_user_id
  )
  SELECT count(*) INTO _n FROM vencidas;
  RETURN _n;
END $function$;
ALTER FUNCTION public.impersonation_expirar() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_expirar() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_expirar() TO service_role;
