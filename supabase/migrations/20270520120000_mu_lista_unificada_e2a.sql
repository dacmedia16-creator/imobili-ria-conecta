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
--   so_minha_vez (bool), limite (1..50, padrão 50),
--   contar (bool; o total só é calculado quando pedido) e teto_contagem (1..1000, padrão 1000): a contagem para no teto
--   e devolve total_limitado=true ("mais de 1000"); total_valor só vem quando o total não foi limitado.
-- _org: filtro "Imobiliária" (só vale se estiver entre as visíveis; senão a lista vem vazia).
-- Desempenho: papéis por imobiliária calculados UMA vez (sessão: mu_papel_na_org / mu_ativo_na_org, como a E1b; demais imobiliárias da chave:
--   user_roles lido em bloco, equivalente a mu_tem_papel_na_org, pois mu_orgs_visiveis já garante vínculo, imobiliária e perfil ativos);
--   a página é montada por imobiliária (LATERAL no índice novo, no máximo limite+1 linhas por imobiliária) e só então ordenada.
CREATE OR REPLACE FUNCTION public.vendas_lista_unificada(_cursor jsonb DEFAULT NULL, _filtros jsonb DEFAULT NULL, _org uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  _uid uuid := auth.uid(); _ini timestamptz := clock_timestamp(); _req uuid := gen_random_uuid();
  _f jsonb := coalesce(_filtros, '{}'::jsonb);
  _limite int := least(greatest(coalesce(nullif(_f->>'limite', '')::int, 50), 1), 50);
  _teto int := least(greatest(coalesce(nullif(_f->>'teto_contagem', '')::int, 1000), 1), 1000);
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
  _contar boolean := coalesce((_f->>'contar')::boolean, false);
  _cu timestamptz := nullif(_c0->>'updated_at', '')::timestamptz;
  _ci uuid := nullif(_c0->>'id', '')::uuid;
  _sess uuid := public.mt_ctx_org(true); _gate boolean := coalesce(public.mt_1b_gate(), false);
  _orgs uuid[]; _busca uuid[] := ARRAY[]::uuid[]; _rows jsonb; _total integer; _valor numeric; _limitado boolean := false; _mais boolean; _res jsonb;
  _ctx_org uuid[]; _ctx_ativo boolean[]; _ctx_amplo boolean[]; _ctx_lider boolean[]; _ctx_jur boolean[]; _ctx_fin boolean[];
  _coleader boolean; _bloq boolean; _pred text; _lat text;
BEGIN
  IF _uid IS NULL OR current_setting('role', true) IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
  END IF;
  IF _c0 IS NOT NULL AND (_cu IS NULL OR _ci IS NULL) THEN
    RAISE EXCEPTION 'Cursor inválido' USING ERRCODE = '22023';
  END IF;
  _orgs := public.mu_orgs_visiveis('vendas');
  _bloq := coalesce(public.eh_so_fotografo(_uid), false) OR coalesce(public.eh_so_locacao(_uid), false);   -- restritivas fotógrafo/locação
  IF _q IS NOT NULL AND length(_q) >= 2 THEN   -- busca por nome de corretor, nas imobiliárias visíveis
    SELECT coalesce(array_agg(p.id), ARRAY[]::uuid[]) INTO _busca FROM public.profiles p
     WHERE p.nome ILIKE '%' || _q || '%'
       AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = p.id AND m.ativo AND m.organization_id = ANY (_orgs));
  END IF;

  -- Papéis por imobiliária, uma vez só.
  SELECT array_agg(z.org ORDER BY z.org), array_agg(z.ativo ORDER BY z.org), array_agg(z.amplo ORDER BY z.org), array_agg(z.lider ORDER BY z.org),
         array_agg(z.jur ORDER BY z.org), array_agg(z.fin ORDER BY z.org)
    INTO _ctx_org, _ctx_ativo, _ctx_amplo, _ctx_lider, _ctx_jur, _ctx_fin
  FROM (
    SELECT x.org,
      CASE WHEN x.org = _sess THEN coalesce(public.mu_ativo_na_org(x.org), false) ELSE _gate END AS ativo,
      CASE WHEN x.org = _sess THEN coalesce(public.mu_papel_na_org(x.org, ARRAY['financeiro','admin','super_admin']::public.app_role[]), false)
           ELSE _gate AND coalesce(r.papeis && ARRAY['financeiro','admin','super_admin']::public.app_role[], false) END AS amplo,
      CASE WHEN x.org = _sess THEN coalesce(public.mu_papel_na_org(x.org, ARRAY['gestor','team_leader']::public.app_role[]), false)
           ELSE _gate AND coalesce(r.papeis && ARRAY['gestor','team_leader']::public.app_role[], false) END AS lider,
      CASE WHEN x.org = _sess THEN coalesce(public.mu_papel_na_org(x.org, ARRAY['juridico']::public.app_role[]), false)
           ELSE _gate AND coalesce(r.papeis && ARRAY['juridico']::public.app_role[], false) END AS jur,
      CASE WHEN x.org = _sess THEN coalesce(public.mu_papel_na_org(x.org, ARRAY['financeiro']::public.app_role[]), false)
           ELSE _gate AND coalesce(r.papeis && ARRAY['financeiro']::public.app_role[], false) END AS fin
    FROM unnest(_orgs) x(org)
    LEFT JOIN (SELECT ur.organization_id, array_agg(ur.role) AS papeis FROM public.user_roles ur
                WHERE ur.user_id = _uid AND ur.organization_id = ANY (_orgs) GROUP BY ur.organization_id) r ON r.organization_id = x.org
    WHERE _org IS NULL OR x.org = _org
  ) z;
  _coleader := _gate AND EXISTS (SELECT 1 FROM public.team_co_leaders cl WHERE cl.user_id = _uid);

  IF _bloq OR _ctx_org IS NULL THEN
    _rows := '[]'::jsonb; _mais := false; _total := CASE WHEN _contar THEN 0 END; _valor := CASE WHEN _contar THEN 0 END;
  ELSE
  -- Predicado (sem cursor, sem limite). $1 uid, $2 só_minha_vez, $3 status, $4 statuses, $5 desde, $6 ate, $7 q, $8 corretores, $9 líder,
  -- $10 mídia, $11 pagamento, $12 ids da busca por nome, $13 co-líder?; c.* = papéis da imobiliária da venda (ctx).
  _pred := $q$
      ( (c.ativo AND (c.amplo
           OR $1 IN (s.corretor_id, s.corretor_captador_id, s.corretor_vendedor_id, s.lider_captador_id, s.lider_vendedor_id)
           OR EXISTS (SELECT 1 FROM public.sale_commission_extras e WHERE e.sale_id = s.id AND e.user_id = $1)
           OR (c.lider AND (
                 s.corretor_id IN (SELECT l.membro_id FROM liderados l WHERE l.org = c.org)
              OR EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE cc IN (SELECT l.membro_id FROM liderados l WHERE l.org = c.org))))
           OR (c.jur AND s.status::text = ANY (ARRAY['aprovada_gestor','enviada_juridico','em_elaboracao_contrato',
                 'contrato_conferencia_gestor','contrato_conferencia_corretor','contrato_ok_corretor','aguardando_assinatura',
                 'contrato_assinado','ocorrencia_pendente','ocorrencia_analise_financeiro','ocorrencia_devolvida_gestor','ocorrencia_concluida']))
           OR (c.jur AND s.modalidade = 'padrao' AND EXISTS (SELECT 1 FROM public.sale_juridico_reached jr WHERE jr.sale_id = s.id)
               AND s.status::text IN ('enviada_revisao','devolvida_ajuste','aprovada_gestor','enviada_juridico','em_elaboracao_contrato',
                 'contrato_conferencia_gestor','contrato_conferencia_corretor','contrato_ok_corretor','aguardando_assinatura','contrato_assinado',
                 'ocorrencia_pendente','ocorrencia_analise_financeiro','ocorrencia_devolvida_gestor','ocorrencia_concluida'))))
        OR ($13 AND c.lider AND EXISTS (SELECT 1 FROM public.teams t JOIN public.team_co_leaders cl ON cl.team_id = t.id
              JOIN public.profiles p ON p.id = cl.user_id AND p.ativo IS TRUE
             WHERE t.lider_id = s.corretor_id AND t.organization_id = c.org AND cl.user_id = $1)) )
      AND ($3 IS NULL OR s.status::text = $3)
      AND ($4 IS NULL OR s.status::text = ANY ($4))
      AND ($8 IS NULL OR EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE cc = ANY ($8)))
      AND ($9 IS NULL OR EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE public.mu_lider_do_corretor(s.organization_id, cc) = $9))
      AND ($10 IS NULL OR ($10 = '__sem_midia__' AND s.midia IS NULL) OR s.midia = $10)
      AND ($11 IS NULL
        OR ($11 = '__nao_informado__' AND NOT EXISTS (SELECT 1 FROM public.sale_payment p WHERE p.sale_id = s.id))
        OR EXISTS (SELECT 1 FROM public.sale_payment p WHERE p.sale_id = s.id
                    AND (($11 = 'financiamento_obah' AND p.tipo_pagamento = 'financiamento' AND p.oba_credito) OR p.tipo_pagamento = $11)))
      AND (CASE WHEN $5 IS NULL AND $6 IS NULL THEN true
                ELSE (($5 IS NULL OR public.mu_data_venda(s.id) >= $5) AND ($6 IS NULL OR public.mu_data_venda(s.id) <= $6)) END)
      AND ($7 IS NULL
        OR s.imovel_id ILIKE '%' || $7 || '%' OR s.codigo_interno ILIKE '%' || $7 || '%'
        OR s.corretor_captador ILIKE '%' || $7 || '%' OR s.corretor_vendedor ILIKE '%' || $7 || '%'
        OR concat_ws(' ', s.imovel_endereco, s.imovel_logradouro, s.imovel_bairro, s.imovel_cidade, s.imovel_cep) ILIKE '%' || $7 || '%'
        OR EXISTS (SELECT 1 FROM public.sale_parties sp WHERE sp.sale_id = s.id AND sp.nome ILIKE '%' || $7 || '%')
        OR (cardinality($12) > 0 AND EXISTS (SELECT 1 FROM public.sale_corretores(s.id) cc WHERE cc = ANY ($12))))
      -- "Sua vez": mesma regra da fila de hoje, com o papel conferido na imobiliária DA VENDA
      AND (NOT $2 OR (
        (s.status::text IN ('rascunho','devolvida_ajuste','contrato_conferencia_corretor')
          AND (s.modalidade::text = 'lancamento' AND s.corretor_id = $1
          OR s.modalidade::text IS DISTINCT FROM 'lancamento' AND (s.corretor_captador_id = $1 OR s.corretor_vendedor_id = $1
             OR EXISTS (SELECT 1 FROM public.sale_commission_extras e WHERE e.sale_id = s.id AND e.user_id = $1 AND e.papel IN ('corretor_captador','corretor_vendedor'))
             OR (s.corretor_id = $1 AND s.corretor_captador_id IS NULL AND s.corretor_vendedor_id IS NULL
                 AND NOT EXISTS (SELECT 1 FROM public.sale_commission_extras e WHERE e.sale_id = s.id AND e.user_id IS NOT NULL AND e.papel IN ('corretor_captador','corretor_vendedor'))))))
        OR (s.status::text IN ('enviada_revisao','contrato_conferencia_gestor','contrato_ok_corretor','aguardando_assinatura',
                               'contrato_assinado','ocorrencia_pendente','ocorrencia_devolvida_gestor')
            AND c.lider
            AND ((s.modalidade::text = 'lancamento' AND s.corretor_id = $1
                 OR s.modalidade::text IS DISTINCT FROM 'lancamento' AND (s.corretor_captador_id = $1 OR s.corretor_vendedor_id = $1
                    OR EXISTS (SELECT 1 FROM public.sale_commission_extras e WHERE e.sale_id = s.id AND e.user_id = $1 AND e.papel IN ('corretor_captador','corretor_vendedor'))
                    OR (s.corretor_id = $1 AND s.corretor_captador_id IS NULL AND s.corretor_vendedor_id IS NULL
                        AND NOT EXISTS (SELECT 1 FROM public.sale_commission_extras e WHERE e.sale_id = s.id AND e.user_id IS NOT NULL AND e.papel IN ('corretor_captador','corretor_vendedor')))))
                 OR EXISTS (SELECT 1 FROM public.sale_responsaveis(s.id) rr WHERE rr IN (SELECT l.membro_id FROM liderados l WHERE l.org = c.org))))
        OR (s.status::text IN ('aprovada_gestor','enviada_juridico','em_elaboracao_contrato') AND c.jur)
        OR (s.status::text = 'ocorrencia_analise_financeiro' AND c.fin)))
  $q$;
  -- ctx (papéis por imobiliária) e liderados (= is_lead_of em cada imobiliária onde é gestor/líder; só calculado se alguma o for).
  _lat := $q$
    WITH ctx AS (SELECT * FROM unnest($14::uuid[], $15::boolean[], $16::boolean[], $17::boolean[], $18::boolean[], $19::boolean[])
                   AS u(org, ativo, amplo, lider, jur, fin)),
    liderados AS (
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
  $q$;

  -- Total (só quando pedido): para no teto; ainda assim soma as imobiliárias visíveis, ou só a filtrada.
  IF _contar THEN
    EXECUTE _lat || $q$
      SELECT count(*)::int, coalesce(sum(coalesce(f.valor_negociado, 0)) FILTER (WHERE f.status::text NOT IN ('cancelada', 'arquivada')), 0)
      FROM (SELECT s.valor_negociado, s.status FROM ctx c JOIN public.sales s ON s.organization_id = c.org
             WHERE $q$ || _pred || $q$ LIMIT $20 + 1) f $q$
      INTO _total, _valor USING _uid, _vez, _status, _statuses, _desde, _ate, _q, _corr, _lider, _midia, _pag, _busca, _coleader,
        _ctx_org, _ctx_ativo, _ctx_amplo, _ctx_lider, _ctx_jur, _ctx_fin, _teto;
    IF _total > _teto THEN _total := _teto; _valor := NULL; _limitado := true; END IF;
  END IF;

  -- Página keyset (updated_at DESC, id ASC): por imobiliária (LATERAL no índice novo), pede 1 a mais para saber se há próxima.
  EXECUTE _lat || $q$
    , cand AS (
      SELECT x.id, x.updated_at
      FROM ctx c
      CROSS JOIN LATERAL (
        SELECT s.id, s.updated_at FROM public.sales s
         WHERE s.organization_id = c.org
           AND ($20 IS NULL OR s.updated_at < $20 OR (s.updated_at = $20 AND s.id > $21))
           AND $q$ || _pred || $q$
         ORDER BY s.updated_at DESC, s.id LIMIT $22 + 1) x
      ORDER BY x.updated_at DESC, x.id LIMIT $22 + 1
    ), pg AS (SELECT cand.*, row_number() OVER (ORDER BY cand.updated_at DESC, cand.id) AS rn FROM cand)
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
        'corretores_ids', (SELECT coalesce(jsonb_agg(c2 ORDER BY c2), '[]'::jsonb) FROM public.sale_corretores(s.id) c2),
        'corretores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c2, 'nome', pr.nome) ORDER BY pr.nome, c2), '[]'::jsonb)
                         FROM public.sale_corretores(s.id) c2 LEFT JOIN public.profiles pr ON pr.id = c2),
        'lideres', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'nome', pl.nome) ORDER BY pl.nome, l.id), '[]'::jsonb)
                      FROM (SELECT DISTINCT public.mu_lider_do_corretor(s.organization_id, c2) AS id FROM public.sale_corretores(s.id) c2) l
                      LEFT JOIN public.profiles pl ON pl.id = l.id WHERE l.id IS NOT NULL)
      ) ORDER BY pg.updated_at DESC, pg.id) FILTER (WHERE pg.rn <= $22), '[]'::jsonb),
      bool_or(pg.rn > $22)
    FROM pg
    JOIN public.sales s ON s.id = pg.id
    JOIN public.organizations o ON o.id = s.organization_id
    LEFT JOIN public.sale_payment sp ON sp.sale_id = s.id
  $q$ INTO _rows, _mais
    USING _uid, _vez, _status, _statuses, _desde, _ate, _q, _corr, _lider, _midia, _pag, _busca, _coleader,
          _ctx_org, _ctx_ativo, _ctx_amplo, _ctx_lider, _ctx_jur, _ctx_fin, _cu, _ci, _limite;
  END IF;

  _res := jsonb_build_object(
    'rows', _rows,
    'tem_mais', coalesce(_mais, false),
    'proximo_cursor', CASE WHEN coalesce(_mais, false) AND jsonb_array_length(_rows) > 0
                           THEN jsonb_build_object('updated_at', _rows->-1->'updated_at', 'id', _rows->-1->'id') END,
    'total_count', _total, 'total_valor', _valor, 'total_limitado', _limitado);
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
