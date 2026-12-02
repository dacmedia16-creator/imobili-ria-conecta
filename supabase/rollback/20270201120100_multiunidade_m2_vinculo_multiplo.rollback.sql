-- ADM MAX — Multiunidade Fase 1 (M2 — DESFAZER) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120100_multiunidade_m2_vinculo_multiplo.rollback.sql

BEGIN;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_members GROUP BY user_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Rollback M2: existem pessoas com mais de um vinculo; revogue/remova as 2as unidades antes';
  END IF;
END $g$;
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
    IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.profiles p
        WHERE p.id = NEW.user_id AND p.organization_id <> NEW.organization_id) THEN
      RAISE EXCEPTION 'Usuario nao pode ser movido entre agencias' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_mu_member_guard ON public.organization_members;
DROP FUNCTION IF EXISTS public.mu_member_guard();
DROP TABLE IF EXISTS public.organization_member_grants_audit;
DROP INDEX IF EXISTS public.organization_members_user_ativo_idx;
ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS organization_members_origem_check;
ALTER TABLE public.organization_members DROP COLUMN IF EXISTS origem, DROP COLUMN IF EXISTS liberado_em, DROP COLUMN IF EXISTS liberado_por;
ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_one_org_per_user UNIQUE (user_id);
DROP FUNCTION IF EXISTS public.mu_multiunidade_pronta();
COMMIT;
