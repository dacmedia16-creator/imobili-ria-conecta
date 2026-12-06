-- Rollback de 20270223120000_leads_chavesnamao (t_11a77c19, PR2a). Volta lead_inserir e o CHECK de origem ao estado
-- de PRODUÇÃO de 06/12/2026 e lead_grupo_olx_receber / lead_origem_token ao corpo do PR1 (conferidos por md5 no fim);
-- apaga lead_portal_juntar e lead_chavesnamao_receber e o link do Chaves na Mão (o portal passa a receber erro).
-- Rodar ANTES dos rollbacks do PR1 e junto com a volta do código (senão o painel mostra o Chaves ativo e o botão
-- Gerar responde erro). Não apaga lead nenhum: se já houver lead do Chaves na Mão (origem 'chavesnamao'), PARA com
-- erro e pede a decisão (o CHECK antigo não os aceita). Os avisos juntados e recebimentos técnicos vindos do Chaves
-- (origem = 'chavesnamao' SOMENTE; sem dado pessoal; a nota no lead continua) são apagados: o corpo do PR1 olha avisos
-- de qualquer origem e um id do Chaves igual a um id futuro do Grupo ZAP faria esse lead do ZAP sair como "duplicado".
-- Registros de outras origens (C2S, Grupo ZAP, Imovelweb...) não foram criados por esta migration e NÃO são tocados.
BEGIN;

-- 1º o receptor sai (nenhum lead novo do Chaves entra durante o rollback); depois a conferência.
DROP FUNCTION IF EXISTS public.lead_chavesnamao_receber(text, jsonb);
DO $c$
BEGIN
  IF EXISTS (SELECT 1 FROM public.leads WHERE origem = 'chavesnamao') THEN
    RAISE EXCEPTION 'Há leads do Chaves na Mão: o CHECK antigo não os aceita. Decida (manter PR2a ou mudar a origem desses leads) antes de desfazer';
  END IF;
END $c$;
-- Só o que esta migration introduziu (origem 'chavesnamao'). C2S, Grupo ZAP e qualquer outra origem ficam intactos.
DELETE FROM public.lead_portal_avisos WHERE origem = 'chavesnamao';
DELETE FROM public.lead_portal_recebimentos WHERE origem = 'chavesnamao';

UPDATE public.lead_origens SET token_hash = NULL, token_em = NULL, desde = NULL, updated_at = now()
 WHERE origem = 'chavesnamao' AND token_hash IS NOT NULL;

ALTER TABLE public.lead_portal_avisos DROP CONSTRAINT IF EXISTS lead_portal_avisos_externo_uniq;
ALTER TABLE public.lead_portal_avisos ADD CONSTRAINT lead_portal_avisos_externo_uniq UNIQUE (organization_id, externo_id);

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_origem_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_origem_check
  CHECK (origem IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s'));

-- lead_inserir: corpo de PRODUÇÃO de 06/12/2026 (pg_get_functiondef, verbatim).
CREATE OR REPLACE FUNCTION public.lead_inserir(_org uuid, _nome text, _telefone text, _email text, _origem text, _mensagem text, _capture_id uuid, _autor uuid, _simulado boolean, _consentimento text, _externo_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _id uuid; _captador uuid;
  _tel text := nullif(regexp_replace(coalesce(_telefone, ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s') THEN
    RAISE EXCEPTION 'Origem invalida' USING ERRCODE = '22023';
  END IF;
  IF _capture_id IS NOT NULL THEN
    SELECT c.captor_id INTO _captador FROM public.exclusive_captures c
     WHERE c.id = _capture_id AND c.organization_id = _org AND c.discarded_at IS NULL AND c.archived_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Captacao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  END IF;
  INSERT INTO public.leads (organization_id, nome, telefone, email, origem, mensagem, capture_id, captador_id,
                            created_by, simulado, consentimento_em, consentimento_texto, externo_id)
  VALUES (_org, btrim(_nome), _tel, nullif(lower(btrim(coalesce(_email, ''))), ''), _origem,
          nullif(btrim(coalesce(_mensagem, '')), ''), _capture_id, _captador, _autor, coalesce(_simulado, false),
          CASE WHEN nullif(btrim(coalesce(_consentimento, '')), '') IS NOT NULL THEN now() END,
          nullif(btrim(coalesce(_consentimento, '')), ''), _externo_id)
  RETURNING id INTO _id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
  VALUES (_org, _id, 'criado', _origem, _autor);
  IF _capture_id IS NOT NULL THEN
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
    VALUES (_org, _id, 'vinculo', _captador::text, _autor);
  END IF;
  RETURN _id;
END $function$;

-- lead_grupo_olx_receber: corpo do PR1 (20270219120000, verbatim).
CREATE OR REPLACE FUNCTION public.lead_grupo_olx_receber(_token text, _lead jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _ok boolean; _ext text; _id uuid; _cap uuid; _x jsonb; _horas integer; _ja uuid;
  _cli text; _por text; _tel text; _mail text; _nome text; _temp text; _tran text; _tipo text;
BEGIN
  IF _token IS NULL OR _token !~ '^[A-Za-z0-9_-]{40,64}$' THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT c.organization_id,
         (o.status = 'ativa' AND coalesce((SELECT m.enabled FROM public.organization_modules m
            WHERE m.organization_id = c.organization_id AND m.module = 'leads'), false))
    INTO _org, _ok
    FROM public.lead_config c JOIN public.organizations o ON o.id = c.organization_id
   WHERE c.grupo_olx_token_hash = encode(extensions.digest(_token, 'sha256'), 'hex');
  IF _org IS NULL THEN RETURN jsonb_build_object('r', 'token'); END IF;
  IF NOT _ok THEN PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'modulo'); RETURN jsonb_build_object('r', 'modulo'); END IF;

  -- Um recebimento por vez por imobiliária: limite e duplicado não são furados por envios simultâneos.
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_grupo_olx:' || _org::text, 0));
  IF (SELECT count(*) FROM public.lead_portal_recebimentos WHERE organization_id = _org
        AND origem = 'grupo_olx'
        AND created_at > now() - interval '1 hour') >= 600 THEN
    PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'limite');
    RETURN jsonb_build_object('r', 'limite');
  END IF;
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = _org AND created_at < now() - interval '2 days';

  _ext := CASE WHEN jsonb_typeof(_lead) = 'object' AND jsonb_typeof(_lead->'originLeadId') IN ('string', 'number')
               THEN btrim(_lead->>'originLeadId') END;
  IF _ext IS NULL OR char_length(_ext) NOT BETWEEN 1 AND 200 THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'invalido');
    PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _org AND origem = 'grupo_olx' AND externo_id = _ext)
     OR EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE organization_id = _org AND externo_id = _ext) THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'duplicado');
    PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END IF;

  _x := CASE WHEN jsonb_typeof(_lead->'extraData') = 'object' THEN _lead->'extraData' ELSE '{}'::jsonb END;
  _cli := left(nullif(btrim(coalesce(_lead->>'clientListingId', '')), ''), 60);
  _por := left(nullif(btrim(coalesce(_lead->>'originListingId', '')), ''), 60);
  _nome := left(coalesce(nullif(btrim(regexp_replace(coalesce(_lead->>'name', ''), '\s+', ' ', 'g')), ''),
                         'Lead Grupo ZAP'), 120);
  _tel := regexp_replace(coalesce(_lead->>'ddd', '') || coalesce(_lead->>'phone', ''), '[^0-9]', '', 'g');
  IF _tel !~ '^[0-9]{10,11}$' THEN _tel := regexp_replace(coalesce(_lead->>'phoneNumber', ''), '[^0-9]', '', 'g'); END IF;
  IF _tel !~ '^[0-9]{8,15}$' THEN _tel := NULL; END IF;
  _mail := lower(btrim(coalesce(_lead->>'email', '')));
  IF char_length(_mail) > 160 OR _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN _mail := NULL; END IF;
  IF _tel IS NULL AND _mail IS NULL THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'sem_contato');
    PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'sem_contato');
    RETURN jsonb_build_object('r', 'sem_contato');
  END IF;
  _temp := CASE lower(btrim(coalesce(_lead->>'temperature', '')))
             WHEN 'baixa' THEN 'baixa' WHEN 'média' THEN 'media' WHEN 'media' THEN 'media' WHEN 'alta' THEN 'alta' END;
  _tran := CASE upper(btrim(coalesce(_lead->>'transactionType', ''))) WHEN 'SELL' THEN 'venda' WHEN 'RENT' THEN 'aluguel' END;
  _tipo := CASE WHEN _lead->>'leadOrigin' = 'MCMV_OLX' THEN 'MCMV'
                WHEN upper(btrim(coalesce(_x->>'leadType', ''))) ~ '^[A-Z_]{1,40}$' THEN upper(btrim(_x->>'leadType')) END;
  _cap := coalesce(public.lead_portal_captacao(_org, _cli), public.lead_portal_captacao(_org, _por));

  -- t_82c89141 item 7: a OLX manda 1 evento por ação (CONTACT_FORM, PHONE_VIEW...). Mesmo telefone, MESMA
  -- imobiliária, lead ainda aberto e criado dentro da janela (lead_config.leads_juntar_horas, 0 = desligado):
  -- junta ao lead existente. Sem lead novo, sem 1ª mensagem nova, sem fila de corretores.
  SELECT coalesce(leads_juntar_horas, 24) INTO _horas FROM public.lead_config WHERE organization_id = _org;
  IF _tel IS NOT NULL AND _horas > 0 THEN
    SELECT l.id INTO _ja FROM public.leads l
     WHERE l.organization_id = _org AND l.etapa NOT IN ('ganho', 'perdido') AND NOT l.simulado
       AND l.created_at > now() - make_interval(hours => _horas)
       AND public.lead_ia_contatos(l.telefone, NULL) && public.lead_ia_contatos(_tel, NULL)
     ORDER BY l.created_at DESC LIMIT 1;
    IF _ja IS NOT NULL THEN
      INSERT INTO public.lead_portal_avisos (organization_id, lead_id, externo_id, anuncio_codigo, anuncio_portal_id, portal_tipo)
      VALUES (_org, _ja, _ext, _cli, _por, _tipo);
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
      VALUES (_org, _ja, 'nota', 'aviso juntado',
              left('Novo aviso do portal' || coalesce(' (' || _tipo || ')', '')
                   || coalesce(' no anúncio ' || coalesce(_cli, _por), '') || ' juntado a este lead.'
                   || CASE WHEN coalesce(public.portal_code_key(coalesce(_cli, _por)), '') <> ''
                            AND public.portal_code_key(coalesce(_cli, _por))
                                IS DISTINCT FROM public.portal_code_key(coalesce((SELECT anuncio_codigo FROM public.leads WHERE id = _ja), ''))
                           THEN ' O cliente também viu este outro imóvel.' ELSE '' END, 2000));
      INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'juntado');
      PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'juntado');
      RETURN jsonb_build_object('r', 'juntado');
    END IF;
  END IF;

  BEGIN
    _id := public.lead_inserir(_org, _nome, _tel, _mail, 'grupo_olx',
             left(public.lead_portal_limpar_mensagem(_lead->>'message'), 4000), _cap, NULL, false, NULL, _ext);
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'duplicado');
    PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END;
  UPDATE public.leads SET anuncio_codigo = _cli, anuncio_portal_id = _por, portal_tipo = _tipo,
         portal_temperatura = _temp, portal_transacao = _tran, funil = public.lead_funil_da_transacao(_tran)
   WHERE id = _id;
  PERFORM public.lead_distribuir(_id, NULL, 'grupo zap', NULL);
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'ok');
  PERFORM public.lead_origem_contar(_org, 'grupo_olx', 'ok');
  RETURN jsonb_build_object('r', 'ok');
END $function$;

-- lead_origem_token: corpo do PR1 (20270219120000, verbatim).
CREATE OR REPLACE FUNCTION public.lead_origem_token(_origem text, _acao text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid;
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador gera ou desliga o link' USING ERRCODE = '42501';
  END IF;
  _org := public.lead_ctx();
  IF _acao IS NULL OR _acao NOT IN ('gerar', 'desligar') THEN
    RAISE EXCEPTION 'Acao invalida' USING ERRCODE = '22023';
  END IF;
  IF _origem = 'grupo_olx' THEN
    RETURN public.lead_grupo_olx_token(_acao);
  ELSIF _origem = 'c2s' THEN
    IF _acao = 'gerar' THEN RETURN public.lead_c2s_token_gerar(_org, now()); END IF;
    PERFORM public.lead_c2s_desligar(_org);
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'Origem ainda indisponivel (aguardando o portal)' USING ERRCODE = '22023';
END $function$;

DROP FUNCTION IF EXISTS public.lead_portal_juntar(uuid, text, text, text, text, text, text);

-- Conferência: corpos iguais aos de produção / PR1 (md5) e atributos preservados.
DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure)) <> '0e78be1f9e1b8ca5305db28bbb91b927'
     OR md5(pg_get_functiondef('public.lead_grupo_olx_receber(text,jsonb)'::regprocedure)) <> 'd65f99b3f15691d1dfa3b07ddce9af98'
     OR md5(pg_get_functiondef('public.lead_origem_token(text,text)'::regprocedure)) <> 'be7f2e5189fd919814f06b690a3333f2' THEN
    RAISE EXCEPTION 'Rollback não restaurou os corpos de produção/PR1 (md5 diferente)';
  END IF;
END $c$;

COMMIT;
