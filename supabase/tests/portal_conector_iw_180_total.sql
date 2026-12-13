-- Suíte portal_conector_iw_180_total (cartão t_33a17369). Rode SEMPRE pelo runner do kit
-- (run-portal-conector-iw-180-total.sh). Ordem na transação desfeita: base -> migrations reais do portal até a F1 ->
-- 20270415150000 (preserva) -> esta suíte. Sem migration nova: prova que o banco que já está no ar grava o que a
-- janela passa a mandar (metricPayload com 180d/total) e continua preservando 180d/total quando o item não os traz.
-- N = 7 = 3 (conector grava 180d/total, erro por janela) + 2 (mesmo dia com o semanal: com chaves substitui; sem chaves
-- preserva) + 2 negativos (outra imobiliária intocada; sem service_role/sem login recusa sem gravar).
-- Conector = portal_login_ingest como service_role com ticket 'collecting' (o banco grava no dia civil de SP).
-- Dados 100% fictícios. Saída: só rótulo, ok/FALHA e contagens.

CREATE TEMP TABLE dia AS SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje;
CREATE FUNCTION pg_temp.semanal(_org uuid, _items text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM public.portal_ingest(_org, 'imovelweb', (SELECT hoje FROM dia), 'last30', _items::jsonb,
  jsonb_array_length(_items::jsonb), now()); END $$;
CREATE FUNCTION pg_temp.ticket(_org uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.portal_login_tickets (id, organization_id, admin_id, portal, token_hash, status, claimed_at)
  VALUES (_id, _org, pg_temp.id('adm'), 'imovelweb', md5(_id::text) || md5(_org::text), 'collecting', now());
  RETURN _id;
END $$;
CREATE FUNCTION pg_temp.conector(_org uuid, _items text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM public.portal_login_ingest(pg_temp.ticket(_org), 'last30', _items::jsonb, jsonb_array_length(_items::jsonb));
  PERFORM set_config('request.jwt.claim.role', '', true);
END $$;
-- Linha do anúncio hoje: '30d|v180|i180|c180|from180|to180|err180|vtot|itot|ctot|errtot' ('-' = NULL).
CREATE FUNCTION pg_temp.linha(_org uuid, _code text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', coalesce(views::text, '-'), coalesce(views_180d::text, '-'), coalesce(impressions_180d::text, '-'),
    coalesce(contacts_180d::text, '-'), coalesce(window_180_from::text, '-'), coalesce(window_180_to::text, '-'),
    coalesce(error_180d, '-'), coalesce(views_total::text, '-'), coalesce(impressions_total::text, '-'),
    coalesce(contacts_total::text, '-'), coalesce(error_total, '-'))
    FROM public.portal_listing_snapshots
   WHERE organization_id = _org AND portal = 'imovelweb' AND collected_on = (SELECT hoje FROM dia) AND listing_code = _code $$;
CREATE FUNCTION pg_temp.foto(_org uuid) RETURNS text LANGUAGE sql AS $$
  SELECT count(*) || ':' || coalesce(md5(string_agg(pg_temp.linha(_org, listing_code), ',' ORDER BY listing_code)), '-')
    FROM public.portal_listing_snapshots WHERE organization_id = _org $$;

-- 1) B tem dado próprio (semanal) que nenhuma chamada de A pode tocar.
SELECT pg_temp.semanal(pg_temp.id('B'),
  '[{"code":"639990002-1","views":7,"contacts":0,"views_180d":777,"impressions_180d":7770,"contacts_180d":7,
     "window_180_from":"2025-01-01","window_180_to":"2025-06-30","views_total":7777,"impressions_total":77770,"contacts_total":77}]');
CREATE TEMP TABLE fotoB AS SELECT pg_temp.foto(pg_temp.id('B')) AS f;

-- 2) A, HOJE: só a janela (sem semanal), com o payload novo do conector (180d/total e erros curtos por janela).
SELECT pg_temp.conector(pg_temp.id('A'),
  '[{"code":"639990001-1","views":55,"contacts":2,"impressions":600,"views_180d":416,"impressions_180d":4160,"contacts_180d":9,
     "window_180_from":"2026-06-15","window_180_to":"2026-12-12","views_total":1231,"impressions_total":12310,"contacts_total":31},
    {"code":"639990001-2","views":24,"contacts":0,"error_180d":"HTTP 500","views_total":202,"impressions_total":2020,"contacts_total":5},
    {"code":"639990001-3","views":3,"contacts":0,"views_180d":30,"impressions_180d":300,"contacts_180d":1,
     "window_180_from":"2026-06-15","window_180_to":"2026-12-12","error_total":"HTTP falhou"}]');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), '639990001-1') = '55|416|4160|9|2026-06-15|2026-12-12|-|1231|12310|31|-',
  'conector: 180d e total gravados nas colunas');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), '639990001-2') = '24|-|-|-|-|-|HTTP 500|202|2020|5|-',
  'conector: erro só no 180d grava error_180d e mantém total');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), '639990001-3') = '3|30|300|1|2026-06-15|2026-12-12|-|-|-|-|HTTP falhou',
  'conector: erro só no total grava error_total e mantém 180d');

-- 3) A, HOJE: semanal grava -1 com números próprios; a janela de novo, com chaves no -1 (substitui) e sem chaves no -2
--    (versão antiga/portal sem 180d: preserva o que já estava no dia).
SELECT pg_temp.semanal(pg_temp.id('A'),
  '[{"code":"639990001-1","views":56,"contacts":2,"views_180d":400,"impressions_180d":4000,"contacts_180d":8,
     "window_180_from":"2026-06-15","window_180_to":"2026-12-12","views_total":1200,"impressions_total":12000,"contacts_total":30},
    {"code":"639990001-2","views":24,"contacts":0,"views_180d":222,"impressions_180d":2220,"contacts_180d":2,
     "window_180_from":"2026-06-15","window_180_to":"2026-12-12","views_total":202,"impressions_total":2020,"contacts_total":5}]');
SELECT pg_temp.conector(pg_temp.id('A'),
  '[{"code":"639990001-1","views":57,"contacts":3,"views_180d":420,"impressions_180d":4200,"contacts_180d":10,
     "window_180_from":"2026-06-15","window_180_to":"2026-12-12","views_total":1240,"impressions_total":12400,"contacts_total":32},
    {"code":"639990001-2","views":25,"contacts":0}]');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), '639990001-1') = '57|420|4200|10|2026-06-15|2026-12-12|-|1240|12400|32|-',
  'mesmo dia: conector com chaves substitui 180d/total do semanal');
SELECT pg_temp.ok(pg_temp.linha(pg_temp.id('A'), '639990001-2') = '25|222|2220|2|2026-06-15|2026-12-12|-|202|2020|5|-',
  'mesmo dia: item sem as chaves preserva 180d/total (20270415150000)');

-- 4) Negativos: a outra imobiliária ficou intacta; sem service_role (authenticated ou sem login) é recusado sem gravar.
SELECT pg_temp.ok((SELECT f FROM fotoB) = pg_temp.foto(pg_temp.id('B'))
  AND pg_temp.linha(pg_temp.id('B'), '639990001-1') IS NULL,
  'outra imobiliária: nada gravado nem alterado em B');
CREATE TEMP TABLE antes AS SELECT pg_temp.foto(pg_temp.id('A')) AS f, (SELECT pg_temp.ticket(pg_temp.id('A'))) AS t;
-- Papel de banco real: anon = sem login; authenticated = logado (inclusive forjando a claim service_role no JWT).
-- O REVOKE da 20261204010000 barra antes do corpo: 42501 em todos, e nada gravado nem ticket consumido.
CREATE TEMP TABLE neg AS SELECT papel, claim, pg_temp.err(format(
  $f$SET LOCAL ROLE %I; SELECT set_config('request.jwt.claim.role', %L, true); SELECT public.portal_login_ingest(%L::uuid, 'last30',
  '[{"code":"639990001-1","views":1,"contacts":0,"views_180d":1,"views_total":1}]'::jsonb, 1)$f$,
  papel, claim, (SELECT t FROM antes))) AS cod
  FROM (VALUES ('anon', ''), ('anon', 'service_role'), ('authenticated', 'authenticated'), ('authenticated', 'service_role')) v(papel, claim);
RESET ROLE;
SELECT set_config('request.jwt.claim.role', '', true);
SELECT pg_temp.ok((SELECT count(*) FILTER (WHERE cod = '42501') = 4 FROM neg)
  AND (SELECT f FROM antes) = pg_temp.foto(pg_temp.id('A'))
  AND (SELECT status = 'collecting' FROM public.portal_login_tickets WHERE id = (SELECT t FROM antes)),
  'sem service_role ou sem login: recusa e não grava');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
