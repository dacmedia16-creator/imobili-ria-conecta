-- Suíte portal_imovelweb_180d (t_dc641893): roda DEPOIS da 1ª aplicação da migration e ANTES do rollback, para o
-- rollback ser ensaiado com a tabela POVOADA nas colunas novas (lição t_070d6985). Semana fictícia 2026-01-26.
-- Sem a migration (controle negativo), o portal_ingest vigente ignora os campos novos e grava só os 30 dias.
DO $do$ BEGIN PERFORM public.portal_ingest(pg_temp.id('A'), 'imovelweb', '2026-01-26', 'last30',
  '[{"code":"639990001-1","views":7,"contacts":1,"impressions":70,"from":"2025-12-27","to":"2026-01-26",
     "views_180d":400,"impressions_180d":4000,"contacts_180d":6,"window_180_from":"2025-07-30","window_180_to":"2026-01-26",
     "views_total":1200,"impressions_total":12000,"contacts_total":19},
    {"code":"639990001-2","views":3,"contacts":0,"impressions":30,"error_180d":"HTTP 500","error_total":"HTTP 500"}]'::jsonb,
  2, now()); END $do$;
