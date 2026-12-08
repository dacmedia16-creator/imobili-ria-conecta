-- B1 (cartão t_2f8dfddf, aprovado por Denis em 08/12/2026: "b1 sim"; diagnóstico t_1db6efed itens 3 e 5B).
-- Problema: desde o PR3b (#525) a captação NORMAL em em_assinatura com a escolha "Manual – papel" não tinha onde
-- anexar o contrato assinado (exclusive_register_document recusava e a tela não oferecia upload).
-- O que muda (só a porta do papel; Clicksign e cadastro manual ficam iguais):
-- 1) exclusive_pode_anexar_papel(_id, _actor) (nova, regra única): captação normal, em_assinatura, não arquivada nem
--    descartada, SEM envelope Clicksign ativo (sending/running) = escolha "Manual – papel"; e a pessoa é o captador
--    (que enxerga a captação) ou gere a captação (exclusive_is_manager: gestor/TL da equipe, admin). As duas funções
--    já prendem à organização do contexto.
-- 2) exclusive_register_document: o 'assinado' do fluxo normal passa a entrar SÓ pela porta
--    exclusive_anexar_assinado_papel (conferido pela pilha de chamadas, PG_CONTEXT) e com a regra 1. Chamado direto,
--    continua recusado: não sobra "assinado anexado e não aprovado" (ADR 4).
-- 3) exclusive_aprovar_auto: nova origem 'papel' (data de assinatura obrigatória, >= 2000-01-01 e não futura; só em
--    em_assinatura e sem envelope ativo). Histórico 'aprovar' = "Aprovada automaticamente: contrato assinado em papel
--    anexado". Continua interna (sem EXECUTE para anon/authenticated/service_role).
-- 4) exclusive_anexar_assinado_papel(_id, _path, _file_name, _signed_on) (nova RPC): anexa o PDF, grava a data e
--    aprova NA HORA, tudo numa transação (falhou qualquer passo -> nada fica). O aviso ao líder, co-líderes e admin
--    vai pela fila existente (clicksign_whatsapp_fila, evento 'aprovada_papel'), sem depender da tela.
-- 5) Storage: o captador (não só o gestor) pode subir o PDF da captação nessa situação (políticas novas
--    exclusive_storage_papel_insert/_read, mesma regra 1). As políticas existentes não mudam.
-- Corpos de partida = pg_get_functiondef da PRODUÇÃO em 08/12/2026 (md5: exclusive_register_document 2b142e47…,
-- exclusive_aprovar_auto 50b7daac…). Atributos de produção mantidos (dono, SECURITY DEFINER, search_path '');
-- CREATE OR REPLACE preserva dono e ACL. Mudança só nos trechos marcados "B1".
-- Rollback: docs/sql/rollback/20270323120000_captacao_assinado_papel.rollback.sql
BEGIN;

-- 1) Regra única: quem e quando anexa o assinado em papel na captação normal --------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_pode_anexar_papel(_id uuid, _actor uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce((
    SELECT NOT c.manual AND c.status = 'em_assinatura' AND c.archived_at IS NULL AND c.discarded_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.clicksign_envelopes e
                       WHERE e.capture_id = c.id AND e.status IN ('sending', 'running'))
      AND ((c.captor_id = _actor AND public.exclusive_can_view(c.id, _actor))
           OR public.exclusive_is_manager(c.id, _actor))
      FROM public.exclusive_captures c WHERE c.id = _id), false)
$function$
;
REVOKE ALL ON FUNCTION public.exclusive_pode_anexar_papel(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_pode_anexar_papel(uuid, uuid) TO authenticated, service_role, mt_1b_definer;

-- 2) exclusive_register_document (produção 2b142e47…, dono mt_1b_definer) ------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_register_document(_id uuid, _kind text, _owner integer, _path text, _file_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _status text; _manual boolean; _mime text; _ctx text;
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
    -- B1 (t_2f8dfddf): no fluxo normal o assinado chega pela Clicksign (que já aprova) ou, na escolha "Manual – papel",
    -- SÓ pela porta exclusive_anexar_assinado_papel (com a data, aprova na mesma transação). Chamado direto, recusa:
    -- não sobra "assinado anexado e não aprovado" (ADR 4).
    -- Quem chamou: a pilha real do PL/pgSQL (não dá para forjar de fora, ao contrário de um set_config).
    GET DIAGNOSTICS _ctx = PG_CONTEXT;
    IF position('function public.exclusive_anexar_assinado_papel(uuid,text,text,date)' IN _ctx) = 0 THEN
      RAISE EXCEPTION 'No fluxo normal o contrato assinado chega pela Clicksign ou pelo cartão "Anexar contrato assinado" (com a data de assinatura)';
    END IF;
    IF NOT public.exclusive_pode_anexar_papel(_id, auth.uid()) THEN
      RAISE EXCEPTION 'Contrato assinado não pode ser anexado agora';
    END IF;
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

-- 3) exclusive_aprovar_auto (produção 50b7daac…, dono postgres, interna) --------------------------------------------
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
REVOKE ALL ON FUNCTION public.exclusive_aprovar_auto(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_aprovar_auto(uuid, text) TO mt_1b_definer;

-- 4) Porta do papel: anexa + data + aprova, numa transação --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_anexar_assinado_papel(_id uuid, _path text, _file_name text, _signed_on date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _uid uuid := auth.uid();
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _uid IS NULL OR NOT public.exclusive_can_view(_id, _uid) THEN
    RAISE EXCEPTION 'Captação não disponível';
  END IF;
  IF _c.manual THEN RAISE EXCEPTION 'No cadastro manual o contrato assinado é anexado antes do envio'; END IF;
  IF NOT public.exclusive_pode_anexar_papel(_id, _uid) THEN
    RAISE EXCEPTION 'Contrato assinado não pode ser anexado agora: só com a captação em assinatura manual (papel), sem Clicksign em andamento, pelo captador ou pelo gestor da equipe';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'gerado') THEN
    RAISE EXCEPTION 'Gere o PDF para assinatura antes de anexar o contrato assinado';
  END IF;
  IF _signed_on IS NULL OR _signed_on > _hoje OR _signed_on < date '2000-01-01' THEN
    RAISE EXCEPTION 'Informe a data de assinatura do contrato (não pode ser futura nem anterior a 01/01/2000)';
  END IF;
  PERFORM public.exclusive_register_document(_id, 'assinado', 0, _path, _file_name);
  UPDATE public.exclusive_captures SET signed_on = _signed_on, updated_at = now() WHERE id = _id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, _uid, 'data_assinatura', to_char(_signed_on, 'DD/MM/YYYY'));
  PERFORM public.exclusive_aprovar_auto(_id, 'papel');
  -- O aviso é parte da MESMA transação: se a fila falhar, o anexo e a aprovação são desfeitos.
  -- Aprovar sem enfileirar deixaria a gestão sem aviso durável e o retry não teria nova transição.
  PERFORM public.exclusive_aviso_aprovada_papel(_id, _uid);
END $function$
;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_anexar_assinado_papel(uuid, text, text, date) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.exclusive_anexar_assinado_papel(uuid, text, text, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_anexar_assinado_papel(uuid, text, text, date) TO authenticated, service_role;

-- 5) Storage: PDF do assinado em papel (captador ou gestor; mesma regra 1) -----------------------------------------
DROP POLICY IF EXISTS exclusive_storage_papel_insert ON storage.objects;
CREATE POLICY exclusive_storage_papel_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'exclusive-captures' AND
  CASE WHEN public.mt_1c_relative_path(name) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}[.]pdf$'
    THEN public.exclusive_pode_anexar_papel((split_part(public.mt_1c_relative_path(name), '/', 1))::uuid, (SELECT auth.uid()))
    ELSE false END
);
DROP POLICY IF EXISTS exclusive_storage_papel_read ON storage.objects;
CREATE POLICY exclusive_storage_papel_read ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id = 'exclusive-captures' AND public.mt_1c_storage_scope(bucket_id, name, true) AND
  CASE WHEN split_part(public.mt_1c_relative_path(name), '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN public.exclusive_pode_anexar_papel((split_part(public.mt_1c_relative_path(name), '/', 1))::uuid, (SELECT auth.uid()))
    ELSE false END
);

-- 6) Rodada 2 — papel × Clicksign mutuamente exclusivos ANTES de qualquer efeito externo -----------------------------
-- O clicksign-send autoriza e só depois reserva o envelope (INSERT 'sending'), antes de chamar o provedor. A reserva
-- agora trava a MESMA linha da captação (FOR UPDATE) que a porta do papel trava e revalida a etapa: se o papel aprovou
-- antes, a reserva é recusada e nada vai à Clicksign; se a reserva veio antes, o papel vê o envelope ativo e recusa.
-- Só captação (venda não muda) e só envelope nascendo ativo (sending/running).
CREATE OR REPLACE FUNCTION public.clicksign_envelope_captacao_reserva_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE;
BEGIN
  IF NEW.capture_id IS NULL OR NEW.origem IS DISTINCT FROM 'captacao' OR NEW.status NOT IN ('sending', 'running') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = NEW.capture_id FOR UPDATE;
  IF NOT FOUND OR _c.organization_id IS DISTINCT FROM NEW.organization_id OR _c.manual
     OR _c.status NOT IN ('enviada', 'em_assinatura') OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
     OR coalesce(public.exclusive_tem_assinado_valido(_c.id), false) THEN
    RAISE EXCEPTION 'clicksign_reserva_captacao: a captação mudou de etapa (contrato assinado anexado ou aprovada)'
      USING ERRCODE = 'MXC01';
  END IF;
  RETURN NEW;
END $function$
;
REVOKE ALL ON FUNCTION public.clicksign_envelope_captacao_reserva_trg() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS clicksign_envelope_captacao_reserva ON public.clicksign_envelopes;
CREATE TRIGGER clicksign_envelope_captacao_reserva BEFORE INSERT ON public.clicksign_envelopes
  FOR EACH ROW EXECUTE FUNCTION public.clicksign_envelope_captacao_reserva_trg();

-- 7) Rodada 2 — aviso durável na fila EXISTENTE do WhatsApp (clicksign_whatsapp_fila, rotina de 5 min) -------------
-- O aviso nasce na transição (dentro da porta), sem depender do navegador. Linha do papel: sem envelope, com a captação
-- e o histórico 'aprovar' que a gerou. Uma entrega lógica por transição e pessoa (índice único historico_id+user_id).
ALTER TABLE public.clicksign_whatsapp_fila ALTER COLUMN envelope_id DROP NOT NULL;
ALTER TABLE public.clicksign_whatsapp_fila ADD COLUMN IF NOT EXISTS capture_id uuid
  REFERENCES public.exclusive_captures(id) ON DELETE CASCADE;
ALTER TABLE public.clicksign_whatsapp_fila ADD COLUMN IF NOT EXISTS historico_id bigint;
-- Rodada 3: o CHECK é recomposto a partir do VIGENTE (+ 'aprovada_papel'), na mesma ordem, como faz o #546 com
-- 'corrigir': qualquer ordem de aplicação preserva os valores de outras migrations. Idempotente.
DO $chk$ DECLARE _v text[]; BEGIN
  SELECT array_agg(m.v[1] ORDER BY m.n) INTO _v FROM pg_constraint c,
    regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') WITH ORDINALITY m(v, n)
    WHERE c.conname = 'clicksign_whatsapp_fila_evento_check' AND c.conrelid = 'public.clicksign_whatsapp_fila'::regclass;
  IF _v IS NULL OR NOT _v @> ARRAY['enviado','finalizado','recusado','prazo_perto','aprovada_auto'] THEN
    RAISE EXCEPTION 'clicksign_whatsapp_fila_evento_check inesperado';
  END IF;
  IF NOT 'aprovada_papel' = ANY(_v) THEN
    ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT clicksign_whatsapp_fila_evento_check;
    EXECUTE format('ALTER TABLE public.clicksign_whatsapp_fila ADD CONSTRAINT clicksign_whatsapp_fila_evento_check CHECK (evento IN (%s))',
      (SELECT string_agg(quote_literal(x), ',' ORDER BY n) FROM unnest(_v || ARRAY['aprovada_papel']) WITH ORDINALITY u(x, n)));
  END IF;
END $chk$;
ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT IF EXISTS clicksign_whatsapp_fila_papel_check;
ALTER TABLE public.clicksign_whatsapp_fila ADD CONSTRAINT clicksign_whatsapp_fila_papel_check
  CHECK (CASE WHEN evento = 'aprovada_papel' THEN envelope_id IS NULL AND capture_id IS NOT NULL AND historico_id IS NOT NULL
              ELSE envelope_id IS NOT NULL END);
CREATE UNIQUE INDEX IF NOT EXISTS clicksign_whatsapp_fila_papel_um ON public.clicksign_whatsapp_fila (historico_id, user_id)
  WHERE envelope_id IS NULL;

-- Destino (mesmo de aprovada_manual em notifyCaptureTransition): líder e co-líderes das equipes do captador + admin da
-- imobiliária; só perfis ativos da MESMA organização; quem agiu não é avisado de si mesmo. Sino na hora + WhatsApp pela
-- fila (o opt-out user_roles.notificar_whatsapp é lido na hora do envio por clicksign_whatsapp_pendentes).
-- Idempotente: o sino só sai para quem entrou AGORA na fila (repetir a chamada não gera nada).
CREATE OR REPLACE FUNCTION public.exclusive_aviso_aprovada_papel(_id uuid, _ator uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _h bigint; _n integer := 0;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  IF NOT FOUND OR _c.status <> 'aprovada' THEN RETURN 0; END IF;
  SELECT h.id INTO _h FROM public.exclusive_history h
    WHERE h.capture_id = _id AND h.action = 'aprovar'
      AND h.detail = 'Aprovada automaticamente: contrato assinado em papel anexado'
    ORDER BY h.created_at DESC, h.id DESC LIMIT 1;
  IF _h IS NULL THEN RETURN 0; END IF;
  WITH equipes AS (
    SELECT tm.team_id FROM public.team_members tm
      WHERE tm.organization_id = _c.organization_id AND tm.membro_id = _c.captor_id
  ), alvo AS (
    SELECT t.lider_id AS id FROM public.teams t
      WHERE t.organization_id = _c.organization_id AND t.id IN (SELECT team_id FROM equipes)
    UNION SELECT cl.user_id FROM public.team_co_leaders cl
      WHERE cl.organization_id = _c.organization_id AND cl.team_id IN (SELECT team_id FROM equipes)
    UNION SELECT r.user_id FROM public.user_roles r
      WHERE r.organization_id = _c.organization_id AND r.role = 'admin'
  ), fila AS (
    INSERT INTO public.clicksign_whatsapp_fila (organization_id, envelope_id, capture_id, historico_id, evento, user_id)
    SELECT _c.organization_id, NULL, _id, _h, 'aprovada_papel', p.id FROM public.profiles p
      WHERE p.id IN (SELECT id FROM alvo WHERE id IS NOT NULL)
        AND p.organization_id = _c.organization_id AND p.ativo IS NOT FALSE AND p.id IS DISTINCT FROM _ator
    ON CONFLICT DO NOTHING
    RETURNING user_id
  )
  INSERT INTO public.notifications (user_id, organization_id, exclusive_capture_id, tipo, titulo, mensagem)
  SELECT f.user_id, _c.organization_id, _id, 'captacao_aprovada_papel',
    'Captação aprovada (contrato em papel): confira (#' || upper(left(_id::text, 8)) || ')',
    left('Contrato assinado em papel anexado na captação de ' || coalesce(nullif(trim(_c.broker_name), ''), 'corretor')
      || '. A captação já conta; confira o contrato e a data.', 500)
  FROM fila f;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $function$
;
REVOKE ALL ON FUNCTION public.exclusive_aviso_aprovada_papel(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_aviso_aprovada_papel(uuid, uuid) TO mt_1b_definer;

-- clicksign_whatsapp_pendentes (produção efcb7030…): + linhas do papel (sem envelope). Mudança só no JOIN (LEFT) e nos
-- campos que vinham do envelope; as linhas com envelope saem exatamente como antes.
CREATE OR REPLACE FUNCTION public.clicksign_whatsapp_pendentes(_limite integer DEFAULT 50)
 RETURNS TABLE(id bigint, evento text, origem text, ref_id uuid, rotulo text, prazo text, env_status text, telefone text, ativo boolean, quer_whatsapp boolean, is_test boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT f.id, f.evento, coalesce(e.origem, 'captacao'),
    CASE WHEN e.origem = 'venda' THEN e.sale_id ELSE coalesce(e.capture_id, f.capture_id) END,
    CASE WHEN e.id IS NULL THEN 'Captação #' || upper(left(f.capture_id::text, 8)) ELSE public.clicksign_aviso_rotulo(e) END,
    public.clicksign_data_br(e.deadline_at), coalesce(e.status, 'papel'),
    p.telefone, p.ativo IS NOT FALSE,
    coalesce((SELECT bool_or(r.notificar_whatsapp IS NOT FALSE) FROM public.user_roles r
      WHERE r.user_id = f.user_id AND r.organization_id = f.organization_id), true),
    coalesce(e.is_test, false)
  FROM public.clicksign_whatsapp_fila f
  LEFT JOIN public.clicksign_envelopes e ON e.id = f.envelope_id
  JOIN public.profiles p ON p.id = f.user_id AND p.organization_id = f.organization_id
  WHERE f.sent_at IS NULL AND f.attempts < 3 AND f.created_at > now() - interval '2 days'
    AND (e.id IS NOT NULL OR f.capture_id IS NOT NULL)
  ORDER BY f.created_at LIMIT least(greatest(_limite, 1), 200)
$function$
;

COMMIT;
