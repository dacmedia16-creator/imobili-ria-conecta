-- ADM MAX — Lista de Vendas Multiunidade, fatia E1b — cartão t_311a2e3c (tópico 6238) — aprovada por Denis em 17/12/2026.
-- Spec: fabrica-specs/t_84eebb81/SPEC.md §4 D6 e §6.2. SÓ BANCO e DESLIGADO: sem a chave da E1a ligada para a pessoa
-- (mu_lista_unificada.ligada), mu_orgs_visiveis('vendas') devolve só a imobiliária da sessão e a leitura de `sales` fica
-- idêntica à de hoje. Escrita (INSERT/UPDATE/DELETE), gatilhos e funções de ação NÃO mudam.
-- Depende da E1a (20270517120000): mu_orgs_visiveis e mu_tem_papel_na_org.
-- Desfazer: supabase/rollback/20270518120000_mu_lista_unificada_e1b.rollback.sql
--
-- Desenho: as funções antigas vendas_visiveis_ids / vendas_juridico_certidao_ids / vendas_coleader_leitura_ids continuam
-- como estão (outras tabelas e telas as usam). A leitura de `sales` passa a usar versões novas "mu_*" por imobiliária.
-- Na imobiliária da sessão o papel é conferido com has_any_role (regra de hoje, idêntica); nas outras imobiliárias da chave,
-- com mu_tem_papel_na_org (papel NA imobiliária da linha, nunca o da sessão).

BEGIN;

-- ============ 1. Auxiliares por imobiliária ============
-- Pessoa ativa na imobiliária da linha. Na sessão: is_active_user (regra de hoje). Em outra imobiliária da chave:
-- perfil ativo + vínculo ativo + imobiliária ativa, lidos na hora.
CREATE OR REPLACE FUNCTION public.mu_ativo_na_org(_org uuid)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR _org IS NULL OR NOT public.mt_1b_gate() THEN RETURN false; END IF;
  IF _org = public.mt_ctx_org(true) THEN RETURN coalesce(public.is_active_user(_uid), false); END IF;
  RETURN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _uid AND p.ativo IS TRUE)
     AND EXISTS (SELECT 1 FROM public.organization_members m
                   JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
                  WHERE m.user_id = _uid AND m.organization_id = _org AND m.ativo);
END $function$;

-- Papel de quem chama NA imobiliária da linha (D6): sessão = has_any_role (idêntico a hoje); outra = mu_tem_papel_na_org.
CREATE OR REPLACE FUNCTION public.mu_papel_na_org(_org uuid, _roles public.app_role[])
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR _org IS NULL THEN RETURN false; END IF;
  IF _org = public.mt_ctx_org(true) THEN RETURN coalesce(public.has_any_role(_uid, _roles), false); END IF;
  RETURN coalesce(public.mu_tem_papel_na_org(_uid, _org, _roles), false);
END $function$;

-- ============ 2. Vendas visíveis (cópia de vendas_visiveis_ids, por imobiliária da chave) ============
CREATE OR REPLACE FUNCTION public.mu_vendas_visiveis_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  with u as (select (select auth.uid()) uid),
  ctx as (
    select u.uid, x.org,
      coalesce(public.mu_ativo_na_org(x.org), false) ativo,
      coalesce(public.mu_papel_na_org(x.org, array['financeiro','admin','super_admin']::public.app_role[]), false) amplo,
      coalesce(public.mu_papel_na_org(x.org, array['gestor','team_leader']::public.app_role[]), false) lider,
      coalesce(public.mu_papel_na_org(x.org, array['juridico']::public.app_role[]), false) juridico
    from u, unnest(public.mu_orgs_visiveis('vendas')) x(org)
    where u.uid is not null and public.mt_1b_gate()
  ), liderados as (   -- = is_lead_of(uid, membro) em cada imobiliária da chave
    select distinct ctx.org, tm.membro_id
    from ctx
    join public.teams t on t.organization_id = ctx.org
    join public.team_members tm on tm.team_id = t.id
    left join public.teams pt on pt.id = t.parent_team_id
    where ctx.lider
      and (t.lider_id = ctx.uid or pt.lider_id = ctx.uid
        or exists (select 1 from public.team_co_leaders cl where cl.team_id = t.id and cl.user_id = ctx.uid)
        or (pt.id is not null and exists (select 1 from public.team_co_leaders cl where cl.team_id = pt.id and cl.user_id = ctx.uid)))
      and exists (select 1 from public.organization_members m where m.user_id = tm.membro_id and m.ativo and m.organization_id = ctx.org)
  )
  select s.id
  from ctx
  join public.sales s on s.organization_id = ctx.org
  where ctx.ativo and (
       ctx.amplo
    or ctx.uid in (s.corretor_id, s.corretor_captador_id, s.corretor_vendedor_id, s.lider_captador_id, s.lider_vendedor_id)
    or exists (select 1 from public.sale_commission_extras e where e.sale_id = s.id and e.user_id = ctx.uid)
    or (ctx.lider and (
          s.corretor_id in (select l.membro_id from liderados l where l.org = ctx.org)
       or exists (  -- = is_lead_of_sale_corretor (sale_corretores)
            select 1 from (
              select x.uid from (
                select s.corretor_captador_id uid union select s.corretor_vendedor_id
                union select e.user_id from public.sale_commission_extras e
                 where e.sale_id = s.id and e.papel in ('corretor_captador','corretor_vendedor')) x
              where x.uid is not null
              union
              select s.corretor_id where s.corretor_captador_id is null and s.corretor_vendedor_id is null
                and not exists (select 1 from public.sale_commission_extras e
                  where e.sale_id = s.id and e.papel in ('corretor_captador','corretor_vendedor') and e.user_id is not null)
            ) c where c.uid in (select l.membro_id from liderados l where l.org = ctx.org))))
    or (ctx.juridico and s.status::text = any (array['aprovada_gestor','enviada_juridico','em_elaboracao_contrato',
        'contrato_conferencia_gestor','contrato_conferencia_corretor','contrato_ok_corretor','aguardando_assinatura',
        'contrato_assinado','ocorrencia_pendente','ocorrencia_analise_financeiro','ocorrencia_devolvida_gestor','ocorrencia_concluida']))
  )
$function$;

-- ============ 3. Jurídico: vendas que já chegaram ao jurídico (cópia de vendas_juridico_certidao_ids) ============
CREATE OR REPLACE FUNCTION public.mu_vendas_juridico_certidao_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  with u as (select (select auth.uid()) uid),
  ctx as (
    select x.org
    from u, unnest(public.mu_orgs_visiveis('vendas')) x(org)
    where u.uid is not null and public.mt_1b_gate()
      and coalesce(public.mu_ativo_na_org(x.org), false)
      and coalesce(public.mu_papel_na_org(x.org, array['juridico']::public.app_role[]), false)
  )
  select s.id
  from ctx
  join public.sales s on s.organization_id = ctx.org
  join public.sale_juridico_reached r on r.sale_id = s.id
  where s.modalidade = 'padrao'
    and s.status::text in (
      'enviada_revisao','devolvida_ajuste',
      'aprovada_gestor','enviada_juridico','em_elaboracao_contrato',
      'contrato_conferencia_gestor','contrato_conferencia_corretor','contrato_ok_corretor',
      'aguardando_assinatura','contrato_assinado','ocorrencia_pendente',
      'ocorrencia_analise_financeiro','ocorrencia_devolvida_gestor','ocorrencia_concluida')
$function$;

-- ============ 4. Co-líder lê a venda do líder principal (cópia de vendas_coleader_leitura_ids) ============
CREATE OR REPLACE FUNCTION public.mu_vendas_coleader_leitura_ids()
 RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  with u as (select (select auth.uid()) uid),
  g as (select 1 where exists (select 1 from public.team_co_leaders cl where cl.user_id = (select auth.uid()))),
  ctx as (
    select x.org, u.uid
    from g, u, unnest(public.mu_orgs_visiveis('vendas')) x(org)
    where u.uid is not null and public.mt_1b_gate()
      and coalesce(public.mu_papel_na_org(x.org, array['gestor','team_leader']::public.app_role[]), false)
  )
  select s.id
  from ctx
  join public.sales s on s.organization_id = ctx.org
  where exists (
    select 1
    from public.teams t
    join public.team_co_leaders cl on cl.team_id = t.id
    join public.profiles p on p.id = cl.user_id and p.ativo is true
    where t.lider_id = s.corretor_id and t.organization_id = ctx.org and cl.user_id = ctx.uid)
$function$;

REVOKE ALL ON FUNCTION public.mu_ativo_na_org(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mu_papel_na_org(uuid, public.app_role[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mu_vendas_visiveis_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mu_vendas_juridico_certidao_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mu_vendas_coleader_leitura_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mu_ativo_na_org(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mu_papel_na_org(uuid, public.app_role[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mu_vendas_visiveis_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mu_vendas_juridico_certidao_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mu_vendas_coleader_leitura_ids() TO authenticated, service_role;

-- ============ 5. Políticas de `sales` (leitura por imobiliária da chave; escrita idêntica a hoje) ============
-- org_isolation (restritiva, FOR ALL) vira 4 restritivas, tudo na mesma transação. SELECT segue a chave; as outras 3
-- repetem o corpo de hoje (= imobiliária da sessão).
DROP POLICY IF EXISTS org_isolation ON public.sales;
CREATE POLICY org_isolation_select ON public.sales AS RESTRICTIVE FOR SELECT TO authenticated
  USING (organization_id = ANY ((SELECT public.mu_orgs_visiveis('vendas'))::uuid[]));
CREATE POLICY org_isolation_insert ON public.sales AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY org_isolation_update ON public.sales AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
CREATE POLICY org_isolation_delete ON public.sales AS RESTRICTIVE FOR DELETE TO authenticated
  USING (organization_id = (SELECT public.current_org_id()));

-- As 3 permissivas de leitura: mesmo corpo, com o papel conferido na imobiliária da venda.
ALTER POLICY sales_select ON public.sales USING (
  (id IN (SELECT public.mu_vendas_visiveis_ids()))
  OR ((((SELECT auth.uid()) = corretor_id) OR ((SELECT auth.uid()) = corretor_captador_id) OR ((SELECT auth.uid()) = corretor_vendedor_id))
      AND public.mu_ativo_na_org(organization_id)));
ALTER POLICY juridico_returned_sale_read ON public.sales USING (id IN (SELECT public.mu_vendas_juridico_certidao_ids()));
ALTER POLICY sales_co_leader_principal_read ON public.sales USING (id IN (SELECT public.mu_vendas_coleader_leitura_ids()));

COMMIT;
