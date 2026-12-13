-- Pré-aplicação F2: somente MAX Tecnologia com autorização, psql -XqAt -v ON_ERROR_STOP=1
-- Sessão NÃO isenta já habilitada a SET ROLE postgres, anon e authenticated. Sem criar login/grant.
-- Sem simular envios reais ou usar identidade de cliente. Só contagens e SQLSTATE.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
BEGIN;
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
SET LOCAL client_min_messages=warning;
DO $$ BEGIN
  IF session_user IN ('postgres','supabase_admin') OR (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=session_user)
  THEN RAISE EXCEPTION 'Sessão isenta'; END IF;
END $$;
SET LOCAL ROLE postgres;
CREATE TEMP TABLE f2_antes ON COMMIT DROP AS SELECT
  (SELECT count(*) FROM public.exclusive_captures) AS captacoes,
  (SELECT count(*) FROM public.exclusive_documents) AS documentos,
  (SELECT count(*) FROM public.exclusive_history) AS historico,
  (SELECT count(*) FROM public.exclusive_auto_registro) AS registros;
-- início do corpo conferido
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure))
     IS DISTINCT FROM '82070059f5826e8ecbff1fb883e46a20' THEN
    RAISE EXCEPTION 'exclusive_transition mudou. Confira a definição antes de continuar.';
  END IF;
  IF md5(pg_get_functiondef('public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamptz,boolean)'::regprocedure))
     IS DISTINCT FROM '2d155319ec0b664a99852184f86388ac' THEN
    RAISE EXCEPTION 'exclusive_auto_enviar_gestor mudou. Confira a definição antes de continuar.';
  END IF;
  IF md5(pg_get_functiondef('public.exclusive_aprovar_auto(uuid,text)'::regprocedure))
     IS DISTINCT FROM '3eb88cb7307bf456c29a7bfa56a9c755' THEN
    RAISE EXCEPTION 'exclusive_aprovar_auto mudou. Confira a definição antes de continuar.';
  END IF;
END $guard$;

CREATE FUNCTION public.exclusive_documentos_faltantes(_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _total integer;
  _faltam text[] := '{}';
BEGIN
  SELECT jsonb_array_length(public.exclusive_owner_list(form_data)) INTO STRICT _total
    FROM public.exclusive_captures WHERE id = _id;
  -- Primeiro os proprietários em ordem, depois o imóvel. Nunca incluir dados pessoais.
  FOR _i IN 1.._total LOOP
    IF NOT (EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='cnh')
      OR (EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='rg')
      AND EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='cpf')))
    THEN _faltam := array_append(_faltam, 'RG e CPF ou CNH do proprietário ' || _i); END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=0 AND kind='matricula')
  THEN _faltam := array_append(_faltam, 'Matrícula do imóvel'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=0 AND kind='iptu')
  THEN _faltam := array_append(_faltam, 'IPTU do imóvel'); END IF;
  RETURN _faltam;
END $function$;
-- Interna: só os donos das funções acima (postgres e mt_1b_definer).
REVOKE ALL ON FUNCTION public.exclusive_documentos_faltantes(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_documentos_faltantes(uuid) TO mt_1b_definer, postgres;

CREATE OR REPLACE FUNCTION public.exclusive_transition(_id uuid, _action text, _detail text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _faltam text[]; _c public.exclusive_captures%ROWTYPE; _i integer;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF _action = 'enviar' AND _c.manual THEN
    -- Cadastro manual: contrato assinado + documentos + Plano de Marketing + data de assinatura -> aprovada na hora (PR3b, pergunta 3).
    IF _c.status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id,auth.uid())
      OR nullif(trim(_c.broker_name),'') IS NULL
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='assinado')
    THEN RAISE EXCEPTION 'Anexe o contrato assinado antes de enviar'; END IF;
    _faltam := public.exclusive_documentos_faltantes(_id);
    IF cardinality(_faltam) > 0 THEN
      RAISE EXCEPTION 'Anexe os documentos que faltam antes de enviar: %', array_to_string(_faltam, ', ');
    END IF;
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
    -- A normal continua mostrando só a primeira falta, com as mensagens anteriores.
    _faltam := public.exclusive_documentos_faltantes(_id);
    IF cardinality(_faltam) > 0 THEN
      _i := substring(_faltam[1] FROM '([0-9]+)$')::integer;
      IF _i IS NOT NULL THEN RAISE EXCEPTION 'Anexe RG e CPF ou CNH de cada proprietário (falta o %º)', _i; END IF;
      RAISE EXCEPTION 'Anexe a matrícula e o IPTU do imóvel antes de enviar';
    END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.exclusive_auto_enviar_gestor(_id uuid, _data_errada boolean DEFAULT false, _document_id uuid DEFAULT NULL::uuid, _leitura_em timestamp with time zone DEFAULT NULL::timestamp with time zone, _so_encaminhar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _faltam text[]; _c public.exclusive_captures%ROWTYPE; _d public.exclusive_documents%ROWTYPE; _r jsonb; _n int;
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
     OR coalesce(_data_errada, false) OR coalesce((_r->'motivos_gestor') ? 'G6', false) -- DATA_ERRADA
     OR coalesce(_so_encaminhar, false) THEN -- AUTO_ENCAMINHAR
    -- Mesmas condições do 'enviar' manual de hoje (exclusive_transition), sem aprovar.
    IF NOT coalesce(public.exclusive_is_editor(_id, auth.uid()), false) OR nullif(trim(_c.broker_name), '') IS NULL
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado')
    THEN RAISE EXCEPTION 'Anexe o contrato assinado antes de enviar'; END IF;
    _faltam := public.exclusive_documentos_faltantes(_id);
    IF cardinality(_faltam) > 0 THEN
      RAISE EXCEPTION 'Anexe os documentos que faltam antes de enviar: %', array_to_string(_faltam, ', ');
    END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.exclusive_aprovar_auto(_id uuid, _origem text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _faltam text[]; _c public.exclusive_captures%ROWTYPE; _d date; _ator uuid; _detalhe text;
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
    _faltam := public.exclusive_documentos_faltantes(_id);
    IF cardinality(_faltam) > 0 THEN
      RAISE EXCEPTION 'Anexe os documentos que faltam antes de enviar: %', array_to_string(_faltam, ', ');
    END IF;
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
END $function$;
-- fim do corpo conferido
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.exclusive_documentos_faltantes(uuid)'::regprocedure
      AND provolatile='s' AND prosecdef AND proconfig=ARRAY['search_path=""'])
    OR EXISTS (SELECT FROM pg_proc p WHERE p.oid IN ('public.exclusive_transition(uuid,text,text)'::regprocedure,
        'public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamptz,boolean)'::regprocedure,
        'public.exclusive_aprovar_auto(uuid,text)'::regprocedure)
      AND NOT has_function_privilege(p.proowner,'public.exclusive_documentos_faltantes(uuid)','EXECUTE'))
    OR has_function_privilege('service_role','public.exclusive_documentos_faltantes(uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'Atributos ou acesso'; END IF;
END $$;
-- Chamadas reais ao auxiliar como papéis de cliente. 42501 precisa ser da função.
DO $$ DECLARE papel text; BEGIN
  FOREACH papel IN ARRAY ARRAY['anon','authenticated'] LOOP
    PERFORM set_config('role',papel,true);
    IF current_user<>papel OR NOT has_schema_privilege('public','USAGE')
      OR has_function_privilege('public.exclusive_documentos_faltantes(uuid)','EXECUTE')
    THEN RAISE EXCEPTION 'Permissão inesperada'; END IF;
    BEGIN
      PERFORM public.exclusive_documentos_faltantes(NULL::uuid);
      RAISE EXCEPTION 'Acesso inesperado';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
SET LOCAL ROLE postgres;
CREATE TEMP TABLE f2_impacto ON COMMIT DROP AS
  SELECT count(*) FILTER (WHERE status='aprovada') AS aprovadas,
    count(*) FILTER (WHERE status='aprovada' AND cardinality(public.exclusive_documentos_faltantes(id))>0) AS aprovadas_pendentes,
    count(*) FILTER (WHERE status='enviada') AS enviadas,
    count(*) FILTER (WHERE status='enviada' AND cardinality(public.exclusive_documentos_faltantes(id))>0) AS enviadas_pendentes
  FROM public.exclusive_captures WHERE manual AND archived_at IS NULL AND discarded_at IS NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM f2_impacto WHERE aprovadas>0) OR NOT EXISTS (SELECT FROM f2_antes WHERE
       captacoes=(SELECT count(*) FROM public.exclusive_captures)
   AND documentos=(SELECT count(*) FROM public.exclusive_documents)
   AND historico=(SELECT count(*) FROM public.exclusive_history)
   AND registros=(SELECT count(*) FROM public.exclusive_auto_registro))
   OR EXISTS (SELECT FROM pg_stat_xact_user_tables WHERE schemaname='public' AND n_tup_ins+n_tup_upd+n_tup_del>0)
  THEN RAISE EXCEPTION 'Contagem inesperada'; END IF;
END $$;
SELECT a.*,i.* FROM f2_antes a CROSS JOIN f2_impacto i
\gset f2_
ROLLBACK;
\echo anon=42501 authenticated=42501 escritas=0 captacoes=:f2_captacoes documentos=:f2_documentos historico=:f2_historico registros=:f2_registros aprovadas=:f2_aprovadas aprovadas_pendentes=:f2_aprovadas_pendentes enviadas=:f2_enviadas enviadas_pendentes=:f2_enviadas_pendentes
