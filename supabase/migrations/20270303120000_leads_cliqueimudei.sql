-- t_9da5244f (SPEC t_44f532fc, Denis 07/12/2026): recepção direta de leads da Cliquei Mudei (plataforma Leads4Sales,
-- manual "Integração de Leads JSON"). Depende do PR2a (20270223120000_leads_chavesnamao, conferido APLICADO em produção
-- em 07/12). Tudo nasce DESLIGADO: nenhuma imobiliária tem link da Cliquei Mudei.
--
-- O que muda (aditivo):
--  1) leads.origem aceita 'cliqueimudei' (CHECK leads_origem_check e lista fixa de lead_inserir; corpo de PRODUÇÃO
--     pós-PR2a, md5 0564de47603e4b0b8b6d19cea7b6b88d, só a lista muda; search_path/SECURITY DEFINER iguais).
--  2) lead_cliqueimudei_receber(_token,_lead): token por imobiliária guardado só como hash em lead_origens; mesma trava
--     por imobiliária do Grupo ZAP/Chaves; limite de 600/h da origem; dedupe por originLeadId e entre portais
--     (lead_portal_juntar, já em produção). Lead sem clientListingId é ACEITO (D1); sem originLeadId = invalido (400).
--  3) lead_origem_token: corpo de PRODUÇÃO pós-PR2a (md5 2097262e59783c1459203f52d5d3d78e) + ramo 'cliqueimudei'
--     (só administrador). O ramo do Chaves fica igual.
-- Não muda: lead_portal_juntar, lead_origem_contar, lead_portal_avisos, lead_origens, aviso WhatsApp 'portal' (já
-- aceitam 'cliqueimudei' desde o PR1/PR2a). Nenhum envio sai desta migration.
-- Desfazer: docs/sql/rollback/20270303120000_leads_cliqueimudei.rollback.sql
BEGIN;

-- 0) Trava: base = produção pós-PR2a (lead_inserir, lead_origem_token e CHECK de origem).
DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure))
     <> '0564de47603e4b0b8b6d19cea7b6b88d' THEN
    RAISE EXCEPTION 'lead_inserir diferente da produção pós-PR2a (07/12): refaça a migration sobre o corpo atual';
  END IF;
  IF md5(pg_get_functiondef('public.lead_origem_token(text,text)'::regprocedure)) <> '2097262e59783c1459203f52d5d3d78e' THEN
    RAISE EXCEPTION 'lead_origem_token diferente da produção pós-PR2a (07/12): refaça a migration sobre o corpo atual';
  END IF;
  IF to_regprocedure('public.lead_portal_juntar(uuid,text,text,text,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'lead_portal_juntar ausente: aplique o PR2a (20270223120000) antes';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'leads_origem_check'
        AND conrelid = 'public.leads'::regclass)
     <> 'CHECK ((origem = ANY (ARRAY[''manual''::text, ''formulario''::text, ''simulador''::text, ''whatsapp''::text, ''olx''::text, ''meta''::text, ''site''::text, ''outro''::text, ''grupo_olx''::text, ''c2s''::text, ''chavesnamao''::text])))' THEN
    RAISE EXCEPTION 'leads_origem_check diferente da produção pós-PR2a (07/12)';
  END IF;
END $c$;

-- 1) Origem nova no lead.
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_origem_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_origem_check
  CHECK (origem IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s',
                    'chavesnamao', 'cliqueimudei'));

-- lead_inserir: corpo de PRODUÇÃO pós-PR2a (pg_get_functiondef de 07/12, md5 0564de47603e4b0b8b6d19cea7b6b88d); só a
-- lista muda.
CREATE OR REPLACE FUNCTION public.lead_inserir(_org uuid, _nome text, _telefone text, _email text, _origem text, _mensagem text, _capture_id uuid, _autor uuid, _simulado boolean, _consentimento text, _externo_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _id uuid; _captador uuid;
  _tel text := nullif(regexp_replace(coalesce(_telefone, ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s', 'chavesnamao', 'cliqueimudei') THEN
    RAISE EXCEPTION 'Origem invalida' USING ERRCODE = '22023';
  END IF;
  -- t_9da5244f (SPEC 8 e S18): 'cliqueimudei' só entra pelo webhook (autor NULL). Cadastro manual (lead_criar passa o
  -- usuário como autor) com essa origem é recusado, sem mexer em lead_criar (recriado pelo PR #532).
  IF _origem = 'cliqueimudei' AND _autor IS NOT NULL THEN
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

-- 2) Recepção da Cliquei Mudei (Leads4Sales). A imobiliária é identificada pelo token da URL (hash em lead_origens).
--    Nenhum cabeçalho chega aqui (o servidor os ignora). Só o código HTTP vale para a Cliquei Mudei.
--    Resultados: ok | duplicado | juntado | sem_contato -> 200; token -> 401; modulo -> 404; invalido -> 400;
--    limite -> 429.
CREATE OR REPLACE FUNCTION public.lead_cliqueimudei_receber(_token text, _lead jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _ok boolean; _ext text; _id uuid; _cap uuid; _ja uuid;
  _cli text; _por text; _tel text; _mail text; _nome text;
BEGIN
  IF _token IS NULL OR _token !~ '^[A-Za-z0-9_-]{40,64}$' THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT g.organization_id,
         (o.status = 'ativa' AND coalesce((SELECT m.enabled FROM public.organization_modules m
            WHERE m.organization_id = g.organization_id AND m.module = 'leads'), false))
    INTO _org, _ok
    FROM public.lead_origens g JOIN public.organizations o ON o.id = g.organization_id
   WHERE g.origem = 'cliqueimudei' AND g.token_hash = encode(extensions.digest(_token, 'sha256'), 'hex');
  IF _org IS NULL THEN RETURN jsonb_build_object('r', 'token'); END IF;
  IF NOT _ok THEN PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'modulo'); RETURN jsonb_build_object('r', 'modulo'); END IF;

  -- Mesma trava do Grupo ZAP/Chaves: um recebimento de portal por vez por imobiliária (dedupe entre portais não é furado).
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_grupo_olx:' || _org::text, 0));
  IF (SELECT count(*) FROM public.lead_portal_recebimentos WHERE organization_id = _org
        AND origem = 'cliqueimudei' AND created_at > now() - interval '1 hour') >= 600 THEN
    PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'limite');
    RETURN jsonb_build_object('r', 'limite');
  END IF;
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = _org AND created_at < now() - interval '2 days';

  -- originLeadId é obrigatório (texto ou número, 1 a 200). leadOrigin NÃO é exigido (quem identifica é o token).
  _ext := CASE WHEN jsonb_typeof(_lead) = 'object' AND jsonb_typeof(_lead->'originLeadId') IN ('string', 'number')
               THEN btrim(_lead->>'originLeadId') END;
  IF _ext IS NULL OR char_length(_ext) NOT BETWEEN 1 AND 200 THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'invalido', 'cliqueimudei');
    PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'invalido');
    RETURN jsonb_build_object('r', 'invalido');
  END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _org AND origem = 'cliqueimudei' AND externo_id = _ext)
     OR EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE organization_id = _org AND origem = 'cliqueimudei' AND externo_id = _ext) THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'duplicado', 'cliqueimudei');
    PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END IF;

  -- D1: sem clientListingId o lead entra (rodízio); tenta vincular pelo originListingId.
  _cli := left(nullif(btrim(coalesce(_lead->>'clientListingId', '')), ''), 60);
  _por := left(nullif(btrim(coalesce(_lead->>'originListingId', '')), ''), 60);
  _nome := left(coalesce(nullif(btrim(regexp_replace(coalesce(_lead->>'name', ''), '\s+', ' ', 'g')), ''),
                         'Lead Cliquei Mudei'), 120);
  -- ddd + phone (10 ou 11 dígitos); senão phoneNumber (deprecado). Tira o 55 do país quando vier.
  _tel := regexp_replace(coalesce(_lead->>'ddd', '') || coalesce(_lead->>'phone', ''), '[^0-9]', '', 'g');
  IF _tel ~ '^55[1-9][0-9]{9,10}$' THEN _tel := substr(_tel, 3); END IF;
  IF _tel !~ '^[0-9]{10,11}$' THEN
    _tel := regexp_replace(coalesce(_lead->>'phoneNumber', ''), '[^0-9]', '', 'g');
    IF _tel ~ '^55[1-9][0-9]{9,10}$' THEN _tel := substr(_tel, 3); END IF;
  END IF;
  IF _tel !~ '^[0-9]{8,15}$' THEN _tel := NULL; END IF;
  _mail := lower(btrim(coalesce(_lead->>'email', '')));
  IF char_length(_mail) > 160 OR _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN _mail := NULL; END IF;
  IF _tel IS NULL AND _mail IS NULL THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'sem_contato', 'cliqueimudei');
    PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'sem_contato');
    RETURN jsonb_build_object('r', 'sem_contato');
  END IF;
  _cap := coalesce(public.lead_portal_captacao(_org, _cli), public.lead_portal_captacao(_org, _por));

  -- Mesmo telefone, lead aberto dentro da janela (24 h) -> junta (função compartilhada; sem lead novo, sem reaviso).
  _ja := public.lead_portal_juntar(_org, _tel, _ext, 'cliqueimudei', _cli, _por, NULL);
  IF _ja IS NOT NULL THEN RETURN jsonb_build_object('r', 'juntado'); END IF;

  BEGIN
    _id := public.lead_inserir(_org, _nome, _tel, _mail, 'cliqueimudei',
             left(public.lead_portal_limpar_mensagem(_lead->>'message'), 4000), _cap, NULL, false, NULL, _ext);
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'duplicado', 'cliqueimudei');
    PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'duplicado');
    RETURN jsonb_build_object('r', 'duplicado');
  END;
  -- O manual não traz tipo, temperatura nem transação: ficam nulos; funil = o de venda (padrão).
  UPDATE public.leads SET anuncio_codigo = _cli, anuncio_portal_id = _por, funil = public.lead_funil_da_transacao(NULL)
   WHERE id = _id;
  PERFORM public.lead_distribuir(_id, NULL, 'cliquei mudei', NULL);
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES (_org, 'ok', 'cliqueimudei');
  PERFORM public.lead_origem_contar(_org, 'cliqueimudei', 'ok');
  RETURN jsonb_build_object('r', 'ok');
END $function$;
REVOKE ALL ON FUNCTION public.lead_cliqueimudei_receber(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_cliqueimudei_receber(text, jsonb) TO service_role;

-- 3) Link por origem: corpo de PRODUÇÃO pós-PR2a + ramo da Cliquei Mudei (token em claro volta UMA vez; banco guarda só
--    o hash em lead_origens; gerar de novo invalida o anterior; desligar apaga o hash). Só administrador (42501).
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
  ELSIF _origem = 'cliqueimudei' THEN
    -- t_9da5244f: igual ao Chaves na Mão (token só como hash em lead_origens).
    INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
    IF _acao = 'gerar' THEN
      _tok := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
    END IF;
    INSERT INTO public.lead_origens AS o (organization_id, origem, token_hash, token_em, desde)
    VALUES (_org, 'cliqueimudei', CASE WHEN _tok IS NOT NULL THEN encode(extensions.digest(_tok, 'sha256'), 'hex') END,
            CASE WHEN _tok IS NOT NULL THEN now() END, CASE WHEN _tok IS NOT NULL THEN now() END)
    ON CONFLICT (organization_id, origem) DO UPDATE
       SET token_hash = EXCLUDED.token_hash, token_em = EXCLUDED.token_em, desde = EXCLUDED.desde, updated_at = now();
    RETURN _tok;
  END IF;
  RAISE EXCEPTION 'Origem ainda indisponivel (aguardando o portal)' USING ERRCODE = '22023';
END $function$;

-- 4) Conferência final: atributos iguais aos de produção (search_path vazio, SECURITY DEFINER, volátil) e recepção fora
--    do alcance do app.
DO $c$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)',
                            'lead_origem_token(text,text)', 'lead_cliqueimudei_receber(text,jsonb)'] LOOP
    IF (SELECT proconfig::text <> '{"search_path=\"\""}' OR NOT prosecdef OR provolatile <> 'v'
          FROM pg_proc WHERE oid = ('public.' || _f)::regprocedure) THEN
      RAISE EXCEPTION 'Atributo diferente da produção em %', _f;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.lead_cliqueimudei_receber(text,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.lead_cliqueimudei_receber(text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Recepção da Cliquei Mudei exposta ao app';
  END IF;
END $c$;

COMMIT;
