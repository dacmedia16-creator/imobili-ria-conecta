-- t_badc5082 (PR1 da SPEC t_96df44f9, Denis 06/12/2026): painel "Origens dos leads" (só administrador), contadores
-- por origem sem dado pessoal, link do Grupo ZAP e do C2S gerado pelo painel e aviso ao corretor no WhatsApp para
-- lead de portal (evento "portal", chave própria lead_config.portal_aviso_whats, nasce DESLIGADA).
--
-- O que muda (aditivo; tudo nasce desligado):
--  1) lead_origens (nova): 1 linha por imobiliária e origem com os contadores (total, último lead, último resultado,
--     último erro = SÓ o código). RLS ligada, sem GRANT para anon/authenticated: só funções SECURITY DEFINER leem.
--     Grupo ZAP e C2S continuam com o token nas colunas de lead_config (D1); token_hash daqui fica para o PR2.
--  2) lead_config.portal_aviso_whats (false); evento "portal" em lead_avisos_corretor; coluna origem (padrão
--     grupo_olx) em lead_portal_recebimentos (limite de 600/h passa a ser por origem) e lead_portal_avisos.
--  3) lead_grupo_olx_receber e lead_c2s_receber: corpo de PRODUÇÃO + só o contador. O C2S não muda de fluxo.
--  4) lead_grupo_olx_token: só administrador (D3; antes gestor também).
--  5) lead_avisos_corretor_reservar: corpo de PRODUÇÃO + ramo "portal" (texto montado no envio).
--  6) RPCs do painel (só administrador da imobiliária atual, 42501 para os outros): lead_origens_painel(),
--     lead_origem_token(_origem, _acao), lead_portal_aviso_configurar(_ativo), lead_portal_prontidao().
--  7) Aviso "portal": gatilho em leads (responsavel_id mudou) enfileira 1 aviso por lead para o responsável da vez,
--     idempotente; aceite vencido -> o próximo corretor recebe; mesmo corretor -> não reenvia; juntado não reavisa.
-- Nenhum envio sai desta migration. Desfazer: docs/sql/rollback/20270219120000_leads_origens_painel.rollback.sql
BEGIN;

-- 0) Trava: as funções recriadas aqui têm de estar EXATAMENTE como em produção em 06/12/2026.
DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_grupo_olx_receber(text,jsonb)'::regprocedure)) <> 'b97c350e5c3cede20f3f189e19f29db9' THEN
    RAISE EXCEPTION 'Base diferente da produção de 06/12 em lead_grupo_olx_receber: refaça a migration sobre o corpo atual';
  END IF;
  IF md5(pg_get_functiondef('public.lead_grupo_olx_token(text)'::regprocedure)) <> 'a1ef245e171ce01976196eb03f6cdf2b' THEN
    RAISE EXCEPTION 'Base diferente da produção de 06/12 em lead_grupo_olx_token: refaça a migration sobre o corpo atual';
  END IF;
  IF md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) <> 'b8d43561aa692d76b966252f0b9cafbf' THEN
    RAISE EXCEPTION 'Base diferente da produção de 06/12 em lead_c2s_receber: refaça a migration sobre o corpo atual';
  END IF;
  IF md5(pg_get_functiondef('public.lead_avisos_corretor_reservar(uuid)'::regprocedure)) <> '22519b37ad42e14b66a880438e03095e' THEN
    RAISE EXCEPTION 'Base diferente da produção de 06/12 em lead_avisos_corretor_reservar: refaça a migration sobre o corpo atual';
  END IF;
END $c$;

-- 1) Contadores por imobiliária e origem (D1/D2). Sem nome, telefone, e-mail, corpo nem token.
CREATE TABLE IF NOT EXISTS public.lead_origens (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  origem text NOT NULL CHECK (origem IN ('grupo_olx', 'c2s', 'imovelweb', 'chavesnamao', 'cliqueimudei')),
  token_hash text CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_em timestamptz,
  desde timestamptz,
  total integer NOT NULL DEFAULT 0 CHECK (total >= 0),
  ultimo_em timestamptz,
  ultimo_resultado text CHECK (ultimo_resultado ~ '^[a-z_]{1,30}$'),
  ultimo_erro text CHECK (ultimo_erro ~ '^[a-z_]{1,30}$'),
  ultimo_erro_em timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, origem)
);
CREATE UNIQUE INDEX IF NOT EXISTS lead_origens_token_hash_uniq ON public.lead_origens (token_hash) WHERE token_hash IS NOT NULL;
ALTER TABLE public.lead_origens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_origens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.lead_origens TO service_role;

-- 2) Chave do aviso de portal (D5) e origem nos registros do portal (D2/D4).
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS portal_aviso_whats boolean NOT NULL DEFAULT false;
ALTER TABLE public.lead_avisos_corretor DROP CONSTRAINT IF EXISTS lead_avisos_corretor_evento_check;
ALTER TABLE public.lead_avisos_corretor ADD CONSTRAINT lead_avisos_corretor_evento_check
  CHECK (evento IN ('passagem', 'reenvio', 'historico', 'pronto', 'historico_pronto', 'c2s', 'transferencia', 'reativacao',
                    'portal'));
ALTER TABLE public.lead_portal_recebimentos ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'grupo_olx'
  CHECK (origem IN ('grupo_olx', 'imovelweb', 'chavesnamao', 'cliqueimudei'));
ALTER TABLE public.lead_portal_avisos ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'grupo_olx'
  CHECK (origem IN ('grupo_olx', 'imovelweb', 'chavesnamao', 'cliqueimudei'));

-- 3) Contador (só chamado pelas funções de recepção). Lead criado ou juntado soma 1 no total; erro guarda só o código.
CREATE OR REPLACE FUNCTION public.lead_origem_contar(_org uuid, _origem text, _r text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  INSERT INTO public.lead_origens AS o (organization_id, origem, total, ultimo_em, ultimo_resultado, ultimo_erro, ultimo_erro_em)
  VALUES (_org, _origem, CASE WHEN _r IN ('ok', 'juntado') THEN 1 ELSE 0 END,
          CASE WHEN _r IN ('ok', 'juntado') THEN now() END, _r,
          CASE WHEN _r IN ('modulo', 'invalido', 'limite', 'sem_contato', 'sem_corretor') THEN _r END,
          CASE WHEN _r IN ('modulo', 'invalido', 'limite', 'sem_contato', 'sem_corretor') THEN now() END)
  ON CONFLICT (organization_id, origem) DO UPDATE
     SET total = o.total + CASE WHEN _r IN ('ok', 'juntado') THEN 1 ELSE 0 END,
         ultimo_em = CASE WHEN _r IN ('ok', 'juntado') THEN now() ELSE o.ultimo_em END,
         ultimo_resultado = _r,
         ultimo_erro = CASE WHEN _r IN ('modulo', 'invalido', 'limite', 'sem_contato', 'sem_corretor') THEN _r ELSE o.ultimo_erro END,
         ultimo_erro_em = CASE WHEN _r IN ('modulo', 'invalido', 'limite', 'sem_contato', 'sem_corretor') THEN now() ELSE o.ultimo_erro_em END,
         updated_at = now()
$function$;
REVOKE ALL ON FUNCTION public.lead_origem_contar(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_origem_contar(uuid, text, text) TO service_role;

-- 5) Recepção do Grupo ZAP: corpo de PRODUÇÃO (md5 b97c350e5c3cede20f3f189e19f29db9) + contador por resultado
--    (lead_origem_contar) + limite de 600/h só da origem grupo_olx. Fluxo, códigos e dedupe iguais.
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

-- 6) Recepção do C2S: corpo de PRODUÇÃO (md5 b8d43561aa692d76b966252f0b9cafbf) + SÓ o contador. Fluxo do C2S intacto
--    (sem lead_portal_juntar, sem aviso novo).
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
  IF NOT coalesce(_ok, false) OR _c.c2s_desde IS NULL THEN PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'modulo'); RETURN jsonb_build_object('r', 'modulo'); END IF;

  -- Um recebimento por vez por imobiliária (o C2S pode mandar on_create e reenvios ao mesmo tempo).
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_c2s:' || _c.organization_id::text, 0));

  -- Lead buscado pelo servidor no C2S (marca posta pelo servidor depois do GET): só na imobiliária dona da conta.
  IF coalesce(_lead->>'_via_api', '') = 'true' AND NOT _c.c2s_busca_api THEN PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'invalido'); RETURN jsonb_build_object('r', 'invalido'); END IF;
  _x := CASE WHEN jsonb_typeof(_lead->'data') = 'object' THEN _lead->'data' ELSE _lead END;
  _a := CASE WHEN jsonb_typeof(_x->'attributes') = 'object' THEN _x->'attributes' END;
  _ext := CASE WHEN jsonb_typeof(_x->'id') IN ('string', 'number') THEN btrim(_x->>'id') END;
  IF _a IS NULL OR _ext IS NULL OR char_length(_ext) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  _criado := public.lead_c2s_ts(_a->>'created_at');
  IF _criado IS NULL THEN PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'invalido'); RETURN jsonb_build_object('r', 'invalido'); END IF;
  -- Só leads novos (Denis 24/11: sem estoque antigo).
  IF _criado < _c.c2s_desde THEN PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'antigo'); RETURN jsonb_build_object('r', 'antigo'); END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _c.organization_id AND origem = 'c2s' AND externo_id = _ext) THEN
    PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'duplicado');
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
    PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'sem_corretor');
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
  IF _tel IS NULL AND _mail IS NULL THEN PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'sem_contato'); RETURN jsonb_build_object('r', 'sem_contato'); END IF;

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
    PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'duplicado');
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
  PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'ok');
  RETURN jsonb_build_object('r', 'ok', 'casou', _casou);
END $function$;

-- 7) Link do Grupo ZAP: corpo de PRODUÇÃO (md5 a1ef245e171ce01976196eb03f6cdf2b) trocando leads_gestor() por leads_admin().
CREATE OR REPLACE FUNCTION public.lead_grupo_olx_token(_acao text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _tok text;
BEGIN
  -- t_badc5082 (D3, Denis 06/12): só o administrador gera/desliga o link (antes: gestor ou administrador).
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador configura o Grupo ZAP' USING ERRCODE = '42501';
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

-- 8) Reserva dos avisos: corpo de PRODUÇÃO (md5 22519b37ad42e14b66a880438e03095e) + ramo "portal".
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
         OR (a.evento = 'reativacao' AND c.c2s_aviso_whats)
         -- t_badc5082: lead de portal direto (Grupo ZAP), chave própria, independente da IA ligada.
         OR (a.evento = 'portal' AND c.portal_aviso_whats))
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
    -- t_badc5082: 1 mensagem só (cliente, telefone, imóvel, portal, prazo de aceite). Sem código de aceite.
    IF _a.evento = 'portal' THEN
      _txt := coalesce(public.lead_portal_aviso_texto(_a.lead_id), _a.texto);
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

-- 9) Funções novas.

-- 9a) Texto do aviso "portal" (montado no envio, como o do C2S). Só nome da imobiliária, cliente, telefone, imóvel,
--     portal e prazo de aceite. Nunca é registrado em log.
CREATE OR REPLACE FUNCTION public.lead_portal_aviso_texto(_lead uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE l public.leads; _org text; _tel text; _portal text; _imo text; _prazo text; _txt text;
BEGIN
  SELECT x.* INTO l FROM public.leads x WHERE x.id = _lead;
  IF NOT FOUND THEN RETURN NULL; END IF;
  _org := nullif(btrim(public.lead_ia_org_nome(l.organization_id)), '');
  _tel := public.lead_aviso_telefone_txt(l.telefone);  -- "(15) 99999-0000 · wa.me/5515999990000"
  _portal := CASE l.origem WHEN 'grupo_olx' THEN 'Grupo ZAP (ZAP/Viva Real/OLX)' WHEN 'imovelweb' THEN 'Imovelweb'
                           WHEN 'chavesnamao' THEN 'Chaves na Mão' WHEN 'cliqueimudei' THEN 'Cliquei Mudei' ELSE 'Portal' END
             || coalesce(' · ' || nullif(l.portal_tipo, ''), '');
  _imo := nullif(concat_ws(E'\n',
            'Ref. ' || nullif(btrim(coalesce(l.anuncio_codigo, l.anuncio_portal_id)), ''),
            CASE l.portal_transacao WHEN 'venda' THEN 'Venda' WHEN 'aluguel' THEN 'Aluguel' END), '');
  SELECT public.lead_prazo_txt(c.prazo_aceite_min) INTO _prazo FROM public.lead_config c WHERE c.organization_id = l.organization_id;
  _txt := concat_ws(E'\n\n',
    '🏠 *Novo lead de portal para você*' || coalesce(' · ' || _org, ''),
    concat_ws(E'\n',
      '👤 *' || coalesce(nullif(btrim(regexp_replace(coalesce(l.nome, ''), '[*_~`]', '', 'g')), ''), 'Cliente sem nome') || '*',
      CASE WHEN _tel IS NOT NULL THEN '📞 ' || split_part(_tel, ' · ', 1) || E'\n👉 ' || split_part(_tel, ' · ', 2)
           WHEN nullif(btrim(l.telefone), '') IS NOT NULL THEN '📞 ' || btrim(l.telefone) END,
      CASE WHEN nullif(btrim(l.telefone), '') IS NULL AND nullif(btrim(l.email), '') IS NOT NULL THEN '📧 ' || btrim(l.email) END),
    CASE WHEN _imo IS NOT NULL THEN E'🏡 *Imóvel*\n' || _imo END,
    '📍 ' || _portal || ' · ' || to_char(l.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'),
    CASE WHEN l.sem_prazo OR l.aceito_em IS NOT NULL THEN '✅ Já está em *Meus leads* no ADM.'
         ELSE '⏱️ Aceite em *Meus leads* no ADM' || coalesce(' em até ' || _prazo, '') || '.' END);
  RETURN left(_txt, 2000);
END $function$;
REVOKE ALL ON FUNCTION public.lead_portal_aviso_texto(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_portal_aviso_texto(uuid) TO service_role;

-- 9b) Enfileira o aviso "portal" para o corretor da vez (D5). Dispara quando o responsável muda (lead_distribuir,
--     aceite vencido, atribuição manual). Idempotente: mesmo corretor = nada; outro corretor = a linha passa a ele,
--     volta a "pendente" e o anterior não recebe novo envio. "enviando" nunca é mexido. Quem pegou o lead para si
--     (auth.uid() = novo responsável) não é avisado de si mesmo. Lead juntado não passa por aqui (não há lead novo).
CREATE OR REPLACE FUNCTION public.lead_portal_aviso_enfileirar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.responsavel_id IS NULL OR NEW.simulado OR NEW.arquivado_em IS NOT NULL OR NEW.etapa IN ('ganho', 'perdido')
     OR NEW.origem NOT IN ('grupo_olx', 'imovelweb', 'chavesnamao', 'cliqueimudei')
     OR NEW.responsavel_id IS NOT DISTINCT FROM auth.uid()
     OR NOT EXISTS (SELECT 1 FROM public.lead_config c WHERE c.organization_id = NEW.organization_id AND c.portal_aviso_whats) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.lead_avisos_corretor AS a (organization_id, lead_id, user_id, evento, texto)
  VALUES (NEW.organization_id, NEW.id, NEW.responsavel_id, 'portal', 'Novo lead de portal (texto montado no envio).')
  ON CONFLICT (lead_id, evento) DO UPDATE
     SET user_id = EXCLUDED.user_id, texto = EXCLUDED.texto, status = 'pendente', created_at = now(), enviado_em = NULL
   WHERE a.status <> 'enviando' AND a.user_id IS DISTINCT FROM EXCLUDED.user_id;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.lead_portal_aviso_enfileirar() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_lead_portal_aviso ON public.leads;
CREATE TRIGGER zz_lead_portal_aviso AFTER INSERT OR UPDATE OF responsavel_id ON public.leads
  FOR EACH ROW WHEN (NEW.responsavel_id IS NOT NULL) EXECUTE FUNCTION public.lead_portal_aviso_enfileirar();

-- 9c) Painel "Origens dos leads" (só administrador da imobiliária atual). Nunca devolve token nem hash.
CREATE OR REPLACE FUNCTION public.lead_origens_painel()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _c public.lead_config; _o jsonb;
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador vê as origens dos leads' USING ERRCODE = '42501';
  END IF;
  _org := public.lead_ctx();
  SELECT * INTO _c FROM public.lead_config WHERE organization_id = _org;
  SELECT jsonb_agg(jsonb_build_object(
           'origem', x.origem,
           'ligado', CASE x.origem WHEN 'grupo_olx' THEN _c.grupo_olx_token_hash IS NOT NULL
                                   WHEN 'c2s' THEN _c.c2s_token_hash IS NOT NULL
                                   ELSE o.token_hash IS NOT NULL END,
           'ligado_em', CASE x.origem WHEN 'grupo_olx' THEN _c.grupo_olx_token_em WHEN 'c2s' THEN _c.c2s_desde
                                      ELSE o.token_em END,
           'total', coalesce(o.total, 0), 'ultimo_em', o.ultimo_em, 'ultimo_resultado', o.ultimo_resultado,
           'ultimo_erro', o.ultimo_erro, 'ultimo_erro_em', o.ultimo_erro_em) ORDER BY x.n)
    INTO _o
    FROM unnest(ARRAY['grupo_olx', 'chavesnamao', 'imovelweb', 'cliqueimudei', 'c2s']) WITH ORDINALITY x(origem, n)
    LEFT JOIN public.lead_origens o ON o.organization_id = _org AND o.origem = x.origem;
  RETURN jsonb_build_object('aviso_whats', coalesce(_c.portal_aviso_whats, false),
                            'juntar_horas', coalesce(_c.leads_juntar_horas, 24), 'origens', _o);
END $function$;

-- 9d) Gerar/desligar o link de uma origem (só administrador). O token em claro volta UMA vez; gerar de novo invalida
--     o anterior; desligar apaga o hash. Grupo ZAP usa a lógica existente; C2S passa a valer só para leads novos.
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

-- 9e) Chave "Avisar o corretor no WhatsApp" para lead de portal (só administrador). Nasce desligada.
CREATE OR REPLACE FUNCTION public.lead_portal_aviso_configurar(_ativo boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid;
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador liga o aviso no WhatsApp' USING ERRCODE = '42501';
  END IF;
  _org := public.lead_ctx();
  IF _ativo IS NULL THEN RAISE EXCEPTION 'Informe ligado ou desligado' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET portal_aviso_whats = _ativo, updated_at = now() WHERE organization_id = _org;
  RETURN _ativo;
END $function$;

-- 9f) Prontidão: só NÚMEROS (corretores aptos a receber lead e quantos estão sem celular válido). Sem nomes.
CREATE OR REPLACE FUNCTION public.lead_portal_prontidao()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _aptos integer; _sem integer;
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador vê a prontidão' USING ERRCODE = '42501';
  END IF;
  _org := public.lead_ctx();
  SELECT count(*), count(*) FILTER (WHERE regexp_replace(coalesce(p.telefone, ''), '[^0-9]', '', 'g') !~ '^(55)?[1-9][0-9][0-9]{8,9}$')
    INTO _aptos, _sem
    FROM public.profiles p
   WHERE p.organization_id = _org AND public.lead_pode_ser_responsavel(p.id, _org);
  RETURN jsonb_build_object('aptos', _aptos, 'sem_celular', _sem);
END $function$;

REVOKE ALL ON FUNCTION public.lead_origens_painel() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_origem_token(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_portal_aviso_configurar(boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_portal_prontidao() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_origens_painel() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_origem_token(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_portal_aviso_configurar(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_portal_prontidao() TO authenticated, service_role;

-- 10) Conferência final: atributos (search_path vazio, SECURITY DEFINER) iguais aos de produção.
DO $c$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['lead_grupo_olx_receber(text,jsonb)','lead_grupo_olx_token(text)','lead_c2s_receber(text,jsonb)','lead_avisos_corretor_reservar(uuid)'] LOOP
    IF (SELECT proconfig::text <> '{"search_path=\"\""}' OR NOT prosecdef FROM pg_proc WHERE oid = ('public.' || _f)::regprocedure) THEN
      RAISE EXCEPTION 'Atributo diferente da produção em %', _f;
    END IF;
  END LOOP;
END $c$;

COMMIT;
