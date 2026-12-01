-- t_c7337977 (Denis 01/12/2026, tópico 6238): o aviso WhatsApp do lead C2S ao corretor leva o link da conversa da
-- Laís no C2S ("https://casa.lais.ai/history?chatid=<uuid>"). Denis sabe e aceitou que o link abre com o código de
-- 4 dígitos da imobiliária na Casa da Lais (não pede login do ADM nem do C2S).
--   * O C2S não tem campo próprio: o link vem escrito no texto de uma mensagem do lead. lead_c2s_receber corta cada
--     mensagem em 400 caracteres e o link fica depois disso; agora a URL é guardada à parte em leads.c2s_lais_url.
--     Só a URL (validada pelo formato), nunca a conversa.
--   * lead_c2s_aviso_texto: bloco "🤖 *Conversa com a Laís*" + link antes do 📍. Sem link, o texto fica igual ao de antes.
--   * Quem recebe, quando, fila, idempotência (UNIQUE lead_id+evento), "só leads novos" (c2s_desde), chave
--     c2s_aviso_whats e Nicole: sem mudança. Lead que já existe responde "duplicado": o link que chega depois não
--     atualiza nada e não gera novo aviso.
-- Rollback: docs/sql/rollback/20270119120000_leads_c2s_link_lais.rollback.sql (corpos anteriores + DROP do helper e da coluna).
BEGIN;

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS c2s_lais_url text;
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_c2s_lais_url_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_c2s_lais_url_check
  CHECK (c2s_lais_url IS NULL OR c2s_lais_url ~ '^https://casa\.lais\.ai/history\?chatid=[0-9a-f-]{36}$');
COMMENT ON COLUMN public.leads.c2s_lais_url IS 'Link da conversa da Laís no C2S (só a URL), lido na chegada do lead. t_c7337977.';

-- 1) Link da Laís dentro das mensagens do C2S: a mais recente que tiver. Só a URL, nunca a conversa. Nunca falha.
CREATE OR REPLACE FUNCTION public.lead_c2s_lais_url(_msgs jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT lower(m[1])
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_msgs) = 'array' THEN _msgs ELSE '[]'::jsonb END) WITH ORDINALITY e(v, ord)
         CROSS JOIN LATERAL regexp_match(CASE WHEN jsonb_typeof(e.v) = 'object' THEN e.v->>'body' END,
                                         '(https://casa\.lais\.ai/history\?chatid=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-z-])', 'i') m
   WHERE m IS NOT NULL
   ORDER BY e.ord DESC
   LIMIT 1
$function$;

-- 2) Recebimento: igual ao de 20270105120000, mais a URL da Laís gravada junto com o resto do lead.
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

  -- Responsável = o MESMO corretor do C2S; sem correspondência = responsável padrão (ia_corretor_passagem_id).
  _s := CASE WHEN jsonb_typeof(_a->'seller') = 'object' THEN _a->'seller' ELSE '{}'::jsonb END;
  SELECT r.responsavel, r.casou INTO _resp, _casou FROM public.lead_c2s_responsavel(_c.organization_id, _s->>'email', _s->>'name') r;
  IF _resp IS NULL AND public.lead_pode_ser_responsavel(_c.ia_corretor_passagem_id, _c.organization_id) THEN
    _resp := _c.ia_corretor_passagem_id;
  END IF;

  BEGIN
    _id := public.lead_inserir(_c.organization_id, _nome, _tel, _mail, 'c2s',
             left(concat_ws(E'\n', 'Imóvel: ' || coalesce(nullif(concat_ws(' · ', 'ref. ' || _ref, _imovel), ''), 'não informado no C2S'),
                            nullif(_hist, '')), 4000),
             NULL, NULL, false, NULL, _ext);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('r', 'duplicado');
  END;
  -- Sem rodízio nem captador: só o corretor do C2S. Já aceito (sem prazo de aceite) e sem prazo por tempo.
  -- Sem ninguém (nem o padrão pode receber): segue a regra normal da imobiliária (sem_prazo=false) e fica registrado.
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
                             WHEN 'nome' THEN 'C2S: mesmo corretor do C2S (nome)'
                             ELSE 'C2S: corretor do C2S sem correspondência no ADM ('
                                  || coalesce(left(nullif(btrim(_s->>'name'), ''), 60), 'sem nome') || '); ficou com o responsável padrão' END
                 || '; sem prazo de aceite', 2000));
    PERFORM public.lead_notificar(_resp, _c.organization_id, 'Novo lead do C2S para você',
      'Lead "' || _nome || '": já está em Meus leads, sem prazo de aceite.');
    IF _c.c2s_aviso_whats THEN
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
      VALUES (_c.organization_id, _id, _resp, 'c2s', 'Novo lead do C2S (texto montado no envio).')
      ON CONFLICT (lead_id, evento) DO NOTHING;
    END IF;
  ELSE
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_c.organization_id, _id, 'nota', 'c2s sem responsavel',
            left('C2S: corretor do C2S sem correspondência no ADM ('
                 || coalesce(left(nullif(btrim(_s->>'name'), ''), 60), 'sem nome')
                 || ') e o responsável padrão não pode receber; segue a distribuição da imobiliária.', 2000));
  END IF;
  RETURN jsonb_build_object('r', 'ok', 'casou', coalesce(_casou, CASE WHEN _resp IS NOT NULL THEN 'padrao' ELSE 'sem_responsavel' END));
END $function$;

-- 3) Texto do aviso: igual ao de 20270114120000, mais o bloco do link antes do 📍.
CREATE OR REPLACE FUNCTION public.lead_c2s_aviso_texto(_lead uuid, _transferido boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  l public.leads; _org text; _tel text; _cab text; _cli text; _imo text; _rod text; _txt text;
  _p text; _desc text; _local text; _valor text; _neg text; _url text; _sp text[]; _n1 text; _n2 text; _tran text;
  _hist text; _origem text; _linha text; _corpo text; _msg text; _cabmsg text := E'💬 *Mensagem do cliente*\n'; _cabe int; _lais text;
BEGIN
  SELECT x.* INTO l FROM public.leads x WHERE x.id = _lead;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Título + cliente
  _org := nullif(btrim(public.lead_ia_org_nome(l.organization_id)), '');
  _cab := '🏠 *' || CASE WHEN _transferido THEN 'Lead transferido para você' ELSE 'Novo lead para você' END || '*'
          || coalesce(' · ' || _org, '');
  _tel := public.lead_aviso_telefone_txt(l.telefone);  -- "(15) 99999-0000 · wa.me/5515999990000"
  _cli := concat_ws(E'\n',
    '👤 *' || coalesce(nullif(btrim(regexp_replace(coalesce(l.nome, ''), '[*_~`]', '', 'g')), ''), 'Cliente sem nome') || '*',
    CASE WHEN _tel IS NOT NULL THEN '📞 ' || split_part(_tel, ' · ', 1) || E'\n👉 ' || split_part(_tel, ' · ', 2)
         WHEN nullif(btrim(l.telefone), '') IS NOT NULL THEN '📞 ' || btrim(l.telefone) END,
    CASE WHEN nullif(btrim(l.telefone), '') IS NULL AND nullif(btrim(l.email), '') IS NOT NULL THEN '📧 ' || btrim(l.email) END);

  -- Imóvel: imovel_interesse = "descrição · bairro/cidade · R$ preço · negócio · url" (partes podem faltar).
  FOREACH _p IN ARRAY string_to_array(coalesce(l.imovel_interesse, ''), ' · ') LOOP
    _p := btrim(_p);
    -- Marcador vazio do C2S ("[city3]", "[neighbourhood]") não é dado.
    CONTINUE WHEN _p = '' OR _p ~ '^\[[a-z_]+[0-9]*\]$';
    IF _p ~* '^https?://' THEN _url := _p;
    ELSIF _p ~ '^R\$' THEN _valor := public.lead_c2s_valor_txt(_p);
    ELSIF public.lead_c2s_norm(_p) IN ('aluguel', 'locacao', 'compra', 'venda', 'captacao', 'indefinido', 'lancamento') THEN _neg := _p;
    ELSIF _desc IS NULL AND _local IS NULL THEN _desc := _p;
    ELSE _local := _p;
    END IF;
  END LOOP;
  -- Só "bairro/cidade" (sem descrição) caiu no lugar da descrição.
  IF _local IS NULL AND _desc ~ '^[^/|]{1,60}/[^/|]{1,60}$' AND _desc !~ '\s-\s' THEN _local := _desc; _desc := NULL; END IF;
  IF _desc IS NOT NULL THEN
    _desc := regexp_replace(_desc, '^(\[[^]]*\]\s*)+', '');
    _desc := btrim(split_part(regexp_replace(_desc, '^[-–\s]+', ''), '|', 1));
    -- "Nome do cliente - Grupo Zap" / "Nome |": é o cliente, não o imóvel.
    _n1 := public.lead_c2s_norm(regexp_replace(_desc, '\s+-\s+[^-]{2,40}$', ''));
    _n2 := public.lead_c2s_norm(l.nome);
    IF _n1 IS NOT NULL AND _n2 IS NOT NULL AND (_n2 = _n1 OR _n2 LIKE _n1 || ' %' OR _n1 LIKE _n2 || ' %') THEN _desc := NULL; END IF;
    -- Portal RE/MAX: "Residencial - Apartamento - Sorocaba - São Paulo" -> "Apartamento" + "Sorocaba/SP".
    _sp := string_to_array(_desc, ' - ');
    IF cardinality(_sp) = 4 AND public.lead_c2s_norm(_sp[1]) IN ('residencial', 'comercial', 'rural', 'industrial', 'corporativo') THEN
      _desc := btrim(_sp[2]);
      _local := coalesce(_local, btrim(_sp[3]) || coalesce('/' || public.lead_c2s_uf(_sp[4]), ''));
    ELSE
      _desc := regexp_replace(_desc, '^(Residencial|Comercial|Rural|Industrial)\s+-\s+', '', 'i');
    END IF;
    _desc := nullif(btrim(_desc), '');
    IF char_length(_desc) > 80 THEN _desc := rtrim(left(_desc, 79)) || '…'; END IF;
  END IF;
  -- "Jardim Topázio/sorocaba" -> "Jardim Topázio, Sorocaba" (a forma "Cidade/UF" do portal fica como está).
  IF _local ~ '^[^/]+/[^/]+$' AND _local !~ '/[A-Z]{2}$' THEN
    _local := btrim(split_part(_local, '/', 1)) || ', '
              || CASE WHEN split_part(_local, '/', 2) = lower(split_part(_local, '/', 2)) THEN initcap(btrim(split_part(_local, '/', 2)))
                      ELSE btrim(split_part(_local, '/', 2)) END;
  END IF;
  _tran := CASE WHEN l.portal_transacao = 'aluguel' THEN 'Aluguel' WHEN l.portal_transacao = 'venda' THEN 'Venda'
                ELSE CASE public.lead_c2s_norm(_neg) WHEN 'aluguel' THEN 'Aluguel' WHEN 'locacao' THEN 'Aluguel'
                       WHEN 'compra' THEN 'Venda' WHEN 'venda' THEN 'Venda' WHEN 'captacao' THEN 'Captação'
                       WHEN 'lancamento' THEN 'Lançamento' END END;
  _url := nullif(rtrim(regexp_replace(_url, '^https?://(www\.)?', '', 'i'), '/'), '');
  _imo := nullif(concat_ws(E'\n',
            'Ref. ' || nullif(btrim(l.anuncio_codigo), ''),
            nullif(concat_ws(' · ', _desc, nullif(btrim(_local), '')), ''),
            nullif(concat_ws(' · ', _tran, _valor), ''),
            _url), '');
  _imo := E'🏡 *Imóvel*\n' || _imo;

  -- Histórico salvo: "Origem no C2S: X" + linhas "DD/MM HH:MI Cliente: …" / "… Corretor/C2S: …". Só o cliente entra.
  _hist := CASE WHEN l.mensagem LIKE 'Imóvel: %' THEN
                  CASE WHEN strpos(l.mensagem, E'\n') > 0 THEN substr(l.mensagem, strpos(l.mensagem, E'\n') + 1) END
                ELSE l.mensagem END;
  FOR _linha IN SELECT t FROM regexp_split_to_table(coalesce(_hist, ''), E'\n') t LOOP
    IF _linha LIKE 'Origem no C2S: %' THEN
      _origem := nullif(btrim(substr(_linha, 16)), '');
    ELSIF _linha ~ '^([0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2} )?Cliente: ' THEN
      _corpo := public.lead_c2s_msg_cliente(regexp_replace(_linha, '^([0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2} )?Cliente: ', ''));
      IF _corpo IS NOT NULL AND (_msg IS NULL OR strpos(_msg, _corpo) = 0) THEN _msg := concat_ws(E'\n', _msg, _corpo); END IF;
    END IF;
  END LOOP;
  IF _origem ~* 'portal meu corretor' THEN _origem := 'Portal Meu Corretor'; END IF;

  _rod := '📍 ' || coalesce(_origem, 'C2S') || ' · '
          || to_char(l.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
          || E'\n✅ Já está em *Meus leads* no ADM.';

  -- t_c7337977: link da conversa da Laís no C2S, quando já veio na chegada (sem link, o aviso fica como antes).
  _lais := CASE WHEN l.c2s_lais_url ~ '^https://casa\.lais\.ai/history\?chatid=[0-9a-f-]{36}$'
                THEN E'🤖 *Conversa com a Laís*\n' || l.c2s_lais_url END;
  _rod := concat_ws(E'\n\n', _lais, _rod);

  -- Mensagem entre aspas quando é texto corrido (1 linha); com "*Rótulo:*" por linha fica sem aspas.
  _txt := concat_ws(E'\n\n', _cab, _cli, _imo, _rod);
  IF _msg IS NOT NULL THEN
    _cabe := 2000 - char_length(_txt) - 2 - char_length(_cabmsg) - 2;  -- 2 = "\n\n" do bloco; 2 = aspas
    IF _cabe >= 20 THEN
      IF char_length(_msg) > _cabe THEN _msg := rtrim(left(_msg, _cabe - 1)) || '…'; END IF;
      _msg := CASE WHEN strpos(_msg, E'\n') = 0 AND left(_msg, 1) <> '*' THEN '"' || _msg || '"' ELSE _msg END;
      _txt := concat_ws(E'\n\n', _cab, _cli, _imo, _cabmsg || _msg, _rod);
    END IF;
  END IF;
  RETURN _txt;
END $function$;

REVOKE ALL ON FUNCTION public.lead_c2s_lais_url(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_c2s_lais_url(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) TO service_role;

COMMIT;
