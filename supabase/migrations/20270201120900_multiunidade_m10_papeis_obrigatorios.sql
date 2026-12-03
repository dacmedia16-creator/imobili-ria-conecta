-- ADM MAX — Multiunidade Fase 3 (M10) — t_bd292506 — autorizado por Denis em 02/12/2026 ("Pode fazer a fase 3").
-- grant_second_unit passa a EXIGIR os papéis escolhidos (sem padrão "copiar todos"; admin nunca vem por padrão).
-- Desfazer: supabase/rollback/20270201120900_multiunidade_m10_papeis_obrigatorios.rollback.sql

BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.grant_second_unit(uuid,uuid,public.app_role[])') IS NULL THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1-M9 antes de M10';
  END IF;
END $g$;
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
  -- M10 (Fase 3): os papéis na nova unidade são escolhidos um a um; não existe mais "copiar os da origem".
  IF _roles IS NULL OR cardinality(_roles) = 0 THEN
    RAISE EXCEPTION 'Escolha os papeis da pessoa na nova unidade' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_roles) x WHERE x IS NULL OR NOT (x = ANY (_perm))) THEN
    RAISE EXCEPTION 'Papel nao permitido para quem esta liberando' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO _r FROM unnest(_roles) x;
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
COMMIT;
