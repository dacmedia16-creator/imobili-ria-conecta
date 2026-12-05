-- t_2cffae73 (PR1 da SPEC t_9394be96, item 2 / D5; "Aprovado tudo" de Denis em 05/12/2026).
-- Cartões do Painel de leads contados NO BANCO, sem o limite de 500 da lista (listarLeads).
--
-- Regra (decidida, não reabrir):
--   * Conjunto base = leads da imobiliária atual (organization_id = current_org_id()), sem arquivados
--     (arquivado_em IS NULL) e fora da Reativação, com a MESMA regra da tela (foraDoReativo):
--       - quem não é o dono da Reativação já não recebe esses leads (policy RESTRICTIVE zz_reativo_so_dono:
--         reativacao AND reativo_distribuido_em IS NULL fica oculto);
--       - para o dono, saem os ids devolvidos por lead_reativo_pagina() (a lista que a tela usa em idsNoReativo).
--     Conferido no esquema de produção em 05/12/2026: a forma "responsavel_id IS NULL AND sem_prazo" citada na
--     SPEC não é a usada pela tela. A coluna reativo_distribuido_em NÃO é legível por authenticated (privilégio de
--     coluna), por isso esta função (INVOKER) não a lê diretamente e não muda nenhum GRANT.
--   * Lead ativo (abertos) = base AND etapa NOT IN ('ganho','perdido') AND no_banco_desde IS NULL.
--   * total = abertos + ganhos + perdidos (os do banco ficam à parte em no_banco).
--   * taxa_ganho = round(100 * ganhos / (ganhos + perdidos)); null se não houver encerrados.
--   * sem_responsavel = ativos sem responsável.
--   * no_banco (geral e por transação) só aparece para admin/gestor (SPEC 9.1); para os outros papéis a chave
--     não vem no JSON, mesmo que a RLS mostre a eles algum lead do banco.
--   * por_transacao.venda / por_transacao.locacao: os mesmos números, para o filtro "Venda | Locação" do Painel
--     (venda = portal_transacao diferente de 'aluguel', inclusive vazio; locação = 'aluguel'; t_23cb4475).
--
-- Segurança: SECURITY INVOKER (a RLS de leads decide o escopo: corretor só os seus; gestor/TL a equipe; admin a
-- imobiliária) + filtro explícito de organization_id. Só leitura. Quem não tem o módulo Leads (inclusive
-- só-Locação e só-fotógrafo) recebe erro 42501. Sem acesso para anon.
-- Rollback: docs/sql/rollback/20270215120000_leads_painel_contagem.rollback.sql (DROP FUNCTION). O site volta
-- sozinho ao cálculo antigo (sobre a lista) quando a função não existe.
BEGIN;

CREATE OR REPLACE FUNCTION public.leads_painel_contagem(_responsavel uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE
  _org uuid := public.current_org_id();
  _reativo uuid[] := '{}';
  _r jsonb;
BEGIN
  IF auth.uid() IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(auth.uid()), false) THEN
    RAISE EXCEPTION 'Login necessario' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(public.leads_enabled(), false) THEN
    RAISE EXCEPTION 'Modulo de leads desligado nesta imobiliaria' USING ERRCODE = '42501';
  END IF;
  -- Dono da Reativação: tira os leads ainda no Reativo (mesma lista da tela). Os outros já não os recebem (RLS).
  IF public.lead_reativo_sou_dono() THEN
    SELECT coalesce(array_agg((x->>'id')::uuid), '{}') INTO _reativo
      FROM jsonb_array_elements(coalesce(public.lead_reativo_pagina(), '[]'::jsonb)) x;
  END IF;

  WITH base AS (
    SELECT l.etapa, l.responsavel_id, l.no_banco_desde,
           CASE WHEN l.portal_transacao = 'aluguel' THEN 'locacao' ELSE 'venda' END AS tr
      FROM public.leads l
     WHERE l.organization_id = _org
       AND l.arquivado_em IS NULL
       AND NOT (l.id = ANY (_reativo))
       AND (_responsavel IS NULL OR l.responsavel_id = _responsavel)
  ), contas AS (
    SELECT coalesce(b.tr, 'todos') AS grupo,
           count(*) FILTER (WHERE b.no_banco_desde IS NULL AND b.etapa NOT IN ('ganho', 'perdido')) AS abertos,
           count(*) FILTER (WHERE b.no_banco_desde IS NULL AND b.etapa = 'ganho') AS ganhos,
           count(*) FILTER (WHERE b.no_banco_desde IS NULL AND b.etapa = 'perdido') AS perdidos,
           count(*) FILTER (WHERE b.no_banco_desde IS NULL AND b.etapa NOT IN ('ganho', 'perdido')
                              AND b.responsavel_id IS NULL) AS sem_responsavel,
           count(*) FILTER (WHERE b.no_banco_desde IS NOT NULL) AS no_banco
      FROM base b
     GROUP BY ROLLUP (b.tr)
  ), etapas AS (
    SELECT coalesce(jsonb_object_agg(e.etapa, e.n), '{}'::jsonb) AS j
      FROM (SELECT b.etapa, count(*) AS n FROM base b WHERE b.no_banco_desde IS NULL GROUP BY b.etapa) e
  ), json AS (
    SELECT c.grupo, jsonb_build_object(
             'total', c.abertos + c.ganhos + c.perdidos,
             'abertos', c.abertos,
             'ganhos', c.ganhos,
             'perdidos', c.perdidos,
             'sem_responsavel', c.sem_responsavel,
             'no_banco', c.no_banco,
             'taxa_ganho', CASE WHEN c.ganhos + c.perdidos > 0
                                THEN round(100.0 * c.ganhos / (c.ganhos + c.perdidos))::int END) AS j
      FROM contas c
  )
  SELECT coalesce((SELECT j FROM json WHERE grupo = 'todos'),
                  jsonb_build_object('total', 0, 'abertos', 0, 'ganhos', 0, 'perdidos', 0,
                                     'sem_responsavel', 0, 'no_banco', 0, 'taxa_ganho', NULL))
         || jsonb_build_object(
              'por_etapa', (SELECT j FROM etapas),
              'por_transacao', jsonb_build_object(
                 'venda', coalesce((SELECT j FROM json WHERE grupo = 'venda'),
                                   jsonb_build_object('total', 0, 'abertos', 0, 'ganhos', 0, 'perdidos', 0,
                                                      'sem_responsavel', 0, 'no_banco', 0, 'taxa_ganho', NULL)),
                 'locacao', coalesce((SELECT j FROM json WHERE grupo = 'locacao'),
                                     jsonb_build_object('total', 0, 'abertos', 0, 'ganhos', 0, 'perdidos', 0,
                                                        'sem_responsavel', 0, 'no_banco', 0, 'taxa_ganho', NULL))))
    INTO _r;
  -- SPEC 9.1: "No banco" só para admin/gestor (leads_gestor: admin, super_admin, gestor). Para os demais papéis
  -- (corretor, team leader, financeiro) a chave some do JSON, no geral e por transação: esconder o cartão na tela
  -- não basta, pois a RPC pode ser chamada direto.
  IF NOT coalesce(public.leads_gestor(), false) THEN
    _r := (_r - 'no_banco')
          || jsonb_build_object('por_transacao', jsonb_build_object(
               'venda', (_r->'por_transacao'->'venda') - 'no_banco',
               'locacao', (_r->'por_transacao'->'locacao') - 'no_banco'));
  END IF;
  RETURN _r;
END $function$;

COMMENT ON FUNCTION public.leads_painel_contagem(uuid) IS
  'Cartoes do Painel de leads contados no banco (t_2cffae73). SECURITY INVOKER: a RLS de leads define o escopo.';

REVOKE ALL ON FUNCTION public.leads_painel_contagem(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leads_painel_contagem(uuid) TO authenticated, service_role;

COMMIT;
