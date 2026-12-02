-- ADM MAX — Multiunidade Fase 1 (M7 — DESFAZER) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120600_multiunidade_m7_contexto.rollback.sql
BEGIN;
ALTER POLICY org_isolation ON public.profiles
  USING ((organization_id = ( SELECT current_org_id() AS current_org_id)))
  WITH CHECK ((organization_id = ( SELECT current_org_id() AS current_org_id)));
DROP FUNCTION IF EXISTS public.mu_visitantes_ctx();
CREATE OR REPLACE FUNCTION public.mt_ctx_org(_current boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _key text := statement_timestamp()::text || '|' || md5(coalesce(current_setting('request.jwt.claims', true), '-'));
  _val text := current_setting('mt.ctx', true);
  _uid uuid; _u uuid; _c uuid; _override uuid;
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
      SELECT m.organization_id INTO _u FROM public.organization_members m
        JOIN public.organizations o ON o.id = m.organization_id
       WHERE m.user_id = _uid AND m.ativo AND o.status = 'ativa';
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
DECLARE _org uuid;
BEGIN
  IF _user IS NULL THEN RETURN NULL; END IF;
  IF _user = auth.uid() THEN RETURN public.mt_ctx_org(false); END IF;
  SELECT m.organization_id INTO _org FROM public.organization_members m
    JOIN public.organizations o ON o.id=m.organization_id
   WHERE m.user_id=_user AND m.ativo AND o.status='ativa';
  IF _org IS NULL THEN RETURN NULL; END IF;
  IF _org = public.mt_ctx_org(false)
     OR current_setting('role',true)='service_role'
     OR (current_setting('role',true)='none' AND session_user IN ('supabase_admin','postgres')) THEN
    RETURN _org;
  END IF;
  RETURN NULL;
END $function$;
COMMIT;
