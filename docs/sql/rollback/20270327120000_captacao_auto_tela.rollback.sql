-- Rollback da F2 (20270327120000_captacao_auto_tela). Volta ao estado de produção de 08/12/2026:
-- remove as 7 funções novas e recria exclusive_set_signed_on, exclusive_confirmar_data_assinatura (pg_get_functiondef de
-- produção) e exclusive_auto_registrar (corpo da F1, 20270315120000). CREATE OR REPLACE preserva dono e ACL.
-- GERADO por scripts/captacao-auto/gera-rollback-tela.py. A suíte confere md5 = produção depois do rollback.
BEGIN;
DROP FUNCTION IF EXISTS public.exclusive_auto_enviar_gestor(uuid, boolean, uuid, timestamptz, boolean);
DROP FUNCTION IF EXISTS public.exclusive_auto_enviar(uuid);
DROP FUNCTION IF EXISTS public.exclusive_auto_data_vigente(uuid);
DROP FUNCTION IF EXISTS public.exclusive_auto_informar_data(uuid, date);
DROP FUNCTION IF EXISTS public.exclusive_auto_tela(uuid);

-- exclusive_set_signed_on: produção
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

-- exclusive_confirmar_data_assinatura: produção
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

-- exclusive_auto_registrar: corpo da F1 (produção)
CREATE OR REPLACE FUNCTION public.exclusive_auto_registrar(_id uuid, _por_escolha boolean)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid; _modo text := 'so_registrar'; _r jsonb;
BEGIN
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
END $function$;

-- Por último: o registrar da F1 já não usa o portão, e as RPCs de data já não usam a trava.
DROP FUNCTION IF EXISTS public.exclusive_auto_portao(uuid);
DROP FUNCTION IF EXISTS public.exclusive_auto_data_travada(uuid);
COMMIT;
