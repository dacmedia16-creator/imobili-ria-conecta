-- Lote B2 (t_2566b491, dono t_89181a4f; diagnóstico t_5164ad97 itens 4a e 4b), autorizado por Denis em 06/12/2026
-- no tópico 6238. PREPARADA: NÃO aplicar em produção sem o "sim" de Denis.
-- Rollback: supabase/rollback/20270218120000_oraculos_admin_por_org.sql (corpos de produção verbatim).
--
-- A1-02: academia.user_role(_user), academia.is_platform_admin(_user), public.is_platform_super_admin(_user) e
-- public.photo_modulo_ligado(_org) respondiam sobre QUALQUER pessoa/imobiliária. Um usuário logado de outra
-- imobiliária descobria o papel de um corretor alheio e quem é admin da plataforma (só metadados).
-- A1-01: public.is_sale_corretor/is_sale_responsavel ficavam protegidas só pela herança (dono mt_1b_definer +
-- org_isolation). Agora o filtro pela imobiliária atual fica escrito na função.
--
-- Regra (decisão do cartão dono): mesma assinatura, mesmo dono, mesmas permissões, STABLE SECURITY DEFINER e o
-- MESMO search_path de produção em cada função (t_7ac44bd2): '' em academia.user_role, academia.is_platform_admin e
-- public.photo_modulo_ligado; 'public' em public.is_platform_super_admin, public.is_sale_corretor e
-- public.is_sale_responsavel. A única mudança é o filtro por organização.
-- Quando auth.uid() não é nulo E _user IS DISTINCT FROM auth.uid() E quem chama não é admin da plataforma
-- (public.platform_admins, conferido por auth.uid()) E o alvo NÃO é membro ativo da imobiliária atual de quem chama
-- (current_org_id()):
--   a) is_platform_admin / is_platform_super_admin devolvem false;
--   b) user_role devolve NULL.
--   Alvo da MESMA imobiliária: resultado idêntico ao de produção (t_871047b3), inclusive 'platform'/true para quem
--   também é admin da plataforma;
--   c) photo_modulo_ligado(_org) devolve false se _org IS DISTINCT FROM current_org_id();
--   d) is_sale_* exigem a venda na imobiliária atual (além da herança, que continua).
-- Sem usuário (auth.uid() nulo: service_role, gatilhos do servidor, cron) e com _user = auth.uid(): resultado
-- idêntico ao de hoje. NÃO altera políticas, NÃO revoga EXECUTE (as políticas da Academia dependem destas funções),
-- NÃO troca dono e NÃO mexe em dados.
-- Chamadores conferidos em produção (pg_policy, prosrc, src/, supabase/functions): todos passam auth.uid() ou
-- rodam sem usuário (org_invite_* via service_role). Lista completa no PR.
BEGIN;

CREATE TEMP TABLE _b2_antes ON COMMIT DROP AS
  SELECT p.oid, p.oid::regprocedure::text AS sig, p.proowner, coalesce(p.proacl::text, '') AS acl,
         p.proconfig, p.provolatile, p.prosecdef
    FROM pg_proc p
   WHERE p.oid IN ('academia.user_role(uuid)'::regprocedure, 'academia.is_platform_admin(uuid)'::regprocedure,
                   'public.is_platform_super_admin(uuid)'::regprocedure, 'public.photo_modulo_ligado(uuid)'::regprocedure,
                   'public.is_sale_corretor(uuid,uuid)'::regprocedure, 'public.is_sale_responsavel(uuid,uuid)'::regprocedure);

-- a) admin da plataforma: só sobre si mesmo, salvo quem chama ser da plataforma. Sem usuário: como antes.
CREATE OR REPLACE FUNCTION academia.is_platform_admin(_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r boolean := false;
BEGIN
  IF _user IS NULL OR to_regclass('public.platform_admins') IS NULL THEN RETURN false; END IF;
  -- t_2566b491 (A1-02): outro usuário só se for membro ativo da imobiliária atual de quem chama (t_871047b3: a
  -- mesma imobiliária fica como antes) ou para quem já é admin da plataforma.
  IF auth.uid() IS NOT NULL AND _user IS DISTINCT FROM auth.uid() THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = $1)' INTO _r USING auth.uid();
    IF _r IS NOT TRUE AND NOT EXISTS (SELECT 1 FROM public.organization_members m
                                       WHERE m.user_id = _user AND m.ativo
                                         AND m.organization_id = public.current_org_id()) THEN
      RETURN false;
    END IF;
  END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = $1)' INTO _r USING _user;
  RETURN coalesce(_r, false);
END;
$function$;

-- b) papel na Academia: outra pessoa só se for membro ativo da imobiliária atual de quem chama, ou para a plataforma.
-- t_871047b3: passado esse portão, o corpo de produção roda sem nenhuma mudança (inclusive 'platform' para quem é
-- admin da plataforma e o papel lido em qualquer imobiliária, como hoje). O único efeito novo é o NULL do portão.
CREATE OR REPLACE FUNCTION academia.user_role(_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    -- t_2566b491 (A1-02): outra pessoa, fora da imobiliária atual de quem chama, e quem chama não é da plataforma.
    WHEN auth.uid() IS NOT NULL AND _user IS DISTINCT FROM auth.uid()
         AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = auth.uid())
         AND NOT EXISTS (SELECT 1 FROM public.organization_members m
                          WHERE m.user_id = _user AND m.ativo
                            AND m.organization_id = public.current_org_id()) THEN NULL
    -- Daqui em diante: o corpo de produção (06/12/2026), literal.
    WHEN academia.is_platform_admin(_user) THEN 'platform'
    WHEN academia.user_org(_user) IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user
                 AND r.role::text IN ('admin','super_admin')) THEN 'admin'
    WHEN EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user
                 AND r.role::text IN ('gestor','coordenador','team_leader')) THEN 'manager'
    ELSE 'student'
  END
$function$;

-- a) super admin da plataforma (ADM): mesma regra; o padrão do parâmetro (auth.uid()) continua.
CREATE OR REPLACE FUNCTION public.is_platform_super_admin(_user uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _user)
     -- t_2566b491 (A1-02): outro usuário só da imobiliária atual de quem chama (t_871047b3) ou para a plataforma.
     AND (auth.uid() IS NULL OR _user IS NOT DISTINCT FROM auth.uid()
          OR EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = auth.uid())
          OR EXISTS (SELECT 1 FROM public.organization_members m
                      WHERE m.user_id = _user AND m.ativo AND m.organization_id = public.current_org_id()))
$function$;

-- c) módulo Agendar fotos: só da imobiliária atual (políticas e gatilhos já passam a org atual).
CREATE OR REPLACE FUNCTION public.photo_modulo_ligado(_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    -- t_2566b491 (A1-02): outra imobiliária responde false para usuário logado que não é da plataforma.
    WHEN auth.uid() IS NOT NULL AND _org IS DISTINCT FROM public.current_org_id()
         AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = auth.uid()) THEN false
    ELSE coalesce((SELECT enabled FROM public.organization_modules
      WHERE organization_id = _org AND module = 'vouchers_fotos'), false)
  END
$function$;

-- d) corretor/responsável da venda: com usuário, a venda tem de ser da imobiliária atual (além da herança).
CREATE OR REPLACE FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.sale_corretores(_sale_id) c WHERE c = _user)
     -- t_2566b491 (A1-01): filtro explícito pela imobiliária atual; sem usuário fica como antes.
     AND (auth.uid() IS NULL
          OR EXISTS (SELECT 1 FROM public.sales s
                      WHERE s.id = _sale_id AND s.organization_id = public.current_org_id()))
$function$;

CREATE OR REPLACE FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.sale_responsaveis(_sale_id) c WHERE c = _user)
     -- t_2566b491 (A1-01): filtro explícito pela imobiliária atual; sem usuário fica como antes.
     AND (auth.uid() IS NULL
          OR EXISTS (SELECT 1 FROM public.sales s
                      WHERE s.id = _sale_id AND s.organization_id = public.current_org_id()))
$function$;

-- Conferência: dono, permissões, search_path (proconfig), volatilidade e SECURITY DEFINER iguais aos de antes,
-- e o search_path de cada função igual ao de produção (06/12/2026): 'public' nas 3 do ADM, '' nas outras 3.
DO $$
DECLARE _dif text;
BEGIN
  SELECT string_agg(a.sig, ', ') INTO _dif
    FROM _b2_antes a JOIN pg_proc p ON p.oid = a.oid
   WHERE p.proowner <> a.proowner OR coalesce(p.proacl::text, '') <> a.acl
      OR p.proconfig IS DISTINCT FROM a.proconfig OR p.provolatile <> a.provolatile OR p.prosecdef <> a.prosecdef
      OR p.provolatile <> 's' OR NOT p.prosecdef
      OR p.proconfig IS DISTINCT FROM (CASE WHEN p.oid IN ('public.is_platform_super_admin(uuid)'::regprocedure,
                                                           'public.is_sale_corretor(uuid,uuid)'::regprocedure,
                                                           'public.is_sale_responsavel(uuid,uuid)'::regprocedure)
                                            THEN ARRAY['search_path=public'] ELSE ARRAY['search_path=""'] END)::text[];
  IF _dif IS NOT NULL OR (SELECT count(*) FROM _b2_antes) <> 6 THEN
    RAISE EXCEPTION 'B2: dono/permissões/search_path/volatilidade mudaram em: %', coalesce(_dif, 'contagem <> 6');
  END IF;
END $$;

COMMIT;
