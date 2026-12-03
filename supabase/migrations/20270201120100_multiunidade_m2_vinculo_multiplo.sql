-- ADM MAX — Multiunidade Fase 1 (M2) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120100_multiunidade_m2_vinculo_multiplo.rollback.sql

BEGIN;
DO $g$ BEGIN
  IF to_regclass('public.organization_groups') IS NULL THEN RAISE EXCEPTION 'Multiunidade: aplique M1 antes de M2'; END IF;
END $g$;
-- Chave da Fase 1: enquanto for false nenhum 2º vínculo ativo é aceito (vira true só na M8, depois de M4–M7).
CREATE OR REPLACE FUNCTION public.mu_multiunidade_pronta()
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $function$ SELECT false $function$;
REVOKE ALL ON FUNCTION public.mu_multiunidade_pronta() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS organization_members_one_org_per_user;
ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS liberado_por uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS liberado_em timestamptz,
  ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'cadastro';
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_members_origem_check') THEN
    ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_origem_check
      CHECK (origem IN ('cadastro', 'segunda_unidade'));
  END IF;
END $c$;
CREATE INDEX IF NOT EXISTS organization_members_user_ativo_idx ON public.organization_members (user_id) WHERE ativo;

CREATE TABLE IF NOT EXISTS public.organization_member_grants_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  acao text NOT NULL CHECK (acao IN ('GRANT', 'REVOKE')),
  ator_user_id uuid NOT NULL,
  ator_plataforma boolean NOT NULL DEFAULT false,
  alvo_user_id uuid NOT NULL,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  origem_organization_id uuid REFERENCES public.organizations(id),
  papeis text[] NOT NULL DEFAULT '{}',
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS organization_member_grants_audit_alvo_idx ON public.organization_member_grants_audit (alvo_user_id, em);
ALTER TABLE public.organization_member_grants_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_member_grants_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.organization_member_grants_audit TO service_role;

DROP TRIGGER IF EXISTS mu_member_grants_audit_ro ON public.organization_member_grants_audit;
CREATE TRIGGER mu_member_grants_audit_ro BEFORE UPDATE OR DELETE ON public.organization_member_grants_audit
  FOR EACH ROW EXECUTE FUNCTION public.mu_somente_insercao();
DROP TRIGGER IF EXISTS mu_member_grants_audit_ro_t ON public.organization_member_grants_audit;
CREATE TRIGGER mu_member_grants_audit_ro_t BEFORE TRUNCATE ON public.organization_member_grants_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.mu_somente_insercao();

-- Guarda: 2º vínculo ATIVO só (a) com a chave da fase ligada, (b) pela RPC auditada, (c) entre unidades do mesmo grupo.
CREATE OR REPLACE FUNCTION public.mu_member_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
BEGIN
  -- Só vale para vínculo fora da unidade de origem (perfil): reativar a origem segue o cadastro normal.
  -- INSERT de 2º vínculo (mesmo inativo) e reativação de 2º vínculo exigem a liberação auditada.
  IF (TG_OP = 'INSERT' OR NEW.ativo)
     AND NEW.organization_id IS DISTINCT FROM (SELECT p.organization_id FROM public.profiles p WHERE p.id = NEW.user_id)
     AND EXISTS (SELECT 1 FROM public.organization_members m
       WHERE m.user_id = NEW.user_id AND m.organization_id <> NEW.organization_id) THEN
    IF NOT public.mu_multiunidade_pronta() THEN
      RAISE EXCEPTION 'Pessoa ja tem unidade ativa (multiunidade ainda nao liberada)' USING ERRCODE = '23505';
    END IF;
    IF coalesce(current_setting('mu.liberacao', true), '') <> '1' OR current_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Segunda unidade so pela liberacao auditada' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.organization_members m
                 JOIN public.organizations a ON a.id = m.organization_id
                 JOIN public.organizations b ON b.id = NEW.organization_id
                WHERE m.user_id = NEW.user_id AND m.organization_id <> NEW.organization_id AND m.ativo
                  AND (a.group_id IS NULL OR a.group_id IS DISTINCT FROM b.group_id)) THEN
      RAISE EXCEPTION 'So unidades do mesmo grupo podem ser ligadas' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.mu_member_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mu_member_guard ON public.organization_members;
CREATE TRIGGER trg_mu_member_guard BEFORE INSERT OR UPDATE OF ativo, organization_id, user_id ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.mu_member_guard();

CREATE OR REPLACE FUNCTION public.mt_1e_member_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('role', true) IN ('authenticated', 'anon', 'service_role') THEN
    IF TG_OP = 'UPDATE' AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
                             OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
      RAISE EXCEPTION 'Usuario nao pode ser movido entre agencias' USING ERRCODE = '42501';
    END IF;
    -- M2 multiunidade: 2ª unidade só pela liberação auditada (grant_second_unit), que marca mu.liberacao.
    IF TG_OP = 'INSERT' AND NOT (coalesce(current_setting('mu.liberacao', true), '') = '1'
        AND current_user IN ('postgres', 'supabase_admin')) AND EXISTS (SELECT 1 FROM public.profiles p
        WHERE p.id = NEW.user_id AND p.organization_id <> NEW.organization_id) THEN
      RAISE EXCEPTION 'Usuario nao pode ser movido entre agencias' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
COMMIT;
