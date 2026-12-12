-- Rollback de 20270415150000_portal_ingest_preserva_180d_total.sql (cartão t_16345bf2).
-- Volta portal_ingest ao corpo da F1 (20270415130000), byte a byte: mesma assinatura, SECURITY DEFINER,
-- search_path = '' e REVOKE iguais. Efeito: o conector volta a apagar 180d/total do mesmo dia (defeito conhecido).
-- Nenhuma coluna ou dado é alterado.
-- HISTÓRICO PRESERVADO (t_3b7ba840): NÃO apague a linha 20270415150000 de supabase_migrations.schema_migrations nem
-- tire do git a migration 20270415150000_*. A regra é reverter o CÓDIGO (revert do #606 mantendo os dois arquivos
-- 20270415150000_*) e, se a função precisar voltar, aplicar este corpo como NOVA migration para frente (próxima
-- versão da fila). Rodar este arquivo direto só em emergência, com "sim" de Denis e registro no Diário, e mesmo
-- assim sem apagar o histórico.
BEGIN;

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
