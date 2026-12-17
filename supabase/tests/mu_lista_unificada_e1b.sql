-- Suíte da E1b (t_311a2e3c): leitura de `sales` por imobiliária. Só dados fictícios (@example.test), nunca imprime linha de tabela.
-- Rodar SEMPRE pelo runner-sql.sh, arquivos NESTA ordem: mu_lista_unificada_e1b_montagem.sql, a migration E1a, a migration E1b
-- e esta suíte; total 25 (catálogo mu_lista_unificada_e1b.catalogo.txt).
-- A montagem tira a foto "antes" (política antiga) com as funções pg_temp; esta suíte compara com o "depois".
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text) TO authenticated, anon;

-- ---------- Equivalência (chave desligada para todos): ids depois = ids antes ----------
SELECT pg_temp.ok(
  (SELECT count(*) FROM eq_antes) = 14
  AND NOT EXISTS (SELECT 1 FROM eq_antes a WHERE pg_temp.ids(a.k) IS DISTINCT FROM a.l),
  'equivalência: quem tem 1 imobiliária vê o mesmo conjunto de antes');

-- ---------- P (corretor em A, jurídico em B) com a chave DESLIGADA: só a imobiliária da sessão ----------
SELECT pg_temp.ok(pg_temp.ids('P') = ARRAY['A1'], 'P desligada ctx A só A1');
INSERT INTO public.user_org_last_used (user_id, organization_id) VALUES (pg_temp.u('P'), pg_temp.o('B'));
SELECT pg_temp.ok(pg_temp.ids('P') = ARRAY['B1'], 'P desligada ctx B só B1');
DELETE FROM public.user_org_last_used WHERE user_id = pg_temp.u('P');

-- ---------- Liga a chave de P e Q (insert direto: a E1b não depende da função de ligar) ----------
INSERT INTO public.mu_lista_unificada (user_id, ligada, ligado_por) VALUES
  (pg_temp.u('P'), true, pg_temp.u('P')), (pg_temp.u('Q'), true, pg_temp.u('P'));

SELECT pg_temp.ok('A1' = ANY (pg_temp.ids('P')), 'P ligada vê A1');
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('P')), 'P ligada vê B1 (jurídico em B)');
SELECT pg_temp.ok(NOT ('A2' = ANY (pg_temp.ids('P'))), 'P ligada não vê A2');
SELECT pg_temp.ok(NOT ('B2' = ANY (pg_temp.ids('P'))), 'P ligada não vê B2 (rascunho)');
SELECT pg_temp.ok(NOT ('C1' = ANY (pg_temp.ids('P'))), 'P ligada não vê C1');

-- ---------- Q (admin em A, corretor em B): papel de A não vale em B ----------
SELECT pg_temp.ok('A2' = ANY (pg_temp.ids('Q')), 'Q admin em A vê A2');
SELECT pg_temp.ok(NOT ('B1' = ANY (pg_temp.ids('Q'))) AND 'B3' = ANY (pg_temp.ids('Q')), 'Q não vê B1 (admin de A não vale em B)');

-- ---------- Escrita continua só na imobiliária da sessão (P ligada, ctx A) ----------
CREATE TEMP TABLE esc (n int, e text);
GRANT ALL ON esc TO authenticated;
SELECT pg_temp.as_user(pg_temp.u('P'));
DO $$ DECLARE c int; BEGIN
  UPDATE public.sales SET status = 'arquivada' WHERE id = pg_temp.s('B1');
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO esc VALUES (c, NULL);
EXCEPTION WHEN others THEN INSERT INTO esc VALUES (-1, SQLSTATE);
END $$;
INSERT INTO esc SELECT -2, pg_temp.err(format('INSERT INTO public.sales (corretor_id, status, organization_id) VALUES (%L, ''rascunho'', %L)',
  pg_temp.u('P'), pg_temp.o('B')));
RESET ROLE;
SELECT pg_temp.ok(((SELECT count(*) FROM esc WHERE n = 0) = 1 OR (SELECT count(*) FROM esc WHERE n = -1 AND e = '42501') = 1)
  AND (SELECT status::text FROM public.sales WHERE id = pg_temp.s('B1')) = 'enviada_juridico',
  'escrita: P ligada ctx A não atualiza B1');
-- O gatilho trg_00_org (inalterado) grava a venda nova na imobiliária da sessão (A); nunca em B. Erro, se houver, só 42501.
SELECT pg_temp.ok(coalesce((SELECT e FROM esc WHERE n = -2), '42501') = '42501'
  AND (SELECT count(*) FROM public.sales WHERE organization_id = pg_temp.o('B')) = 3
  AND (SELECT count(*) FROM public.sales WHERE organization_id = pg_temp.o('A')) = 2 + (SELECT count(*) FROM esc WHERE n = -2 AND e IS NULL),
  'escrita: P ligada ctx A não insere em B');

-- ---------- Papéis em B (cada um na sua imobiliária, chave desligada: regra de hoje) ----------
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('badm')), 'B admin vê B1');
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('bfin')), 'B financeiro vê B1');
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('bges')), 'B gestor da equipe vê B1');
SELECT pg_temp.ok(NOT ('B1' = ANY (pg_temp.ids('bges2'))), 'B gestor de outra equipe não vê B1');
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('btl')), 'B TL da equipe vê B1');
SELECT pg_temp.ok(NOT ('B1' = ANY (pg_temp.ids('btl2'))), 'B TL fora da equipe não vê B1');
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('bcor')), 'B corretor dono vê B1');
SELECT pg_temp.ok(NOT ('B1' = ANY (pg_temp.ids('bcor2'))), 'B corretor não dono não vê B1');
SELECT pg_temp.ok('B1' = ANY (pg_temp.ids('bjur')), 'B juridico vê B1 (status jurídico)');
SELECT pg_temp.ok(NOT ('B2' = ANY (pg_temp.ids('bjur'))), 'B juridico não vê B2 (rascunho)');

-- ---------- Outra imobiliária e sem login ----------
SELECT pg_temp.ok(NOT ('A1' = ANY (pg_temp.ids('cadm'))) AND NOT ('B1' = ANY (pg_temp.ids('cadm'))) AND 'C1' = ANY (pg_temp.ids('cadm')),
  'C admin não vê A1/B1');
CREATE TEMP TABLE anon_r (n int, e text);
GRANT ALL ON anon_r TO anon;
SELECT pg_temp.as_anon();
DO $$ BEGIN
  INSERT INTO anon_r SELECT count(*)::int, NULL FROM public.sales;
EXCEPTION WHEN others THEN INSERT INTO anon_r VALUES (-1, SQLSTATE);
END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM anon_r WHERE n = 0 OR e = '42501') = 1, 'sem login não vê nada');

-- ---------- Revoke: remover o vínculo de P em B corta na consulta seguinte, sem novo login ----------
UPDATE public.organization_members SET ativo = false WHERE user_id = pg_temp.u('P') AND organization_id = pg_temp.o('B');
SELECT pg_temp.ok(NOT ('B1' = ANY (pg_temp.ids('P'))) AND 'A1' = ANY (pg_temp.ids('P')), 'P após revoke B não vê B1');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
