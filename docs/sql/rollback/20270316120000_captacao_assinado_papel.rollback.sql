-- ROLLBACK da B1 (20270316120000_captacao_assinado_papel.sql, cartão t_2f8dfddf).
-- Rodar SÓ com autorização de Denis. Ordem: banco primeiro (este arquivo), depois reverter o site.
-- 1) Tira o gatilho da reserva Clicksign, as 2 políticas novas do Storage, a porta e o aviso do papel.
-- 2) Fila do WhatsApp: apaga SÓ as linhas que esta migration criou (evento 'aprovada_papel', sem envelope) e volta
--    a estrutura de produção (envelope_id obrigatório, CHECK de eventos, sem capture_id/historico_id). As demais
--    linhas (enviado, finalizado, recusado, prazo_perto, aprovada_auto) ficam intactas.
-- 3) Devolve os 3 corpos LITERAIS de produção de 08/12/2026 (md5 abaixo; dono e ACL não mudam com CREATE OR REPLACE).
-- 4) Remove a regra exclusive_pode_anexar_papel (depois das políticas e das funções que a usam).
-- Dados: captações já aprovadas pelo papel CONTINUAM aprovadas (o contrato assinado, o histórico 'aprovar' e o sino
-- já entregue ficam como auditoria). Se for preciso desfazer alguma, o admin usa "Desfazer aprovação" (devolver).
BEGIN;

DROP TRIGGER IF EXISTS clicksign_envelope_captacao_reserva ON public.clicksign_envelopes;
DROP FUNCTION IF EXISTS public.clicksign_envelope_captacao_reserva_trg();
DROP POLICY IF EXISTS exclusive_storage_papel_insert ON storage.objects;
DROP POLICY IF EXISTS exclusive_storage_papel_read ON storage.objects;
DROP FUNCTION IF EXISTS public.exclusive_anexar_assinado_papel(uuid, text, text, date);
DROP FUNCTION IF EXISTS public.exclusive_aviso_aprovada_papel(uuid, uuid);

DELETE FROM public.clicksign_whatsapp_fila WHERE evento = 'aprovada_papel' AND envelope_id IS NULL;
DROP INDEX IF EXISTS public.clicksign_whatsapp_fila_papel_um;
ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT IF EXISTS clicksign_whatsapp_fila_papel_check;
-- Rodada 3: CHECK = VIGENTE MENOS 'aprovada_papel', na mesma ordem (mantém valores de outras migrations, ex.: 'corrigir'
-- do #546). Sem outras migrations, volta exatamente ao de produção.
DO $chk$ DECLARE _v text[]; BEGIN
  SELECT array_agg(m.v[1] ORDER BY m.n) INTO _v FROM pg_constraint c,
    regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') WITH ORDINALITY m(v, n)
    WHERE c.conname = 'clicksign_whatsapp_fila_evento_check' AND c.conrelid = 'public.clicksign_whatsapp_fila'::regclass;
  IF _v IS NULL OR NOT _v @> ARRAY['enviado','finalizado','recusado','prazo_perto','aprovada_auto'] THEN
    RAISE EXCEPTION 'clicksign_whatsapp_fila_evento_check inesperado';
  END IF;
  ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT clicksign_whatsapp_fila_evento_check;
  EXECUTE format('ALTER TABLE public.clicksign_whatsapp_fila ADD CONSTRAINT clicksign_whatsapp_fila_evento_check CHECK (evento IN (%s))',
    (SELECT string_agg(quote_literal(x), ',' ORDER BY n) FROM unnest(array_remove(_v, 'aprovada_papel')) WITH ORDINALITY u(x, n)));
END $chk$;
ALTER TABLE public.clicksign_whatsapp_fila DROP COLUMN IF EXISTS historico_id;
ALTER TABLE public.clicksign_whatsapp_fila DROP COLUMN IF EXISTS capture_id;
ALTER TABLE public.clicksign_whatsapp_fila ALTER COLUMN envelope_id SET NOT NULL;

-- clicksign_whatsapp_pendentes(integer) md5 produção efcb7030ba549020c5c1d78b2e57ffcf
CREATE OR REPLACE FUNCTION public.clicksign_whatsapp_pendentes(_limite integer DEFAULT 50)
 RETURNS TABLE(id bigint, evento text, origem text, ref_id uuid, rotulo text, prazo text, env_status text, telefone text, ativo boolean, quer_whatsapp boolean, is_test boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT f.id, f.evento, coalesce(e.origem, 'captacao'),
    CASE WHEN e.origem = 'venda' THEN e.sale_id ELSE e.capture_id END,
    public.clicksign_aviso_rotulo(e), public.clicksign_data_br(e.deadline_at), e.status,
    p.telefone, p.ativo IS NOT FALSE,
    coalesce((SELECT bool_or(r.notificar_whatsapp IS NOT FALSE) FROM public.user_roles r
      WHERE r.user_id = f.user_id AND r.organization_id = f.organization_id), true),
    e.is_test
  FROM public.clicksign_whatsapp_fila f
  JOIN public.clicksign_envelopes e ON e.id = f.envelope_id
  JOIN public.profiles p ON p.id = f.user_id AND p.organization_id = f.organization_id
  WHERE f.sent_at IS NULL AND f.attempts < 3 AND f.created_at > now() - interval '2 days'
  ORDER BY f.created_at LIMIT least(greatest(_limite, 1), 200)
$function$

;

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

DROP FUNCTION IF EXISTS public.exclusive_pode_anexar_papel(uuid, uuid);

COMMIT;
