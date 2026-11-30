-- t_18e7051f (Denis 30/11/2026, tópico 6238): aviso "novo lead do C2S" ao corretor limpo e organizado, no modelo
-- aprovado por Denis ("gostei pode usar esse"). Só muda o TEXTO montado por lead_c2s_aviso_texto (mesma assinatura,
-- mesmo chamador lead_avisos_corretor_reservar). Canal, fila, travas, chave c2s_aviso_whats e Nicole: sem mudança.
--   * HTML do C2S (<b>…</b>, &amp; …) sai do histórico; do histórico vai só a mensagem do CLIENTE
--     (campo "Comentários:" quando existe; senão o texto limpo, sem rótulos inúteis ao corretor).
--   * Valor "R$ R$ 2100.0" vira "R$ 2.100" (omitido se ausente ou zero); tipo sem "Residencial -"; cidade/UF curta.
--   * E-mail só quando não há telefone; linhas vazias somem; "transferido" troca só o título.
--   * Limite de 2000 caracteres: corta só a mensagem do cliente (com "…"), nunca o rodapé.
-- Rollback: docs/sql/rollback/20270114120000_leads_c2s_aviso_limpo.rollback.sql (corpo anterior + DROP dos helpers).
BEGIN;

-- 1) HTML -> texto: tags viram espaço, entidades decodificadas, espaços colapsados. Nunca falha.
CREATE OR REPLACE FUNCTION public.lead_c2s_html_txt(_t text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE _r text := coalesce(_t, ''); _m text[]; _c text; _i int := 0;
BEGIN
  _r := regexp_replace(_r, '<[^<>]*>', ' ', 'g');
  -- Entidades numéricas (&#39; &#x27;); código inválido vira espaço.
  LOOP
    _m := regexp_match(_r, '&#([xX][0-9a-fA-F]{1,8}|[0-9]{1,9});');
    EXIT WHEN _m IS NULL OR _i >= 200;
    _i := _i + 1;
    BEGIN
      _c := chr(CASE WHEN _m[1] ~ '^[xX]' THEN ('x' || lpad(substr(_m[1], 2), 8, '0'))::bit(32)::int ELSE _m[1]::int END);
    EXCEPTION WHEN OTHERS THEN
      _c := ' ';
    END;
    _r := replace(_r, '&#' || _m[1] || ';', _c);
  END LOOP;
  _r := replace(replace(replace(replace(replace(_r, '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&apos;', '''');
  _r := replace(_r, '&amp;', '&');
  RETURN nullif(btrim(regexp_replace(replace(_r, chr(160), ' '), '[[:space:]]+', ' ', 'g')), '');
END $function$;

-- 2) Valor do C2S ("R$ R$ 2100.0", "2.100,00", "2100") -> "R$ 2.100" / "R$ 2.100,50". Ausente, zero ou ilegível = NULL.
CREATE OR REPLACE FUNCTION public.lead_c2s_valor_txt(_v text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE _s text := regexp_replace(coalesce(_v, ''), '(R\$|\s)', '', 'gi'); _n numeric; _c text;
BEGIN
  IF _s ~ '^[0-9]{1,12}([.][0-9]{1,2})?$' THEN
    _n := _s::numeric;
  ELSIF _s ~ '^[0-9]{1,3}([.][0-9]{3}){1,4}(,[0-9]{1,2})?$' OR _s ~ '^[0-9]{1,12},[0-9]{1,2}$' THEN
    _n := replace(replace(_s, '.', ''), ',', '.')::numeric;
  ELSE
    RETURN NULL;
  END IF;
  _n := round(_n, 2);
  IF _n <= 0 THEN RETURN NULL; END IF;
  _c := lpad(((_n - trunc(_n)) * 100)::int::text, 2, '0');
  RETURN 'R$ ' || regexp_replace(trunc(_n)::bigint::text, '([0-9])(?=([0-9]{3})+$)', '\1.', 'g')
         || CASE WHEN _c <> '00' THEN ',' || _c ELSE '' END;
END $function$;

-- 3) Estado por extenso -> UF ("São Paulo" -> "SP"; "SP" continua "SP"). Desconhecido = NULL.
CREATE OR REPLACE FUNCTION public.lead_c2s_uf(_e text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN btrim(coalesce(_e, '')) ~* '^[a-z]{2}$' THEN upper(btrim(_e)) ELSE
    CASE public.lead_c2s_norm(_e)
      WHEN 'acre' THEN 'AC' WHEN 'alagoas' THEN 'AL' WHEN 'amapa' THEN 'AP' WHEN 'amazonas' THEN 'AM'
      WHEN 'bahia' THEN 'BA' WHEN 'ceara' THEN 'CE' WHEN 'distrito federal' THEN 'DF' WHEN 'espirito santo' THEN 'ES'
      WHEN 'goias' THEN 'GO' WHEN 'maranhao' THEN 'MA' WHEN 'mato grosso' THEN 'MT' WHEN 'mato grosso do sul' THEN 'MS'
      WHEN 'minas gerais' THEN 'MG' WHEN 'para' THEN 'PA' WHEN 'paraiba' THEN 'PB' WHEN 'parana' THEN 'PR'
      WHEN 'pernambuco' THEN 'PE' WHEN 'piaui' THEN 'PI' WHEN 'rio de janeiro' THEN 'RJ' WHEN 'rio grande do norte' THEN 'RN'
      WHEN 'rio grande do sul' THEN 'RS' WHEN 'rondonia' THEN 'RO' WHEN 'roraima' THEN 'RR' WHEN 'santa catarina' THEN 'SC'
      WHEN 'sao paulo' THEN 'SP' WHEN 'sergipe' THEN 'SE' WHEN 'tocantins' THEN 'TO'
    END END
$function$;

-- 4) Mensagem do cliente numa linha do histórico do C2S (corpo já sem o "DD/MM HH:MI Cliente: ").
--    Formulário com <b>Rótulo:</b> valor: "Comentários" quando existe; senão os campos úteis ("Rótulo: valor · …"),
--    sem o que o corretor já sabe (e-mail, nome do corretor/escritório, tipo de transação/imóvel, assunto,
--    "Lead recebido via Portal…"). Texto sem rótulos HTML: o texto limpo, com cada "*Rótulo:*" em linha própria.
CREATE OR REPLACE FUNCTION public.lead_c2s_msg_cliente(_b text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE _r record; _com text; _campos text[] := '{}'; _rot text; _val text; _pre text;
BEGIN
  IF coalesce(_b, '') !~* '<\s*(b|strong)\s*>' THEN
    RETURN nullif(btrim(regexp_replace(coalesce(public.lead_c2s_html_txt(_b), ''),
                                       '\s+(\*[^*\n]{1,40}:\*)', E'\n\\1', 'g')), '');
  END IF;
  _b := regexp_replace(_b, '<\s*(/?)\s*strong\s*>', '<\1b>', 'gi');
  _b := regexp_replace(_b, '<\s*(/?)\s*b\s*>', '<\1b>', 'gi');
  _pre := public.lead_c2s_html_txt(split_part(_b, '<b>', 1));
  FOR _r IN SELECT m[1] AS rot, m[2] AS val FROM regexp_matches(_b, '<b>([^<]*)</b>([^<]*)', 'g') AS m LOOP
    _rot := btrim(regexp_replace(coalesce(public.lead_c2s_html_txt(_r.rot), ''), ':\s*$', ''));
    _val := public.lead_c2s_html_txt(_r.val);
    -- "Rótulo: valor" dentro do próprio negrito.
    IF _val IS NULL AND strpos(_rot, ':') > 0 THEN
      _val := nullif(btrim(substr(_rot, strpos(_rot, ':') + 1)), '');
      _rot := btrim(split_part(_rot, ':', 1));
    END IF;
    CONTINUE WHEN _rot = '';
    IF public.lead_c2s_norm(_rot) IN ('comentarios', 'comentario', 'mensagem', 'mensagem do cliente') THEN
      IF _val IS NOT NULL THEN _com := concat_ws(' ', _com, _val); END IF;
    ELSIF _val IS NOT NULL
          AND public.lead_c2s_norm(_rot) NOT IN ('endereco de e mail', 'e mail', 'email', 'nome do corretor',
                'nome do escritorio', 'tipo de transacao', 'tipo de imovel', 'assunto do e mail', 'assunto',
                'nome', 'nome do cliente', 'telefone', 'celular', 'whatsapp', 'codigo do anuncio', 'cidade cidade',
                'estado')
          AND public.lead_c2s_norm(_rot) NOT LIKE 'lead recebido via%' THEN
      _campos := _campos || (_rot || ': ' || _val);
    END IF;
  END LOOP;
  IF _com IS NOT NULL THEN RETURN _com; END IF;
  RETURN nullif(concat_ws(' · ', _pre, nullif(array_to_string(_campos, ' · '), '')), '');
END $function$;

-- 5) Texto do aviso (modelo aprovado por Denis 30/11) ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lead_c2s_aviso_texto(_lead uuid, _transferido boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  l public.leads; _org text; _tel text; _cab text; _cli text; _imo text; _rod text; _txt text;
  _p text; _desc text; _local text; _valor text; _neg text; _url text; _sp text[]; _n1 text; _n2 text; _tran text;
  _hist text; _origem text; _linha text; _corpo text; _msg text; _cabmsg text := E'💬 *Mensagem do cliente*\n'; _cabe int;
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

REVOKE ALL ON FUNCTION public.lead_c2s_html_txt(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_valor_txt(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_uf(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_msg_cliente(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_c2s_html_txt(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_valor_txt(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_uf(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_msg_cliente(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) TO service_role;

COMMIT;
