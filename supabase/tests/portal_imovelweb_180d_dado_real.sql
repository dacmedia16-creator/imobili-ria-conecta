-- Ensaio com DADO REAL (cartão t_dc641893) numa CÓPIA DESCARTÁVEL do backup de produção, numa ÚNICA transação
-- DESFEITA. Chamado pelo portal_imovelweb_180d_copia_ensaio.sh com -v mig_corpo=<arquivo> -v rb_corpo=<arquivo>
-- (CORPOS da migration e do rollback, sem as linhas BEGIN;/COMMIT;: lição t_508dca89).
-- Saída: SÓ contagens e booleanos (nunca linha de tabela, código de anúncio, nome ou telefone).
-- Passos: (1) foto dos 30 dias de TODAS as linhas; (2) corpo da migration; (3) linhas antigas com as 10 colunas NULL e
-- 30 dias idênticos; (4) regravação da última semana real do Imovelweb pelo portal_ingest NOVO com os itens montados
-- das próprias linhas (sem campos novos, como a coleta de hoje): mesmas linhas e 30 dias, colunas novas NULL;
-- (5) corpo do rollback: colunas somem, 30 dias idênticos e portal_ingest volta ao md5 de produção; ROLLBACK.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE e(chave text PRIMARY KEY, valor text);
-- Impressão digital dos 30 dias pela chave natural (org, portal, dia, código; é UNIQUE), sem id: a regravação da
-- semana pelo portal_ingest apaga e recria as linhas (id novo) e precisa dar o mesmo conteúdo.
CREATE FUNCTION pg_temp.trinta() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg(concat_ws('|', organization_id, portal, collected_on, listing_code, external_id, broker_id,
           window_kind, window_from, window_to, impressions, views, contacts, contacts_detail, error), ';'
           ORDER BY organization_id, portal, collected_on, listing_code))
    FROM public.portal_listing_snapshots $$;
INSERT INTO e VALUES
  ('linhas_antes', (SELECT count(*) FROM public.portal_listing_snapshots)::text),
  ('trinta_antes', pg_temp.trinta()),
  ('ingest_md5_antes', md5(pg_get_functiondef('public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure))),
  ('ingest_oid_antes', 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid::text);
-- Última semana real do Imovelweb (por organização, a mais recente).
CREATE TEMP TABLE alvo AS
  SELECT organization_id AS org, max(collected_on) AS dia FROM public.portal_listing_snapshots
   WHERE portal = 'imovelweb' GROUP BY organization_id;
CREATE TEMP TABLE semana_antes AS
  SELECT s.organization_id, s.listing_code, s.external_id, s.broker_id, s.window_kind, s.window_from, s.window_to,
         s.impressions, s.views, s.contacts, s.contacts_detail, s.error
    FROM public.portal_listing_snapshots s JOIN alvo a ON a.org = s.organization_id AND a.dia = s.collected_on
   WHERE s.portal = 'imovelweb';
CREATE TEMP TABLE runs_antes AS
  SELECT r.* FROM public.portal_collection_runs r JOIN alvo a ON a.org = r.organization_id AND a.dia = r.collected_on
   WHERE r.portal = 'imovelweb';

\i :mig_corpo

INSERT INTO e VALUES
  ('linhas_depois_migration', (SELECT count(*) FROM public.portal_listing_snapshots)::text),
  ('trinta_depois_migration', pg_temp.trinta()),
  ('linhas_com_coluna_nova_preenchida', (SELECT count(*) FROM public.portal_listing_snapshots
     WHERE num_nonnulls(views_180d, impressions_180d, contacts_180d, window_180_from, window_180_to, error_180d,
                        views_total, impressions_total, contacts_total, error_total) > 0)::text),
  ('ingest_oid_depois', 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid::text),
  ('ingest_md5_mudou', (md5(pg_get_functiondef('public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure))
     <> (SELECT valor FROM e WHERE chave = 'ingest_md5_antes'))::text);

-- Regrava a última semana real pelo portal_ingest NOVO, com os itens das próprias linhas (sem campos novos).
DO $$ DECLARE a record; BEGIN
  FOR a IN SELECT * FROM alvo LOOP
    PERFORM public.portal_ingest(a.org, 'imovelweb', a.dia,
      (SELECT min(window_kind) FROM semana_antes WHERE organization_id = a.org),
      (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('code', listing_code, 'external_id', external_id,
          'impressions', impressions, 'views', views, 'contacts', contacts, 'contacts_detail', contacts_detail,
          'error', error, 'from', window_from, 'to', window_to)))
         FROM semana_antes WHERE organization_id = a.org),
      (SELECT listings_total FROM runs_antes WHERE organization_id = a.org),
      (SELECT started_at FROM runs_antes WHERE organization_id = a.org));
  END LOOP; END $$;
INSERT INTO e VALUES
  ('semana_real_orgs', (SELECT count(*) FROM alvo)::text),
  ('semana_real_linhas', (SELECT count(*) FROM semana_antes)::text),
  ('semana_real_com_erro', (SELECT count(*) FROM semana_antes WHERE error IS NOT NULL)::text),
  ('semana_regravada_igual_30d', ((SELECT count(*) FROM (
       SELECT organization_id, listing_code, external_id, broker_id, window_kind, window_from, window_to, impressions,
              views, contacts, contacts_detail, error FROM semana_antes
       EXCEPT
       SELECT s.organization_id, s.listing_code, s.external_id, s.broker_id, s.window_kind, s.window_from, s.window_to,
              s.impressions, s.views, s.contacts, s.contacts_detail, s.error
         FROM public.portal_listing_snapshots s JOIN alvo a ON a.org = s.organization_id AND a.dia = s.collected_on
        WHERE s.portal = 'imovelweb') x) = 0
     AND (SELECT count(*) FROM public.portal_listing_snapshots s JOIN alvo a ON a.org = s.organization_id
            AND a.dia = s.collected_on WHERE s.portal = 'imovelweb') = (SELECT count(*) FROM semana_antes))::text),
  ('semana_regravada_colunas_novas_nulas', (SELECT count(*) FROM public.portal_listing_snapshots s JOIN alvo a
     ON a.org = s.organization_id AND a.dia = s.collected_on WHERE s.portal = 'imovelweb'
     AND num_nonnulls(views_180d, impressions_180d, contacts_180d, window_180_from, window_180_to, error_180d,
                      views_total, impressions_total, contacts_total, error_total) = 0)::text),
  ('runs_regravadas_iguais', ((SELECT count(*) FROM (
       SELECT organization_id, status, listings_total, listings_ok, listings_error FROM runs_antes
       EXCEPT
       SELECT r.organization_id, r.status, r.listings_total, r.listings_ok, r.listings_error
         FROM public.portal_collection_runs r JOIN alvo a ON a.org = r.organization_id AND a.dia = r.collected_on
        WHERE r.portal = 'imovelweb') x) = 0)::text);

\i :rb_corpo

INSERT INTO e VALUES
  ('linhas_depois_rollback', (SELECT count(*) FROM public.portal_listing_snapshots)::text),
  ('colunas_novas_depois_rollback', (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND table_name = 'portal_listing_snapshots' AND (column_name LIKE '%\_180d' OR column_name LIKE 'window\_180\_%'
     OR column_name LIKE '%\_total'))::text),
  ('ingest_md5_volta_ao_antes', (md5(pg_get_functiondef('public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure))
     = (SELECT valor FROM e WHERE chave = 'ingest_md5_antes'))::text),
  ('ingest_oid_rollback', 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid::text);

-- Saída: só contagens/booleanos validados.
SELECT 'linhas antes=' || (SELECT valor FROM e WHERE chave = 'linhas_antes')
    || ' depois_migration=' || (SELECT valor FROM e WHERE chave = 'linhas_depois_migration')
    || ' depois_rollback=' || (SELECT valor FROM e WHERE chave = 'linhas_depois_rollback');
SELECT 'migration linhas_antigas_com_coluna_nova=' || (SELECT valor FROM e WHERE chave = 'linhas_com_coluna_nova_preenchida')
    || ' trinta_dias_iguais=' || ((SELECT valor FROM e WHERE chave = 'trinta_antes') = (SELECT valor FROM e WHERE chave = 'trinta_depois_migration'))
    || ' ingest_mesmo_oid=' || ((SELECT valor FROM e WHERE chave = 'ingest_oid_antes') = (SELECT valor FROM e WHERE chave = 'ingest_oid_depois'))
    || ' ingest_corpo_mudou=' || (SELECT valor FROM e WHERE chave = 'ingest_md5_mudou');
SELECT 'semana_real orgs=' || (SELECT valor FROM e WHERE chave = 'semana_real_orgs')
    || ' linhas=' || (SELECT valor FROM e WHERE chave = 'semana_real_linhas')
    || ' com_erro=' || (SELECT valor FROM e WHERE chave = 'semana_real_com_erro')
    || ' regravada_30d_igual=' || (SELECT valor FROM e WHERE chave = 'semana_regravada_igual_30d')
    || ' colunas_novas_nulas=' || (SELECT valor FROM e WHERE chave = 'semana_regravada_colunas_novas_nulas')
    || ' coletas_iguais=' || (SELECT valor FROM e WHERE chave = 'runs_regravadas_iguais');
SELECT 'rollback colunas_novas=' || (SELECT valor FROM e WHERE chave = 'colunas_novas_depois_rollback')
    || ' trinta_dias_iguais=' || ((SELECT valor FROM e WHERE chave = 'trinta_antes') = pg_temp.trinta())
    || ' ingest_md5_igual_antes=' || (SELECT valor FROM e WHERE chave = 'ingest_md5_volta_ao_antes')
    || ' ingest_mesmo_oid=' || ((SELECT valor FROM e WHERE chave = 'ingest_oid_antes') = (SELECT valor FROM e WHERE chave = 'ingest_oid_rollback'));
SELECT 'veredito=' || CASE WHEN
      (SELECT valor FROM e WHERE chave = 'linhas_antes') = (SELECT valor FROM e WHERE chave = 'linhas_depois_migration')
  AND (SELECT valor FROM e WHERE chave = 'linhas_antes') = (SELECT valor FROM e WHERE chave = 'linhas_depois_rollback')
  AND (SELECT valor FROM e WHERE chave = 'linhas_antes')::int > 0
  AND (SELECT valor FROM e WHERE chave = 'linhas_com_coluna_nova_preenchida') = '0'
  AND (SELECT valor FROM e WHERE chave = 'trinta_antes') = (SELECT valor FROM e WHERE chave = 'trinta_depois_migration')
  AND (SELECT valor FROM e WHERE chave = 'trinta_antes') = pg_temp.trinta()
  AND (SELECT valor FROM e WHERE chave = 'ingest_oid_antes') = (SELECT valor FROM e WHERE chave = 'ingest_oid_depois')
  AND (SELECT valor FROM e WHERE chave = 'ingest_oid_antes') = (SELECT valor FROM e WHERE chave = 'ingest_oid_rollback')
  AND (SELECT valor FROM e WHERE chave = 'ingest_md5_mudou') = 'true'
  AND (SELECT valor FROM e WHERE chave = 'semana_real_linhas')::int > 0
  AND (SELECT valor FROM e WHERE chave = 'semana_regravada_igual_30d') = 'true'
  AND (SELECT valor FROM e WHERE chave = 'semana_regravada_colunas_novas_nulas') = (SELECT valor FROM e WHERE chave = 'semana_real_linhas')
  AND (SELECT valor FROM e WHERE chave = 'runs_regravadas_iguais') = 'true'
  AND (SELECT valor FROM e WHERE chave = 'colunas_novas_depois_rollback') = '0'
  AND (SELECT valor FROM e WHERE chave = 'ingest_md5_volta_ao_antes') = 'true'
  THEN 'ok' ELSE 'falha' END;
ROLLBACK;
