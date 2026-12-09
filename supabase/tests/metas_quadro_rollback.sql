-- Ensaio do rollback da migration 20270403120000 (Metas 2027 — Corretor × Imobiliária, F1, t_9c25788e).
-- Pelo kit (runner-sql.sh v3), numa transação desfeita, em banco descartável:
--   PSQL=... bash runner-sql.sh supabase/tests/metas_quadro_rollback.sql 6 supabase/tests/metas_quadro_rollback.catalogo.txt \
--     supabase/tests/metas_quadro_fixture.sql supabase/tests/metas_quadro_rollback_antes.sql \
--     supabase/migrations/20270403120000_metas_corretor_x_imobiliaria.sql supabase/tests/metas_quadro_rollback_popula.sql \
--     supabase/rollback/20270403120000_metas_corretor_x_imobiliaria.sql supabase/tests/metas_quadro_rollback_depois.sql \
--     supabase/migrations/20270403120000_metas_corretor_x_imobiliaria.sql
-- TOTAL = 6: população 1 + rollback remove tabelas 1 + remove funções 1 + md5 dados 1 + md5 catálogo 1 + reaplica 1.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

SELECT pg_temp.ok((SELECT ajustes = 3 AND historicos = 6 FROM rb_foto WHERE etapa = 'populado'),
                  'rollback_populado_3_ajustes_6_historicos');
SELECT pg_temp.ok((SELECT ajustes = -1 FROM rb_foto WHERE etapa = 'depois'), 'rollback_remove_as_2_tabelas');
SELECT pg_temp.ok((SELECT historicos = 0 FROM rb_foto WHERE etapa = 'depois'), 'rollback_remove_as_3_funcoes');
SELECT pg_temp.ok((SELECT a.dados = d.dados FROM rb_foto a, rb_foto d WHERE a.etapa = 'antes' AND d.etapa = 'depois'),
                  'rollback_md5_dados_existentes_igual');
SELECT pg_temp.ok((SELECT a.catalogo = d.catalogo FROM rb_foto a, rb_foto d
                    WHERE a.etapa = 'antes' AND d.etapa = 'depois'), 'rollback_md5_catalogo_existente_igual');
-- Depois do rollback a migration reaplica limpa: 2 tabelas vazias e 3 funções.
SELECT pg_temp.ok((SELECT count(*) FROM public.metas_quadro_ajuste) = 0
                  AND (SELECT count(*) FROM public.metas_quadro_historico) = 0
                  AND (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                         AND proname IN ('metas_quadro_ajustes_ler', 'metas_quadro_ajustar', 'metas_quadro_historico_ler')) = 3,
                  'migration_reaplica_depois_do_rollback');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
