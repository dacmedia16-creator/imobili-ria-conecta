-- Vendas: a busca da lista também acha a venda pelo NOME do corretor vinculado (t_aef944a2, spec t_69cabf30,
-- raiz t_dba1382c, tópico 6238). Hoje a busca só olha os textos corretor_captador/corretor_vendedor da
-- venda, que costumam estar vazios; o corretor está ligado por id e o nome fica em profiles.nome.
-- 1. Função nova public.vendas_busca_corretor_ids(_q): ids (uuid[]) dos perfis da MESMA organização cujo
--    nome contém _q (ilike, sem unaccent). SECURITY DEFINER, dono postgres, só authenticated executa.
-- 2. As duas RPCs da lista (corpos de produção = 20270213120000) ganham SÓ: a CTE busca_ids (função
--    chamada 1 vez por consulta) e um OR na condição de _q: algum corretor da venda está nesses ids, pela
--    regra de sale_corretores (captador, vendedor, extras corretor_*, corretor_id só sem nenhum deles).
--    Continuam SECURITY INVOKER: a lista segue sendo só o que o usuário já via. Colunas, assinatura,
--    outros filtros e permissões iguais.
-- Nenhum dado é alterado. Rollback: docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.vendas_busca_corretor_ids(_q text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Ids (só uuid, nunca nome) dos perfis da organização de quem chama cujo nome contém _q.
  -- '{}' quando _q é vazio, tem menos de 2 caracteres (decisão MAX 08/12) ou não há organização.
  -- DEFINER porque a RLS de profiles só mostra ao corretor o próprio perfil.
  select coalesce(
    (select array_agg(p.id order by p.id)
     from public.profiles p
     where nullif(trim(_q), '') is not null
       and length(trim(_q)) >= 2
       and p.organization_id = public.current_org_id()
       and p.nome ilike '%' || trim(_q) || '%'),
    '{}'::uuid[]
  );
$function$;

ALTER FUNCTION public.vendas_busca_corretor_ids(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.vendas_busca_corretor_ids(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendas_busca_corretor_ids(text) TO authenticated;
COMMENT ON FUNCTION public.vendas_busca_corretor_ids(text) IS
  'Busca da tela Vendas (t_aef944a2): ids dos perfis da própria organização cujo nome contém o texto (2+ caracteres). Usada 1 vez por consulta nas RPCs list_vendas_comerciais_paginadas(_fila).';

CREATE OR REPLACE FUNCTION public.list_vendas_comerciais_paginadas(_page integer DEFAULT 0, _page_size integer DEFAULT 10, _status text DEFAULT NULL::text, _statuses text[] DEFAULT NULL::text[], _desde date DEFAULT NULL::date, _ate date DEFAULT NULL::date, _q text DEFAULT NULL::text, _corretor_ids uuid[] DEFAULT NULL::uuid[], _midia text DEFAULT NULL::text, _pagamento text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with assinaturas as (
    select o.sale_id, max(o.data_assinatura) as data_assinatura
    from public.occurrences o
    group by o.sale_id
  ), base as (
    select
      s.id,
      s.status,
      s.valor_negociado,
      s.imovel_id,
      s.codigo_interno,
      s.corretor_captador,
      s.corretor_vendedor,
      s.updated_at,
      s.created_at,
      s.corretor_id,
      s.modalidade,
      s.data_assinatura,
      s.midia,
      -- t_c15327e2: detalhe só quando a mídia é "Outro" (lista mostra "Outro — Feirão")
      CASE WHEN s.midia = 'Outro' THEN nullif(btrim(s.midia_outro_detalhe), '') END AS midia_outro_detalhe,
      sp.tipo_pagamento AS pagamento_tipo,
      sp.financiamento_banco AS pagamento_banco,
      sp.financiamento_correspondente AS pagamento_correspondente,
      sp.oba_credito AS pagamento_oba,
      case
        when s.modalidade::text = 'lancamento' then
          coalesce(
            s.data_assinatura,
            (s.created_at at time zone 'America/Sao_Paulo')::date
          )
        else
          coalesce(
            u.data_assinatura,
            a.data_assinatura,
            s.data_assinatura,
            (s.created_at at time zone 'America/Sao_Paulo')::date
          )
      end as data_venda
    from public.sales s
    left join assinaturas a on a.sale_id = s.id
    LEFT JOIN public.sale_payment sp ON sp.sale_id = s.id
    left join lateral (
      select (max(h.created_at) at time zone 'America/Sao_Paulo')::date as data_assinatura
      from public.sale_status_history h
      where h.sale_id = s.id
        and h.para::text = 'contrato_assinado'
    ) u on true
    where (_status is null or s.status::text = _status)
      and (_statuses is null or s.status::text = any(_statuses))
      and (_corretor_ids is null
        -- t_c0541034: mesma regra de public.sale_corretores, em linha (1 leitura por venda, não 1 chamada por venda x pessoa)
        or s.corretor_captador_id = any(_corretor_ids)
        or s.corretor_vendedor_id = any(_corretor_ids)
        or exists (
          select 1 from public.sale_commission_extras e
          where e.sale_id = s.id and e.papel in ('corretor_captador', 'corretor_vendedor')
            and e.user_id = any(_corretor_ids)
        )
        or (s.corretor_id = any(_corretor_ids)
          and s.corretor_captador_id is null and s.corretor_vendedor_id is null
          and not exists (
            select 1 from public.sale_commission_extras e
            where e.sale_id = s.id and e.papel in ('corretor_captador', 'corretor_vendedor')
              and e.user_id is not null
          )))
      and (_midia is null
        or (_midia = '__sem_midia__' and s.midia is null)
        or s.midia = _midia)
      AND (_pagamento IS NULL
        OR (_pagamento = '__nao_informado__' AND sp.sale_id IS NULL)
        OR (_pagamento = 'financiamento_obah' AND sp.tipo_pagamento = 'financiamento' AND sp.oba_credito)
        OR sp.tipo_pagamento = _pagamento)
  ), busca_ids as materialized (
    -- t_aef944a2 busca_ids (início): ids dos corretores da org cujo nome casa com _q.
    -- MATERIALIZED = a função roda 1 vez por consulta, nunca por venda (incidente t_c0541034).
    select public.vendas_busca_corretor_ids(_q) as ids
    -- t_aef944a2 busca_ids (fim)
  ), filtradas as (
    select b.*
    from base b
    where b.data_venda is not null
      and (_desde is null or b.data_venda >= _desde)
      and (_ate is null or b.data_venda <= _ate)
      and (
        nullif(trim(_q), '') is null
        or b.imovel_id ilike '%' || trim(_q) || '%'
        or b.codigo_interno ilike '%' || trim(_q) || '%'
        or b.corretor_captador ilike '%' || trim(_q) || '%'
        or b.corretor_vendedor ilike '%' || trim(_q) || '%'
        or exists (
          select 1 from public.sales se
          where se.id = b.id
            and concat_ws(' ', se.imovel_endereco, se.imovel_logradouro, se.imovel_bairro, se.imovel_cidade, se.imovel_cep)
                ilike '%' || trim(_q) || '%'
        )
        or exists (
          select 1
          from public.sale_parties sp
          where sp.sale_id = b.id
            and sp.nome ilike '%' || trim(_q) || '%'
        )
        -- t_aef944a2 nome do corretor (início): algum corretor da venda tem o nome buscado
        -- (mesma regra de public.sale_corretores, em linha, igual ao filtro _corretor_ids).
        -- O 1º exists não depende da venda: vira filtro único (sem nome casado, nada roda por venda).
        or (exists (select 1 from busca_ids bi where cardinality(bi.ids) > 0)
          and exists (
          select 1
          from public.sales sc
          cross join busca_ids bi
          where sc.id = b.id
            and (
              sc.corretor_captador_id = any(bi.ids)
              or sc.corretor_vendedor_id = any(bi.ids)
              or exists (
                select 1 from public.sale_commission_extras e
                where e.sale_id = sc.id and e.papel in ('corretor_captador', 'corretor_vendedor')
                  and e.user_id = any(bi.ids)
              )
              or (sc.corretor_id = any(bi.ids)
                and sc.corretor_captador_id is null and sc.corretor_vendedor_id is null
                and not exists (
                  select 1 from public.sale_commission_extras e
                  where e.sale_id = sc.id and e.papel in ('corretor_captador', 'corretor_vendedor')
                    and e.user_id is not null
                ))
            )
        ))
        -- t_aef944a2 nome do corretor (fim)
      )
  ), pagina as (
    select f.*, public.sale_corretores_ids(f.id) as corretores_ids
    from filtradas f
    order by data_venda desc, id
    limit least(greatest(coalesce(_page_size, 10), 1), 50)
    offset greatest(coalesce(_page, 0), 0) * least(greatest(coalesce(_page_size, 10), 1), 50)
  ), totais as (
    select
      count(*)::integer as total_count,
      coalesce(sum(coalesce(valor_negociado, 0)) filter (where status::text not in ('cancelada', 'arquivada')), 0) as total_valor
    from filtradas
  )
  select jsonb_build_object(
    'rows', coalesce(
      (select jsonb_agg(to_jsonb(p) order by p.data_venda desc, p.id) from pagina p),
      '[]'::jsonb
    ),
    'total_count', totais.total_count,
    'total_valor', totais.total_valor
  )
  from totais;
$function$;

CREATE OR REPLACE FUNCTION public.list_vendas_comerciais_paginadas_fila(_page integer DEFAULT 0, _page_size integer DEFAULT 10, _status text DEFAULT NULL::text, _statuses text[] DEFAULT NULL::text[], _desde date DEFAULT NULL::date, _ate date DEFAULT NULL::date, _q text DEFAULT NULL::text, _corretor_ids uuid[] DEFAULT NULL::uuid[], _midia text DEFAULT NULL::text, _pagamento text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH assinaturas AS (
    SELECT o.sale_id, max(o.data_assinatura) AS data_assinatura
    FROM public.occurrences o
    GROUP BY o.sale_id
  ), base AS (
    SELECT
      s.id,
      s.status,
      s.valor_negociado,
      s.imovel_id,
      s.codigo_interno,
      s.corretor_captador,
      s.corretor_vendedor,
      s.updated_at,
      s.created_at,
      s.corretor_id,
      s.modalidade,
      s.data_assinatura,
      s.midia,
      -- t_c15327e2: detalhe só quando a mídia é "Outro" (lista mostra "Outro — Feirão")
      CASE WHEN s.midia = 'Outro' THEN nullif(btrim(s.midia_outro_detalhe), '') END AS midia_outro_detalhe,
      sp.tipo_pagamento AS pagamento_tipo,
      sp.financiamento_banco AS pagamento_banco,
      sp.financiamento_correspondente AS pagamento_correspondente,
      sp.oba_credito AS pagamento_oba,
      CASE
        WHEN s.modalidade::text = 'lancamento' THEN
          coalesce(s.data_assinatura, (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date)
        ELSE coalesce(u.data_assinatura, a.data_assinatura, s.data_assinatura, (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date)
      END AS data_venda
    FROM public.sales s
    LEFT JOIN assinaturas a ON a.sale_id = s.id
    LEFT JOIN public.sale_payment sp ON sp.sale_id = s.id
    LEFT JOIN LATERAL (
      SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date AS data_assinatura
      FROM public.sale_status_history h
      WHERE h.sale_id = s.id
        AND h.para::text = 'contrato_assinado'
    ) u ON true
    WHERE (_status IS NULL OR s.status::text = _status)
      AND (_statuses IS NULL OR s.status::text = ANY(_statuses))
      and (_corretor_ids is null
        -- t_c0541034: mesma regra de public.sale_corretores, em linha (1 leitura por venda, não 1 chamada por venda x pessoa)
        or s.corretor_captador_id = any(_corretor_ids)
        or s.corretor_vendedor_id = any(_corretor_ids)
        or exists (
          select 1 from public.sale_commission_extras e
          where e.sale_id = s.id and e.papel in ('corretor_captador', 'corretor_vendedor')
            and e.user_id = any(_corretor_ids)
        )
        or (s.corretor_id = any(_corretor_ids)
          and s.corretor_captador_id is null and s.corretor_vendedor_id is null
          and not exists (
            select 1 from public.sale_commission_extras e
            where e.sale_id = s.id and e.papel in ('corretor_captador', 'corretor_vendedor')
              and e.user_id is not null
          )))
      AND (_midia IS NULL
        OR (_midia = '__sem_midia__' AND s.midia IS NULL)
        OR s.midia = _midia)
      AND (_pagamento IS NULL
        OR (_pagamento = '__nao_informado__' AND sp.sale_id IS NULL)
        OR (_pagamento = 'financiamento_obah' AND sp.tipo_pagamento = 'financiamento' AND sp.oba_credito)
        OR sp.tipo_pagamento = _pagamento)
  ), busca_ids as materialized (
    -- t_aef944a2 busca_ids (início): ids dos corretores da org cujo nome casa com _q.
    -- MATERIALIZED = a função roda 1 vez por consulta, nunca por venda (incidente t_c0541034).
    select public.vendas_busca_corretor_ids(_q) as ids
    -- t_aef944a2 busca_ids (fim)
  ), filtradas AS (
    SELECT b.*
    FROM base b
    WHERE b.data_venda IS NOT NULL
      AND (_desde IS NULL OR b.data_venda >= _desde)
      AND (_ate IS NULL OR b.data_venda <= _ate)
      AND (
        nullif(trim(_q), '') IS NULL
        OR b.imovel_id ILIKE '%' || trim(_q) || '%'
        OR b.codigo_interno ILIKE '%' || trim(_q) || '%'
        OR b.corretor_captador ILIKE '%' || trim(_q) || '%'
        OR b.corretor_vendedor ILIKE '%' || trim(_q) || '%'
        OR exists (
          select 1 from public.sales se
          where se.id = b.id
            and concat_ws(' ', se.imovel_endereco, se.imovel_logradouro, se.imovel_bairro, se.imovel_cidade, se.imovel_cep)
                ILIKE '%' || trim(_q) || '%'
        )
        OR EXISTS (
          SELECT 1
          FROM public.sale_parties sp
          WHERE sp.sale_id = b.id
            AND sp.nome ILIKE '%' || trim(_q) || '%'
        )
        -- t_aef944a2 nome do corretor (início): algum corretor da venda tem o nome buscado
        -- (mesma regra de public.sale_corretores, em linha, igual ao filtro _corretor_ids).
        -- O 1º exists não depende da venda: vira filtro único (sem nome casado, nada roda por venda).
        or (exists (select 1 from busca_ids bi where cardinality(bi.ids) > 0)
          and exists (
          select 1
          from public.sales sc
          cross join busca_ids bi
          where sc.id = b.id
            and (
              sc.corretor_captador_id = any(bi.ids)
              or sc.corretor_vendedor_id = any(bi.ids)
              or exists (
                select 1 from public.sale_commission_extras e
                where e.sale_id = sc.id and e.papel in ('corretor_captador', 'corretor_vendedor')
                  and e.user_id = any(bi.ids)
              )
              or (sc.corretor_id = any(bi.ids)
                and sc.corretor_captador_id is null and sc.corretor_vendedor_id is null
                and not exists (
                  select 1 from public.sale_commission_extras e
                  where e.sale_id = sc.id and e.papel in ('corretor_captador', 'corretor_vendedor')
                    and e.user_id is not null
                ))
            )
        ))
        -- t_aef944a2 nome do corretor (fim)
      )
      AND (
        (
          b.status::text IN ('rascunho', 'devolvida_ajuste', 'contrato_conferencia_corretor')
          AND is_sale_responsavel(auth.uid(), b.id)
        )
        OR (
          b.status::text IN (
            'enviada_revisao', 'contrato_conferencia_gestor', 'contrato_ok_corretor',
            'aguardando_assinatura', 'contrato_assinado', 'ocorrencia_pendente',
            'ocorrencia_devolvida_gestor'
          )
          AND has_any_role(auth.uid(), ARRAY['gestor', 'team_leader']::app_role[])
          AND (is_lead_of_sale_responsavel(auth.uid(), b.id) OR is_sale_responsavel(auth.uid(), b.id))
        )
        OR (
          b.status::text IN ('aprovada_gestor', 'enviada_juridico', 'em_elaboracao_contrato')
          AND has_role(auth.uid(), 'juridico'::app_role)
        )
        OR (
          b.status::text = 'ocorrencia_analise_financeiro'
          AND has_role(auth.uid(), 'financeiro'::app_role)
        )
      )
  ), pagina AS (
    SELECT f.*, public.sale_corretores_ids(f.id) AS corretores_ids
    FROM filtradas f
    ORDER BY data_venda DESC, id
    LIMIT least(greatest(coalesce(_page_size, 10), 1), 50)
    OFFSET greatest(coalesce(_page, 0), 0) * least(greatest(coalesce(_page_size, 10), 1), 50)
  ), totais AS (
    SELECT count(*)::integer AS total_count, coalesce(sum(coalesce(valor_negociado, 0)) FILTER (WHERE status::text NOT IN ('cancelada', 'arquivada')), 0) AS total_valor
    FROM filtradas
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.data_venda DESC, p.id) FROM pagina p), '[]'::jsonb),
    'total_count', totais.total_count,
    'total_valor', totais.total_valor
  )
  FROM totais;
$function$;

COMMIT;
