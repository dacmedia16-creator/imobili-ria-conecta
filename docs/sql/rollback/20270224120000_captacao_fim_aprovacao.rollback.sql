-- ROLLBACK do PR3b (20270224120000_captacao_fim_aprovacao.sql, SPEC t_9394be96 seção 4.7, cartão t_07a05e76).
-- Rodar SÓ com autorização de Denis. Ordem: banco primeiro (este arquivo), depois reverter o site.
-- 1) Dados: devolve status e signed_on APENAS das linhas de exclusive_migracao_aprovacao_bkp e APENAS se a captação não
--    foi alterada depois da migração (updated_at = migrado_em, status e signed_on iguais aos gravados pela migração).
--    O histórico gerado ('aprovar' da mudança de regra, 'signed_on_preenchido_migracao') FICA (auditoria). Vouchers de
--    foto e avisos já gerados não voltam (seção 4.7). A tabela de apoio fica (auditoria; RLS ligada, sem acesso).
-- 2) Funções: os 4 corpos LITERAIS de produção de 06/12/2026 (md5 abaixo; dono e ACL não mudam com CREATE OR REPLACE).
-- 3) Remove as 3 funções novas e a restrição NOT VALID.
BEGIN;

-- A restrição sai ANTES dos dados: o "antes" pode ter aprovada sem signed_on (legado), que ela recusaria.
ALTER TABLE public.exclusive_captures DROP CONSTRAINT IF EXISTS exclusive_captures_aprovada_signed_on_check;

UPDATE public.exclusive_captures c SET status = b.status_antes, signed_on = b.signed_on_antes, updated_at = now()
  FROM public.exclusive_migracao_aprovacao_bkp b
 WHERE c.id = b.id AND c.organization_id = b.organization_id
   AND c.updated_at = b.migrado_em AND c.status = b.status_depois
   AND c.signed_on IS NOT DISTINCT FROM b.signed_on_depois;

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

DROP FUNCTION IF EXISTS public.exclusive_corrigir_data_assinatura(uuid, date, text);
DROP FUNCTION IF EXISTS public.exclusive_anexar_assinado_externo(uuid, text, text, date);
DROP FUNCTION IF EXISTS public.exclusive_aprovar_auto(uuid, text);

COMMIT;
