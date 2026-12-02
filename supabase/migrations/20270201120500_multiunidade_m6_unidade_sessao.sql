-- ADM MAX — Multiunidade Fase 1 (M6) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120500_multiunidade_m6_unidade_sessao.rollback.sql
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL AND 'M6' <> 'M1' AND 'M6' <> 'M2' THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1 e M2 antes de M6';
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.user_org_context_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  auth_session_id uuid NOT NULL,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS user_org_context_sessions_aberta_uidx
  ON public.user_org_context_sessions (auth_session_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS user_org_context_sessions_user_idx ON public.user_org_context_sessions (user_id, organization_id) WHERE ended_at IS NULL;
ALTER TABLE public.user_org_context_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_org_context_sessions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.user_org_context_sessions TO service_role;

CREATE TABLE IF NOT EXISTS public.user_org_context_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  context_session_id uuid NOT NULL REFERENCES public.user_org_context_sessions(id),
  user_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  organizacao_anterior uuid,
  acao text NOT NULL CHECK (acao IN ('TROCA')),
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.user_org_context_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_org_context_actions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.user_org_context_actions TO service_role;

DROP TRIGGER IF EXISTS mu_user_org_context_actions_ro ON public.user_org_context_actions;
CREATE TRIGGER mu_user_org_context_actions_ro BEFORE UPDATE OR DELETE ON public.user_org_context_actions
  FOR EACH ROW EXECUTE FUNCTION public.mu_somente_insercao();
DROP TRIGGER IF EXISTS mu_user_org_context_actions_ro_t ON public.user_org_context_actions;
CREATE TRIGGER mu_user_org_context_actions_ro_t BEFORE TRUNCATE ON public.user_org_context_actions
  FOR EACH STATEMENT EXECUTE FUNCTION public.mu_somente_insercao();
CREATE TABLE IF NOT EXISTS public.user_org_last_used (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_org_last_used ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_org_last_used FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.user_org_last_used TO service_role;

-- Unidade escolhida NESTA sessão de login (presa a auth.sessions, como o contexto da plataforma).
CREATE OR REPLACE FUNCTION public.mu_sessao_org()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT s.organization_id FROM public.user_org_context_sessions s
   WHERE s.user_id = auth.uid() AND s.auth_session_id = public.mt_pc_auth_session() AND s.ended_at IS NULL
   ORDER BY s.started_at DESC LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.mu_sessao_org() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.minhas_unidades()
 RETURNS TABLE(organization_id uuid, nome text, atual boolean, origem boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT o.id, o.nome, o.id = public.current_org_id(), o.id = p.organization_id
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
   WHERE m.user_id = auth.uid() AND m.ativo
   ORDER BY o.id <> p.organization_id, o.nome
$function$;
REVOKE ALL ON FUNCTION public.minhas_unidades() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.minhas_unidades() TO authenticated;

CREATE OR REPLACE FUNCTION public.unidade_atual()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('organization_id', o.id, 'nome', o.nome,
    'varias', (SELECT count(*) FROM public.organization_members m JOIN public.organizations x ON x.id = m.organization_id
                AND x.status = 'ativa' WHERE m.user_id = auth.uid() AND m.ativo) > 1)
    FROM public.organizations o WHERE o.id = public.current_org_id()
$function$;
REVOKE ALL ON FUNCTION public.unidade_atual() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unidade_atual() TO authenticated;

CREATE OR REPLACE FUNCTION public.trocar_unidade(_org uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _sid uuid; _id uuid; _ant uuid;
BEGIN
  IF current_setting('role', true) <> 'authenticated' OR _uid IS NULL THEN
    RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
  END IF;
  IF public.mt_pc_context_org() IS NOT NULL THEN
    RAISE EXCEPTION 'Saia do contexto de imobiliaria da plataforma antes de trocar de unidade' USING ERRCODE = '42501';
  END IF;
  _sid := public.mt_pc_auth_session();
  IF _sid IS NULL THEN RAISE EXCEPTION 'Sessao de login ausente ou encerrada: entre novamente' USING ERRCODE = '42501'; END IF;
  IF _org IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.organization_members m
        JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
        JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
       WHERE m.user_id = _uid AND m.organization_id = _org AND m.ativo) THEN
    RAISE EXCEPTION 'Unidade indisponivel para voce' USING ERRCODE = '42501';
  END IF;
  _ant := public.current_org_id();
  UPDATE public.user_org_context_sessions SET ended_at = now()
   WHERE auth_session_id = _sid AND ended_at IS NULL;
  INSERT INTO public.user_org_context_sessions (user_id, auth_session_id, organization_id)
  VALUES (_uid, _sid, _org) RETURNING id INTO _id;
  INSERT INTO public.user_org_context_actions (context_session_id, user_id, organization_id, organizacao_anterior, acao)
  VALUES (_id, _uid, _org, _ant, 'TROCA');
  INSERT INTO public.user_org_last_used (user_id, organization_id, updated_at) VALUES (_uid, _org, now())
  ON CONFLICT (user_id) DO UPDATE SET organization_id = EXCLUDED.organization_id, updated_at = now();
  PERFORM set_config('mt.ctx', '', false);
  PERFORM set_config('mt.ctx_m', '', false);
  RETURN public.unidade_atual();
END $function$;
REVOKE ALL ON FUNCTION public.trocar_unidade(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trocar_unidade(uuid) TO authenticated;
COMMIT;
