-- Estado de PRODUÇÃO (08/12/2026) das funções que a F1 (t_5e4d5f24) muda ou de que a suíte depende e que a
-- homologação não tem ou tem diferente. Gerado de pg_get_functiondef + dono + proacl da produção (endpoint só
-- leitura). Só roda na homologação, dentro da transação DESFEITA de run-captacao-auto-medir.sh.
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
-- exclusive_aprovar_auto(uuid,text) md5 produção 50b7daac6679a136851101d599d5af43
CREATE OR REPLACE FUNCTION public.exclusive_aprovar_auto(_id uuid, _origem text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _d date; _ator uuid; _detalhe text;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('clicksign', 'manual') THEN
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
-- exclusive_transition(uuid,text,text) md5 produção d1694227e1c42eae02d4eba80eadce4c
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
ALTER FUNCTION public.exclusive_transition(uuid,text,text) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_transition(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO service_role;
-- exclusive_register_document(uuid,text,integer,text,text) md5 produção 2b142e479000c160739463ea18a05ef2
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
    -- PR3b: no fluxo normal o assinado entra só pela Clicksign, que já aprova. Aqui não, para não sobrar
    -- "assinado anexado e não aprovado" (ADR 4).
    RAISE EXCEPTION 'No fluxo normal o contrato assinado chega pela Clicksign';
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
ALTER FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) TO service_role;
-- exclusive_set_signed_on(uuid,date) md5 produção 19ea7e02bb2972ea08f8b91d68432618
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
ALTER FUNCTION public.exclusive_set_signed_on(uuid,date) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_set_signed_on(uuid,date) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_set_signed_on(uuid,date) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_set_signed_on(uuid,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_set_signed_on(uuid,date) TO service_role;
-- exclusive_confirmar_data_assinatura(uuid,date,date) md5 produção 4c0ad0e6c234afa455760e1c91844eef
CREATE OR REPLACE FUNCTION public.exclusive_confirmar_data_assinatura(_id uuid, _date date, _data_pdf date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _uid uuid := auth.uid(); _gestor boolean; _captor boolean;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; _origem text;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _uid IS NULL THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  _gestor := public.exclusive_is_manager(_id, _uid);
  _captor := _c.captor_id = _uid AND public.exclusive_can_view(_id, _uid);
  IF NOT (_gestor OR _captor) OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  -- Confirmação é antes da aprovação; depois dela o gestor usa "Corrigir data" (exclusive_set_signed_on).
  IF _c.status NOT IN ('enviada','em_assinatura') THEN
    RAISE EXCEPTION 'Captação aprovada: só o gestor corrige a data de assinatura';
  END IF;
  -- t_77132312: antes da aprovação, só com o contrato assinado válido anexado.
  IF _c.status <> 'aprovada' AND NOT coalesce(public.exclusive_tem_assinado_valido(_id), false) THEN
    RAISE EXCEPTION 'A data de assinatura só pode ser informada depois que o contrato estiver assinado e anexado';
  END IF;
  IF _date IS NULL OR _date > _hoje OR _date < date '2000-01-01'
     OR (NOT _c.manual AND _date < _c.created_on_sp)
  THEN RAISE EXCEPTION 'Data de assinatura inválida (não pode ser futura nem anterior à criação da captação)'; END IF;
  IF _data_pdf IS NOT NULL AND (_data_pdf > _hoje OR _data_pdf < date '2000-01-01') THEN _data_pdf := NULL; END IF;
  _origem := CASE WHEN _data_pdf IS NULL THEN 'informada (sem data lida do PDF)'
                  WHEN _data_pdf = _date THEN 'lida do PDF assinado e confirmada'
                  ELSE 'corrigida (o PDF indicava ' || to_char(_data_pdf, 'DD/MM/YYYY') || ')' END
          || CASE WHEN _captor AND NOT _gestor THEN ' pelo corretor' ELSE ' pelo gestor' END;
  UPDATE public.exclusive_captures SET signed_on = _date, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history(capture_id, actor_id, action, detail)
    VALUES (_id, _uid, 'data_assinatura', to_char(_date, 'DD/MM/YYYY') || ' · ' || _origem);
END $function$
;
ALTER FUNCTION public.exclusive_confirmar_data_assinatura(uuid,date,date) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_confirmar_data_assinatura(uuid,date,date) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_confirmar_data_assinatura(uuid,date,date) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_confirmar_data_assinatura(uuid,date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_confirmar_data_assinatura(uuid,date,date) TO service_role;
-- exclusive_corrigir_data_assinatura(uuid,date,text) md5 produção daffd75951d42ba7e75f354e45aa8eaf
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
ALTER FUNCTION public.exclusive_corrigir_data_assinatura(uuid,date,text) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_corrigir_data_assinatura(uuid,date,text) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_corrigir_data_assinatura(uuid,date,text) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_corrigir_data_assinatura(uuid,date,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_corrigir_data_assinatura(uuid,date,text) TO service_role;
-- exclusive_venda_ativa(uuid) md5 produção daae5b42949c0c7515ed6905775184e2
CREATE OR REPLACE FUNCTION public.exclusive_venda_ativa(_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'id', s.id,
    'codigo', upper(left(s.id::text, 8)),
    'status', s.status,
    'situacao', public.venda_situacao_captacao(s.status),
    'aberta_por', nullif(btrim(p.nome), ''),
    'aberta_em', (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
    'negociacao_desde', (SELECT (min(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date
                         FROM public.exclusive_history h
                         WHERE h.capture_id = _id AND h.action = 'em_negociacao' AND h.detail = s.id::text),
    'pode_abrir', coalesce(public.can_view_sale(auth.uid(), s.id), false))
  FROM public.sales s
  LEFT JOIN public.profiles p ON p.id = s.corretor_id
  WHERE s.exclusive_capture_id = _id AND s.organization_id = public.current_org_id()
    AND s.status NOT IN ('arquivada', 'cancelada')
  LIMIT 1
$function$
;
ALTER FUNCTION public.exclusive_venda_ativa(uuid) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_venda_ativa(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_venda_ativa(uuid) TO mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_venda_ativa(uuid) TO service_role;
-- is_platform_super_admin(uuid) md5 produção a7c2f24649092bd27161c0683a0eddbe
CREATE OR REPLACE FUNCTION public.is_platform_super_admin(_user uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _user)
     -- t_2566b491 (A1-02): outro usuário só da imobiliária atual de quem chama (t_871047b3) ou para a plataforma.
     AND (auth.uid() IS NULL OR _user IS NOT DISTINCT FROM auth.uid()
          OR EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = auth.uid())
          OR EXISTS (SELECT 1 FROM public.organization_members m
                      WHERE m.user_id = _user AND m.ativo AND m.organization_id = public.current_org_id()))
$function$
;
ALTER FUNCTION public.is_platform_super_admin(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_platform_super_admin(uuid) FROM PUBLIC, anon, authenticated, service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.is_platform_super_admin(uuid) TO postgres;
GRANT EXECUTE ON FUNCTION public.is_platform_super_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_platform_super_admin(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_platform_super_admin(uuid) TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
