-- ADM MAX — Multiunidade Fase 1 (M1) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120000_multiunidade_m1_grupos.rollback.sql

BEGIN;
CREATE TABLE IF NOT EXISTS public.organization_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 120),
  owner_user_id uuid REFERENCES auth.users(id),
  -- Fase 1: liberar 2ª unidade é só do dono da plataforma; admins das duas unidades só quando ligado por grupo (Fase 3).
  admins_liberam boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id)
);
ALTER TABLE public.organization_groups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_groups FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.organization_groups TO service_role;

CREATE TABLE IF NOT EXISTS public.organization_group_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.organization_groups(id),
  organization_id uuid REFERENCES public.organizations(id),
  acao text NOT NULL CHECK (acao IN ('CRIAR_GRUPO', 'ENTRAR', 'SAIR')),
  ator_user_id uuid,
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.organization_group_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_group_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.organization_group_audit TO service_role;

CREATE OR REPLACE FUNCTION public.mu_somente_insercao()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION 'Auditoria: registro so pode ser incluido, nunca alterado ou apagado' USING ERRCODE = '42501';
END $function$;
REVOKE ALL ON FUNCTION public.mu_somente_insercao() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS mu_organization_group_audit_ro ON public.organization_group_audit;
CREATE TRIGGER mu_organization_group_audit_ro BEFORE UPDATE OR DELETE ON public.organization_group_audit
  FOR EACH ROW EXECUTE FUNCTION public.mu_somente_insercao();
DROP TRIGGER IF EXISTS mu_organization_group_audit_ro_t ON public.organization_group_audit;
CREATE TRIGGER mu_organization_group_audit_ro_t BEFORE TRUNCATE ON public.organization_group_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.mu_somente_insercao();

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS group_id uuid REFERENCES public.organization_groups(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS organizations_group_id_idx ON public.organizations (group_id) WHERE group_id IS NOT NULL;

-- Trocar o grupo de uma unidade não pode deixar ninguém com vínculos ativos em unidades de grupos diferentes.
CREATE OR REPLACE FUNCTION public.mu_org_group_guard()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF NEW.group_id IS DISTINCT FROM OLD.group_id AND EXISTS (
      SELECT 1 FROM public.organization_members a
        JOIN public.organization_members b ON b.user_id = a.user_id AND b.organization_id <> a.organization_id AND b.ativo
        JOIN public.organizations ob ON ob.id = b.organization_id
       WHERE a.organization_id = NEW.id AND a.ativo
         AND (NEW.group_id IS NULL OR ob.group_id IS DISTINCT FROM NEW.group_id)) THEN
    RAISE EXCEPTION 'Unidade tem pessoas ligadas a outras unidades do grupo: revogue as 2as unidades antes'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.mu_org_group_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS mu_org_group_guard ON public.organizations;
CREATE TRIGGER mu_org_group_guard BEFORE UPDATE OF group_id ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.mu_org_group_guard();

CREATE OR REPLACE FUNCTION public.platform_group_create(_nome text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _id uuid;
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o dono da plataforma cria grupos' USING ERRCODE = '42501';
  END IF;
  IF _nome IS NULL OR length(btrim(_nome)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Nome do grupo invalido' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.organization_groups (nome, created_by) VALUES (btrim(_nome), _ator) RETURNING id INTO _id;
  INSERT INTO public.organization_group_audit (group_id, acao, ator_user_id) VALUES (_id, 'CRIAR_GRUPO', _ator);
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_create(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_create(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_group_set_org(_org uuid, _group uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _ant uuid;
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o dono da plataforma poe unidades em grupos' USING ERRCODE = '42501';
  END IF;
  SELECT group_id INTO _ant FROM public.organizations WHERE id = _org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Imobiliaria nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _group IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organization_groups WHERE id = _group) THEN
    RAISE EXCEPTION 'Grupo nao encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF _ant IS NOT DISTINCT FROM _group THEN RETURN; END IF;
  UPDATE public.organizations SET group_id = _group WHERE id = _org;
  IF _ant IS NOT NULL THEN
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao, ator_user_id) VALUES (_ant, _org, 'SAIR', _ator);
  END IF;
  IF _group IS NOT NULL THEN
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao, ator_user_id) VALUES (_group, _org, 'ENTRAR', _ator);
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_set_org(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_set_org(uuid,uuid) TO authenticated;

-- Preenchimento aprovado por Denis (02/12/2026, "2 sim"): grupo "Única" = RE/MAX Única Escolha + Única Escolha III.
-- Só cria se as duas unidades existirem (homologação pode não ter a III).
DO $seed$
BEGIN
  IF (SELECT count(*) FROM public.organizations
       WHERE id IN ('00000000-0000-4000-8000-000000000001', '817aa8cd-3883-484a-a594-18ecd2d36035')) = 2 THEN
    INSERT INTO public.organization_groups (id, nome) VALUES ('6a0e0000-0000-4000-8000-0000000000e1', 'Única')
      ON CONFLICT (id) DO NOTHING;
    UPDATE public.organizations SET group_id = '6a0e0000-0000-4000-8000-0000000000e1'
     WHERE id IN ('00000000-0000-4000-8000-000000000001', '817aa8cd-3883-484a-a594-18ecd2d36035') AND group_id IS NULL;
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao)
    SELECT '6a0e0000-0000-4000-8000-0000000000e1', x, 'ENTRAR'
      FROM unnest(ARRAY['00000000-0000-4000-8000-000000000001', '817aa8cd-3883-484a-a594-18ecd2d36035']::uuid[]) x
     WHERE NOT EXISTS (SELECT 1 FROM public.organization_group_audit a WHERE a.organization_id = x AND a.acao = 'ENTRAR');
  ELSE
    RAISE NOTICE 'Grupo Única não criado: unidades não existem neste banco';
  END IF;
END $seed$;
COMMIT;
