-- Estado de PRODUÇÃO (06/12/2026) das funções que o PR3b muda ou de que a suíte depende e que a homologação
-- não tem ou tem diferente (corpo, ACL). Gerado de pg_get_functiondef + proacl + dono da produção (endpoint só
-- leitura). Só roda na homologação, dentro da transação DESFEITA de run-captacao-fim-aprovacao.sh.
-- Funções de papel/contexto (has_any_role, mt_1b_set_org, mt_ctx_org…) ficam com o corpo da homologação: as de
-- produção dependem de tabela que a homologação não tem (user_org_context_sessions), como no PR3a.

-- clicksign_attach_signed(uuid,text,text) md5 produção ee46ce95fe1a4c10752d9ff880bf8ed8
CREATE OR REPLACE FUNCTION public.clicksign_attach_signed(_envelope uuid, _path text, _file_name text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _e public.clicksign_envelopes%ROWTYPE; _st text; _gerado timestamptz; _doc uuid; _mime text;
  _c public.exclusive_captures%ROWTYPE; _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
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
  -- Aprovação automática de toda captação do fluxo normal (t_e433a198, ampliada em t_2cbd375c). Antes de
  -- fechar o envelope, para o aviso "todos assinaram" (gatilho do envelope) já saber que foi aprovada.
  BEGIN
    SELECT * INTO _c FROM public.exclusive_captures WHERE id = _e.capture_id;
    -- Plano de Marketing: MESMA regra de exclusive_plano_ok, escrita aqui porque aquela função tem dono
    -- mt_1b_definer (sem bypass de RLS) e, sem JWT (webhook), não enxerga módulos/ações e responde "ok"
    -- com o Plano vazio. shortcut: se a regra de exclusive_plano_ok mudar, mudar aqui também.
    IF NOT _e.is_test AND NOT _c.manual AND _c.archived_at IS NULL AND _c.discarded_at IS NULL
       AND (NOT (coalesce((SELECT m.enabled FROM public.organization_modules m
                            WHERE m.organization_id = _c.organization_id
                              AND m.module = 'feedback_proprietario'), false)
                 AND EXISTS (SELECT 1 FROM public.owner_feedback_actions a
                              WHERE a.organization_id = _c.organization_id AND a.list = 'marketing' AND a.active))
            OR EXISTS (SELECT 1 FROM public.owner_feedback_actions a
                        WHERE a.organization_id = _c.organization_id AND a.list = 'marketing' AND a.active
                          AND jsonb_typeof(_c.form_data->'dossie') = 'array'
                          AND (_c.form_data->'dossie') ? a.id::text)) THEN
      UPDATE public.exclusive_captures SET status = 'aprovada', updated_at = now(),
        signed_on = coalesce(signed_on, _hoje) WHERE id = _c.id;
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
        VALUES (_c.id,
          -- Autor: o captador se ainda for da imobiliária (gatilho de autoria); senão quem enviou à Clicksign.
          CASE WHEN EXISTS (SELECT 1 FROM public.profiles p
                             WHERE p.id = _c.captor_id AND p.organization_id = _c.organization_id)
               THEN _c.captor_id ELSE _e.created_by END,
          'aprovar', 'Aprovada automaticamente: contrato assinado pela Clicksign e Plano de Marketing marcado');
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'captação: aprovação automática não aconteceu: %', left(SQLERRM, 120);
    -- Deixa rastro na própria captação: o gestor vê no histórico que precisa aprovar pelo botão.
    BEGIN
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
        VALUES (_e.capture_id, _e.created_by, 'aprovacao_auto_falhou',
          'Aprovação automática não aconteceu; aprove pelo botão. Motivo técnico: ' || left(SQLERRM, 120));
    EXCEPTION WHEN others THEN NULL;
    END;
  END;
  UPDATE public.clicksign_envelopes SET status = 'closed', signed_document_id = _doc,
    last_event = 'document_closed', updated_at = now() WHERE id = _envelope;
  RETURN 'attached';
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.clicksign_attach_signed(uuid,text,text) OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.clicksign_attach_signed(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clicksign_attach_signed(uuid,text,text) TO service_role;

-- clicksign_aviso_destinos(clicksign_envelopes,uuid) md5 produção 0f8c0011fd57b219bc98bda83f448b1e
CREATE OR REPLACE FUNCTION public.clicksign_aviso_destinos(_e clicksign_envelopes, _sem uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Venda: lida direto de sales/sale_commission_extras, presa à organização do envelope (sem RLS/usuário).
  -- Regra igual a sale_responsaveis: lançamento -> corretor_id; senão a de sale_corretores (captador,
  -- vendedor e extras corretor_captador/corretor_vendedor; se não houver nenhum, corretor_id).
  WITH v AS (
    SELECT s.id, s.modalidade, s.corretor_id, s.corretor_captador_id, s.corretor_vendedor_id
    FROM public.sales s
    WHERE _e.origem = 'venda' AND s.id = _e.sale_id AND s.organization_id = _e.organization_id
  ), p AS (
    SELECT v.corretor_captador_id AS uid FROM v WHERE v.modalidade::text IS DISTINCT FROM 'lancamento'
    UNION
    SELECT v.corretor_vendedor_id FROM v WHERE v.modalidade::text IS DISTINCT FROM 'lancamento'
    UNION
    SELECT x.user_id FROM public.sale_commission_extras x JOIN v ON v.id = x.sale_id
      WHERE v.modalidade::text IS DISTINCT FROM 'lancamento'
        AND x.organization_id = _e.organization_id AND x.papel IN ('corretor_captador', 'corretor_vendedor')
  ), corretores AS (
    SELECT c.captor_id AS id FROM public.exclusive_captures c
      WHERE _e.origem IS DISTINCT FROM 'venda' AND c.id = _e.capture_id
    UNION
    SELECT v.corretor_id FROM v WHERE v.modalidade::text = 'lancamento'
    UNION
    SELECT p.uid FROM p WHERE p.uid IS NOT NULL
    UNION
    SELECT v.corretor_id FROM v
      WHERE v.modalidade::text IS DISTINCT FROM 'lancamento' AND NOT EXISTS (SELECT 1 FROM p WHERE p.uid IS NOT NULL)
  ), equipes AS (
    SELECT tm.team_id FROM public.team_members tm
      WHERE tm.organization_id = _e.organization_id AND tm.membro_id IN (SELECT id FROM corretores)
  ), todos AS (
    SELECT id FROM corretores
    UNION SELECT t.lider_id FROM public.teams t
      WHERE t.organization_id = _e.organization_id AND t.id IN (SELECT team_id FROM equipes)
    UNION SELECT cl.user_id FROM public.team_co_leaders cl
      WHERE cl.organization_id = _e.organization_id AND cl.team_id IN (SELECT team_id FROM equipes)
    UNION SELECT _e.created_by
  )
  SELECT p.id FROM public.profiles p
  WHERE p.id IN (SELECT id FROM todos WHERE id IS NOT NULL)
    AND p.organization_id = _e.organization_id AND p.ativo IS NOT FALSE
    AND p.id IS DISTINCT FROM _sem
$function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.clicksign_aviso_destinos(clicksign_envelopes,uuid) OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.clicksign_aviso_destinos(clicksign_envelopes,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clicksign_aviso_destinos(clicksign_envelopes,uuid) TO service_role;

-- clicksign_envelope_aviso_trg() md5 produção 86e7d1591ddd51e6bca3598ed3eeca16
CREATE OR REPLACE FUNCTION public.clicksign_envelope_aviso_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r text; _venda boolean := NEW.origem = 'venda'; _auto boolean;
BEGIN
  BEGIN
    _r := public.clicksign_aviso_rotulo(NEW);
    IF NEW.status = 'running' AND OLD.status IS DISTINCT FROM 'running' THEN
      PERFORM public.clicksign_aviso(NEW, 'enviado', 'enviado',
        _r || ': contrato enviado para assinatura',
        'Enviado pela Clicksign' || CASE WHEN NEW.is_test THEN ' (TESTE)' ELSE '' END
          || coalesce('. Prazo para assinar: ' || public.clicksign_data_br(NEW.deadline_at), '') || '.',
        true, NEW.created_by);
    ELSIF NEW.status = 'closed' AND NEW.signed_document_id IS NOT NULL
          AND OLD.signed_document_id IS NULL THEN
      -- Captação já aprovada na mesma transação (clicksign_attach_signed, aprovação automática).
      _auto := NOT _venda AND EXISTS (SELECT 1 FROM public.exclusive_captures c
        WHERE c.id = NEW.capture_id AND c.status = 'aprovada');
      PERFORM public.clicksign_aviso(NEW, 'finalizado',
        CASE WHEN _auto THEN 'aprovada_auto' ELSE 'finalizado' END,
        _r || ': todos assinaram',
        CASE WHEN _venda THEN 'O contrato assinado foi anexado à venda e está disponível para baixar.'
          WHEN _auto THEN 'O contrato assinado está disponível para baixar. A captação foi aprovada automaticamente.'
          ELSE 'O contrato assinado está disponível para baixar. O gestor precisa aprovar a captação.' END,
        true, NULL);
    ELSIF NEW.status = 'canceled' AND OLD.status IS DISTINCT FROM 'canceled' THEN
      IF NEW.last_event = 'refusal' THEN
        PERFORM public.clicksign_aviso(NEW, 'recusado', 'recusado',
          _r || ': assinatura recusada',
          'Um signatário recusou a assinatura na Clicksign e o envio foi cancelado. Confira e envie o contrato de novo.',
          true, NULL);
      ELSIF NEW.last_event = 'deadline' THEN
        PERFORM public.clicksign_aviso(NEW, 'prazo_vencido', 'prazo_vencido',
          _r || ': prazo da assinatura venceu',
          'O prazo na Clicksign venceu sem todas as assinaturas e o envio foi cancelado. Envie o contrato de novo.',
          false, NULL);
      ELSE
        PERFORM public.clicksign_aviso(NEW, 'cancelado', 'cancelado',
          _r || ': assinatura cancelada', 'O envio pela Clicksign foi cancelado.', false, NULL);
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'clicksign aviso falhou: %', left(SQLERRM, 120);
  END;
  RETURN NULL;
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.clicksign_envelope_aviso_trg() OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.clicksign_envelope_aviso_trg() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clicksign_envelope_aviso_trg() TO service_role;

-- exclusive_aprovada_em(uuid) md5 produção a3bb8fe94125913bb2fefed6a4bde53a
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
$function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_aprovada_em(uuid) OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_aprovada_em(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_aprovada_em(uuid) TO service_role;

-- exclusive_register_document(uuid,text,integer,text,text) md5 produção 93283aaf0750fda38543a8940f035892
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
    IF NOT public.exclusive_is_manager(_id, auth.uid()) OR _status NOT IN ('enviada','em_assinatura')
      OR _path !~ '[.]pdf$' THEN RAISE EXCEPTION 'Apenas gestor pode anexar contrato assinado'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='gerado')
    THEN RAISE EXCEPTION 'Gere o contrato pelo sistema antes de anexar a versão assinada'; END IF;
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
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_register_document(uuid,text,integer,text,text) TO service_role;

-- exclusive_set_signed_on(uuid,date) md5 produção 0fd1c6dd503ad2988d6dac4b25d16cd3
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
  IF _c.status = 'aprovada' AND NOT _gestor THEN
    RAISE EXCEPTION 'Captação aprovada: só o gestor corrige a data de assinatura';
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
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_set_signed_on(uuid,date) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_set_signed_on(uuid,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_set_signed_on(uuid,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_set_signed_on(uuid,date) TO service_role;

-- exclusive_transition(uuid,text,text) md5 produção 0c0e744686abfd685a2230bb912f2bd7
CREATE OR REPLACE FUNCTION public.exclusive_transition(_id uuid, _action text, _detail text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _i integer; _d date;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF _action = 'enviar' AND _c.manual THEN
    -- Cadastro manual: contrato assinado + Plano de Marketing.
    IF _c.status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id,auth.uid())
      OR nullif(trim(_c.broker_name),'') IS NULL
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='assinado')
    THEN RAISE EXCEPTION 'Anexe o contrato assinado antes de enviar'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Marque ao menos 1 ação no Plano de Marketing antes de enviar'; END IF;
    UPDATE public.exclusive_captures SET status='enviada', updated_at=now() WHERE id=_id;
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
    IF _c.status NOT IN ('enviada','em_assinatura') OR NOT public.exclusive_is_manager(_id,auth.uid())
      OR NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='assinado')
    THEN RAISE EXCEPTION 'Contrato assinado e aprovação do gestor são necessários'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Plano de Marketing sem ações marcadas: devolva ao corretor para marcar antes de aprovar'; END IF;
    -- Fluxo normal: o contrato assinado tem de ser o gerado pelo sistema (anexado depois dele).
    IF NOT _c.manual AND NOT EXISTS (
      SELECT 1 FROM public.exclusive_documents g JOIN public.exclusive_documents a
        ON a.capture_id = g.capture_id AND a.kind = 'assinado' AND a.created_at >= g.created_at
      WHERE g.capture_id = _id AND g.kind = 'gerado')
    THEN RAISE EXCEPTION 'Gere o contrato pelo sistema e anexe a versão assinada dele antes de aprovar'; END IF;
    -- Manual: vigência conta da data de assinatura escrita no contrato (conferida no cadastro).
    IF _c.manual AND coalesce(_c.form_data->>'data_assinatura','') ~ '^\d{4}-\d{2}-\d{2}$' THEN
      BEGIN
        _d := (_c.form_data->>'data_assinatura')::date;
      EXCEPTION WHEN others THEN _d := NULL;
      END;
      IF _d > _hoje OR _d < date '2000-01-01' THEN _d := NULL; END IF;
    END IF;
    UPDATE public.exclusive_captures SET status='aprovada',updated_at=now(),
      signed_on=coalesce(signed_on,_d,_hoje) WHERE id=_id;
  ELSIF _action = 'devolver' AND _c.status = 'aprovada' THEN
    -- Devolver captação aprovada ao corretor (ALTO-1): só sem venda ativa ligada.
    IF NOT public.exclusive_is_manager(_id,auth.uid()) OR _c.archived_at IS NOT NULL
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
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_transition(uuid,text,text) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_transition(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_transition(uuid,text,text) TO service_role;

-- photo_modulo_ligado(uuid) md5 produção e04352ba7a10f483cfb15791ebc2afad
CREATE OR REPLACE FUNCTION public.photo_modulo_ligado(_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    -- t_2566b491 (A1-02): outra imobiliária responde false para usuário logado que não é da plataforma.
    WHEN auth.uid() IS NOT NULL AND _org IS DISTINCT FROM public.current_org_id()
         AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = auth.uid()) THEN false
    ELSE coalesce((SELECT enabled FROM public.organization_modules
      WHERE organization_id = _org AND module = 'vouchers_fotos'), false)
  END
$function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.photo_modulo_ligado(uuid) OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.photo_modulo_ligado(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.photo_modulo_ligado(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.photo_modulo_ligado(uuid) TO service_role;

-- remax_auto_candidatos(uuid,uuid) md5 produção a998e9fef3eaadf5b2d91136ec3c3715
CREATE OR REPLACE FUNCTION public.remax_auto_candidatos(_org uuid, _capture uuid DEFAULT NULL::uuid)
 RETURNS TABLE(capture_id uuid, code text, code_key text, fonte text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH site AS (SELECT (public.remax_site_last_ok(_org)).id AS id),
  xml AS (SELECT (public.remax_xml_last_ok(_org)).id AS id),
  alvo AS (
    SELECT p.remax_id FROM public.exclusive_captures c
      JOIN public.profiles p ON p.id = c.captor_id AND p.organization_id = c.organization_id
     WHERE _capture IS NOT NULL AND c.id = _capture AND c.organization_id = _org),
  cap AS MATERIALIZED (
    SELECT c.id, p.remax_id AS prefix,
           public.remax_norm_rua(public.remax_endereco_rua(c.form_data->'imovel'->>'endereco')) AS rua,
           public.remax_endereco_numero(c.form_data->'imovel'->>'endereco') AS num,
           public.remax_tipo_grupo(coalesce(
             CASE WHEN jsonb_typeof(c.form_data->'ficha') = 'object' THEN c.form_data->'ficha'->>'tipo' END,
             c.form_data->'imovel'->>'tipo_imovel')) AS tipo,
           public.remax_valor(c.form_data->'imovel'->>'valor_imovel') AS valor
      FROM public.exclusive_captures c
      JOIN public.profiles p ON p.id = c.captor_id AND p.organization_id = c.organization_id AND p.ativo
     WHERE c.organization_id = _org AND c.status = 'aprovada'
       AND c.archived_at IS NULL AND c.discarded_at IS NULL
       AND p.remax_id ~ '^[0-9]{9}$'
       AND (_capture IS NULL OR p.remax_id = (SELECT remax_id FROM alvo))
       AND NOT EXISTS (SELECT 1 FROM public.exclusive_listing_links k
                        WHERE k.capture_id = c.id AND k.status IN ('ativo', 'aguardando_gestor'))
       AND NOT EXISTS (SELECT 1 FROM public.sales v
                        WHERE v.exclusive_capture_id = c.id AND v.status NOT IN ('arquivada', 'cancelada'))),
  anuncio AS MATERIALIZED (
    -- normaliza cada anúncio UMA vez (depois o cruzamento é por igualdade)
    SELECT a.code, a.code_key, a.agent_id, a.preco, a.fonte, public.remax_norm_rua(a.rua) AS rua,
           nullif(ltrim(substring(coalesce(a.numero, '') from '[0-9]+'), '0'), '') AS num,
           public.remax_tipo_grupo(a.tipo) AS tipo
      FROM (SELECT l.code, l.code_key, l.agent_id, l.rua, l.numero, l.tipo, l.preco, 'site'::text AS fonte
              FROM public.remax_site_listings l, site
             WHERE l.organization_id = _org AND l.last_run = site.id AND coalesce(l.transacao, 'venda') = 'venda'
               AND l.agent_id IN (SELECT prefix FROM cap)
            UNION ALL
            SELECT x.code, x.code_key, x.agent_id, x.rua, x.numero, x.tipo, x.preco, 'xml'::text
              FROM public.remax_xml_listings x, xml
             WHERE x.organization_id = _org AND x.last_run = xml.id AND coalesce(x.negocio, 'venda') = 'venda'
               AND x.agent_id IN (SELECT prefix FROM cap)) a
     WHERE a.preco > 0
       AND NOT EXISTS (SELECT 1 FROM public.exclusive_listing_links k
                        WHERE k.organization_id = _org AND k.code_key = a.code_key
                          AND k.status IN ('ativo', 'aguardando_gestor'))),
  par AS (
    SELECT cap.id AS capture_id, min(a.code) AS code, a.code_key,
           string_agg(DISTINCT a.fonte, '+' ORDER BY a.fonte) AS fonte,
           -- desfeito/desligado/recusado antes: esse par nunca volta sozinho
           EXISTS (SELECT 1 FROM public.exclusive_listing_links k
                    WHERE k.capture_id = cap.id AND k.code_key = a.code_key
                      AND k.status IN ('encerrado', 'recusado')) AS bloqueado
      FROM cap
      JOIN anuncio a ON a.agent_id = cap.prefix AND a.rua = cap.rua AND a.num = cap.num AND a.tipo = cap.tipo
     WHERE cap.valor > 0 AND abs(a.preco - cap.valor) <= cap.valor * 0.10
     GROUP BY cap.id, a.code_key),
  contado AS (
    SELECT par.*, count(*) OVER (PARTITION BY par.capture_id) AS n_cap,
           count(*) OVER (PARTITION BY par.code_key) AS n_anuncio
      FROM par)
  SELECT c.capture_id, c.code, c.code_key, c.fonte
    FROM contado c
   WHERE c.n_cap = 1 AND c.n_anuncio = 1 AND NOT c.bloqueado
     AND (_capture IS NULL OR c.capture_id = _capture)
$function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.remax_auto_candidatos(uuid,uuid) OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.remax_auto_candidatos(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remax_auto_candidatos(uuid,uuid) TO service_role;

-- remax_auto_ligar(uuid,uuid,text) md5 produção d2a72e1180f43654e363b98fd18fc680
CREATE OR REPLACE FUNCTION public.remax_auto_ligar(_org uuid, _capture uuid DEFAULT NULL::uuid, _evento text DEFAULT 'manual'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r record; _n int := 0; _captor uuid;
  _ev text := left(coalesce(nullif(btrim(_evento), ''), 'manual'), 40);
BEGIN
  FOR _r IN SELECT * FROM public.remax_auto_candidatos(_org, _capture) LOOP
    BEGIN
      SELECT c.captor_id INTO _captor FROM public.exclusive_captures c WHERE c.id = _r.capture_id FOR UPDATE;
      -- Captação travada: confere a regra INTEIRA de novo só para ela (status, arquivada, descartada, venda,
      -- captador e o anúncio). Mudou algo entre a lista e a trava? Não liga.
      IF NOT EXISTS (SELECT 1 FROM public.remax_auto_candidatos(_org, _r.capture_id) x
                      WHERE x.code_key = _r.code_key) THEN
        CONTINUE;
      END IF;
      INSERT INTO public.exclusive_listing_links (organization_id, capture_id, listing_code, status, outro_id,
        linked_by, origem, regra, fonte, note)
      VALUES (_org, _r.capture_id, _r.code, 'ativo', false, _captor, 'automatica', 'quase_certa_v1', _r.fonte,
        'Ligação automática (' || _ev || ')');
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
      VALUES (_r.capture_id, _captor, 'anuncio_ligado_auto', _r.code || ' · ligado automaticamente (' || _ev
        || '; regra quase_certa_v1: mesmo ID, rua, número, tipo e preço ±10%, candidato único; fonte ' || _r.fonte || ')');
      INSERT INTO public.notifications (user_id, organization_id, exclusive_capture_id, tipo, titulo, mensagem)
      VALUES (_captor, _org, _r.capture_id, 'anuncio_ligado_auto', 'Anúncio ligado à sua captação',
        format('Ligamos sua captação ao anúncio %s. Não é este? Abra a captação e toque em "Desfazer".', _r.code));
      _n := _n + 1;
    EXCEPTION WHEN unique_violation THEN
      NULL; -- outro processo ligou no mesmo instante: não mexe
    END;
  END LOOP;
  RETURN _n;
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.remax_auto_ligar(uuid,uuid,text) OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.remax_auto_ligar(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remax_auto_ligar(uuid,uuid,text) TO service_role;

-- remax_auto_ligar_trg() md5 produção 0b39c173b0bbcfad8042bf5b422a090f
CREATE OR REPLACE FUNCTION public.remax_auto_ligar_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  BEGIN
    IF TG_TABLE_NAME = 'exclusive_captures' THEN
      PERFORM public.remax_auto_ligar(NEW.organization_id, NEW.id, 'aprovacao');
    ELSE
      PERFORM public.remax_auto_ligar(NEW.organization_id, NULL,
        CASE TG_TABLE_NAME WHEN 'remax_site_runs' THEN 'coleta_site' ELSE 'coleta_xml' END);
    END IF;
  EXCEPTION WHEN query_canceled OR others THEN
    RAISE WARNING 'ligação automática do anúncio falhou (%): %', TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END $function$;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.remax_auto_ligar_trg() OWNER TO postgres;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.remax_auto_ligar_trg() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remax_auto_ligar_trg() TO service_role;

DROP TRIGGER IF EXISTS zz_exclusive_captures_auto_ligar ON public.exclusive_captures;
CREATE TRIGGER zz_exclusive_captures_auto_ligar AFTER UPDATE OF status ON public.exclusive_captures FOR EACH ROW WHEN (((new.status = 'aprovada'::text) AND (old.status IS DISTINCT FROM new.status))) EXECUTE FUNCTION remax_auto_ligar_trg();
DROP TRIGGER IF EXISTS zz_exclusive_captures_auto_ligar_ins ON public.exclusive_captures;
CREATE TRIGGER zz_exclusive_captures_auto_ligar_ins AFTER INSERT ON public.exclusive_captures FOR EACH ROW WHEN ((new.status = 'aprovada'::text)) EXECUTE FUNCTION remax_auto_ligar_trg();
ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT IF EXISTS clicksign_whatsapp_fila_evento_check;
ALTER TABLE public.clicksign_whatsapp_fila ADD CONSTRAINT clicksign_whatsapp_fila_evento_check CHECK ((evento = ANY (ARRAY['enviado'::text, 'finalizado'::text, 'recusado'::text, 'prazo_perto'::text, 'aprovada_auto'::text])));
