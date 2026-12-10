-- Metas 2027 · Acompanhar — F1 (cartão t_adae31fd; spec t_b487d1eb §6 e §10 F1; decisões de Denis em 10/12/2026).
-- ADITIVA e SOMENTE LEITURA: cria UMA função nova. Não altera tabela, linha, função ou permissão existente.
-- Desfazer: supabase/rollback/20270415120000_metas_acompanhar_andamento.sql (DROP FUNCTION).
--
-- "Em andamento" (P1): só vendas ainda NÃO assinadas. É o conjunto do minha_parte_venda do dashboard_stats
-- (venda ativa, status fora de ocorrencia_concluida/arquivada/cancelada, sem ocorrência), MENOS as vendas de
-- vendas_comerciais_validas() — que é a base do "Concluído" (metas_equipe_realizado → vendas_comerciais_canonicas,
-- um subconjunto das válidas). Assim nenhuma venda aparece no Concluído e no Andamento. Além disso, venda em estado
-- já assinado ou pós-assinatura (contrato_assinado, ocorrencia_pendente, ocorrencia_analise_financeiro,
-- ocorrencia_devolvida_gestor, ocorrencia_concluida) fica fora mesmo se faltar o evento de histórico que a fonte
-- canônica exige: falta de evento não prova que a venda não foi assinada.
--   comissão = mesma fórmula do minha_parte_venda, generalizada de auth.uid() para cada pessoa do escopo:
--              líquido do captador / do vendedor (venda_distribuicao), indicador, líder e extras da pessoa;
--              extra "sem cadastro confirmado" (parceria externa sem cadastro) fica fora, como no Desempenho.
--   vendas   = lados (captou = 1, vendeu = 1), como metas_equipe_realizado.
--   vgv      = VGV próprio da venda (mesma conta de vendas_comerciais_canonicas): VGV × (bruta − parceria externa)
--              ÷ bruta, limitado a 0..1; parceria externa = a da venda + extras sem cadastro confirmado (o que vira
--              occurrence_partners / commissions sem cadastro quando a ocorrência nasce). Vale para cada pessoa que
--              participa da venda, como o VGV individual do Concluído.
--   captações (CRE) = exclusivas em fluxo: status 'rascunho', 'devolvida', 'enviada', 'em_assinatura' (todos os
--              valores do CHECK de exclusive_captures menos 'aprovada'), sem descarte (discarded_at) e sem
--              finalização/arquivo (archived_at); contam para o captador original. Módulo captacao_exclusiva
--              desligado → captacoes = null.
-- Guarda primeiro: metas_equipe_escopo(_team_id) recusa (42501) corretor, só-Locação, financeiro e outros papéis,
-- sem login, equipe alheia e equipe de outra imobiliária. Só devolve pessoas do escopo, e só números:
-- { captacoes_ligadas, pessoas: [{ user_id, comissao, vendas, vgv, captacoes }] } — sem meta, ajuste, nome de
-- quem ajustou nem dado de venda individual.

CREATE FUNCTION public.metas_acompanhar_andamento(_team_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _uids uuid[]; _caps boolean; _out jsonb;
BEGIN
  -- Permissão SEMPRE antes de ler (recusa quem não pode, mesmo sem venda).
  SELECT coalesce(array_agg(e.user_id), '{}') INTO _uids FROM public.metas_equipe_escopo(_team_id) e;
  _org := public.current_org_id();
  _caps := EXISTS (SELECT 1 FROM public.organization_modules om
                    WHERE om.organization_id = _org AND om.module = 'captacao_exclusiva' AND om.enabled);
  WITH andamento AS (            -- vendas ainda não assinadas (fora do Concluído)
    SELECT s.*, d.r
      FROM public.sales s
      JOIN LATERAL (SELECT vd.resultado AS r FROM public.venda_distribuicao vd WHERE vd.sale_id = s.id) d ON true
     WHERE s.organization_id = _org
       AND s.status::text NOT IN ('ocorrencia_concluida', 'arquivada', 'cancelada')
       -- Já assinada / pós-assinatura fica fora MESMO sem o evento de histórico (a lista de status é a mesma que
       -- vendas_comerciais_validas() exige); a exclusão pela fonte canônica continua logo abaixo.
       AND s.status::text NOT IN ('contrato_assinado', 'ocorrencia_pendente', 'ocorrencia_analise_financeiro',
                                  'ocorrencia_devolvida_gestor')
       AND NOT EXISTS (SELECT 1 FROM public.occurrences o WHERE o.sale_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.vendas_comerciais_validas() v WHERE v.sale_id = s.id)),
  venda AS (                     -- VGV próprio de cada venda (líquido de parceria externa)
    SELECT a.id AS sale_id,
           CASE WHEN coalesce(a.valor_total_comissao, 0) > 0 THEN
             coalesce(a.valor_negociado, 0) * least(greatest(
               a.valor_total_comissao
               - coalesce((a.r ->> 'parceria_externa')::numeric, 0)
               - CASE WHEN a.modalidade::text = 'lancamento' THEN 0 ELSE coalesce((
                   SELECT sum(coalesce(e.valor, 0)) FROM public.sale_commission_extras e
                    WHERE e.sale_id = a.id AND e.sem_cadastro_confirmado), 0) END,
               0) / a.valor_total_comissao, 1)
           ELSE 0 END AS vgv_proprio
      FROM andamento a),
  part AS (                      -- uma linha por pessoa e papel na venda
    SELECT a.id AS sale_id, a.corretor_captador_id AS user_id,
           coalesce((a.r ->> 'liquido_captador')::numeric, 0) AS valor, 1 AS lado FROM andamento a
    UNION ALL
    SELECT a.id, a.corretor_vendedor_id, coalesce((a.r ->> 'liquido_vendedor')::numeric, 0), 1 FROM andamento a
    UNION ALL
    SELECT a.id, a.indicador_captador_id, coalesce(a.valor_comissao_indicador_captador, 0), 0 FROM andamento a
    UNION ALL
    SELECT a.id, a.indicador_vendedor_id, coalesce(a.valor_comissao_indicador_vendedor, 0), 0 FROM andamento a
    UNION ALL
    SELECT a.id, a.lider_captador_id, coalesce(a.valor_comissao_lider_captador, 0), 0 FROM andamento a
    UNION ALL
    SELECT a.id, a.lider_vendedor_id, coalesce(a.valor_comissao_lider_vendedor, 0), 0 FROM andamento a
    UNION ALL
    SELECT a.id, e.user_id, coalesce(e.valor, 0), 0
      FROM andamento a JOIN public.sale_commission_extras e ON e.sale_id = a.id
     WHERE coalesce(e.sem_cadastro_confirmado, false) = false),
  por_venda AS (
    SELECT p.sale_id, p.user_id, sum(p.valor) AS comissao, sum(p.lado) AS lados
      FROM part p
     WHERE p.user_id = ANY (_uids)
     GROUP BY p.sale_id, p.user_id),
  por_pessoa AS (
    SELECT pv.user_id, sum(pv.comissao) AS comissao, sum(pv.lados)::integer AS vendas, sum(v.vgv_proprio) AS vgv
      FROM por_venda pv JOIN venda v ON v.sale_id = pv.sale_id
     GROUP BY pv.user_id),
  caps AS (
    SELECT coalesce(c.captador_original_id, c.captor_id) AS user_id, count(*)::integer AS n
      FROM public.exclusive_captures c
     WHERE _caps AND c.organization_id = _org
       AND c.status IN ('rascunho', 'devolvida', 'enviada', 'em_assinatura')
       AND c.discarded_at IS NULL AND c.archived_at IS NULL
       AND coalesce(c.captador_original_id, c.captor_id) = ANY (_uids)
     GROUP BY 1)
  SELECT jsonb_build_object(
    'captacoes_ligadas', _caps,
    'pessoas', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', u.uid,
               'comissao', round(coalesce(pp.comissao, 0), 2),
               'vendas', coalesce(pp.vendas, 0),
               'vgv', round(coalesce(pp.vgv, 0), 2),
               'captacoes', CASE WHEN _caps THEN coalesce(k.n, 0) END)
             ORDER BY u.uid)
        FROM (SELECT DISTINCT x AS uid FROM unnest(_uids) x) u
        LEFT JOIN por_pessoa pp ON pp.user_id = u.uid
        LEFT JOIN caps k ON k.user_id = u.uid), '[]'::jsonb))
    INTO _out;
  RETURN _out;
END $function$;

COMMENT ON FUNCTION public.metas_acompanhar_andamento(uuid) IS
  'Metas 2027 · Acompanhar (t_adae31fd): em andamento por pessoa do escopo de metas_equipe_escopo — vendas ainda não assinadas (comissão, lados, VGV próprio) e captações exclusivas em fluxo. Só leitura; sem meta/ajuste.';

REVOKE ALL ON FUNCTION public.metas_acompanhar_andamento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metas_acompanhar_andamento(uuid) TO authenticated, service_role;
