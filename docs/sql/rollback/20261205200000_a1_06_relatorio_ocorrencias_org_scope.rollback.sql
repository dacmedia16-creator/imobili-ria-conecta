-- ROLLBACK da migration 20261205200000_a1_06_relatorio_ocorrencias_org_scope.sql (A1-06, t_755ad74c).
-- Conteúdo: DDL VIGENTE em produção (xvvymgurpchhlmbpjbgc) em 05/12/2026, via pg_get_functiondef, VERBATIM,
-- das duas funções do escopo. Antes de usar, conferir que o md5(pg_get_functiondef) de produção na época da
-- aplicação ainda era: relatorio 54b6f83a169c230d8f9734a1d0f21fcb (antes da migration).
-- ATENÇÃO: reverter REABRE o vazamento entre imobiliárias do relatório. Usar só se o relatório quebrar.
-- A imprimir_ocorrencias_concluidas(uuid[]) não é alterada pela migration; o DDL dela está aqui só como
-- referência/garantia (CREATE OR REPLACE idêntico ao vigente). CREATE OR REPLACE preserva dono e ACL.
-- Se a versão foi registrada em supabase_migrations.schema_migrations, remover na MESMA transação:
--   DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261205200000';

CREATE OR REPLACE FUNCTION public.relatorio_ocorrencias_concluidas()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  resultado jsonb;
BEGIN
  IF caller_id IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = caller_id AND p.ativo IS TRUE
    )
    OR NOT public.has_any_role(caller_id, ARRAY['corretor','gestor','team_leader','financeiro','admin','super_admin','juridico','lancamento']::public.app_role[])
  THEN
    RAISE EXCEPTION 'Acesso não autorizado ao relatório de ocorrências concluídas'
      USING ERRCODE = '42501';
  END IF;

  WITH concluidas AS MATERIALIZED (
    SELECT
      o.id,
      o.sale_id,
      CASE WHEN o.valor_comissao IS NULL THEN NULL
        ELSE GREATEST(o.valor_comissao - COALESCE(px.valor, 0), 0)
      END AS valor_comissao,
      COALESCE(
        CASE WHEN s.modalidade::text = 'lancamento' THEN s.data_assinatura END,
        (SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date
           FROM public.sale_status_history h
          WHERE h.sale_id = o.sale_id AND h.para::text = 'contrato_assinado'),
        o.data_assinatura
      ) AS data_assinatura
    FROM public.occurrences o
    JOIN public.sales s ON s.id = o.sale_id
    LEFT JOIN LATERAL (
      SELECT
        COALESCE((SELECT sum(COALESCE(op.valor, 0)) FROM public.occurrence_partners op WHERE op.occurrence_id = o.id), 0)
        + COALESCE((SELECT sum(COALESCE(oc.valor, 0)) FROM public.occurrence_commissions oc
                     WHERE oc.occurrence_id = o.id AND oc.sem_cadastro_confirmado), 0) AS valor
    ) px ON true
    WHERE o.status = 'concluida'
      AND s.status::text NOT IN ('cancelada', 'arquivada')
  ), participantes AS MATERIALIZED (
    -- Uma ocorrência pode citar corretores diferentes do responsável pela venda.
    -- DISTINCT por ocorrência/pessoa evita duplicar o mesmo filtro quando a pessoa
    -- recebe por mais de um papel ou lado da operação.
    SELECT oc.occurrence_id, oc.user_id, max(oc.nome) AS nome
    FROM public.occurrence_commissions oc
    WHERE oc.user_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM concluidas o WHERE o.id = oc.occurrence_id)
    GROUP BY oc.occurrence_id, oc.user_id
  ), vendas AS MATERIALIZED (
    SELECT s.id, s.codigo_interno, s.imovel_id, s.corretor_id
    FROM public.sales s
    WHERE EXISTS (SELECT 1 FROM concluidas o WHERE o.sale_id = s.id)
  ), pessoas AS (
    SELECT p.id, p.nome
    FROM public.profiles p
    WHERE EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = p.id
        AND ur.role = ANY (ARRAY[
          'corretor', 'gestor', 'team_leader', 'lancamento'
        ]::public.app_role[])
    )
    OR EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.membro_id = p.id)
    OR EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = p.id)
    OR EXISTS (SELECT 1 FROM public.team_co_leaders cl WHERE cl.user_id = p.id)
    OR EXISTS (SELECT 1 FROM vendas s WHERE s.corretor_id = p.id)
    OR EXISTS (SELECT 1 FROM participantes pc WHERE pc.user_id = p.id)
  ), equipes AS (
    SELECT t.id, t.nome, t.parent_team_id, t.lider_id FROM public.teams t
  ), membros AS (
    SELECT DISTINCT tm.membro_id, tm.team_id FROM public.team_members tm
  ), auxiliares AS (
    SELECT DISTINCT cl.user_id, cl.team_id FROM public.team_co_leaders cl
  )
  SELECT pg_catalog.jsonb_build_object(
    'occs', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o) ORDER BY o.id) FROM concluidas o), '[]'::jsonb),
    'sales', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) ORDER BY s.id) FROM vendas s), '[]'::jsonb),
    'participants', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(pc) ORDER BY pc.occurrence_id, pc.user_id) FROM participantes pc), '[]'::jsonb),
    'profiles', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) ORDER BY p.id) FROM pessoas p), '[]'::jsonb),
    'teams', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY t.id) FROM equipes t), '[]'::jsonb),
    'members', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(tm) ORDER BY tm.membro_id, tm.team_id) FROM membros tm), '[]'::jsonb),
    'coLeaders', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(cl) ORDER BY cl.user_id, cl.team_id) FROM auxiliares cl), '[]'::jsonb)
  ) INTO resultado;

  RETURN resultado;
END;
$function$;

CREATE OR REPLACE FUNCTION public.imprimir_ocorrencias_concluidas(p_sale_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  caller_org uuid := public.current_org_id();
  result jsonb;
BEGIN
  IF caller_id IS NULL OR caller_org IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = caller_id AND p.ativo IS TRUE)
    OR NOT public.has_any_role(caller_id, ARRAY['gestor','team_leader']::public.app_role[]) THEN
    RAISE EXCEPTION 'Acesso não autorizado à impressão de ocorrências concluídas' USING ERRCODE = '42501';
  END IF;
  IF p_sale_ids IS NULL OR cardinality(p_sale_ids) < 1 OR cardinality(p_sale_ids) > 50
    OR array_position(p_sale_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Selecione entre 1 e 50 ocorrências' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT id) FROM unnest(p_sale_ids) AS ids(id)) <> cardinality(p_sale_ids) THEN
    RAISE EXCEPTION 'Seleção contém ocorrências repetidas' USING ERRCODE = '22023';
  END IF;

  -- Falha fechada: uma venda fora da agência ou da visibilidade do chamador recusa o lote inteiro.
  IF EXISTS (
    SELECT 1 FROM unnest(p_sale_ids) AS ids(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.sales s
      WHERE s.id = ids.id
        AND s.organization_id = caller_org
        AND (public.can_view_sale(caller_id, s.id)
          OR public.can_read_principal_sale_as_co_leader(s.id))
    )
  ) THEN
    RAISE EXCEPTION 'Acesso não autorizado à impressão de ocorrências concluídas' USING ERRCODE = '42501';
  END IF;

  -- Só vendas com ocorrência concluída; dados relacionados não atravessam outras vendas.
  WITH selecionadas AS (
    SELECT ids.id AS sale_id, ids.ord
    FROM unnest(p_sale_ids) WITH ORDINALITY AS ids(id, ord)
  ), documentos AS (
    SELECT sel.ord, pg_catalog.jsonb_build_object(
      'sale', pg_catalog.jsonb_build_object(
        'id', s.id, 'modalidade', s.modalidade, 'imovel_id', s.imovel_id,
        'codigo_interno', s.codigo_interno, 'valor_anunciado', s.valor_anunciado,
        'valor_negociado', s.valor_negociado, 'percentual_comissao', s.percentual_comissao,
        'valor_total_comissao', s.valor_total_comissao, 'percentual_remax', s.percentual_remax,
        'valor_remax', s.valor_remax, 'parceria_observacoes', s.parceria_observacoes),
      'occ', pg_catalog.jsonb_build_object(
        'id', o.id, 'sale_id', o.sale_id, 'status', o.status,
        'tempo_venda_dias', o.tempo_venda_dias,
        'data_assinatura', COALESCE(public.data_assinatura_oficial(s.id), o.data_assinatura),
        'nota_fiscal_obrigatoria', o.nota_fiscal_obrigatoria, 'midia', o.midia,
        'valor_anunciado', o.valor_anunciado, 'valor_negociado', o.valor_negociado,
        'percentual_comissao', o.percentual_comissao, 'valor_comissao', o.valor_comissao,
        'premio_valor', o.premio_valor, 'financiamento', o.financiamento,
        'financiamento_valor', o.financiamento_valor, 'financiamento_banco', o.financiamento_banco,
        'financiamento_correspondente', o.financiamento_correspondente,
        'financiamento_previsao', o.financiamento_previsao, 'oba_credito', o.oba_credito,
        'prev_recebimento_valor', o.prev_recebimento_valor,
        'prev_recebimento_data', o.prev_recebimento_data,
        'prev_recebimento_forma', o.prev_recebimento_forma,
        'prev_recebimento2_valor', o.prev_recebimento2_valor,
        'prev_recebimento2_data', o.prev_recebimento2_data,
        'prev_recebimento2_forma', o.prev_recebimento2_forma,
        'prev_recebimento3_valor', o.prev_recebimento3_valor,
        'prev_recebimento3_data', o.prev_recebimento3_data,
        'prev_recebimento3_forma', o.prev_recebimento3_forma,
        'observacoes', o.observacoes),
      'parties', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'sale_id', p.sale_id, 'papel', p.papel, 'nome', p.nome,
        'razao_social', p.razao_social, 'cpf_cnpj', p.cpf_cnpj, 'cnpj', p.cnpj,
        'email', p.email, 'rg', p.rg, 'telefone', p.telefone, 'endereco', p.endereco
      ) ORDER BY p.papel, p.id) FROM public.sale_parties p
        WHERE p.sale_id = s.id AND p.organization_id = caller_org), '[]'::jsonb),
      'commissions', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'occurrence_id', c.occurrence_id, 'papel', c.papel,
        'nome', c.nome, 'percentual', c.percentual, 'valor', c.valor,
        'managed_by_sale', c.managed_by_sale, 'sale_commission_extra_id', c.sale_commission_extra_id
      ) ORDER BY c.created_at, c.id) FROM public.occurrence_commissions c
        WHERE c.occurrence_id = o.id AND c.organization_id = caller_org), '[]'::jsonb),
      'partners', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'occurrence_id', p.occurrence_id, 'tipo', p.tipo, 'nome', p.nome,
        'cpf_cnpj', p.cpf_cnpj, 'percentual', p.percentual, 'valor', p.valor,
        'banco', p.banco, 'agencia', p.agencia, 'conta', p.conta
      ) ORDER BY p.created_at, p.id) FROM public.occurrence_partners p
        WHERE p.occurrence_id = o.id AND p.organization_id = caller_org), '[]'::jsonb),
      'distribuicao', public.calcular_distribuicao_venda(s.id)
    ) AS document
    FROM selecionadas sel
    JOIN public.sales s ON s.id = sel.sale_id AND s.organization_id = caller_org
    JOIN public.occurrences o ON o.sale_id = s.id AND o.status = 'concluida'
      AND o.organization_id = caller_org
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(document ORDER BY ord), '[]'::jsonb)
  INTO result FROM documentos;

  IF pg_catalog.jsonb_array_length(result) <> cardinality(p_sale_ids) THEN
    RAISE EXCEPTION 'Uma ou mais ocorrências selecionadas não estão concluídas' USING ERRCODE = '22023';
  END IF;
  RETURN result;
END;
$function$;
