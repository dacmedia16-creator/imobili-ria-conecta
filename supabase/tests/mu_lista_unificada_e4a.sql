-- Suíte da E4a (t_f3f0d643): leitura de `notifications` por imobiliária da chave única. Só dados fictícios (@example.test),
-- nunca imprime linha de tabela. Rodar SEMPRE pelo runner-sql.sh, arquivos NESTA ordem: mu_lista_unificada_e4a_montagem.sql,
-- a migration E1a, a migration E4a e esta suíte; total 21 (catálogo mu_lista_unificada_e4a.catalogo.txt).
-- Avisos: PA/PB = de P na imobiliária A/B; QA/QB = de Q; a2A, bcB, soloA, ccC = de outras pessoas.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text) TO authenticated, anon;

-- ---------- Equivalência (chave desligada para todos): ids depois = ids antes ----------
SELECT pg_temp.ok(
  (SELECT count(*) FROM eq_antes) = 8
  AND NOT EXISTS (SELECT 1 FROM eq_antes a WHERE pg_temp.ids(a.k) IS DISTINCT FROM a.l),
  'equivalência: quem tem 1 imobiliária vê o mesmo conjunto de antes');

-- ---------- Catálogo: 4 restritivas, antiga removida, permissivas intactas, mesma chave (sem tabela nova) ----------
SELECT pg_temp.ok(
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND permissive = 'RESTRICTIVE'
     AND policyname IN ('org_isolation_select','org_isolation_insert','org_isolation_update','org_isolation_delete')) = 4
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'org_isolation')
  AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications'
         AND policyname IN ('notif_self','notif_insert','notif_update_self')) = 3
  AND (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'org_isolation_select')
        LIKE '%mu_orgs_visiveis%'
  AND (SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'mu\_lista\_unificada%') = 2,
  'catálogo: 4 restritivas, notif_* intactas, mesma chave da lista (sem 2ª chave)');

-- ---------- P (corretor em A e em B) com a chave DESLIGADA: só a imobiliária da sessão ----------
SELECT pg_temp.ok(pg_temp.ids('P') = ARRAY['PA'], 'P desligada ctx A só PA');
INSERT INTO public.user_org_last_used (user_id, organization_id) VALUES (pg_temp.u('P'), pg_temp.o('B'));
SELECT pg_temp.ok(pg_temp.ids('P') = ARRAY['PB'], 'P desligada ctx B só PB');
DELETE FROM public.user_org_last_used WHERE user_id = pg_temp.u('P');

-- ---------- Liga a chave de P, Q e solo (insert direto: a E4a não depende da função de ligar) ----------
INSERT INTO public.mu_lista_unificada (user_id, ligada, ligado_por) VALUES
  (pg_temp.u('P'), true, pg_temp.u('P')), (pg_temp.u('Q'), true, pg_temp.u('P')), (pg_temp.u('solo'), true, pg_temp.u('P')),
  (pg_temp.u('sp'), true, pg_temp.u('P'));

SELECT pg_temp.ok('PA' = ANY (pg_temp.ids('P')), 'P ligada vê o próprio aviso em A');
SELECT pg_temp.ok('PB' = ANY (pg_temp.ids('P')), 'P ligada vê o próprio aviso em B');
SELECT pg_temp.ok(NOT ('QA' = ANY (pg_temp.ids('P'))) AND NOT ('QB' = ANY (pg_temp.ids('P'))), 'P ligada não vê aviso de Q (nem em A nem em B)');
SELECT pg_temp.ok(NOT ('a2A' = ANY (pg_temp.ids('P'))) AND NOT ('bcB' = ANY (pg_temp.ids('P'))), 'P ligada não vê aviso de outra pessoa (a2, bcor)');
SELECT pg_temp.ok(NOT ('ccC' = ANY (pg_temp.ids('P'))), 'P ligada não vê aviso da imobiliária C');
SELECT pg_temp.ok(pg_temp.ids('Q') = ARRAY['QA','QB'], 'Q ligada vê só os próprios avisos, em A e em B');
SELECT pg_temp.ok(NOT ('PA' = ANY (pg_temp.ids('Q'))) AND NOT ('PB' = ANY (pg_temp.ids('Q'))), 'Q admin em A não vê aviso de P');
SELECT pg_temp.ok(pg_temp.ids('solo') = ARRAY['soloA'] AND pg_temp.ids('sp') = ARRAY['spA'],
  'chave ligada com 1 só imobiliária: só a da sessão; vínculo em B sem papel em B = nada de B (spB não aparece)');

-- ---------- Escrita continua só na imobiliária da sessão (P ligada, ctx A) ----------
CREATE TEMP TABLE esc (n int, e text);
GRANT ALL ON esc TO authenticated;
SELECT pg_temp.as_user(pg_temp.u('P'));
DO $$ DECLARE c int; BEGIN
  UPDATE public.notifications SET lida = true WHERE id = pg_temp.n('PB');
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO esc VALUES (1, c::text);
EXCEPTION WHEN others THEN INSERT INTO esc VALUES (1, 'E' || SQLSTATE);
END $$;
DO $$ DECLARE c int; BEGIN
  DELETE FROM public.notifications WHERE id = pg_temp.n('PB');
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO esc VALUES (2, c::text);
EXCEPTION WHEN others THEN INSERT INTO esc VALUES (2, 'E' || SQLSTATE);
END $$;
INSERT INTO esc SELECT 3, pg_temp.err(format('INSERT INTO public.notifications (user_id, tipo, titulo, organization_id) VALUES (%L, ''teste'', ''novo B'', %L)',
  pg_temp.u('P'), pg_temp.o('B')));
DO $$ DECLARE c int; BEGIN
  UPDATE public.notifications SET lida = true WHERE id = pg_temp.n('PA');
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO esc VALUES (4, c::text);
EXCEPTION WHEN others THEN INSERT INTO esc VALUES (4, 'E' || SQLSTATE);
END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT e FROM esc WHERE n = 1) IN ('0', 'E42501')
  AND NOT (SELECT lida FROM public.notifications WHERE id = pg_temp.n('PB')), 'escrita: P ligada ctx A não atualiza PB');
SELECT pg_temp.ok((SELECT e FROM esc WHERE n = 2) IN ('0', 'E42501')
  AND EXISTS (SELECT 1 FROM public.notifications WHERE id = pg_temp.n('PB')), 'escrita: P ligada ctx A não apaga PB');
-- O gatilho de organização (se houver) grava na imobiliária da sessão (A); nunca em B. Erro, se houver, só 42501.
SELECT pg_temp.ok(coalesce((SELECT e FROM esc WHERE n = 3), '42501') = '42501'
  AND (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.u('P') AND organization_id = pg_temp.o('B')) = 1,
  'escrita: P ligada ctx A não insere em B');
SELECT pg_temp.ok((SELECT e FROM esc WHERE n = 4) = '1'
  AND (SELECT lida FROM public.notifications WHERE id = pg_temp.n('PA')), 'escrita: P ligada ainda marca como lido o aviso da sessão');

-- ---------- Outra imobiliária e sem login ----------
SELECT pg_temp.ok(pg_temp.ids('cadm') = ARRAY[]::text[] AND pg_temp.ids('ccor') = ARRAY['ccC'], 'C admin não vê A/B; C corretor vê só o seu');
CREATE TEMP TABLE anon_r (n int, e text);
GRANT ALL ON anon_r TO anon;
SELECT pg_temp.as_anon();
DO $$ BEGIN
  INSERT INTO anon_r SELECT count(*)::int, NULL FROM public.notifications;
EXCEPTION WHEN others THEN INSERT INTO anon_r VALUES (-1, SQLSTATE);
END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM anon_r WHERE n = 0 OR e = '42501') = 1, 'sem login não vê nada');

-- ---------- Uma chave só: desligar corta lista e sininho juntos; religar volta; revoke corta na consulta seguinte ----------
UPDATE public.mu_lista_unificada SET ligada = false WHERE user_id = pg_temp.u('P');
SELECT pg_temp.ok(pg_temp.ids('P') = ARRAY['PA'], 'chave desligada: P volta a só PA (sininho junto com a lista)');
UPDATE public.mu_lista_unificada SET ligada = true WHERE user_id = pg_temp.u('P');
SELECT pg_temp.ok(pg_temp.ids('P') = ARRAY['PA','PB'], 'chave religada: P vê PA e PB de novo');
UPDATE public.organization_members SET ativo = false WHERE user_id = pg_temp.u('P') AND organization_id = pg_temp.o('B');
SELECT pg_temp.ok(NOT ('PB' = ANY (pg_temp.ids('P'))) AND 'PA' = ANY (pg_temp.ids('P')), 'P após revoke B não vê PB');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
