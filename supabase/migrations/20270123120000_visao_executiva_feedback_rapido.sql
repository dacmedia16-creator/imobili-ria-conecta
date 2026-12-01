-- t_b1b6f187 (Denis 01/12/2026, tópico 6238): lentidão da Visão Executiva (Resumo) e do Feedback ao proprietário.
-- 1) resumo_desempenho_periodo: o lateral com calcular_distribuicao_venda era "achatado" e a função rodava 1 vez por
--    uso de d.valor (7x por venda). `offset 0` faz rodar 1 vez por venda. Cobre desempenho_equipe_resumo_periodo e
--    desempenho_empresa_resumo_periodo, que só chamam esta. comissoes_carteira_periodo: mesmo `offset 0` (preventivo).
-- 2) RLS portal_snap_read: is_lead_of(uid, broker_id) rodava 1 vez por linha; agora broker_id IN (membros de equipe
--    com is_lead_of verdadeiro), calculado 1 vez por consulta. Mesma função e mesma regra: quem vê o quê não muda.
-- Corpos/política de partida = pg_get_functiondef / pg_policies de produção em 01/12/2026.
-- Sem mudança de permissão, dono, assinatura, retorno, dados ou de qualquer outra linha.
-- Rollback: docs/sql/rollback/20270123120000_visao_executiva_feedback_rapido.rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.resumo_desempenho_periodo(_de date, _ate date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with base as (
    select
      s.id,
      greatest(coalesce(s.valor_negociado, 0), 0) as vgv,
      greatest(coalesce((d.valor->>'comissao_bruta')::numeric, 0), 0) as comissao_bruta,
      greatest(coalesce((d.valor->>'parceria_externa')::numeric, 0), 0) as parceria_externa,
      greatest(coalesce(
        (d.valor->>'saldo_inicial_imobiliaria')::numeric,
        case when d.valor ? 'saldo_imobiliaria' then
          (d.valor->>'saldo_imobiliaria')::numeric
          + coalesce((select sum(e.valor) from public.sale_commission_extras e
                      where e.sale_id = s.id and e.papel::text <> 'corretor_vendedor'), 0)
        end,
        0), 0) as parte_unidade,
      greatest(coalesce((d.valor->>'saldo_liquido_imobiliaria')::numeric, (d.valor->>'saldo_imobiliaria')::numeric, 0), 0) as receita_liquida
    from public.vendas_comerciais_canonicas() v
    join sales s on s.id = v.sale_id
    cross join lateral (select public.calcular_distribuicao_venda(s.id) as valor offset 0) d
    where v.venda_em >= (_de::timestamp at time zone 'America/Sao_Paulo')
      and v.venda_em < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
  ), propria as (
    select *,
      greatest(comissao_bruta - parceria_externa, 0) as comissao_propria,
      case when comissao_bruta > 0 then
        vgv * least(greatest(comissao_bruta - parceria_externa, 0) / comissao_bruta, 1)
      else 0 end as vgv_proprio
    from base
  )
  select jsonb_build_object(
    'vgv_proprio', coalesce(sum(vgv_proprio), 0),
    'comissao_propria', coalesce(sum(comissao_propria), 0),
    'parte_unidade', coalesce(sum(parte_unidade), 0),
    'receita_liquida_imobiliaria', coalesce(sum(receita_liquida), 0),
    'quantidade_vendas', count(*)
  )
  from propria
  where _de <= _ate
    and has_any_role(auth.uid(), array['financeiro','admin','super_admin','gestor','team_leader']::app_role[]);
$function$;

CREATE OR REPLACE FUNCTION public.comissoes_carteira_periodo(_de date, _ate date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with efetivadas as (
    select sale_id, venda_em as efetivada_em
    from public.vendas_comerciais_canonicas()
  ),
  parceria as (
    select occurrence_id, sum(valor) as valor
    from (
      select occurrence_id, coalesce(valor, 0) as valor
      from public.occurrence_partners
      union all
      select occurrence_id, coalesce(valor, 0) as valor
      from public.occurrence_commissions
      where sem_cadastro_confirmado
    ) x
    group by occurrence_id
  )
  select jsonb_build_object(
    'comissao_prevista_total', coalesce(sum(greatest(o.valor_comissao - coalesce(p.valor, 0), 0)) filter (where o.status <> 'concluida'), 0),
    'comissao_concluida_total', coalesce(sum(greatest(o.valor_comissao - coalesce(p.valor, 0), 0)) filter (where o.status = 'concluida'), 0),
    'comissao_parceria_externa_prevista_total', coalesce(sum(coalesce(p.valor, 0)) filter (where o.status <> 'concluida'), 0),
    'comissao_parceria_externa_concluida_total', coalesce(sum(coalesce(p.valor, 0)) filter (where o.status = 'concluida'), 0),
    'liquido_imobiliaria_prevista_total', coalesce(sum(coalesce(
      (d.resultado->>'saldo_liquido_imobiliaria')::numeric,
      (d.resultado->>'saldo_imobiliaria')::numeric,
      0
    )) filter (where o.status <> 'concluida'), 0),
    'liquido_imobiliaria_concluida_total', coalesce(sum(coalesce(
      (d.resultado->>'saldo_liquido_imobiliaria')::numeric,
      (d.resultado->>'saldo_imobiliaria')::numeric,
      0
    )) filter (where o.status = 'concluida'), 0),
    'comissao_por_corretor', coalesce((select jsonb_object_agg(user_id, total) from (
      select oc.user_id::text as user_id, sum(oc.valor) as total
      from public.occurrence_commissions oc
      join public.occurrences oi on oi.id = oc.occurrence_id
      join efetivadas ei on ei.sale_id = oi.sale_id
      join public.sales si on si.id = oi.sale_id
      where oc.user_id is not null
        and not coalesce(oc.sem_cadastro_confirmado, false)
        and si.status::text not in ('cancelada','arquivada')
        and ei.efetivada_em >= (_de::timestamp at time zone 'America/Sao_Paulo')
        and ei.efetivada_em < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
      group by oc.user_id
    ) q), '{}'::jsonb)
  )
  from public.occurrences o
  join efetivadas e on e.sale_id = o.sale_id
  join public.sales s on s.id = o.sale_id
  cross join lateral (
    select public.calcular_distribuicao_venda(s.*) as resultado offset 0
  ) d
  left join parceria p on p.occurrence_id = o.id
  where _de <= _ate
    and e.efetivada_em >= (_de::timestamp at time zone 'America/Sao_Paulo')
    and e.efetivada_em < ((_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
    and s.status::text not in ('cancelada','arquivada')
    and public.has_any_role(
      auth.uid(),
      array['financeiro','admin','super_admin']::public.app_role[]
    );
$function$;

DROP POLICY IF EXISTS portal_snap_read ON public.portal_listing_snapshots;
CREATE POLICY portal_snap_read ON public.portal_listing_snapshots FOR SELECT TO authenticated
  USING (
    (SELECT public.has_any_role((SELECT auth.uid()), ARRAY['admin','super_admin']::public.app_role[]))
    OR CASE
      -- Ligado a captação: só quem cuida da captação (captador atual / gestor-TL dele).
      WHEN public.portal_code_key(listing_code) = ANY ((SELECT public.owner_feedback_chaves(false))::text[])
        THEN public.portal_code_key(listing_code) = ANY ((SELECT public.owner_feedback_chaves(true))::text[])
      -- Sem captação: regra de antes (broker_id do anúncio e gestor/TL dele).
      ELSE broker_id IS NOT NULL
        AND (broker_id = (SELECT auth.uid())
             OR ((SELECT public.has_any_role((SELECT auth.uid()), ARRAY['gestor','team_leader']::public.app_role[]))
                 -- t_b1b6f187: mesma is_lead_of, mas sobre os membros de equipe (1 vez por consulta),
                 -- e não 1 vez por linha de snapshot.
                 AND broker_id IN (SELECT tm.membro_id FROM public.team_members tm
                                    WHERE public.is_lead_of((SELECT auth.uid()), tm.membro_id))))
    END
  );

COMMIT;
