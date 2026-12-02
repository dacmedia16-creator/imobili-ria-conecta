-- ADM MAX — Multiunidade Fase 1 (M4) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120300_multiunidade_m4_papeis_por_unidade.rollback.sql
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL AND 'M4' <> 'M1' AND 'M4' <> 'M2' THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1 e M2 antes de M4';
  END IF;
END $g$;

-- Papel passa a ser por unidade: o mesmo papel pode existir em duas unidades da mesma pessoa.
ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS user_roles_user_id_role_key;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_user_org_role_key') THEN
    ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_org_role_key UNIQUE (user_id, organization_id, role);
  END IF;
END $c$;
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _in boolean := public.mt_in_ctx_org(_user_id); _c uuid := public.mt_ctx_org(true);
BEGIN
  IF current_setting('mt.ctx_pc',true)='1' AND _user_id=auth.uid() THEN
    RETURN _role IS NOT NULL AND public.mt_1b_gate() AND coalesce(_in,false);
  END IF;
  RETURN (SELECT COALESCE((SELECT public.is_active_user(_user_id)
    AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=_role
      AND (_c IS NULL OR organization_id=_c))),false) -- M4: papel vale só na unidade atual
    AND public.mt_1b_gate() AND (_in
    OR current_setting('role',true)='service_role'
    OR (current_setting('role',true)='none' AND session_user IN ('supabase_admin','postgres'))));
END $function$;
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
CREATE OR REPLACE FUNCTION public.eh_so_fotografo(_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT _uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'fotografo' AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role <> 'fotografo' AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
$function$;
CREATE OR REPLACE FUNCTION public.eh_so_locacao(_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT _uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'locacao' AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo') AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
$function$;
CREATE OR REPLACE FUNCTION public.home_banners_ativos()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.current_org_id();
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _uid IS NULL OR _org IS NULL OR NOT public.is_active_user(_uid) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'titulo', b.titulo,
                                                       'imagem_path', b.imagem_path, 'link', b.link)
                                    ORDER BY b.ordem, b.created_at)
    FROM (SELECT * FROM public.home_banners h
           WHERE h.organization_id = _org AND h.ativo AND _hoje BETWEEN h.inicio AND h.fim
             AND (cardinality(h.publico) = 0 OR EXISTS (
                   SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.organization_id = _org AND r.role::text = ANY (h.publico)))
           ORDER BY h.ordem, h.created_at LIMIT 20) b), '[]'::jsonb);
END $function$;
CREATE OR REPLACE FUNCTION public.photo_configurar(_fotografo uuid, _valor numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa();
BEGIN
  IF NOT public.photo_eh_admin(_uid) THEN RAISE EXCEPTION 'Apenas o admin configura' USING ERRCODE = '42501'; END IF;
  IF _valor IS NULL OR _valor < 0 OR _valor > 100000 THEN
    RAISE EXCEPTION 'Valor por sessao invalido' USING ERRCODE = '22023';
  END IF;
  IF _fotografo IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.profiles p WHERE p.id = _fotografo AND p.ativo IS TRUE
          AND (p.organization_id = _org OR EXISTS (SELECT 1 FROM public.organization_members m
                WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo))
          AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org
                AND r.role IN ('staff', 'fotografo'))) THEN
    RAISE EXCEPTION 'O fotografo precisa ser um usuario staff ou fotografo ativo desta imobiliaria' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.photo_settings (organization_id, fotografo_id, valor_sessao, updated_at, updated_by)
  VALUES (_org, _fotografo, round(_valor, 2), now(), _uid)
  ON CONFLICT (organization_id) DO UPDATE
    SET fotografo_id = EXCLUDED.fotografo_id, valor_sessao = EXCLUDED.valor_sessao, updated_at = now(), updated_by = _uid;
  INSERT INTO public.photo_history (organization_id, ator_id, acao, payload)
  VALUES (_org, _uid, 'configuracao', jsonb_build_object('fotografo_id', _fotografo, 'valor_sessao', round(_valor, 2)));
  RETURN jsonb_build_object('fotografo_id', _fotografo, 'valor_sessao', round(_valor, 2));
END $function$;
CREATE OR REPLACE FUNCTION public.photo_staff_listar()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.photo_org_ativa();
BEGIN
  IF NOT public.photo_eh_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Apenas o admin configura' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome) ORDER BY p.nome)
    FROM public.profiles p
   WHERE (p.organization_id = _org OR EXISTS (SELECT 1 FROM public.organization_members m
            WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo)) AND p.ativo IS TRUE
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org
            AND r.role IN ('staff', 'fotografo'))), '[]'::jsonb);
END $function$;
CREATE OR REPLACE FUNCTION public.photo_eh_fotografo(_org uuid, _uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT _uid IS NOT NULL AND _org IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.photo_settings s WHERE s.organization_id = _org AND s.fotografo_id = _uid)
    AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.organization_id = _org AND r.role IN ('staff', 'fotografo'))
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _uid AND p.ativo IS TRUE)
    AND EXISTS (SELECT 1 FROM public.organization_members m
                 WHERE m.user_id = _uid AND m.organization_id = _org AND m.ativo)
    AND public.mt_1b_gate(_org)
$function$;
CREATE OR REPLACE FUNCTION public.support_ticket_list(_escopo text)
 RETURNS TABLE(id uuid, numero bigint, organization_id uuid, organizacao text, author_id uuid, autor_nome text, autor_papeis text, tipo text, status text, assunto text, tela_nome text, tela_rota text, print_path text, tem_print boolean, created_at timestamp with time zone, last_message_at timestamp with time zone, resolved_at timestamp with time zone, origem text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.current_org_id(); _equipe boolean;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Faça login' USING ERRCODE = '42501'; END IF;
  _equipe := public.is_platform_super_admin(_uid);
  IF _escopo = 'todos' AND NOT _equipe THEN
    RAISE EXCEPTION 'Só a equipe MAX vê a central de chamados' USING ERRCODE = '42501';
  END IF;
  IF _escopo = 'org' AND (_org IS NULL
      OR NOT public.has_any_role(_uid, ARRAY['admin','super_admin']::public.app_role[])) THEN
    RAISE EXCEPTION 'Só o admin da imobiliária vê os chamados da imobiliária' USING ERRCODE = '42501';
  END IF;
  IF _escopo NOT IN ('meus', 'org', 'todos') THEN RAISE EXCEPTION 'Escopo inválido'; END IF;
  RETURN QUERY
  SELECT t.id, t.numero, t.organization_id, o.nome, t.author_id, p.nome,
    (SELECT string_agg(r.role::text, ',' ORDER BY r.role::text) FROM public.user_roles r WHERE r.user_id = t.author_id AND r.organization_id = t.organization_id),
    t.tipo, t.status, t.assunto, t.tela_nome, t.tela_rota,
    CASE WHEN _escopo = 'org' THEN NULL ELSE t.print_path END,
    t.print_path IS NOT NULL, t.created_at, t.last_message_at, t.resolved_at, t.origem
  FROM public.support_tickets t
  JOIN public.organizations o ON o.id = t.organization_id
  LEFT JOIN public.profiles p ON p.id = t.author_id
  WHERE CASE _escopo
    WHEN 'meus' THEN t.author_id = _uid AND t.organization_id = _org
    WHEN 'org' THEN t.organization_id = _org
    ELSE true END
  ORDER BY t.last_message_at DESC
  LIMIT 500;
END $function$;
CREATE OR REPLACE FUNCTION public.vendas_juridico_certidao_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with g as (select 1 where exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'juridico' and r.organization_id = public.current_org_id()))
  select s.id from g, public.sales s where s.organization_id = public.current_org_id()
    and public.can_read_sale_juridico_certidao(s.id) $function$;
COMMIT;
