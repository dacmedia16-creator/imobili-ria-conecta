-- Suíte SQL: o rollback da 20270328170000 (t_070d6985) ABORTA e não toca em nada quando existe data de início
-- SEM prazo em meses (decisão do MAX Principal, 3ª devolução do PR #576: nunca apagar nem anular datas; a reversão
-- oficial é reverter só a tela e manter a migration). Rodar SEMPRE pelo kit, em banco descartável, nunca produção:
--   supabase/tests/run-corretor-contratos-ism-rollback-aborta.sh
-- O runner aplica v1 -> v2 -> foto da v2 -> 20270328170000 -> o ARQUIVO de rollback embutido como texto (rba_sql),
-- e esta suíte executa esse texto (EXECUTE) capturando o erro, para conferir o estado depois da recusa.
-- Dados 100% fictícios, dentro da transação desfeita. Saída: só rótulo, ok/FALHA e contagens.
--
-- TOTAL ESPERADO = 10 (lista exata em corretor-contratos-ism-rollback-aborta.catalogo.txt):
--   3 cenários x 3 (aborta P0001 com mensagem e contagem; linhas intactas por md5; regra e função da 20270328170000
--   mantidas): só "início sem meses COM percentual"; só "início sem meses SEM percentual"; os dois juntos.
--   + 1 controle: sem nenhuma linha assim, o MESMO texto volta regra e função ao estado da v2 (a recusa vem só da
--   guarda; o controle é desfeito em seguida).
-- Fixtures: X1 v2 normal (data+12 meses, 40%); X2 só 60% com prazo final; X3 início sem meses + 70% + prazo final;
--   X4 só início sem meses (sem percentual).
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.foto() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', organization_id, user_id, data_contrato, prazo_meses,
                                        percentual, prazo_final), ';' ORDER BY organization_id, user_id), ''))
           || ':' || count(*)
    FROM public.corretor_contratos $$;
CREATE FUNCTION pg_temp.regra() RETURNS text LANGUAGE sql AS $$
  SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
   WHERE c.conrelid = 'public.corretor_contratos'::regclass AND c.conname = 'corretor_contratos_data_prazo_juntos' $$;
CREATE FUNCTION pg_temp.fn() RETURNS text LANGUAGE sql AS $$
  SELECT md5(pg_get_functiondef('public.contrato_corretor_salvar(uuid,date,smallint)'::regprocedure)) $$;
-- Executa o texto do arquivo de rollback; devolve 'sem_erro' ou 'SQLSTATE|mensagem'.
CREATE FUNCTION pg_temp.tentar_rb() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE (SELECT q FROM rba_sql);
  RETURN 'sem_erro';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || '|' || SQLERRM;
END $$;

-- Estado da 20270328170000 (já aplicada pelo runner), para comparar depois de cada recusa.
CREATE TEMP TABLE rba_v3 AS SELECT pg_temp.regra() AS regra, pg_temp.fn() AS fn_salvar;

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status)
  VALUES ('d0000000-0000-4000-8000-0000000000d0', 'teste-ism-rba', 'Imobiliaria Exemplo RBA', 'ativa');
INSERT INTO auth.users (id) VALUES ('d0000000-0000-4000-8000-000000000001'), ('d0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000003'), ('d0000000-0000-4000-8000-000000000004');
INSERT INTO public.profiles (id, nome, ativo, organization_id)
  SELECT u, 'Pessoa RBA' || right(u::text, 1), true, 'd0000000-0000-4000-8000-0000000000d0'
    FROM unnest(ARRAY['d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002',
                      'd0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000004']::uuid[]) u;
SET LOCAL session_replication_role = origin;
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final) VALUES
  ('d0000000-0000-4000-8000-0000000000d0', 'd0000000-0000-4000-8000-000000000001', DATE '2026-01-10', 12, 40, NULL),
  ('d0000000-0000-4000-8000-0000000000d0', 'd0000000-0000-4000-8000-000000000002', NULL, NULL, 60, DATE '2027-08-01');

-- Cenário 1: só X3 (início sem meses COM percentual) ----------------------------------------------------------
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final)
  VALUES ('d0000000-0000-4000-8000-0000000000d0', 'd0000000-0000-4000-8000-000000000003', DATE '2026-03-01', NULL, 70,
          DATE '2027-03-01');
SELECT pg_temp.foto() AS antes \gset
SELECT pg_temp.tentar_rb() AS e \gset
SELECT pg_temp.ok(split_part(:'e', '|', 1) = 'P0001'
                  AND :'e' LIKE '%abortado: 1 contrato(s) com data de inicio sem prazo em meses. Nada foi alterado.%'
                  AND :'e' LIKE '%reverter so a tela e manter esta migration%',
                  'com percentual: rollback aborta P0001 com mensagem (1 contrato)');
SELECT pg_temp.ok(pg_temp.foto() = :'antes'
                  AND (SELECT data_contrato = DATE '2026-03-01' AND prazo_meses IS NULL AND percentual = 70
                              AND prazo_final = DATE '2027-03-01'
                         FROM public.corretor_contratos WHERE user_id = 'd0000000-0000-4000-8000-000000000003'),
                  'com percentual: linhas intactas (data, percentual, prazo final)');
SELECT pg_temp.ok(pg_temp.regra() = (SELECT regra FROM rba_v3) AND pg_temp.fn() = (SELECT fn_salvar FROM rba_v3),
                  'com percentual: regra e funcao da 20270328170000 mantidas');

-- Cenário 2: só X4 (início sem meses SEM percentual) ----------------------------------------------------------
DELETE FROM public.corretor_contratos WHERE user_id = 'd0000000-0000-4000-8000-000000000003';
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato)
  VALUES ('d0000000-0000-4000-8000-0000000000d0', 'd0000000-0000-4000-8000-000000000004', DATE '2026-02-02');
SELECT pg_temp.foto() AS antes \gset
SELECT pg_temp.tentar_rb() AS e \gset
SELECT pg_temp.ok(split_part(:'e', '|', 1) = 'P0001'
                  AND :'e' LIKE '%abortado: 1 contrato(s) com data de inicio sem prazo em meses. Nada foi alterado.%',
                  'sem percentual: rollback aborta P0001 com mensagem (1 contrato)');
SELECT pg_temp.ok(pg_temp.foto() = :'antes'
                  AND (SELECT data_contrato = DATE '2026-02-02' AND prazo_meses IS NULL AND percentual IS NULL
                         FROM public.corretor_contratos WHERE user_id = 'd0000000-0000-4000-8000-000000000004'),
                  'sem percentual: linha intacta (nao apagada, data mantida)');
SELECT pg_temp.ok(pg_temp.regra() = (SELECT regra FROM rba_v3) AND pg_temp.fn() = (SELECT fn_salvar FROM rba_v3),
                  'sem percentual: regra e funcao da 20270328170000 mantidas');

-- Cenário 3: X3 e X4 juntos ------------------------------------------------------------------------------------
INSERT INTO public.corretor_contratos (organization_id, user_id, data_contrato, prazo_meses, percentual, prazo_final)
  VALUES ('d0000000-0000-4000-8000-0000000000d0', 'd0000000-0000-4000-8000-000000000003', DATE '2026-03-01', NULL, 70,
          DATE '2027-03-01');
SELECT pg_temp.foto() AS antes \gset
SELECT pg_temp.tentar_rb() AS e \gset
SELECT pg_temp.ok(split_part(:'e', '|', 1) = 'P0001'
                  AND :'e' LIKE '%abortado: 2 contrato(s) com data de inicio sem prazo em meses. Nada foi alterado.%',
                  'os dois: rollback aborta P0001 com mensagem (2 contratos)');
SELECT pg_temp.ok(pg_temp.foto() = :'antes'
                  AND (SELECT count(*) FROM public.corretor_contratos
                        WHERE data_contrato IS NOT NULL AND prazo_meses IS NULL) = 2,
                  'os dois: linhas intactas (4 contratos, 2 sem meses)');
SELECT pg_temp.ok(pg_temp.regra() = (SELECT regra FROM rba_v3) AND pg_temp.fn() = (SELECT fn_salvar FROM rba_v3),
                  'os dois: regra e funcao da 20270328170000 mantidas');

-- Controle: sem nenhuma linha sem meses, o mesmo texto volta à v2. Feito num bloco desfeito de propósito
-- (RAISE no fim), para não perder as linhas do ensaio; o resultado sai pela variável do bloco.
CREATE TEMP TABLE rba_ctrl(res text);
DO $$
DECLARE _e text; _regra text; _fn text;
BEGIN
  BEGIN
    DELETE FROM public.corretor_contratos WHERE data_contrato IS NOT NULL AND prazo_meses IS NULL;
    _e := pg_temp.tentar_rb();
    _regra := pg_temp.regra();
    _fn := pg_temp.fn();
    RAISE EXCEPTION 'desfazer controle' USING ERRCODE = 'P0002';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL;
  END;
  INSERT INTO rba_ctrl VALUES (CASE WHEN _e = 'sem_erro'
                                     AND _regra = (SELECT regra FROM rba_v2)
                                     AND _fn = (SELECT fn_salvar FROM rba_v2) THEN 'ok' ELSE 'falha' END);
END $$;
SELECT pg_temp.ok((SELECT res FROM rba_ctrl) = 'ok'
                  AND pg_temp.foto() = :'antes'
                  AND pg_temp.regra() = (SELECT regra FROM rba_v3) AND pg_temp.fn() = (SELECT fn_salvar FROM rba_v3),
                  'controle: sem inicio sem meses o rollback volta regra e funcao da v2');

-- Resultado ------------------------------------------------------------------------------------------------
SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
