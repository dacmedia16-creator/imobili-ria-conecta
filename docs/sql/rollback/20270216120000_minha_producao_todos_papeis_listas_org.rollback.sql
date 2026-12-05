-- Rollback da migration 20270216120000 (PR2a, t_19dc1a2c): devolve os corpos que estavam na PRODUÇÃO em
-- 05/12/2026, copiados literalmente de pg_get_functiondef (md5 do texto em cada bloco). Não mexe em dados.
-- Minha produção volta a somar só captador/vendedor; as listas voltam a não filtrar a organização.
BEGIN;

-- desempenho_ranking_corretor_proprio_periodo: md5(pg_get_functiondef) produção = bc00808e6a3dda0a6ba2e2b5540da043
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
    select
      oc.user_id as corretor_id,
      vp.sale_id,
      sum(oc.valor) as comissao,
      max(extract(epoch from (vp.fechado_em - vp.sale_created_at)) / 86400.0) as dias,
      bool_or(coalesce(d.n, 0) > 0) as teve_devolucao
    from occurrence_commissions oc
    join occurrences o on o.id = oc.occurrence_id
    join vendas_periodo vp on vp.sale_id = o.sale_id
    left join devolucoes d on d.sale_id = vp.sale_id
    where oc.user_id is not null
      and oc.papel::text in ('corretor_captador','corretor_vendedor')
      and coalesce(oc.sem_cadastro_confirmado, false) = false
    group by oc.user_id, vp.sale_id
  ), ranking as (
    select
      corretor_id,
      count(*) as vendas_fechadas,
      round(avg(dias)::numeric, 1) as tempo_medio_dias,
      round((100.0 * count(*) filter (where teve_devolucao) / nullif(count(*), 0))::numeric, 0) as taxa_devolucao,
      sum(comissao) as comissao
    from producao_pessoal
    group by corretor_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'corretor_id', corretor_id,
    'vendas_fechadas', vendas_fechadas,
    'tempo_medio_dias', tempo_medio_dias,
    'taxa_devolucao', taxa_devolucao,
    'comissao', comissao
  ) order by comissao desc, vendas_fechadas desc), '[]'::jsonb)
  from ranking
  where _de <= _ate;
$function$;

-- desempenho_detalhe_corretor_proprio_periodo: md5(pg_get_functiondef) produção = 2fbcf8e584154ef163d0288b9af9b495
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
    select
      oc.user_id as corretor_id,
      vp.sale_id,
      sum(oc.valor) as valor_comissao,
      vp.fechado_em
    from occurrence_commissions oc
    join occurrences o on o.id = oc.occurrence_id
    join vendas_periodo vp on vp.sale_id = o.sale_id
    where oc.user_id = _corretor_id
      and oc.papel::text in ('corretor_captador','corretor_vendedor')
      and coalesce(oc.sem_cadastro_confirmado, false) = false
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

-- list_active_corretores: md5(pg_get_functiondef) produção = 981495e63c6987e8a965f59ad0c43f65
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
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'corretor')
  ORDER BY p.nome;
$function$;

-- list_active_gestores: md5(pg_get_functiondef) produção = 8bcadffb3c749597f18b846f3099baa5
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
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'gestor')
  ORDER BY p.nome;
$function$;

-- list_active_team_leaders: md5(pg_get_functiondef) produção = 27cfbc8c52bb720847547b82c34e2702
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
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = p.id)
  ORDER BY p.nome;
$function$;

-- list_active_users: md5(pg_get_functiondef) produção = fb495702975d19d736e115d29b981761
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
  ORDER BY p.nome;
$function$;

COMMIT;
