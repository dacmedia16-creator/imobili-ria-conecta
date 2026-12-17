-- Rollback de 20270515120000_mu_lista_unificada_e1a.sql (t_8cfdb2e2). Remove só o que a E1a criou.
-- Perde: a chave por pessoa, a auditoria dela e as siglas (coluna nova, preenchida pelo sistema; refazem no reaplicar).
BEGIN;
DROP FUNCTION IF EXISTS public.mu_lista_unificada_estado();
DROP FUNCTION IF EXISTS public.mu_lista_unificada_definir(uuid, boolean);
DROP FUNCTION IF EXISTS public.mu_tem_papel_na_org(uuid, uuid, public.app_role[]);
DROP FUNCTION IF EXISTS public.mu_orgs_visiveis(text);
DROP FUNCTION IF EXISTS public.plataforma_sigla_definir(uuid, text);
DROP TRIGGER IF EXISTS mu_org_sigla_grupo ON public.organizations;
DROP TRIGGER IF EXISTS mu_org_sigla_insert ON public.organizations;
DROP FUNCTION IF EXISTS public.mu_org_sigla_grupo();
DROP FUNCTION IF EXISTS public.mu_org_sigla_insert();
DROP FUNCTION IF EXISTS public.mu_sigla_backfill();
DROP FUNCTION IF EXISTS public.mu_sigla_gerar(text, uuid);
DROP INDEX IF EXISTS public.organizations_group_sigla_uq;
ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_sigla_check;
ALTER TABLE public.organizations DROP COLUMN IF EXISTS sigla;
DROP TABLE IF EXISTS public.mu_lista_unificada_audit;
DROP TABLE IF EXISTS public.mu_lista_unificada;
COMMIT;
