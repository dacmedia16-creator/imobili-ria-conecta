-- Estado de PRODUÇÃO (pg_get_functiondef de 05/12/2026) das 2 funções que a homologação ainda não tem iguais e que a
-- suíte run-minha-producao-listas-org.sh usa como ponto de partida. Só roda na homologação, dentro da transação
-- DESFEITA do runner. As 6 funções alteradas pelo PR2a vêm do arquivo de rollback (que é o texto de produção).
CREATE OR REPLACE FUNCTION public.eh_conta_teste(_email text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT split_part(lower(btrim(coalesce(_email, ''))), '@', 2) = 'teste.com.br';
$function$;
GRANT EXECUTE ON FUNCTION public.eh_conta_teste(text) TO authenticated, service_role, mt_1b_definer;

-- Multiunidade (M7) como na produção: a política org_isolation de profiles também mostra os "visitantes" (pessoa
-- com casa em outra org e vínculo ativo na org atual). Texto copiado de pg_policies/pg_get_functiondef de produção.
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
GRANT EXECUTE ON FUNCTION public.mu_visitantes_ctx() TO authenticated, mt_1b_definer;
ALTER POLICY org_isolation ON public.profiles
  USING ((organization_id = ( SELECT current_org_id() AS current_org_id)) OR (id = ANY (( SELECT mu_visitantes_ctx() AS v)::uuid[])));

-- ACL de produção das 4 listas (proacl lido em 05/12/2026: mt_1b_definer, authenticated, service_role; sem anon/PUBLIC).
REVOKE EXECUTE ON FUNCTION public.list_active_corretores(), public.list_active_gestores(),
  public.list_active_team_leaders(), public.list_active_users() FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.desempenho_ranking_periodo(_de date, _ate date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with vendas_periodo as (
    select
      v.sale_id,
      v.venda_em as fechado_em,
      s.created_at as sale_created_at,
      s.modalidade::text as modalidade
    from public.vendas_comerciais_canonicas() v
    join sales s on s.id = v.sale_id
    where v.venda_em >= (_de::timestamp at time zone 'America/Sao_Paulo')
      and v.venda_em < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
  ), devolucoes as (
    select sale_id, count(*) as n
    from sale_status_history
    where para::text in ('devolvida_ajuste','ocorrencia_devolvida_gestor')
    group by sale_id
  ), participante_venda as (
    select
      oc.user_id,
      vp.sale_id,
      sum(oc.valor) as valor_na_venda,
      coalesce(
        sum(oc.valor) filter (where oc.papel <> 'coordenador_lancamento'),
        0
      ) as valor_equipe_na_venda,
      bool_or(oc.papel <> 'coordenador_lancamento') as conta_equipe,
      bool_or(
        vp.modalidade = 'lancamento'
        and oc.papel = 'coordenador_lancamento'
      ) as gestao_lancamento,
      bool_or(
        vp.modalidade = 'lancamento'
        and oc.papel <> 'coordenador_lancamento'
      ) as corretora_lancamento,
      bool_or(oc.papel = 'coordenador_lancamento') as tem_coordenacao,
      max(vp.fechado_em) as fechado_em,
      max(extract(epoch from (vp.fechado_em - vp.sale_created_at)) / 86400.0) as dias,
      bool_or(coalesce(d.n, 0) > 0) as teve_devolucao
    from occurrence_commissions oc
    join occurrences o on o.id = oc.occurrence_id
    join vendas_periodo vp on vp.sale_id = o.sale_id
    left join devolucoes d on d.sale_id = vp.sale_id
    where oc.user_id is not null
    group by oc.user_id, vp.sale_id
  ), ranking_corretor_base as (
    select
      user_id as corretor_id,
      count(*) as vendas_fechadas,
      avg(dias) as tempo_medio_dias,
      count(*) filter (where teve_devolucao) as vendas_com_devolucao,
      sum(valor_na_venda) as comissao,
      bool_or(gestao_lancamento) as gestao_lancamento,
      bool_or(corretora_lancamento) as corretora_lancamento
    from participante_venda
    group by user_id
  ), unidade as (
    -- equipe ATUAL da pessoa (só para exibir ao lado do nome no ranking individual)
    select p.corretor_id, public.equipe_vigente(p.corretor_id, now()) as team_id
    from (select distinct user_id as corretor_id from participante_venda) p
  ), ranking_corretor_full as (
    select r.*, u.team_id
    from ranking_corretor_base r
    left join unidade u on u.corretor_id = r.corretor_id
  ), ranking_corretor as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'corretor_id', corretor_id,
      'vendas_fechadas', vendas_fechadas,
      'tempo_medio_dias', round(tempo_medio_dias::numeric, 1),
      'taxa_devolucao', round((100.0 * vendas_com_devolucao / nullif(vendas_fechadas, 0))::numeric, 0),
      'comissao', comissao,
      'gestao_lancamento', gestao_lancamento,
      'corretora_lancamento', corretora_lancamento
    ) order by comissao desc, vendas_fechadas desc), '[]'::jsonb) as valor
    from ranking_corretor_full
  ), equipe_vendas as (
    select
      p.team_id,
      p.sale_id,
      bool_or(p.teve_devolucao) as teve_devolucao,
      sum(p.valor_equipe_na_venda) as comissao
    from (
      select p.*, public.equipe_vigente(p.user_id, p.fechado_em) as team_id
      from participante_venda p
      where p.conta_equipe
    ) p
    -- t_fee0b359 (D3): team_id nulo = linha "Sem equipe" (antes ficava fora e a soma das equipes não fechava
    -- com a soma das pessoas).
    group by p.team_id, p.sale_id
  ), ranking_equipe_base as (
    select
      team_id,
      count(*) as vendas_fechadas,
      count(*) filter (where teve_devolucao) as vendas_com_devolucao,
      sum(comissao) as comissao
    from equipe_vendas
    group by team_id
  ), coordenacao_base as (
    -- t_fee0b359 (D3): parte da coordenação de lançamento (fica fora da equipe pela regra) numa linha própria.
    select
      count(distinct sale_id) as vendas_fechadas,
      count(distinct sale_id) filter (where teve_devolucao) as vendas_com_devolucao,
      sum(coalesce(valor_na_venda, 0) - valor_equipe_na_venda) as comissao
    from participante_venda
    where tem_coordenacao
    having count(*) > 0
  ), ranking_equipe as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'team_id', r.team_id,
      'team_nome', t.nome,
      'linha', case when r.team_id is null then 'sem_equipe' else 'equipe' end,
      'vendas_fechadas', r.vendas_fechadas,
      'comissao', r.comissao,
      'taxa_devolucao', round((100.0 * r.vendas_com_devolucao / nullif(r.vendas_fechadas, 0))::numeric, 0)
    ) order by (r.team_id is null), r.comissao desc, r.vendas_fechadas desc), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object(
      'team_id', null,
      'team_nome', null,
      'linha', 'coordenacao_lancamento',
      'vendas_fechadas', cb.vendas_fechadas,
      'comissao', cb.comissao,
      'taxa_devolucao', round((100.0 * cb.vendas_com_devolucao / nullif(cb.vendas_fechadas, 0))::numeric, 0)
    )) from coordenacao_base cb), '[]'::jsonb) as valor
    from ranking_equipe_base r
    left join teams t on t.id = r.team_id
    -- equipe real continua exigindo a equipe visível (RLS de teams), como antes; só o grupo nulo é novo
    where r.team_id is null or t.id is not null
  ), captacoes as (
    select count(distinct id) as quantidade
    from sales
    where created_at >= (_de::timestamp at time zone 'America/Sao_Paulo')
      and created_at < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
      and status::text not in ('cancelada','arquivada')
  )
  select jsonb_build_object(
    'ranking_corretor', (select valor from ranking_corretor),
    'ranking_equipe', (select valor from ranking_equipe),
    'quantidade_captacoes', (select quantidade from captacoes)
  )
  where _de <= _ate
    and has_any_role(auth.uid(), array['financeiro','admin','super_admin','gestor','team_leader']::app_role[]);
$function$;
