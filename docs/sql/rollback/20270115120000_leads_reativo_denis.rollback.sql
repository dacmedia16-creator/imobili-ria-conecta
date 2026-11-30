-- Rollback de 20270115120000_leads_reativo_denis (t_75223afe): volta os 11 corpos de produção de 30/11,
-- remove policy, funções e colunas novas e devolve os limites antigos.
-- ATENÇÃO: com a reativação já ligada, leads no Reativo voltam a ficar visíveis para admin (regra antiga).
BEGIN;
DROP POLICY IF EXISTS zz_reativo_so_dono ON public.leads;
CREATE OR REPLACE FUNCTION public.lead_pega(_lead uuid, _org uuid)
 RETURNS leads
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.leads;
BEGIN
  SELECT * INTO _l FROM public.leads WHERE id = _lead AND organization_id = _org FOR UPDATE;
  -- coalesce: lead sem responsável dá NULL no IN e NÃO pode passar para corretor (revisão t_2472761a).
  IF _l.id IS NULL OR NOT public.leads_ve_responsavel(_l.responsavel_id) THEN
    RAISE EXCEPTION 'Lead nao encontrado' USING ERRCODE = 'P0002';
  END IF;
  RETURN _l;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_ia_pode_ver(_lead uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND (EXISTS (
    SELECT 1 FROM public.leads l
     WHERE l.id = _lead AND l.organization_id = public.current_org_id()
       AND public.leads_gestor() AND public.leads_ve_responsavel(l.responsavel_id)) OR EXISTS (
    SELECT 1 FROM public.leads l
     WHERE l.id = _lead AND l.organization_id = public.current_org_id()
       AND l.aceito_em IS NOT NULL AND l.no_banco_desde IS NULL
       AND l.responsavel_id IN (SELECT public.leads_responsaveis_visiveis())))
$function$;

CREATE OR REPLACE FUNCTION public.lead_contatos(_ids uuid[])
 RETURNS TABLE(id uuid, telefone text, email text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _org uuid := public.lead_ctx(); _gestor boolean := public.leads_gestor();
BEGIN
  IF _ids IS NULL OR cardinality(_ids) > 500 THEN
    RAISE EXCEPTION 'Lista de leads invalida' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT l.id, l.telefone, l.email FROM public.leads l
   WHERE l.organization_id = _org AND l.id = ANY (_ids)
     AND ((_gestor AND public.leads_ve_responsavel(l.responsavel_id))
          OR (l.aceito_em IS NOT NULL AND l.no_banco_desde IS NULL
              AND l.responsavel_id IN (SELECT public.leads_responsaveis_visiveis())));
END $function$;

CREATE OR REPLACE FUNCTION public.proposta_criar(_capture_id uuid, _lead_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.proposta_ctx(); _me uuid := auth.uid(); _c public.exclusive_captures;
        _l public.leads; _cli public.clientes; _id uuid := gen_random_uuid(); _im jsonb; _o record; _ec text;
        _uf text; _p public.propostas_compra;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _capture_id AND organization_id = _org;
  IF _c.id IS NULL OR NOT public.exclusive_pode_virar_venda(_capture_id, _me) THEN
    RAISE EXCEPTION 'Só o captador, corretores e o gestor da mesma equipe fazem proposta nesta captação (aprovada).'
      USING ERRCODE = '42501';
  END IF;
  IF _lead_id IS NOT NULL THEN
    SELECT * INTO _l FROM public.leads WHERE id = _lead_id AND organization_id = _org;
    IF _l.id IS NULL OR NOT coalesce(public.leads_enabled(), false)
       OR NOT public.leads_ve_responsavel(_l.responsavel_id) THEN
      RAISE EXCEPTION 'Lead não encontrado.' USING ERRCODE = '42501';
    END IF;
    IF _l.cliente_id IS NOT NULL THEN
      SELECT * INTO _cli FROM public.clientes WHERE id = _l.cliente_id AND organization_id = _org;
    END IF;
  END IF;

  _im := CASE WHEN jsonb_typeof(_c.form_data->'imovel') = 'object' THEN _c.form_data->'imovel' ELSE '{}'::jsonb END;
  _uf := upper(btrim(coalesce(_im->>'estado', '')));
  -- Padrões do texto oficial (t_b4e7c368): contrato em 15 dias, proteção das certidões marcada, sinal em 2 dias úteis.
  INSERT INTO public.propostas_compra (id, organization_id, capture_id, lead_id, corretor_id, prazo_contrato_dias,
    certidoes, sinal_prazo_dias, imovel, criado_por)
  VALUES (_id, _org, _c.id, _l.id, _me, 15, 'vendedor_apresenta', 2, jsonb_strip_nulls(jsonb_build_object(
      'codigo', upper(left(replace(_c.id::text, '-', ''), 8)),
      'tipo', nullif(btrim(_im->>'tipo_imovel'), ''), 'endereco', nullif(btrim(_im->>'endereco'), ''),
      'complemento', nullif(btrim(_im->>'complemento'), ''), 'bairro', nullif(btrim(_im->>'bairro'), ''),
      'cidade', nullif(btrim(_im->>'municipio'), ''), 'uf', CASE WHEN _uf ~ '^[A-Z]{2}$' THEN _uf ELSE nullif(btrim(_im->>'estado'), '') END,
      'matricula', nullif(btrim(_im->>'numero_matricula'), ''), 'cartorio', nullif(btrim(_im->>'cartorio_registro'), ''),
      'iptu', nullif(btrim(_im->>'classificacao_fiscal_iptu'), ''), 'valor_anunciado', nullif(btrim(_im->>'valor_imovel'), ''))),
    _me);

  -- Comprador: do lead (nome, celular, e-mail) + cadastro do cliente (CPF/CNPJ, tipo) quando houver.
  PERFORM public.proposta_parte_inserir(_org, _id, 'comprador', 1,
    CASE WHEN _cli.tipo_pessoa IN ('fisica', 'juridica') THEN _cli.tipo_pessoa ELSE 'fisica' END,
    coalesce(nullif(btrim(_cli.razao_social), ''), nullif(btrim(_cli.nome), ''), _l.nome),
    coalesce(_cli.cpf_cnpj, _cli.cnpj), NULL, coalesce(_l.telefone, _cli.telefone), coalesce(_l.email, _cli.email),
    NULL, CASE WHEN _l.id IS NOT NULL THEN 'lead' ELSE 'manual' END);

  -- Vendedores: todos os proprietários da captação (1º sempre; demais com nome), como no "Virou venda".
  FOR _o IN SELECT l.o, l.n FROM jsonb_array_elements(public.exclusive_owner_list(_c.form_data)) WITH ORDINALITY l(o, n)
             WHERE l.n = 1 OR nullif(btrim(coalesce(l.o->>'nome_completo', '')), '') IS NOT NULL LOOP
    _ec := public.proposta_estado_civil(_o.o->>'estado_civil');
    PERFORM public.proposta_parte_inserir(_org, _id, 'vendedor', _o.n::int, 'fisica', _o.o->>'nome_completo',
      _o.o->>'cpf', _ec, _o.o->>'telefone_1', _o.o->>'email', NULL, 'captacao');
    IF public.proposta_precisa_conjuge(_ec) THEN
      PERFORM public.proposta_parte_inserir(_org, _id, 'vendedor_conjuge', _o.n::int, 'fisica', NULL, NULL, NULL,
        NULL, NULL, NULL, 'manual');
    END IF;
  END LOOP;

  -- Corretor do negócio (quem cria): nome e celular do perfil.
  PERFORM public.proposta_parte_inserir(_org, _id, 'corretor', 1, 'fisica', pr.nome, NULL, NULL, pr.telefone, NULL,
    _me, 'perfil') FROM public.profiles pr WHERE pr.id = _me;

  SELECT * INTO _p FROM public.propostas_compra WHERE id = _id;
  PERFORM public.proposta_evento(_p, 'criada', CASE WHEN _l.id IS NOT NULL THEN 'com lead do CRM' END);
  RETURN public.proposta_detalhe(_id);
END $function$;

CREATE OR REPLACE FUNCTION public.lead_avisos_corretor_reservar(_lead uuid)
 RETURNS TABLE(aviso_id uuid, telefone text, texto text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _a record; _tel text; _txt text; _hist text; _hid uuid; _cod integer; _l public.leads; _desde timestamptz;
BEGIN
  FOR _a IN
    SELECT a.id, a.texto, a.evento, a.lead_id, a.organization_id, a.user_id, p.telefone AS fone, c.ia_aceite_whats AS aceite
      FROM public.lead_avisos_corretor a
      JOIN public.lead_config c ON c.organization_id = a.organization_id
      JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
      JOIN public.profiles p ON p.id = a.user_id
     WHERE a.status = 'pendente' AND (_lead IS NULL OR a.lead_id = _lead)
       AND a.created_at > now() - interval '1 day'
       AND ((a.evento IN ('passagem', 'reenvio', 'pronto')
             AND c.ia_aviso_corretor_whats AND c.ia_ativa AND c.ia_canal = 'ziontalk')
         -- t_32f5458d: aviso do C2S (chegada e transferência manual), com chave própria.
         OR (a.evento IN ('c2s', 'transferencia') AND c.c2s_aviso_whats))
       AND l.responsavel_id = a.user_id
       -- o "pronto" só sai depois do 1º aviso (que já leva o resumo e a conversa inteira)
       AND (a.evento <> 'pronto' OR NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor b WHERE b.lead_id = a.lead_id
                                                  AND b.evento IN ('passagem', 'reenvio') AND b.status IN ('pendente', 'enviando')
                                                  AND b.created_at > now() - interval '1 day'))
     ORDER BY a.created_at
     LIMIT 3
     FOR UPDATE OF a SKIP LOCKED
  LOOP
    _tel := regexp_replace(coalesce(_a.fone, ''), '[^0-9]', '', 'g');
    IF _tel !~ '^(55)?[1-9][0-9][0-9]{8,9}$' THEN
      UPDATE public.lead_avisos_corretor SET status = 'sem_telefone' WHERE id = _a.id;
      CONTINUE;
    END IF;
    -- t_32f5458d: 1 mensagem só, com telefone, imóvel e histórico do C2S. Sem código de aceite (já aceito).
    IF _a.evento IN ('c2s', 'transferencia') THEN
      _txt := coalesce(public.lead_c2s_aviso_texto(_a.lead_id, _a.evento = 'transferencia'), _a.texto);
      UPDATE public.lead_avisos_corretor SET status = 'enviando', texto = _txt WHERE id = _a.id;
      aviso_id := _a.id; telefone := _tel; texto := _txt;
      RETURN NEXT;
      CONTINUE;
    END IF;
    _cod := NULL;
    IF _a.aceite THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      IF public.lead_aceite_pendente(_l, _a.user_id) THEN
        _cod := public.lead_aceite_codigo(_a.lead_id, _a.user_id, _a.organization_id);
      END IF;
    END IF;
    IF _a.evento = 'pronto' THEN
      _txt := coalesce(public.lead_aviso_pronto_texto(_a.lead_id, _cod), _a.texto);
    ELSE
      _txt := coalesce(public.lead_aviso_corretor_texto(_a.lead_id, _a.evento = 'reenvio', _cod), _a.texto);
    END IF;
    UPDATE public.lead_avisos_corretor SET status = 'enviando', texto = _txt WHERE id = _a.id;
    aviso_id := _a.id; telefone := _tel; texto := _txt;
    RETURN NEXT;
    -- histórico: 1 por lead, logo depois do aviso; no "pronto", só as mensagens novas desde o 1º aviso
    IF _a.evento = 'pronto' THEN
      SELECT max(coalesce(b.enviado_em, b.created_at)) INTO _desde FROM public.lead_avisos_corretor b
       WHERE b.lead_id = _a.lead_id AND b.evento IN ('passagem', 'reenvio', 'historico');
      _hist := public.lead_aviso_corretor_historico(_a.lead_id, coalesce(_desde, '-infinity'::timestamptz));
    ELSE
      _hist := public.lead_aviso_corretor_historico(_a.lead_id);
    END IF;
    IF _hist IS NOT NULL THEN
      _hid := NULL;
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto, status)
      VALUES (_a.organization_id, _a.lead_id, _a.user_id,
              CASE WHEN _a.evento = 'pronto' THEN 'historico_pronto' ELSE 'historico' END, _hist, 'enviando')
      ON CONFLICT (lead_id, evento) DO NOTHING
      RETURNING id INTO _hid;
      IF _hid IS NOT NULL THEN
        aviso_id := _hid; telefone := _tel; texto := _hist;
        RETURN NEXT;
      END IF;
    END IF;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.minha_imobiliaria_resumo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _org uuid := public.minha_imobiliaria_org();   -- recusa quem não pode ANTES de ler qualquer coisa
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _ini date; _ant_ini date; _ant_fim date; _caps boolean; _leads boolean; _loc boolean; _prazo integer;
  _exc jsonb; _ld jsonb; _vp jsonb; _alu jsonb; _prod jsonb; _novos integer;
BEGIN
  _ini := date_trunc('month', _hoje)::date;
  _ant_ini := (_ini - interval '1 month')::date;
  _ant_fim := least(_ant_ini + (_hoje - _ini), _ini - 1);   -- mesmo período do mês anterior (dia 1 até o dia de hoje)
  SELECT coalesce(bool_or(om.module = 'captacao_exclusiva' AND om.enabled), false),
         coalesce(bool_or(om.module = 'leads' AND om.enabled), false),
         coalesce(bool_or(om.module = 'locacao' AND om.enabled), false)
    INTO _caps, _leads, _loc
    FROM public.organization_modules om WHERE om.organization_id = _org;
  _prazo := coalesce((SELECT lc.prazo_aceite_min FROM public.lead_config lc WHERE lc.organization_id = _org), 30);

  -- Exclusivas (captação conta pela DATA DE APROVAÇÃO; vencimento = data de assinatura + prazo em dias).
  IF _caps THEN
    WITH c AS (
      SELECT x.id, (x.archived_at AT TIME ZONE 'America/Sao_Paulo')::date AS arq, public.exclusive_aprovada_em(x.id) AS ap,
             CASE WHEN x.signed_on IS NOT NULL
                       AND coalesce(x.form_data -> 'condicoes' ->> 'prazo_dias_numero', '') ~ '^[0-9]{1,4}$'
                       AND (x.form_data -> 'condicoes' ->> 'prazo_dias_numero')::int > 0
                  THEN x.signed_on + (x.form_data -> 'condicoes' ->> 'prazo_dias_numero')::int END AS vence,
             coalesce(nullif(btrim(x.form_data -> 'imovel' ->> 'endereco'), ''),
                      nullif(btrim(x.form_data -> 'imovel' ->> 'bairro'), '')) AS imovel
        FROM public.exclusive_captures x
       WHERE x.organization_id = _org AND x.status = 'aprovada' AND x.discarded_at IS NULL),
    venc AS (SELECT c.* FROM c WHERE c.arq IS NULL AND c.vence BETWEEN _hoje AND _hoje + 15)
    SELECT jsonb_build_object(
      'ativas', (SELECT count(*) FROM c WHERE c.arq IS NULL),
      -- shortcut: "ativas 30 dias atrás" reconstrói pelas datas (aprovação e arquivamento); descarte não tem histórico.
      'ativas_30d', (SELECT count(*) FROM c WHERE c.ap <= _hoje - 30 AND (c.arq IS NULL OR c.arq > _hoje - 30)),
      'novas_mes', (SELECT count(*) FROM c WHERE c.ap BETWEEN _ini AND _hoje),
      'novas_ant', (SELECT count(*) FROM c WHERE c.ap BETWEEN _ant_ini AND _ant_fim),
      'vencendo', (SELECT count(*) FROM venc),
      'vencendo_primeira_dias', (SELECT min(venc.vence) - _hoje FROM venc),
      'vencendo_primeira_imovel', (SELECT venc.imovel FROM venc ORDER BY venc.vence, venc.id LIMIT 1))
      INTO _exc;
  END IF;

  -- Leads (simulados fora). No prazo = aceito até "última atribuição (ou criação) + prazo de aceite da imobiliária".
  -- Entram no % só os leads já aceitos ou com o prazo vencido (quem ainda está dentro do prazo não pesa).
  IF _leads THEN
    WITH l AS (
      SELECT x.origem, x.aceito_em, x.etapa, coalesce(x.atribuido_em, x.created_at) AS desde,
             (x.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS dia,
             coalesce(x.atribuido_em, x.created_at) + make_interval(mins => _prazo) AS limite
        FROM public.leads x
       WHERE x.organization_id = _org AND NOT coalesce(x.simulado, false)
         AND (x.created_at >= (_ant_ini::timestamp AT TIME ZONE 'America/Sao_Paulo')
              OR (x.aceito_em IS NULL AND x.etapa NOT IN ('ganho', 'perdido')))),
    espera AS (SELECT l.* FROM l WHERE l.aceito_em IS NULL AND l.etapa NOT IN ('ganho', 'perdido')
                                   AND l.desde < now() - interval '24 hours')
    SELECT jsonb_build_object(
      'prazo_aceite_min', _prazo,
      'sem_atendimento', (SELECT count(*) FROM espera),
      'mais_antigo_horas', (SELECT floor(extract(epoch FROM now() - min(espera.desde)) / 3600)::integer FROM espera),
      'mais_antigo_origem', (SELECT espera.origem FROM espera ORDER BY espera.desde LIMIT 1),
      'recebidos_mes', (SELECT count(*) FROM l WHERE l.dia BETWEEN _ini AND _hoje),
      'recebidos_ant', (SELECT count(*) FROM l WHERE l.dia BETWEEN _ant_ini AND _ant_fim),
      'elegiveis_mes', (SELECT count(*) FROM l WHERE l.dia BETWEEN _ini AND _hoje
                          AND (l.aceito_em IS NOT NULL OR l.limite <= now())),
      'no_prazo_mes', (SELECT count(*) FROM l WHERE l.dia BETWEEN _ini AND _hoje AND l.aceito_em <= l.limite),
      'elegiveis_ant', (SELECT count(*) FROM l WHERE l.dia BETWEEN _ant_ini AND _ant_fim
                          AND (l.aceito_em IS NOT NULL OR l.limite <= now())),
      'no_prazo_ant', (SELECT count(*) FROM l WHERE l.dia BETWEEN _ant_ini AND _ant_fim AND l.aceito_em <= l.limite))
      INTO _ld;
  END IF;

  -- Vendas paradas: em andamento e sem mudança de etapa há mais de 5 dias (mesma régua de "tempo parado").
  WITH v AS (
    SELECT s.id, s.status::text AS status,
           _hoje - (coalesce((SELECT max(h.created_at) FROM public.sale_status_history h WHERE h.sale_id = s.id),
                             s.created_at) AT TIME ZONE 'America/Sao_Paulo')::date AS dias
      FROM public.sales s
     WHERE s.organization_id = _org
       AND s.status NOT IN ('rascunho', 'cancelada', 'arquivada', 'ocorrencia_concluida')),
  p AS (SELECT v.* FROM v WHERE v.dias > 5)
  SELECT jsonb_build_object(
    'qtd', (SELECT count(*) FROM p),
    'maior_dias', (SELECT max(p.dias) FROM p),
    'maior_status', (SELECT p.status FROM p ORDER BY p.dias DESC, p.id LIMIT 1))
    INTO _vp;

  -- Aluguéis em atraso (módulo Locação).
  IF _loc THEN
    SELECT jsonb_build_object('qtd', count(*), 'valor', coalesce(round(sum(c.valor), 2), 0),
                              'maior_dias', max(_hoje - c.vencimento))
      INTO _alu
      FROM public.locacao_cobrancas c
     WHERE c.organization_id = _org AND c.status = 'aberta' AND c.vencimento < _hoje;
  END IF;

  -- Corretores produtivos: corretores ativos + administradores que venderam (decisão de Denis); produtivo = foi
  -- captador ou vendedor de venda válida (assinatura, dia de SP) nos últimos 90 dias. "Antes" = mesma conta 30 dias atrás.
  WITH canon AS (
    SELECT v.data_fechamento AS dia, s.corretor_captador_id AS capt, s.corretor_vendedor_id AS vend
      FROM public.vendas_comerciais_canonicas() v
      JOIN public.sales s ON s.id = v.sale_id
     WHERE s.organization_id = _org AND v.data_fechamento BETWEEN _hoje - 119 AND _hoje),
  pontas AS (SELECT canon.dia, canon.capt AS uid FROM canon WHERE canon.capt IS NOT NULL
             UNION ALL SELECT canon.dia, canon.vend FROM canon WHERE canon.vend IS NOT NULL),
  membros AS (
    SELECT m.user_id, m.created_at,
           EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = m.user_id AND r.organization_id = _org
                     AND r.role = 'corretor') AS corretor,
           EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = m.user_id AND r.organization_id = _org
                     AND r.role IN ('admin', 'super_admin')) AS admin
      FROM public.organization_members m
      JOIN public.profiles pr ON pr.id = m.user_id AND pr.ativo
     WHERE m.organization_id = _org AND m.ativo),
  jan AS (
    SELECT j.k, j.de, j.ate FROM (VALUES ('hoje', _hoje - 89, _hoje), ('ant', _hoje - 119, _hoje - 30)) j(k, de, ate)),
  conta AS (
    SELECT jan.k,
           count(*) FILTER (WHERE mb.corretor OR (mb.admin AND x.vendeu)) AS ativos,
           count(*) FILTER (WHERE (mb.corretor OR mb.admin) AND x.vendeu) AS produtivos,
           count(*) FILTER (WHERE mb.admin AND NOT mb.corretor AND x.vendeu) AS admins
      FROM jan CROSS JOIN membros mb
      CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM pontas pt WHERE pt.uid = mb.user_id
                                            AND pt.dia BETWEEN jan.de AND jan.ate) AS vendeu) x
     GROUP BY jan.k)
  SELECT jsonb_build_object(
    'ativos', (SELECT conta.ativos FROM conta WHERE conta.k = 'hoje'),
    'produtivos', (SELECT conta.produtivos FROM conta WHERE conta.k = 'hoje'),
    'admins_que_venderam', (SELECT conta.admins FROM conta WHERE conta.k = 'hoje'),
    -- shortcut: o "antes" usa quem está ativo HOJE (não há histórico de quem estava ativo 30 dias atrás).
    'ativos_ant', (SELECT conta.ativos FROM conta WHERE conta.k = 'ant'),
    'produtivos_ant', (SELECT conta.produtivos FROM conta WHERE conta.k = 'ant')),
    (SELECT count(*) FROM membros mb
      WHERE mb.corretor AND mb.created_at >= now() - interval '60 days'
        AND NOT EXISTS (SELECT 1 FROM pontas pt WHERE pt.uid = mb.user_id))::integer
    INTO _prod, _novos;

  RETURN jsonb_build_object(
    'hoje', _hoje, 'mes_inicio', _ini, 'ant_inicio', _ant_ini, 'ant_fim', _ant_fim,
    'modulos', jsonb_build_object('captacao', _caps, 'leads', _leads, 'locacao', _loc),
    'exclusivas', _exc, 'leads', _ld, 'vendas_paradas', _vp, 'alugueis', _alu,
    'produtivos', _prod, 'novos_sem_venda', coalesce(_novos, 0));
END $function$;

CREATE OR REPLACE FUNCTION public.lead_ia_passar(_conversa uuid, _motivo text, _resumo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _cv public.lead_conversas; _l public.leads; _g record; _titulo text; _msg text;
  _c public.lead_config; _de text; _cli text;
BEGIN
  SELECT * INTO _cv FROM public.lead_conversas WHERE id = _conversa FOR UPDATE;
  IF _cv.id IS NULL OR _cv.estado <> 'ativa' THEN RETURN; END IF;
  SELECT * INTO _l FROM public.leads WHERE id = _cv.lead_id;
  UPDATE public.lead_conversas
     SET estado = CASE _motivo WHEN 'optout' THEN 'optout' WHEN 'parada_manual' THEN 'parada' ELSE 'passada' END,
         motivo_fim = _motivo, resumo = left(public.lead_ia_mascarar(_resumo), 1000), passo = 'fim', encerrada_em = now(), updated_at = now()
   WHERE id = _cv.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
  VALUES (_cv.organization_id, _cv.lead_id, 'ia', _motivo, auth.uid());
  -- t_ccaa41c0: modo "Nicole passa". Cliente que fala com corretor (qualificado, visita, pediu pessoa, sensível,
  -- conversa longa) vai AGORA para o corretor da passagem; o prazo de aceite conta daqui. Um só sino (abaixo) e,
  -- com ia_aviso_corretor_whats, 1 WhatsApp por lead (lead_avisos_corretor, único por lead+evento).
  SELECT * INTO _c FROM public.lead_config WHERE organization_id = _cv.organization_id;
  IF _c.ia_corretor_passagem_id IS NOT NULL AND _c.ia_ativa AND _l.responsavel_id IS NULL
     AND _l.etapa NOT IN ('ganho', 'perdido')
     AND _motivo IN ('qualificado', 'visita', 'pediu_pessoa', 'sensivel', 'limite')
     AND public.lead_pode_ser_responsavel(_c.ia_corretor_passagem_id, _cv.organization_id) THEN
    _de := CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'banco' END;
    UPDATE public.leads SET responsavel_id = _c.ia_corretor_passagem_id, atribuido_em = now(), aceito_em = NULL,
           ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = tentativas_aceite + 1, updated_at = now()
     WHERE id = _l.id RETURNING * INTO _l;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
    VALUES (_cv.organization_id, _l.id, 'atribuido', _de, _c.ia_corretor_passagem_id::text,
            left('passagem da ' || coalesce(nullif(btrim(_c.ia_nome), ''), 'IA') || ': ' || _motivo, 2000));
    IF _c.ia_aviso_corretor_whats AND NOT _l.simulado THEN
      _cli := split_part(btrim(coalesce(_l.nome, '')), ' ', 1);
      IF btrim(coalesce(_l.nome, '')) ~* '^lead( grupo zap)?$' OR _cli = '' OR _cli ~ '[0-9@/:]' OR char_length(_cli) > 30 THEN
        _cli := 'um cliente';
      ELSE
        _cli := 'o cliente ' || _cli;
      END IF;
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
      VALUES (_cv.organization_id, _l.id, _c.ia_corretor_passagem_id, 'passagem',
              left(coalesce(public.lead_ia_org_nome(_cv.organization_id) || ': ', '')
                   || 'a ' || coalesce(nullif(btrim(_c.ia_nome), ''), 'IA') || ' passou ' || _cli || ' para você. '
                   || 'Veja o resumo no ADM, em Meus leads (aceite em até ' || public.lead_prazo_txt(_c.prazo_aceite_min) || ').', 500))
      ON CONFLICT (lead_id, evento) DO NOTHING;
    END IF;
  -- t_99359490: o lead já foi encaminhado na 1ª resposta (ia_encaminha_cedo). Agora a IA julgou que o cliente está
  -- pronto: 2º aviso ao MESMO corretor ("Cliente pronto" + mensagens novas). Sem redistribuir nem reiniciar o prazo.
  ELSIF coalesce(_c.ia_encaminha_cedo, false) AND _c.ia_aviso_corretor_whats AND _c.ia_ativa AND NOT _l.simulado
     AND _l.responsavel_id IS NOT NULL AND _l.etapa NOT IN ('ganho', 'perdido')
     AND _motivo IN ('qualificado', 'visita', 'pediu_pessoa', 'sensivel', 'limite')
     AND EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = _l.id AND e.tipo = 'ia' AND e.para = 'encaminhado_cedo') THEN
    INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
    VALUES (_cv.organization_id, _l.id, _l.responsavel_id, 'pronto',
            left(coalesce(public.lead_ia_org_nome(_cv.organization_id) || ': ', '') || 'Cliente pronto: '
                 || coalesce(nullif(btrim(public.lead_ia_mascarar(_resumo)), ''), 'veja a conversa no ADM'), 500))
    ON CONFLICT (lead_id, evento) DO NOTHING;
  END IF;
  _titulo := CASE _motivo
    WHEN 'qualificado' THEN 'IA qualificou um lead seu'
    WHEN 'visita' THEN 'Pré-agendamento de visita: confirme com o cliente'
    WHEN 'pediu_pessoa' THEN 'Cliente pediu para falar com o corretor'
    WHEN 'sensivel' THEN 'Atenção: assunto sensível em um lead'
    WHEN 'nao_lead' THEN 'Contato que não é comprador nem locatário'
    WHEN 'sem_interesse' THEN 'Lead disse que não tem interesse'
    WHEN 'optout' THEN 'Lead pediu para não receber mensagens'
    WHEN 'limite' THEN 'Conversa da IA passou para você'
    ELSE 'IA parada neste lead' END;
  _msg := 'Lead "' || _l.nome || '": ' || left(public.lead_ia_mascarar(_resumo), 300) || ' Veja a conversa em Meus leads.';
  IF _l.responsavel_id IS NOT NULL THEN
    PERFORM public.lead_notificar(_l.responsavel_id, _cv.organization_id, _titulo,
      CASE WHEN _l.aceito_em IS NOT NULL THEN _msg
           ELSE 'Lead "' || _l.nome || '": aceite o lead em Meus leads para ver o resumo e a conversa.' END);
  END IF;
  -- Sem responsável, assunto sensível ou contato que não é lead (proprietário, parceiro, fornecedor,
  -- pessoal): gestores e administradores da imobiliária também recebem. No assunto sensível, o
  -- Administrador principal (super_admin da própria imobiliária) também. DISTINCT: 1 aviso por pessoa.
  IF _l.responsavel_id IS NULL OR _motivo IN ('sensivel', 'nao_lead') THEN
    FOR _g IN SELECT DISTINCT r.user_id FROM public.user_roles r
               WHERE r.organization_id = _cv.organization_id
                 AND (r.role::text IN ('admin', 'gestor')
                      OR (_motivo = 'sensivel' AND r.role::text = 'super_admin'))
                 AND r.user_id IS DISTINCT FROM _l.responsavel_id LOOP
      PERFORM public.lead_notificar(_g.user_id, _cv.organization_id, _titulo, _msg);
    END LOOP;
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_painel(_dias integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _desde timestamptz; _r jsonb;
BEGIN
  IF NOT public.leads_gestor() THEN RAISE EXCEPTION 'Apenas gestor ou administrador' USING ERRCODE = '42501'; END IF;
  IF _dias IS NULL OR _dias NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'Periodo invalido' USING ERRCODE = '22023'; END IF;
  _desde := now() - make_interval(days => _dias);
  SELECT jsonb_build_object(
    'dias', _dias,
    'enviados', (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.organization_id = _org AND e.tipo = 'primeira'
                  AND e.status IN ('enviada', 'teste') AND e.created_at >= _desde),
    'enviados_teste', (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.organization_id = _org AND e.tipo = 'primeira'
                  AND e.status = 'teste' AND e.created_at >= _desde),
    'lembretes', (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.organization_id = _org AND e.tipo = 'lembrete'
                  AND e.status IN ('enviada', 'teste') AND e.created_at >= _desde),
    'falhas', (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.organization_id = _org AND e.status = 'falhou'
                  AND e.created_at >= _desde),
    'responderam', count(*) FILTER (WHERE a.respondeu_em IS NOT NULL),
    'voltaram', count(*) FILTER (WHERE a.estado = 'retomado'),
    'visitas', count(*) FILTER (WHERE a.estado = 'retomado' AND (l.etapa = 'visita_agendada' OR cv.motivo_fim = 'visita'
                 OR EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = a.lead_id AND e.tipo = 'ia' AND e.para = 'visita'
                             AND e.created_at >= a.retomado_em))),
    'nao', count(*) FILTER (WHERE a.estado = 'nao'),
    'optouts', count(*) FILTER (WHERE a.estado = 'optout'),
    'frios', count(*) FILTER (WHERE a.estado = 'frio'),
    'aguardando', count(*) FILTER (WHERE a.estado IN ('enviando', 'enviado', 'lembrete')),
    'pausas', (SELECT count(*) FROM public.lead_aquecer_pausas p WHERE p.organization_id = _org AND p.created_at >= _desde),
    'ultima_pausa', (SELECT jsonb_build_object('motivo', p.motivo, 'em', p.created_at, 'retomada_em', p.retomada_em)
                       FROM public.lead_aquecer_pausas p WHERE p.organization_id = _org ORDER BY p.created_at DESC LIMIT 1))
    INTO _r
    FROM public.lead_aquecer a JOIN public.leads l ON l.id = a.lead_id
    LEFT JOIN public.lead_conversas cv ON cv.id = a.conversa_id
   WHERE a.organization_id = _org AND a.created_at >= _desde AND a.enviado_em IS NOT NULL;
  RETURN _r;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_banco_listar()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT (public.leads_gestor() OR public.lead_pode_ser_responsavel(auth.uid(), _org)) THEN
    RAISE EXCEPTION 'Sem acesso ao banco de leads' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'nome', l.nome, 'origem', l.origem, 'etapa', l.etapa, 'no_banco_desde', l.no_banco_desde,
      'created_at', l.created_at, 'com_imovel', l.capture_id IS NOT NULL, 'simulado', l.simulado,
      'mensagem', left(l.mensagem, 280)) ORDER BY l.no_banco_desde DESC)
    FROM (SELECT * FROM public.leads WHERE organization_id = _org AND no_banco_desde IS NOT NULL
            AND etapa NOT IN ('ganho', 'perdido') ORDER BY no_banco_desde DESC LIMIT 300) l), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.lead_pegar(_lead uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _l public.leads;
BEGIN
  IF NOT public.lead_pode_ser_responsavel(_me, _org) THEN
    RAISE EXCEPTION 'Sem papel de atendimento' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _l FROM public.leads WHERE id = _lead AND organization_id = _org FOR UPDATE;
  IF _l.id IS NULL OR _l.no_banco_desde IS NULL OR _l.etapa IN ('ganho', 'perdido') THEN
    RAISE EXCEPTION 'Lead nao esta mais no banco' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.leads SET responsavel_id = _me, atribuido_em = now(), aceito_em = now(),
         ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = 0, updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota, autor_id)
  VALUES (_org, _l.id, 'redistribuido', 'banco', _me::text, 'pegou do banco', _me),
         (_org, _l.id, 'aceite', NULL, _me::text, NULL, _me);
  RETURN _me;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_mandar_banco(_lead uuid, _motivo text, _autor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.leads;
BEGIN
  SELECT * INTO _l FROM public.leads WHERE id = _lead FOR UPDATE;
  IF _l.id IS NULL OR _l.etapa IN ('ganho', 'perdido') OR _l.no_banco_desde IS NOT NULL THEN RETURN; END IF;
  UPDATE public.leads SET responsavel_id = NULL, atribuido_em = NULL, aceito_em = NULL,
         ultima_interacao_em = NULL, tentativas_aceite = 0, no_banco_desde = now(), updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota, autor_id)
  VALUES (_l.organization_id, _l.id, 'devolvido_banco', _l.responsavel_id::text, 'banco', left(_motivo, 2000), _autor);
  PERFORM public.lead_notificar(_l.responsavel_id, _l.organization_id, 'Lead devolvido ao banco',
    'O lead "' || _l.nome || '" voltou para Leads da imobiliária: ' || coalesce(_motivo, '') || '.');
END $function$;
DROP FUNCTION IF EXISTS public.lead_reativo_distribuir(uuid, uuid);
DROP FUNCTION IF EXISTS public.lead_reativo_aviso_texto(uuid);
DROP FUNCTION IF EXISTS public.lead_reativo_placar();
DROP FUNCTION IF EXISTS public.lead_reativo_listar();
DROP FUNCTION IF EXISTS public.lead_reativo_resumo(uuid);
DROP FUNCTION IF EXISTS public.lead_reativo_sou_dono();
DROP FUNCTION IF EXISTS public.lead_reativo_oculto(uuid, boolean, timestamptz);
DROP FUNCTION IF EXISTS public.lead_reativo_e_dono(uuid);
DELETE FROM public.lead_avisos_corretor WHERE evento = 'reativacao';
ALTER TABLE public.lead_avisos_corretor DROP CONSTRAINT IF EXISTS lead_avisos_corretor_evento_check;
ALTER TABLE public.lead_avisos_corretor ADD CONSTRAINT lead_avisos_corretor_evento_check
  CHECK (evento = ANY (ARRAY['passagem', 'reenvio', 'historico', 'pronto', 'historico_pronto', 'c2s', 'transferencia']));
UPDATE public.lead_config SET aquecer_sair_taxa = 0.50 WHERE aquecer_sair_taxa > 0.50;
ALTER TABLE public.lead_config DROP CONSTRAINT IF EXISTS lead_config_aquecer_sair_taxa_chk;
ALTER TABLE public.lead_config
  ADD CONSTRAINT lead_config_aquecer_sair_taxa_chk CHECK (aquecer_sair_taxa IS NULL OR aquecer_sair_taxa BETWEEN 0.05 AND 0.50);
ALTER TABLE public.lead_config DROP COLUMN IF EXISTS reativo_dono_id, DROP COLUMN IF EXISTS reativo_aptos_total;
DROP INDEX IF EXISTS public.leads_reativacao_idx;
ALTER TABLE public.leads DROP COLUMN IF EXISTS reativacao, DROP COLUMN IF EXISTS reativo_distribuido_em;
-- t_b0e29f54: volta o texto da 1ª mensagem de reativação ao corpo de produção de 30/11.
CREATE OR REPLACE FUNCTION public.lead_aquecer_texto(_tipo text, _nome text, _frase text, _ia text, _org text, _semente text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE _h integer := abs(hashtext(coalesce(_semente, ''))); _n text := CASE WHEN coalesce(_nome, '') = '' THEN '' ELSE ', ' || _nome END;
  _a text; _q text; _ab text[]; _qs text[] := ARRAY['Ainda está procurando imóvel?', 'Você segue procurando um imóvel?',
    'Ainda faz sentido eu te ajudar a encontrar um imóvel?'];
  _sair text := ' (Se não quiser mais mensagens, responda SAIR.)';
  _sair2 text := ' Se preferir que eu não escreva mais, é só me avisar.';
BEGIN
  -- t_5fcada08: modo reativação (Denis 27/11): mais curta, pergunta direta, sem tom de propaganda e sem o SAIR em maiúsculas.
  IF _tipo = 'lembrete_reativacao' THEN
    RETURN format('Oi%s! Só confirmando: ainda posso te ajudar a encontrar um imóvel? Um sim ou não já me ajuda.', _n) || _sair2;
  END IF;
  -- Base no piloto (58 envios): "Você chegou a ver" teve menos SAIR e mais retomadas; "Faz um tempinho"/"Lembrei de você"
  -- e "Você segue procurando?" tiveram mais SAIR. Sem a palavra SAIR em maiúsculas (os 17 SAIR foram só "SAIR").
  IF _tipo = 'primeira_reativacao' THEN
    RETURN (ARRAY[
      format('Oi%s! Aqui é a %s, da %s. Você chegou a ver %s com a gente. Ainda está procurando imóvel?', _n, _ia, _org, coalesce(_frase, 'um imóvel')),
      format('Oi%s, tudo bem? Sou a %s, da %s. Um tempo atrás você se interessou por %s. Ainda está procurando imóvel?', _n, _ia, _org, coalesce(_frase, 'um imóvel nosso')),
      format('Olá%s! Aqui é a %s, da %s. Você falou com a gente sobre %s. Ainda faz sentido eu te ajudar a encontrar um imóvel?', _n, _ia, _org, coalesce(_frase, 'um imóvel'))
    ])[1 + _h % 3] || _sair2;
  END IF;
  IF _tipo = 'lembrete' THEN
    RETURN (ARRAY[
      format('Oi%s! Passando só para saber: ainda está procurando imóvel? Pode me responder com um sim ou não.', _n),
      format('Oi%s, tudo bem? Só confirmando se ainda posso te ajudar a encontrar um imóvel. É só responder sim ou não.', _n)
    ])[1 + _h % 2] || _sair;
  END IF;
  _ab := ARRAY[
    format('Oi%s! Aqui é %s, da %s. Você chegou a ver %s com a gente há um tempo.', _n, _ia, _org, coalesce(_frase, 'um imóvel')),
    format('Olá%s, tudo bem? Aqui é %s, da %s. Faz um tempinho que você viu %s com a gente.', _n, _ia, _org, coalesce(_frase, 'um imóvel')),
    format('Oi%s, tudo certo? %s aqui, da %s. Lembrei de você, que viu %s com a gente.', _n, _ia, _org, coalesce(_frase, 'um imóvel'))];
  IF _frase IS NOT NULL THEN
    _ab := _ab || format('Oi%s! Sou %s, da %s. Um tempo atrás você se interessou por um imóvel nosso: %s.', _n, _ia, _org, _frase);
  END IF;
  _a := _ab[1 + _h % cardinality(_ab)];
  _q := _qs[1 + (_h / 7) % cardinality(_qs)];
  RETURN _a || ' ' || _q || _sair;
END $function$;
COMMIT;
