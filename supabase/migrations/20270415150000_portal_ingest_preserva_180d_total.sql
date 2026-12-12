-- Imovelweb: a leitura do conector "Conecte seus portais" não apaga mais os números de 180 dias e do total gravados no
-- MESMO dia pela coleta semanal (cartão t_16345bf2; revisão t_a5e4ec7a, item 1; spec t_0bc8ce51 §4 regra 3).
--
-- Causa: o conector manda só os números de 30 dias (metricPayload). portal_login_ingest chama portal_ingest, que
-- APAGA e regrava os anúncios da org/portal/dia. Se a coleta semanal já tinha gravado 180d/total naquele dia, eles
-- viravam NULL.
--
-- Regra nova, por JANELA e por anúncio (listing_code), só no MESMO dia (_on):
--   - item que NÃO traz nenhuma chave da janela de 180 dias (views_180d, impressions_180d, contacts_180d,
--     window_180_from, window_180_to, error_180d) mantém os 6 campos dessa janela que o anúncio tinha NESTE dia;
--   - idem para o total (views_total, impressions_total, contacts_total, error_total);
--   - item que traz QUALQUER chave da janela substitui a janela inteira (vale o que veio, inclusive erro).
-- Nunca busca outro dia nem outro anúncio: sem linha do mesmo dia, a janela fica NULL ("sem dado"), como antes.
-- O 30d continua sendo sempre o do item novo (é a leitura mais recente). As duas ordens ficam sem perda:
--   semanal -> conector: o conector não traz 180d/total, então os do semanal ficam;
--   conector -> semanal: o semanal traz 180d/total e grava os seus.
-- Itens com as chaves novas (coleta semanal) e itens sem elas de outros portais seguem exatamente como na F1.
--
-- CREATE OR REPLACE com a MESMA assinatura, SECURITY DEFINER, search_path = '' e o mesmo REVOKE. Sem coluna, sem
-- RLS e sem outra função alterada (portal_login_ingest, portal_mark_failed e o gatilho de conexões não mudam).
-- Rollback: supabase/rollback/20270415150000_portal_ingest_preserva_180d_total.sql (volta ao corpo da F1).
BEGIN;

CREATE OR REPLACE FUNCTION public.portal_ingest(_org uuid, _portal text, _on date, _window text,
  _items jsonb, _total integer, _started timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _ok int; _err int; _linked int; _prev jsonb;
BEGIN
  -- Janelas de 180 dias e total já gravadas HOJE (mesmo org/portal/dia), por anúncio, antes de apagar.
  SELECT coalesce(pg_catalog.jsonb_object_agg(s.listing_code, pg_catalog.jsonb_build_object(
      'views_180d', s.views_180d, 'impressions_180d', s.impressions_180d, 'contacts_180d', s.contacts_180d,
      'window_180_from', s.window_180_from, 'window_180_to', s.window_180_to, 'error_180d', s.error_180d,
      'views_total', s.views_total, 'impressions_total', s.impressions_total, 'contacts_total', s.contacts_total,
      'error_total', s.error_total)), '{}'::jsonb)
    INTO _prev
    FROM public.portal_listing_snapshots s
   WHERE s.organization_id = _org AND s.portal = _portal AND s.collected_on = _on;
  DELETE FROM public.portal_listing_snapshots
   WHERE organization_id = _org AND portal = _portal AND collected_on = _on;
  INSERT INTO public.portal_listing_snapshots (organization_id, portal, collected_on, listing_code, external_id,
    broker_id, window_kind, window_from, window_to, impressions, views, contacts, contacts_detail, error,
    views_180d, impressions_180d, contacts_180d, window_180_from, window_180_to, error_180d,
    views_total, impressions_total, contacts_total, error_total)
  SELECT DISTINCT ON (i.code) _org, _portal, _on, i.code, i.external_id,
    (SELECT p.id FROM public.profiles p WHERE p.organization_id = _org
       AND p.remax_id = substring(i.code from '^([0-9]{9})(?:-|[xX]{1,2}[0-9])')),
    _window, i."from", i."to",
    CASE WHEN i.error IS NULL THEN i.impressions END,
    CASE WHEN i.error IS NULL THEN i.views END,
    CASE WHEN i.error IS NULL THEN i.contacts END,
    i.contacts_detail, i.error,
    CASE WHEN w.e180 IS NULL THEN w.v180 END,
    CASE WHEN w.e180 IS NULL THEN w.i180 END,
    CASE WHEN w.e180 IS NULL THEN w.c180 END,
    w.f180, w.t180, w.e180,
    CASE WHEN w.etot IS NULL THEN w.vtot END,
    CASE WHEN w.etot IS NULL THEN w.itot END,
    CASE WHEN w.etot IS NULL THEN w.ctot END,
    w.etot
  FROM pg_catalog.jsonb_array_elements(_items) AS e(item)
  CROSS JOIN LATERAL pg_catalog.jsonb_to_record(e.item) AS i(code text, external_id text, impressions int, views int,
    contacts int, contacts_detail jsonb, error text, "from" date, "to" date,
    views_180d int, impressions_180d int, contacts_180d int, window_180_from date, window_180_to date, error_180d text,
    views_total int, impressions_total int, contacts_total int, error_total text)
  -- Fonte de cada janela: o próprio item, se trouxer alguma chave dela; senão, o anúncio de HOJE (_prev).
  CROSS JOIN LATERAL (SELECT
      e.item ?| ARRAY['views_180d','impressions_180d','contacts_180d','window_180_from','window_180_to','error_180d'] AS tem180,
      e.item ?| ARRAY['views_total','impressions_total','contacts_total','error_total'] AS temtot,
      _prev -> i.code AS ant) AS k
  CROSS JOIN LATERAL (SELECT
      CASE WHEN k.tem180 THEN i.views_180d ELSE (k.ant->>'views_180d')::int END AS v180,
      CASE WHEN k.tem180 THEN i.impressions_180d ELSE (k.ant->>'impressions_180d')::int END AS i180,
      CASE WHEN k.tem180 THEN i.contacts_180d ELSE (k.ant->>'contacts_180d')::int END AS c180,
      CASE WHEN k.tem180 THEN i.window_180_from ELSE (k.ant->>'window_180_from')::date END AS f180,
      CASE WHEN k.tem180 THEN i.window_180_to ELSE (k.ant->>'window_180_to')::date END AS t180,
      CASE WHEN k.tem180 THEN i.error_180d ELSE k.ant->>'error_180d' END AS e180,
      CASE WHEN k.temtot THEN i.views_total ELSE (k.ant->>'views_total')::int END AS vtot,
      CASE WHEN k.temtot THEN i.impressions_total ELSE (k.ant->>'impressions_total')::int END AS itot,
      CASE WHEN k.temtot THEN i.contacts_total ELSE (k.ant->>'contacts_total')::int END AS ctot,
      CASE WHEN k.temtot THEN i.error_total ELSE k.ant->>'error_total' END AS etot) AS w
  WHERE coalesce(i.code, '') <> '';
  SELECT count(*) FILTER (WHERE error IS NULL), count(*) FILTER (WHERE error IS NOT NULL),
         count(*) FILTER (WHERE broker_id IS NOT NULL)
    INTO _ok, _err, _linked
    FROM public.portal_listing_snapshots WHERE organization_id = _org AND portal = _portal AND collected_on = _on;
  INSERT INTO public.portal_collection_runs (organization_id, portal, collected_on, status, listings_total,
    listings_ok, listings_error, message, started_at)
  VALUES (_org, _portal, _on, CASE WHEN _err = 0 THEN 'ok' ELSE 'partial' END, _total, _ok, _err, NULL, _started)
  ON CONFLICT (organization_id, portal, collected_on) DO UPDATE SET status = EXCLUDED.status,
    listings_total = EXCLUDED.listings_total, listings_ok = EXCLUDED.listings_ok,
    listings_error = EXCLUDED.listings_error, message = NULL, started_at = EXCLUDED.started_at, finished_at = now();
  RETURN jsonb_build_object('ok', _ok, 'error', _err, 'linked', _linked);
END $$;
REVOKE ALL ON FUNCTION public.portal_ingest(uuid, text, date, text, jsonb, integer, timestamptz) FROM PUBLIC, anon, authenticated;

COMMIT;
