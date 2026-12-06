-- PR2a da SPEC t_9394be96 (itens 1 e 8), cartão t_19dc1a2c. Aprovado por Denis em 05/12/2026 ("Aprovado tudo").
-- Corpos de partida = pg_get_functiondef da PRODUÇÃO em 05/12/2026 (não os arquivos antigos do repo).
--
-- D1 "Minha produção": desempenho_ranking_corretor_proprio_periodo e desempenho_detalhe_corretor_proprio_periodo
--    deixam de filtrar oc.papel IN ('corretor_captador','corretor_vendedor') e somam TODOS os papéis (captador,
--    vendedor, líder, indicador, gestor, team leader, coordenação de lançamento), igual ao Meu Realizado
--    (participacoes_comerciais_validas). Mantidos: oc.user_id IS NOT NULL e sem_cadastro_confirmado = false.
--    Dois papéis na mesma venda = 1 venda (agrupa por user_id, sale_id) e as 2 comissões somam.
--    O ranking devolve também 'comissao_como_corretor' (só captação/venda), usado na coluna "Como corretor" do
--    quadro Comissão por corretor e do Total geral, que continuam separando corretor × equipe. Retorno segue jsonb.
--    SPEC 9.1 "Minha produção: só a própria" (linhas AUTZ_9_1): as funções seguem INVOKER (RLS não muda), mas a RLS
--    de occurrence_commissions deixa ler a comissão de TODOS os participantes de uma venda visível. Por isso o ranking
--    só devolve a linha da própria pessoa (auth.uid()), dos liderados (gestor/TL, is_lead_of) e, para admin/super_admin/
--    financeiro, a org; o detalhe com _corretor_id de outra pessoa devolve zero linhas para quem não a lidera.
-- D10 listas de pessoas: list_active_corretores/gestores/team_leaders/users só trazem pessoas cuja organização
--    (profiles.organization_id) é a imobiliária atual: AND p.organization_id = public.current_org_id(), literal da SPEC.
--    Pessoa de outra org nunca entra, nem com a RLS desligada (filtro dentro da função SECURITY DEFINER), inclusive o
--    visitante multiunidade (casa em outra org com vínculo ativo na atual). Conta de teste continua fora.
--    Efeito medido na produção em 05/12/2026: Única igual; Única III cai de 4/2/1/13 para 3/1/1/4 (os visitantes da
--    Única saem dos seletores lá). Mudar isso exige nova decisão de Denis (revisão da SPEC), não este PR.
-- D3/D4: desempenho_ranking_periodo já tem a linha 'sem_equipe' na produção (20261225120000) — não muda aqui.
-- Não toca vendas_comerciais_canonicas/validas nem dados. Rollback: docs/sql/rollback/20270216120000_*.rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.desempenho_ranking_corretor_proprio_periodo(_de date, _ate date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with vendas_periodo as (
    select v.sale_id, v.venda_em as fechado_em, s.created_at as sale_created_at
    from public.vendas_comerciais_validas() v
    join sales s on s.id = v.sale_id
    where v.venda_em >= (_de::timestamp at time zone 'America/Sao_Paulo')
      and v.venda_em < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
  ), devolucoes as (
    select sale_id, count(*) as n
    from sale_status_history
    where para::text in ('devolvida_ajuste','ocorrencia_devolvida_gestor')
    group by sale_id
  ), producao_pessoal as (
    -- D1 (t_19dc1a2c): todos os papéis, igual ao Meu Realizado; 1 linha por pessoa e venda.
    select
      oc.user_id as corretor_id,
      vp.sale_id,
      sum(oc.valor) as comissao,
      coalesce(sum(oc.valor) filter (where oc.papel::text in ('corretor_captador','corretor_vendedor')), 0)
        as comissao_como_corretor,
      max(extract(epoch from (vp.fechado_em - vp.sale_created_at)) / 86400.0) as dias,
      bool_or(coalesce(d.n, 0) > 0) as teve_devolucao
    from occurrence_commissions oc
    join occurrences o on o.id = oc.occurrence_id
    join vendas_periodo vp on vp.sale_id = o.sale_id
    left join devolucoes d on d.sale_id = vp.sale_id
    where oc.user_id is not null
      and coalesce(oc.sem_cadastro_confirmado, false) = false
    group by oc.user_id, vp.sale_id
  ), ranking as (
    select
      corretor_id,
      count(*) as vendas_fechadas,
      round(avg(dias)::numeric, 1) as tempo_medio_dias,
      round((100.0 * count(*) filter (where teve_devolucao) / nullif(count(*), 0))::numeric, 0) as taxa_devolucao,
      sum(comissao) as comissao,
      sum(comissao_como_corretor) as comissao_como_corretor
    from producao_pessoal
    -- SPEC 9.1 (devolução do revisor): a RLS deixa ler as comissões de TODOS os participantes de uma venda visível;
    -- aqui só entra a própria pessoa, quem ela lidera (gestor/TL, is_lead_of) e, para admin/financeiro, a org.
    where (corretor_id = auth.uid() or public.has_any_role(auth.uid(), array['admin','super_admin','financeiro']::app_role[]) or (public.has_any_role(auth.uid(), array['gestor','team_leader']::app_role[]) and public.is_lead_of(auth.uid(), corretor_id))) -- AUTZ_9_1
    group by corretor_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'corretor_id', corretor_id,
    'vendas_fechadas', vendas_fechadas,
    'tempo_medio_dias', tempo_medio_dias,
    'taxa_devolucao', taxa_devolucao,
    'comissao', comissao,
    'comissao_como_corretor', comissao_como_corretor
  ) order by comissao desc, vendas_fechadas desc), '[]'::jsonb)
  from ranking
  where _de <= _ate;
$function$;

CREATE OR REPLACE FUNCTION public.desempenho_detalhe_corretor_proprio_periodo(_de date, _ate date, _corretor_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with vendas_periodo as (
    select v.sale_id, v.venda_em as fechado_em
    from public.vendas_comerciais_validas() v
    where v.venda_em >= (_de::timestamp at time zone 'America/Sao_Paulo')
      and v.venda_em < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
  ), producao_pessoal as (
    -- D1 (t_19dc1a2c): mesmo filtro do ranking (todos os papéis), para os dois números não divergirem.
    select
      oc.user_id as corretor_id,
      vp.sale_id,
      sum(oc.valor) as valor_comissao,
      vp.fechado_em
    from occurrence_commissions oc
    join occurrences o on o.id = oc.occurrence_id
    join vendas_periodo vp on vp.sale_id = o.sale_id
    where oc.user_id = _corretor_id
      and coalesce(oc.sem_cadastro_confirmado, false) = false
      -- SPEC 9.1: _corretor_id de outra pessoa só para quem a lidera (gestor/TL) ou admin/financeiro; senão, zero linhas.
      and (_corretor_id = auth.uid() or public.has_any_role(auth.uid(), array['admin','super_admin','financeiro']::app_role[]) or (public.has_any_role(auth.uid(), array['gestor','team_leader']::app_role[]) and public.is_lead_of(auth.uid(), _corretor_id))) -- AUTZ_9_1
    group by oc.user_id, vp.sale_id, vp.fechado_em
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sale_id', s.id,
    'codigo_interno', s.codigo_interno,
    'imovel_id', s.imovel_id,
    'modalidade', s.modalidade,
    'valor_negociado', s.valor_negociado,
    'valor_comissao', p.valor_comissao,
    'fechado_em', p.fechado_em,
    'corretor_id', p.corretor_id
  ) order by p.valor_comissao desc), '[]'::jsonb)
  from producao_pessoal p
  join sales s on s.id = p.sale_id
  where _de <= _ate;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_corretores()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    -- D10 (t_19dc1a2c): só pessoas cuja organização é a imobiliária atual (filtro estrito da SPEC).
    AND p.organization_id = public.current_org_id()
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'corretor')
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_gestores()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    -- D10 (t_19dc1a2c): só pessoas cuja organização é a imobiliária atual (filtro estrito da SPEC).
    AND p.organization_id = public.current_org_id()
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'gestor')
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_team_leaders()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    -- D10 (t_19dc1a2c): só pessoas cuja organização é a imobiliária atual (filtro estrito da SPEC).
    AND p.organization_id = public.current_org_id()
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = p.id)
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_users()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    -- D10 (t_19dc1a2c): só pessoas cuja organização é a imobiliária atual (filtro estrito da SPEC).
    AND p.organization_id = public.current_org_id()
  ORDER BY p.nome;
$function$;

COMMIT;
