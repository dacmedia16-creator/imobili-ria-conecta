-- Prova do rollback NÃO destrutivo da 20270414120000 (t_881460a7, decisão #3443). Depois de aplicar a migration
-- (e, com população, usar as RPCs) e o rollback:
--   * F1/F2/F2b ficam IGUAIS ao fotografado em entrar_como_vinculo_estado_antes.sql (fingerprints de todas as
--     funções impersonation* da F1/F2/F2b, gatilhos, colunas, índices, grants, cron e linhas anteriores);
--   * o que sobra a mais é SÓ a recuperação desta migration, que continua instalada (tabela de intenções,
--     reconciliador, cron 'impersonation-revogar'); o registrar de intenções perde o EXECUTE do service_role;
--   * com população: as sessões marcadas foram revogadas (inclusive a tardia, pela varredura do rollback), o
--     login independente e as sessões Auth anteriores ficam intactos, e uma sessão marcada criada DEPOIS do
--     rollback (commit atrasado do Auth) é revogada pelo reconciliador, que continua instalado.
-- Saída só ok/FALHA. TOTAL = 4.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE TEMP TABLE IF NOT EXISTS ecr_pop (sessao_id uuid, status_final text, auth_id uuid, auth_existe boolean);

CREATE TEMP TABLE ecr_estado_depois AS SELECT * FROM pg_temp.ecv_estado();

-- Commit atrasado do Auth DEPOIS do rollback (só com população): sessão com a marca da intenção p1 (cancelada)
-- e um login normal do mesmo alvo; o reconciliador roda como o cron (service_role).
CREATE TEMP TABLE ecr_tardia (id uuid, marcada boolean);
DO $$
DECLARE v record;
BEGIN
  SELECT x.target_user_id, x.marca INTO v
    FROM public.operational_impersonation_revogacao x
    JOIN ecr_pop p ON p.sessao_id = x.sessao_id AND p.status_final = 'failed';
  IF FOUND THEN
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at, user_agent) VALUES
      (md5('ecr-pos-rb')::uuid, v.target_user_id, now(), now(), 'entrar-como/' || v.marca::text),
      (md5('ecr-pos-rb-n')::uuid, v.target_user_id, now(), now(), 'Mozilla/5.0 (ensaio pos-rollback)');
    INSERT INTO ecr_tardia VALUES (md5('ecr-pos-rb')::uuid, true), (md5('ecr-pos-rb-n')::uuid, false);
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
    PERFORM set_config('role', 'service_role', true);
    PERFORM public.impersonation_revogar_reconciliar(NULL);
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('mt.ctx', '', true);
  END IF;
END $$;

SELECT pg_temp.ok((SELECT count(*) FROM ecv_estado_antes WHERE chave LIKE 'fn:%') >= 14
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:impersonation_vincular(uuid,uuid,uuid,bytea)')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'fn:impersonation_expirar()')
  AND EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave = 'cron:impersonation-expirar')
  AND NOT EXISTS (SELECT 1 FROM ecv_estado_antes WHERE chave LIKE '%revogar%' OR chave LIKE '%revogacao%'),
  'rollback revogacao: fotografia do antes nao vazia (F1+F2+F2b presentes, sem esta migration)');
SELECT pg_temp.ok(NOT EXISTS (SELECT chave, valor FROM ecv_estado_antes EXCEPT SELECT chave, valor FROM ecr_estado_depois)
  AND NOT EXISTS (SELECT 1 FROM (SELECT chave, valor FROM ecr_estado_depois EXCEPT SELECT chave, valor FROM ecv_estado_antes) d
                   WHERE d.chave NOT LIKE '%revogacao%' AND d.chave NOT LIKE '%revogar%'),
  'rollback revogacao: F1/F2/F2b intactos (fingerprints, gatilhos, colunas, indices, grants, cron, linhas); a mais so a recuperacao');
SELECT pg_temp.ok(to_regclass('public.operational_impersonation_revogacao') IS NOT NULL
  AND to_regprocedure('public.impersonation_revogar_reconciliar(uuid)') IS NOT NULL
  AND to_regprocedure('public.impersonation_revogar_registrar(uuid,uuid)') IS NOT NULL
  AND (SELECT count(*) FROM cron.job WHERE jobname = 'impersonation-revogar' AND schedule = '* * * * *'
         AND command = 'select public.impersonation_revogar_reconciliar()') = 1
  AND has_function_privilege('service_role', 'public.impersonation_revogar_reconciliar(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.impersonation_revogar_registrar(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.impersonation_revogar_registrar(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.impersonation_revogar_reconciliar(uuid)', 'EXECUTE'),
  'rollback revogacao: nao destrutivo - tabela, reconciliador e cron ficam; registrar sem EXECUTE (sem novas intencoes)');
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM ecr_pop p WHERE p.sessao_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.operational_impersonation_sessions s WHERE s.id = p.sessao_id AND s.status = p.status_final))
  AND NOT EXISTS (SELECT 1 FROM ecr_pop p
                   WHERE EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = p.auth_id) IS DISTINCT FROM p.auth_existe)
  AND NOT EXISTS (SELECT 1 FROM ecv_auth_antes b
                   WHERE NOT EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = b.id AND md5(a::text) = b.m))
  AND NOT EXISTS (SELECT 1 FROM ecr_tardia t
                   WHERE EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = t.id) IS DISTINCT FROM NOT t.marcada)
  AND ((SELECT count(*) FROM ecr_pop) = 0) = ((SELECT count(*) FROM ecr_tardia) = 0)
  AND NOT EXISTS (SELECT 1 FROM ecr_pop p WHERE p.sessao_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.operational_impersonation_revogacao v WHERE v.sessao_id = p.sessao_id)),
  'rollback revogacao: sessoes marcadas revogadas (tardia antes e depois do rollback); rastro mantido; login independente intacto');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
