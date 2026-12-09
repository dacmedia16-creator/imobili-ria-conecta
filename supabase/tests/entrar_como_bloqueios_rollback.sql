-- Prova do rollback da F2 (t_08e59420), parte 2: depois de aplicar a 20270331120000 e o rollback, o estado
-- é IGUAL ao fotografado em entrar_como_bloqueios_estado_antes.sql. Rodado sem e com população (sessões
-- legadas + sessão de líder ativa + escrita auditada com changed_columns). TOTAL = 4.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

CREATE TEMP TABLE ecb_estado_depois AS SELECT * FROM pg_temp.ecb_estado();

SELECT pg_temp.ok((SELECT count(*) FROM ecb_estado_antes) > 20
  AND (SELECT count(*) FROM ecb_estado_antes WHERE chave LIKE 'trg:%' AND chave LIKE '%:audit_operational_impersonation') >= 20,
  'rollback F2: fotografia do antes nao vazia');
SELECT pg_temp.ok(NOT EXISTS (SELECT chave, valor FROM ecb_estado_antes EXCEPT SELECT chave, valor FROM ecb_estado_depois)
  AND NOT EXISTS (SELECT chave, valor FROM ecb_estado_depois EXCEPT SELECT chave, valor FROM ecb_estado_antes),
  'rollback F2: estado depois = estado antes (funcoes, gatilhos, colunas, indices, grants, linhas)');
SELECT pg_temp.ok(md5(pg_get_functiondef('public.audit_operational_impersonation_action()'::regprocedure)) = '13942cbc630fc947873a916114fe358d'
  AND md5(pg_get_functiondef('public.login_so_google_hook(jsonb)'::regprocedure)) = 'a8d08c7ebe586b9cbfc7c615f5462041',
  'rollback F2: auditoria e hook voltam ao md5 de producao');
SELECT pg_temp.ok(to_regprocedure('public.impersonation_bloqueia_auth_users()') IS NULL
  AND to_regprocedure('public.impersonation_bloqueia_marcada()') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE '%entrar_como_bloqueio%')
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                   AND table_name = 'operational_impersonation_actions' AND column_name = 'changed_columns'),
  'rollback F2: bloqueios, coluna e funcoes novas removidos');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
