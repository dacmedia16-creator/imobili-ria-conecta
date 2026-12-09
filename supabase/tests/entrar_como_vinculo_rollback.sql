-- Prova do rollback da F2b (t_aa17eb0f), parte 2: depois de aplicar a 20270413120000 (e, com população,
-- usar as RPCs) e o rollback, o estado é IGUAL ao fotografado em entrar_como_vinculo_estado_antes.sql.
-- Fingerprints (md5 de pg_get_functiondef) de TODAS as funções da F1/F2 + hook + user_org/is_lead_of iguais.
-- TOTAL = 4.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

CREATE TEMP TABLE ecv_estado_depois AS SELECT * FROM pg_temp.ecv_estado();

SELECT pg_temp.ok((SELECT count(*) FROM ecv_estado_antes WHERE chave LIKE 'fn:%') >= 10
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:impersonation_pode_entrar(uuid,uuid)')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:impersonation_expirar()')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:login_so_google_hook(jsonb)')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave LIKE 'trg:auth.users:entrar_como_bloqueio%'),
  'rollback F2b: fotografia do antes nao vazia (F1+F2 presentes)');
SELECT pg_temp.ok(NOT EXISTS (SELECT chave, valor FROM ecv_estado_antes EXCEPT SELECT chave, valor FROM ecv_estado_depois)
  AND NOT EXISTS (SELECT chave, valor FROM ecv_estado_depois EXCEPT SELECT chave, valor FROM ecv_estado_antes),
  'rollback F2b: estado depois = estado antes (fingerprints F1/F2, gatilhos, colunas, indices, grants, cron, linhas)');
SELECT pg_temp.ok(to_regclass('public.operational_impersonation_retorno') IS NULL
  AND to_regprocedure('public.impersonation_reservar(uuid,uuid)') IS NULL
  AND to_regprocedure('public.impersonation_vincular(uuid,uuid,uuid,bytea)') IS NULL
  AND to_regprocedure('public.impersonation_cancelar_reserva(uuid,uuid,uuid)') IS NULL
  AND to_regprocedure('public.impersonation_retorno_consumir(uuid,bytea)') IS NULL
  AND to_regprocedure('public.impersonation_retorno_hash(bytea,uuid,uuid,uuid,uuid)') IS NULL,
  'rollback F2b: tabela de provas e RPCs novas removidas');
SELECT pg_temp.ok(
  (SELECT count(*) FROM public.operational_impersonation_sessions s
    WHERE NOT (s.id = ANY ((SELECT sessoes FROM ecv_corte)::uuid[]))) = (SELECT n FROM ecv_pop_n)
  AND (SELECT count(*) FROM public.operational_impersonation_sessions s
    WHERE NOT (s.id = ANY ((SELECT sessoes FROM ecv_corte)::uuid[]))
      AND s.status = ANY ((SELECT estados FROM ecv_pop_n)::text[])) = (SELECT n FROM ecv_pop_n),
  'rollback F2b: sessoes criadas com a F2b continuam (mesmas linhas e estados)');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
