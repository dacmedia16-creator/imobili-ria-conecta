-- Prova do rollback da 20270414120000 (t_881460a7): depois de aplicar a migration (e, com população, usar as
-- RPCs) e o rollback, o estado é IGUAL ao fotografado em entrar_como_vinculo_estado_antes.sql (tirado com
-- F1+F2+F2b, antes desta migration): fingerprints de TODAS as funções impersonation* (inclusive F2b), gatilhos,
-- colunas, índices, grants, cron e linhas anteriores. Com população: a sessão Auth marcada e não vinculada foi
-- revogada; a vinculada (active no prazo), o login independente e as sessões Auth anteriores ficam intactos.
-- Saída só ok/FALHA. TOTAL = 4.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE TEMP TABLE IF NOT EXISTS ecr_pop (sessao_id uuid, status_final text, auth_id uuid, auth_existe boolean);

CREATE TEMP TABLE ecr_estado_depois AS SELECT * FROM pg_temp.ecv_estado();

SELECT pg_temp.ok((SELECT count(*) FROM ecv_estado_antes WHERE chave LIKE 'fn:%') >= 14
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:impersonation_vincular(uuid,uuid,uuid,bytea)')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:impersonation_expirar()')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'cron:impersonation-expirar')
  AND NOT EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave LIKE '%revogar%'),
  'rollback revogacao: fotografia do antes nao vazia (F1+F2+F2b presentes, sem esta migration)');
SELECT pg_temp.ok(NOT EXISTS (SELECT chave, valor FROM ecv_estado_antes EXCEPT SELECT chave, valor FROM ecr_estado_depois)
  AND NOT EXISTS (SELECT chave, valor FROM ecr_estado_depois EXCEPT SELECT chave, valor FROM ecv_estado_antes),
  'rollback revogacao: estado depois = estado antes (fingerprints F1/F2/F2b, gatilhos, colunas, indices, grants, cron, linhas)');
SELECT pg_temp.ok(to_regclass('public.operational_impersonation_revogacao') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                    AND proname IN ('impersonation_revogar_registrar', 'impersonation_revogar_reconciliar'))
  AND NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'impersonation-revogar'),
  'rollback revogacao: tabela de intencoes, funcoes e cron removidos');
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM ecr_pop p WHERE p.sessao_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.operational_impersonation_sessions s WHERE s.id = p.sessao_id AND s.status = p.status_final))
  AND NOT EXISTS (SELECT 1 FROM ecr_pop p
                   WHERE EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = p.auth_id) IS DISTINCT FROM p.auth_existe)
  AND NOT EXISTS (SELECT 1 FROM ecv_auth_antes b
                   WHERE NOT EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = b.id AND md5(a::text) = b.m)),
  'rollback revogacao: sessao marcada nao vinculada revogada antes de remover a intencao; vinculo ativo, login independente e sessoes Auth anteriores intactos');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
