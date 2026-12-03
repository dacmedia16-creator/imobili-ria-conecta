-- ADM MAX — Multiunidade Fase 1 (M3 — DESFAZER) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120200_multiunidade_m3_liberacao.rollback.sql
BEGIN;
CREATE OR REPLACE FUNCTION public.log_role_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.activity_logs (autor_id, sale_id, acao, payload, organization_id)
  VALUES (auth.uid(), NULL,
    CASE WHEN TG_OP = 'INSERT' THEN 'role_granted' ELSE 'role_revoked' END,
    jsonb_build_object('target_user', COALESCE(NEW.user_id, OLD.user_id),
      'role', COALESCE(NEW.role, OLD.role)::text),
    COALESCE(NEW.organization_id, OLD.organization_id));
  RETURN COALESCE(NEW, OLD);
END $function$;

DROP FUNCTION IF EXISTS public.revoke_unit(uuid, uuid);
DROP FUNCTION IF EXISTS public.grant_second_unit(uuid, uuid, public.app_role[]);
DROP FUNCTION IF EXISTS public.mu_pode_liberar(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.mu_admin_ativo_em(uuid, uuid);
COMMIT;
