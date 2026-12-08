-- F2 "tela do corretor" da aprovação automática da captação manual (SPEC t_29c5d321 §5/§6/§11, cartão t_e37cca2b;
-- decisão B de Denis 08/12: só a–d bloqueiam; o resto aprova com selo; sem porta nova de "aprovar").
-- GERADA por scripts/captacao-auto/gera-migration-tela.py (parte 1 + corpos de produção com o portão).
-- Nada muda em 'so_registrar' (padrão de todas as imobiliárias) nem em 'desligado': o portão de data só vale em
-- 'valendo', e 'valendo' ainda não pode ser ligado (exclusive_auto_set_modo só aceita desligado/so_registrar até a F3).
-- NÃO recria exclusive_transition nem exclusive_aprovar_auto (hotspot com #544/#546): a regra entra pelo registrar,
-- que exclusive_transition (F1) já chama no 'enviar' manual.
-- 1) exclusive_auto_data_travada(_id): manual + modo 'valendo' + leitura do documento ATUAL com data vinda do
--    contrato (registro/corpo). Interna: usada pelo portão AUTO_DATA_TRAVADA das duas RPCs de data.
-- 2) exclusive_auto_tela(_id): o que a tela do corretor precisa (modo + avaliação só em 'valendo'). Sem hash.
-- 3) exclusive_auto_informar_data(_id, _date): o captador preenche a data SÓ quando a leitura não tem data
--    (trava a); grava data_fonte='corretor' (motivo G7: aprova com selo).
-- 4) exclusive_auto_data_vigente(_id): data base da leitura do contrato ATUAL (interna).
-- 5) exclusive_auto_portao(_id) (interna): a regra B em 'valendo' para TODA entrada pública do envio
--    manual. É chamada por exclusive_auto_registrar, que o 'enviar' manual de exclusive_transition já chama ANTES do
--    aprovador (exclusive_aprovar_auto). Bloqueio a–d (ou avaliação indisponível) => recusa e a transação inteira volta
--    (status, histórico, data, registro). Sem bloqueio => grava signed_on = data da leitura vigente (servidor), que o
--    aprovador usa. "Enviar para o gestor" com bloqueio não passa pelo aprovador (vai para 'enviada').
-- 6) exclusive_auto_enviar(_id): Enviar principal em 'valendo' = o 'enviar' de hoje (o portão faz a regra).
-- 7) exclusive_auto_enviar_gestor(_id, _data_errada, _document_id, _leitura_em, _so_encaminhar): "Enviar para o gestor" / "A data está
--    errada" (G6, vinculado ao documento E à versão da leitura mostrados quando o corretor abriu a confirmação), só em
--    'valendo'. Com bloqueio (inclusive sem leitura/sem data/avaliação indisponível): vai para 'enviada' aguardando o
--    gestor, sem aprovar e sem inventar data. Sem bloqueio: mesmo envio do item 6, por escolha.
-- 8) exclusive_auto_registrar: corpo da F1 + marca da escolha (AUTO_ESCOLHA) + portão em 'valendo' (AUTO_PORTAO).
-- 9) exclusive_set_signed_on e exclusive_confirmar_data_assinatura: corpo de PRODUÇÃO + 1 linha (AUTO_DATA_TRAVADA):
--    em 'valendo', o captador não altera data que veio da leitura (o gestor corrige). Fora disso, igual a hoje.
-- Versão 20270327120000 (coordenação t_8d81adb1): acima da main (20270322120000, #548), B1 #544 (→20270323120000),
-- #545 (→20270324120000/25), #546 (→20270326120000) e de todos os PRs abertos (08/12/2026).
-- Rollback: docs/sql/rollback/20270327120000_captacao_auto_tela.rollback.sql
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
  -- document_id + leitura_em: o contrato assinado ATUAL e a versão da leitura dele (o que a tela mostra);
  -- "A data está errada" devolve os dois, fixados quando o corretor abre a confirmação.
  RETURN jsonb_build_object('modo', _modo, 'manual', _c.manual,
    'data_travada', public.exclusive_auto_data_travada(_id), 'avaliacao', _r,
    'document_id', (SELECT d.id FROM public.exclusive_documents d WHERE d.capture_id = _id AND d.kind = 'assinado'
                     ORDER BY d.created_at DESC LIMIT 1),
    'leitura_em', (SELECT l.lido_em FROM public.exclusive_auto_leitura l
                    JOIN LATERAL (SELECT d.id, d.storage_path FROM public.exclusive_documents d
                                   WHERE d.capture_id = _id AND d.kind = 'assinado' ORDER BY d.created_at DESC LIMIT 1) d
                      ON d.id = l.document_id AND d.storage_path = l.storage_path));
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

-- 4) Data da leitura vigente (interna): a data base da leitura do documento 'assinado' ATUAL, vinda do contrato
--    (registro/corpo) ou digitada pelo corretor no caso (a). NULL quando não há leitura válida (arquivo trocado etc.).
--    O envio grava ESTA data em signed_on no servidor, na mesma transação do 'enviar' — nunca uma data do navegador.
CREATE OR REPLACE FUNCTION public.exclusive_auto_data_vigente(_id uuid)
 RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT l.data_base FROM public.exclusive_auto_leitura l
    JOIN LATERAL (SELECT d.id, d.storage_path FROM public.exclusive_documents d
                   WHERE d.capture_id = _id AND d.kind = 'assinado' ORDER BY d.created_at DESC LIMIT 1) d
      ON d.id = l.document_id AND d.storage_path = l.storage_path
   WHERE l.capture_id = _id
$function$;

-- 5) Portão da regra B (interno) ----------------------------------------------------------------------------------
-- Chamado pelo registrar quando quem chama é o 'enviar' manual de exclusive_transition (argumento explícito false),
-- antes do aprovador. Não depende de marca de sessão: nenhuma configuração da transação consegue pulá-lo.
-- "Enviar para o gestor" com bloqueio chama o registrar com true e não passa pelo aprovador (vai para 'enviada').
CREATE OR REPLACE FUNCTION public.exclusive_auto_portao(_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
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
  _data := public.exclusive_auto_data_vigente(_id);
  IF _data IS NULL THEN RAISE EXCEPTION 'Ação não permitida'; END IF;  -- sem bloqueio 'a' sempre há data
  UPDATE public.exclusive_captures SET signed_on = _data WHERE id = _id;  -- AUTO_DATA_SERVIDOR
END $function$;

-- 6) Enviar (botão principal, só em 'valendo') ------------------------------------------------------------------
-- Decisão B: sem porta nova de aprovação. É o MESMO 'enviar' de hoje (exclusive_transition); o portão (via registrar)
-- recusa a–d sem mudar nada e, sem bloqueio, grava a data da leitura vigente antes do aprovador. Uma transação.
CREATE OR REPLACE FUNCTION public.exclusive_auto_enviar(_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT _c.manual OR _c.captor_id IS DISTINCT FROM auth.uid()
     OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
     OR NOT coalesce(public.exclusive_can_view(_id, auth.uid()), false)
     OR NOT coalesce(public.exclusive_is_editor(_id, auth.uid()), false)
     OR _c.status NOT IN ('rascunho', 'devolvida')
     OR coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _c.organization_id),
                 'so_registrar') <> 'valendo'
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  PERFORM public.exclusive_transition(_id, 'enviar');
  RETURN jsonb_build_object('status', (SELECT status FROM public.exclusive_captures WHERE id = _id),
    'destino', (SELECT destino_previsto FROM public.exclusive_auto_registro WHERE capture_id = _id
                 ORDER BY criado_em DESC, id LIMIT 1));
END $function$;

-- 7) "Enviar para o gestor" / "A data está errada" (só em 'valendo') ---------------------------------------------
-- Decisão B: não existe porta nova de aprovação.
-- - Com bloqueio (a–d), inclusive sem leitura, sem data ou com a avaliação indisponível: a captação vai para 'enviada'
--   (aguarda o gestor, que a devolve com orientação ou corrige a data; não aprova), com o histórico 'enviar' e o
--   registro 'bloqueado' por escolha. Nenhuma data é inventada (signed_on fica como está).
-- - Sem bloqueio: o mesmo envio do botão principal (portão grava a data da leitura vigente + 'enviar' de hoje),
--   aprovada com selo e registrada como escolha do corretor.
-- _data_errada (G6): vale só para a leitura MOSTRADA quando o corretor abriu a confirmação: _document_id = assinado
-- atual E _leitura_em = versão da leitura (lido_em). Releitura ou troca de arquivo no meio = recusa, nada marcado.
-- _so_encaminhar (saída do estado de erro da tela, decisão MAX Principal 08/12): pedido EXPLÍCITO de análise humana.
--   Sempre 'enviada', NUNCA passa pelo aprovador, mesmo que a avaliação volte a funcionar entre a tela e o clique;
--   não grava data (signed_on fica como está). Não combina com _data_errada.
-- Assinatura de 4 parâmetros (rodadas anteriores, nunca publicada): removida para não haver sobrecarga ambígua.
DROP FUNCTION IF EXISTS public.exclusive_auto_enviar_gestor(uuid, boolean, uuid, timestamptz);
CREATE OR REPLACE FUNCTION public.exclusive_auto_enviar_gestor(_id uuid, _data_errada boolean DEFAULT false,
    _document_id uuid DEFAULT NULL, _leitura_em timestamptz DEFAULT NULL, _so_encaminhar boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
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
END $function$;

-- 8) Registrar (corpo da F1, produção 674cdeed…) + escolha pela marca da transação + portão em 'valendo' -----------
CREATE OR REPLACE FUNCTION public.exclusive_auto_registrar(_id uuid, _por_escolha boolean)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid; _modo text := 'so_registrar'; _r jsonb;
BEGIN
  IF _por_escolha IS NOT TRUE THEN PERFORM public.exclusive_auto_portao(_id); END IF; -- AUTO_PORTAO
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
  public.exclusive_auto_informar_data(uuid, date), public.exclusive_auto_enviar_gestor(uuid, boolean, uuid, timestamptz, boolean),
  public.exclusive_auto_enviar(uuid), public.exclusive_auto_data_vigente(uuid), public.exclusive_auto_portao(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_tela(uuid), public.exclusive_auto_informar_data(uuid, date),
  public.exclusive_auto_enviar_gestor(uuid, boolean, uuid, timestamptz, boolean), public.exclusive_auto_enviar(uuid) TO authenticated;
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
