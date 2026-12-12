-- Suíte portal_ingest_preserva (cartão t_16345bf2; revisão t_a5e4ec7a item 1). Rode SEMPRE pelo runner do kit
-- (run-portal-ingest-preserva.sh). Ordem na transação desfeita: base -> migrations reais do portal até a F1 ->
-- marca_f1 -> ESTA migration -> rollback -> marca_rb -> ESTA migration (reaplica) -> esta suíte.
-- N = 12 = 4 (ordem semanal -> conector) + 2 (ordem conector -> semanal) + 4 (sem reaproveitar outro dia, outra org,
-- outro anúncio; janela nova substitui) + 2 (rollback = F1; assinatura/segurança).
-- Os dois produtores pelos caminhos reais: semanal = portal_ingest (gravar-coleta.py); conector = portal_login_ingest
-- como service_role com ticket 'collecting' (o banco grava no dia civil de SP). Dados 100% fictícios.
-- Saída: só rótulo, ok/FALHA e contagens.

CREATE TEMP TABLE dia AS SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje;
CREATE FUNCTION pg_temp.semanal(_org uuid, _on date, _items text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM public.portal_ingest(_org, 'imovelweb', _on, 'last30', _items::jsonb, jsonb_array_length(_items::jsonb), now()); END $$;
-- Conector: ticket em 'collecting' da org e leitura só com 30d (o que metricPayload manda).
CREATE FUNCTION pg_temp.conector(_org uuid, _items text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.portal_login_tickets (id, organization_id, admin_id, portal, token_hash, status, claimed_at)
  VALUES (_id, _org, pg_temp.id('adm'), 'imovelweb', md5(_id::text) || md5(_org::text), 'collecting', now());
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM public.portal_login_ingest(_id, 'last30', _items::jsonb, jsonb_array_length(_items::jsonb));
  PERFORM set_config('request.jwt.claim.role', '', true);
END $$;
-- Linha do anúncio no dia: '30d|v180|i180|c180|from180|to180|err180|vtot|itot|ctot|errtot' ('-' = NULL).
CREATE FUNCTION pg_temp.linha(_org uuid, _on date, _code text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', coalesce(views::text, '-'), coalesce(views_180d::text, '-'), coalesce(impressions_180d::text, '-'),
    coalesce(contacts_180d::text, '-'), coalesce(window_180_from::text, '-'), coalesce(window_180_to::text, '-'),
    coalesce(error_180d, '-'), coalesce(views_total::text, '-'), coalesce(impressions_total::text, '-'),
    coalesce(contacts_total::text, '-'), coalesce(error_total, '-'))
    FROM public.portal_listing_snapshots
   WHERE organization_id = _org AND portal = 'imovelweb' AND collected_on = _on AND listing_code = _code $$;

-- 1) B, ONTEM: semanal com 180d/total (não pode ser reaproveitado hoje).
SELECT pg_temp.semanal(pg_temp.id('B'), (SELECT hoje FROM dia) - 1,
  '[{"code":"639990002-1","views":7,"contacts":0,"views_180d":777,"impressions_180d":7770,"contacts_180d":7,
     "window_180_from":"2025-01-01","window_180_to":"2025-06-30","views_total":7777,"impressions_total":77770,"contacts_total":77}]');
-- 2) A, HOJE: semanal (180d e total; o -2 com erro só no 180d).
SELECT pg_temp.semanal(pg_temp.id('A'), (SELECT hoje FROM dia),
  '[{"code":"639990001-1","views":55,"contacts":2,"impressions":600,"views_180d":416,"impressions_180d":4160,"contacts_180d":9,
     "window_180_from":"2025-08-06","window_180_to":"2026-02-02","views_total":1231,"impressions_total":12310,"contacts_total":31},
    {"code":"639990001-2","views":24,"contacts":0,"impressions":240,"error_180d":"HTTP 500",
     "views_total":202,"impressions_total":2020,"contacts_total":5}]');
-- 3) B, HOJE: conector ANTES do semanal.
SELECT pg_temp.conector(pg_temp.id('B'), '[{"code":"639990002-1","views":9,"contacts":1,"impressions":90}]');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('B'), (SELECT hoje FROM dia), '639990002-1') = '9|-|-|-|-|-|-|-|-|-|-',
  'sem semanal hoje: conector não reaproveita 180d/total de outro dia');
-- 4) B, HOJE: semanal DEPOIS do conector (e outro anúncio, C-1, só em B).
SELECT pg_temp.semanal(pg_temp.id('B'), (SELECT hoje FROM dia),
  '[{"code":"639990002-1","views":8,"contacts":1,"impressions":80,"views_180d":50,"impressions_180d":500,"contacts_180d":2,
     "window_180_from":"2025-08-06","window_180_to":"2026-02-02","views_total":60,"impressions_total":600,"contacts_total":3},
    {"code":"639990009-1","views":3,"contacts":0,"views_180d":333,"impressions_180d":3330,"contacts_180d":3,
     "window_180_from":"2025-08-06","window_180_to":"2026-02-02","views_total":3333,"impressions_total":33330,"contacts_total":33}]');
-- 5) A, HOJE: conector DEPOIS do semanal (só 30d). Traz -1 e -2 (do semanal), -3 (novo) e o C-1 (que só B tem).
SELECT pg_temp.conector(pg_temp.id('A'),
  '[{"code":"639990001-1","views":70,"contacts":3,"impressions":700},{"code":"639990001-2","views":25,"contacts":0,"impressions":250},
    {"code":"639990001-3","views":1,"contacts":0,"impressions":10},{"code":"639990009-1","views":2,"contacts":0,"impressions":20}]');

SELECT pg_temp.ok(split_part(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1'), '|', 2) || '|' ||
  split_part(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1'), '|', 3) || '|' ||
  split_part(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1'), '|', 4) || '|' ||
  split_part(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1'), '|', 5) || '|' ||
  split_part(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1'), '|', 6) = '416|4160|9|2025-08-06|2026-02-02',
  'ordem semanal->conector: 180d preservado');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1') LIKE '%|1231|12310|31|-',
  'ordem semanal->conector: total preservado');
SELECT pg_temp.ok(split_part(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1'), '|', 1) = '70'
  AND (SELECT status = 'ok' AND listings_ok = 4 FROM public.portal_collection_runs
        WHERE organization_id = pg_temp.id('A') AND portal = 'imovelweb' AND collected_on = (SELECT hoje FROM dia)),
  'ordem semanal->conector: 30d e run são os do conector');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-2') = '25|-|-|-|-|-|HTTP 500|202|2020|5|-',
  'ordem semanal->conector: erro de 180d e total preservados por janela');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('B'), (SELECT hoje FROM dia), '639990002-1') = '8|50|500|2|2025-08-06|2026-02-02|-|60|600|3|-',
  'ordem conector->semanal: 180d e total do semanal gravados');
SELECT pg_temp.ok((SELECT count(*) FROM public.portal_listing_snapshots WHERE organization_id = pg_temp.id('B')
    AND collected_on = (SELECT hoje FROM dia)) = 2
  AND pg_temp.linha(pg_temp.id('B'), (SELECT hoje FROM dia) - 1, '639990002-1') LIKE '7|777|%',
  'ordem conector->semanal: semanal substitui o dia e ontem fica intacto');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990009-1') = '2|-|-|-|-|-|-|-|-|-|-',
  'outra org no mesmo dia: 180d/total não são reaproveitados');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-3') = '1|-|-|-|-|-|-|-|-|-|-',
  'anúncio só do conector: 180d/total ficam NULL');
-- 6) A, HOJE: semanal de novo, agora com erro no 180d do -1: a janela inteira vale o que veio (sem número antigo).
SELECT pg_temp.semanal(pg_temp.id('A'), (SELECT hoje FROM dia),
  '[{"code":"639990001-1","views":71,"contacts":3,"error_180d":"HTTP 503","views_total":1240,"impressions_total":12400,"contacts_total":32}]');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), (SELECT hoje FROM dia), '639990001-1') = '71|-|-|-|-|-|HTTP 503|1240|12400|32|-',
  'item com chave da janela substitui a janela inteira');

SELECT pg_temp.ok((SELECT md5 FROM marca WHERE k = 'rb') = (SELECT md5 FROM marca WHERE k = 'f1'),
  'rollback volta portal_ingest ao corpo da F1');
SELECT pg_temp.ok((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']
    AND pg_get_function_identity_arguments(p.oid) =
        '_org uuid, _portal text, _on date, _window text, _items jsonb, _total integer, _started timestamp with time zone'
    AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    FROM pg_proc p WHERE p.oid = 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure),
  'assinatura, SECURITY DEFINER, search_path e REVOKE inalterados');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
