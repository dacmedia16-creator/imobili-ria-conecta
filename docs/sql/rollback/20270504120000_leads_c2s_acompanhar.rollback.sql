-- Rollback de 20270504120000_leads_c2s_acompanhar (t_0602913e).
-- ANTES DE TUDO (rollback operacional, sem SQL): desligar a chave c2s_acompanhar na imobiliária. Isso já devolve o
-- recebimento ao comportamento de hoje. Este arquivo é para remover a função de vez, DEPOIS de voltar o front (F2/F3).
--
-- PARTE 1 (segura, não apaga dado): volta lead_c2s_receber e lead_origens_painel ao corpo de PRODUÇÃO de 16/12/2026
-- (pg_get_functiondef, literal; conferido por md5 no fim), volta a política leads_read e remove as funções e o gatilho
-- novos. Colunas, tabelas novas, motivos "Arquivado no C2S" e o histórico dos leads FICAM (são dados da imobiliária;
-- leads no bolsão continuam sem dono e visíveis ao administrador, como todo lead sem dono).
BEGIN;

DROP TRIGGER IF EXISTS lead_c2s_sem_dono_limpar ON public.leads;
DROP FUNCTION IF EXISTS public.lead_c2s_sem_dono_limpar();
-- Sem o gatilho, a CHECK ficaria órfã e travaria qualquer dono novo num lead que estava no bolsão. Sai junto; a marca
-- c2s_sem_dono dos leads continua gravada (só informativa) até a PARTE 2.
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_c2s_sem_dono_check;
DROP FUNCTION IF EXISTS public.lead_c2s_acompanhar_configurar(boolean);

ALTER POLICY leads_read ON public.leads
  USING ((( SELECT public.leads_admin() AS leads_admin) OR (responsavel_id IN ( SELECT public.leads_responsaveis_visiveis() AS leads_responsaveis_visiveis))));

-- Corpos de PRODUÇÃO de 16/12/2026 (pg_get_functiondef, literal).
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

DROP FUNCTION IF EXISTS public.lead_c2s_atualizar(public.lead_config, jsonb, text);
DROP FUNCTION IF EXISTS public.lead_c2s_formato_contar(uuid, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.lead_c2s_seller_vazio(jsonb);
REVOKE SELECT (c2s_sem_dono) ON public.leads FROM authenticated;
REVOKE SELECT (c2s_acompanhar) ON public.lead_config FROM authenticated;

DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) <> '463b3958228927c65d47702e731bcc13' THEN
    RAISE EXCEPTION 'Rollback: lead_c2s_receber diferente da produção de 16/12';
  END IF;
  IF md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) <> 'dd55a234770a7de884d6dbe2837a862f' THEN
    RAISE EXCEPTION 'Rollback: lead_origens_painel diferente da produção de 16/12';
  END IF;
  IF (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy WHERE polrelid = 'public.leads'::regclass AND polname = 'leads_read')
     IS DISTINCT FROM '(( SELECT leads_admin() AS leads_admin) OR (responsavel_id IN ( SELECT leads_responsaveis_visiveis() AS leads_responsaveis_visiveis)))' THEN
    RAISE EXCEPTION 'Rollback: política leads_read diferente da produção de 16/12';
  END IF;
END $c$;

COMMIT;

-- PARTE 2 (DESTRUTIVA, opcional; NÃO roda junto): só para remover os dados técnicos de vez, em publicação separada e
-- depois de confirmar que nenhuma tela lê as colunas. Trava a tabela antes de apagar (evita escrita concorrente).
-- BEGIN;
-- LOCK TABLE public.leads, public.lead_config IN ACCESS EXCLUSIVE MODE;
-- ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_c2s_sem_dono_check;
-- ALTER TABLE public.leads DROP COLUMN IF EXISTS c2s_sem_dono, DROP COLUMN IF EXISTS c2s_atualizado_em,
--   DROP COLUMN IF EXISTS c2s_arquivado_em;
-- ALTER TABLE public.lead_config DROP COLUMN IF EXISTS c2s_acompanhar, DROP COLUMN IF EXISTS c2s_acompanhar_por,
--   DROP COLUMN IF EXISTS c2s_acompanhar_em;
-- DROP TABLE IF EXISTS public.lead_c2s_formato;
-- DROP TABLE IF EXISTS public.lead_c2s_acompanhar_log;
-- COMMIT;
