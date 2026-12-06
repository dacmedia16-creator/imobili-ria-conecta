-- t_11a77c19 (PR2a da SPEC t_96df44f9, Denis 06/12/2026): recepção direta de leads do Chaves na Mão (webhook oficial,
-- https://chavesnamao.github.io/lead-documentation/) + dedupe compartilhado entre portais (lead_portal_juntar).
-- Depende do PR1 (20270219120000 e 20270220120000). Tudo nasce DESLIGADO: nenhuma imobiliária tem link do Chaves.
--
-- O que muda (aditivo):
--  1) leads.origem aceita 'chavesnamao' (CHECK leads_origem_check e lista fixa de lead_inserir; corpo de PRODUÇÃO,
--     md5 0e78be1f9e1b8ca5305db28bbb91b927, só a lista muda; search_path/SECURITY DEFINER iguais).
--  2) lead_portal_avisos: único passa de (organização, externo_id) para (organização, origem, externo_id). Sem isso, o
--     id de um lead do Chaves igual ao id de um aviso do Grupo ZAP viraria "duplicado" (ou erro) por engano.
--  3) lead_portal_juntar(_org,_tel,_ext,_origem,_cli,_por,_tipo): o bloco "mesmo telefone, lead aberto, dentro da janela
--     leads_juntar_horas (24 h)" do Grupo ZAP vira função compartilhada pelos portais (ZAP e Chaves). Vale ENTRE
--     origens: o lead do portal junta ao lead aberto de qualquer origem. A origem do lead fica a da 1ª entrada; a
--     secundária só aparece na nota. Juntado não reavisa (não há lead novo). O C2S NÃO passa por aqui (decisão fechada).
--  4) lead_grupo_olx_receber: corpo do PR1 (md5 d65f99b3f15691d1dfa3b07ddce9af98) usando lead_portal_juntar; o
--     duplicado de aviso juntado passa a olhar só os avisos do próprio Grupo ZAP. Resultados e códigos iguais.
--  5) lead_chavesnamao_receber(_token,_lead): token por imobiliária guardado só como hash em lead_origens.
--  6) lead_origem_token: corpo do PR1 (md5 be7f2e5189fd919814f06b690a3333f2) + ramo 'chavesnamao' (só administrador).
-- Nenhum envio sai desta migration. Desfazer: docs/sql/rollback/20270221120000_leads_chavesnamao.rollback.sql
BEGIN;

-- 0) Trava: base = produção (lead_inserir, CHECK) + PR1 (as duas funções recriadas).
DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure))
     <> '0e78be1f9e1b8ca5305db28bbb91b927' THEN
    RAISE EXCEPTION 'Base diferente da produção de 06/12 em lead_inserir: refaça a migration sobre o corpo atual';
  END IF;
  IF md5(pg_get_functiondef('public.lead_grupo_olx_receber(text,jsonb)'::regprocedure)) <> 'd65f99b3f15691d1dfa3b07ddce9af98' THEN
    RAISE EXCEPTION 'lead_grupo_olx_receber diferente do PR1 (20270219120000): aplique o PR1 antes';
  END IF;
  IF md5(pg_get_functiondef('public.lead_origem_token(text,text)'::regprocedure)) <> 'be7f2e5189fd919814f06b690a3333f2' THEN
    RAISE EXCEPTION 'lead_origem_token diferente do PR1 (20270219120000): aplique o PR1 antes';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'leads_origem_check'
        AND conrelid = 'public.leads'::regclass)
     <> 'CHECK ((origem = ANY (ARRAY[''manual''::text, ''formulario''::text, ''simulador''::text, ''whatsapp''::text, ''olx''::text, ''meta''::text, ''site''::text, ''outro''::text, ''grupo_olx''::text, ''c2s''::text])))' THEN
    RAISE EXCEPTION 'leads_origem_check diferente da produção de 06/12';
  END IF;
END $c$;

-- 1) Origem nova no lead.
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_origem_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_origem_check
  CHECK (origem IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s',
                    'chavesnamao'));

-- lead_inserir: corpo de PRODUÇÃO (pg_get_functiondef de 06/12, md5 0e78be1f9e1b8ca5305db28bbb91b927); só a lista muda.
CREATE OR REPLACE FUNCTION public.lead_inserir(_org uuid, _nome text, _telefone text, _email text, _origem text, _mensagem text, _capture_id uuid, _autor uuid, _simulado boolean, _consentimento text, _externo_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _id uuid; _captador uuid;
  _tel text := nullif(regexp_replace(coalesce(_telefone, ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s', 'chavesnamao') THEN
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

-- 2) Aviso juntado: o id externo é único por imobiliária E origem.
ALTER TABLE public.lead_portal_avisos DROP CONSTRAINT IF EXISTS lead_portal_avisos_externo_uniq;
ALTER TABLE public.lead_portal_avisos ADD CONSTRAINT lead_portal_avisos_externo_uniq UNIQUE (organization_id, origem, externo_id);

-- 3) Dedupe compartilhado entre portais (D4). Devolve o lead ao qual juntou (ou NULL = siga e crie o lead).
--    Quem chama já segura a trava da imobiliária. Grava: aviso juntado (com a origem), nota no lead, recebimento e
--    contador. Não cria lead, não distribui, não enfileira aviso ao corretor.
CREATE OR REPLACE FUNCTION public.lead_portal_juntar(_org uuid, _tel text, _ext text, _origem text, _cli text, _por text, _tipo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _horas integer; _ja uuid; _portal text;
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('grupo_olx', 'imovelweb', 'chavesnamao', 'cliqueimudei') THEN
    RAISE EXCEPTION 'Origem invalida' USING ERRCODE = '22023';
  END IF;
  -- Janela da imobiliária (padrão 24 h; 0 = desligado). Sem linha em lead_config também vale o padrão (o Chaves guarda
  -- o token em lead_origens, não em lead_config). Para o Grupo ZAP é igual ao bloco original (o token dele mora em
  -- lead_config, então a linha sempre existe).
  _horas := coalesce((SELECT c.leads_juntar_horas FROM public.lead_config c WHERE c.organization_id = _org), 24);
  IF _tel IS NULL OR _horas <= 0 THEN RETURN NULL; END IF;
  SELECT l.id INTO _ja FROM public.leads l
   WHERE l.organization_id = _org AND l.etapa NOT IN ('ganho', 'perdido') AND NOT l.simulado
     AND l.created_at > now() - make_interval(hours => _horas)
     AND public.lead_ia_contatos(l.telefone, NULL) && public.lead_ia_contatos(_tel, NULL)
   ORDER BY l.created_at DESC LIMIT 1;
  IF _ja IS NULL THEN RETURN NULL; END IF;
  _portal := CASE _origem WHEN 'grupo_olx' THEN '' WHEN 'chavesnamao' THEN ' Chaves na Mão'
                          WHEN 'imovelweb' THEN ' Imovelweb' WHEN 'cliqueimudei' THEN ' Cliquei Mudei' END;
  INSERT INTO public.lead_portal_avisos (organization_id, lead_id, externo_id, anuncio_codigo, anuncio_portal_id, portal_tipo, origem)
  VALUES (_org, _ja, _ext, _cli, _por, _tipo, _origem);
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
  VALUES (_org, _ja, 'nota', 'aviso juntado',
          left('Novo aviso do portal' || _portal || coalesce(' (' || _tipo || ')', '')
               || coalesce(' no anúncio ' || coalesce(_cli, _por), '') || ' juntado a este lead.'
               || CASE WHEN coalesce(public.portal_code_key(coalesce(_cli, _por)), '') <> ''
                        AND public.portal_code_key(coalesce(_cli, _por))
                            IS DISTINCT FROM public.portal_code_key(coalesce((SELECT anuncio_codigo FROM public.leads WHERE id = _ja), ''))
                       THEN ' O cliente também viu este outro imóvel.' ELSE '' END, 2000));
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'juntado', _origem);
  PERFORM public.lead_origem_contar(_org, _origem, 'juntado');
  RETURN _ja;
END $function$;
REVOKE ALL ON FUNCTION public.lead_portal_juntar(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_portal_juntar(uuid, text, text, text, text, text, text) TO service_role;

-- 4) Recepção do Grupo ZAP: corpo do PR1 com o bloco de juntar trocado por lead_portal_juntar (mesmo efeito: aviso,
--    nota, recebimento "juntado" e contador) e o duplicado de aviso juntado só entre avisos do Grupo ZAP.
CREATE OR REPLACE FUNCTION public.lead_grupo_olx_receber(_token text, _lead jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _ok boolean; _ext text; _id uuid; _cap uuid; _x jsonb; _ja uuid;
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
  -- (Mesma trava do Chaves na Mão: o dedupe entre portais também não é furado.)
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
     OR EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE organization_id = _org AND origem = 'grupo_olx' AND externo_id = _ext) THEN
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

  -- t_82c89141 item 7 / t_11a77c19 (D4): mesmo telefone, lead aberto dentro da janela -> junta (função compartilhada).
  _ja := public.lead_portal_juntar(_org, _tel, _ext, 'grupo_olx', _cli, _por, _tipo);
  IF _ja IS NOT NULL THEN RETURN jsonb_build_object('r', 'juntado'); END IF;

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

-- 5) Recepção do Chaves na Mão (doc oficial, segmento REALTY). A imobiliária é identificada pelo token da URL (hash em
--    lead_origens). O Basic Auth que o portal manda (e-mail:token da conta deles) NÃO chega aqui: o servidor o ignora.
--    Resultados: ok | duplicado | juntado | sem_contato | ignorado (veículos) -> 200; token -> 401; modulo -> 404;
--    invalido -> 400; limite -> 429.
CREATE OR REPLACE FUNCTION public.lead_chavesnamao_receber(_token text, _lead jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _ok boolean; _ext text; _id uuid; _cap uuid; _ad jsonb; _ja uuid; _seg text;
  _cli text; _por text; _tel text; _mail text; _nome text; _tran text; _tipo text; _fin text;
BEGIN
  IF _token IS NULL OR _token !~ '^[A-Za-z0-9_-]{40,64}$' THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT g.organization_id,
         (o.status = 'ativa' AND coalesce((SELECT m.enabled FROM public.organization_modules m
            WHERE m.organization_id = g.organization_id AND m.module = 'leads'), false))
    INTO _org, _ok
    FROM public.lead_origens g JOIN public.organizations o ON o.id = g.organization_id
   WHERE g.origem = 'chavesnamao' AND g.token_hash = encode(extensions.digest(_token, 'sha256'), 'hex');
  IF _org IS NULL THEN RETURN jsonb_build_object('r', 'token'); END IF;
  IF NOT _ok THEN PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'modulo'); RETURN jsonb_build_object('r', 'modulo'); END IF;

  -- Mesma trava do Grupo ZAP: um recebimento de portal por vez por imobiliária (o dedupe entre portais não é furado).
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_grupo_olx:' || _org::text, 0));
  IF (SELECT count(*) FROM public.lead_portal_recebimentos WHERE organization_id = _org
        AND origem = 'chavesnamao' AND created_at > now() - interval '1 hour') >= 600 THEN
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'limite');
    RETURN jsonb_build_object('r', 'limite');
  END IF;
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = _org AND created_at < now() - interval '2 days';

  IF jsonb_typeof(_lead) IS DISTINCT FROM 'object' THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'invalido', 'chavesnamao');
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  -- Veículos (segment VEHICLE) vêm de outro webhook do portal: confirma (200) sem criar lead. Só o valor conhecido de
  -- veículo é ignorado; segmento desconhecido vira "invalido" (400, o portal reenvia e o painel mostra o erro), para
  -- nunca descartar em silêncio um lead de imóvel. Sem segment = imóvel (doc: "sempre REALTY para imóveis").
  _seg := upper(btrim(coalesce(_lead->>'segment', 'REALTY')));
  IF _seg IN ('VEHICLE', 'VEHICLES') THEN
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'ignorado');
    RETURN jsonb_build_object('r', 'ignorado');
  ELSIF _seg <> 'REALTY' THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'invalido', 'chavesnamao');
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  _ext := CASE WHEN jsonb_typeof(_lead->'id') IN ('string', 'number') THEN btrim(_lead->>'id') END;
  IF _ext IS NULL OR char_length(_ext) NOT BETWEEN 1 AND 200 THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'invalido', 'chavesnamao');
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _org AND origem = 'chavesnamao' AND externo_id = _ext)
     OR EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE organization_id = _org AND origem = 'chavesnamao' AND externo_id = _ext) THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'duplicado', 'chavesnamao');
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END IF;

  _ad := CASE WHEN jsonb_typeof(_lead->'ad') = 'object' THEN _lead->'ad' ELSE '{}'::jsonb END;
  _cli := left(nullif(btrim(coalesce(_ad->>'reference', '')), ''), 60);
  _por := left(nullif(btrim(coalesce(_ad->>'id', '')), ''), 60);
  _nome := left(coalesce(nullif(btrim(regexp_replace(coalesce(_lead->>'name', ''), '\s+', ' ', 'g')), ''),
                         'Lead Chaves na Mão'), 120);
  -- Telefone "com DDD"; tira o 55 do país quando vier.
  _tel := regexp_replace(coalesce(_lead->>'phone', ''), '[^0-9]', '', 'g');
  IF _tel ~ '^55[1-9][0-9]{9,10}$' THEN _tel := substr(_tel, 3); END IF;
  IF _tel !~ '^[0-9]{8,15}$' THEN _tel := NULL; END IF;
  _mail := lower(btrim(coalesce(_lead->>'email', '')));
  IF char_length(_mail) > 160 OR _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN _mail := NULL; END IF;
  IF _tel IS NULL AND _mail IS NULL THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'sem_contato', 'chavesnamao');
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'sem_contato');
    RETURN jsonb_build_object('r', 'sem_contato');
  END IF;
  -- purpose: Venda -> venda; Locação -> aluguel; Venda/Locação (ou outro) -> sem transação (Funil de Venda).
  _fin := lower(translate(btrim(coalesce(_ad->>'purpose', '')), 'çãÇÃ', 'caCA'));
  _tran := CASE _fin WHEN 'venda' THEN 'venda' WHEN 'locacao' THEN 'aluguel' END;
  -- proposeTypeName ("Formulário WhatsApp") -> FORMULARIO_WHATSAPP (só letras e _, até 40).
  _tipo := upper(translate(btrim(coalesce(_lead->>'proposeTypeName', '')),
                           'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'));
  _tipo := left(btrim(regexp_replace(_tipo, '[^A-Z]+', '_', 'g'), '_'), 40);
  _tipo := CASE WHEN _tipo ~ '^[A-Z_]{1,40}$' THEN btrim(_tipo, '_') END;
  _tipo := nullif(_tipo, '');
  _cap := coalesce(public.lead_portal_captacao(_org, _cli), public.lead_portal_captacao(_org, _por));

  _ja := public.lead_portal_juntar(_org, _tel, _ext, 'chavesnamao', _cli, _por, _tipo);
  IF _ja IS NOT NULL THEN RETURN jsonb_build_object('r', 'juntado'); END IF;

  BEGIN
    _id := public.lead_inserir(_org, _nome, _tel, _mail, 'chavesnamao',
             left(public.lead_portal_limpar_mensagem(_lead->>'message'), 4000), _cap, NULL, false, NULL, _ext);
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'duplicado', 'chavesnamao');
    PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END;
  UPDATE public.leads SET anuncio_codigo = _cli, anuncio_portal_id = _por, portal_tipo = _tipo,
         portal_transacao = _tran, funil = public.lead_funil_da_transacao(_tran)
   WHERE id = _id;
  PERFORM public.lead_distribuir(_id, NULL, 'chaves na mão', NULL);
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'ok', 'chavesnamao');
  PERFORM public.lead_origem_contar(_org, 'chavesnamao', 'ok');
  RETURN jsonb_build_object('r', 'ok');
END $function$;
REVOKE ALL ON FUNCTION public.lead_chavesnamao_receber(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_chavesnamao_receber(text, jsonb) TO service_role;

-- 6) Link por origem: corpo do PR1 + ramo do Chaves na Mão (token em claro volta UMA vez; banco guarda só o hash em
--    lead_origens; gerar de novo invalida o anterior; desligar apaga o hash). Só administrador (42501 para os outros).
CREATE OR REPLACE FUNCTION public.lead_origem_token(_origem text, _acao text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _tok text;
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
  ELSIF _origem = 'chavesnamao' THEN
    -- Mesma garantia do Grupo ZAP: a imobiliária tem lead_config (distribuição, prazo, janela de juntar).
    INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
    IF _acao = 'gerar' THEN
      _tok := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
    END IF;
    INSERT INTO public.lead_origens AS o (organization_id, origem, token_hash, token_em, desde)
    VALUES (_org, 'chavesnamao', CASE WHEN _tok IS NOT NULL THEN encode(extensions.digest(_tok, 'sha256'), 'hex') END,
            CASE WHEN _tok IS NOT NULL THEN now() END, CASE WHEN _tok IS NOT NULL THEN now() END)
    ON CONFLICT (organization_id, origem) DO UPDATE
       SET token_hash = EXCLUDED.token_hash, token_em = EXCLUDED.token_em, desde = EXCLUDED.desde, updated_at = now();
    RETURN _tok;
  END IF;
  RAISE EXCEPTION 'Origem ainda indisponivel (aguardando o portal)' USING ERRCODE = '22023';
END $function$;

-- 7) Conferência final: atributos iguais aos de produção/PR1 (search_path vazio, SECURITY DEFINER, volátil).
DO $c$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)',
                            'lead_grupo_olx_receber(text,jsonb)', 'lead_origem_token(text,text)',
                            'lead_chavesnamao_receber(text,jsonb)',
                            'lead_portal_juntar(uuid,text,text,text,text,text,text)'] LOOP
    IF (SELECT proconfig::text <> '{"search_path=\"\""}' OR NOT prosecdef OR provolatile <> 'v'
          FROM pg_proc WHERE oid = ('public.' || _f)::regprocedure) THEN
      RAISE EXCEPTION 'Atributo diferente da produção em %', _f;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.lead_chavesnamao_receber(text,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.lead_chavesnamao_receber(text,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.lead_portal_juntar(uuid,text,text,text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.lead_portal_juntar(uuid,text,text,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Recepção do Chaves na Mão exposta ao app';
  END IF;
END $c$;

COMMIT;
