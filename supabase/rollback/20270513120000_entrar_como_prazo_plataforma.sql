-- Rollback de 20270513120000_entrar_como_prazo_plataforma: volta as duas funções às da F1 (20270329120000).
-- Não altera linhas já gravadas (nenhum dado é desfeito).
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
    IF NOT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = NEW.actor_user_id) THEN
      NEW.expires_at := coalesce(NEW.expires_at, NEW.requested_at + interval '30 minutes');
    END IF;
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
     WHERE s.status IN ('pending', 'active') AND s.expires_at IS NOT NULL AND s.expires_at <= now()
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
