-- Rollback de 20270516120000_c2s_chave_super_admin_plataforma (t_2666f43c): volta lead_c2s_ator_admin ao corpo de 20270430140000
-- (só admin/super_admin da própria org). Não mexe em dados. Chaves já gravadas pelo super admin continuam no Vault.
BEGIN;
CREATE OR REPLACE FUNCTION public.lead_c2s_ator_admin(_org uuid, _actor uuid) RETURNS void
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF _org IS NULL OR _actor IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.user_roles r
        WHERE r.user_id = _actor AND r.organization_id = _org AND r.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
     ) OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = _org) THEN
    RAISE EXCEPTION 'Apenas o administrador da imobiliária mexe na chave do C2S' USING ERRCODE = '42501';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.lead_c2s_ator_admin(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_c2s_ator_admin(uuid, uuid) TO service_role;
COMMIT;
