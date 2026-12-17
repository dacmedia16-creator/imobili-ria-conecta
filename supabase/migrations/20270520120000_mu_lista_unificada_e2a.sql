-- E2a (t_0df6c0bd, spec t_84eebb81 §4 D3–D6, §5 E2a, §7): RPC da lista unificada de Vendas + índice + regra "papel por imobiliária".
-- SÓ BANCO, sem tela (a tela é a E2b). DESLIGADA: quem não tem a chave ligada (ou tem 1 só imobiliária) recebe EXATAMENTE o conjunto da lista de hoje.
--
-- 1) mu_orgs_visiveis passa a exigir PELO MENOS 1 PAPEL em user_roles na imobiliária (além de vínculo ativo, imobiliária ativa e perfil ativo),
--    sempre mantendo a imobiliária da sessão. Vínculo sem papel em B = nada de B (lista, filtro, avisos da E4a). Um lugar só: a E1b (sales) e a
--    E4a (notifications) herdam. Não toca has_role / has_any_role / mt_ctx_org / current_org_id.
-- 2) Índice sales (organization_id, updated_at DESC, id) para a leitura por imobiliária em ordem keyset.
-- 3) vendas_lista_unificada(_cursor, _filtros, _org): SECURITY DEFINER, repete o predicado de leitura da E1b POR IMOBILIÁRIA DA VENDA
--    (mu_orgs_visiveis + mu_vendas_visiveis_ids / juridico_certidao / coleader + próprio ativo + restritivas fotógrafo/locação).
--    A função roda como dono (sem RLS), por isso o predicado é reaplicado aqui; as RLS da tabela continuam valendo para quem lê sales direto.
BEGIN;

-- ============ 1. Papel por imobiliária em mu_orgs_visiveis (menor mudança: 1 condição a mais) ============
CREATE OR REPLACE FUNCTION public.mu_orgs_visiveis(_area text)
 RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ctx uuid := public.current_org_id(); _orgs uuid[];
BEGIN
  IF _area IS DISTINCT FROM 'vendas' OR _uid IS NULL OR public.mt_pc_context_org() IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.mu_lista_unificada l WHERE l.user_id = _uid AND l.area = _area AND l.ligada) THEN
    RETURN CASE WHEN _ctx IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[_ctx] END;
  END IF;
  SELECT coalesce(array_agg(m.organization_id ORDER BY m.organization_id), ARRAY[]::uuid[]) INTO _orgs
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
   WHERE m.user_id = _uid AND m.ativo
     AND (m.organization_id = _ctx   -- a da sessão fica sempre, como hoje
          OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.organization_id = m.organization_id));  -- E2a: sem papel em B = nada de B
  IF cardinality(_orgs) < 2 THEN
    RETURN CASE WHEN _ctx IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[_ctx] END;
  END IF;
  RETURN _orgs;
END $function$;
REVOKE ALL ON FUNCTION public.mu_orgs_visiveis(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_orgs_visiveis(text) TO authenticated, service_role;

-- ============ 2. Índice ============
-- Não existia equivalente (só idx_sales_org_status e outros por corretor/status). CREATE INDEX comum trava ESCRITA em sales enquanto constrói;
-- CONCURRENTLY não roda em migration transacional. Tamanho/lock: ver nota no PR (tabela pequena em produção hoje).
CREATE INDEX IF NOT EXISTS idx_sales_org_updated_id ON public.sales (organization_id, updated_at DESC, id);

-- ============ 3. Auxiliares internos (sem GRANT: só a RPC, que roda como dono, chama) ============
-- Data da venda da lista (mesma regra da lista de hoje: lançamento = assinatura ou criação; padrão = histórico "contrato_assinado", ocorrência, assinatura, criação).
CREATE OR REPLACE FUNCTION public.mu_data_venda(_sale_id uuid)
 RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT CASE WHEN s.modalidade::text = 'lancamento'
    THEN coalesce(s.data_assinatura, (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date)
    ELSE coalesce(
      (SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date FROM public.sale_status_history h
        WHERE h.sale_id = s.id AND h.para::text = 'contrato_assinado'),
      (SELECT max(o.data_assinatura) FROM public.occurrences o WHERE o.sale_id = s.id),
      s.data_assinatura,
      (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date) END
  FROM public.sales s WHERE s.id = _sale_id
$function$;
REVOKE ALL ON FUNCTION public.mu_data_venda(uuid) FROM PUBLIC, anon, authenticated;

-- Líder do corretor NA IMOBILIÁRIA DA VENDA (mesma regra da tela: equipe de que é membro; senão a que lidera; senão a que co-lidera).
CREATE OR REPLACE FUNCTION public.mu_lider_do_corretor(_org uuid, _corretor uuid)
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT x.lider_id FROM (
    SELECT 1 AS ord, t.id, t.lider_id FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
     WHERE tm.membro_id = _corretor AND t.organization_id = _org
    UNION ALL
    SELECT 2, t.id, t.lider_id FROM public.teams t WHERE t.lider_id = _corretor AND t.organization_id = _org
    UNION ALL
    SELECT 3, t.id, t.lider_id FROM public.team_co_leaders cl JOIN public.teams t ON t.id = cl.team_id
     WHERE cl.user_id = _corretor AND t.organization_id = _org
  ) x ORDER BY x.ord, x.id LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.mu_lider_do_corretor(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============ 4. A RPC ============
-- _cursor: NULL (1ª página) ou {"updated_at": "...", "id": "..."} (campo proximo_cursor da página anterior).
-- _filtros (jsonb, todos opcionais): status, statuses[], desde, ate (data da venda), q, corretor_ids[], lider_id, midia, pagamento,
--   so_minha_vez (bool), limite (1..50, padrão 50), contar (bool; o total vem sempre na 1ª página, nas demais só com contar=true).
-- _org: filtro "Imobiliária" (só vale se estiver entre as visíveis; senão a lista vem vazia).
CREATE OR REPLACE FUNCTION public.vendas_lista_unificada(_cursor jsonb DEFAULT NULL, _filtros jsonb DEFAULT NULL, _org uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  _uid uuid := auth.uid(); _ini timestamptz := clock_timestamp(); _req uuid := gen_random_uuid();
  _f jsonb := coalesce(_filtros, '{}'::jsonb);
  _limite int := least(greatest(coalesce(nullif(_f->>'limite', '')::int, 50), 1), 50);
  _status text := nullif(_f->>'status', '');
  _statuses text[] := CASE WHEN jsonb_typeof(_f->'statuses') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(_f->'statuses')) END;
  _desde date := nullif(_f->>'desde', '')::date;
  _ate date := nullif(_f->>'ate', '')::date;
  _q text := nullif(trim(coalesce(_f->>'q', '')), '');
  _corr uuid[] := CASE WHEN jsonb_typeof(_f->'corretor_ids') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(_f->'corretor_ids')::uuid) END;
  _lider uuid := nullif(_f->>'lider_id', '')::uuid;
  _midia text := nullif(_f->>'midia', '');
  _pag text := nullif(_f->>'pagamento', '');
  _vez boolean := coalesce((_f->>'so_minha_vez')::boolean, false);
  _c0 jsonb := nullif(_cursor, 'null'::jsonb);   -- cursor JSON null = 1ª página
  _contar boolean := _c0 IS NULL OR coalesce((_f->>'contar')::boolean, false);
  _cu timestamptz := nullif(_c0->>'updated_at', '')::timestamptz;
  _ci uuid := nullif(_c0->>'id', '')::uuid;
  _orgs uuid[]; _busca uuid[] := ARRAY[]::uuid[]; _rows jsonb; _total integer; _valor numeric; _mais boolean; _base text; _res jsonb;
BEGIN
  IF _uid IS NULL OR current_setting('role', true) IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
  END IF;
  IF _c0 IS NOT NULL AND (_cu IS NULL OR _ci IS NULL) THEN
    RAISE EXCEPTION 'Cursor inválido' USING ERRCODE = '22023';
  END IF;
  _orgs := public.mu_orgs_visiveis('vendas');
  IF _q IS NOT NULL AND length(_q) >= 2 THEN   -- busca por nome de corretor, nas imobiliárias visíveis
    SELECT coalesce(array_agg(p.id), ARRAY[]::uuid[]) INTO _busca FROM public.profiles p
     WHERE p.nome ILIKE '%' || _q || '%'
       AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = p.id AND m.ativo AND m.organization_id = ANY (_orgs));
  END IF;

  -- Base (sem cursor, sem limite): usada pelo total e pela página. $1 uid, $2 orgs, $3 org, $4 status, $5 statuses, $6 desde, $7 ate,
  -- $8 q, $9 corretores, $10 líder, $11 mídia, $12 pagamento, $13 só minha vez, $14 ids da busca por nome.
  _base := $q$
    WITH ctx AS (
      SELECT x.org,
        coalesce(public.mu_ativo_na_org(x.org), false) AS ativo,
        coalesce(public.mu_papel_na_org(x.org, ARRAY['financeiro','admin','super_admin']::public.app_role[]), false) AS amplo,
        coalesce(public.mu_papel_na_org(x.org, ARRAY['gestor','team_leader']::public.app_role[]), false) AS lider,
        coalesce(public.mu_papel_na_org(x.org, ARRAY['juridico']::public.app_role[]), false) AS juridico,
        coalesce(public.mu_papel_na_org(x.org, ARRAY['financeiro']::public.app_role[]), false) AS financeiro
      FROM unnest($2) x(org) WHERE $3 IS NULL OR x.org = $3
    ), liderados AS (   -- = is_lead_of($1, membro) em cada imobiliária (mesma conta da E1b)
      SELECT DISTINCT c.org, tm.membro_id
      FROM ctx c
      JOIN public.teams t ON t.organization_id = c.org
      JOIN public.team_members tm ON tm.team_id = t.id
      LEFT JOIN public.teams pt ON pt.id = t.parent_team_id
      WHERE c.lider
        AND (t.lider_id = $1 OR pt.lider_id = $1
          OR EXISTS (SELECT 1 FROM public.team_co_leaders cl WHERE cl.team_id = t.id AND cl.user_id = $1)
          OR (pt.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.team_co_leaders cl WHERE cl.team_id = pt.id AND cl.user_id = $1)))
        AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = tm.membro_id AND m.ativo AND m.organization_id = c.org)
    )
    SELECT s.id, s.organization_id, s.updated_at, s.status, s.valor_negociado
    FROM ctx c
    JOIN public.sales s ON s.organization_id = c.org
    WHERE
      -- leitura: o mesmo predicado da E1b (políticas de sales) + restritivas fotógrafo/locação
      (s.id IN (SELECT public.mu_vendas_visiveis_ids())
        OR ($1 IN (s.corretor_id, s.corretor_captador_id, s.corretor_vendedor_id) AND c.ativo)
        OR s.id IN (SELECT public.mu_vendas_juridico_certidao_ids())
        OR s.id IN (SELECT public.mu_vendas_coleader_leitura_ids()))
      AND NOT (SELECT public.eh_so_fotografo($1)) AND NOT (SELECT public.eh_so_locacao($1))
      -- filtros (os mesmos da lista de hoje)
      AND ($4 IS NULL OR s.status::text = $4)
      AND ($5 IS NULL OR s.status::text = ANY ($5))
      AND ($9 IS NULL OR EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE cc = ANY ($9)))
      AND ($10 IS NULL OR EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE public.mu_lider_do_corretor(s.organization_id, cc) = $10))
      AND ($11 IS NULL OR ($11 = '__sem_midia__' AND s.midia IS NULL) OR s.midia = $11)
      AND ($12 IS NULL
        OR ($12 = '__nao_informado__' AND NOT EXISTS (SELECT 1 FROM public.sale_payment p WHERE p.sale_id = s.id))
        OR EXISTS (SELECT 1 FROM public.sale_payment p WHERE p.sale_id = s.id
                    AND (($12 = 'financiamento_obah' AND p.tipo_pagamento = 'financiamento' AND p.oba_credito) OR p.tipo_pagamento = $12)))
      AND (CASE WHEN $6 IS NULL AND $7 IS NULL THEN true
                ELSE (($6 IS NULL OR public.mu_data_venda(s.id) >= $6) AND ($7 IS NULL OR public.mu_data_venda(s.id) <= $7)) END)
      AND ($8 IS NULL
        OR s.imovel_id ILIKE '%' || $8 || '%' OR s.codigo_interno ILIKE '%' || $8 || '%'
        OR s.corretor_captador ILIKE '%' || $8 || '%' OR s.corretor_vendedor ILIKE '%' || $8 || '%'
        OR concat_ws(' ', s.imovel_endereco, s.imovel_logradouro, s.imovel_bairro, s.imovel_cidade, s.imovel_cep) ILIKE '%' || $8 || '%'
        OR EXISTS (SELECT 1 FROM public.sale_parties sp WHERE sp.sale_id = s.id AND sp.nome ILIKE '%' || $8 || '%')
        OR (cardinality($14) > 0 AND EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE cc = ANY ($14))))
      -- "Sua vez": mesma regra da fila de hoje, com o papel conferido na imobiliária DA VENDA
      AND (NOT $13 OR (
        (s.status::text IN ('rascunho','devolvida_ajuste','contrato_conferencia_corretor')
          AND $1 IN (SELECT public.sale_responsaveis(s.id)))
        OR (s.status::text IN ('enviada_revisao','contrato_conferencia_gestor','contrato_ok_corretor','aguardando_assinatura',
                               'contrato_assinado','ocorrencia_pendente','ocorrencia_devolvida_gestor')
            AND c.lider
            AND ($1 IN (SELECT public.sale_responsaveis(s.id))
                 OR EXISTS (SELECT 1 FROM liderados l WHERE l.org = s.organization_id
                             AND l.membro_id IN (SELECT public.sale_responsaveis(s.id)))))
        OR (s.status::text IN ('aprovada_gestor','enviada_juridico','em_elaboracao_contrato') AND c.juridico)
        OR (s.status::text = 'ocorrencia_analise_financeiro' AND c.financeiro)))
  $q$;

  -- Total (só na 1ª página ou com contar=true): somando as imobiliárias visíveis, ou só a filtrada.
  IF _contar THEN
    EXECUTE 'SELECT count(*)::int, coalesce(sum(coalesce(f.valor_negociado, 0)) FILTER (WHERE f.status::text NOT IN (''cancelada'', ''arquivada'')), 0) FROM (' || _base || ') f'
      INTO _total, _valor USING _uid, _orgs, _org, _status, _statuses, _desde, _ate, _q, _corr, _lider, _midia, _pag, _vez, _busca;
  END IF;

  -- Página keyset (updated_at DESC, id ASC): pede 1 a mais para saber se há próxima.
  EXECUTE $p$
    WITH pg AS (
      SELECT f.*, row_number() OVER (ORDER BY f.updated_at DESC, f.id) AS rn
      FROM (SELECT * FROM ($p$ || _base || $p$) b
             WHERE $15::timestamptz IS NULL OR b.updated_at < $15 OR (b.updated_at = $15 AND b.id > $16)
             ORDER BY b.updated_at DESC, b.id LIMIT $17 + 1) f
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'organization_id', s.organization_id, 'org_sigla', o.sigla, 'org_nome', o.nome,
        'status', s.status, 'valor_negociado', s.valor_negociado, 'imovel_id', s.imovel_id, 'codigo_interno', s.codigo_interno,
        'corretor_captador', s.corretor_captador, 'corretor_vendedor', s.corretor_vendedor,
        'updated_at', s.updated_at, 'created_at', s.created_at, 'corretor_id', s.corretor_id, 'modalidade', s.modalidade,
        'data_assinatura', s.data_assinatura, 'midia', s.midia,
        'midia_outro_detalhe', CASE WHEN s.midia = 'Outro' THEN nullif(btrim(s.midia_outro_detalhe), '') END,
        'pagamento_tipo', sp.tipo_pagamento, 'pagamento_banco', sp.financiamento_banco,
        'pagamento_correspondente', sp.financiamento_correspondente, 'pagamento_oba', sp.oba_credito,
        'data_venda', public.mu_data_venda(s.id),
        'desde_etapa', coalesce((SELECT max(h.created_at) FROM public.sale_status_history h WHERE h.sale_id = s.id), s.created_at),
        'assinada_historico', EXISTS (SELECT 1 FROM public.sale_status_history h WHERE h.sale_id = s.id AND h.para::text = 'contrato_assinado'),
        'corretores_ids', (SELECT coalesce(jsonb_agg(c ORDER BY c), '[]'::jsonb) FROM public.sale_corretores(s.id) c),
        'corretores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c, 'nome', pr.nome) ORDER BY pr.nome, c), '[]'::jsonb)
                         FROM public.sale_corretores(s.id) c LEFT JOIN public.profiles pr ON pr.id = c),
        'lideres', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'nome', pl.nome) ORDER BY pl.nome, l.id), '[]'::jsonb)
                      FROM (SELECT DISTINCT public.mu_lider_do_corretor(s.organization_id, c) AS id FROM public.sale_corretores(s.id) c) l
                      LEFT JOIN public.profiles pl ON pl.id = l.id WHERE l.id IS NOT NULL)
      ) ORDER BY pg.updated_at DESC, pg.id) FILTER (WHERE pg.rn <= $17), '[]'::jsonb),
      bool_or(pg.rn > $17)
    FROM pg
    JOIN public.sales s ON s.id = pg.id
    JOIN public.organizations o ON o.id = s.organization_id
    LEFT JOIN public.sale_payment sp ON sp.sale_id = s.id
  $p$ INTO _rows, _mais USING _uid, _orgs, _org, _status, _statuses, _desde, _ate, _q, _corr, _lider, _midia, _pag, _vez, _busca, _cu, _ci, _limite;

  _res := jsonb_build_object(
    'rows', _rows,
    'tem_mais', coalesce(_mais, false),
    'proximo_cursor', CASE WHEN coalesce(_mais, false) AND jsonb_array_length(_rows) > 0
                           THEN jsonb_build_object('updated_at', _rows->-1->'updated_at', 'id', _rows->-1->'id') END,
    'total_count', _total, 'total_valor', _valor);
  -- log estruturado: sem dado pessoal (só contagens, ids de requisição e de imobiliária filtrada)
  RAISE LOG '%', jsonb_build_object('op', 'vendas_lista_unificada', 'req', _req, 'org_filtro', _org, 'orgs', cardinality(_orgs),
    'linhas', jsonb_array_length(_rows), 'total', _total, 'resultado', 'ok', 'ms', round(extract(epoch FROM clock_timestamp() - _ini) * 1000)::int)::text;
  RETURN _res;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG '%', jsonb_build_object('op', 'vendas_lista_unificada', 'req', _req, 'org_filtro', _org, 'resultado', 'erro', 'sqlstate', SQLSTATE,
    'ms', round(extract(epoch FROM clock_timestamp() - _ini) * 1000)::int)::text;
  RAISE;
END $function$;
REVOKE ALL ON FUNCTION public.vendas_lista_unificada(jsonb, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vendas_lista_unificada(jsonb, jsonb, uuid) TO authenticated;
COMMENT ON FUNCTION public.vendas_lista_unificada(jsonb, jsonb, uuid) IS
  'E2a (t_0df6c0bd): lista de Vendas unificada por imobiliária (chave mu_lista_unificada). Keyset updated_at DESC, id; 50 por página; papel conferido na imobiliária da venda.';

COMMIT;
