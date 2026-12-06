-- PR3a da SPEC t_9394be96 (item 3 / D6, ADR 2), cartão t_c9d3794a. Aprovado por Denis em 05/12/2026 ("Aprovado tudo").
-- Captação conta pelo mês da ASSINATURA (signed_on) em todas as telas. SÓ troca a data: não altera dado nenhum.
-- 1) exclusive_aprovada_em(uuid): coalesce(signed_on, último 'aprovar' em SP) — ordem INVERTIDA. Ponto único: meu_realizado,
--    metas_equipe_realizado (chave JSON 'aprovada_em' mantém o nome; o valor passa a ser a assinatura),
--    metas_imobiliaria_estoque (novas 30d), minha_imobiliaria_resumo, carreira_pendencias_de,
--    exclusive_feedback_pendencias e minha_carreira_meu_mes seguem a assinatura sem trocar de função.
--    Aprovada sem signed_on continua caindo na data do 'aprovar' (reserva); o PR3b elimina esse caso.
-- 2) gestao_farol_dados: o funil de 90 dias usa só signed_on (antes: coalesce(signed_on, aprovada_em) em dois lugares).
-- photo_captacoes_assinadas NÃO muda (já conta pelo signed_on). Não toca vendas_comerciais_canonicas/validas, tabelas,
-- políticas, ACL nem dados.
-- Corpos de partida = pg_get_functiondef da PRODUÇÃO em 06/12/2026 (md5: exclusive_aprovada_em
-- a0e4151b3967a1f5cd7afb9fb9131ca4, gestao_farol_dados 0e43ebbc2f0ad050d8d7c4d608ab2b6b). Atributos iguais aos de produção:
-- SECURITY DEFINER, STABLE, search_path '', dono postgres; CREATE OR REPLACE preserva a ACL.
-- Rollback: docs/sql/rollback/20270222120000_captacao_mes_assinatura.rollback.sql (os 2 corpos de produção).
BEGIN;

CREATE OR REPLACE FUNCTION public.exclusive_aprovada_em(_id uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- PR3a (SPEC t_9394be96, item 3 / D6): a captação conta no mês da ASSINATURA. signed_on primeiro; o último
  -- evento 'aprovar' (dia de São Paulo) fica só como reserva para aprovada sem signed_on (o PR3b acaba com esse caso).
  SELECT coalesce(
    (SELECT c.signed_on FROM public.exclusive_captures c WHERE c.id = _id),  -- ORDEM_ASSINATURA_PRIMEIRO
    (SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date FROM public.exclusive_history h
      WHERE h.capture_id = _id AND h.action = 'aprovar'))
$function$
;

CREATE OR REPLACE FUNCTION public.gestao_farol_dados(_ano integer, _corretor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id(); _broker boolean; _tl boolean;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _ini90 date := (now() AT TIME ZONE 'America/Sao_Paulo')::date - 89;
  _leads boolean; _caps boolean; _reun boolean; _ids uuid[]; _res jsonb;
BEGIN
  IF _me IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(_me), false) THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  IF NOT public.inteligencia_gestao_modulo_ligado(_org) THEN
    RAISE EXCEPTION 'Inteligência de gestão não está ligada nesta imobiliária' USING ERRCODE = '42501';
  END IF;
  IF _ano IS NULL OR _ano NOT BETWEEN 2026 AND 2100 THEN
    RAISE EXCEPTION 'Ano inválido' USING ERRCODE = '22023';
  END IF;
  _broker := public.meu_plano_ve_imobiliaria(_me);  -- t_82b66d41: imobiliária toda só admin/super_admin
  IF _corretor IS NOT NULL THEN
    IF NOT public.gestao_pode_ver(_corretor) THEN
      RAISE EXCEPTION 'Sem acesso a este corretor' USING ERRCODE = '42501';
    END IF;
    _ids := ARRAY[_corretor];
  ELSE
    _tl := EXISTS (SELECT 1 FROM public.teams t WHERE t.organization_id = _org AND public.leads_team_or_parent(t.id, _me));
    -- Gestor sem equipe: farol vazio (não erro), como no Painel da Equipe.
    IF NOT _broker AND NOT _tl AND NOT public.meu_plano_eh_broker(_me) THEN
      RAISE EXCEPTION 'Apenas gestor, administrador ou líder de equipe vê o farol da equipe' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(array_agg(pr.id ORDER BY pr.nome), '{}') INTO _ids
      FROM public.organization_members m
      JOIN public.profiles pr ON pr.id = m.user_id AND pr.ativo
     WHERE m.organization_id = _org AND m.ativo AND pr.id <> _me
       AND CASE WHEN _broker THEN EXISTS (
                  SELECT 1 FROM public.user_roles ur WHERE ur.user_id = pr.id AND ur.organization_id = _org
                     AND ur.role IN ('corretor', 'team_leader'))
                ELSE EXISTS (
                  SELECT 1 FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
                   WHERE tm.membro_id = pr.id AND t.organization_id = _org
                     AND public.leads_team_or_parent(t.id, _me)) END;
  END IF;

  _leads := coalesce((SELECT enabled FROM public.organization_modules WHERE organization_id = _org AND module = 'leads'), false);
  _caps := coalesce((SELECT enabled FROM public.organization_modules WHERE organization_id = _org AND module = 'captacao_exclusiva'), false);
  _reun := public.avisos_exclusividade_modulo_ligado(_org);

  WITH pessoas AS (
    SELECT pr.id, pr.nome,
      (SELECT tm.team_id FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
        WHERE tm.membro_id = pr.id AND t.organization_id = _org
        ORDER BY public.leads_team_or_parent(t.id, _me) DESC, tm.created_at LIMIT 1) AS team_id
      FROM public.profiles pr WHERE pr.id = ANY (_ids)),
  lidero AS (
    -- t_b03b2db1: membros das equipes que EU lidero (gestor/TL, regra leads_team_or_parent). Só é usado quando
    -- alguém sem equipe (como membro) abre o próprio farol e não é admin/super_admin.
    SELECT DISTINCT tm.membro_id AS uid FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
     WHERE NOT _broker AND t.organization_id = _org AND EXISTS (SELECT 1 FROM pessoas WHERE team_id IS NULL)
       AND public.leads_team_or_parent(t.id, _me)),
  entrada AS (
    -- Entrada na equipe atual: vigência do histórico; senão, quando virou membro; sem equipe, entrada na imobiliária.
    SELECT p.id,
      coalesce(
        (SELECT max(h.vigente_de) FROM public.team_membership_history h
          WHERE h.membro_id = p.id AND h.team_id = p.team_id AND h.vigente_ate IS NULL),
        (SELECT min(tm.created_at) FROM public.team_members tm WHERE tm.membro_id = p.id AND tm.team_id = p.team_id),
        (SELECT min(m.created_at) FROM public.organization_members m WHERE m.user_id = p.id AND m.organization_id = _org)
      ) AS em
      FROM pessoas p),
  funil AS (
    -- Últimos 90 dias. "Visita (antiga)" fica de fora; captação = exclusiva aprovada pela data de assinatura
    -- (a mesma regra do Diário).
    SELECT x.uid,
      coalesce(sum(d.quantidade) FILTER (WHERE d.tipo = 'ligacao'), 0)::integer AS lig,
      coalesce(sum(d.quantidade) FILTER (WHERE d.tipo = 'v1'), 0)::integer AS v1,
      coalesce(sum(d.quantidade) FILTER (WHERE d.tipo = 'v2'), 0)::integer AS v2
      FROM (SELECT DISTINCT unnest(_ids) AS uid
            UNION SELECT tm.membro_id FROM public.team_members tm
                   WHERE tm.team_id IN (SELECT team_id FROM pessoas) AND tm.organization_id = _org
            UNION SELECT m.user_id FROM public.organization_members m WHERE m.organization_id = _org AND m.ativo
                   AND _broker  -- t_b03b2db1: soma da imobiliária só para admin/super_admin
                   AND EXISTS (SELECT 1 FROM pessoas WHERE team_id IS NULL)
            UNION SELECT l.uid FROM lidero l) x
      LEFT JOIN public.carreira_diario d ON d.user_id = x.uid AND d.organization_id = _org
       AND d.dia BETWEEN _ini90 AND _hoje AND d.tipo IN ('ligacao', 'v1', 'v2')
     GROUP BY x.uid),
  capt90 AS (
    SELECT coalesce(c.captador_original_id, c.captor_id) AS uid, count(*)::integer AS n
      FROM public.exclusive_captures c
     WHERE c.organization_id = _org AND c.status = 'aprovada' AND c.discarded_at IS NULL
       -- PR3a (SPEC t_9394be96): só a data da assinatura (antes: coalesce(signed_on, aprovada_em) em dois lugares).
       AND c.signed_on BETWEEN _ini90 AND _hoje  -- FAROL_SO_SIGNED_ON
     GROUP BY 1),
  funil_cap AS (
    SELECT f.uid, f.lig, f.v1, f.v2, coalesce(c.n, 0) AS capt FROM funil f LEFT JOIN capt90 c ON c.uid = f.uid),
  ult AS (
    SELECT DISTINCT ON (g.corretor_id) g.corretor_id, g.id, g.data, g.proxima_data, g.combinados, pr.nome AS com
      FROM public.gestao_conversas_1a1 g LEFT JOIN public.profiles pr ON pr.id = g.conduzido_por
     WHERE g.organization_id = _org AND g.corretor_id = ANY (_ids)
     ORDER BY g.corretor_id, g.data DESC, g.created_at DESC)
  SELECT jsonb_build_object(
    'hoje', _hoje,
    'lead_config', CASE WHEN _leads THEN (SELECT jsonb_build_object(
        'prazo_aceite_min', c.prazo_aceite_min, 'prazo_primeira_interacao_dias', c.prazo_primeira_interacao_dias,
        'prazo_sem_interacao_dias', c.prazo_sem_interacao_dias)
        FROM public.lead_config c WHERE c.organization_id = _org) END,
    'taxas_em', (SELECT max(tx.updated_at) FROM public.carreira_taxas tx WHERE tx.organization_id = _org AND tx.user_id IS NULL),
    'pessoas', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'user_id', p.id, 'nome', p.nome, 'team_id', p.team_id,
      'entrou_em', ((SELECT e.em FROM entrada e WHERE e.id = p.id) AT TIME ZONE 'America/Sao_Paulo')::date,
      'metas_em', (SELECT (cp.updated_at AT TIME ZONE 'America/Sao_Paulo')::date FROM public.carreira_plano cp
                    WHERE cp.organization_id = _org AND cp.user_id = p.id AND cp.ano = _ano),
      'leads', CASE WHEN _leads THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
          'etapa', l.etapa, 'no_banco_desde', l.no_banco_desde, 'responsavel_id', l.responsavel_id,
          'atribuido_em', l.atribuido_em, 'aceito_em', l.aceito_em, 'ultima_interacao_em', l.ultima_interacao_em,
          'created_at', l.created_at))
          FROM (SELECT * FROM public.leads l WHERE l.organization_id = _org AND l.responsavel_id = p.id
                   AND l.etapa NOT IN ('ganho', 'perdido') AND l.no_banco_desde IS NULL
                 ORDER BY l.created_at LIMIT 300) l), '[]'::jsonb) END,
      'captacoes', CASE WHEN _caps THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'status', c.status, 'signed_on', c.signed_on,
          'prazo_dias', c.form_data->'condicoes'->>'prazo_dias_numero',
          'vendida', EXISTS (SELECT 1 FROM public.sales s WHERE s.exclusive_capture_id = c.id AND s.organization_id = _org
                               AND s.status::text IN ('contrato_assinado', 'ocorrencia_pendente', 'ocorrencia_analise_financeiro',
                                                      'ocorrencia_devolvida_gestor', 'ocorrencia_concluida')),
          'reunioes', CASE WHEN _reun THEN coalesce((SELECT jsonb_agg(r.met_on ORDER BY r.met_on)
                          FROM public.exclusive_owner_meetings r WHERE r.capture_id = c.id AND r.organization_id = _org),
                          '[]'::jsonb) END))
          FROM public.exclusive_captures c
         WHERE c.organization_id = _org AND c.captor_id = p.id AND c.status = 'aprovada'
           AND c.archived_at IS NULL AND c.discarded_at IS NULL AND c.signed_on IS NOT NULL), '[]'::jsonb) END,
      'funil90', (SELECT jsonb_build_object('ligacoes', f.lig, 'v1', f.v1, 'v2', f.v2, 'captacoes', f.capt)
                    FROM funil_cap f WHERE f.uid = p.id),
      'funil90_equipe', (SELECT jsonb_build_object('ligacoes', sum(f.lig), 'v1', sum(f.v1), 'v2', sum(f.v2),
                                                   'captacoes', sum(f.capt))
                           FROM funil_cap f
                          WHERE CASE WHEN p.team_id IS NOT NULL THEN
                                  f.uid IN (SELECT tm.membro_id FROM public.team_members tm WHERE tm.team_id = p.team_id)
                                -- t_b03b2db1: sem equipe, a comparação é a imobiliária só para admin/super_admin.
                                -- Gestor/TL no próprio farol: ele + as equipes que lidera. Os outros: só a pessoa.
                                WHEN _broker THEN f.uid IN (SELECT m.user_id FROM public.organization_members m
                                                WHERE m.organization_id = _org AND m.ativo)
                                ELSE f.uid = p.id OR (p.id = _me AND f.uid IN (SELECT l.uid FROM lidero l)) END),
      'ultima_1a1', (SELECT jsonb_build_object('id', u.id, 'data', u.data, 'proxima_data', u.proxima_data,
                                               'com', u.com, 'combinados', u.combinados)
                       FROM ult u WHERE u.corretor_id = p.id))
      ORDER BY p.nome) FROM pessoas p), '[]'::jsonb)
  ) INTO _res;
  RETURN _res;
END $function$
;

COMMIT;
