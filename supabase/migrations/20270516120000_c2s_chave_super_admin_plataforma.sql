-- t_2666f43c: o super admin da PLATAFORMA (public.platform_admins) pode gravar/trocar/remover a chave do C2S e gerar o link/assinar
-- eventos de QUALQUER imobiliária (implantação sem depender do admin local). Regra genérica, para todas as orgs.
-- Antes: lead_c2s_ator_admin exigia admin/super_admin em user_roles NA org; o super admin entra pelo contexto de plataforma
-- e recebia 42501. A org continua precisando existir. A auditoria (lead_c2s_chave_log) segue gravando o ator real (_actor).
-- Admin comum de OUTRA org e corretor continuam recebendo 42501.
-- Rollback: docs/sql/rollback/20270516120000_c2s_chave_super_admin_plataforma.rollback.sql (volta ao corpo de 20270430140000).
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_c2s_ator_admin(_org uuid, _actor uuid) RETURNS void
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF _org IS NULL OR _actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = _org)
     OR NOT (
       EXISTS (
         SELECT 1 FROM public.user_roles r
          WHERE r.user_id = _actor AND r.organization_id = _org AND r.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
       )
       OR coalesce(public.is_platform_super_admin(_actor), false)
     ) THEN
    RAISE EXCEPTION 'Apenas o administrador da imobiliária mexe na chave do C2S' USING ERRCODE = '42501';
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.lead_c2s_ator_admin(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_c2s_ator_admin(uuid, uuid) TO service_role;

COMMIT;
