-- PR3b da SPEC t_9394be96 (item 3 / D6, ADR 4 e 8), cartão t_07a05e76. Aprovado por Denis em 05/12/2026 ("Aprovado tudo").
-- Fim da etapa de aprovação: assinou -> aprovada. Ninguém mais aprova "pelo botão".
-- 1) exclusive_aprovar_auto(_id, _origem): função INTERNA (sem EXECUTE para anon/authenticated/service_role). Valida e
--    aprova; grava o histórico 'aprovar' (auditoria). Portas: 'clicksign' (clicksign_attach_signed), 'manual' (cadastro
--    manual ao enviar: contrato em papel anexado + data obrigatória >= 2000-01-01 e não futura — pergunta 3) e
--    'assinatura_externa' (gestor anexa o PDF assinado fora da Clicksign informando a data — mesma regra da pergunta 3).
-- 2) exclusive_transition: 'aprovar' -> "Ação não permitida" para todos; 'enviar' do cadastro manual aprova na hora;
--    'devolver' numa aprovada (desfazer) só o ADMIN, com motivo e sem venda ativa (pergunta 2). Devolver antes da
--    assinatura (enviada/em_assinatura) continua com o gestor (pergunta 1).
-- 3) clicksign_attach_signed: não engole mais o erro da aprovação (falhou -> a transação desfaz, o webhook tenta de novo).
--    A condição do Plano de Marketing sai (já é exigida no "Enviar"). Envelope de TESTE, cadastro manual, arquivada e
--    descartada continuam só anexando (como hoje).
-- 4) exclusive_anexar_assinado_externo (nova): o gestor anexa o assinado fora da Clicksign com a data -> aprovada.
--    exclusive_register_document deixa de aceitar 'assinado' do fluxo normal (evita "assinado anexado e não aprovado").
-- 5) exclusive_corrigir_data_assinatura (nova, pergunta 11): admin ou gestor/TL da equipe corrige a data da APROVADA com
--    motivo obrigatório e histórico. exclusive_set_signed_on deixa de corrigir aprovada (vale só antes da aprovação).
-- 6) Migração de dados (seções 4.3 e 4.6), idempotente, com backup em exclusive_migracao_aprovacao_bkp, gatilho de
--    ligação automática de anúncio DESLIGADO durante o UPDATE (zero aviso novo). Vouchers de foto: PODEM ser gerados
--    (Denis, 05/12 — o gatilho de fotos fica ligado). CHECK (status <> 'aprovada' OR signed_on IS NOT NULL) NOT VALID.
-- Corpos de partida = pg_get_functiondef da PRODUÇÃO em 06/12/2026 (md5: exclusive_transition 0c0e7446…,
-- clicksign_attach_signed ee46ce95…, exclusive_register_document 93283aaf…, exclusive_set_signed_on 0fd1c6dd…).
-- Atributos de produção mantidos (dono, SECURITY DEFINER, search_path ''); CREATE OR REPLACE preserva a ACL.
-- Não toca vendas_comerciais_canonicas/validas.
-- Rollback: docs/sql/rollback/20270224120000_captacao_fim_aprovacao.rollback.sql
BEGIN;

-- 1) Aprovação automática (interna) ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_aprovar_auto(_id uuid, _origem text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _d date; _ator uuid; _detalhe text;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('clicksign', 'manual', 'assinatura_externa') THEN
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
  ELSIF _origem = 'assinatura_externa' THEN
    _d := _c.signed_on;
  ELSE
    -- Clicksign: o dia em que o envelope fechou (todos assinaram), como hoje.
    _d := coalesce(_c.signed_on, _hoje);
  END IF;
  IF _d IS NULL OR _d > _hoje OR _d < date '2000-01-01' THEN
    RAISE EXCEPTION 'Informe a data de assinatura do contrato (não pode ser futura nem anterior a 01/01/2000)';
  END IF;
  -- Autor: quem agiu (cadastro manual / anexo do gestor). Na Clicksign (sem JWT), como em produção: o captador se ainda
  -- for da imobiliária (gatilho de autoria); senão quem enviou o envelope.
  _ator := CASE WHEN _origem <> 'clicksign' THEN coalesce(auth.uid(), _c.captor_id)
    WHEN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _c.captor_id AND p.organization_id = _c.organization_id)
      THEN _c.captor_id
    ELSE coalesce((SELECT e.created_by FROM public.clicksign_envelopes e WHERE e.capture_id = _id
                    ORDER BY e.created_at DESC LIMIT 1), _c.captor_id) END;
  _detalhe := CASE _origem
    WHEN 'clicksign' THEN 'Aprovada automaticamente: contrato assinado pela Clicksign'
    WHEN 'manual' THEN 'Aprovada automaticamente: cadastro manual com contrato assinado anexado (assinado em '
                        || to_char(_d, 'DD/MM/YYYY') || ')'
    ELSE 'Aprovada automaticamente: contrato assinado fora da Clicksign anexado pelo gestor (assinado em '
         || to_char(_d, 'DD/MM/YYYY') || ')' END;
  UPDATE public.exclusive_captures SET status = 'aprovada', signed_on = _d, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail) VALUES (_id, _ator, 'aprovar', _detalhe);
END $function$
;
REVOKE ALL ON FUNCTION public.exclusive_aprovar_auto(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_aprovar_auto(uuid, text) TO mt_1b_definer;

-- 2) exclusive_transition (produção 0c0e7446…, dono mt_1b_definer) ------------------------------------------------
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
  ELSIF _action = 'devolver' THEN
    IF _c.status NOT IN ('enviada','em_assinatura') OR NOT public.exclusive_is_manager(_id,auth.uid())
      OR nullif(trim(coalesce(_detail,'')),'') IS NULL OR length(_detail) > 1000
    THEN RAISE EXCEPTION 'Informe o motivo da devolução'; END IF;
    UPDATE public.exclusive_captures SET status='devolvida',updated_at=now() WHERE id=_id;
    -- Manual: o contrato assinado é a prova do cadastro e fica; só a normal descarta o PDF.
    DELETE FROM public.exclusive_documents WHERE capture_id=_id
      AND (kind = 'gerado' OR (kind = 'assinado' AND NOT _c.manual));
  ELSE RAISE EXCEPTION 'Ação inválida'; END IF;
  INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
    VALUES (_id,auth.uid(),_action,nullif(trim(coalesce(_detail,'')),''));
END $function$
;

-- 3) clicksign_attach_signed (produção ee46ce95…, dono postgres) --------------------------------------------------
CREATE OR REPLACE FUNCTION public.clicksign_attach_signed(_envelope uuid, _path text, _file_name text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _e public.clicksign_envelopes%ROWTYPE; _st text; _gerado timestamptz; _doc uuid; _mime text;
  _c public.exclusive_captures%ROWTYPE;
BEGIN
  SELECT * INTO _e FROM public.clicksign_envelopes WHERE id = _envelope FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Envelope inexistente'; END IF;
  IF _e.signed_document_id IS NOT NULL THEN RETURN 'already'; END IF;
  -- Prazo vencido/cancelado/recusado antes do "fechou" (ex.: padrão antigo deadline=closed fecha com
  -- assinatura parcial): não anexa, não muda o status cancelado.
  IF _e.status = 'canceled' THEN RETURN 'stale'; END IF;
  SELECT status INTO _st FROM public.exclusive_captures WHERE id = _e.capture_id FOR UPDATE;
  SELECT created_at INTO _gerado FROM public.exclusive_documents
    WHERE id = _e.source_document_id AND capture_id = _e.capture_id AND kind = 'gerado';
  IF _st IS NULL OR _st NOT IN ('enviada','em_assinatura') OR _gerado IS NULL THEN
    UPDATE public.clicksign_envelopes SET status = 'closed', last_event = 'stale', updated_at = now()
      WHERE id = _envelope;
    RETURN 'stale';
  END IF;
  IF EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = _e.capture_id
      AND kind = 'assinado' AND created_at >= _gerado) THEN
    UPDATE public.clicksign_envelopes SET status = 'closed', last_event = 'manual_exists',
      updated_at = now() WHERE id = _envelope;
    RETURN 'manual_exists';
  END IF;
  IF _path !~ ('^' || _e.organization_id::text || '/' || _e.capture_id::text || '/[0-9a-f-]{36}[.]pdf$')
    OR _file_name IS NULL OR length(trim(_file_name)) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'Documento inválido';
  END IF;
  SELECT metadata->>'mimetype' INTO _mime FROM storage.objects
    WHERE bucket_id = 'exclusive-captures' AND name = _path;
  IF _mime IS DISTINCT FROM 'application/pdf' THEN RAISE EXCEPTION 'Arquivo ausente ou formato inválido'; END IF;
  INSERT INTO public.exclusive_documents (capture_id, kind, owner_index, storage_path, file_name, uploaded_by)
    VALUES (_e.capture_id, 'assinado', 0, _path, trim(_file_name), _e.created_by)
    ON CONFLICT (capture_id, kind, owner_index) DO UPDATE
      SET storage_path = excluded.storage_path, file_name = excluded.file_name,
          uploaded_by = excluded.uploaded_by, created_at = now()
    RETURNING id INTO _doc;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_e.capture_id, _e.created_by, 'documento_anexado',
      'assinado:0 (Clicksign, automático' || CASE WHEN _e.is_test THEN ', TESTE' ELSE '' END || ')');
  -- PR3b (ADR 4): aprovação automática SEM engolir erro. Falhou -> a transação inteira desfaz (nada anexado) e a
  -- Clicksign tenta de novo (o webhook é idempotente). Antes de fechar o envelope, para o aviso "todos assinaram"
  -- (gatilho do envelope) já saber que foi aprovada. Envelope de teste, cadastro manual, arquivada e descartada só anexam.
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _e.capture_id;
  IF NOT _e.is_test AND NOT _c.manual AND _c.archived_at IS NULL AND _c.discarded_at IS NULL THEN
    PERFORM public.exclusive_aprovar_auto(_c.id, 'clicksign'); -- SEM_ENGOLIR_ERRO
  END IF;
  UPDATE public.clicksign_envelopes SET status = 'closed', signed_document_id = _doc,
    last_event = 'document_closed', updated_at = now() WHERE id = _envelope;
  RETURN 'attached';
END $function$
;

-- 4a) exclusive_register_document (produção 93283aaf…, dono mt_1b_definer): 'assinado' do fluxo normal sai daqui ------
CREATE OR REPLACE FUNCTION public.exclusive_register_document(_id uuid, _kind text, _owner integer, _path text, _file_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _status text; _manual boolean; _mime text;
BEGIN
  SELECT status, manual INTO _status, _manual FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  -- Comprovante de residência: do imóvel (0) ou de cada proprietário (1..60) — t_8e496afb, t_58effd65.
  IF NOT ((_kind IN ('rg','cpf','cnh') AND _owner BETWEEN 1 AND 60) OR
          (_kind = 'residencia' AND _owner BETWEEN 0 AND 60) OR
          (_kind IN ('iptu','matricula','gerado','assinado') AND _owner = 0))
    OR _file_name IS NULL OR length(trim(_file_name)) NOT BETWEEN 1 AND 180
    OR _path !~ ('^' || public.current_org_id()::text || '/' || _id::text || '/[0-9a-f-]{36}[.](pdf|jpg|jpeg|png|webp)$')
  THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  IF _kind = 'assinado' AND _manual THEN
    -- Cadastro manual: o próprio captador anexa o contrato já assinado (PDF ou foto) antes do envio;
    -- o gestor pode substituir enquanto confere.
    IF NOT (public.exclusive_is_editor(_id, auth.uid())
            OR (public.exclusive_is_manager(_id, auth.uid()) AND _status = 'enviada'))
    THEN RAISE EXCEPTION 'Contrato assinado não pode ser anexado agora'; END IF;
  ELSIF _kind = 'assinado' THEN
    -- PR3b: no fluxo normal o assinado entra pela Clicksign ou por exclusive_anexar_assinado_externo (com a data),
    -- que já aprova. Aqui não, para não sobrar "assinado anexado e não aprovado".
    RAISE EXCEPTION 'Anexe o contrato assinado pelo cartão do gestor, informando a data de assinatura';
  ELSIF _kind = 'gerado' THEN
    -- Contrato é gerado só por gestor, team leader ou ADM, depois do envio. Manual já vem assinado.
    IF _manual OR NOT public.exclusive_is_manager(_id, auth.uid()) OR _status <> 'enviada'
      OR _path !~ '[.]pdf$' THEN RAISE EXCEPTION 'Apenas gestor, team leader ou ADM pode gerar o contrato'; END IF;
  ELSIF NOT public.exclusive_is_editor(_id, auth.uid()) THEN
    RAISE EXCEPTION 'Upload não autorizado';
  END IF;
  SELECT metadata->>'mimetype' INTO _mime FROM storage.objects
    WHERE bucket_id = 'exclusive-captures' AND name = _path;
  IF NOT FOUND OR _mime NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
    OR (_kind = 'gerado' AND _mime <> 'application/pdf')
    OR (_kind = 'assinado' AND NOT _manual AND _mime <> 'application/pdf')
  THEN RAISE EXCEPTION 'Arquivo ausente ou formato inválido'; END IF;
  INSERT INTO public.exclusive_documents(capture_id,kind,owner_index,storage_path,file_name,uploaded_by)
    VALUES (_id,_kind,_owner,_path,trim(_file_name),auth.uid())
    ON CONFLICT (capture_id,kind,owner_index) DO UPDATE
      SET storage_path=excluded.storage_path,file_name=excluded.file_name,
          uploaded_by=excluded.uploaded_by,created_at=now();
  INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
    VALUES (_id,auth.uid(),'documento_anexado',_kind || ':' || _owner::text);
END $function$
;

-- 4b) Assinatura fora da Clicksign: gestor anexa o PDF assinado + data -> aprovada (nova) ---------------------------
CREATE OR REPLACE FUNCTION public.exclusive_anexar_assinado_externo(_id uuid, _path text, _file_name text, _data date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _mime text; _uid uuid := auth.uid();
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _uid IS NULL OR NOT public.exclusive_can_view(_id, _uid) THEN
    RAISE EXCEPTION 'Captação não disponível';
  END IF;
  IF _c.manual OR NOT public.exclusive_is_manager(_id, _uid) OR _c.status NOT IN ('enviada','em_assinatura')
     OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Apenas gestor pode anexar contrato assinado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'gerado') THEN
    RAISE EXCEPTION 'Gere o contrato pelo sistema antes de anexar a versão assinada';
  END IF;
  IF _file_name IS NULL OR length(trim(_file_name)) NOT BETWEEN 1 AND 180
     OR _path !~ ('^' || _c.organization_id::text || '/' || _id::text || '/[0-9a-f-]{36}[.]pdf$') THEN
    RAISE EXCEPTION 'Documento inválido';
  END IF;
  IF _data IS NULL OR _data > _hoje OR _data < date '2000-01-01' OR _data < _c.created_on_sp THEN
    RAISE EXCEPTION 'Data de assinatura inválida (não pode ser futura nem anterior à criação da captação)';
  END IF;
  SELECT metadata->>'mimetype' INTO _mime FROM storage.objects
    WHERE bucket_id = 'exclusive-captures' AND name = _path;
  IF _mime IS DISTINCT FROM 'application/pdf' THEN RAISE EXCEPTION 'Arquivo ausente ou formato inválido'; END IF;
  INSERT INTO public.exclusive_documents (capture_id, kind, owner_index, storage_path, file_name, uploaded_by)
    VALUES (_id, 'assinado', 0, _path, trim(_file_name), _uid)
    ON CONFLICT (capture_id, kind, owner_index) DO UPDATE
      SET storage_path = excluded.storage_path, file_name = excluded.file_name,
          uploaded_by = excluded.uploaded_by, created_at = now();
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, _uid, 'documento_anexado', 'assinado:0 (assinatura fora da Clicksign)');
  UPDATE public.exclusive_captures SET signed_on = _data, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, _uid, 'data_assinatura', to_char(_data, 'DD/MM/YYYY') || ' · informada pelo gestor ao anexar o assinado');
  PERFORM public.exclusive_aprovar_auto(_id, 'assinatura_externa');
END $function$
;
-- Mesmo dono de exclusive_set_signed_on (padrão das RPCs que gravam na captação, como em 20261104140000).
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_anexar_assinado_externo(uuid, text, text, date) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_anexar_assinado_externo(uuid, text, text, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_anexar_assinado_externo(uuid, text, text, date) TO authenticated, service_role;

-- 5a) exclusive_set_signed_on (produção 0fd1c6dd…, dono mt_1b_definer): só antes da aprovação -------------------------
CREATE OR REPLACE FUNCTION public.exclusive_set_signed_on(_id uuid, _date date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _uid uuid := auth.uid(); _gestor boolean; _captor boolean;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  _gestor := public.exclusive_is_manager(_id, _uid);
  _captor := _c.captor_id = _uid AND public.exclusive_can_view(_id, _uid);
  IF NOT (_gestor OR _captor) THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  IF _c.status NOT IN ('enviada','em_assinatura','aprovada') THEN RAISE EXCEPTION 'Captação ainda não foi enviada'; END IF;
  -- PR3b (pergunta 11): na aprovada a data muda o mês em que a captação conta; corrige-se em "Corrigir dados",
  -- com motivo e histórico (exclusive_corrigir_data_assinatura).
  IF _c.status = 'aprovada' THEN
    RAISE EXCEPTION 'Captação aprovada: corrija a data em "Corrigir dados", informando o motivo';
  END IF;
  -- t_77132312: antes da aprovação, só com o contrato assinado válido anexado.
  IF _c.status <> 'aprovada' AND NOT coalesce(public.exclusive_tem_assinado_valido(_id), false) THEN
    RAISE EXCEPTION 'A data de assinatura só pode ser informada depois que o contrato estiver assinado e anexado';
  END IF;
  IF _date IS NULL OR _date > (now() AT TIME ZONE 'America/Sao_Paulo')::date OR _date < date '2000-01-01'
  THEN RAISE EXCEPTION 'Data de assinatura inválida'; END IF;
  UPDATE public.exclusive_captures SET signed_on = _date, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history(capture_id, actor_id, action, detail)
    VALUES (_id, _uid, 'data_assinatura', to_char(_date, 'DD/MM/YYYY'));
END $function$
;

-- 5b) Correção da data de assinatura da aprovada (pergunta 11, nova) -----------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_corrigir_data_assinatura(_id uuid, _date date, _motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _uid uuid := auth.uid();
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _uid IS NULL OR NOT public.exclusive_can_view(_id, _uid) THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  -- Admin (toda a imobiliária) ou gestor/TL da equipe do captador (exclusive_is_manager, já preso à organização).
  IF NOT public.exclusive_is_manager(_id, _uid) THEN
    RAISE EXCEPTION 'Só o administrador ou o gestor da equipe corrige a data de assinatura';
  END IF;
  IF _c.status <> 'aprovada' OR _c.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Só a captação aprovada tem a data de assinatura corrigida aqui';
  END IF;
  IF nullif(trim(coalesce(_motivo, '')), '') IS NULL OR length(_motivo) > 500 THEN
    RAISE EXCEPTION 'Informe o motivo da correção da data';
  END IF;
  IF _date IS NULL OR _date > _hoje OR _date < date '2000-01-01' OR (NOT _c.manual AND _date < _c.created_on_sp) THEN
    RAISE EXCEPTION 'Data de assinatura inválida (não pode ser futura nem anterior à criação da captação)';
  END IF;
  IF _date = _c.signed_on THEN RAISE EXCEPTION 'A data informada é igual à atual'; END IF;
  UPDATE public.exclusive_captures SET signed_on = _date, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, _uid, 'data_assinatura_corrigida',
      'de ' || coalesce(to_char(_c.signed_on, 'DD/MM/YYYY'), 'sem data') || ' para ' || to_char(_date, 'DD/MM/YYYY')
      || ' · motivo: ' || left(trim(_motivo), 500));
END $function$
;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_corrigir_data_assinatura(uuid, date, text) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_corrigir_data_assinatura(uuid, date, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_corrigir_data_assinatura(uuid, date, text) TO authenticated, service_role;

-- 6) Migração de dados (4.3 + 4.6), idempotente -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.exclusive_migracao_aprovacao_bkp (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  status_antes text NOT NULL,
  signed_on_antes date,
  status_depois text NOT NULL,
  signed_on_depois date,
  regra text NOT NULL,
  fonte_data text,
  migrado_em timestamptz NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.exclusive_migracao_aprovacao_bkp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.exclusive_migracao_aprovacao_bkp FROM PUBLIC, anon, authenticated, service_role;

-- Universo e destino de cada captação (somente leitura; o mesmo SELECT gera o antes x depois da entrega).
-- Regras: pendente (enviada/em_assinatura) com assinado válido -> aprovada; devolvida com assinado e data recuperável
-- (signed_on, data do contrato no cadastro, ou "Aprovada antes (assinada em …)") -> aprovada, senão fica devolvida;
-- aprovada sem signed_on -> preenche com o dia do último 'aprovar' (SP) ou do assinado anexado (SP), senão fica nula.
-- Datas só valem entre 01/01/2000 e hoje (São Paulo). Arquivadas e descartadas ficam fora.
DROP TABLE IF EXISTS pg_temp._pr3b_alvos;
CREATE TEMP TABLE _pr3b_alvos ON COMMIT DROP AS
-- ALVOS:INICIO
WITH base AS (
  SELECT c.id, c.organization_id, c.captor_id, c.status, c.signed_on, c.manual,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje,
    CASE WHEN coalesce(c.form_data->>'data_assinatura', '') ~ '^\d{4}-\d{2}-\d{2}$'
          AND pg_input_is_valid(c.form_data->>'data_assinatura', 'date')
         THEN (c.form_data->>'data_assinatura')::date END AS d_form,
    (SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date FROM public.exclusive_history h
      WHERE h.capture_id = c.id AND h.action = 'aprovar') AS d_aprovar,
    (SELECT (max(a.created_at) AT TIME ZONE 'America/Sao_Paulo')::date FROM public.exclusive_documents a
      WHERE a.capture_id = c.id AND a.kind = 'assinado') AS d_doc,
    -- Validação em ISO (AAAA-MM-DD): pg_input_is_valid('17/10/2026', 'date') depende do DateStyle (MDY recusa dia > 12).
    (SELECT CASE WHEN pg_input_is_valid(regexp_replace(substring(h.detail FROM 'assinada em (\d{2}/\d{2}/\d{4})'),
                        '^(\d{2})/(\d{2})/(\d{4})$', '\3-\2-\1'), 'date')
                 THEN regexp_replace(substring(h.detail FROM 'assinada em (\d{2}/\d{2}/\d{4})'),
                        '^(\d{2})/(\d{2})/(\d{4})$', '\3-\2-\1')::date END
       FROM public.exclusive_history h
      WHERE h.capture_id = c.id AND h.action = 'aprovacao_desfeita' AND h.detail ~ 'assinada em \d{2}/\d{2}/\d{4}'
      ORDER BY h.created_at DESC, h.id DESC LIMIT 1) AS d_desfeita,
    EXISTS (SELECT 1 FROM public.exclusive_documents a WHERE a.capture_id = c.id AND a.kind = 'assinado') AS tem_assinado,
    CASE WHEN c.manual
      THEN EXISTS (SELECT 1 FROM public.exclusive_documents a WHERE a.capture_id = c.id AND a.kind = 'assinado')
      ELSE EXISTS (SELECT 1 FROM public.exclusive_documents g JOIN public.exclusive_documents a
                     ON a.capture_id = g.capture_id AND a.kind = 'assinado' AND a.created_at >= g.created_at
                    WHERE g.capture_id = c.id AND g.kind = 'gerado') END AS assinado_valido
  FROM public.exclusive_captures c
  WHERE c.discarded_at IS NULL AND c.archived_at IS NULL
    AND c.status IN ('enviada', 'em_assinatura', 'devolvida', 'aprovada')
), caso AS (
  SELECT b.*,
    CASE WHEN b.status IN ('enviada', 'em_assinatura') AND b.assinado_valido THEN 'pendente_assinada'
         WHEN b.status = 'devolvida' AND b.tem_assinado THEN 'devolvida_com_assinado'
         WHEN b.status = 'devolvida' THEN 'devolvida_sem_assinado'
         WHEN b.status = 'aprovada' AND b.signed_on IS NULL THEN 'aprovada_sem_data' END AS regra,
    CASE WHEN b.d_form BETWEEN date '2000-01-01' AND b.hoje THEN b.d_form END AS v_form,
    CASE WHEN b.d_aprovar BETWEEN date '2000-01-01' AND b.hoje THEN b.d_aprovar END AS v_aprovar,
    CASE WHEN b.d_doc BETWEEN date '2000-01-01' AND b.hoje THEN b.d_doc END AS v_doc,
    CASE WHEN b.d_desfeita BETWEEN date '2000-01-01' AND b.hoje THEN b.d_desfeita END AS v_desfeita
  FROM base b
), destino AS (
  SELECT k.id, k.organization_id, k.captor_id, k.status AS status_antes, k.signed_on AS signed_on_antes, k.regra,
    CASE k.regra
      WHEN 'pendente_assinada' THEN coalesce(k.signed_on, CASE WHEN k.manual THEN k.v_form END, k.v_aprovar, k.v_doc)
      WHEN 'devolvida_com_assinado' THEN coalesce(k.signed_on, k.v_form, k.v_desfeita)
      WHEN 'devolvida_sem_assinado' THEN k.signed_on
      WHEN 'aprovada_sem_data' THEN coalesce(k.v_aprovar, k.v_doc) END AS signed_on_depois,
    CASE WHEN k.signed_on IS NOT NULL THEN NULL
      WHEN k.regra = 'pendente_assinada' THEN
        CASE WHEN k.manual AND k.v_form IS NOT NULL THEN 'data do contrato informada no cadastro'
             WHEN k.v_aprovar IS NOT NULL THEN 'dia do último aprovar no histórico'
             WHEN k.v_doc IS NOT NULL THEN 'dia em que o contrato assinado foi anexado' END
      WHEN k.regra = 'devolvida_com_assinado' THEN
        CASE WHEN k.v_form IS NOT NULL THEN 'data do contrato informada no cadastro'
             WHEN k.v_desfeita IS NOT NULL THEN 'data do histórico Aprovada antes (assinada em …)' END
      WHEN k.regra = 'aprovada_sem_data' THEN
        CASE WHEN k.v_aprovar IS NOT NULL THEN 'dia do último aprovar no histórico'
             WHEN k.v_doc IS NOT NULL THEN 'dia em que o contrato assinado foi anexado' END END AS fonte_data
  FROM caso k WHERE k.regra IS NOT NULL
)
SELECT d.id, d.organization_id, d.captor_id, d.status_antes, d.signed_on_antes, d.regra, d.fonte_data,
  -- Só aprova com data válida (01/01/2000 a hoje, SP); signed_on já gravado e inválido (futuro) deixa como está.
  CASE WHEN d.regra IN ('pendente_assinada', 'devolvida_com_assinado')
        AND d.signed_on_depois BETWEEN date '2000-01-01' AND (now() AT TIME ZONE 'America/Sao_Paulo')::date
       THEN 'aprovada' ELSE d.status_antes END AS status_depois,
  d.signed_on_depois
FROM destino d
-- ALVOS:FIM
;
DELETE FROM _pr3b_alvos WHERE status_depois = status_antes AND signed_on_depois IS NOT DISTINCT FROM signed_on_antes;

-- Zero aviso novo: a ligação automática de anúncio (sino 'anuncio_ligado_auto') não dispara no UPDATE em massa.
-- A próxima coleta do site/XML liga normalmente. O gatilho de vouchers de foto fica LIGADO (Denis, 05/12).
DO $t$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.exclusive_captures'::regclass
              AND tgname = 'zz_exclusive_captures_auto_ligar') THEN
    ALTER TABLE public.exclusive_captures DISABLE TRIGGER zz_exclusive_captures_auto_ligar;
  END IF;
END $t$;

INSERT INTO public.exclusive_migracao_aprovacao_bkp (id, organization_id, status_antes, signed_on_antes, status_depois,
    signed_on_depois, regra, fonte_data, migrado_em)
  SELECT a.id, a.organization_id, a.status_antes, a.signed_on_antes, a.status_depois, a.signed_on_depois, a.regra,
    a.fonte_data, now() FROM _pr3b_alvos a
  -- Rodar de novo não sobrescreve o "antes" original (idempotente).
  ON CONFLICT (id) DO NOTHING;

UPDATE public.exclusive_captures c SET status = a.status_depois, signed_on = a.signed_on_depois, updated_at = now()
  FROM _pr3b_alvos a WHERE c.id = a.id;

INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail, organization_id)
  SELECT a.id, a.captor_id, 'aprovar',
    'Aprovada automaticamente na mudança de regra de 04/12/2026: contrato assinado anexado', a.organization_id
  FROM _pr3b_alvos a WHERE a.status_depois = 'aprovada' AND a.status_antes <> 'aprovada';
INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail, organization_id)
  SELECT a.id, a.captor_id, 'signed_on_preenchido_migracao',
    to_char(a.signed_on_depois, 'DD/MM/YYYY') || ' (' || a.fonte_data || ')', a.organization_id
  FROM _pr3b_alvos a WHERE a.signed_on_antes IS NULL AND a.signed_on_depois IS NOT NULL;

DO $t$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.exclusive_captures'::regclass
              AND tgname = 'zz_exclusive_captures_auto_ligar') THEN
    ALTER TABLE public.exclusive_captures ENABLE TRIGGER zz_exclusive_captures_auto_ligar;
  END IF;
END $t$;

-- Aprovada sempre com data de assinatura daqui em diante (NOT VALID: as antigas sem data ficam até a lista zerar).
DO $t$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.exclusive_captures'::regclass
                  AND conname = 'exclusive_captures_aprovada_signed_on_check') THEN
    ALTER TABLE public.exclusive_captures ADD CONSTRAINT exclusive_captures_aprovada_signed_on_check
      CHECK (status <> 'aprovada' OR signed_on IS NOT NULL) NOT VALID;
  END IF;
END $t$;

COMMIT;
