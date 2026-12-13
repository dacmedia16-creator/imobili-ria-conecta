-- Suíte: Ações de divulgação (migration 20270425120000, cartão t_e807de10, F1 da spec t_68259b16 §8).
-- Rode SÓ por supabase/tests/run-acoes-divulgacao.sh (runner-sql.sh v3 do kit, transação desfeita, banco descartável).
-- Ordem: acoes-divulgacao.montagem.sql -> migration -> esta suíte. O rollback e a reaplicação da migration são
-- executados AQUI a partir dos ARQUIVOS REAIS (variáveis psql rb64/mig64 = base64 do arquivo, postas pelo wrapper).
-- TOTAL esperado = 25 = 6 papéis (R, G, A, O, X, S) × 2 ações (inserir tipo novo; ler) + 10 regras + 3 de rollback.
-- Só imprime rótulo, ok/FALHA e contagem. Dados fictícios (montagem).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true),
         set_config('role', 'authenticated', true) $$;
-- Sem login REAL: papel anon (como o PostgREST faz com a chave pública sem JWT de usuário), sem sub.
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true),
         set_config('request.jwt.claim.sub', '', true),
         set_config('role', 'anon', true) $$;
-- ACL representativa de anon/PUBLIC: nenhum privilégio de tabela (conferido como dono, antes de logar).
CREATE FUNCTION pg_temp.anon_sem_acl() RETURNS boolean LANGUAGE sql AS $$
  SELECT NOT has_table_privilege('anon', 'public.listing_paid_traffic_entries', 'SELECT')
     AND NOT has_table_privilege('anon', 'public.listing_paid_traffic_entries', 'INSERT')
     AND NOT has_table_privilege('anon', 'public.listing_paid_traffic_entries', 'UPDATE')
     AND NOT has_table_privilege('anon', 'public.listing_paid_traffic_entries', 'DELETE')
     AND has_table_privilege('authenticated', 'public.listing_paid_traffic_entries', 'SELECT')
     AND has_table_privilege('authenticated', 'public.listing_paid_traffic_entries', 'INSERT')
     AND NOT EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
                      WHERE c.oid = 'public.listing_paid_traffic_entries'::regclass AND a.grantee = 0) $$;
-- INSERT como o usuário corrente (organization_id explícito = imobiliária A); devolve só o SQLSTATE ou NULL.
CREATE FUNCTION pg_temp.ins(_org uuid, _canal text, _qual text, _obs text, _qtd int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.err(format(
    'INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, canal, canal_descricao, observacao,
       inicio, fim, visualizacoes, contatos) VALUES (%L, %L, %L, %L, %L, %L, %L, %s, 1)',
    _org, '999000001-1', _canal, _qual, _obs, '2026-12-01', '2026-12-07', _qtd)) $$;
-- Contagem real (sem RLS: a suíte roda como dono até o as_user) das linhas da imobiliária A.
CREATE FUNCTION pg_temp.total_a() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.listing_paid_traffic_entries WHERE organization_id = 'a2000000-0000-4000-8000-0000000000a0' $$;
-- Papel REAL da fixture em user_roles. Chamado SEMPRE antes do as_user (como dono, sem RLS) e guardado em variável.
CREATE FUNCTION pg_temp.papel(_uid uuid, _role text, _org uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _uid AND role::text = _role AND organization_id = _org) $$;
-- Corpo de um arquivo de migration/rollback sem as linhas BEGIN;/COMMIT; (exatamente 1 de cada).
CREATE FUNCTION pg_temp.corpo(_b64 text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE t text := convert_from(decode(_b64, 'base64'), 'UTF8');
BEGIN
  IF (SELECT count(*) FROM regexp_matches(t, '^\s*BEGIN\s*;\s*$', 'gn')) <> 1
     OR (SELECT count(*) FROM regexp_matches(t, '^\s*COMMIT\s*;\s*$', 'gn')) <> 1
     OR (SELECT count(*) FROM regexp_matches(t, '^\s*(ROLLBACK|START TRANSACTION|END)\s*;\s*$', 'gni')) <> 0 THEN
    RETURN NULL;   -- arquivo fora do formato: o teste que o usa falha (err(NULL) não roda nada e ok(...) dá FALHA)
  END IF;
  RETURN regexp_replace(t, '^\s*(BEGIN|COMMIT)\s*;\s*$', '', 'gn');
END $$;
GRANT ALL ON r TO anon;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text),
  pg_temp.ins(uuid, text, text, text, int) TO authenticated, anon;

\set org_a 'a2000000-0000-4000-8000-0000000000a0'
\set org_b 'b2000000-0000-4000-8000-0000000000b0'
\set adm 'a2000000-0000-4000-8000-000000000001'
\set ges 'a2000000-0000-4000-8000-000000000002'
\set cor 'a2000000-0000-4000-8000-000000000003'
\set out 'a2000000-0000-4000-8000-000000000004'
\set xb 'b2000000-0000-4000-8000-000000000001'
INSERT INTO fp_ref VALUES ('pos_migration', pg_temp.fp());
SELECT pg_temp.total_a() AS a0 \gset

-- ===== Matriz §6 — inserir tipo novo (6). Positivo: sem erro E +1 linha. Negativo: SQLSTATE 42501 E contagem igual.
-- Papel real de cada fixture (user_roles), lido como dono ANTES de logar e guardado em variável.
SELECT pg_temp.papel(:'cor', 'corretor', :'org_a') AND NOT pg_temp.papel(:'cor', 'admin', :'org_a') AS p_r,
       pg_temp.papel(:'ges', 'gestor', :'org_a') AND NOT pg_temp.papel(:'ges', 'admin', :'org_a')
         AND public.is_lead_of(:'ges', :'cor') AS p_g,
       pg_temp.papel(:'adm', 'admin', :'org_a') AS p_a,
       pg_temp.papel(:'out', 'corretor', :'org_a') AND NOT pg_temp.papel(:'out', 'admin', :'org_a')
         AND NOT pg_temp.papel(:'out', 'gestor', :'org_a') AS p_o,
       pg_temp.papel(:'xb', 'admin', :'org_b')
         AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = :'xb' AND organization_id = :'org_a')
         AND NOT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = :'xb' AND organization_id = :'org_a') AS p_x \gset

SELECT pg_temp.as_user(:'cor');
SELECT pg_temp.ok(:'p_r'::boolean
  AND pg_temp.ins(:'org_a', 'panfletagem', NULL, 'nota interna R', 500) IS NULL, 'inserir tipo novo: R corretor responsável');
RESET ROLE;
UPDATE r SET ok = ok AND pg_temp.total_a() = :a0 + 1 WHERE msg = 'inserir tipo novo: R corretor responsável';

SELECT pg_temp.as_user(:'ges');
SELECT pg_temp.ok(:'p_g'::boolean
  AND pg_temp.ins(:'org_a', 'plantao', NULL, NULL, 12) IS NULL, 'inserir tipo novo: G gestor/TL do R');
RESET ROLE;
UPDATE r SET ok = ok AND pg_temp.total_a() = :a0 + 2 WHERE msg = 'inserir tipo novo: G gestor/TL do R';

SELECT pg_temp.as_user(:'adm');
SELECT pg_temp.ok(:'p_a'::boolean
  AND pg_temp.ins(:'org_a', 'outro', 'Feirão do bairro', NULL, 80) IS NULL, 'inserir tipo novo: A admin da imobiliária');
RESET ROLE;
UPDATE r SET ok = ok AND pg_temp.total_a() = :a0 + 3 WHERE msg = 'inserir tipo novo: A admin da imobiliária';

SELECT pg_temp.as_user(:'out');
SELECT pg_temp.ok(:'p_o'::boolean
  AND pg_temp.ins(:'org_a', 'rede', NULL, NULL, 40) = '42501', 'inserir tipo novo: O outro corretor (nega)');
RESET ROLE;
UPDATE r SET ok = ok AND pg_temp.total_a() = :a0 + 3 WHERE msg = 'inserir tipo novo: O outro corretor (nega)';

SELECT pg_temp.as_user(:'xb');
SELECT pg_temp.ok(:'p_x'::boolean
  AND pg_temp.ins(:'org_a', 'placa', NULL, NULL, 0) = '42501', 'inserir tipo novo: X outra imobiliária (nega)');
RESET ROLE;
UPDATE r SET ok = ok AND pg_temp.total_a() = :a0 + 3 WHERE msg = 'inserir tipo novo: X outra imobiliária (nega)';

SELECT pg_temp.anon_sem_acl() AS p_s \gset
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(:'p_s'::boolean AND current_user = 'anon' AND auth.uid() IS NULL
  AND pg_temp.ins(:'org_a', 'placa', NULL, NULL, 0) = '42501'
  AND pg_temp.ins(:'org_a', 'meta', NULL, 'nota anon', 1) = '42501'
  AND pg_temp.err('UPDATE public.listing_paid_traffic_entries SET observacao = ''anon''') = '42501',
  'inserir tipo novo: S sem login (nega)');
RESET ROLE;
UPDATE r SET ok = ok AND pg_temp.total_a() = :a0 + 3 WHERE msg = 'inserir tipo novo: S sem login (nega)';
SELECT pg_temp.total_a() AS a1 \gset

-- ===== Matriz §6 — ler (6). R/G/A: vê TODAS as linhas da A (3 antigas + 3 novas), as colunas novas e nada da B.
-- O/X/S: 0 linhas da A. Controle de X: enxerga a própria linha da B (a leitura funciona, só não atravessa).
SELECT pg_temp.as_user(:'cor');
SELECT pg_temp.ok(pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries') = :a1
  AND pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries WHERE canal_descricao IS NOT NULL OR observacao IS NOT NULL') = 2,
  'ler: R corretor responsável');
RESET ROLE;
SELECT pg_temp.as_user(:'ges');
SELECT pg_temp.ok(pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries') = :a1
  AND pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries WHERE canal_descricao IS NOT NULL OR observacao IS NOT NULL') = 2,
  'ler: G gestor/TL do R');
RESET ROLE;
SELECT pg_temp.as_user(:'adm');
SELECT pg_temp.ok(pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries') = :a1
  AND pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries WHERE canal_descricao IS NOT NULL OR observacao IS NOT NULL') = 2,
  'ler: A admin da imobiliária');
RESET ROLE;
SELECT pg_temp.as_user(:'out');
SELECT pg_temp.ok(pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries') = 0, 'ler: O outro corretor (não vê)');
RESET ROLE;
SELECT pg_temp.as_user(:'xb');
SELECT pg_temp.ok(pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries WHERE organization_id = ''' || :'org_a' || '''') = 0
  AND pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries') = 1, 'ler: X outra imobiliária (não vê)');
RESET ROLE;
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(:'p_s'::boolean AND current_user = 'anon'
  AND pg_temp.err('SELECT count(*) FROM public.listing_paid_traffic_entries') = '42501'
  AND pg_temp.err('SELECT observacao, canal_descricao FROM public.listing_paid_traffic_entries') = '42501',
  'ler: S sem login (não vê)');
RESET ROLE;
-- Nenhuma escrita do anon: observação/qual continuam só nas 2 linhas gravadas por R/A (como dono, sem RLS).
UPDATE r SET ok = ok AND (SELECT count(*) FROM public.listing_paid_traffic_entries
                           WHERE observacao IS NOT NULL OR canal_descricao IS NOT NULL) = 2
                     AND NOT EXISTS (SELECT 1 FROM public.listing_paid_traffic_entries WHERE observacao IN ('anon', 'nota anon'))
 WHERE msg IN ('inserir tipo novo: S sem login (nega)', 'ler: S sem login (não vê)');

-- ===== Regras (10), pela rota real (RLS) como R. Negativa: SQLSTATE 23514 E contagem igual.
SELECT pg_temp.total_a() AS a2 \gset
CREATE TEMP TABLE canal_antes AS SELECT canal, count(*) AS n FROM public.listing_paid_traffic_entries
 WHERE organization_id = 'a2000000-0000-4000-8000-0000000000a0' GROUP BY 1;
SELECT pg_temp.as_user(:'cor');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'panfletagem', NULL, NULL, 300) IS NULL, 'regra: aceita panfletagem');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'placa', NULL, NULL, 0) IS NULL, 'regra: aceita placa');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'plantao', NULL, NULL, 15) IS NULL, 'regra: aceita plantao');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'rede', NULL, NULL, 25) IS NULL, 'regra: aceita rede');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'outro', 'Anúncio em jornal', NULL, 0) IS NULL, 'regra: outro com qual aceito');
RESET ROLE;
-- As 5 acima: cada canal gravado de fato (1 linha nova de cada, só na A).
UPDATE r SET ok = ok AND (SELECT count(*) FROM public.listing_paid_traffic_entries
                           WHERE organization_id = :'org_a' AND canal = split_part(msg, ' ', 3))
                        = coalesce((SELECT n FROM canal_antes WHERE canal = split_part(msg, ' ', 3)), 0) + 1
 WHERE msg IN ('regra: aceita panfletagem', 'regra: aceita placa', 'regra: aceita plantao', 'regra: aceita rede');
UPDATE r SET ok = ok AND pg_temp.total_a() = :a2 + 5 WHERE msg = 'regra: outro com qual aceito';
SELECT pg_temp.total_a() AS a3 \gset

SELECT pg_temp.as_user(:'cor');
-- Outro sem qual: INSERT novo recusado, e UPDATE do Outro ANTIGO sem preencher qual também (D5).
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'outro', NULL, NULL, 10) = '23514'
  AND pg_temp.err('UPDATE public.listing_paid_traffic_entries SET contatos = 9 WHERE id = ''a2000000-0000-4000-8000-00000000e003''') = '23514',
  'regra: outro sem qual recusado (23514)');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'tiktok', NULL, NULL, 10) = '23514'
  AND pg_temp.ins(:'org_a', 'Meta', NULL, NULL, 10) = '23514', 'regra: canal inválido recusado (23514)');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'rede', NULL, repeat('x', 201), 1) = '23514'
  AND pg_temp.ins(:'org_a', 'rede', NULL, repeat('y', 200), 1) IS NULL, 'regra: observação 201 recusada (200 aceita)');
SELECT pg_temp.ok(pg_temp.ins(:'org_a', 'outro', repeat('q', 61), NULL, 1) = '23514'
  AND pg_temp.ins(:'org_a', 'outro', '   ', NULL, 1) = '23514'
  AND pg_temp.ins(:'org_a', 'outro', repeat('w', 60), NULL, 1) IS NULL, 'regra: qual 61 recusado (60 aceito; só espaço recusado)');
RESET ROLE;
-- Negativas não gravaram: só os 2 controles positivos (obs 200, qual 60) entraram.
UPDATE r SET ok = ok AND pg_temp.total_a() = :a3 + 2
 WHERE msg IN ('regra: outro sem qual recusado (23514)', 'regra: canal inválido recusado (23514)',
               'regra: observação 201 recusada (200 aceita)', 'regra: qual 61 recusado (60 aceito; só espaço recusado)');

-- Linhas antigas: por imobiliária e canal, contagem/somas iguais às de antes da migration; outro antigo sem qual
-- continua lido pelo R; NOT VALID de fato (convalidated = false) e as outras 3 constraints validadas.
SELECT pg_temp.as_user(:'cor');
SELECT pg_temp.n('SELECT 1 FROM public.listing_paid_traffic_entries WHERE canal = ''outro'' AND canal_descricao IS NULL AND contatos = 1') AS r_outro_antigo \gset
RESET ROLE;
SELECT pg_temp.ok(
  (SELECT count(*) FROM antigas_antes) = 4
  AND NOT EXISTS (
    SELECT organization_id, canal, n, v, c FROM antigas_antes
    EXCEPT
    SELECT organization_id, canal, count(*), sum(visualizacoes), sum(contatos) FROM public.listing_paid_traffic_entries
     WHERE id IN ('a2000000-0000-4000-8000-00000000e001', 'a2000000-0000-4000-8000-00000000e002',
                  'a2000000-0000-4000-8000-00000000e003', 'b2000000-0000-4000-8000-00000000e001')
       AND canal_descricao IS NULL AND observacao IS NULL GROUP BY 1, 2)
  AND :r_outro_antigo = 1
  AND (SELECT NOT convalidated FROM pg_constraint WHERE conrelid = 'public.listing_paid_traffic_entries'::regclass
        AND conname = 'listing_paid_traffic_outro_qual')
  AND (SELECT bool_and(convalidated) AND count(*) = 3 FROM pg_constraint WHERE conrelid = 'public.listing_paid_traffic_entries'::regclass
        AND conname IN ('listing_paid_traffic_canal_check', 'listing_paid_traffic_descricao_tam', 'listing_paid_traffic_obs_tam'))
  AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.listing_paid_traffic_entries'::regclass
        AND conname = 'listing_paid_traffic_entries_canal_check'),
  'regra: linhas antigas iguais antes/depois e outro antigo sem qual lido');

-- ===== Rollback (3), com o ARQUIVO REAL do rollback e da migration. Cada passo com efeito roda SOZINHO e guarda o
-- resultado em variável (\gset): o Postgres não garante a ordem de avaliação dentro de um AND.
SELECT count(*) AS tot_rb FROM public.listing_paid_traffic_entries \gset
SELECT pg_temp.corpo(:'rb64') IS NOT NULL AND pg_temp.corpo(:'mig64') IS NOT NULL AS corpos_ok \gset
-- 1a) Recusa com linha de tipo novo (e com qual/observação): SQLSTATE P0001; catálogo e linhas intactos.
SELECT coalesce(pg_temp.err(pg_temp.corpo(:'rb64')), 'passou') AS rb1 \gset
SELECT pg_temp.ok(:'corpos_ok'::boolean AND :'rb1' = 'P0001'
  AND pg_temp.fp() = (SELECT fp FROM fp_ref WHERE etapa = 'pos_migration')
  AND (SELECT count(*) FROM public.listing_paid_traffic_entries) = :tot_rb,
  'rollback: recusa com linha de tipo novo');
-- 1b) Só observação preenchida num canal antigo (sem tipo novo, sem qual): também recusa.
DELETE FROM public.listing_paid_traffic_entries WHERE canal NOT IN ('meta', 'google', 'outro');
DELETE FROM public.listing_paid_traffic_entries WHERE canal = 'outro' AND canal_descricao IS NOT NULL;
UPDATE public.listing_paid_traffic_entries SET observacao = 'só observação' WHERE id = 'a2000000-0000-4000-8000-00000000e001';
SELECT coalesce(pg_temp.err(pg_temp.corpo(:'rb64')), 'passou') AS rb1b \gset
UPDATE r SET ok = ok AND :'rb1b' = 'P0001' AND pg_temp.fp() = (SELECT fp FROM fp_ref WHERE etapa = 'pos_migration')
 WHERE msg = 'rollback: recusa com linha de tipo novo';
-- 2) Sem dado novo: reverte; catálogo volta EXATAMENTE ao de antes da migration; as 4 linhas antigas intactas;
--    tipo novo volta a ser recusado.
UPDATE public.listing_paid_traffic_entries SET observacao = NULL WHERE id = 'a2000000-0000-4000-8000-00000000e001';
-- O DML acima (na MESMA transação do teste) deixa eventos de gatilho AFTER pendentes e o ALTER TABLE recusaria com
-- 55006. Em produção o rollback roda em transação própria; aqui só disparamos esses eventos antes, sem mudar o arquivo.
SET CONSTRAINTS ALL IMMEDIATE;
SELECT count(*) AS tot_rb2 FROM public.listing_paid_traffic_entries \gset
SELECT coalesce(pg_temp.err(pg_temp.corpo(:'rb64')), 'passou') AS rb2 \gset
SELECT coalesce(pg_temp.err('INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, code_key, canal, inicio, fim)
  VALUES (''a2000000-0000-4000-8000-0000000000a0'', ''999000001-1'', ''x'', ''panfletagem'', ''2026-12-01'', ''2026-12-02'')'), 'passou') AS rb2_ins \gset
SELECT pg_temp.ok(:tot_rb2 = 4 AND :'rb2' = 'passou' AND :'rb2_ins' = '23514'
  AND pg_temp.fp() = (SELECT fp FROM fp_ref WHERE etapa = 'antes_migration')
  AND (SELECT count(*) FROM public.listing_paid_traffic_entries) = 4
  AND NOT EXISTS (SELECT organization_id, canal, n, v, c FROM antigas_antes
                  EXCEPT SELECT organization_id, canal, count(*), sum(visualizacoes), sum(contatos)
                           FROM public.listing_paid_traffic_entries GROUP BY 1, 2),
  'rollback: passa sem linhas novas');
-- 3) Reaplica a migration: catálogo = o pós-migration; tipo novo volta a ser aceito pela rota real (R).
SELECT coalesce(pg_temp.err(pg_temp.corpo(:'mig64')), 'passou') AS rb3 \gset
SELECT pg_temp.fp() = (SELECT fp FROM fp_ref WHERE etapa = 'pos_migration') AS rb3_fp \gset
SELECT pg_temp.as_user(:'cor');
SELECT coalesce(pg_temp.ins(:'org_a', 'placa', NULL, NULL, 0), 'passou') AS rb3_ins \gset
RESET ROLE;
SELECT pg_temp.ok(:'rb3' = 'passou' AND :'rb3_fp'::boolean AND :'rb3_ins' = 'passou' AND pg_temp.total_a() = 4,
  'rollback: reaplicar migration ok');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
