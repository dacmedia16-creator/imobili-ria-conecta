-- Ligação AUTOMÁTICA captação <-> anúncio RE/MAX, só nos casos "quase certos" (Denis 29/11, tópico 6238, t_e697af31).
--
-- Base: t_b8fc4f0d (só leitura) — na Única Escolha 20 de 67 captações sem código tinham UM único anúncio
-- "quase certo"; 5 de 5 conferidos estavam corretos. Vale para TODAS as imobiliárias (nada fixo por org).
--
-- Regra "quase_certa_v1" (remax_auto_candidatos):
--   captação aprovada, não arquivada/descartada, sem venda ativa e SEM vínculo ativo/aguardando;
--   anúncio da última coleta boa do site (venda) ou do XML RE/MAX (venda) da mesma imobiliária, com
--   mesmo ID RE/MAX do captador + rua normalizada (remax_norm_rua) IGUAL + mesmo número + mesmo
--   remax_tipo_grupo + preço até ±10% do valor da captação; anúncio sem vínculo ativo/aguardando;
--   UM ÚNICO candidato para a captação E a captação é a única que bate com aquele anúncio.
--   Empate = nada é ligado (continua a sugestão manual "É este").
--   Par captação+anúncio que já foi encerrado ou recusado (Desfazer, "Desligar/trocar", recusa do gestor)
--   NUNCA é religado automaticamente.
-- Quando roda: depois de cada coleta boa do site e do XML (gatilhos em remax_site_runs/remax_xml_runs) e
--   quando a captação PASSA a 'aprovada' (gatilhos em exclusive_captures; aprovada->aprovada não dispara). Falha da ligação NUNCA quebra
--   a coleta nem a aprovação (vira WARNING).
-- O vínculo: status 'ativo' (o mesmo de quando o próprio captador liga um anúncio do seu ID), origem
--   'automatica', regra 'quase_certa_v1', fonte (site/xml/site+xml), data = linked_at, linked_by = captador.
--   Não sobrescreve nada: só entra onde não há vínculo; índice único continua garantindo 1:1.
-- Aviso: notificação ao captador + histórico da captação; na captação aparece "Desfazer"
--   (exclusive_listing_auto_desfazer).
-- remax_valor: valor ilegível (ex.: '9.999,999,99' / '1499.000.00') passa a dar NULL em vez de erro. Texto como
--   '450 mil' continua virando 450 (como antes) e cai fora do ±10%. Os dados das captações NÃO são alterados.
-- Sem DML em dados existentes (só colunas novas com padrão 'manual').
-- Rollback: supabase/rollback/20270110130000_ligacao_automatica_anuncio.rollback.sql
BEGIN;

-- 1) remax_valor tolerante (mesmos formatos aceitos de antes; o que não der para ler vira NULL) ---------------
CREATE OR REPLACE FUNCTION public.remax_valor(_t text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN n ~ '^[0-9]{1,15}(\.[0-9]{1,6})?$' THEN n::numeric END
  FROM (SELECT CASE WHEN v ~ ',' THEN replace(replace(v, '.', ''), ',', '.')
                    WHEN v ~ '^[0-9]+$' THEN v
                    WHEN v ~ '^[0-9]{1,3}(\.[0-9]{3})+$' THEN replace(v, '.', '')
                    WHEN v ~ '^[0-9]+\.[0-9]{1,2}$' THEN v END AS n
          FROM (SELECT nullif(regexp_replace(coalesce(_t, ''), '[^0-9,.]', '', 'g'), '') v) x) y
$$;

-- 2) Origem do vínculo (auditoria e desfazer). CHECK junto da coluna: reaplicar a migration não falha. ----------
ALTER TABLE public.exclusive_listing_links
  ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'manual'
    CONSTRAINT exclusive_listing_links_origem_check CHECK (origem IN ('manual', 'automatica')),
  ADD COLUMN IF NOT EXISTS regra text
    CONSTRAINT exclusive_listing_links_regra_check CHECK (regra IS NULL OR length(regra) <= 60),
  ADD COLUMN IF NOT EXISTS fonte text
    CONSTRAINT exclusive_listing_links_fonte_check CHECK (fonte IS NULL OR fonte IN ('site', 'xml', 'site+xml'));
CREATE INDEX IF NOT EXISTS exclusive_listing_links_auto_idx ON public.exclusive_listing_links (organization_id)
  WHERE origem = 'automatica';

-- 3) Regra (só leitura): pares "quase certos" com candidato único -------------------------------------------
-- _capture informado (aprovação): só olha os corretores com o MESMO ID RE/MAX do captador dela — só eles podem
-- disputar os mesmos anúncios, então o empate do lado do anúncio continua sendo conferido sem varrer a imobiliária.
-- Empate conta TODOS os pares que batem, inclusive os já desfeitos: se a captação batia com X e Y e o captador
-- desfez X, Y NÃO vira "único" (o Desfazer mostrou que a captação é ambígua).
CREATE OR REPLACE FUNCTION public.remax_auto_candidatos(_org uuid, _capture uuid DEFAULT NULL)
RETURNS TABLE(capture_id uuid, code text, code_key text, fonte text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH site AS (SELECT (public.remax_site_last_ok(_org)).id AS id),
  xml AS (SELECT (public.remax_xml_last_ok(_org)).id AS id),
  alvo AS (
    SELECT p.remax_id FROM public.exclusive_captures c
      JOIN public.profiles p ON p.id = c.captor_id AND p.organization_id = c.organization_id
     WHERE _capture IS NOT NULL AND c.id = _capture AND c.organization_id = _org),
  cap AS MATERIALIZED (
    SELECT c.id, p.remax_id AS prefix,
           public.remax_norm_rua(public.remax_endereco_rua(c.form_data->'imovel'->>'endereco')) AS rua,
           public.remax_endereco_numero(c.form_data->'imovel'->>'endereco') AS num,
           public.remax_tipo_grupo(coalesce(
             CASE WHEN jsonb_typeof(c.form_data->'ficha') = 'object' THEN c.form_data->'ficha'->>'tipo' END,
             c.form_data->'imovel'->>'tipo_imovel')) AS tipo,
           public.remax_valor(c.form_data->'imovel'->>'valor_imovel') AS valor
      FROM public.exclusive_captures c
      JOIN public.profiles p ON p.id = c.captor_id AND p.organization_id = c.organization_id AND p.ativo
     WHERE c.organization_id = _org AND c.status = 'aprovada'
       AND c.archived_at IS NULL AND c.discarded_at IS NULL
       AND p.remax_id ~ '^[0-9]{9}$'
       AND (_capture IS NULL OR p.remax_id = (SELECT remax_id FROM alvo))
       AND NOT EXISTS (SELECT 1 FROM public.exclusive_listing_links k
                        WHERE k.capture_id = c.id AND k.status IN ('ativo', 'aguardando_gestor'))
       AND NOT EXISTS (SELECT 1 FROM public.sales v
                        WHERE v.exclusive_capture_id = c.id AND v.status NOT IN ('arquivada', 'cancelada'))),
  anuncio AS MATERIALIZED (
    -- normaliza cada anúncio UMA vez (depois o cruzamento é por igualdade)
    SELECT a.code, a.code_key, a.agent_id, a.preco, a.fonte, public.remax_norm_rua(a.rua) AS rua,
           nullif(ltrim(substring(coalesce(a.numero, '') from '[0-9]+'), '0'), '') AS num,
           public.remax_tipo_grupo(a.tipo) AS tipo
      FROM (SELECT l.code, l.code_key, l.agent_id, l.rua, l.numero, l.tipo, l.preco, 'site'::text AS fonte
              FROM public.remax_site_listings l, site
             WHERE l.organization_id = _org AND l.last_run = site.id AND coalesce(l.transacao, 'venda') = 'venda'
               AND l.agent_id IN (SELECT prefix FROM cap)
            UNION ALL
            SELECT x.code, x.code_key, x.agent_id, x.rua, x.numero, x.tipo, x.preco, 'xml'::text
              FROM public.remax_xml_listings x, xml
             WHERE x.organization_id = _org AND x.last_run = xml.id AND coalesce(x.negocio, 'venda') = 'venda'
               AND x.agent_id IN (SELECT prefix FROM cap)) a
     WHERE a.preco > 0
       AND NOT EXISTS (SELECT 1 FROM public.exclusive_listing_links k
                        WHERE k.organization_id = _org AND k.code_key = a.code_key
                          AND k.status IN ('ativo', 'aguardando_gestor'))),
  par AS (
    SELECT cap.id AS capture_id, min(a.code) AS code, a.code_key,
           string_agg(DISTINCT a.fonte, '+' ORDER BY a.fonte) AS fonte,
           -- desfeito/desligado/recusado antes: esse par nunca volta sozinho
           EXISTS (SELECT 1 FROM public.exclusive_listing_links k
                    WHERE k.capture_id = cap.id AND k.code_key = a.code_key
                      AND k.status IN ('encerrado', 'recusado')) AS bloqueado
      FROM cap
      JOIN anuncio a ON a.agent_id = cap.prefix AND a.rua = cap.rua AND a.num = cap.num AND a.tipo = cap.tipo
     WHERE cap.valor > 0 AND abs(a.preco - cap.valor) <= cap.valor * 0.10
     GROUP BY cap.id, a.code_key),
  contado AS (
    SELECT par.*, count(*) OVER (PARTITION BY par.capture_id) AS n_cap,
           count(*) OVER (PARTITION BY par.code_key) AS n_anuncio
      FROM par)
  SELECT c.capture_id, c.code, c.code_key, c.fonte
    FROM contado c
   WHERE c.n_cap = 1 AND c.n_anuncio = 1 AND NOT c.bloqueado
     AND (_capture IS NULL OR c.capture_id = _capture)
$$;

-- 4) Aplica a regra: grava o vínculo automático + histórico + aviso ao captador ------------------------------
CREATE OR REPLACE FUNCTION public.remax_auto_ligar(_org uuid, _capture uuid DEFAULT NULL, _evento text DEFAULT 'manual')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _r record; _n int := 0; _captor uuid;
  _ev text := left(coalesce(nullif(btrim(_evento), ''), 'manual'), 40);
BEGIN
  FOR _r IN SELECT * FROM public.remax_auto_candidatos(_org, _capture) LOOP
    BEGIN
      SELECT c.captor_id INTO _captor FROM public.exclusive_captures c WHERE c.id = _r.capture_id FOR UPDATE;
      -- Captação travada: confere a regra INTEIRA de novo só para ela (status, arquivada, descartada, venda,
      -- captador e o anúncio). Mudou algo entre a lista e a trava? Não liga.
      IF NOT EXISTS (SELECT 1 FROM public.remax_auto_candidatos(_org, _r.capture_id) x
                      WHERE x.code_key = _r.code_key) THEN
        CONTINUE;
      END IF;
      INSERT INTO public.exclusive_listing_links (organization_id, capture_id, listing_code, status, outro_id,
        linked_by, origem, regra, fonte, note)
      VALUES (_org, _r.capture_id, _r.code, 'ativo', false, _captor, 'automatica', 'quase_certa_v1', _r.fonte,
        'Ligação automática (' || _ev || ')');
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
      VALUES (_r.capture_id, _captor, 'anuncio_ligado_auto', _r.code || ' · ligado automaticamente (' || _ev
        || '; regra quase_certa_v1: mesmo ID, rua, número, tipo e preço ±10%, candidato único; fonte ' || _r.fonte || ')');
      INSERT INTO public.notifications (user_id, organization_id, exclusive_capture_id, tipo, titulo, mensagem)
      VALUES (_captor, _org, _r.capture_id, 'anuncio_ligado_auto', 'Anúncio ligado à sua captação',
        format('Ligamos sua captação ao anúncio %s. Não é este? Abra a captação e toque em "Desfazer".', _r.code));
      _n := _n + 1;
    EXCEPTION WHEN unique_violation THEN
      NULL; -- outro processo ligou no mesmo instante: não mexe
    END;
  END LOOP;
  RETURN _n;
END $$;

-- 5) Gatilhos: depois de coleta boa (site/XML) e quando a captação PASSA a aprovada. Nunca quebram a coleta nem a
--    aprovação: qualquer erro, inclusive tempo esgotado (query_canceled), vira WARNING e nada da ligação fica gravado.
CREATE OR REPLACE FUNCTION public.remax_auto_ligar_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  BEGIN
    IF TG_TABLE_NAME = 'exclusive_captures' THEN
      PERFORM public.remax_auto_ligar(NEW.organization_id, NEW.id, 'aprovacao');
    ELSE
      PERFORM public.remax_auto_ligar(NEW.organization_id, NULL,
        CASE TG_TABLE_NAME WHEN 'remax_site_runs' THEN 'coleta_site' ELSE 'coleta_xml' END);
    END IF;
  EXCEPTION WHEN query_canceled OR others THEN
    RAISE WARNING 'ligação automática do anúncio falhou (%): %', TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS zz_remax_site_runs_auto_ligar ON public.remax_site_runs;
CREATE TRIGGER zz_remax_site_runs_auto_ligar AFTER INSERT ON public.remax_site_runs
  FOR EACH ROW WHEN (NEW.status = 'ok') EXECUTE FUNCTION public.remax_auto_ligar_trg();
DROP TRIGGER IF EXISTS zz_remax_xml_runs_auto_ligar ON public.remax_xml_runs;
CREATE TRIGGER zz_remax_xml_runs_auto_ligar AFTER INSERT ON public.remax_xml_runs
  FOR EACH ROW WHEN (NEW.status = 'ok') EXECUTE FUNCTION public.remax_auto_ligar_trg();
DROP TRIGGER IF EXISTS zz_exclusive_captures_auto_ligar ON public.exclusive_captures;
CREATE TRIGGER zz_exclusive_captures_auto_ligar AFTER UPDATE OF status ON public.exclusive_captures
  FOR EACH ROW WHEN (NEW.status = 'aprovada' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.remax_auto_ligar_trg();
DROP TRIGGER IF EXISTS zz_exclusive_captures_auto_ligar_ins ON public.exclusive_captures;
CREATE TRIGGER zz_exclusive_captures_auto_ligar_ins AFTER INSERT ON public.exclusive_captures
  FOR EACH ROW WHEN (NEW.status = 'aprovada') EXECUTE FUNCTION public.remax_auto_ligar_trg();

-- 6) Desfazer (quem vê a captação): encerra o vínculo automático; o par fica bloqueado para sempre -----------
CREATE OR REPLACE FUNCTION public.exclusive_listing_auto_desfazer(_capture uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _l public.exclusive_listing_links%ROWTYPE;
BEGIN
  IF NOT public.exclusive_can_view(_capture, auth.uid()) THEN
    RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _l FROM public.exclusive_listing_links
   WHERE capture_id = _capture AND status IN ('ativo', 'aguardando_gestor') FOR UPDATE;
  IF NOT FOUND OR _l.origem <> 'automatica' THEN
    RAISE EXCEPTION 'Esta captação não tem ligação automática para desfazer' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.exclusive_listing_links SET status = 'encerrado', ended_by = auth.uid(), ended_at = now(),
    note = 'Desfeito: não é este anúncio (ligação automática)' WHERE id = _l.id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
  VALUES (_capture, auth.uid(), 'anuncio_auto_desfeito',
    _l.listing_code || ' · ligação automática desfeita (não será religado automaticamente)');
END $$;

-- 7) Contexto da captação: devolve também a origem do vínculo (para a tela mostrar o aviso + Desfazer) --------
CREATE OR REPLACE FUNCTION public.exclusive_listing_context(_capture uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _prefix text; _link jsonb; _sug jsonb; _latest date;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _capture;
  IF NOT FOUND OR NOT public.exclusive_can_view(_capture, auth.uid()) THEN
    RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '42501';
  END IF;
  SELECT remax_id INTO _prefix FROM public.profiles WHERE id = _c.captor_id AND organization_id = _c.organization_id;
  SELECT to_jsonb(x) INTO _link FROM (
    SELECT l.id, l.listing_code, l.status, l.outro_id, l.linked_at, l.decided_at, l.origem,
           (SELECT nome FROM public.profiles WHERE id = l.linked_by) AS linked_by_nome,
           (SELECT nome FROM public.profiles WHERE id = l.decided_by) AS decided_by_nome,
           public.exclusive_listing_seen(l.organization_id, l.code_key) AS seen
      FROM public.exclusive_listing_links l
     WHERE l.capture_id = _capture
     ORDER BY (l.status IN ('ativo', 'aguardando_gestor')) DESC, coalesce(l.decided_at, l.linked_at) DESC
     LIMIT 1) x;
  SELECT max(collected_on) INTO _latest FROM public.portal_listing_snapshots WHERE organization_id = _c.organization_id;
  IF _prefix IS NOT NULL AND _latest IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(x ORDER BY x.views DESC NULLS LAST, x.code), '[]') INTO _sug FROM (
      SELECT min(s.listing_code) AS code, jsonb_agg(DISTINCT s.portal) AS portals,
             sum(s.views) FILTER (WHERE s.error IS NULL) AS views
        FROM public.portal_listing_snapshots s
       WHERE s.organization_id = _c.organization_id AND s.collected_on = _latest AND s.remax_id = _prefix
         AND NOT EXISTS (SELECT 1 FROM public.exclusive_listing_links l
                          WHERE l.organization_id = s.organization_id AND l.code_key = public.portal_code_key(s.listing_code)
                            AND l.status IN ('ativo', 'aguardando_gestor'))
       GROUP BY public.portal_code_key(s.listing_code)
       LIMIT 30) x;
  END IF;
  RETURN jsonb_build_object('prefix', _prefix, 'link', _link, 'suggestions', coalesce(_sug, '[]'::jsonb),
    'latest_collection', _latest, 'next_monday', public.exclusive_proxima_segunda(),
    'can_link', _c.status = 'aprovada' AND _c.archived_at IS NULL,
    'is_manager', public.exclusive_is_manager(_capture, auth.uid()));
END $function$;

-- 8) Permissões ----------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.remax_auto_candidatos(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remax_auto_ligar(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remax_auto_ligar_trg() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remax_auto_candidatos(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.remax_auto_ligar(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.exclusive_listing_auto_desfazer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_listing_auto_desfazer(uuid) TO authenticated;

COMMIT;
