-- Fatia 1 da SPEC t_1877a57d (cartão t_3bf69511): "A data está errada" NUNCA aprova; leitura já contestada não
-- aprova com selo (decisão P1 do MAX Principal, 09/12/2026). Regra B de Denis (08/12) intacta: sem data errada e sem
-- leitura contestada, "Enviar" e "Enviar para o gestor" continuam aprovando (com selo quando há aviso/motivo).
-- GERADA por gen.py a partir do pg_get_functiondef de PRODUÇÃO (09/12/2026, endpoint só leitura; igual ao corpo da
-- 20270327120000). Cada função = corpo de produção literal + UMA linha marcada:
-- 1) exclusive_auto_enviar_gestor: linha DATA_ERRADA. _data_errada = true (ou a leitura vigente já contestada, G6)
--    entra no ramo "vai ao gestor sem aprovar" (junto do bloqueio a–d e de _so_encaminhar): status 'enviada',
--    signed_on intacto, sem 'aprovar' no histórico, sem os efeitos da aprovação.
-- 2) exclusive_auto_portao: linha DATA_CONTESTADA. O portão da regra B (chamado pelo registrar em TODO 'enviar' manual
--    em 'valendo': Enviar principal exclusive_auto_enviar e o 'enviar' legado de exclusive_transition) recusa a
--    leitura contestada (G6): a transação volta inteira e a captação continua como estava (ex.: 'devolvida').
--    exclusive_auto_enviar NÃO é recriada (a regra entra pelo portão, que ela já atravessa).
-- CREATE OR REPLACE preserva dono, ACL/GRANTs (não há REVOKE/GRANT aqui); SECURITY DEFINER e SET search_path TO ''
-- vêm do próprio corpo de produção. Sem tabela, coluna ou dado novo; nenhuma linha existente é alterada.
-- Fora de 'valendo' (so_registrar, desligado, sem config) nada muda: as duas funções já recusam/ignoram como hoje.
-- Versão 20270328140000: fabrica.py proxima-migration --reservar (t_3bf69511); ordem congelada t_f7a9e636 (4/5).
-- Rollback: docs/sql/rollback/20270328140000_captacao_data_errada_nunca_aprova.rollback.sql
BEGIN;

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
     OR coalesce(_data_errada, false) OR coalesce((_r->'motivos_gestor') ? 'G6', false) -- DATA_ERRADA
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
  IF coalesce((_r->'motivos_gestor') ? 'G6', false) THEN RAISE EXCEPTION 'A data deste contrato foi marcada como errada. O gestor precisa corrigir antes. Toque em Enviar para o gestor.'; END IF; -- DATA_CONTESTADA
  _data := public.exclusive_auto_data_vigente(_id);
  IF _data IS NULL THEN RAISE EXCEPTION 'Ação não permitida'; END IF;  -- sem bloqueio 'a' sempre há data
  UPDATE public.exclusive_captures SET signed_on = _data WHERE id = _id;  -- AUTO_DATA_SERVIDOR
END $function$
;

COMMIT;
