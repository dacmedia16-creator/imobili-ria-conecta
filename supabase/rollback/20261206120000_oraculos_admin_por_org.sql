-- Rollback da migration 20261206120000_oraculos_admin_por_org (Lote B2, t_2566b491).
-- Devolve os 6 corpos de PRODUÇÃO verbatim (pg_get_functiondef lido em 06/12/2026, só leitura).
-- Dono e permissões não mudam na migration nem aqui (CREATE OR REPLACE preserva os dois).
-- md5(pg_get_functiondef) esperado depois deste rollback:
--   academia.is_platform_admin(_user uuid): ba58ddac01f7b39dd1ff8d8caa8a97ba (dono postgres, acl {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres})
--   academia.user_role(_user uuid): dd94c14fbb0d9217ddf75dd2a8a5c5db (dono postgres, acl {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres})
--   public.is_platform_super_admin(_user uuid): e9bc84af9842db258529fbd12b2d183b (dono postgres, acl {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,mt_1b_definer=X/postgres})
--   public.photo_modulo_ligado(_org uuid): 4c6bc0268dbba0725d51b54a5c32c77a (dono postgres, acl {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres})
--   public.is_sale_corretor(_user uuid, _sale_id uuid): 214748591cb5364f5cc2d0edc7dcd7fa (dono mt_1b_definer, acl {mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer})
--   public.is_sale_responsavel(_user uuid, _sale_id uuid): 6610d53263c7bbdf85e499053eebab64 (dono mt_1b_definer, acl {mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer})
BEGIN;

CREATE OR REPLACE FUNCTION academia.is_platform_admin(_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r boolean := false;
BEGIN
  IF _user IS NULL OR to_regclass('public.platform_admins') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = $1)' INTO _r USING _user;
  RETURN coalesce(_r, false);
END;
$function$;

CREATE OR REPLACE FUNCTION academia.user_role(_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN academia.is_platform_admin(_user) THEN 'platform'
    WHEN academia.user_org(_user) IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user
                 AND r.role::text IN ('admin','super_admin')) THEN 'admin'
    WHEN EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user
                 AND r.role::text IN ('gestor','coordenador','team_leader')) THEN 'manager'
    ELSE 'student'
  END
$function$;

CREATE OR REPLACE FUNCTION public.is_platform_super_admin(_user uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _user)
$function$;

CREATE OR REPLACE FUNCTION public.photo_modulo_ligado(_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce((SELECT enabled FROM public.organization_modules
    WHERE organization_id = _org AND module = 'vouchers_fotos'), false)
$function$;

CREATE OR REPLACE FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.sale_corretores(_sale_id) c WHERE c = _user)
$function$;

CREATE OR REPLACE FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.sale_responsaveis(_sale_id) c WHERE c = _user)
$function$;

-- Conferência (t_7ac44bd2): md5(pg_get_functiondef) e search_path das 6 funções iguais aos de produção (06/12/2026).
-- Se algum divergir, o rollback inteiro é desfeito.
DO $$
DECLARE _dif text;
BEGIN
  SELECT string_agg(x.sig || ' (' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proconfig::text, '-') || ')', ', ')
    INTO _dif
    FROM (VALUES
      ('academia.is_platform_admin(uuid)', 'ba58ddac01f7b39dd1ff8d8caa8a97ba', ARRAY['search_path=""']),
      ('academia.user_role(uuid)', 'dd94c14fbb0d9217ddf75dd2a8a5c5db', ARRAY['search_path=""']),
      ('public.is_platform_super_admin(uuid)', 'e9bc84af9842db258529fbd12b2d183b', ARRAY['search_path=public']),
      ('public.photo_modulo_ligado(uuid)', '4c6bc0268dbba0725d51b54a5c32c77a', ARRAY['search_path=""']),
      ('public.is_sale_corretor(uuid,uuid)', '214748591cb5364f5cc2d0edc7dcd7fa', ARRAY['search_path=public']),
      ('public.is_sale_responsavel(uuid,uuid)', '6610d53263c7bbdf85e499053eebab64', ARRAY['search_path=public'])
    ) x(sig, m, cfg)
    JOIN pg_proc p ON p.oid = x.sig::regprocedure
   WHERE md5(pg_get_functiondef(p.oid)) <> x.m OR p.proconfig IS DISTINCT FROM x.cfg::text[];
  IF _dif IS NOT NULL THEN
    RAISE EXCEPTION 'B2 rollback: md5/search_path diferente de produção em: %', _dif;
  END IF;
END $$;

COMMIT;
