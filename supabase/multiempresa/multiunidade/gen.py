#!/usr/bin/env python3
"""Gera as migrations M1–M8 da multiunidade (t_3279eaa2) + rollbacks, a partir das definições ATUAIS
(defs_orig.json, lido da cópia restaurada = produção de 02/12). Toda substituição é conferida (falha se o
trecho original não existir exatamente uma vez)."""
import json, pathlib, re

D = json.load(open('/root/.hermes/kanban/workspaces/t_3279eaa2/s/defs_orig.json'))
REPO = pathlib.Path('/data/hermes-workspaces/max/imobili-ria-conecta-publish/.worktrees/t_3279eaa2/supabase')
MIG, RB = REPO / 'migrations', REPO / 'rollback'
HDR = ("-- ADM MAX — Multiunidade Fase 1 ({m}) — t_3279eaa2 — aprovado por Denis em 02/12/2026 (\"1 sim / 2 sim\").\n"
       "-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/{rb}\n")


def fn(sig):
    return D[sig]['def'].rstrip() + ';\n'


def rep(sig, pairs):
    s = D[sig]['def']
    for old, new in pairs:
        n = s.count(old)
        if n != 1:
            raise SystemExit(f'{sig}: trecho encontrado {n}x (esperado 1): {old[:80]!r}')
        s = s.replace(old, new)
    return s.rstrip() + ';\n'


def lock(name):
    return ("DO $g$ BEGIN\n  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL AND '" + name + "' <> 'M1' AND '" + name + "' <> 'M2' THEN\n"
            "    RAISE EXCEPTION 'Multiunidade: aplique M1 e M2 antes de " + name + "';\n  END IF;\nEND $g$;\n")


def revoke(sig, grant_auth=False):
    s = f"REVOKE ALL ON FUNCTION {sig} FROM PUBLIC, anon, authenticated;\n"
    if grant_auth:
        s += f"GRANT EXECUTE ON FUNCTION {sig} TO authenticated;\n"
    return s


def tbl_lock(t):
    return (f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY;\n"
            f"REVOKE ALL ON TABLE {t} FROM PUBLIC, anon, authenticated, service_role;\n"
            f"GRANT SELECT ON TABLE {t} TO service_role;\n")


APPEND_ONLY = r"""
CREATE OR REPLACE FUNCTION public.mu_somente_insercao()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION 'Auditoria: registro so pode ser incluido, nunca alterado ou apagado' USING ERRCODE = '42501';
END $function$;
""" + revoke('public.mu_somente_insercao()')

files = {}

# ---------------------------------------------------------------- M1 grupos
M1 = r"""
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
""" + tbl_lock('public.organization_groups') + r"""
CREATE TABLE IF NOT EXISTS public.organization_group_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.organization_groups(id),
  organization_id uuid REFERENCES public.organizations(id),
  acao text NOT NULL CHECK (acao IN ('CRIAR_GRUPO', 'ENTRAR', 'SAIR')),
  ator_user_id uuid,
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
""" + tbl_lock('public.organization_group_audit') + APPEND_ONLY + r"""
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
""" + revoke('public.mu_org_group_guard()') + r"""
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
""" + revoke('public.platform_group_create(text)', True) + r"""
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
""" + revoke('public.platform_group_set_org(uuid,uuid)', True) + r"""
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
"""
M1_RB = r"""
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
"""
files['20270201120000_multiunidade_m1_grupos'] = ('M1', M1, M1_RB)

# ---------------------------------------------------------------- M2 vínculo múltiplo
LOCK_NEW = rep('public.mt_1e_member_lock()', [(
    "    IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.profiles p\n        WHERE p.id = NEW.user_id AND p.organization_id <> NEW.organization_id) THEN",
    "    -- M2 multiunidade: 2ª unidade só pela liberação auditada (grant_second_unit), que marca mu.liberacao.\n"
    "    IF TG_OP = 'INSERT' AND NOT (coalesce(current_setting('mu.liberacao', true), '') = '1'\n"
    "        AND current_user IN ('postgres', 'supabase_admin')) AND EXISTS (SELECT 1 FROM public.profiles p\n"
    "        WHERE p.id = NEW.user_id AND p.organization_id <> NEW.organization_id) THEN")])
M2 = r"""
BEGIN;
DO $g$ BEGIN
  IF to_regclass('public.organization_groups') IS NULL THEN RAISE EXCEPTION 'Multiunidade: aplique M1 antes de M2'; END IF;
END $g$;
-- Chave da Fase 1: enquanto for false nenhum 2º vínculo ativo é aceito (vira true só na M8, depois de M4–M7).
CREATE OR REPLACE FUNCTION public.mu_multiunidade_pronta()
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $function$ SELECT false $function$;
""" + revoke('public.mu_multiunidade_pronta()') + r"""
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
""" + tbl_lock('public.organization_member_grants_audit') + r"""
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
""" + revoke('public.mu_member_guard()') + r"""
DROP TRIGGER IF EXISTS trg_mu_member_guard ON public.organization_members;
CREATE TRIGGER trg_mu_member_guard BEFORE INSERT OR UPDATE OF ativo, organization_id, user_id ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.mu_member_guard();

""" + LOCK_NEW + "COMMIT;\n"
M2_RB = r"""
BEGIN;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_members GROUP BY user_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Rollback M2: existem pessoas com mais de um vinculo; revogue/remova as 2as unidades antes';
  END IF;
END $g$;
""" + fn('public.mt_1e_member_lock()') + r"""
DROP TRIGGER IF EXISTS trg_mu_member_guard ON public.organization_members;
DROP FUNCTION IF EXISTS public.mu_member_guard();
DROP TABLE IF EXISTS public.organization_member_grants_audit;
DROP INDEX IF EXISTS public.organization_members_user_ativo_idx;
ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS organization_members_origem_check;
ALTER TABLE public.organization_members DROP COLUMN IF EXISTS origem, DROP COLUMN IF EXISTS liberado_em, DROP COLUMN IF EXISTS liberado_por;
ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_one_org_per_user UNIQUE (user_id);
DROP FUNCTION IF EXISTS public.mu_multiunidade_pronta();
COMMIT;
"""
files['20270201120100_multiunidade_m2_vinculo_multiplo'] = ('M2', M2, M2_RB)

# ---------------------------------------------------------------- M3 liberação
LOGROLE_NEW = rep('public.log_role_change()', [("BEGIN\n  INSERT INTO public.activity_logs",
  "BEGIN\n  -- M3 multiunidade: na liberação/revogação auditada o registro fica em organization_member_grants_audit.\n"
  "  IF coalesce(current_setting('mu.liberacao', true), '') = '1' THEN RETURN COALESCE(NEW, OLD); END IF;\n"
  "  INSERT INTO public.activity_logs")])
M3 = r"""
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL THEN RAISE EXCEPTION 'Multiunidade: aplique M2 antes de M3'; END IF;
END $g$;
CREATE OR REPLACE FUNCTION public.mu_admin_ativo_em(_u uuid, _org uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT _u IS NOT NULL AND _org IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.organization_members m
                  JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
                  JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
                 WHERE m.user_id = _u AND m.organization_id = _org AND m.ativo)
    AND EXISTS (SELECT 1 FROM public.user_roles r
                 WHERE r.user_id = _u AND r.organization_id = _org AND r.role IN ('admin', 'super_admin'))
$function$;
""" + revoke('public.mu_admin_ativo_em(uuid,uuid)') + r"""
-- Quem pode liberar/revogar: dono da plataforma; ou (se o grupo permitir) admin ATIVO nas DUAS unidades.
CREATE OR REPLACE FUNCTION public.mu_pode_liberar(_ator uuid, _origem uuid, _destino uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT coalesce(public.is_platform_super_admin(_ator), false)
      OR (coalesce((SELECT g.admins_liberam FROM public.organizations o JOIN public.organization_groups g ON g.id = o.group_id
                     WHERE o.id = _destino), false)
          AND public.mu_admin_ativo_em(_ator, _origem) AND public.mu_admin_ativo_em(_ator, _destino))
$function$;
""" + revoke('public.mu_pode_liberar(uuid,uuid,uuid)') + r"""
CREATE OR REPLACE FUNCTION public.grant_second_unit(_user uuid, _org uuid, _roles public.app_role[] DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  _ator uuid := auth.uid(); _plat boolean; _origem uuid; _g uuid; _gd uuid; _sa boolean;
  _perm public.app_role[]; _r public.app_role[]; _m public.organization_members%ROWTYPE; _existe boolean;
BEGIN
  IF NOT public.mu_multiunidade_pronta() THEN
    RAISE EXCEPTION 'Multiunidade ainda nao liberada' USING ERRCODE = '42501';
  END IF;
  IF current_setting('role', true) <> 'authenticated' OR _ator IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _ator AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
  END IF;
  IF public.mt_pc_context_org() IS NOT NULL THEN
    RAISE EXCEPTION 'Saia do contexto de imobiliaria da plataforma antes de liberar unidades' USING ERRCODE = '42501';
  END IF;
  _plat := coalesce(public.is_platform_super_admin(_ator), false);
  SELECT p.organization_id INTO _origem FROM public.profiles p
   WHERE p.id = _user AND p.ativo IS TRUE
     AND EXISTS (SELECT 1 FROM public.organization_members m
                  WHERE m.user_id = p.id AND m.organization_id = p.organization_id AND m.ativo);
  IF _origem IS NULL THEN RAISE EXCEPTION 'Pessoa sem unidade de origem ativa' USING ERRCODE = '22023'; END IF;
  IF _org IS NULL OR _org = _origem THEN RAISE EXCEPTION 'Unidade de destino invalida' USING ERRCODE = '22023'; END IF;
  SELECT o.group_id INTO _g FROM public.organizations o WHERE o.id = _origem;
  SELECT o.group_id INTO _gd FROM public.organizations o WHERE o.id = _org AND o.status = 'ativa';
  IF NOT FOUND THEN RAISE EXCEPTION 'Unidade de destino indisponivel' USING ERRCODE = '22023'; END IF;
  -- Autorização antes de revelar detalhes do grupo: admin de uma unidade só nunca passa daqui.
  IF NOT public.mu_pode_liberar(_ator, _origem, _org) THEN
    RAISE EXCEPTION 'So o dono da plataforma ou quem e administrador ativo das duas unidades libera' USING ERRCODE = '42501';
  END IF;
  IF _g IS NULL OR _gd IS DISTINCT FROM _g THEN
    RAISE EXCEPTION 'So unidades do mesmo grupo podem ser ligadas' USING ERRCODE = '42501';
  END IF;
  -- Papéis permitidos: plataforma concede tudo; administrador principal da unidade, tudo menos administrador
  -- principal; admin comum, nem admin nem administrador principal (mesma regra de user_roles_admin_write).
  _sa := EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _ator AND r.organization_id = _org AND r.role = 'super_admin');
  SELECT array_agg(e) INTO _perm FROM unnest(enum_range(NULL::public.app_role)) e
   WHERE _plat OR (_sa AND e <> 'super_admin') OR e NOT IN ('admin', 'super_admin');
  IF _roles IS NULL THEN
    SELECT array_agg(DISTINCT r.role ORDER BY r.role) INTO _r FROM public.user_roles r
     WHERE r.user_id = _user AND r.organization_id = _origem AND r.role = ANY (_perm);
  ELSE
    IF EXISTS (SELECT 1 FROM unnest(_roles) x WHERE x IS NULL OR NOT (x = ANY (_perm))) THEN
      RAISE EXCEPTION 'Papel nao permitido para quem esta liberando' USING ERRCODE = '42501';
    END IF;
    SELECT array_agg(DISTINCT x ORDER BY x) INTO _r FROM unnest(_roles) x;
  END IF;
  IF coalesce(cardinality(_r), 0) = 0 THEN RAISE EXCEPTION 'Informe ao menos um papel' USING ERRCODE = '22023'; END IF;

  SELECT * INTO _m FROM public.organization_members WHERE organization_id = _org AND user_id = _user FOR UPDATE;
  _existe := FOUND; -- guardar já: PERFORM abaixo sobrescreve FOUND
  IF _existe AND _m.ativo THEN RAISE EXCEPTION 'Pessoa ja esta nesta unidade' USING ERRCODE = '22023'; END IF;
  IF _existe AND _m.origem <> 'segunda_unidade' THEN
    RAISE EXCEPTION 'Vinculo de cadastro inativo: reative pelo cadastro da unidade' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('mu.liberacao', '1', true);
  IF _existe THEN
    UPDATE public.organization_members SET ativo = true, liberado_por = _ator, liberado_em = now()
     WHERE organization_id = _org AND user_id = _user;
  ELSE
    INSERT INTO public.organization_members (organization_id, user_id, ativo, liberado_por, liberado_em, origem)
    VALUES (_org, _user, true, _ator, now(), 'segunda_unidade');
  END IF;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT _user, x, _org FROM unnest(_r) x
   WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user AND r.organization_id = _org AND r.role = x);
  PERFORM set_config('mu.liberacao', '', true);

  INSERT INTO public.organization_member_grants_audit (acao, ator_user_id, ator_plataforma, alvo_user_id, organization_id,
    origem_organization_id, papeis)
  VALUES ('GRANT', _ator, _plat, _user, _org, _origem, _r::text[]);
  PERFORM set_config('mt.ctx', '', false);
  PERFORM set_config('mt.ctx_m', '', false);
  RETURN jsonb_build_object('organization_id', _org, 'papeis', to_jsonb(_r::text[]));
END $function$;
""" + revoke('public.grant_second_unit(uuid,uuid,public.app_role[])', True) + r"""
CREATE OR REPLACE FUNCTION public.revoke_unit(_user uuid, _org uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _plat boolean; _origem uuid; _r text[];
BEGIN
  IF current_setting('role', true) <> 'authenticated' OR _ator IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _ator AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
  END IF;
  IF public.mt_pc_context_org() IS NOT NULL THEN
    RAISE EXCEPTION 'Saia do contexto de imobiliaria da plataforma antes de revogar unidades' USING ERRCODE = '42501';
  END IF;
  _plat := coalesce(public.is_platform_super_admin(_ator), false);
  SELECT p.organization_id INTO _origem FROM public.profiles p WHERE p.id = _user;
  IF NOT public.mu_pode_liberar(_ator, _origem, _org) THEN
    RAISE EXCEPTION 'So o dono da plataforma ou quem e administrador ativo das duas unidades revoga' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_members
                  WHERE organization_id = _org AND user_id = _user AND ativo AND origem = 'segunda_unidade') THEN
    RAISE EXCEPTION 'So uma 2a unidade ativa pode ser revogada (a unidade de origem nao)' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('mu.liberacao', '1', true);
  UPDATE public.organization_members SET ativo = false WHERE organization_id = _org AND user_id = _user;
  WITH d AS (DELETE FROM public.user_roles WHERE user_id = _user AND organization_id = _org RETURNING role)
  SELECT coalesce(array_agg(role::text ORDER BY role::text), '{}') INTO _r FROM d;
  PERFORM set_config('mu.liberacao', '', true);
  IF to_regclass('public.user_org_context_sessions') IS NOT NULL THEN
    EXECUTE 'UPDATE public.user_org_context_sessions SET ended_at = now()
              WHERE user_id = $1 AND organization_id = $2 AND ended_at IS NULL' USING _user, _org;
  END IF;
  INSERT INTO public.organization_member_grants_audit (acao, ator_user_id, ator_plataforma, alvo_user_id, organization_id,
    origem_organization_id, papeis)
  VALUES ('REVOKE', _ator, _plat, _user, _org, _origem, _r);
  PERFORM set_config('mt.ctx', '', false);
  PERFORM set_config('mt.ctx_m', '', false);
END $function$;
""" + revoke('public.revoke_unit(uuid,uuid)', True) + LOGROLE_NEW + "COMMIT;\n"
M3_RB = "BEGIN;\n" + fn('public.log_role_change()') + r"""
DROP FUNCTION IF EXISTS public.revoke_unit(uuid, uuid);
DROP FUNCTION IF EXISTS public.grant_second_unit(uuid, uuid, public.app_role[]);
DROP FUNCTION IF EXISTS public.mu_pode_liberar(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.mu_admin_ativo_em(uuid, uuid);
COMMIT;
"""
files['20270201120200_multiunidade_m3_liberacao'] = ('M3', M3, M3_RB)

# ---------------------------------------------------------------- M4 papéis por unidade
ORGF = " AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id)"
M4_FNS = {
 'public.has_role(uuid,public.app_role)': [
   ("DECLARE _in boolean := public.mt_in_ctx_org(_user_id);",
    "DECLARE _in boolean := public.mt_in_ctx_org(_user_id); _c uuid := public.mt_ctx_org(true);"),
   ("AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=_role)),false)",
    "AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=_role\n"
    "      AND (_c IS NULL OR organization_id=_c))),false) -- M4: papel vale só na unidade atual")],
 'public.has_any_role(uuid,public.app_role[])': [
   ("DECLARE _in boolean := public.mt_in_ctx_org(_user_id);",
    "DECLARE _in boolean := public.mt_in_ctx_org(_user_id); _c uuid := public.mt_ctx_org(true);"),
   ("AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=ANY(_roles))),false)",
    "AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=ANY(_roles)\n"
    "      AND (_c IS NULL OR organization_id=_c))),false) -- M4: papel vale só na unidade atual")],
 'public.eh_so_fotografo(uuid)': [
   ("r.user_id = _uid AND r.role = 'fotografo')", "r.user_id = _uid AND r.role = 'fotografo'" + ORGF + ")"),
   ("r.user_id = _uid AND r.role <> 'fotografo')", "r.user_id = _uid AND r.role <> 'fotografo'" + ORGF + ")")],
 'public.eh_so_locacao(uuid)': [
   ("r.user_id = _uid AND r.role = 'locacao')", "r.user_id = _uid AND r.role = 'locacao'" + ORGF + ")"),
   ("r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo'))",
    "r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo')" + ORGF + ")")],
 'public.home_banners_ativos()': [
   ("r.user_id = _uid AND r.role::text = ANY (h.publico)", "r.user_id = _uid AND r.organization_id = _org AND r.role::text = ANY (h.publico)")],
 'public.photo_configurar(uuid,numeric)': [
   ("SELECT 1 FROM public.profiles p WHERE p.id = _fotografo AND p.organization_id = _org AND p.ativo IS TRUE\n"
    "          AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role IN ('staff', 'fotografo')))",
    "SELECT 1 FROM public.profiles p WHERE p.id = _fotografo AND p.ativo IS TRUE\n"
    "          AND (p.organization_id = _org OR EXISTS (SELECT 1 FROM public.organization_members m\n"
    "                WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo))\n"
    "          AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org\n"
    "                AND r.role IN ('staff', 'fotografo')))")],
 'public.photo_staff_listar()': [
   ("WHERE p.organization_id = _org AND p.ativo IS TRUE\n     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role IN ('staff', 'fotografo'))",
    "WHERE (p.organization_id = _org OR EXISTS (SELECT 1 FROM public.organization_members m\n"
    "            WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo)) AND p.ativo IS TRUE\n"
    "     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org\n"
    "            AND r.role IN ('staff', 'fotografo'))")],
 'public.photo_eh_fotografo(uuid,uuid)': [
   ("r.user_id = _uid AND r.role IN ('staff', 'fotografo'))", "r.user_id = _uid AND r.organization_id = _org AND r.role IN ('staff', 'fotografo'))")],
 'public.support_ticket_list(text)': [
   ("FROM public.user_roles r WHERE r.user_id = t.author_id)", "FROM public.user_roles r WHERE r.user_id = t.author_id AND r.organization_id = t.organization_id)")],
 'public.vendas_juridico_certidao_ids()': [
   ("r.user_id = (select auth.uid()) and r.role = 'juridico'",
    "r.user_id = (select auth.uid()) and r.role = 'juridico' and r.organization_id = public.current_org_id()")],
}
M4 = "BEGIN;\n" + lock('M4') + r"""
-- Papel passa a ser por unidade: o mesmo papel pode existir em duas unidades da mesma pessoa.
ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS user_roles_user_id_role_key;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_user_org_role_key') THEN
    ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_org_role_key UNIQUE (user_id, organization_id, role);
  END IF;
END $c$;
""" + ''.join(rep(k, v) for k, v in M4_FNS.items()) + "COMMIT;\n"
M4_RB = "BEGIN;\n" + r"""DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.user_roles GROUP BY user_id, role HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Rollback M4: ha pessoa com o mesmo papel em duas unidades; revogue as 2as unidades antes';
  END IF;
END $g$;
ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS user_roles_user_org_role_key;
ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role);
""" + ''.join(fn(k) for k in M4_FNS) + "COMMIT;\n"
files['20270201120300_multiunidade_m4_papeis_por_unidade'] = ('M4', M4, M4_RB)

# ---------------------------------------------------------------- M5 FKs pelo vínculo + herança de organização
fks = D['__fks__']
assert len(fks) == 40, len(fks)
pre, swap, back, val, valb = [], [], [], [], []
for f in fks:
    m = re.match(r'FOREIGN KEY \((\w+), organization_id\) REFERENCES profiles\(id, organization_id\)(.*)$', f['def'])
    if not m:
        raise SystemExit('FK fora do padrão: ' + f['def'])
    col, tail = m.group(1), m.group(2)
    t = f['tbl'] if f['tbl'].startswith('public.') else 'public.' + f['tbl']
    pre.append(f"  SELECT '{f['name']}'::text AS fk, count(*) AS n FROM {t} x WHERE x.{col} IS NOT NULL AND x.organization_id IS NOT NULL\n"
               f"     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.{col} AND m.organization_id = x.organization_id)")
    swap.append(f"ALTER TABLE {t} DROP CONSTRAINT {f['name']},\n  ADD CONSTRAINT {f['name']} FOREIGN KEY ({col}, organization_id)"
                f" REFERENCES public.organization_members(user_id, organization_id){tail} NOT VALID;")
    back.append(f"ALTER TABLE {t} DROP CONSTRAINT {f['name']},\n  ADD CONSTRAINT {f['name']} FOREIGN KEY ({col}, organization_id)"
                f" REFERENCES public.profiles(id, organization_id){tail} NOT VALID;")
    val.append(f"ALTER TABLE {t} VALIDATE CONSTRAINT {f['name']};")

SETORG_NEW = rep('public.mt_1b_set_org()', [
  ("DECLARE _t text; _c text; _id uuid; _org uuid; _found uuid; i integer;",
   "DECLARE _t text; _c text; _id uuid; _org uuid; _found uuid; i integer; _p integer; _cand uuid;"),
  ("  FOR i IN 0..1 LOOP\n    _t := TG_ARGV[i*2]; _c := TG_ARGV[i*2+1];\n    IF _t IS NOT NULL AND _c IS NOT NULL AND _t <> '' AND _c <> '' THEN",
   "  -- M5 multiunidade: 1ª passada resolve pais que não são pessoa (venda, equipe...); 2ª passada resolve a pessoa\n"
   "  -- na unidade do registro/contexto em que ela é membro. Quem tem 1 unidade cai sempre no caso antigo.\n"
   "  FOR _p IN 0..1 LOOP\n  FOR i IN 0..1 LOOP\n    _t := TG_ARGV[i*2]; _c := TG_ARGV[i*2+1];\n"
   "    IF _t IS NOT NULL AND _c IS NOT NULL AND _t <> '' AND _c <> '' AND ((_t = 'profiles') = (_p = 1)) THEN"),
  ("        EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _t) INTO _found USING _id;\n",
   "        EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _t) INTO _found USING _id;\n"
   "        IF _t = 'profiles' AND _found IS NOT NULL THEN\n"
   "          _cand := coalesce(_org, NEW.organization_id, public.current_org_id());\n"
   "          IF _cand IS NOT NULL AND _cand <> _found AND EXISTS (SELECT 1 FROM public.organization_members m\n"
   "               WHERE m.user_id = _id AND m.organization_id = _cand) THEN\n"
   "            _found := _cand;\n"
   "          END IF;\n"
   "        END IF;\n"),
  ("      END IF;\n    END IF;\n  END LOOP;\n", "      END IF;\n    END IF;\n  END LOOP;\n  END LOOP;\n"),
])
INHERIT_NEW = rep('public.mt_inherit_org()', [
  ("DECLARE _parent_table text := TG_ARGV[0]; _fk text := TG_ARGV[1]; _key uuid; _org uuid;",
   "DECLARE _parent_table text := TG_ARGV[0]; _fk text := TG_ARGV[1]; _key uuid; _org uuid; _cand uuid;"),
  ("  EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _parent_table) INTO _org USING _key;\n",
   "  EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _parent_table) INTO _org USING _key;\n"
   "  -- M5 multiunidade: a pessoa vale na unidade do registro (ou do contexto) em que é membro.\n"
   "  IF _parent_table = 'profiles' AND _org IS NOT NULL THEN\n"
   "    IF TG_OP = 'UPDATE' THEN _cand := OLD.organization_id; END IF;\n"
   "    _cand := coalesce(_cand, NEW.organization_id, public.current_org_id());\n"
   "    IF _cand IS NOT NULL AND _cand <> _org AND EXISTS (SELECT 1 FROM public.organization_members m\n"
   "         WHERE m.user_id = _key AND m.organization_id = _cand) THEN\n"
   "      _org := _cand;\n"
   "    END IF;\n"
   "  END IF;\n")])
AUTHOR_NEW = rep('public.mt_pc_author_scope()', [
  ("    SELECT 1 FROM public.profiles p WHERE p.id=_author AND p.organization_id=NEW.organization_id\n  ) AND NOT (",
   "    SELECT 1 FROM public.profiles p WHERE p.id=_author AND p.organization_id=NEW.organization_id\n"
   "  ) AND NOT EXISTS ( -- M5 multiunidade: autor membro da unidade do registro\n"
   "    SELECT 1 FROM public.organization_members m WHERE m.user_id=_author AND m.organization_id=NEW.organization_id\n"
   "  ) AND NOT (")])
M5 = "BEGIN;\n" + lock('M5') + r"""
-- Pré-checagem: nenhuma linha órfã (pessoa+unidade sem vínculo) em nenhuma das 40 FKs.
DO $pre$
DECLARE r record; _n int;
BEGIN
  SELECT count(*) INTO _n FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.profiles'::regclass AND array_length(conkey, 1) = 2;
  IF _n <> 40 THEN RAISE EXCEPTION 'M5: esperado 40 FKs compostas para profiles, achado %', _n; END IF;
  FOR r IN
""" + "\n  UNION ALL\n".join(pre) + r"""
  LOOP
    IF r.n > 0 THEN RAISE EXCEPTION 'M5: % linhas sem vinculo em %', r.n, r.fk; END IF;
  END LOOP;
END $pre$;
-- As 40 FKs passam a apontar para o VÍNCULO (pessoa, unidade), mantendo nome e ON DELETE. NOT VALID aqui;
-- a validação vem na migration seguinte (não segura trava longa).
""" + "\n".join(swap) + "\n" + SETORG_NEW + INHERIT_NEW + AUTHOR_NEW + "COMMIT;\n"
M5_RB = "BEGIN;\n" + "\n".join(back) + "\n" + "\n".join(val) + "\n" + fn('public.mt_1b_set_org()') + fn('public.mt_inherit_org()') + fn('public.mt_pc_author_scope()') + "COMMIT;\n"
files['20270201120400_multiunidade_m5_fks_vinculo'] = ('M5', M5, M5_RB)
M5B = "-- Validação separada das 40 FKs (lê as tabelas sem bloquear escrita: SHARE UPDATE EXCLUSIVE).\n" + "\n".join(val) + "\n"
files['20270201120410_multiunidade_m5b_validar_fks'] = ('M5b', M5B, "-- Nada a desfazer: a validação não muda esquema; o rollback da M5 recria as FKs antigas.\nSELECT 1;\n")

# ---------------------------------------------------------------- M6 unidade ativa por sessão
M6 = "BEGIN;\n" + lock('M6') + r"""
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
""" + tbl_lock('public.user_org_context_sessions') + r"""
CREATE TABLE IF NOT EXISTS public.user_org_context_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  context_session_id uuid NOT NULL REFERENCES public.user_org_context_sessions(id),
  user_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  organizacao_anterior uuid,
  acao text NOT NULL CHECK (acao IN ('TROCA')),
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
""" + tbl_lock('public.user_org_context_actions') + r"""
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
""" + tbl_lock('public.user_org_last_used') + r"""
-- Unidade escolhida NESTA sessão de login (presa a auth.sessions, como o contexto da plataforma).
CREATE OR REPLACE FUNCTION public.mu_sessao_org()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT s.organization_id FROM public.user_org_context_sessions s
   WHERE s.user_id = auth.uid() AND s.auth_session_id = public.mt_pc_auth_session() AND s.ended_at IS NULL
   ORDER BY s.started_at DESC LIMIT 1
$function$;
""" + revoke('public.mu_sessao_org()') + r"""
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
""" + revoke('public.minhas_unidades()', True) + r"""
CREATE OR REPLACE FUNCTION public.unidade_atual()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('organization_id', o.id, 'nome', o.nome,
    'varias', (SELECT count(*) FROM public.organization_members m JOIN public.organizations x ON x.id = m.organization_id
                AND x.status = 'ativa' WHERE m.user_id = auth.uid() AND m.ativo) > 1)
    FROM public.organizations o WHERE o.id = public.current_org_id()
$function$;
""" + revoke('public.unidade_atual()', True) + r"""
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
""" + revoke('public.trocar_unidade(uuid)', True) + "COMMIT;\n"
M6_RB = r"""
BEGIN;
DROP FUNCTION IF EXISTS public.trocar_unidade(uuid);
DROP FUNCTION IF EXISTS public.unidade_atual();
DROP FUNCTION IF EXISTS public.minhas_unidades();
DROP FUNCTION IF EXISTS public.mu_sessao_org();
DROP TABLE IF EXISTS public.user_org_last_used;
DROP TABLE IF EXISTS public.user_org_context_actions;
DROP TABLE IF EXISTS public.user_org_context_sessions;
COMMIT;
"""
files['20270201120500_multiunidade_m6_unidade_sessao'] = ('M6', M6, M6_RB)

# ---------------------------------------------------------------- M7 contexto
CTX_NEW = rep('public.mt_ctx_org(boolean)', [
  ("  _uid uuid; _u uuid; _c uuid; _override uuid;", "  _uid uuid; _u uuid; _c uuid; _override uuid; _orgs uuid[];"),
  ("      SELECT m.organization_id INTO _u FROM public.organization_members m\n        JOIN public.organizations o ON o.id = m.organization_id\n"
   "       WHERE m.user_id = _uid AND m.ativo AND o.status = 'ativa';\n",
   "      SELECT array_agg(m.organization_id) INTO _orgs FROM public.organization_members m\n"
   "        JOIN public.organizations o ON o.id = m.organization_id\n"
   "       WHERE m.user_id = _uid AND m.ativo AND o.status = 'ativa';\n"
   "      IF cardinality(_orgs) = 1 THEN\n"
   "        _u := _orgs[1];\n"
   "      ELSIF cardinality(_orgs) > 1 THEN\n"
   "        -- M7 multiunidade: escolhida nesta sessão -> última usada -> unidade de origem. Só vale com vínculo\n"
   "        -- ativo; senão NULL (barra tudo). Nunca \"qualquer uma\".\n"
   "        _u := public.mu_sessao_org();\n"
   "        IF _u IS NULL OR NOT (_u = ANY (_orgs)) THEN\n"
   "          SELECT l.organization_id INTO _u FROM public.user_org_last_used l WHERE l.user_id = _uid;\n"
   "        END IF;\n"
   "        IF _u IS NULL OR NOT (_u = ANY (_orgs)) THEN\n"
   "          SELECT p.organization_id INTO _u FROM public.profiles p WHERE p.id = _uid;\n"
   "        END IF;\n"
   "        IF _u IS NOT NULL AND NOT (_u = ANY (_orgs)) THEN _u := NULL; END IF;\n"
   "      END IF;\n")])
USERORG_NEW = rep('public.user_org(uuid)', [
  ("DECLARE _org uuid;", "DECLARE _org uuid; _ctx uuid; _orgs uuid[];"),
  ("  SELECT m.organization_id INTO _org FROM public.organization_members m\n    JOIN public.organizations o ON o.id=m.organization_id\n"
   "   WHERE m.user_id=_user AND m.ativo AND o.status='ativa';\n  IF _org IS NULL THEN RETURN NULL; END IF;\n"
   "  IF _org = public.mt_ctx_org(false)\n     OR current_setting('role',true)='service_role'\n"
   "     OR (current_setting('role',true)='none' AND session_user IN ('supabase_admin','postgres')) THEN\n    RETURN _org;\n  END IF;\n",
   "  -- M7 multiunidade: outra pessoa vale na unidade atual se for membro ativo dela; senão NULL.\n"
   "  _ctx := public.mt_ctx_org(false);\n"
   "  SELECT array_agg(m.organization_id) INTO _orgs FROM public.organization_members m\n    JOIN public.organizations o ON o.id=m.organization_id\n"
   "   WHERE m.user_id=_user AND m.ativo AND o.status='ativa';\n  IF _orgs IS NULL THEN RETURN NULL; END IF;\n"
   "  IF _ctx IS NOT NULL AND _ctx = ANY (_orgs) THEN RETURN _ctx; END IF;\n"
   "  IF current_setting('role',true)='service_role'\n"
   "     OR (current_setting('role',true)='none' AND session_user IN ('supabase_admin','postgres')) THEN\n"
   "    IF cardinality(_orgs) = 1 THEN RETURN _orgs[1]; END IF;\n"
   "    -- Várias unidades no servidor: a de origem (se ativa); nunca \"qualquer uma\".\n"
   "    SELECT p.organization_id INTO _org FROM public.profiles p WHERE p.id=_user AND p.organization_id = ANY (_orgs);\n"
   "    RETURN _org;\n  END IF;\n")])
pol = D['__profiles_pol__']
assert pol['qual'] == '(organization_id = ( SELECT current_org_id() AS current_org_id))', pol
assert pol['wc'] == pol['qual'] and pol['permissive'] == 'RESTRICTIVE' and pol['cmd'] == 'ALL', pol
M7 = "BEGIN;\n" + lock('M7') + r"""
DO $g$ BEGIN
  IF to_regprocedure('public.mu_sessao_org()') IS NULL THEN RAISE EXCEPTION 'Multiunidade: aplique M6 antes de M7'; END IF;
END $g$;
""" + CTX_NEW + USERORG_NEW + r"""
-- Perfil é da pessoa: quem está na unidade atual como 2ª unidade aparece para ela (só leitura; gravar continua
-- só na unidade de origem pelo WITH CHECK). Quem tem 1 unidade: lista vazia, regra idêntica à anterior.
CREATE OR REPLACE FUNCTION public.mu_visitantes_ctx()
 RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT coalesce(array_agg(m.user_id), '{}') FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id AND p.organization_id <> m.organization_id
   WHERE m.organization_id = public.current_org_id() AND m.ativo
$function$;
""" + revoke('public.mu_visitantes_ctx()', True) + r"""
ALTER POLICY org_isolation ON public.profiles
  USING ((organization_id = ( SELECT current_org_id() AS current_org_id)) OR (id = ANY ((( SELECT public.mu_visitantes_ctx() AS v))::uuid[])))
  WITH CHECK ((organization_id = ( SELECT current_org_id() AS current_org_id)));
COMMIT;
"""
M7_RB = "BEGIN;\n" + r"""ALTER POLICY org_isolation ON public.profiles
  USING ((organization_id = ( SELECT current_org_id() AS current_org_id)))
  WITH CHECK ((organization_id = ( SELECT current_org_id() AS current_org_id)));
DROP FUNCTION IF EXISTS public.mu_visitantes_ctx();
""" + fn('public.mt_ctx_org(boolean)') + fn('public.user_org(uuid)') + "COMMIT;\n"
files['20270201120600_multiunidade_m7_contexto'] = ('M7', M7, M7_RB)

# ---------------------------------------------------------------- M8 auth / satélites + liga a chave
APPMETA_NEW = rep('public.mt_2a_apply_app_metadata_org()', [
  ("  SELECT organization_id INTO _cur FROM public.organization_members WHERE user_id = NEW.id;\n",
   "  -- M8 multiunidade: quem já tem mais de um vínculo, ou 2ª unidade liberada, nunca é refeito/movido.\n"
   "  IF (SELECT count(*) FROM public.organization_members WHERE user_id = NEW.id) > 1\n"
   "     OR EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = NEW.id AND origem = 'segunda_unidade') THEN\n"
   "    RETURN NEW;\n  END IF;\n"
   "  SELECT organization_id INTO _cur FROM public.organization_members WHERE user_id = NEW.id;\n")])
SYNC_NEW = rep('public.sync_estado_desejado(uuid[],uuid)', [
  ("from public.user_roles ur where ur.user_id = p.id)",
   "from public.user_roles ur where ur.user_id = p.id and ur.organization_id = p.organization_id)"),
  ("left join public.organization_members om on om.user_id = p.id",
   "left join public.organization_members om on om.user_id = p.id and om.organization_id = p.organization_id -- M8: satélites seguem a unidade de origem")])
EMAIL_NEW = rep('public.email_boas_vindas_dados(uuid)', [
  ("left join public.organization_members om on om.user_id = u.id",
   "left join public.organization_members om on om.user_id = u.id and om.organization_id = p.organization_id")])
M8 = "BEGIN;\n" + lock('M8') + r"""
DO $g$ BEGIN
  IF to_regclass('public.user_org_context_sessions') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_user_org_role_key')
     OR position('mu_sessao_org' IN pg_get_functiondef('public.mt_ctx_org(boolean)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'Multiunidade: M4, M6 e M7 precisam estar aplicadas antes de ligar a chave (M8)';
  END IF;
END $g$;
""" + APPMETA_NEW + SYNC_NEW + EMAIL_NEW + r"""
-- Liga a chave da fase: a partir daqui um 2º vínculo pode existir (só pela RPC auditada, mesmo grupo).
CREATE OR REPLACE FUNCTION public.mu_multiunidade_pronta()
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $function$ SELECT true $function$;
COMMIT;
"""
M8_RB = "BEGIN;\n" + r"""DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_members WHERE origem = 'segunda_unidade' AND ativo) THEN
    RAISE EXCEPTION 'Rollback M8: ha 2as unidades ativas; revogue antes de desligar a chave';
  END IF;
END $g$;
CREATE OR REPLACE FUNCTION public.mu_multiunidade_pronta()
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $function$ SELECT false $function$;
""" + fn('public.mt_2a_apply_app_metadata_org()') + fn('public.sync_estado_desejado(uuid[],uuid)') + fn('public.email_boas_vindas_dados(uuid)') + "COMMIT;\n"
files['20270201120700_multiunidade_m8_auth_satelites'] = ('M8', M8, M8_RB)

for name, (m, up, down) in files.items():
    rbname = f'{name}.rollback.sql'
    (MIG / f'{name}.sql').write_text(HDR.format(m=m, rb=rbname) + up)
    (RB / rbname).write_text(HDR.format(m=m + ' — DESFAZER', rb=rbname) + down)
print('\n'.join(files))
