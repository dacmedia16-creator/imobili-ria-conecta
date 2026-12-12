-- Nota do imóvel — F3 (SPEC t_cdf9952f §5 D4/D6, §6-F3, §13-F3; cartão t_1bac7401).
-- Função de LEITURA nota_imovel_dados(_capture uuid DEFAULT NULL): 1 linha por captação, só fatos agregados para o
-- módulo src/lib/nota-imovel.ts calcular a nota (a nota não é gravada). Nenhum nome, telefone, e-mail ou mensagem sai.
-- Quem recebe linha: captações da org atual, aprovadas, com signed_on, não arquivadas, não descartadas, não
-- finalizadas, e só onde exclusive_can_view(c.id, auth.uid()) é verdadeiro (captor; admin/super_admin da org;
-- gestor/TL só dos liderados — decisão de Denis 12/12). Com _capture, só aquela captação. Sem login: 42501.
-- "Últimos 30 dias" = dia de São Paulo de (hoje − 29) até hoje.
--   leads30: leads ligados à captação (leads.capture_id) criados na janela.
--   contatos_portal30: soma de contacts da ÚLTIMA coleta válida de cada portal do anúncio ligado (mesma CTE de
--     minhas_captacoes, na MESMA org); só entra quando leads30 = 0 (senão 0). contatos_portal_confirmado: todos os
--     portais somados com janela last30.
--   visitas30: visita_visitas da captação com data_visita na janela e situação de visita que ACONTECEU
--     ('completo' ou 'finalizado_parcial' — os dois valores existentes em produção em 12/12/2026; outro valor não conta).
--   propostas30: propostas_compra da captação com situacao <> 'rascunho', criadas na janela.
--   plano_*: T4 agregado em SQL com as regras de prazo/semana de exclusive_plan_view (migrations 20261009020000 e
--     20261029200000): só itens do plano atual; vencida = prazo < hoje; peso vital 3, importante 2, outro 1;
--     feita antes do prazo e ainda não vencida não entra em nada. Nenhum item é devolvido.
--   t3/t5: respostas de nota_imovel_respostas (F2).
-- Só CREATE FUNCTION; não altera dado nem objeto existente.
-- Rollback: docs/sql/rollback/20270421120000_nota_imovel_dados.rollback.sql
BEGIN;

CREATE FUNCTION public.nota_imovel_dados(_capture uuid DEFAULT NULL)
 RETURNS TABLE(capture_id uuid, status text, imovel text, signed_on date, dias_gestao integer,
               prazo_contrato_dias integer, leads30 integer, contatos_portal30 integer,
               contatos_portal_confirmado boolean, visitas30 integer, propostas30 integer,
               plano_pontos_feitos_vencidos integer, plano_pontos_vencidos integer, plano_acoes_vencidas integer,
               plano_acoes_feitas_vencidas integer, plano_essenciais_atrasadas integer,
               t3_posicao_preco smallint, t3_em timestamptz, t5_posicionamento smallint, t5_em timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _me uuid := auth.uid();
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _ini date;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  _ini := _hoje - 29;
  RETURN QUERY
  WITH caps AS (
    SELECT c.id, c.organization_id, c.status, c.form_data, c.signed_on,
      public.exclusive_inicio_plano(c.id) AS ini,
      nullif(concat_ws(' — ', nullif(btrim(c.form_data->'imovel'->>'tipo_imovel'), ''),
        nullif(btrim(c.form_data->'imovel'->>'bairro'), '')), '') AS imovel
      FROM public.exclusive_captures c
     WHERE c.organization_id = public.current_org_id()
       AND (_capture IS NULL OR c.id = _capture)
       AND c.status = 'aprovada' AND c.signed_on IS NOT NULL
       AND c.archived_at IS NULL AND c.discarded_at IS NULL AND c.finalizada_at IS NULL
       AND public.exclusive_can_view(c.id, _me)),
  ld AS (
    SELECT l.capture_id AS cid, count(*)::int AS n
      FROM public.leads l JOIN caps ON caps.id = l.capture_id AND l.organization_id = caps.organization_id
     WHERE (l.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _ini AND _hoje
     GROUP BY l.capture_id),
  vi AS (
    SELECT v.capture_id AS cid, count(*)::int AS n
      FROM public.visita_visitas v JOIN caps ON caps.id = v.capture_id AND v.organization_id = caps.organization_id
     WHERE v.situacao IN ('completo', 'finalizado_parcial')
       AND (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _ini AND _hoje
     GROUP BY v.capture_id),
  pr AS (
    SELECT p.capture_id AS cid, count(*)::int AS n
      FROM public.propostas_compra p JOIN caps ON caps.id = p.capture_id AND p.organization_id = caps.organization_id
     WHERE p.situacao <> 'rascunho'
       AND (p.criado_em AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _ini AND _hoje
     GROUP BY p.capture_id),
  lk AS (
    SELECT DISTINCT ON (l.capture_id) l.capture_id AS cid, l.code_key, l.organization_id
      FROM public.exclusive_listing_links l JOIN caps ON caps.id = l.capture_id AND l.organization_id = caps.organization_id
     WHERE l.status IN ('ativo', 'aguardando_gestor') ORDER BY l.capture_id, l.linked_at DESC),
  -- Chave de cada coleta da org atual calculada UMA vez (MATERIALIZED). Sem isso, o plano sem estatísticas
  -- recalcula portal_code_key() para cada par (anúncio × coleta) e estourou 1 GB numa cópia da produção.
  snap AS MATERIALIZED (
    SELECT public.portal_code_key(s.listing_code) AS code_key, s.organization_id, s.portal, s.collected_on,
           s.window_kind, s.contacts
      FROM public.portal_listing_snapshots s
     WHERE s.organization_id = public.current_org_id() AND s.error IS NULL),
  ult AS (
    SELECT DISTINCT ON (lk.cid, sn.portal) lk.cid, sn.window_kind, sn.contacts
      FROM lk JOIN snap sn ON sn.organization_id = lk.organization_id AND sn.code_key = lk.code_key
     ORDER BY lk.cid, sn.portal, sn.collected_on DESC),
  po AS (
    SELECT ult.cid, coalesce(sum(ult.contacts), 0)::int AS n, bool_and(ult.window_kind = 'last30') AS conf
      FROM ult GROUP BY ult.cid),
  pl AS (
    SELECT caps.id AS cid,
      sum(CASE a.weight WHEN 'vital' THEN 3 WHEN 'importante' THEN 2 ELSE 1 END)
        FILTER (WHERE d.id IS NOT NULL)::int AS pf,
      sum(CASE a.weight WHEN 'vital' THEN 3 WHEN 'importante' THEN 2 ELSE 1 END)::int AS pv,
      count(*)::int AS av,
      count(*) FILTER (WHERE d.id IS NOT NULL)::int AS af,
      count(*) FILTER (WHERE d.id IS NULL AND a.weight = 'vital')::int AS ea
      FROM caps
      JOIN public.owner_feedback_actions a
        ON a.organization_id = caps.organization_id AND a.list = 'marketing' AND (caps.form_data->'dossie') ? a.id::text
      CROSS JOIN LATERAL (
        SELECT s.s AS sem,
               CASE WHEN s.s > 0 THEN caps.ini + 7 * s.s - 1 ELSE caps.ini + public.exclusive_plan_prazo_dias(a.weight) END AS prazo
          FROM public.exclusive_plan_semanas(caps.form_data, a.id) s(s)) it
      LEFT JOIN public.exclusive_plan_done d ON d.capture_id = caps.id AND d.action_id = a.id AND d.semana = it.sem
     WHERE it.prazo < _hoje
     GROUP BY caps.id)
  SELECT caps.id, caps.status, caps.imovel, caps.signed_on, greatest(0, _hoje - caps.signed_on),
         pz.n,
         coalesce(ld.n, 0),
         CASE WHEN coalesce(ld.n, 0) = 0 THEN coalesce(po.n, 0) ELSE 0 END,
         CASE WHEN coalesce(ld.n, 0) = 0 THEN coalesce(po.conf, false) ELSE false END,
         coalesce(vi.n, 0), coalesce(pr.n, 0),
         coalesce(pl.pf, 0), coalesce(pl.pv, 0), coalesce(pl.av, 0), coalesce(pl.af, 0), coalesce(pl.ea, 0),
         r.t3_posicao_preco, r.t3_em, r.t5_posicionamento, r.t5_em
    FROM caps
    LEFT JOIN ld ON ld.cid = caps.id
    LEFT JOIN vi ON vi.cid = caps.id
    LEFT JOIN pr ON pr.cid = caps.id
    LEFT JOIN po ON po.cid = caps.id
    LEFT JOIN pl ON pl.cid = caps.id
    LEFT JOIN public.nota_imovel_respostas r ON r.capture_id = caps.id AND r.organization_id = caps.organization_id
    CROSS JOIN LATERAL (
      -- Mesmo cuidado de minhas_captacoes: prazo vazio/inválido não derruba a lista (regex antes do ::int).
      SELECT CASE WHEN coalesce(caps.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^[0-9]{1,4}$'
                   AND (caps.form_data->'condicoes'->>'prazo_dias_numero')::int > 0
                  THEN (caps.form_data->'condicoes'->>'prazo_dias_numero')::int END AS n) pz
   ORDER BY caps.signed_on, caps.id;
END $function$;

REVOKE ALL ON FUNCTION public.nota_imovel_dados(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nota_imovel_dados(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
