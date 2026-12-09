-- 20270329120000_entrar_como_politica (cartão t_0d1e3876, fatia F1 da SPEC t_00bd5f3c "Entrar como" para
-- Gestor e Team Leader). SÓ BANCO: política única + validade de 30 min + auditoria por RPC.
--   D1/D2/D3/D4  public.impersonation_pode_entrar(_ator, _alvo): regra ÚNICA (gatilho, servidor e tela).
--   D5           expires_at (requested_at + 30 min, CHECK ≤ 30 min), status 'expired',
--                public.impersonation_expirar() + pg_cron a cada minuto.
--   D9           1 sessão aberta por alvo e sem cadeia (ator já "como outro"), também na ativação
--                (pending -> active) e sob concorrência (trava por pessoa na transação).
--   D12          public.impersonation_auditoria_ler(): sessões E ações (tabela, operação, id do registro),
--                admin/super_admin da organização atual e plataforma.
--   Gatilho do ator (20261022010000): aceita plataforma (como hoje) OU impersonation_pode_entrar.
--
-- COMPATIBILIDADE COM O QUE ESTÁ NO AR (revisão 1 do PR #550):
--   O servidor de hoje (restore/end) só aceita pending/active/ended e só a plataforma inicia sessão. Por isso
--   esta migration NÃO mexe em nenhuma linha existente e NÃO impõe validade às sessões da plataforma:
--   - expires_at fica NULL nas linhas antigas e nas sessões novas da plataforma ("sem validade", como hoje);
--   - a validade de 30 min é posta só na sessão de LÍDER (ator que não é plataforma), que só a F3 cria;
--   - impersonation_expirar() só toca linhas com expires_at preenchido.
--   A F3 (que faz o restore aceitar 'expired') decide se a plataforma passa a ter validade.
--   Assim, aplicar e desfazer esta migration não altera nenhuma linha de sessão nem de auth.sessions.
-- D9 (revisão 2 do PR #550):
--   - coluna legado: as sessões que JÁ existem ficam legado = true (ADD COLUMN com padrão constante: só
--     catálogo, nenhuma linha reescrita, nenhum gatilho disparado); toda sessão nova nasce legado = false e
--     ninguém muda essa marca. A exceção do legado é só esta: a linha legada não é revalidada nas próprias
--     transições (o restore/finalize de hoje continua funcionando mesmo com o alvo duplicado de produção);
--   - toda sessão NOVA (líder ou plataforma) passa pela regra: 1 sessão aberta por alvo (23505) e sem
--     cadeia (42501), na inserção e na ativação, com trava por pessoa;
--   - "aberta" = pending/active e, com validade, expires_at no futuro. Sem validade: sessão NOVA
--     (legado = false, ex.: plataforma) fica aberta sem limite de idade até ser encerrada (a F3 define a
--     validade da plataforma); só a linha LEGADA (legado = true) tem corte de idade de 30 min, para que uma
--     sessão antiga esquecida não bloqueie ninguém para sempre (revisão 3 do PR #550).
-- Rollback: supabase/rollback/20270329120000_entrar_como_politica.sql (testado com sessões legadas).
-- NÃO aplicar em produção sem o "sim" de Denis. Sem BEGIN/COMMIT próprios.

-- 1) Status 'expired' (o resto da lista é o de produção).
ALTER TABLE public.operational_impersonation_sessions
  DROP CONSTRAINT IF EXISTS operational_impersonation_sessions_status_check;
ALTER TABLE public.operational_impersonation_sessions
  ADD CONSTRAINT operational_impersonation_sessions_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'active'::text, 'ended'::text, 'failed'::text, 'expired'::text]));

-- 2) Validade (nula = sessão da plataforma/legada, como hoje). O padrão requested_at + 30 min é posto pelo
--    gatilho da seção 5 (um DEFAULT de coluna não pode citar outra coluna). CHECK impede mais de 30 min.
ALTER TABLE public.operational_impersonation_sessions ADD COLUMN IF NOT EXISTS expires_at timestamptz;
-- Marca do legado (D9): linhas existentes = true (padrão constante, sem reescrita); novas = false.
ALTER TABLE public.operational_impersonation_sessions ADD COLUMN IF NOT EXISTS legado boolean NOT NULL DEFAULT true;
ALTER TABLE public.operational_impersonation_sessions ALTER COLUMN legado SET DEFAULT false;
ALTER TABLE public.operational_impersonation_sessions
  DROP CONSTRAINT IF EXISTS operational_impersonation_sessions_validade_check;
ALTER TABLE public.operational_impersonation_sessions
  ADD CONSTRAINT operational_impersonation_sessions_validade_check
  CHECK (expires_at IS NULL OR expires_at <= requested_at + interval '30 minutes');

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

-- 5) Validade + D9 (uma sessão aberta por alvo, sem cadeia). Roda depois do gatilho do ator (trg_02).
--    "Aberta" (pode bloquear) = pending/active E no prazo: com validade, expires_at > agora; sem validade e
--    legado = true, requested_at há menos de 30 min (corte de idade SÓ do legado); sem validade e
--    legado = false (sessão nova da plataforma), aberta sem limite de idade.
--    Vale para TODA sessão nova (líder ou plataforma), no INSERT e em toda volta a pending/active
--    (ativação pending -> active), com trava por pessoa (pg_advisory_xact_lock no ator e no alvo, em
--    ordem fixa): duas transações que dividem uma pessoa passam uma de cada vez e a segunda enxerga a 1ª.
--    Linha legada (legado = true, só as que existiam na migration) não é revalidada nas próprias transições.
--    Mensagens: impersonacao_em_cadeia (42501), impersonacao_alvo_ocupado (23505),
--    impersonacao_reabrir (42501, voltar de ended/failed/expired), impersonacao_validade (42501),
--    impersonacao_legado (42501, mudar a marca), impersonacao_expirada (42501, ativar vencida).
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

DROP TRIGGER IF EXISTS trg_02_impersonation_validade ON public.operational_impersonation_sessions;
CREATE TRIGGER trg_02_impersonation_validade
  BEFORE INSERT OR UPDATE OF status, actor_user_id, target_user_id, expires_at, legado
  ON public.operational_impersonation_sessions
  FOR EACH ROW EXECUTE FUNCTION public.impersonation_sessao_validade();

-- 6) Expiração (D5): sessão de líder vencida -> 'expired' e apaga a sessão do Auth do ALVO (o refresh deixa
--    de funcionar). Linhas sem expires_at (plataforma/legadas) nunca são tocadas.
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

-- 7) Reforço do D9 no índice: TODA sessão nova (legado = false), de líder ou da plataforma, com ou sem
--    validade, ocupa o alvo enquanto estiver pending/active. A sessão de líder vencida sai do índice quando
--    o cron (1 min) a marca 'expired'; até lá o gatilho já a ignora e o índice a mantém (no máximo 1 min).
--    Legado fora: criar o índice não depende de limpar nada (na aplicação, toda linha existente é legado).
CREATE UNIQUE INDEX IF NOT EXISTS operational_impersonation_um_alvo_idx
  ON public.operational_impersonation_sessions (target_user_id)
  WHERE status IN ('pending', 'active') AND NOT legado;

-- 8) Auditoria (D12): admin/super_admin da organização atual (só a dela) e plataforma (todas).
--    Gestor, TL, corretor e sem login: 42501. Devolve ids, status, datas e as AÇÕES da sessão
--    (tabela, operação, id do registro, quando) — nunca valores gravados, nomes, e-mails ou telefones.
CREATE OR REPLACE FUNCTION public.impersonation_auditoria_ler()
 RETURNS TABLE (sessao_id uuid, organization_id uuid, actor_user_id uuid, target_user_id uuid, status text,
                requested_at timestamptz, started_at timestamptz, ended_at timestamptz, expires_at timestamptz,
                acoes jsonb)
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
           coalesce((SELECT jsonb_agg(jsonb_build_object('tabela', a.table_name, 'operacao', a.operation,
                                                         'registro', a.record_id, 'em', a.created_at)
                                      ORDER BY a.created_at, a.id)
                       FROM public.operational_impersonation_actions a
                      WHERE a.impersonation_session_id = s.id
                        AND a.organization_id = s.organization_id), '[]'::jsonb)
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
