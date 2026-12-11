-- Feedback MAX / Imovelweb: números dos últimos 180 dias e do total guardado pelo portal (cartão t_dc641893,
-- spec t_0bc8ce51 §6 e §12 F1; decisões de Denis em 11/12/2026). Só banco: sem tela e sem coleta.
--
-- ADITIVA. 10 colunas novas em portal_listing_snapshots, todas anuláveis e SEM default. Linha antiga fica com
-- NULL ("sem dado"); nada é preenchido retroativamente. Cada janela tem o próprio erro (error_180d, error_total),
-- separado do error da linha (30 dias): falha de um número não apaga os outros (D3).
-- window_kind, RLS (portal_snap_read, org_isolation, zz_*), portal_mark_failed e os outros portais NÃO mudam.
--
-- portal_ingest: CREATE OR REPLACE com a MESMA assinatura (uuid,text,date,text,jsonb,integer,timestamptz), sem DROP.
-- O corpo é o vigente em produção (o de 20261008230000, md5 21e2d2724be4434a790e9c290abce85c), com os campos
-- novos lidos do mesmo _items pelo jsonb_to_recordset. Item sem os campos novos (ZAP, Cliquei Mudei, Chaves na Mão
-- e coleta antiga) grava NULL neles. SECURITY DEFINER, search_path = '' e o REVOKE são os do corpo vigente.
--
-- Rollback: supabase/rollback/20270418120000_portal_imovelweb_180d_total.sql
BEGIN;

ALTER TABLE public.portal_listing_snapshots
  ADD COLUMN views_180d integer,
  ADD COLUMN impressions_180d integer,
  ADD COLUMN contacts_180d integer,
  ADD COLUMN window_180_from date,
  ADD COLUMN window_180_to date,
  ADD COLUMN error_180d text,
  ADD COLUMN views_total integer,
  ADD COLUMN impressions_total integer,
  ADD COLUMN contacts_total integer,
  ADD COLUMN error_total text,
  ADD CONSTRAINT portal_snap_views_180d_check CHECK (views_180d >= 0),
  ADD CONSTRAINT portal_snap_impressions_180d_check CHECK (impressions_180d >= 0),
  ADD CONSTRAINT portal_snap_contacts_180d_check CHECK (contacts_180d >= 0),
  ADD CONSTRAINT portal_snap_views_total_check CHECK (views_total >= 0),
  ADD CONSTRAINT portal_snap_impressions_total_check CHECK (impressions_total >= 0),
  ADD CONSTRAINT portal_snap_contacts_total_check CHECK (contacts_total >= 0),
  -- erro de coleta fica sem número (nunca inferir), em cada janela
  ADD CONSTRAINT portal_snap_error_180d_check
    CHECK (error_180d IS NULL OR (views_180d IS NULL AND impressions_180d IS NULL AND contacts_180d IS NULL)),
  ADD CONSTRAINT portal_snap_error_total_check
    CHECK (error_total IS NULL OR (views_total IS NULL AND impressions_total IS NULL AND contacts_total IS NULL));

COMMENT ON COLUMN public.portal_listing_snapshots.views_180d IS
  'Visualizações nos últimos 180 dias (Imovelweb statistic/posting, days=0 + datas). NULL = sem dado.';
COMMENT ON COLUMN public.portal_listing_snapshots.views_total IS
  'Visualizações no total guardado pelo portal (startPeriod=2000-01-01). Não é "desde a publicação". NULL = sem dado.';

CREATE OR REPLACE FUNCTION public.portal_ingest(_org uuid, _portal text, _on date, _window text,
  _items jsonb, _total integer, _started timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _ok int; _err int; _linked int;
BEGIN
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
    CASE WHEN i.error_180d IS NULL THEN i.views_180d END,
    CASE WHEN i.error_180d IS NULL THEN i.impressions_180d END,
    CASE WHEN i.error_180d IS NULL THEN i.contacts_180d END,
    i.window_180_from, i.window_180_to, i.error_180d,
    CASE WHEN i.error_total IS NULL THEN i.views_total END,
    CASE WHEN i.error_total IS NULL THEN i.impressions_total END,
    CASE WHEN i.error_total IS NULL THEN i.contacts_total END,
    i.error_total
  FROM jsonb_to_recordset(_items) AS i(code text, external_id text, impressions int, views int, contacts int,
    contacts_detail jsonb, error text, "from" date, "to" date,
    views_180d int, impressions_180d int, contacts_180d int, window_180_from date, window_180_to date, error_180d text,
    views_total int, impressions_total int, contacts_total int, error_total text)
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
