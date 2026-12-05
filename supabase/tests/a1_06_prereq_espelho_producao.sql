-- A1-06: a homologação está atrás da produção em 3 peças que o relatório usa. Para a suíte medir o
-- comportamento de PRODUÇÃO, este arquivo copia (verbatim, pg_get_functiondef/pg_policies de produção em
-- 05/12/2026) só essas peças, DENTRO da transação da suíte (ROLLBACK no fim). Não é migration.
--  1) has_any_role com M4 (papel só vale na unidade atual) — md5 prod c6ea6076d9293d638b68bbfcf29288e4;
--  2) mu_visitantes_ctx() (multiunidade);
--  3) org_isolation de profiles aceitando visitante multiunidade.
CREATE OR REPLACE FUNCTION public.has_any_role(_user_id uuid, _roles app_role[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _in boolean := public.mt_in_ctx_org(_user_id); _c uuid := public.mt_ctx_org(true);
BEGIN
  IF current_setting('mt.ctx_pc',true)='1' AND _user_id=auth.uid() THEN
    RETURN coalesce(cardinality(_roles)>0,false) AND public.mt_1b_gate() AND coalesce(_in,false);
  END IF;
  RETURN (SELECT COALESCE((SELECT public.is_active_user(_user_id)
    AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=ANY(_roles)
      AND (_c IS NULL OR organization_id=_c))),false) -- M4: papel vale só na unidade atual
    AND public.mt_1b_gate() AND (_in
    OR current_setting('role',true)='service_role'
    OR (current_setting('role',true)='none' AND session_user IN ('supabase_admin','postgres'))));
END $function$;

CREATE OR REPLACE FUNCTION public.mu_visitantes_ctx()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(array_agg(m.user_id), '{}') FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id AND p.organization_id <> m.organization_id
   WHERE m.organization_id = public.current_org_id() AND m.ativo
$function$;
REVOKE ALL ON FUNCTION public.mu_visitantes_ctx() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mu_visitantes_ctx() TO authenticated, mt_1b_definer;

ALTER POLICY org_isolation ON public.profiles
  USING ((organization_id = (SELECT public.current_org_id() AS current_org_id))
         OR (id = ANY ((SELECT public.mu_visitantes_ctx() AS v)::uuid[])));
