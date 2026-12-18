-- Suíte t_0ee44044 (kit v3). Roda SÓ pelo runner-sql.sh, depois de: setup, rollback (= texto de produção), acl-base,
-- migration, sonda-migration, rollback, sonda-rollback, migration, sonda-reaplicada. Só dados fictícios; só rótulo/ok/contagem.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

-- Matriz de permissão: nenhuma das 3 funções é chamável por anon (sem login) nem por authenticated (qualquer
-- imobiliária) em nenhum estado: antes, depois da migration, depois do rollback e reaplicada.
DO $$ DECLARE _e text; BEGIN
  FOREACH _e IN ARRAY ARRAY['antes', 'migration', 'rollback', 'reaplicada'] LOOP
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM acl_estado WHERE estado = _e AND anon_exec)
      AND (SELECT count(*) FROM acl_estado WHERE estado = _e) = 3, 'acl ' || _e || ': anon sem execução nas 3 funções');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM acl_estado WHERE estado = _e AND auth_exec)
      AND (SELECT count(*) FROM acl_estado WHERE estado = _e) = 3, 'acl ' || _e || ': authenticated sem execução nas 3 funções');
  END LOOP;
END $$;
-- Chamada direta de verdade (efeito): o erro é 42501.
CREATE TEMP TABLE chamadas(papel text, sqlstates text[]);
GRANT ALL ON chamadas TO PUBLIC;
SET ROLE anon;
INSERT INTO chamadas SELECT 'anon', ARRAY[public.kit_err('SELECT public.locacao_contrato_chaves()'),
  public.kit_err('SELECT public.locacao_contrato_valor_ok(''inicio'', ''2027-01-01'')'),
  public.kit_err('SELECT public.locacao_contrato_faltando(ROW(2, ''caucao'', NULL, NULL, false)::public.locacoes)')];
RESET ROLE;
SET ROLE authenticated;
INSERT INTO chamadas SELECT 'auth', ARRAY[public.kit_err('SELECT public.locacao_contrato_chaves()'),
  public.kit_err('SELECT public.locacao_contrato_valor_ok(''inicio'', ''2027-01-01'')'),
  public.kit_err('SELECT public.locacao_contrato_faltando(ROW(2, ''caucao'', NULL, NULL, false)::public.locacoes)')];
RESET ROLE;
SELECT pg_temp.ok((SELECT sqlstates FROM chamadas WHERE papel = 'anon') = ARRAY['42501', '42501', '42501'],
  'sem login: chamada direta à função barrada (42501)');
SELECT pg_temp.ok((SELECT sqlstates FROM chamadas WHERE papel = 'auth') = ARRAY['42501', '42501', '42501'],
  'outra imobiliária (logado): chamada direta à função barrada (42501)');

SELECT pg_temp.ok((SELECT NOT tem_isencao FROM rb), 'rollback: isenção deixa de ser chave');
SELECT pg_temp.ok((SELECT cobra_inicio FROM rb), 'rollback: faltando volta a cobrar início');

SELECT pg_temp.ok('isencao_multa_meses' = ANY (public.locacao_contrato_chaves()), 'isencao é chave válida');
SELECT pg_temp.ok('inicio' = ANY (public.locacao_contrato_chaves()), 'chaves: inicio continua válida (dado salvo preservado)');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('isencao_multa_meses', '12'), 'isencao 12 vale');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('isencao_multa_meses', '6'), 'isencao 6 vale');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('isencao_multa_meses', ''), 'isencao vazio vale (sem cláusula)');
SELECT pg_temp.ok(NOT public.locacao_contrato_valor_ok('isencao_multa_meses', 'doze'), 'isencao texto barrada');
SELECT pg_temp.ok(NOT public.locacao_contrato_valor_ok('isencao_multa_meses', '1234'), 'isencao 4 dígitos barrada');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('dia_vencimento', '28') AND NOT public.locacao_contrato_valor_ok('dia_vencimento', '29')
  AND NOT public.locacao_contrato_valor_ok('dia_vencimento', '0'), 'vencimento 28 vale; 29 e 0 barrados');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('inicio', '2027-01-01'), 'inicio data válida continua aceita');
SELECT pg_temp.ok(NOT ('início do contrato' = ANY (public.locacao_contrato_faltando(l))), 'faltando (exige contrato) NÃO cobra início')
  FROM public.locacoes l WHERE id = 1;
SELECT pg_temp.ok('prazo (meses)' = ANY (public.locacao_contrato_faltando(l)) AND 'dia de vencimento' = ANY (public.locacao_contrato_faltando(l)),
  'faltando (exige contrato) ainda cobra prazo e vencimento') FROM public.locacoes l WHERE id = 1;
SELECT pg_temp.ok(public.locacao_contrato_faltando(l) = ARRAY['prazo (meses)', 'dia de vencimento', 'moradores'],
  'faltando (caução) igual a antes: prazo, vencimento, moradores') FROM public.locacoes l WHERE id = 2;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.locacoes l, unnest(public.locacao_contrato_faltando(l)) f WHERE f ~* 'isen'),
  'isencao nunca é falta (opcional)');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
