-- Rollback de 20270219120000_leads_origens_painel (t_badc5082). Volta as 4 funções ao corpo de PRODUÇÃO de 06/12/2026
-- (conferido por md5 no fim), apaga o que a migration criou e os avisos "portal" ainda na fila (fila técnica, sem
-- histórico do lead). Leads recebidos continuam (são da imobiliária). Rodar ANTES do rollback da configuração
-- inicial (20270220120000), se ela tiver sido aplicada: aquele rollback também mexe em lead_origens.
BEGIN;

DROP TRIGGER IF EXISTS zz_lead_portal_aviso ON public.leads;
DROP FUNCTION IF EXISTS public.lead_portal_aviso_enfileirar();
DROP FUNCTION IF EXISTS public.lead_origens_painel();
DROP FUNCTION IF EXISTS public.lead_origem_token(text, text);
DROP FUNCTION IF EXISTS public.lead_portal_aviso_configurar(boolean);
DROP FUNCTION IF EXISTS public.lead_portal_prontidao();

DELETE FROM public.lead_avisos_corretor WHERE evento = 'portal';
ALTER TABLE public.lead_avisos_corretor DROP CONSTRAINT IF EXISTS lead_avisos_corretor_evento_check;
ALTER TABLE public.lead_avisos_corretor ADD CONSTRAINT lead_avisos_corretor_evento_check
  CHECK (evento IN ('passagem', 'reenvio', 'historico', 'pronto', 'historico_pronto', 'c2s', 'transferencia', 'reativacao'));
DROP FUNCTION IF EXISTS public.lead_portal_aviso_texto(uuid);
ALTER TABLE public.lead_config DROP COLUMN IF EXISTS portal_aviso_whats;
ALTER TABLE public.lead_portal_recebimentos DROP COLUMN IF EXISTS origem;
ALTER TABLE public.lead_portal_avisos DROP COLUMN IF EXISTS origem;

-- Corpos de PRODUÇÃO de 06/12/2026 (pg_get_functiondef, verbatim).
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
  IF NOT _ok THEN RETURN jsonb_build_object('r', 'modulo'); END IF;

  -- Um recebimento por vez por imobiliária: limite e duplicado não são furados por envios simultâneos.
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_grupo_olx:' || _org::text, 0));
  IF (SELECT count(*) FROM public.lead_portal_recebimentos WHERE organization_id = _org
        AND created_at > now() - interval '1 hour') >= 600 THEN
    RETURN jsonb_build_object('r', 'limite');
  END IF;
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = _org AND created_at < now() - interval '2 days';

  _ext := CASE WHEN jsonb_typeof(_lead) = 'object' AND jsonb_typeof(_lead->'originLeadId') IN ('string', 'number')
               THEN btrim(_lead->>'originLeadId') END;
  IF _ext IS NULL OR char_length(_ext) NOT BETWEEN 1 AND 200 THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _org AND origem = 'grupo_olx' AND externo_id = _ext)
     OR EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE organization_id = _org AND externo_id = _ext) THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'duplicado');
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
      RETURN jsonb_build_object('r', 'juntado');
    END IF;
  END IF;

  BEGIN
    _id := public.lead_inserir(_org, _nome, _tel, _mail, 'grupo_olx',
             left(public.lead_portal_limpar_mensagem(_lead->>'message'), 4000), _cap, NULL, false, NULL, _ext);
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END;
  UPDATE public.leads SET anuncio_codigo = _cli, anuncio_portal_id = _por, portal_tipo = _tipo,
         portal_temperatura = _temp, portal_transacao = _tran, funil = public.lead_funil_da_transacao(_tran)
   WHERE id = _id;
  PERFORM public.lead_distribuir(_id, NULL, 'grupo zap', NULL);
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado) VALUES (_org, 'ok');
  RETURN jsonb_build_object('r', 'ok');
END $function$;

CREATE OR REPLACE FUNCTION public.lead_grupo_olx_token(_acao text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _tok text;
BEGIN
  IF NOT public.leads_gestor() THEN
    RAISE EXCEPTION 'Apenas gestor ou administrador configura o Grupo ZAP' USING ERRCODE = '42501';
  END IF;
  IF _acao IS NULL OR _acao NOT IN ('gerar', 'desligar') THEN
    RAISE EXCEPTION 'Acao invalida' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  IF _acao = 'gerar' THEN
    _tok := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  END IF;
  UPDATE public.lead_config
     SET grupo_olx_token_hash = CASE WHEN _tok IS NULL THEN NULL ELSE encode(extensions.digest(_tok, 'sha256'), 'hex') END,
         grupo_olx_token_em = CASE WHEN _tok IS NULL THEN NULL ELSE now() END, updated_at = now()
   WHERE organization_id = _org;
  RETURN _tok;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_c2s_receber(_token text, _lead jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.lead_config; _ok boolean; _x jsonb; _a jsonb; _ext text; _criado timestamptz; _id uuid;
  _nome text; _tel text; _mail text; _ref text; _imovel text; _hist text; _origem_c2s text; _p jsonb;
  _s jsonb; _resp uuid; _casou text; _msgs jsonb; _tran text; _lais text;
BEGIN
  IF _token IS NULL OR _token !~ '^[A-Za-z0-9_-]{40,64}$' THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT c.* INTO _c FROM public.lead_config c
   WHERE c.c2s_token_hash = encode(extensions.digest(_token, 'sha256'), 'hex');
  IF _c.organization_id IS NULL THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT (o.status = 'ativa' AND coalesce((SELECT m.enabled FROM public.organization_modules m
            WHERE m.organization_id = o.id AND m.module = 'leads'), false))
    INTO _ok FROM public.organizations o WHERE o.id = _c.organization_id;
  IF NOT coalesce(_ok, false) OR _c.c2s_desde IS NULL THEN RETURN jsonb_build_object('r', 'modulo'); END IF;

  -- Um recebimento por vez por imobiliária (o C2S pode mandar on_create e reenvios ao mesmo tempo).
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_c2s:' || _c.organization_id::text, 0));

  -- Lead buscado pelo servidor no C2S (marca posta pelo servidor depois do GET): só na imobiliária dona da conta.
  IF coalesce(_lead->>'_via_api', '') = 'true' AND NOT _c.c2s_busca_api THEN RETURN jsonb_build_object('r', 'invalido'); END IF;
  _x := CASE WHEN jsonb_typeof(_lead->'data') = 'object' THEN _lead->'data' ELSE _lead END;
  _a := CASE WHEN jsonb_typeof(_x->'attributes') = 'object' THEN _x->'attributes' END;
  _ext := CASE WHEN jsonb_typeof(_x->'id') IN ('string', 'number') THEN btrim(_x->>'id') END;
  IF _a IS NULL OR _ext IS NULL OR char_length(_ext) NOT BETWEEN 1 AND 200 THEN
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  _criado := public.lead_c2s_ts(_a->>'created_at');
  IF _criado IS NULL THEN RETURN jsonb_build_object('r', 'invalido'); END IF;
  -- Só leads novos (Denis 24/11: sem estoque antigo).
  IF _criado < _c.c2s_desde THEN RETURN jsonb_build_object('r', 'antigo'); END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _c.organization_id AND origem = 'c2s' AND externo_id = _ext) THEN
    RETURN jsonb_build_object('r', 'duplicado');
  END IF;

  -- Responsável = o MESMO corretor do C2S (e-mail ou nome único, ativo no ADM). t_01675911 (Denis 01/12): corretor do C2S
  -- sem cadastro ativo no ADM = o lead NÃO entra (não vai mais para o responsável padrão). Fica só a contagem técnica
  -- (imobiliária, dia, motivo; sem dado de cliente nem de corretor) e o C2S recebe 200 para não reenviar.
  _s := CASE WHEN jsonb_typeof(_a->'seller') = 'object' THEN _a->'seller' ELSE '{}'::jsonb END;
  SELECT r.responsavel, r.casou INTO _resp, _casou FROM public.lead_c2s_responsavel(_c.organization_id, _s->>'email', _s->>'name') r;
  IF _resp IS NULL THEN
    INSERT INTO public.lead_c2s_ignorados AS g (organization_id, dia, motivo)
    VALUES (_c.organization_id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 'corretor_sem_cadastro_ativo')
    ON CONFLICT (organization_id, dia, motivo) DO UPDATE SET n = g.n + 1, ultimo_em = now();
    RETURN jsonb_build_object('r', 'sem_corretor');
  END IF;

  -- Cliente
  _nome := left(coalesce(nullif(btrim(regexp_replace(coalesce(_a->'customer'->>'name', ''), '\s+', ' ', 'g')), ''), 'Lead C2S'), 120);
  _tel := regexp_replace(coalesce(_a->'customer'->>'phone', ''), '[^0-9]', '', 'g');
  IF _tel !~ '^[0-9]{10,13}$' THEN _tel := regexp_replace(coalesce(_a->'customer'->>'phone2', ''), '[^0-9]', '', 'g'); END IF;
  IF _tel ~ '^55[1-9][0-9]{9,10}$' THEN _tel := substr(_tel, 3); END IF;
  IF _tel !~ '^[0-9]{8,15}$' THEN _tel := NULL; END IF;
  _mail := lower(btrim(coalesce(_a->'customer'->>'email', '')));
  IF char_length(_mail) > 160 OR _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN _mail := NULL; END IF;
  IF _tel IS NULL AND _mail IS NULL THEN RETURN jsonb_build_object('r', 'sem_contato'); END IF;

  -- Imóvel de interesse
  _p := CASE WHEN jsonb_typeof(_a->'product') = 'object' THEN _a->'product' ELSE '{}'::jsonb END;
  _ref := left(nullif(btrim(coalesce(_p->>'prop_ref', '')), ''), 60);
  _imovel := left(nullif(concat_ws(' · ',
               nullif(btrim(regexp_replace(coalesce(_p->>'description', _a->>'description', ''), '^\[[^]]*\]\s*', '')), ''),
               nullif(concat_ws('/', nullif(btrim(_p->>'neighbourhood'), ''), nullif(btrim(_p->>'city'), '')), ''),
               CASE WHEN nullif(btrim(_p->>'price'), '') IS NOT NULL THEN 'R$ ' || btrim(_p->>'price') END,
               nullif(btrim(_p->'real_estate_detail'->>'negotiation_name'), ''),
               CASE WHEN btrim(coalesce(_a->>'url', '')) ~ '^https?://' THEN btrim(_a->>'url') END), ''), 300);

  -- Tipo de negócio do C2S (t_d4c8b724, Denis 24/11): "Aluguel" vai para o Funil de Locação;
  -- "Compra" e "Indefinido" (ou vazio) ficam no Funil de Venda.
  _tran := public.lead_transacao_c2s(_p->'real_estate_detail'->>'negotiation_name');

  -- Histórico: mensagens do C2S (cliente e corretor), mais antigas cortadas acima do limite.
  _msgs := CASE WHEN jsonb_typeof(_x->'messages') = 'array' AND jsonb_array_length(_x->'messages') > 0 THEN _x->'messages'
                WHEN jsonb_typeof(_a->'messages') = 'array' THEN _a->'messages' ELSE '[]'::jsonb END;
  SELECT string_agg(linha, E'\n' ORDER BY quando NULLS FIRST, ord) INTO _hist FROM (
    SELECT m.ord, public.lead_c2s_ts(m.v->>'created_at') AS quando,
           coalesce(to_char(public.lead_c2s_ts(m.v->>'created_at') AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') || ' ', '')
           || CASE WHEN m.v->>'sender_type' = 'Customer' THEN 'Cliente' ELSE 'Corretor/C2S' END || ': '
           || left(btrim(regexp_replace(coalesce(m.v->>'body', ''), '[[:space:]]+', ' ', 'g')), 400) AS linha
      FROM jsonb_array_elements(_msgs) WITH ORDINALITY m(v, ord)
     WHERE jsonb_typeof(m.v) = 'object' AND btrim(coalesce(m.v->>'body', '')) <> ''
     ORDER BY m.ord DESC LIMIT 15) h;
  -- t_c7337977: link da conversa da Laís (vem escrito numa mensagem; o corte de 400 acima o perde).
  _lais := public.lead_c2s_lais_url(_msgs);
  _origem_c2s := left(nullif(btrim(coalesce(_a->'lead_source'->>'name', '')), ''), 60);
  _hist := concat_ws(E'\n', CASE WHEN _origem_c2s IS NOT NULL THEN 'Origem no C2S: ' || _origem_c2s END, right(_hist, 3000));


  BEGIN
    _id := public.lead_inserir(_c.organization_id, _nome, _tel, _mail, 'c2s',
             left(concat_ws(E'\n', 'Imóvel: ' || coalesce(nullif(concat_ws(' · ', 'ref. ' || _ref, _imovel), ''), 'não informado no C2S'),
                            nullif(_hist, '')), 4000),
             NULL, NULL, false, NULL, _ext);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('r', 'duplicado');
  END;
  -- Sem rodízio nem captador: só o corretor do C2S. Já aceito (sem prazo de aceite) e sem prazo por tempo.
  UPDATE public.leads SET anuncio_codigo = _ref, imovel_interesse = _imovel, sem_prazo = _resp IS NOT NULL,
         portal_transacao = _tran, funil = public.lead_funil_da_transacao(_tran), c2s_lais_url = _lais,
         responsavel_id = _resp, atribuido_em = CASE WHEN _resp IS NOT NULL THEN now() END,
         aceito_em = CASE WHEN _resp IS NOT NULL THEN now() END,
         tentativas_aceite = CASE WHEN _resp IS NOT NULL THEN 1 ELSE 0 END, updated_at = now()
   WHERE id = _id;
  IF _resp IS NOT NULL THEN
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_c.organization_id, _id, 'atribuido', _resp::text,
            left(CASE _casou WHEN 'email' THEN 'C2S: mesmo corretor do C2S (e-mail)'
                             ELSE 'C2S: mesmo corretor do C2S (nome)' END
                 || '; sem prazo de aceite', 2000));
    PERFORM public.lead_notificar(_resp, _c.organization_id, 'Novo lead do C2S para você',
      'Lead "' || _nome || '": já está em Meus leads, sem prazo de aceite.');
    IF _c.c2s_aviso_whats THEN
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
      VALUES (_c.organization_id, _id, _resp, 'c2s', 'Novo lead do C2S (texto montado no envio).')
      ON CONFLICT (lead_id, evento) DO NOTHING;
    END IF;
  END IF;
  RETURN jsonb_build_object('r', 'ok', 'casou', _casou);
END $function$;

CREATE OR REPLACE FUNCTION public.lead_avisos_corretor_reservar(_lead uuid)
 RETURNS TABLE(aviso_id uuid, telefone text, texto text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _a record; _tel text; _txt text; _hist text; _hid uuid; _cod integer; _l public.leads; _desde timestamptz;
BEGIN
  FOR _a IN
    SELECT a.id, a.texto, a.evento, a.lead_id, a.organization_id, a.user_id, p.telefone AS fone, c.ia_aceite_whats AS aceite
      FROM public.lead_avisos_corretor a
      JOIN public.lead_config c ON c.organization_id = a.organization_id
      JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
      JOIN public.profiles p ON p.id = a.user_id
     WHERE a.status = 'pendente' AND (_lead IS NULL OR a.lead_id = _lead)
       AND a.created_at > now() - interval '1 day'
       AND ((a.evento IN ('passagem', 'reenvio', 'pronto')
             AND c.ia_aviso_corretor_whats AND c.ia_ativa AND c.ia_canal = 'ziontalk')
         -- t_32f5458d: aviso do C2S (chegada e transferência manual), com chave própria.
         OR (a.evento IN ('c2s', 'transferencia') AND c.c2s_aviso_whats)
         -- t_75223afe: lead da reativação distribuído pelo Reativo, mesma chave do aviso C2S.
         OR (a.evento = 'reativacao' AND c.c2s_aviso_whats))
       AND l.responsavel_id = a.user_id
       -- o "pronto" só sai depois do 1º aviso (que já leva o resumo e a conversa inteira)
       AND (a.evento <> 'pronto' OR NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor b WHERE b.lead_id = a.lead_id
                                                  AND b.evento IN ('passagem', 'reenvio') AND b.status IN ('pendente', 'enviando')
                                                  AND b.created_at > now() - interval '1 day'))
     ORDER BY a.created_at
     LIMIT 3
     FOR UPDATE OF a SKIP LOCKED
  LOOP
    _tel := regexp_replace(coalesce(_a.fone, ''), '[^0-9]', '', 'g');
    IF _tel !~ '^(55)?[1-9][0-9][0-9]{8,9}$' THEN
      UPDATE public.lead_avisos_corretor SET status = 'sem_telefone' WHERE id = _a.id;
      CONTINUE;
    END IF;
    -- t_32f5458d: 1 mensagem só, com telefone, imóvel e histórico do C2S. Sem código de aceite (já aceito).
    IF _a.evento IN ('c2s', 'transferencia', 'reativacao') THEN
      _txt := coalesce(CASE WHEN _a.evento = 'reativacao' THEN public.lead_reativo_aviso_texto(_a.lead_id)
                            ELSE public.lead_c2s_aviso_texto(_a.lead_id, _a.evento = 'transferencia') END, _a.texto);
      UPDATE public.lead_avisos_corretor SET status = 'enviando', texto = _txt WHERE id = _a.id;
      aviso_id := _a.id; telefone := _tel; texto := _txt;
      RETURN NEXT;
      CONTINUE;
    END IF;
    _cod := NULL;
    IF _a.aceite THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      IF public.lead_aceite_pendente(_l, _a.user_id) THEN
        _cod := public.lead_aceite_codigo(_a.lead_id, _a.user_id, _a.organization_id);
      END IF;
    END IF;
    IF _a.evento = 'pronto' THEN
      _txt := coalesce(public.lead_aviso_pronto_texto(_a.lead_id, _cod), _a.texto);
    ELSE
      _txt := coalesce(public.lead_aviso_corretor_texto(_a.lead_id, _a.evento = 'reenvio', _cod), _a.texto);
    END IF;
    UPDATE public.lead_avisos_corretor SET status = 'enviando', texto = _txt WHERE id = _a.id;
    aviso_id := _a.id; telefone := _tel; texto := _txt;
    RETURN NEXT;
    -- histórico: 1 por lead, logo depois do aviso; no "pronto", só as mensagens novas desde o 1º aviso
    IF _a.evento = 'pronto' THEN
      SELECT max(coalesce(b.enviado_em, b.created_at)) INTO _desde FROM public.lead_avisos_corretor b
       WHERE b.lead_id = _a.lead_id AND b.evento IN ('passagem', 'reenvio', 'historico');
      _hist := public.lead_aviso_corretor_historico(_a.lead_id, coalesce(_desde, '-infinity'::timestamptz));
    ELSE
      _hist := public.lead_aviso_corretor_historico(_a.lead_id);
    END IF;
    IF _hist IS NOT NULL THEN
      _hid := NULL;
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto, status)
      VALUES (_a.organization_id, _a.lead_id, _a.user_id,
              CASE WHEN _a.evento = 'pronto' THEN 'historico_pronto' ELSE 'historico' END, _hist, 'enviando')
      ON CONFLICT (lead_id, evento) DO NOTHING
      RETURNING id INTO _hid;
      IF _hid IS NOT NULL THEN
        aviso_id := _hid; telefone := _tel; texto := _hist;
        RETURN NEXT;
      END IF;
    END IF;
  END LOOP;
END $function$;

-- Depois dos corpos de produção (que não usam mais o contador).
DROP FUNCTION IF EXISTS public.lead_origem_contar(uuid, text, text);
DROP TABLE IF EXISTS public.lead_origens;

DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_grupo_olx_receber(text,jsonb)'::regprocedure)) <> 'b97c350e5c3cede20f3f189e19f29db9' THEN
    RAISE EXCEPTION 'Rollback: lead_grupo_olx_receber não voltou igual à produção';
  END IF;
  IF md5(pg_get_functiondef('public.lead_grupo_olx_token(text)'::regprocedure)) <> 'a1ef245e171ce01976196eb03f6cdf2b' THEN
    RAISE EXCEPTION 'Rollback: lead_grupo_olx_token não voltou igual à produção';
  END IF;
  IF md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) <> 'b8d43561aa692d76b966252f0b9cafbf' THEN
    RAISE EXCEPTION 'Rollback: lead_c2s_receber não voltou igual à produção';
  END IF;
  IF md5(pg_get_functiondef('public.lead_avisos_corretor_reservar(uuid)'::regprocedure)) <> '22519b37ad42e14b66a880438e03095e' THEN
    RAISE EXCEPTION 'Rollback: lead_avisos_corretor_reservar não voltou igual à produção';
  END IF;
END $c$;

COMMIT;
