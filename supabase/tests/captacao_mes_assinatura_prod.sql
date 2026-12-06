-- Funções de papel/contexto (has_any_role, has_role, is_platform_super_admin, mt_ctx_org, mu_sessao_org, eh_so_fotografo)
-- ficam com o corpo da homologação: as de produção dependem de tabela que a homologação não tem (user_org_context_sessions).
-- A suíte confere o md5 de produção das 5 funções que importam para o PR3a (as 2 alteradas + meu_realizado,
-- metas_equipe_realizado e photo_captacoes_assinadas).
-- Estado de PRODUÇÃO (06/12/2026) das funções que a homologação não tem ou tem diferente e que a suíte
-- run-captacao-mes-assinatura.sh exercita. Gerado de pg_get_functiondef + proacl da produção (endpoint só leitura).
-- Só roda na homologação, dentro da transação DESFEITA do runner.

-- eh_so_locacao(_uid uuid) md5 produção 8b87b9bac8ba1a5665cd23a547f126a0
CREATE OR REPLACE FUNCTION public.eh_so_locacao(_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT _uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'locacao' AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo') AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
$function$;
REVOKE ALL ON FUNCTION public.eh_so_locacao(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.eh_so_locacao(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.eh_so_locacao(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.eh_so_locacao(uuid) TO mt_1b_definer;

-- meu_plano_ve_imobiliaria(_uid uuid) md5 produção 601cb6ee45b00f2908fe79ec5e4654c5
CREATE OR REPLACE FUNCTION public.meu_plano_ve_imobiliaria(_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- t_b03b2db1: o papel admin/super_admin tem de ser DESTA imobiliária (user_roles.organization_id = org atual).
  -- Exceção mantida: super admin da plataforma em "Entrar como" (contexto da plataforma) segue com a visão ampla.
  SELECT _uid IS NOT NULL AND public.current_org_id() IS NOT NULL
     AND coalesce(public.has_any_role(_uid, ARRAY['admin', 'super_admin']::public.app_role[]), false)
     AND (EXISTS (SELECT 1 FROM public.user_roles r
                   WHERE r.user_id = _uid AND r.organization_id = public.current_org_id()
                     AND r.role IN ('admin', 'super_admin'))
          OR (_uid = auth.uid() AND coalesce(public.mt_pc_in_context(), false)))
$function$;
REVOKE ALL ON FUNCTION public.meu_plano_ve_imobiliaria(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.meu_plano_ve_imobiliaria(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.meu_plano_ve_imobiliaria(uuid) TO service_role;

-- gestao_pode_ver(_corretor uuid) md5 produção 172d47069995f123236eb75c0a523fb5
CREATE OR REPLACE FUNCTION public.gestao_pode_ver(_corretor uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id();
BEGIN
  IF _me IS NULL OR _org IS NULL OR _corretor IS NULL OR NOT coalesce(public.is_active_user(_me), false)
     OR NOT public.inteligencia_gestao_modulo_ligado(_org) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_members m
                  WHERE m.organization_id = _org AND m.user_id = _corretor) THEN
    RETURN false;
  END IF;
  IF _corretor = _me THEN RETURN true; END IF;
  IF public.meu_plano_ve_imobiliaria(_me) THEN RETURN true; END IF;  -- t_82b66d41: só admin/super_admin
  RETURN EXISTS (SELECT 1 FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
                  WHERE tm.membro_id = _corretor AND t.organization_id = _org
                    AND public.leads_team_or_parent(t.id, _me));
END $function$;
REVOKE ALL ON FUNCTION public.gestao_pode_ver(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestao_pode_ver(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestao_pode_ver(uuid) TO service_role;

-- gestao_farol_dados(_ano integer, _corretor uuid) md5 produção 0e43ebbc2f0ad050d8d7c4d608ab2b6b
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
       AND (c.signed_on IS NULL OR c.signed_on BETWEEN _ini90 AND _hoje)
       AND coalesce(c.signed_on, public.exclusive_aprovada_em(c.id)) BETWEEN _ini90 AND _hoje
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
END $function$;
REVOKE ALL ON FUNCTION public.gestao_farol_dados(integer, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestao_farol_dados(integer, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gestao_farol_dados(integer, uuid) TO service_role;

-- metas_equipe_broker() md5 produção 34e1a68754cd68cabff1378d6b21cafc
CREATE OR REPLACE FUNCTION public.metas_equipe_broker()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(public.is_platform_super_admin(auth.uid()), false)
      OR (coalesce(public.has_any_role(auth.uid(), ARRAY['admin', 'super_admin']::public.app_role[]), false)
          AND EXISTS (SELECT 1 FROM public.user_roles r
                       WHERE r.user_id = auth.uid() AND r.organization_id = public.current_org_id()
                         AND r.role IN ('admin', 'super_admin')))
$function$;
REVOKE ALL ON FUNCTION public.metas_equipe_broker() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.metas_equipe_broker() TO service_role;

-- metas_equipe_times() md5 produção 4490a52ec08e5b1fca4a12d17818f8a0
CREATE OR REPLACE FUNCTION public.metas_equipe_times()
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id(); _times uuid[];
BEGIN
  IF _me IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(_me), false) THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  IF public.eh_so_locacao(_me) THEN RAISE EXCEPTION 'Sem acesso' USING ERRCODE = '42501'; END IF;
  IF public.metas_equipe_broker() THEN
    SELECT array_agg(t.id) INTO _times FROM public.teams t WHERE t.organization_id = _org;
    RETURN coalesce(_times, '{}'::uuid[]);
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _me AND r.organization_id = _org
               AND r.role IN ('gestor', 'team_leader')) THEN
    SELECT array_agg(t.id) INTO _times FROM public.teams t
     WHERE t.organization_id = _org
       AND coalesce(public.painel_equipe_permitido(t.id), false)
       AND coalesce(public.leads_team_or_parent(t.id, _me), false);
  END IF;
  -- Gestor sem equipe: painel vazio (não erro), igual ao Painel da Equipe e aos Planos 2027 (t_82b66d41).
  IF coalesce(cardinality(_times), 0) = 0
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _me AND r.organization_id = _org
                   AND r.role = 'gestor')
     AND coalesce(public.has_any_role(_me, ARRAY['gestor']::public.app_role[]), false) THEN
    RETURN '{}'::uuid[];
  END IF;
  IF coalesce(cardinality(_times), 0) = 0 THEN
    RAISE EXCEPTION 'Só gestor, administrador ou Team Leader vê o painel de metas das equipes' USING ERRCODE = '42501';
  END IF;
  RETURN _times;
END $function$;
REVOKE ALL ON FUNCTION public.metas_equipe_times() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.metas_equipe_times() TO service_role;

-- metas_equipe_escopo(_team_id uuid) md5 produção 189c7d2e856e248598ced1c371802aac
CREATE OR REPLACE FUNCTION public.metas_equipe_escopo(_team_id uuid)
 RETURNS TABLE(user_id uuid, team_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _org uuid := public.current_org_id(); _times uuid[]; _broker boolean;
BEGIN
  _times := public.metas_equipe_times();   -- recusa quem não pode
  _broker := public.metas_equipe_broker();
  IF _team_id IS NOT NULL AND NOT (_team_id = ANY (_times)) THEN
    RAISE EXCEPTION 'Sem acesso a esta equipe' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH gente AS (
    -- t_a897136b: sem equipe vigente, vale a equipe que a pessoa lidera nesta imobiliária (a mais antiga).
    SELECT m.user_id,
           coalesce(public.equipe_vigente(m.user_id, now()),
                    (SELECT t.id FROM public.teams t
                      WHERE t.lider_id = m.user_id AND t.organization_id = _org
                      ORDER BY t.created_at LIMIT 1)) AS ev
      FROM public.organization_members m
      JOIN public.profiles pr ON pr.id = m.user_id AND pr.ativo
     WHERE m.organization_id = _org AND m.ativo
       AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = m.user_id AND ur.organization_id = _org
                     AND ur.role IN ('corretor', 'team_leader', 'gestor'))),
  g AS (SELECT gente.user_id, CASE WHEN gente.ev = ANY (_times) THEN gente.ev END AS team_id FROM gente)
  SELECT g.user_id, g.team_id
    FROM g
   WHERE (_team_id IS NULL OR g.team_id = _team_id)
     AND (_broker OR g.team_id = ANY (_times));
END $function$;
REVOKE ALL ON FUNCTION public.metas_equipe_escopo(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.metas_equipe_escopo(uuid) TO service_role;

-- metas_equipe_realizado(_inicio date, _fim date, _team_id uuid) md5 produção 0b23b6d6c75d7440e72a89aa080bf4ad
CREATE OR REPLACE FUNCTION public.metas_equipe_realizado(_inicio date, _fim date, _team_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.current_org_id(); _caps boolean; _out jsonb; _uids uuid[]; _todos boolean;
BEGIN
  IF _inicio IS NULL OR _fim IS NULL OR _fim < _inicio OR _fim - _inicio > 366 THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE = '22023';
  END IF;
  -- Permissão SEMPRE antes de ler (recusa quem não pode, mesmo sem venda no período).
  SELECT coalesce(array_agg(e.user_id), '{}') INTO _uids FROM public.metas_equipe_escopo(_team_id) e;
  _todos := _team_id IS NULL AND public.metas_equipe_broker();
  _caps := EXISTS (SELECT 1 FROM public.organization_modules om
                    WHERE om.organization_id = _org AND om.module = 'captacao_exclusiva' AND om.enabled);
  WITH canon AS (                 -- vendas válidas da imobiliária, pela data da assinatura (SP) — base de meu_realizado
    SELECT v.sale_id, v.data_fechamento, v.vgv_proprio, s.corretor_captador_id, s.corretor_vendedor_id
      FROM public.vendas_comerciais_canonicas() v
      JOIN public.sales s ON s.id = v.sale_id
     WHERE s.organization_id = _org AND v.data_fechamento BETWEEN _inicio AND _fim),
  part AS (                       -- parte de cada pessoa (mesmo filtro de participacoes_comerciais_validas)
    SELECT o.sale_id, oc.user_id, sum(oc.valor) AS valor,
           bool_or(oc.papel <> 'coordenador_lancamento') AS conta_equipe,
           bool_or(oc.papel IN ('corretor_captador', 'corretor_vendedor')) AS ponta
      FROM canon c
      JOIN public.occurrences o ON o.sale_id = c.sale_id
      JOIN public.occurrence_commissions oc ON oc.occurrence_id = o.id
     WHERE oc.user_id IS NOT NULL AND (_todos OR oc.user_id = ANY (_uids))
       AND coalesce(oc.sem_cadastro_confirmado, false) = false
     GROUP BY o.sale_id, oc.user_id),
  caps AS (
    SELECT c.id, coalesce(c.captador_original_id, c.captor_id) AS user_id, public.exclusive_aprovada_em(c.id) AS em
      FROM public.exclusive_captures c
     WHERE _caps AND c.organization_id = _org AND c.status = 'aprovada' AND c.discarded_at IS NULL
       AND (_todos OR coalesce(c.captador_original_id, c.captor_id) = ANY (_uids)))
  SELECT jsonb_build_object(
    'captacoes_ligadas', _caps,
    'vendas', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'sale_id', p.sale_id, 'user_id', p.user_id, 'venda_em', c.data_fechamento,
               'comissao', round(p.valor, 2), 'vgv', round(c.vgv_proprio, 2),
               -- Lados (captou = 1, vendeu = 1): mesma regra de minha_comissao_vendas (painel do corretor).
               'lados', coalesce(c.corretor_captador_id = p.user_id, false)::integer
                        + coalesce(c.corretor_vendedor_id = p.user_id, false)::integer,
               'conta_equipe', p.conta_equipe, 'ponta', p.ponta)
             ORDER BY c.data_fechamento DESC, p.sale_id, p.user_id)
        FROM part p JOIN canon c ON c.sale_id = p.sale_id), '[]'::jsonb),
    'captacoes', coalesce((
      SELECT jsonb_agg(jsonb_build_object('capture_id', k.id, 'user_id', k.user_id, 'aprovada_em', k.em)
             ORDER BY k.em DESC, k.id)
        FROM caps k WHERE k.em BETWEEN _inicio AND _fim), '[]'::jsonb))
    INTO _out;
  RETURN _out;
END $function$;
REVOKE ALL ON FUNCTION public.metas_equipe_realizado(date, date, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.metas_equipe_realizado(date, date, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.metas_equipe_realizado(date, date, uuid) TO service_role;
