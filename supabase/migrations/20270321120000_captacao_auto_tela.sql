-- F2 "tela do corretor" da aprovação automática da captação manual (SPEC t_29c5d321 §5/§6/§11, cartão t_e37cca2b;
-- decisão B de Denis 08/12: só a–d bloqueiam; o resto aprova com selo; sem porta nova de "aprovar").
-- GERADA por scripts/captacao-auto/gera-migration-tela.py (parte 1 + corpos de produção com o portão).
-- Nada muda em 'so_registrar' (padrão de todas as imobiliárias) nem em 'desligado': o portão de data só vale em
-- 'valendo', e 'valendo' ainda não pode ser ligado (exclusive_auto_set_modo só aceita desligado/so_registrar até a F3).
-- NÃO recria exclusive_transition nem exclusive_aprovar_auto (hotspot com #544/#546).
-- 1) exclusive_auto_data_travada(_id): manual + modo 'valendo' + leitura do documento ATUAL com data vinda do
--    contrato (registro/corpo). Interna: usada pelo portão AUTO_DATA_TRAVADA das duas RPCs de data.
-- 2) exclusive_auto_tela(_id): o que a tela do corretor precisa (modo + avaliação só em 'valendo'). Sem hash.
-- 3) exclusive_auto_informar_data(_id, _date): o captador preenche a data SÓ quando a leitura não tem data
--    (trava a); grava data_fonte='corretor' (motivo G7: aprova com selo).
-- 4) exclusive_auto_enviar_gestor(_id, _data_errada): "Enviar para o gestor" / "A data está errada" (G6). Marca o
--    envio como escolha do corretor e segue o MESMO 'enviar' de hoje (exclusive_transition), numa transação.
-- 5) exclusive_auto_registrar: corpo da F1 + enviado_por_escolha também pela marca da transação (AUTO_ESCOLHA).
-- 6) exclusive_set_signed_on e exclusive_confirmar_data_assinatura: corpo de PRODUÇÃO + 1 linha (AUTO_DATA_TRAVADA):
--    em 'valendo', o captador não altera data que veio da leitura (o gestor corrige). Fora disso, igual a hoje.
-- Versão 20270321120000: acima da main/produção (20270315120000), #544 (20270316120000), #546 (20270317120000),
-- #545 (20270318120000, 20270319120000) e da reserva 20270320120000 (conferido em 08/12/2026).
-- Rollback: docs/sql/rollback/20270321120000_captacao_auto_tela.rollback.sql
BEGIN;

-- 1) Data travada ------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_auto_data_travada(_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT coalesce((
    SELECT c.manual
       AND coalesce((SELECT x.modo FROM public.exclusive_auto_config x WHERE x.organization_id = c.organization_id),
                    'so_registrar') = 'valendo'
       AND EXISTS (SELECT 1 FROM public.exclusive_auto_leitura l
                    JOIN LATERAL (SELECT d.id, d.storage_path FROM public.exclusive_documents d
                                   WHERE d.capture_id = c.id AND d.kind = 'assinado'
                                   ORDER BY d.created_at DESC LIMIT 1) d ON d.id = l.document_id
                   WHERE l.storage_path = d.storage_path AND l.data_base IS NOT NULL
                     AND l.data_fonte IN ('registro', 'corpo'))
      FROM public.exclusive_captures c WHERE c.id = _id), false)
$function$;

-- 2) Tela do corretor ------------------------------------------------------------------------------------------
-- Quem vê a captação (exclusive_can_view) ou a plataforma. A avaliação só vem em 'valendo' e no cadastro manual;
-- o hash do arquivo NUNCA sai daqui (nem para a plataforma: ela usa exclusive_auto_avaliar).
CREATE OR REPLACE FUNCTION public.exclusive_auto_tela(_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _modo text; _r jsonb;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT (coalesce(public.exclusive_can_view(_id, auth.uid()), false)
       OR coalesce(public.is_platform_super_admin(auth.uid()), false))
  THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  _modo := coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _c.organization_id),
                    'so_registrar');
  IF _modo = 'valendo' AND _c.manual THEN
    _r := public.exclusive_auto_avaliar(_id) - 'arquivo_sha256';
  END IF;
  RETURN jsonb_build_object('modo', _modo, 'manual', _c.manual,
    'data_travada', public.exclusive_auto_data_travada(_id), 'avaliacao', _r);
END $function$;

-- 3) Informar a data (só quando a leitura não tem data) --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_auto_informar_data(_id uuid, _date date)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _d public.exclusive_documents%ROWTYPE; _l uuid;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR _c.captor_id IS DISTINCT FROM auth.uid() OR NOT _c.manual
     OR NOT coalesce(public.exclusive_is_editor(_id, auth.uid()), false)
     OR _c.status NOT IN ('rascunho', 'devolvida') OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  SELECT * INTO _d FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado'
    ORDER BY created_at DESC LIMIT 1;
  SELECT l.id INTO _l FROM public.exclusive_auto_leitura l
   WHERE _d.id IS NOT NULL AND l.document_id = _d.id AND l.storage_path = _d.storage_path FOR UPDATE;
  -- Só no modo 'valendo' (em 'so_registrar' a tela e a medição ficam como hoje).
  IF coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _c.organization_id),
              'so_registrar') <> 'valendo'
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  IF _l IS NULL THEN RAISE EXCEPTION 'O contrato ainda não foi lido: anexe de novo ou envie para o gestor'; END IF;
  IF EXISTS (SELECT 1 FROM public.exclusive_auto_leitura WHERE id = _l AND data_base IS NOT NULL
               AND data_fonte IS DISTINCT FROM 'corretor')
  THEN RAISE EXCEPTION 'A data veio do contrato assinado: só o gestor corrige'; END IF;
  IF _date IS NULL OR _date > _hoje OR _date < date '2000-01-01'
  THEN RAISE EXCEPTION 'Data de assinatura inválida (não pode ser futura nem anterior a 01/01/2000)'; END IF;
  UPDATE public.exclusive_auto_leitura SET data_base = _date, data_fonte = 'corretor' WHERE id = _l;
END $function$;

-- 4) "Enviar para o gestor" / "A data está errada" -------------------------------------------------------------
-- Decisão B: não existe porta nova de aprovação. O envio segue o 'enviar' de hoje (exclusive_transition) e fica
-- registrado como escolha do corretor (exclusive_auto_registro.enviado_por_escolha), com selo para o gestor revisar.
-- _data_errada: marca a leitura do documento atual como contestada (G6) antes de enviar. Tudo numa transação.
CREATE OR REPLACE FUNCTION public.exclusive_auto_enviar_gestor(_id uuid, _data_errada boolean DEFAULT false)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _d public.exclusive_documents%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  IF NOT FOUND OR auth.uid() IS NULL OR _c.captor_id IS DISTINCT FROM auth.uid() OR NOT _c.manual
     OR _c.status NOT IN ('rascunho', 'devolvida')
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  IF coalesce(_data_errada, false) THEN
    SELECT * INTO _d FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado'
      ORDER BY created_at DESC LIMIT 1;
    UPDATE public.exclusive_auto_leitura SET data_contestada = true
     WHERE _d.id IS NOT NULL AND document_id = _d.id AND storage_path = _d.storage_path;
  END IF;
  PERFORM set_config('max.auto_por_escolha', 'on', true);
  PERFORM public.exclusive_transition(_id, 'enviar',
    CASE WHEN coalesce(_data_errada, false) THEN 'Enviada ao gestor: o corretor indicou que a data está errada'
         ELSE 'Enviada ao gestor pelo corretor' END);
  PERFORM set_config('max.auto_por_escolha', 'off', true);
END $function$;

-- 5) Registrar (corpo da F1, produção 674cdeed…) + escolha do corretor pela marca da transação ---------------------
CREATE OR REPLACE FUNCTION public.exclusive_auto_registrar(_id uuid, _por_escolha boolean)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid; _modo text := 'so_registrar'; _r jsonb;
BEGIN
  _por_escolha := coalesce(_por_escolha, false) OR coalesce(current_setting('max.auto_por_escolha', true), '') = 'on'; -- AUTO_ESCOLHA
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

REVOKE ALL ON FUNCTION public.exclusive_auto_data_travada(uuid), public.exclusive_auto_tela(uuid),
  public.exclusive_auto_informar_data(uuid, date), public.exclusive_auto_enviar_gestor(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_tela(uuid), public.exclusive_auto_informar_data(uuid, date),
  public.exclusive_auto_enviar_gestor(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_data_travada(uuid) TO mt_1b_definer;

-- exclusive_set_signed_on: corpo de PRODUÇÃO (08/12/2026) + 1 linha (AUTO_DATA_TRAVADA). Dono/ACL preservados.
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
  IF _captor AND NOT _gestor AND coalesce(public.exclusive_auto_data_travada(_id), false) THEN RAISE EXCEPTION 'A data veio do contrato assinado: só o gestor corrige'; END IF; -- AUTO_DATA_TRAVADA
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

-- exclusive_confirmar_data_assinatura: corpo de PRODUÇÃO (08/12/2026) + 1 linha (AUTO_DATA_TRAVADA). Dono/ACL preservados.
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
  IF _captor AND NOT _gestor AND coalesce(public.exclusive_auto_data_travada(_id), false) THEN RAISE EXCEPTION 'A data veio do contrato assinado: só o gestor corrige'; END IF; -- AUTO_DATA_TRAVADA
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

COMMIT;
