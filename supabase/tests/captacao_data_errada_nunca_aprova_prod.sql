-- Montagem da suíte captacao_data_errada_nunca_aprova (t_3bf69511): põe as funções do fluxo de envio manual no
-- estado de PRODUÇÃO de 09/12/2026 (pg_get_functiondef + dono + ACL, endpoint só leitura), por cima da cadeia
-- captacao_auto_medir_prod.sql + F1 (20270315120000) + F2 (20270327120000). Só na transação DESFEITA do runner.
-- exclusive_transition(uuid,text,text) md5 produção 82070059f5826e8ecbff1fb883e46a20
CREATE OR REPLACE FUNCTION public.exclusive_transition(_id uuid, _action text, _detail text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _i integer;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF _action = 'enviar' AND _c.manual THEN
    -- Cadastro manual: contrato assinado + Plano de Marketing + data de assinatura -> aprovada na hora (PR3b, pergunta 3).
    IF _c.status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id,auth.uid())
      OR nullif(trim(_c.broker_name),'') IS NULL
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='assinado')
    THEN RAISE EXCEPTION 'Anexe o contrato assinado antes de enviar'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Marque ao menos 1 ação no Plano de Marketing antes de enviar'; END IF;
    UPDATE public.exclusive_captures SET status='enviada', updated_at=now() WHERE id=_id;
    INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
      VALUES (_id,auth.uid(),_action,nullif(trim(coalesce(_detail,'')),''));
    -- t_5e4d5f24 F1: mede o que a aprovação automática com travas faria (modo so_registrar); o envio segue igual.
    PERFORM public.exclusive_auto_registrar(_id, false); -- AUTO_REGISTRA
    PERFORM public.exclusive_aprovar_auto(_id, 'manual');
    RETURN;
  ELSIF _action = 'enviar' THEN
    IF _c.status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id,auth.uid())
      OR nullif(trim(_c.broker_name),'') IS NULL
      OR NOT public.exclusive_required_fields(_c.form_data,_c.broker_cpf,_c.broker_creci)
    THEN RAISE EXCEPTION 'Preencha todos os campos obrigatórios antes do envio'; END IF;
    -- Cada proprietário da lista (1..N) — t_58effd65.
    FOR _i IN 1..jsonb_array_length(public.exclusive_owner_list(_c.form_data)) LOOP
      IF NOT (EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='cnh')
        OR (EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='rg')
        AND EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='cpf')))
      THEN RAISE EXCEPTION 'Anexe RG e CPF ou CNH de cada proprietário (falta o %º)', _i; END IF;
    END LOOP;
    -- Documentos do imóvel obrigatórios no envio (Denis, 15/10/2026). Comprovante de residência segue opcional.
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=0 AND kind='matricula')
      OR NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=0 AND kind='iptu')
    THEN RAISE EXCEPTION 'Anexe a matrícula e o IPTU do imóvel antes de enviar'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Marque ao menos 1 ação no Plano de Marketing antes de enviar'; END IF;
    UPDATE public.exclusive_captures SET status='enviada', updated_at=now() WHERE id=_id;
  ELSIF _action = 'assinatura' THEN
    IF _c.manual OR _c.status <> 'enviada' OR NOT public.exclusive_is_manager(_id,auth.uid())
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='gerado')
    THEN RAISE EXCEPTION 'Gere o contrato antes de enviar para assinatura'; END IF;
    UPDATE public.exclusive_captures SET status='em_assinatura',updated_at=now() WHERE id=_id;
  ELSIF _action = 'aprovar' THEN
    -- PR3b: a aprovação é automática (exclusive_aprovar_auto). Ninguém aprova pelo botão/RPC.
    RAISE EXCEPTION 'Ação não permitida'; -- SEM_APROVAR_MANUAL
  ELSIF _action = 'devolver' AND _c.status = 'aprovada' THEN
    -- Desfazer captação aprovada (PR3b, pergunta 2): só o ADMIN, com motivo e sem venda ativa ligada.
    IF NOT public.exclusive_is_manager(_id,auth.uid())
      OR NOT coalesce(public.has_any_role(auth.uid(), ARRAY['admin','super_admin']::public.app_role[]), false)
    THEN RAISE EXCEPTION 'Só o administrador da imobiliária desfaz uma captação aprovada'; END IF;
    IF _c.archived_at IS NOT NULL
      OR nullif(trim(coalesce(_detail,'')),'') IS NULL OR length(_detail) > 1000
    THEN RAISE EXCEPTION 'Informe o motivo da devolução'; END IF;
    IF public.exclusive_venda_ativa(_id) IS NOT NULL
    THEN RAISE EXCEPTION 'Esta captação tem uma venda ativa ligada. Arquive ou cancele a venda antes de devolver.'; END IF;
    UPDATE public.exclusive_captures SET status='devolvida', signed_on=NULL, updated_at=now() WHERE id=_id;
    -- O contrato assinado fica como histórico; o PDF gerado (sem assinatura) sai para ser refeito.
    DELETE FROM public.exclusive_documents WHERE capture_id=_id AND kind = 'gerado' AND NOT _c.manual;
    INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
      VALUES (_id,auth.uid(),'aprovacao_desfeita',
        'Aprovada antes' || coalesce(' (assinada em ' || to_char(_c.signed_on,'DD/MM/YYYY') || ')','')
        || '; contrato assinado mantido como histórico');
    -- t_5e4d5f24 F1: a medição guarda que o admin desfez esta aprovação.
    IF _c.manual THEN PERFORM public.exclusive_auto_decisao(_id, 'desfeita'); END IF; -- AUTO_DESFEITA
  ELSIF _action = 'devolver' THEN
    IF _c.status NOT IN ('enviada','em_assinatura') OR NOT public.exclusive_is_manager(_id,auth.uid())
      OR nullif(trim(coalesce(_detail,'')),'') IS NULL OR length(_detail) > 1000
    THEN RAISE EXCEPTION 'Informe o motivo da devolução'; END IF;
    -- t_56fe674e (Fatia 2): com envio ativo na Clicksign, devolver deixaria o envelope vivo (os proprietários
    -- poderiam assinar um contrato que saiu da assinatura). Cancela-se antes, pelo "Cancelar envio e corrigir".
    IF EXISTS (SELECT 1 FROM public.clicksign_envelopes e WHERE e.capture_id = _id AND e.status = 'running') -- TRAVA_DEVOLVER
    THEN RAISE EXCEPTION 'Há um envio em andamento na Clicksign. Para devolver, use “Cancelar envio e corrigir”.'; END IF;
    IF EXISTS (SELECT 1 FROM public.clicksign_envelopes e WHERE e.capture_id = _id AND e.status = 'sending') -- TRAVA_DEVOLVER_SENDING
    THEN RAISE EXCEPTION 'O envio para a Clicksign ainda não foi confirmado. Use “Conferir na Clicksign” antes de devolver.'; END IF;
    UPDATE public.exclusive_captures SET status='devolvida',updated_at=now() WHERE id=_id;
    -- Manual: o contrato assinado é a prova do cadastro e fica; só a normal descarta o PDF.
    DELETE FROM public.exclusive_documents WHERE capture_id=_id
      AND (kind = 'gerado' OR (kind = 'assinado' AND NOT _c.manual));
  ELSE RAISE EXCEPTION 'Ação inválida'; END IF;
  INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
    VALUES (_id,auth.uid(),_action,nullif(trim(coalesce(_detail,'')),''));
END $function$
;
ALTER FUNCTION public.exclusive_transition(uuid,text,text) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_transition(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO service_role;

-- exclusive_aprovar_auto(uuid,text) md5 produção 3eb88cb7307bf456c29a7bfa56a9c755
CREATE OR REPLACE FUNCTION public.exclusive_aprovar_auto(_id uuid, _origem text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _d date; _ator uuid; _detalhe text;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  -- B1 (t_2f8dfddf): + 'papel' (captação normal assinada no papel, anexada com a data).
  IF _origem IS NULL OR _origem NOT IN ('clicksign', 'manual', 'papel') THEN
    RAISE EXCEPTION 'Origem de aprovação inválida';
  END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  -- Idempotente: já aprovada não ganha outro histórico.
  IF _c.status = 'aprovada' THEN RETURN; END IF;
  IF _c.status NOT IN ('enviada', 'em_assinatura') OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta captação não pode ser aprovada automaticamente';
  END IF;
  IF (_origem = 'manual') IS DISTINCT FROM _c.manual THEN
    RAISE EXCEPTION 'Origem de aprovação incompatível com a captação';
  END IF;
  -- B1: papel só na assinatura manual (em_assinatura sem envelope Clicksign ativo).
  IF _origem = 'papel' AND (_c.status <> 'em_assinatura' OR EXISTS (SELECT 1 FROM public.clicksign_envelopes e
      WHERE e.capture_id = _id AND e.status IN ('sending', 'running'))) THEN
    RAISE EXCEPTION 'O contrato em papel só aprova com a captação em assinatura manual, sem Clicksign em andamento';
  END IF;
  -- Mesmo critério do banco para "assinado válido": manual = qualquer assinado; normal = assinado depois do gerado.
  IF NOT coalesce(public.exclusive_tem_assinado_valido(_id), false) THEN
    RAISE EXCEPTION 'Anexe o contrato assinado antes';
  END IF;
  IF _origem = 'manual' THEN
    IF coalesce(_c.form_data->>'data_assinatura', '') ~ '^\d{4}-\d{2}-\d{2}$'
       AND pg_input_is_valid(_c.form_data->>'data_assinatura', 'date') THEN
      _d := (_c.form_data->>'data_assinatura')::date;
    END IF;
    _d := coalesce(_c.signed_on, _d);
  ELSIF _origem = 'papel' THEN
    -- B1: a data informada ao anexar (obrigatória; gravada pela porta exclusive_anexar_assinado_papel).
    _d := _c.signed_on;
  ELSE
    -- Clicksign: o dia em que o envelope fechou (todos assinaram), como hoje.
    _d := coalesce(_c.signed_on, _hoje);
  END IF;
  IF _d IS NULL OR _d > _hoje OR _d < date '2000-01-01' THEN
    RAISE EXCEPTION 'Informe a data de assinatura do contrato (não pode ser futura nem anterior a 01/01/2000)';
  END IF;
  -- Autor: quem agiu (cadastro manual). Na Clicksign (sem JWT), como em produção: o captador se ainda
  -- for da imobiliária (gatilho de autoria); senão quem enviou o envelope.
  _ator := CASE WHEN _origem <> 'clicksign' THEN coalesce(auth.uid(), _c.captor_id)
    WHEN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _c.captor_id AND p.organization_id = _c.organization_id)
      THEN _c.captor_id
    ELSE coalesce((SELECT e.created_by FROM public.clicksign_envelopes e WHERE e.capture_id = _id
                    ORDER BY e.created_at DESC LIMIT 1), _c.captor_id) END;
  _detalhe := CASE _origem
    WHEN 'clicksign' THEN 'Aprovada automaticamente: contrato assinado pela Clicksign'
    WHEN 'papel' THEN 'Aprovada automaticamente: contrato assinado em papel anexado'
    ELSE 'Aprovada automaticamente: cadastro manual com contrato assinado anexado (assinado em '
         || to_char(_d, 'DD/MM/YYYY') || ')' END;
  UPDATE public.exclusive_captures SET status = 'aprovada', signed_on = _d, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail) VALUES (_id, _ator, 'aprovar', _detalhe);
END $function$
;
ALTER FUNCTION public.exclusive_aprovar_auto(uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_aprovar_auto(uuid,text) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_aprovar_auto(uuid,text) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_aprovar_auto(uuid,text) TO mt_1b_definer;

-- exclusive_auto_registrar(uuid,boolean) md5 produção 85599d0c41bea89f7c6bc0d58d43035d
CREATE OR REPLACE FUNCTION public.exclusive_auto_registrar(_id uuid, _por_escolha boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _modo text := 'so_registrar'; _r jsonb;
BEGIN
  IF _por_escolha IS NOT TRUE THEN PERFORM public.exclusive_auto_portao(_id); END IF; -- AUTO_PORTAO
  _por_escolha := coalesce(_por_escolha, false) OR coalesce(current_setting('max.auto_por_escolha', true), '') = 'on'; -- AUTO_ESCOLHA
  BEGIN
    SELECT organization_id INTO _org FROM public.exclusive_captures WHERE id = _id;
    IF _org IS NOT NULL THEN
      _modo := coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _org), 'so_registrar');
    END IF;
  EXCEPTION WHEN others THEN _org := NULL; END;
  IF _org IS NULL OR _modo = 'desligado' THEN RETURN coalesce(_modo, 'desligado'); END IF;
  BEGIN
    _r := public.exclusive_auto_avaliar(_id);
    INSERT INTO public.exclusive_auto_registro (capture_id, organization_id, modo, bloqueios, avisos, motivos_gestor,
        destino_previsto, enviado_por_escolha)
      VALUES (_id, _org, _modo,
        ARRAY(SELECT jsonb_array_elements_text(_r->'bloqueios')), ARRAY(SELECT jsonb_array_elements_text(_r->'avisos')),
        ARRAY(SELECT jsonb_array_elements_text(_r->'motivos_gestor')), _r->>'destino', coalesce(_por_escolha, false));
  EXCEPTION WHEN others THEN
    BEGIN
      INSERT INTO public.exclusive_auto_registro (capture_id, organization_id, modo, avisos, destino_previsto,
          enviado_por_escolha)
        VALUES (_id, _org, _modo, ARRAY['erro:' || SQLSTATE], 'erro', coalesce(_por_escolha, false));
    EXCEPTION WHEN others THEN NULL; END;
  END;
  RETURN _modo;
END $function$
;
ALTER FUNCTION public.exclusive_auto_registrar(uuid,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_registrar(uuid,boolean) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_registrar(uuid,boolean) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_registrar(uuid,boolean) TO mt_1b_definer;

-- exclusive_auto_avaliar(uuid) md5 produção 1b2565764a92c9dcd17d40e7e870d9bf
CREATE OR REPLACE FUNCTION public.exclusive_auto_avaliar(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _l public.exclusive_auto_leitura%ROWTYPE; _d public.exclusive_documents%ROWTYPE;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; _tem boolean := false;
  _b text[] := '{}'; _a text[] := '{}'; _g text[] := '{}'; _info text[] := '{}';
  _prazo int; _com text; _ini date; _vence date; _end text; _key text; _cad text[];
  _max boolean := coalesce(public.is_platform_super_admin(auth.uid()), false);
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  -- Matriz §8: quem vê a captação (captador, gestor/TL do time, admin da org) ou a plataforma (MAX, qualquer org).
  IF NOT FOUND OR NOT (public.exclusive_can_view(_id, auth.uid()) OR _max)
  THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF NOT _c.manual THEN RAISE EXCEPTION 'A avaliação vale só para o cadastro manual'; END IF;
  SELECT * INTO _d FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado'
    ORDER BY created_at DESC LIMIT 1;
  -- Leitura de outro arquivo (documento trocado depois da leitura) = sem leitura (trava a: releia).
  IF _d.id IS NOT NULL THEN
    SELECT * INTO _l FROM public.exclusive_auto_leitura WHERE document_id = _d.id AND storage_path = _d.storage_path;
    _tem := FOUND;
  END IF;
  -- Bloqueios (a–d)
  IF _l.legivel IS FALSE OR _l.eh_contrato IS FALSE THEN _b := _b || 'd'::text; END IF;
  IF _l.data_base IS NULL THEN _b := _b || 'a'::text; END IF;
  _prazo := coalesce(_l.prazo_dias, CASE WHEN coalesce(_c.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^\d{1,4}$'
    THEN nullif((_c.form_data->'condicoes'->>'prazo_dias_numero')::int, 0) END);
  _com := coalesce(_l.comissao, nullif(trim(coalesce(_c.form_data->'condicoes'->>'comissao_percentual_numero', '')), ''));
  IF _prazo IS NULL OR _com IS NULL THEN _b := _b || 'b'::text; END IF;
  _ini := coalesce(_l.data_inicio, _l.data_base);
  IF _ini IS NOT NULL AND _prazo IS NOT NULL THEN
    _vence := _ini + _prazo;
    IF _vence < _hoje THEN _b := _b || 'c'::text; END IF;
  END IF;
  -- Avisos (e–h): aprova com selo
  -- Trava e por PROPRIETÁRIO, comparando o PAR (CPF, nome): cada proprietário lido precisa casar com UM mesmo
  -- proprietário do cadastro — CPF lido = CPF dele E nome lido = nome dele. Nomes trocados entre CPFs divergem;
  -- a ordem não importa. Campo não lido (lado vazio do par) não é comparado; campo lido que o cadastro não tem
  -- naquele proprietário diverge (como antes). Um proprietário que confere não encobre outro divergente.
  -- Nada em claro: md5 com md5 (exclusive_auto_par_md5).
  SELECT array_agg(public.exclusive_auto_par_md5(o->>'cpf', o->>'nome_completo'))
    INTO _cad FROM jsonb_array_elements(public.exclusive_owner_list(_c.form_data)) o;
  IF cardinality(_l.proprietario_md5) > 0 AND EXISTS (
       SELECT 1 FROM unnest(_l.proprietario_md5) lido
        WHERE NOT EXISTS (
          SELECT 1 FROM unnest(coalesce(_cad, '{}'::text[])) cad
           WHERE (split_part(lido, '|', 1) = '' OR split_part(lido, '|', 1) = split_part(cad, '|', 1))
             AND (split_part(lido, '|', 2) = '' OR split_part(lido, '|', 2) = split_part(cad, '|', 2))))
  THEN _a := _a || 'e'::text; END IF;
  _end := public.exclusive_norm_address(_c.form_data->'imovel'->>'endereco');
  IF _l.endereco_md5 IS NOT NULL AND _l.endereco_md5 IS DISTINCT FROM md5(_end) THEN _a := _a || 'f'::text; END IF;
  IF _l.assinatura_proprietario IS FALSE THEN _a := _a || 'g'::text; END IF;
  IF _end IS NOT NULL THEN
    _key := _end || '|' || coalesce(public.exclusive_norm_address(_c.form_data->'imovel'->>'complemento'), '')
                 || '|' || coalesce(public.exclusive_norm_address(_c.form_data->'imovel'->>'municipio'), '');
    -- Mesmo critério de exclusive_address_conflicts (ativa, não vencida, mesma imobiliária).
    WITH outras AS (
      SELECT o.captor_id FROM public.exclusive_captures o
       WHERE o.id <> _id AND o.organization_id = _c.organization_id
         AND o.discarded_at IS NULL AND o.archived_at IS NULL
         AND NOT (o.signed_on IS NOT NULL
                  AND (o.form_data->'condicoes'->>'prazo_dias_numero') ~ '^\d+$'
                  AND o.signed_on + (o.form_data->'condicoes'->>'prazo_dias_numero')::int < _hoje)
         AND public.exclusive_norm_address(o.form_data->'imovel'->>'endereco')
             || '|' || coalesce(public.exclusive_norm_address(o.form_data->'imovel'->>'complemento'), '')
             || '|' || coalesce(public.exclusive_norm_address(o.form_data->'imovel'->>'municipio'), '') = _key)
    SELECT CASE WHEN bool_or(captor_id IS DISTINCT FROM _c.captor_id) THEN 'h'
                WHEN count(*) > 0 THEN 'h_mesmo_corretor' END
      INTO _key FROM outras;
    IF _key = 'h' THEN _a := _a || 'h'::text; ELSIF _key IS NOT NULL THEN _info := _info || _key; END IF;
  END IF;
  -- Motivos de revisão do gestor (G1–G7): aprova com selo
  IF extract(year FROM _l.data_corpo) <> extract(year FROM _l.data_registro) THEN _g := _g || 'G1'::text; END IF;
  IF _l.envelope_incompleto IS TRUE THEN _g := _g || 'G2'::text; END IF;
  IF _l.rodadas > 1 THEN _g := _g || 'G3'::text; END IF;
  IF _l.data_manuscrita IS TRUE AND _l.data_fonte IS DISTINCT FROM 'registro' THEN _g := _g || 'G4'::text; END IF;
  IF _l.arquivo_sha256 IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.exclusive_auto_leitura x JOIN public.exclusive_captures o ON o.id = x.capture_id
        WHERE x.organization_id = _c.organization_id AND x.arquivo_sha256 = _l.arquivo_sha256
          AND x.capture_id <> _id AND o.discarded_at IS NULL) THEN _g := _g || 'G5'::text; END IF;
  IF _l.data_contestada THEN _g := _g || 'G6'::text; END IF;
  IF _l.data_fonte = 'corretor' THEN _g := _g || 'G7'::text; END IF;
  -- Saída alinhada à matriz §8: motivos + leitura (datas, prazo, flags) para quem vê a captação; o hash do
  -- arquivo SÓ para a plataforma (MAX). NUNCA md5 de CPF/nome/endereço, para ninguém.
  RETURN jsonb_build_object('bloqueios', to_jsonb(_b), 'avisos', to_jsonb(_a), 'motivos_gestor', to_jsonb(_g),
    'informativos', to_jsonb(_info),
    'destino', CASE WHEN cardinality(_b) > 0 THEN 'bloqueado'
                    WHEN cardinality(_a) + cardinality(_g) > 0 THEN 'selo' ELSE 'auto' END,
    'tem_leitura', _tem, 'data_base', _l.data_base, 'data_fonte', _l.data_fonte, 'vence_em', _vence,
    'data_corpo', _l.data_corpo, 'data_registro', _l.data_registro, 'data_inicio', _l.data_inicio,
    'prazo_dias', _l.prazo_dias, 'comissao', _l.comissao, 'pdf_lido', _l.pdf_lido,
    'registro_lido', _l.registro_lido, 'rodadas', _l.rodadas, 'envelope_incompleto', _l.envelope_incompleto,
    'data_manuscrita', _l.data_manuscrita, 'eh_contrato', _l.eh_contrato, 'legivel', _l.legivel,
    'assinatura_proprietario', _l.assinatura_proprietario)
    || CASE WHEN _max THEN jsonb_build_object('arquivo_sha256', _l.arquivo_sha256) ELSE '{}'::jsonb END;
END $function$
;
ALTER FUNCTION public.exclusive_auto_avaliar(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_avaliar(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_avaliar(uuid) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_avaliar(uuid) TO authenticated;

-- exclusive_auto_portao(uuid) md5 produção 4e06892d7bbc1ca3fd72359642393884
CREATE OR REPLACE FUNCTION public.exclusive_auto_portao(_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r jsonb; _data date;
BEGIN
  -- Só no cadastro manual com a imobiliária em 'valendo'. Fora disso (so_registrar, desligado, sem config): nada.
  IF NOT coalesce((SELECT c.manual AND coalesce((SELECT x.modo FROM public.exclusive_auto_config x
                                                  WHERE x.organization_id = c.organization_id), 'so_registrar') = 'valendo'
                     FROM public.exclusive_captures c WHERE c.id = _id), false)
  THEN RETURN; END IF;
  BEGIN
    _r := public.exclusive_auto_avaliar(_id);
  EXCEPTION WHEN others THEN
    -- Avaliação indisponível: nunca aprova às cegas (o "Enviar para o gestor" continua disponível e não aprova).
    RAISE EXCEPTION 'Não consegui conferir o contrato agora. Tente de novo ou toque em Enviar para o gestor.';
  END;
  IF jsonb_array_length(coalesce(_r->'bloqueios', '[]'::jsonb)) > 0 THEN
    RAISE EXCEPTION 'Este contrato precisa de correção antes do envio (%). Corrija ou toque em Enviar para o gestor.',
      (SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_array_elements_text(_r->'bloqueios') x);
  END IF;
  _data := public.exclusive_auto_data_vigente(_id);
  IF _data IS NULL THEN RAISE EXCEPTION 'Ação não permitida'; END IF;  -- sem bloqueio 'a' sempre há data
  UPDATE public.exclusive_captures SET signed_on = _data WHERE id = _id;  -- AUTO_DATA_SERVIDOR
END $function$
;
ALTER FUNCTION public.exclusive_auto_portao(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_portao(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_portao(uuid) TO postgres;

-- exclusive_auto_enviar(uuid) md5 produção b7634412e6523cf399801d28de233779
CREATE OR REPLACE FUNCTION public.exclusive_auto_enviar(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT _c.manual OR _c.captor_id IS DISTINCT FROM auth.uid()
     OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
     OR NOT coalesce(public.exclusive_can_view(_id, auth.uid()), false)
     OR NOT coalesce(public.exclusive_is_editor(_id, auth.uid()), false)
     OR _c.status NOT IN ('rascunho', 'devolvida')
     OR coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _c.organization_id),
                 'so_registrar') <> 'valendo'
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  PERFORM public.exclusive_transition(_id, 'enviar');
  RETURN jsonb_build_object('status', (SELECT status FROM public.exclusive_captures WHERE id = _id),
    'destino', (SELECT destino_previsto FROM public.exclusive_auto_registro WHERE capture_id = _id
                 ORDER BY criado_em DESC, id LIMIT 1));
END $function$
;
ALTER FUNCTION public.exclusive_auto_enviar(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_enviar(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_enviar(uuid) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_enviar(uuid) TO authenticated;

-- exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamp with time zone,boolean) md5 produção 9dbfb11511681b34f48cee8d6c7df53a
CREATE OR REPLACE FUNCTION public.exclusive_auto_enviar_gestor(_id uuid, _data_errada boolean DEFAULT false, _document_id uuid DEFAULT NULL::uuid, _leitura_em timestamp with time zone DEFAULT NULL::timestamp with time zone, _so_encaminhar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _d public.exclusive_documents%ROWTYPE; _r jsonb; _n int;
  _detalhe text := CASE WHEN coalesce(_data_errada, false)
    THEN 'Enviada ao gestor: o corretor indicou que a data está errada'
    WHEN coalesce(_so_encaminhar, false)
    THEN 'Enviada ao gestor pelo corretor: conferência automática indisponível'
    ELSE 'Enviada ao gestor pelo corretor' END;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR _c.captor_id IS DISTINCT FROM auth.uid() OR NOT _c.manual
     OR _c.status NOT IN ('rascunho', 'devolvida') OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
     OR coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _c.organization_id),
                 'so_registrar') <> 'valendo'
     OR (coalesce(_so_encaminhar, false) AND coalesce(_data_errada, false))
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  IF coalesce(_data_errada, false) THEN
    SELECT * INTO _d FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado'
      ORDER BY created_at DESC LIMIT 1;
    IF _d.id IS NULL OR _document_id IS DISTINCT FROM _d.id OR _leitura_em IS NULL
       OR NOT public.exclusive_auto_data_travada(_id) THEN
      RAISE EXCEPTION 'O contrato mudou desde que a tela abriu. Confira a data de novo.';
    END IF;
    UPDATE public.exclusive_auto_leitura SET data_contestada = true
     WHERE document_id = _d.id AND storage_path = _d.storage_path AND lido_em = _leitura_em;
    GET DIAGNOSTICS _n = ROW_COUNT;
    IF _n <> 1 THEN RAISE EXCEPTION 'O contrato mudou desde que a tela abriu. Confira a data de novo.'; END IF;
  END IF;
  -- Avaliação que falha (erro inesperado) = tratada como bloqueio: vai ao gestor sem aprovar.
  BEGIN
    _r := public.exclusive_auto_avaliar(_id);
  EXCEPTION WHEN others THEN
    _r := jsonb_build_object('bloqueios', jsonb_build_array('erro'), 'destino', 'erro');
  END;
  IF jsonb_array_length(coalesce(_r->'bloqueios', '[]'::jsonb)) > 0
     OR coalesce(_so_encaminhar, false) THEN -- AUTO_ENCAMINHAR
    -- Mesmas condições do 'enviar' manual de hoje (exclusive_transition), sem aprovar.
    IF NOT coalesce(public.exclusive_is_editor(_id, auth.uid()), false) OR nullif(trim(_c.broker_name), '') IS NULL
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado')
    THEN RAISE EXCEPTION 'Anexe o contrato assinado antes de enviar'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Marque ao menos 1 ação no Plano de Marketing antes de enviar'; END IF;
    UPDATE public.exclusive_captures SET status = 'enviada', updated_at = now() WHERE id = _id;
    INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
      VALUES (_id, auth.uid(), 'enviar', _detalhe);
    PERFORM public.exclusive_auto_registrar(_id, true);  -- true explícito: sem portão (não aprova)
  ELSE
    PERFORM set_config('max.auto_por_escolha', 'on', true);
    PERFORM public.exclusive_transition(_id, 'enviar', _detalhe);
    PERFORM set_config('max.auto_por_escolha', 'off', true);
  END IF;
  RETURN jsonb_build_object('status', (SELECT status FROM public.exclusive_captures WHERE id = _id),
                            'destino', _r->>'destino');
END $function$
;
ALTER FUNCTION public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamp with time zone,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamp with time zone,boolean) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamp with time zone,boolean) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamp with time zone,boolean) TO authenticated;

-- exclusive_auto_data_vigente(uuid) md5 produção 83fc535aa0b6fd3eba004196a54841ff
CREATE OR REPLACE FUNCTION public.exclusive_auto_data_vigente(_id uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT l.data_base FROM public.exclusive_auto_leitura l
    JOIN LATERAL (SELECT d.id, d.storage_path FROM public.exclusive_documents d
                   WHERE d.capture_id = _id AND d.kind = 'assinado' ORDER BY d.created_at DESC LIMIT 1) d
      ON d.id = l.document_id AND d.storage_path = l.storage_path
   WHERE l.capture_id = _id
$function$
;
ALTER FUNCTION public.exclusive_auto_data_vigente(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_data_vigente(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_data_vigente(uuid) TO postgres;

-- exclusive_auto_data_travada(uuid) md5 produção 66a7fb80d9a1a968c758c6959f136a6a
CREATE OR REPLACE FUNCTION public.exclusive_auto_data_travada(_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce((
    SELECT c.manual
       AND coalesce((SELECT x.modo FROM public.exclusive_auto_config x WHERE x.organization_id = c.organization_id),
                    'so_registrar') = 'valendo'
       AND EXISTS (SELECT 1 FROM public.exclusive_auto_leitura l
                    JOIN LATERAL (SELECT d.id, d.storage_path FROM public.exclusive_documents d
                                   WHERE d.capture_id = c.id AND d.kind = 'assinado'
                                   ORDER BY d.created_at DESC LIMIT 1) d ON d.id = l.document_id
                   WHERE l.storage_path = d.storage_path AND l.data_base IS NOT NULL
                     AND l.data_fonte IN ('registro', 'corpo'))
      FROM public.exclusive_captures c WHERE c.id = _id), false)
$function$
;
ALTER FUNCTION public.exclusive_auto_data_travada(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_data_travada(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_data_travada(uuid) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_data_travada(uuid) TO mt_1b_definer;

-- exclusive_auto_gravar_leitura(uuid,uuid,text,jsonb) md5 produção e4119e9e48e9c18d401f95b951e37bcf
CREATE OR REPLACE FUNCTION public.exclusive_auto_gravar_leitura(_capture uuid, _doc uuid, _path text, _json jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _d public.exclusive_documents%ROWTYPE; _manual boolean; _id uuid; _base date; _fonte text;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _dt CONSTANT text := '^\d{4}-\d{2}-\d{2}$';
  _corpo date; _reg date; _ini date; _props text[]; _end text; _pl boolean; _rl boolean;
BEGIN
  SELECT * INTO _d FROM public.exclusive_documents WHERE id = _doc AND capture_id = _capture AND kind = 'assinado'
    FOR SHARE;
  SELECT manual INTO _manual FROM public.exclusive_captures WHERE id = _capture;
  IF _d.id IS NULL OR NOT coalesce(_manual, false) THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  IF _path IS NULL OR _d.storage_path IS DISTINCT FROM _path THEN RAISE EXCEPTION 'Documento substituído'; END IF;
  IF jsonb_typeof(_json) <> 'object' THEN RAISE EXCEPTION 'Leitura inválida'; END IF;
  -- Datas: só AAAA-MM-DD válidas, de 2000 em diante e não futuras (início pode ser até 1 ano à frente).
  IF coalesce(_json->>'data_corpo', '') ~ _dt AND pg_input_is_valid(_json->>'data_corpo', 'date') THEN
    _corpo := (_json->>'data_corpo')::date; END IF;
  IF coalesce(_json->>'data_registro', '') ~ _dt AND pg_input_is_valid(_json->>'data_registro', 'date') THEN
    _reg := (_json->>'data_registro')::date; END IF;
  IF coalesce(_json->>'data_inicio', '') ~ _dt AND pg_input_is_valid(_json->>'data_inicio', 'date') THEN
    _ini := (_json->>'data_inicio')::date; END IF;
  IF _corpo > _hoje OR _corpo < date '2000-01-01' THEN _corpo := NULL; END IF;
  IF _reg > _hoje OR _reg < date '2000-01-01' THEN _reg := NULL; END IF;
  IF _ini > _hoje + 366 OR _ini < date '2000-01-01' THEN _ini := NULL; END IF;
  _rl := CASE WHEN jsonb_typeof(_json->'registro_lido') = 'boolean' THEN (_json->>'registro_lido')::boolean END;
  _pl := CASE WHEN jsonb_typeof(_json->'pdf_lido') = 'boolean' THEN (_json->>'pdf_lido')::boolean END;
  -- A regra da data é do servidor TS (captacao-data-base.ts); aqui só se confere que é coerente com a leitura.
  -- Fonte 'corpo' SÓ com ausência confirmada de registro (papel/foto): registro presente (mesmo sem data
  -- confiável) ou falha de leitura do PDF não viram corpo — ficam sem data base (trava a).
  _fonte := _json->>'data_fonte';
  IF _fonte = 'registro' AND _reg IS NOT NULL AND _rl IS TRUE THEN _base := _reg;
  ELSIF _fonte = 'corpo' AND _corpo IS NOT NULL AND _rl IS NOT TRUE AND _pl IS NOT FALSE THEN _base := _corpo;
  ELSE _fonte := NULL; END IF;
  IF _base IS DISTINCT FROM (CASE WHEN coalesce(_json->>'data_base', '') ~ _dt
       AND pg_input_is_valid(_json->>'data_base', 'date') THEN (_json->>'data_base')::date END)
  THEN _base := NULL; _fonte := NULL; END IF;
  SELECT array_agg(DISTINCT p) INTO _props FROM (
    SELECT public.exclusive_auto_par_md5(
             CASE WHEN jsonb_typeof(e->'cpf') = 'string' THEN e->>'cpf' END,
             CASE WHEN jsonb_typeof(e->'nome') = 'string' THEN e->>'nome' END) p
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_json->'proprietarios') = 'array'
                                     THEN _json->'proprietarios' ELSE '[]'::jsonb END) e
     WHERE jsonb_typeof(e) = 'object' LIMIT 60) s
   WHERE p IS NOT NULL;
  _end := public.exclusive_norm_address(_json->>'endereco');
  INSERT INTO public.exclusive_auto_leitura AS l (capture_id, document_id, storage_path, organization_id, arquivo_sha256,
      data_corpo, data_registro, data_inicio, data_base, data_fonte, pdf_lido, registro_lido, rodadas, envelope_incompleto,
      data_manuscrita, eh_contrato, legivel, assinatura_proprietario, prazo_dias, comissao, proprietario_md5, endereco_md5)
  VALUES (_capture, _doc, _d.storage_path, _d.organization_id,
    CASE WHEN coalesce(_json->>'arquivo_sha256', '') ~ '^[0-9a-f]{64}$' THEN _json->>'arquivo_sha256' END,
    _corpo, _reg, _ini, _base, _fonte, _pl, _rl,
    CASE WHEN coalesce(_json->>'rodadas', '') ~ '^\d{1,2}$' THEN (_json->>'rodadas')::int END,
    CASE WHEN jsonb_typeof(_json->'envelope_incompleto') = 'boolean' THEN (_json->>'envelope_incompleto')::boolean END,
    CASE WHEN jsonb_typeof(_json->'data_manuscrita') = 'boolean' THEN (_json->>'data_manuscrita')::boolean END,
    CASE WHEN jsonb_typeof(_json->'eh_contrato') = 'boolean' THEN (_json->>'eh_contrato')::boolean END,
    CASE WHEN jsonb_typeof(_json->'legivel') = 'boolean' THEN (_json->>'legivel')::boolean END,
    CASE WHEN jsonb_typeof(_json->'assinatura_proprietario') = 'boolean' THEN (_json->>'assinatura_proprietario')::boolean END,
    CASE WHEN coalesce(_json->>'prazo_dias', '') ~ '^\d{1,4}$' AND (_json->>'prazo_dias')::int BETWEEN 1 AND 3650
      THEN (_json->>'prazo_dias')::int END,
    CASE WHEN coalesce(_json->>'comissao', '') ~ '^\d{1,2}(,\d{1,2})?$' THEN _json->>'comissao' END,
    _props, CASE WHEN _end IS NOT NULL THEN md5(_end) END)
  ON CONFLICT (document_id) DO UPDATE SET storage_path = excluded.storage_path, arquivo_sha256 = excluded.arquivo_sha256,
    data_corpo = excluded.data_corpo, data_registro = excluded.data_registro, data_inicio = excluded.data_inicio,
    data_base = excluded.data_base, data_fonte = excluded.data_fonte, pdf_lido = excluded.pdf_lido,
    registro_lido = excluded.registro_lido,
    rodadas = excluded.rodadas, envelope_incompleto = excluded.envelope_incompleto,
    data_manuscrita = excluded.data_manuscrita, eh_contrato = excluded.eh_contrato, legivel = excluded.legivel,
    assinatura_proprietario = excluded.assinatura_proprietario, prazo_dias = excluded.prazo_dias,
    comissao = excluded.comissao, proprietario_md5 = excluded.proprietario_md5, endereco_md5 = excluded.endereco_md5,
    data_contestada = false, lido_em = now()
  RETURNING l.id INTO _id;
  RETURN _id;
END $function$
;
ALTER FUNCTION public.exclusive_auto_gravar_leitura(uuid,uuid,text,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_gravar_leitura(uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_gravar_leitura(uuid,uuid,text,jsonb) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_gravar_leitura(uuid,uuid,text,jsonb) TO service_role;

-- exclusive_auto_decisao(uuid,text) md5 produção bab68029b42df27e179ff6951912dd11
CREATE OR REPLACE FUNCTION public.exclusive_auto_decisao(_id uuid, _decisao text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.exclusive_auto_registro SET decisao_final = _decisao
   WHERE id = (SELECT id FROM public.exclusive_auto_registro WHERE capture_id = _id ORDER BY criado_em DESC, id LIMIT 1);
EXCEPTION WHEN others THEN NULL;
END $function$
;
ALTER FUNCTION public.exclusive_auto_decisao(uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exclusive_auto_decisao(uuid,text) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_decisao(uuid,text) TO postgres;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_decisao(uuid,text) TO mt_1b_definer;
