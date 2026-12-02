-- ADM MAX — Multiunidade Fase 1 (M7) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120600_multiunidade_m7_contexto.rollback.sql
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL AND 'M7' <> 'M1' AND 'M7' <> 'M2' THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1 e M2 antes de M7';
  END IF;
END $g$;

DO $g$ BEGIN
  IF to_regprocedure('public.mu_sessao_org()') IS NULL THEN RAISE EXCEPTION 'Multiunidade: aplique M6 antes de M7'; END IF;
END $g$;
CREATE OR REPLACE FUNCTION public.mt_ctx_org(_current boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _key text := statement_timestamp()::text || '|' || md5(coalesce(current_setting('request.jwt.claims', true), '-'));
  _val text := current_setting('mt.ctx', true);
  _uid uuid; _u uuid; _c uuid; _override uuid; _orgs uuid[];
BEGIN
  IF _val IS NOT NULL AND split_part(_val, '#', 1) = _key THEN
    RETURN nullif(split_part(_val, '#', CASE WHEN _current THEN 3 ELSE 2 END), '')::uuid;
  END IF;
  _uid := auth.uid();
  IF _uid IS NOT NULL THEN
    _override := public.mt_pc_context_org();
    IF _override IS NOT NULL THEN
      _u := _override; _c := _override;
    ELSE
      SELECT array_agg(m.organization_id) INTO _orgs FROM public.organization_members m
        JOIN public.organizations o ON o.id = m.organization_id
       WHERE m.user_id = _uid AND m.ativo AND o.status = 'ativa';
      IF cardinality(_orgs) = 1 THEN
        _u := _orgs[1];
      ELSIF cardinality(_orgs) > 1 THEN
        -- M7 multiunidade: escolhida nesta sessão -> última usada -> unidade de origem. Só vale com vínculo
        -- ativo; senão NULL (barra tudo). Nunca "qualquer uma".
        _u := public.mu_sessao_org();
        IF _u IS NULL OR NOT (_u = ANY (_orgs)) THEN
          SELECT l.organization_id INTO _u FROM public.user_org_last_used l WHERE l.user_id = _uid;
        END IF;
        IF _u IS NULL OR NOT (_u = ANY (_orgs)) THEN
          SELECT p.organization_id INTO _u FROM public.profiles p WHERE p.id = _uid;
        END IF;
        IF _u IS NOT NULL AND NOT (_u = ANY (_orgs)) THEN _u := NULL; END IF;
      END IF;
      IF _u IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _uid AND ativo IS TRUE) THEN
        _c := _u;
      END IF;
    END IF;
  END IF;
  PERFORM set_config('mt.ctx', _key || '#' || coalesce(_u::text, '') || '#' || coalesce(_c::text, ''), false);
  PERFORM set_config('mt.ctx_pc', CASE WHEN _override IS NOT NULL THEN '1' ELSE '0' END, false);
  PERFORM set_config('mt.ctx_m', _key || '#', false);
  RETURN CASE WHEN _current THEN _c ELSE _u END;
END $function$;
CREATE OR REPLACE FUNCTION public.user_org(_user uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _org uuid; _ctx uuid; _orgs uuid[];
BEGIN
  IF _user IS NULL THEN RETURN NULL; END IF;
  IF _user = auth.uid() THEN RETURN public.mt_ctx_org(false); END IF;
  -- M7 multiunidade: outra pessoa vale na unidade atual se for membro ativo dela; senão NULL.
  _ctx := public.mt_ctx_org(false);
  SELECT array_agg(m.organization_id) INTO _orgs FROM public.organization_members m
    JOIN public.organizations o ON o.id=m.organization_id
   WHERE m.user_id=_user AND m.ativo AND o.status='ativa';
  IF _orgs IS NULL THEN RETURN NULL; END IF;
  IF _ctx IS NOT NULL AND _ctx = ANY (_orgs) THEN RETURN _ctx; END IF;
  IF current_setting('role',true)='service_role'
     OR (current_setting('role',true)='none' AND session_user IN ('supabase_admin','postgres')) THEN
    IF cardinality(_orgs) = 1 THEN RETURN _orgs[1]; END IF;
    -- Várias unidades no servidor: a de origem (se ativa); nunca "qualquer uma".
    SELECT p.organization_id INTO _org FROM public.profiles p WHERE p.id=_user AND p.organization_id = ANY (_orgs);
    RETURN _org;
  END IF;
  RETURN NULL;
END $function$;

-- Perfil é da pessoa: quem está na unidade atual como 2ª unidade aparece para ela (só leitura; gravar continua
-- só na unidade de origem pelo WITH CHECK). Quem tem 1 unidade: lista vazia, regra idêntica à anterior.
CREATE OR REPLACE FUNCTION public.mu_visitantes_ctx()
 RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT coalesce(array_agg(m.user_id), '{}') FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id AND p.organization_id <> m.organization_id
   WHERE m.organization_id = public.current_org_id() AND m.ativo
$function$;
REVOKE ALL ON FUNCTION public.mu_visitantes_ctx() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_visitantes_ctx() TO authenticated;

ALTER POLICY org_isolation ON public.profiles
  USING ((organization_id = ( SELECT current_org_id() AS current_org_id)) OR (id = ANY ((( SELECT public.mu_visitantes_ctx() AS v))::uuid[])))
  WITH CHECK ((organization_id = ( SELECT current_org_id() AS current_org_id)));
COMMIT;
