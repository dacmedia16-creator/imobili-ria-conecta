-- Prova do rollback da F2b (t_aa17eb0f), parte 2: depois de aplicar a 20270413120000 (e, com população,
-- usar as RPCs) e o rollback, o estado é IGUAL ao fotografado em entrar_como_vinculo_estado_antes.sql.
-- Fingerprints (md5 de pg_get_functiondef) de TODAS as funções da F1/F2 + hook + user_org/is_lead_of iguais.
-- Com população: o vínculo F2b que estava ATIVO termina 'ended' e a sessão Auth dele não existe mais (o
-- refresh "como" morre); as demais linhas ficam no estado em que estavam; reserva cancelada mantém a sessão
-- emitida (é do servidor), e o login normal independente do mesmo corretor e as sessões Auth que já
-- existiam antes (legado/plataforma) ficam intactos. Saída só ok/FALHA. TOTAL = 4.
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
  AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                    AND proname IN ('impersonation_reservar', 'impersonation_vincular', 'impersonation_cancelar_reserva',
                                    'impersonation_retorno_consumir', 'impersonation_retorno_hash')),
  'rollback F2b: tabela de provas e RPCs novas removidas');
SELECT pg_temp.ok(
  -- só as linhas da população existem além das do antes, cada uma no estado final esperado
  (SELECT count(*) FROM public.operational_impersonation_sessions s
    WHERE NOT (s.id = ANY ((SELECT sessoes FROM ecv_corte)::uuid[])))
    = (SELECT count(*) FROM ecv_pop WHERE sessao_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM ecv_pop p WHERE p.sessao_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.operational_impersonation_sessions s
         WHERE s.id = p.sessao_id AND s.status = p.status_final
           AND (p.status_final NOT IN ('ended', 'failed') OR s.ended_at IS NOT NULL)))
  -- sessão Auth de cada linha: revogada (vínculo encerrado) ou preservada, como esperado
  AND NOT EXISTS (SELECT 1 FROM ecv_pop p WHERE p.auth_id IS NOT NULL
                   AND EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = p.auth_id) IS DISTINCT FROM p.auth_existe)
  -- sessões Auth que já existiam antes: todas iguais (linha inteira)
  AND NOT EXISTS (SELECT 1 FROM ecv_auth_antes b
                   WHERE NOT EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = b.id AND md5(a::text) = b.m))
  -- nenhum vínculo aberto sobra (pending/active com sid criado depois do antes)
  AND NOT EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s
                   WHERE NOT (s.id = ANY ((SELECT sessoes FROM ecv_corte)::uuid[]))
                     AND s.status IN ('pending', 'active') AND s.auth_session_id IS NOT NULL),
  'rollback F2b: vinculos F2b abertos encerrados e sessao Auth deles revogada; demais linhas, login independente e sessoes Auth anteriores intactos');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
