-- ADM MAX — Multiunidade Fase 1 (M3) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120200_multiunidade_m3_liberacao.rollback.sql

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
REVOKE ALL ON FUNCTION public.mu_admin_ativo_em(uuid,uuid) FROM PUBLIC, anon, authenticated;

-- Quem pode liberar/revogar: dono da plataforma; ou (se o grupo permitir) admin ATIVO nas DUAS unidades.
CREATE OR REPLACE FUNCTION public.mu_pode_liberar(_ator uuid, _origem uuid, _destino uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT coalesce(public.is_platform_super_admin(_ator), false)
      OR (coalesce((SELECT g.admins_liberam FROM public.organizations o JOIN public.organization_groups g ON g.id = o.group_id
                     WHERE o.id = _destino), false)
          AND public.mu_admin_ativo_em(_ator, _origem) AND public.mu_admin_ativo_em(_ator, _destino))
$function$;
REVOKE ALL ON FUNCTION public.mu_pode_liberar(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;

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
REVOKE ALL ON FUNCTION public.grant_second_unit(uuid,uuid,public.app_role[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_second_unit(uuid,uuid,public.app_role[]) TO authenticated;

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
REVOKE ALL ON FUNCTION public.revoke_unit(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_unit(uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.log_role_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- M3 multiunidade: na liberação/revogação auditada o registro fica em organization_member_grants_audit.
  IF coalesce(current_setting('mu.liberacao', true), '') = '1' THEN RETURN COALESCE(NEW, OLD); END IF;
  INSERT INTO public.activity_logs (autor_id, sale_id, acao, payload, organization_id)
  VALUES (auth.uid(), NULL,
    CASE WHEN TG_OP = 'INSERT' THEN 'role_granted' ELSE 'role_revoked' END,
    jsonb_build_object('target_user', COALESCE(NEW.user_id, OLD.user_id),
      'role', COALESCE(NEW.role, OLD.role)::text),
    COALESCE(NEW.organization_id, OLD.organization_id));
  RETURN COALESCE(NEW, OLD);
END $function$;
COMMIT;
