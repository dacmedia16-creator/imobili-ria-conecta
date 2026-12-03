-- ADM MAX — Multiunidade Fase 1 (M1 — DESFAZER) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120000_multiunidade_m1_grupos.rollback.sql

BEGIN;
DROP FUNCTION IF EXISTS public.platform_group_set_org(uuid, uuid);
DROP FUNCTION IF EXISTS public.platform_group_create(text);
DROP TRIGGER IF EXISTS mu_org_group_guard ON public.organizations;
DROP FUNCTION IF EXISTS public.mu_org_group_guard();
DROP INDEX IF EXISTS public.organizations_group_id_idx;
ALTER TABLE public.organizations DROP COLUMN IF EXISTS group_id;
DROP TABLE IF EXISTS public.organization_group_audit;
DROP TABLE IF EXISTS public.organization_groups;
DROP FUNCTION IF EXISTS public.mu_somente_insercao();
COMMIT;
