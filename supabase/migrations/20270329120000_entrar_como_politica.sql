-- 20270329120000_entrar_como_politica (cartão t_0d1e3876, fatia F1 da SPEC t_00bd5f3c "Entrar como" para
-- Gestor e Team Leader). SÓ BANCO: política única + validade de 30 min + auditoria por RPC.
--   D1/D2/D3/D4  public.impersonation_pode_entrar(_ator, _alvo): regra ÚNICA (gatilho, servidor e tela).
--   D5           expires_at (requested_at + 30 min, CHECK ≤ 30 min), status 'expired',
--                public.impersonation_expirar() + pg_cron a cada minuto.
--   D9           1 sessão pending/active por alvo (índice único parcial) e sem cadeia (ator já "como outro").
--   D12          public.impersonation_auditoria_ler(): admin/super_admin da própria org e plataforma.
--   Gatilho do ator (20261022010000): aceita plataforma (como hoje) OU impersonation_pode_entrar.
-- O servidor (F3) continua aceitando só a plataforma até a chave ENTRAR_COMO_LIDERES ser ligada (F7).
--
-- EFEITO NA APLICAÇÃO (produção, leitura de 08/12/2026: 35 sessões 'active', todas com mais de 30 min,
-- 9 alvos com mais de uma aberta): antes do índice único, as sessões pending/active já vencidas viram
-- 'expired' e a linha correspondente de auth.sessions do ALVO é apagada (mesmo efeito do cron).
-- Se sobrar alvo com 2 sessões no prazo, a criação do índice falha e a migration inteira volta (fail-closed).
-- Rollback: supabase/rollback/20270329120000_entrar_como_politica.sql (testado em transação desfeita).
-- NÃO aplicar em produção sem o "sim" de Denis. Sem BEGIN/COMMIT próprios.

-- 1) Status 'expired' (o resto da lista é o de produção).
ALTER TABLE public.operational_impersonation_sessions
  DROP CONSTRAINT IF EXISTS operational_impersonation_sessions_status_check;
ALTER TABLE public.operational_impersonation_sessions
  ADD CONSTRAINT operational_impersonation_sessions_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'active'::text, 'ended'::text, 'failed'::text, 'expired'::text]));

-- 2) Validade: expires_at = requested_at + 30 min (padrão posto pelo gatilho da seção 5; o DEFAULT de coluna
--    não pode citar outra coluna). Linhas antigas recebem o mesmo cálculo. CHECK impede mais de 30 min.
ALTER TABLE public.operational_impersonation_sessions ADD COLUMN IF NOT EXISTS expires_at timestamptz;
UPDATE public.operational_impersonation_sessions
   SET expires_at = requested_at + interval '30 minutes'
 WHERE expires_at IS NULL;
ALTER TABLE public.operational_impersonation_sessions ALTER COLUMN expires_at SET NOT NULL;
ALTER TABLE public.operational_impersonation_sessions
  DROP CONSTRAINT IF EXISTS operational_impersonation_sessions_validade_check;
ALTER TABLE public.operational_impersonation_sessions
  ADD CONSTRAINT operational_impersonation_sessions_validade_check
  CHECK (expires_at <= requested_at + interval '30 minutes');

-- 3) Regra única (D1–D4, Q1, Q2, Q6). Dono postgres (nunca mt_1b_definer). Só o servidor (service_role)
--    e o gatilho a usam: authenticated/anon não executam (evita sondar quem lidera quem).
CREATE OR REPLACE FUNCTION public.impersonation_pode_entrar(_ator uuid, _alvo uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE _org uuid;
BEGIN
  IF _ator IS NULL OR _alvo IS NULL OR _ator = _alvo THEN
    RETURN false;
  END IF;

  -- Alvo nunca é plataforma nem "Administrador principal" (vale para todos os atores).
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _alvo)
     OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _alvo AND role = 'super_admin') THEN
    RETURN false;
  END IF;

  -- Plataforma (como hoje): qualquer alvo ativo que não seja plataforma/super_admin. A organização do
  -- contexto é conferida pelo servidor (orgId do contexto da plataforma, nunca do navegador).
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _ator) THEN
    RETURN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _alvo AND p.ativo IS TRUE);
  END IF;

  -- Líder: a organização é a do ator (a mesma que is_lead_of usa).
  _org := public.user_org(_ator);
  IF _org IS NULL OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = _org AND o.status = 'ativa') THEN
    RETURN false;
  END IF;

  -- Ator: ativo, membro ativo da org, gestor ou team_leader nela, SEM admin/super_admin somado (Q2/D3).
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _ator AND p.ativo IS TRUE)
     OR NOT EXISTS (SELECT 1 FROM public.organization_members m
                     WHERE m.user_id = _ator AND m.organization_id = _org AND m.ativo)
     OR NOT EXISTS (SELECT 1 FROM public.user_roles r
                     WHERE r.user_id = _ator AND r.organization_id = _org
                       AND r.role IN ('gestor', 'team_leader'))
     OR EXISTS (SELECT 1 FROM public.user_roles r
                 WHERE r.user_id = _ator AND r.role IN ('admin', 'super_admin')) THEN
    RETURN false;
  END IF;

  -- Alvo: ativo, membro ativo da MESMA org e SOMENTE corretor (qualquer outro papel nega — D2/Q1/Q6).
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _alvo AND p.ativo IS TRUE)
     OR NOT EXISTS (SELECT 1 FROM public.organization_members m
                     WHERE m.user_id = _alvo AND m.organization_id = _org AND m.ativo)
     OR NOT EXISTS (SELECT 1 FROM public.user_roles r
                     WHERE r.user_id = _alvo AND r.organization_id = _org AND r.role = 'corretor')
     OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _alvo AND r.role <> 'corretor') THEN
    RETURN false;
  END IF;

  -- Equipe (D1): exatamente is_lead_of (titular, auxiliar ou equipe-mãe 1 nível).
  RETURN coalesce(public.is_lead_of(_ator, _alvo), false);
END
$function$;
ALTER FUNCTION public.impersonation_pode_entrar(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_pode_entrar(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.impersonation_pode_entrar(uuid, uuid) TO service_role;

-- 4) Gatilho do ator: plataforma (como hoje) OU impersonation_pode_entrar. Mesmo nome, mesmos atributos
--    (SECURITY DEFINER, search_path ''). Também reavalia quando o ALVO muda (a regra depende dele).
CREATE OR REPLACE FUNCTION public.impersonation_actor_plataforma()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
     AND NEW.target_user_id IS NOT DISTINCT FROM OLD.target_user_id THEN
    RETURN NEW;
  END IF;
  IF NEW.actor_user_id IS NULL
     OR NOT (EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = NEW.actor_user_id)
             OR public.impersonation_pode_entrar(NEW.actor_user_id, NEW.target_user_id)) THEN
    RAISE EXCEPTION 'impersonacao_so_plataforma' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.impersonation_actor_plataforma() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_impersonation_actor_plataforma ON public.operational_impersonation_sessions;
CREATE TRIGGER trg_01_impersonation_actor_plataforma
  BEFORE INSERT OR UPDATE OF actor_user_id, target_user_id ON public.operational_impersonation_sessions
  FOR EACH ROW EXECUTE FUNCTION public.impersonation_actor_plataforma();

-- 5) Validade padrão + sem cadeia (D5, D9). Roda depois do gatilho do ator (ordem alfabética: trg_02).
--    Cadeia: o ator já está "como outro" (é ator de sessão ativa no prazo) ou ele mesmo é o alvo de uma
--    sessão ativa (está sendo usado por alguém), ou o alvo está agora "como outro".
CREATE OR REPLACE FUNCTION public.impersonation_sessao_validade()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.expires_at := coalesce(NEW.expires_at, NEW.requested_at + interval '30 minutes');
    IF EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s
                WHERE s.status = 'active' AND s.expires_at > now()
                  AND (s.actor_user_id = NEW.actor_user_id
                       OR s.target_user_id = NEW.actor_user_id
                       OR s.actor_user_id = NEW.target_user_id)) THEN
      RAISE EXCEPTION 'impersonacao_em_cadeia' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
ALTER FUNCTION public.impersonation_sessao_validade() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_sessao_validade() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_02_impersonation_validade ON public.operational_impersonation_sessions;
CREATE TRIGGER trg_02_impersonation_validade
  BEFORE INSERT ON public.operational_impersonation_sessions
  FOR EACH ROW EXECUTE FUNCTION public.impersonation_sessao_validade();

-- 6) Expiração (D5): vencida -> 'expired' e apaga a sessão do Auth do ALVO (refresh deixa de funcionar).
--    Idempotente: devolve quantas venceram agora (0 na repetição).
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
     WHERE s.status IN ('pending', 'active') AND s.expires_at <= now()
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

-- Sessões antigas já vencidas saem de pending/active ANTES do índice único (ver cabeçalho).
SELECT public.impersonation_expirar();

-- 7) Uma sessão pending/active por alvo (D9). Dois cliques -> 23505.
CREATE UNIQUE INDEX IF NOT EXISTS operational_impersonation_um_alvo_idx
  ON public.operational_impersonation_sessions (target_user_id)
  WHERE status IN ('pending', 'active');

-- 8) Auditoria (D12): admin/super_admin da própria org (organização atual) e plataforma (todas).
--    Gestor, TL, corretor e sem login: 42501. Devolve só ids, status, datas e contagem de ações.
CREATE OR REPLACE FUNCTION public.impersonation_auditoria_ler()
 RETURNS TABLE (sessao_id uuid, organization_id uuid, actor_user_id uuid, target_user_id uuid, status text,
                requested_at timestamptz, started_at timestamptz, ended_at timestamptz, expires_at timestamptz,
                acoes bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE _uid uuid := auth.uid(); _plat boolean; _org uuid;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'auditoria_sem_permissao' USING ERRCODE = '42501';
  END IF;
  _plat := EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = _uid);
  IF NOT _plat THEN
    _org := public.current_org_id();
    IF _org IS NULL OR NOT coalesce(public.has_any_role(_uid, ARRAY['admin', 'super_admin']::public.app_role[]), false) THEN
      RAISE EXCEPTION 'auditoria_sem_permissao' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN QUERY
    SELECT s.id, s.organization_id, s.actor_user_id, s.target_user_id, s.status,
           s.requested_at, s.started_at, s.ended_at, s.expires_at,
           (SELECT count(*) FROM public.operational_impersonation_actions a WHERE a.impersonation_session_id = s.id)
      FROM public.operational_impersonation_sessions s
     WHERE _plat OR s.organization_id = _org
     ORDER BY s.requested_at DESC;
END $function$;
ALTER FUNCTION public.impersonation_auditoria_ler() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_auditoria_ler() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.impersonation_auditoria_ler() TO authenticated, service_role;

-- 9) Tabelas continuam fechadas para o navegador (leitura só pela RPC).
REVOKE ALL ON TABLE public.operational_impersonation_sessions FROM anon, authenticated;
REVOKE ALL ON TABLE public.operational_impersonation_actions FROM anon, authenticated;

-- 10) Cron a cada minuto (pg_cron existe em produção e homologação; sem ele, só a chamada do servidor).
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-expirar';
    PERFORM cron.schedule('impersonation-expirar', '* * * * *', 'select public.impersonation_expirar()');
  END IF;
END $cron$;
