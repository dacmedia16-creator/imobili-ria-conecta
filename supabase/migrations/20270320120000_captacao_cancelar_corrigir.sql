-- Captação: "Cancelar envio e corrigir" (SPEC t_b5013681, cartão t_56fe674e; migration aprovada pelo MAX Principal,
-- aditiva, com rollback). Envelope enviado à Clicksign, ninguém assinou, há dado errado: cancela o envio, a captação
-- volta para "Devolvida" (já editável, sem status novo) com todos os dados, e o fluxo normal recomeça.
-- Rollback: supabase/rollback/20270320120000_captacao_cancelar_corrigir.sql
--
-- 1) clicksign_capture_cancel_authorize(_id) (NOVA, authenticated, chamada pela edge clicksign-manage com o JWT do
--    usuário): quem pode = quem já envia (clicksign_capture_sender_ok) OU o corretor captador que vê a captação
--    (decisão 1 do MAX Principal). Mesma imobiliária (current_org_id), captação não manual/arquivada/descartada, em
--    em_assinatura, envelope running mais recente e sem contrato assinado anexado depois do gerado (R4).
--    Captação já devolvida por este cancelamento (2ª aba) -> devolve already=true (a edge responde "já cancelado").
-- 2) clicksign_capture_canceled_corrigir(_envelope, _actor, _motivo) (NOVA, só service_role): depois que a Clicksign
--    confirmou o cancelamento. Decide pela CAPTAÇÃO (R9: o webhook 'cancel' pode ter marcado o envelope antes):
--    em_assinatura -> devolvida; envelope canceled/corrigir; apaga só o PDF 'gerado'; histórico com o motivo.
--    Idempotente (FOR UPDATE no envelope e na captação): fora de em_assinatura devolve 'already' sem mudar nada.
-- 3) exclusive_transition (Fatia 2, decisão 4): 'devolver' recusa enquanto houver envio running/sending na Clicksign.
--    Corpo = pg_get_functiondef da F1 (md5 d1fcacac1a2211676dd71f81e737baad, após
--    20270315120000_captacao_auto_medir.sql) + TRAVA_DEVOLVER no ramo 'devolver'. Atributos mantidos
--    (SECURITY DEFINER, search_path '', VOLATILE); CREATE OR REPLACE preserva dono e ACL.
-- Nenhuma coluna, política RLS ou função legada além de exclusive_transition muda; o CHECK da fila inclui 'corrigir'.
BEGIN;

-- A fila Clicksign existente (rotina Nitro a cada 5 minutos) passa a aceitar a transição de correção.
-- A chave por envelope + destinatário evita dois avisos em retry/webhook; texto externo não leva motivo.
-- O CHECK é recomposto a partir do VIGENTE (+ 'corrigir'): preserva valores de outras migrations (B1 #544:
-- 'aprovada_papel'), qualquer que seja a ordem.
DO $chk$ DECLARE _v text[]; BEGIN
  SELECT array_agg(DISTINCT m[1] ORDER BY m[1]) INTO _v FROM pg_constraint c,
    regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
    WHERE c.conname = 'clicksign_whatsapp_fila_evento_check' AND c.conrelid = 'public.clicksign_whatsapp_fila'::regclass;
  IF _v IS NULL OR NOT _v @> ARRAY['enviado','finalizado','recusado','prazo_perto','aprovada_auto'] THEN
    RAISE EXCEPTION 'clicksign_whatsapp_fila_evento_check inesperado: %', _v;
  END IF;
  _v := (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(_v || ARRAY['corrigir']) x);
  ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT clicksign_whatsapp_fila_evento_check;
  EXECUTE format('ALTER TABLE public.clicksign_whatsapp_fila ADD CONSTRAINT clicksign_whatsapp_fila_evento_check CHECK (evento IN (%s))',
    (SELECT string_agg(quote_literal(x), ',' ORDER BY x) FROM unnest(_v) x));
END $chk$;

-- 1) Autorização (JWT do usuário) ------------------------------------------------------------------------------
CREATE FUNCTION public.clicksign_capture_cancel_authorize(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := public.current_org_id(); _uid uuid := auth.uid();
  _c public.exclusive_captures%ROWTYPE; _e public.clicksign_envelopes%ROWTYPE; _gerado timestamptz;
BEGIN
  IF _uid IS NULL OR _org IS NULL THEN RAISE EXCEPTION 'Sem acesso a esta captação'; END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id AND organization_id = _org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF NOT public.exclusive_actor_active(_uid) OR NOT (
    coalesce(public.exclusive_can_view(_id, _uid), false)
    OR (public.has_any_role(_uid, ARRAY['juridico']::public.app_role[])
        AND coalesce(public.clicksign_capture_sender_ok(_uid, _id), false))) THEN
    RAISE EXCEPTION 'Captação não disponível';
  END IF;
  IF NOT (coalesce(public.clicksign_capture_sender_ok(_uid, _id), false)
      OR (_c.captor_id = _uid AND coalesce(public.exclusive_can_view(_id, _uid), false))) THEN
    RAISE EXCEPTION 'Só o gestor, o team leader, o jurídico, o ADM ou o corretor captador cancelam o envio';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clicksign_org_settings s WHERE s.organization_id = _org
      AND s.enabled AND s.access_token_secret_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Clicksign não está habilitada para esta imobiliária';
  END IF;
  IF _c.manual OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Captação não disponível';
  END IF;
  SELECT * INTO _e FROM public.clicksign_envelopes e
    WHERE e.capture_id = _id AND e.organization_id = _org ORDER BY e.created_at DESC LIMIT 1;
  -- 2ª aba / clique repetido: este cancelamento já valeu. Não depende de last_event: o webhook 'cancel' da
  -- Clicksign, que chega depois, troca 'corrigir' por 'cancel'. Vale o histórico gravado depois deste envio.
  IF _c.status = 'devolvida' AND FOUND AND _e.status = 'canceled' AND EXISTS (
      SELECT 1 FROM public.exclusive_history h WHERE h.capture_id = _id AND h.action = 'clicksign_cancelado'
        AND h.detail LIKE 'Cancelado para correção: %' AND h.created_at >= _e.created_at)
     AND NOT EXISTS (SELECT 1 FROM public.exclusive_history h WHERE h.capture_id = _id
        AND h.action IN ('enviar', 'devolver') AND h.created_at > _e.updated_at) THEN
    RETURN jsonb_build_object('org', _org, 'envelope', _e.id, 'created_at', _e.created_at, 'already', true);
  END IF;
  IF _c.status <> 'em_assinatura' THEN
    RAISE EXCEPTION 'Só dá para cancelar o envio de uma captação em assinatura';
  END IF;
  IF NOT FOUND OR _e.status NOT IN ('running', 'canceled') OR _e.envelope_key IS NULL OR _e.document_key IS NULL THEN
    RAISE EXCEPTION 'Não há contrato em assinatura na Clicksign para esta captação';
  END IF;
  -- canceled local só é recuperável se o documento remoto também estiver canceled; a edge verifica.
  -- Se houve assinatura/recusa, a edge recusa e NUNCA chama a RPC de gravação.
  IF _e.status = 'canceled' AND _e.last_event NOT IN ('cancel', 'corrigir') THEN
    RAISE EXCEPTION 'Envio cancelado por outro motivo';
  END IF;
  SELECT created_at INTO _gerado FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'gerado';
  IF _gerado IS NOT NULL AND EXISTS (SELECT 1 FROM public.exclusive_documents
      WHERE capture_id = _id AND kind = 'assinado' AND created_at >= _gerado) THEN
    RAISE EXCEPTION 'Já existe contrato assinado anexado.';
  END IF;
  RETURN jsonb_build_object('org', _org, 'envelope', _e.id, 'created_at', _e.created_at,
    'recover', _e.status = 'canceled');
END $$;
REVOKE ALL ON FUNCTION public.clicksign_capture_cancel_authorize(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clicksign_capture_cancel_authorize(uuid) TO authenticated;

-- 2) Registro depois que a Clicksign confirmou (service_role) -----------------------------------------------------
CREATE FUNCTION public.clicksign_capture_canceled_corrigir(_envelope uuid, _actor uuid, _motivo text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _e public.clicksign_envelopes%ROWTYPE; _c public.exclusive_captures%ROWTYPE;
  _m text := btrim(coalesce(_motivo, '')); _gerado timestamptz;
BEGIN
  -- R2: 5 a 200 caracteres, sem e-mail nem CPF (a edge e a tela conferem o mesmo).
  IF length(_m) NOT BETWEEN 5 AND 200 OR _m ~ '@' OR _m ~ '[0-9]{3}[.]?[0-9]{3}[.]?[0-9]{3}-?[0-9]{2}' THEN
    RAISE EXCEPTION 'Motivo inválido';
  END IF;
  SELECT * INTO _e FROM public.clicksign_envelopes WHERE id = _envelope FOR UPDATE;
  IF NOT FOUND OR _e.origem <> 'captacao' THEN RAISE EXCEPTION 'Envelope inexistente'; END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _e.capture_id FOR UPDATE;
  IF _c.manual OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Captação não disponível';
  END IF;
  -- R9: decide pela captação. Já saiu de em_assinatura (2ª aba, devolvida, aprovada): nada muda.
  IF _c.status <> 'em_assinatura' THEN RETURN 'already'; END IF;
  -- Só o envio vigente: o mais recente da captação, em assinatura ou já cancelado pelo webhook.
  IF _e.status NOT IN ('running', 'canceled') OR EXISTS (SELECT 1 FROM public.clicksign_envelopes x
      WHERE x.capture_id = _e.capture_id AND x.created_at > _e.created_at) THEN
    RAISE EXCEPTION 'Envelope em estado inválido';
  END IF;
  SELECT created_at INTO _gerado FROM public.exclusive_documents WHERE capture_id = _c.id AND kind = 'gerado';
  IF _gerado IS NOT NULL AND EXISTS (SELECT 1 FROM public.exclusive_documents
      WHERE capture_id = _c.id AND kind = 'assinado' AND created_at >= _gerado) THEN
    RAISE EXCEPTION 'Já existe contrato assinado anexado.';
  END IF;
  UPDATE public.clicksign_envelopes SET status = 'canceled', last_event = 'corrigir',
    action_lock_until = NULL, updated_at = now() WHERE id = _envelope;
  UPDATE public.exclusive_captures SET status = 'devolvida', updated_at = now() WHERE id = _c.id;
  -- R4: só o PDF gerado sai (será refeito); documentos do proprietário e do imóvel ficam.
  DELETE FROM public.exclusive_documents WHERE capture_id = _c.id AND kind = 'gerado';
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_c.id, coalesce(_actor, _e.created_by), 'clicksign_cancelado',
      'Cancelado para correção: ' || _m || CASE WHEN _e.is_test THEN ' (TESTE)' ELSE '' END);
  -- A confirmação persiste o aviso no SERVIDOR, na mesma transação que a devolução. Se a aba fechar,
  -- a fila continua. Só corretor captador avisa seus líderes/TLs (não quem está em outra equipe).
  IF _actor = _c.captor_id THEN
    INSERT INTO public.clicksign_avisos (envelope_id, chave) VALUES (_e.id, 'corrigir')
      ON CONFLICT DO NOTHING;
    IF FOUND THEN
      WITH destinos AS (
        SELECT d.id FROM (
          SELECT t.lider_id AS id FROM public.team_members tm JOIN public.teams t
            ON t.id = tm.team_id AND t.organization_id = _c.organization_id
            WHERE tm.membro_id = _c.captor_id AND tm.organization_id = _c.organization_id
          UNION
          SELECT co.user_id FROM public.team_members tm JOIN public.team_co_leaders co
            ON co.team_id = tm.team_id AND co.organization_id = _c.organization_id
            WHERE tm.membro_id = _c.captor_id AND tm.organization_id = _c.organization_id
        ) d JOIN public.profiles p ON p.id = d.id AND p.organization_id = _c.organization_id AND p.ativo IS NOT FALSE
        WHERE d.id <> _actor AND EXISTS (SELECT 1 FROM public.user_roles r
          WHERE r.user_id = d.id AND r.organization_id = _c.organization_id
            AND r.role IN ('gestor', 'team_leader'))
      ), notificadas AS (
        INSERT INTO public.notifications (user_id, organization_id, exclusive_capture_id, tipo, titulo, mensagem)
          SELECT d.id, _c.organization_id, _c.id, 'captacao_cancelada_corrigir',
            'Captação: envio cancelado para correção',
            'O corretor cancelou o envio para corrigir. Abra a captação e aguarde o reenvio.'
          FROM destinos d RETURNING user_id
      )
      INSERT INTO public.clicksign_whatsapp_fila (organization_id, envelope_id, evento, user_id)
        SELECT _c.organization_id, _e.id, 'corrigir', n.user_id FROM notificadas n
        ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN 'canceled';
END $$;
REVOKE ALL ON FUNCTION public.clicksign_capture_canceled_corrigir(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clicksign_capture_canceled_corrigir(uuid, uuid, text) TO service_role;

-- 3) Fatia 2: "Devolver" com envio ativo (F1 d1fcacac… + TRAVA_DEVOLVER) -----------------------------------
-- Falha FECHADO: se a exclusive_transition no banco não for a de F1 conhecida (ex.: outro PR que também a
-- recria, como o #543, entrou antes), aborta em vez de apagar a mudança do outro. Aí rebase e recopie o corpo.
DO $guard$ BEGIN
  IF md5(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure))
     <> 'd1fcacac1a2211676dd71f81e737baad' THEN
    RAISE EXCEPTION 'exclusive_transition diferente da F1 conhecida (d1fcacac…): outra migration a mudou; refaça a partir do pg_get_functiondef atual';
  END IF;
END $guard$;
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

COMMIT;
