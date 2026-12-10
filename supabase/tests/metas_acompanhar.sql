-- Suíte SQL da migration 20270415120000 — Metas 2027 · Acompanhar F1: RPC metas_acompanhar_andamento (t_adae31fd;
-- spec t_b487d1eb §6 e §10 F1). Rode SEMPRE pelo kit (fabrica/kit-testes/runner-sql.sh v3), numa transação desfeita,
-- em banco descartável (espelho de schema), com esta lista de arquivos, nesta ordem:
--   PSQL=... bash runner-sql.sh supabase/tests/metas_acompanhar.sql 26 supabase/tests/metas_acompanhar.catalogo.txt \
--     supabase/tests/metas_quadro_fixture.sql \
--     supabase/migrations/20270328130000_metas_corretor_x_imobiliaria.sql \
--     supabase/tests/metas_acompanhar_fixture.sql \
--     supabase/migrations/20270415120000_metas_acompanhar_andamento.sql \
--     supabase/tests/metas_acompanhar_rollback_antes.sql \
--     supabase/rollback/20270415120000_metas_acompanhar_andamento.sql \
--     supabase/tests/metas_acompanhar_rollback_depois.sql \
--     supabase/migrations/20270415120000_metas_acompanhar_andamento.sql
-- (aplica, fotografa, desfaz, fotografa e REAPLICA a migration; a suíte roda contra a função reaplicada)
-- TOTAL = 26 = 5 positivos + 7 negativos (42501) + 2 isolamento por efeito + 12 regras (R1–R12).
-- A suíte só produz rótulo, ok/FALHA e contagens. Nunca linha de tabela, nome ou e-mail (os rótulos das pessoas vêm
-- da tabela temporária "pessoas" dos fixtures, nunca do banco).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa uma leitura (jsonb) e devolve os rótulos fictícios das pessoas que vieram, ordenados ('' = ninguém),
-- ou 'E:<SQLSTATE>'. Pessoa fora da tabela "pessoas" vira '?'.
CREATE FUNCTION pg_temp.quem(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE j jsonb; s text;
BEGIN
  EXECUTE _sql INTO j;
  SELECT coalesce(string_agg(DISTINCT coalesce(p.rotulo, '?'), ',' ORDER BY coalesce(p.rotulo, '?')), '') INTO s
    FROM jsonb_array_elements(j -> 'pessoas') x LEFT JOIN pessoas p ON p.uid = (x ->> 'user_id')::uuid;
  RETURN s;
EXCEPTION WHEN others THEN RETURN 'E:' || SQLSTATE;
END $$;
-- Chama a RPC como um usuário e devolve o jsonb (NULL se deu erro). _role 'anon' = sem login.
CREATE FUNCTION pg_temp.as_user(_uid uuid, _role text DEFAULT 'authenticated') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', _role)::text, true),
         set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true),
         set_config('mt.ctx', '', true),
         set_config('role', _role, true) $$;
CREATE TEMP TABLE saida(quem text PRIMARY KEY, j jsonb);
GRANT ALL ON saida TO authenticated, anon;
CREATE FUNCTION pg_temp.guardar(_quem text, _team uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j jsonb;
BEGIN
  BEGIN j := public.metas_acompanhar_andamento(_team); EXCEPTION WHEN others THEN j := NULL; END;
  INSERT INTO saida VALUES (_quem, j);
END $$;
-- Valor de um campo de uma pessoa (por rótulo) numa saída guardada.
CREATE FUNCTION pg_temp.v(_quem text, _rotulo text, _campo text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x -> _campo FROM saida s, jsonb_array_elements(s.j -> 'pessoas') x
   WHERE s.quem = _quem AND (x ->> 'user_id')::uuid = pg_temp.id(_rotulo) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

-- Foto dos dados ANTES de qualquer chamada (R10).
CREATE TEMP TABLE foto_r10 AS SELECT pg_temp.acomp_md5_dados() AS antes;

-- MATRIZ DE ACESSO (spec §8, linha "Em andamento (RPC nova)", e §10 F1). esperado = rótulos das pessoas (escopo de
-- metas_equipe_escopo) ou E:42501.
CREATE TEMP TABLE matriz(rotulo text, uid uuid, role text, team uuid, esperado text);
INSERT INTO matriz VALUES
  -- positivos (5)
  ('pos: diretoria sem equipe (todos)', pg_temp.id('adm'), 'authenticated', NULL,
     'c_a1,c_a2,c_a3,c_a4,c_b1,c_sem,gest_a,gest_b,tl_a,tl_b'),
  ('pos: diretoria com equipe', pg_temp.id('adm'), 'authenticated', pg_temp.id('eqb'), 'c_b1,gest_b,tl_b'),
  ('pos: gestor equipe propria', pg_temp.id('gest_a'), 'authenticated', pg_temp.id('eqa'), 'c_a1,c_a2,c_a3,c_a4,gest_a,tl_a'),
  ('pos: tl equipe propria', pg_temp.id('tl_a'), 'authenticated', pg_temp.id('eqa'), 'c_a1,c_a2,c_a3,c_a4,gest_a,tl_a'),
  ('pos: gestor sem equipe informada (so a dele)', pg_temp.id('gest_b'), 'authenticated', NULL, 'c_b1,gest_b,tl_b'),
  -- negativos 42501 (7)
  ('neg: corretor sem equipe', pg_temp.id('c_a1'), 'authenticated', NULL, 'E:42501'),
  ('neg: corretor com equipe', pg_temp.id('c_a1'), 'authenticated', pg_temp.id('eqa'), 'E:42501'),
  ('neg: financeiro', pg_temp.id('fin'), 'authenticated', NULL, 'E:42501'),
  ('neg: sem login (anon)', NULL, 'anon', NULL, 'E:42501'),
  ('neg: gestor equipe alheia', pg_temp.id('gest_a'), 'authenticated', pg_temp.id('eqb'), 'E:42501'),
  ('neg: tl equipe alheia', pg_temp.id('tl_a'), 'authenticated', pg_temp.id('eqb'), 'E:42501'),
  ('neg: diretoria outra imobiliaria pede equipe A', pg_temp.id('adm_b'), 'authenticated', pg_temp.id('eqa'), 'E:42501');
GRANT SELECT ON matriz TO authenticated, anon;

-- Positivos e negativos (12): conjunto EXATO de pessoas por papel; negativo = 42501 (o efeito ausente é não receber
-- dado nenhum; a função não escreve — R10). Anon: além do 42501, nem tem EXECUTE.
DO $$ DECLARE l record; v text; BEGIN
  FOR l IN SELECT * FROM matriz LOOP
    PERFORM pg_temp.as_user(l.uid, l.role);
    v := pg_temp.quem(format('SELECT public.metas_acompanhar_andamento(%L::uuid)', l.team));
    RESET ROLE;
    PERFORM pg_temp.ok(v = l.esperado AND (l.role <> 'anon' OR (
                         NOT has_function_privilege('anon', 'public.metas_acompanhar_andamento(uuid)', 'EXECUTE')
                         AND has_function_privilege('authenticated', 'public.metas_acompanhar_andamento(uuid)', 'EXECUTE'))),
                       l.rotulo);
  END LOOP; END $$;

-- Saídas guardadas para as regras (lidas como postgres depois).
SELECT pg_temp.as_user(pg_temp.id('adm'));   SELECT pg_temp.guardar('adm', NULL);                RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('gest_a')); SELECT pg_temp.guardar('gest_a', NULL);            RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('adm_b')); SELECT pg_temp.guardar('adm_b', NULL);              RESET ROLE;

-- ISOLAMENTO POR EFEITO (2)
-- Gestor da equipe A sem equipe informada: nenhuma pessoa de outra equipe nem sem equipe (c_b1 tem venda em
-- andamento de 4.000 — não pode vir), e nenhuma de outra imobiliária.
SELECT pg_temp.ok(pg_temp.quem('SELECT j FROM saida WHERE quem = ''gest_a''') = 'c_a1,c_a2,c_a3,c_a4,gest_a,tl_a'
                  AND pg_temp.v('gest_a', 'c_b1', 'comissao') IS NULL AND pg_temp.v('gest_a', 'c_sem', 'comissao') IS NULL
                  AND pg_temp.v('gest_a', 'c_orgb', 'comissao') IS NULL,
                  'iso: gestor sem equipe nao recebe pessoa de outra equipe');
-- Diretoria da imobiliária B sem equipe: só a gente da B (c_orgb), ninguém da A.
SELECT pg_temp.ok(pg_temp.quem('SELECT j FROM saida WHERE quem = ''adm_b''') = 'c_orgb'
                  AND (SELECT count(*) FROM saida s, jsonb_array_elements(s.j -> 'pessoas') x
                        WHERE s.quem = 'adm_b' AND (x ->> 'user_id')::uuid IN (SELECT uid FROM pessoas
                              WHERE rotulo NOT IN ('adm_b', 'c_orgb'))) = 0
                  AND (pg_temp.v('adm_b', 'c_orgb', 'comissao'))::numeric = 6000,
                  'iso: diretoria de outra imobiliaria sem equipe nao recebe ninguem da A');

-- REGRAS (12)
-- R1: comissão = parte da pessoa na venda não assinada (S1): líquido do captador 9.000 + extra 200 (c_a1);
--     indicador do captador 1.000 (tl_a); líder do vendedor 500 (gest_a); S6: 4.000 (c_b1); sem venda = 0 (c_sem).
SELECT pg_temp.ok((pg_temp.v('adm', 'c_a1', 'comissao'))::numeric = 9200
                  AND (pg_temp.v('adm', 'tl_a', 'comissao'))::numeric = 1000
                  AND (pg_temp.v('adm', 'gest_a', 'comissao'))::numeric = 500
                  AND (pg_temp.v('adm', 'c_b1', 'comissao'))::numeric = 4000
                  AND (pg_temp.v('adm', 'c_sem', 'comissao'))::numeric = 0
                  AND (pg_temp.v('adm', 'tl_a', 'vendas'))::int = 0,
                  'R1: comissao = parte da pessoa em venda nao assinada');
-- R2: venda assinada não entra; nenhuma venda no Concluído e no Andamento. A base do Concluído é
--     vendas_comerciais_canonicas() (metas_equipe_realizado). S2 (assinada, sem ocorrência) está nessa base e fora do
--     Andamento; e ao assinar S1 (status + evento contrato_assinado, numa subtransação desfeita) ela entra na base
--     do Concluído e sai do Andamento no mesmo instante (c_a1 fica sem venda; c_a2 perde a parte de 8.000).
CREATE TEMP TABLE r2(s1_canon_dep bigint, c_dep jsonb);
GRANT ALL ON r2 TO authenticated;
SAVEPOINT r2_assinar;
SET LOCAL session_replication_role = replica;
UPDATE public.sales SET status = 'contrato_assinado' WHERE id = pg_temp.id('s1');
INSERT INTO public.sale_status_history (sale_id, para, organization_id)
  VALUES (pg_temp.id('s1'), 'contrato_assinado', pg_temp.id('org_a'));
SET LOCAL session_replication_role = origin;
INSERT INTO r2 SELECT (SELECT count(*) FROM public.vendas_comerciais_canonicas() v WHERE v.sale_id = pg_temp.id('s1')), NULL;
SELECT pg_temp.as_user(pg_temp.id('adm'));
UPDATE r2 SET c_dep = public.metas_acompanhar_andamento(NULL);
RESET ROLE;
-- O ROLLBACK TO SAVEPOINT desfaz também as linhas de r2; o resultado passa por variáveis do psql (\gset não imprime).
SELECT s1_canon_dep::text AS canon, c_dep::text AS json FROM r2 \gset r2_
ROLLBACK TO SAVEPOINT r2_assinar;
SELECT set_config('acomp.r2_canon', :'r2_canon', true) AS a, set_config('acomp.r2_json', :'r2_json', true) AS b \gset r2set_
DO $$ DECLARE c_dep jsonb; s1_canon_dep bigint; BEGIN
  s1_canon_dep := current_setting('acomp.r2_canon', true)::bigint;
  c_dep := current_setting('acomp.r2_json', true)::jsonb;
  PERFORM pg_temp.ok(
        -- antes: S2 na base do Concluído e S1 fora; Andamento do c_a1 = só S1 (1 lado, 9.200; sem os 5.000 da S2)
        (SELECT count(*) FROM public.vendas_comerciais_canonicas() v WHERE v.sale_id = pg_temp.id('s2')) = 1
    AND (SELECT count(*) FROM public.vendas_comerciais_canonicas() v WHERE v.sale_id = pg_temp.id('s1')) = 0
    AND (pg_temp.v('adm', 'c_a1', 'vendas'))::int = 1 AND (pg_temp.v('adm', 'c_a1', 'comissao'))::numeric = 9200
        -- depois de assinar S1: na base do Concluído e fora do Andamento
    AND s1_canon_dep = 1
    AND (SELECT (x ->> 'vendas')::numeric + (x ->> 'comissao')::numeric FROM jsonb_array_elements(c_dep -> 'pessoas') x
          WHERE (x ->> 'user_id')::uuid = pg_temp.id('c_a1')) = 0
    AND (SELECT (x ->> 'comissao')::numeric FROM jsonb_array_elements(c_dep -> 'pessoas') x
          WHERE (x ->> 'user_id')::uuid = pg_temp.id('c_a2')) = 0
        -- a subtransação foi desfeita
    AND (SELECT status::text FROM public.sales WHERE id = pg_temp.id('s1')) = 'aguardando_assinatura',
    'R2: venda assinada nao entra (nenhuma venda no Concluido e no Andamento)');
END $$;
-- R3: cancelada (S3, 7.000), arquivada (S4, 11.000) e venda com ocorrência (S5, 13.000) ficam fora: c_a1 = só S1.
SELECT pg_temp.ok((pg_temp.v('adm', 'c_a1', 'comissao'))::numeric = 9200 AND (pg_temp.v('adm', 'c_a1', 'vendas'))::int = 1
                  AND (pg_temp.v('adm', 'c_a1', 'vgv'))::numeric = 450000,
                  'R3: cancelada, arquivada e com ocorrencia ficam fora');
-- R4: parceria externa sem cadastro fora: extra de 3.000 "sem cadastro confirmado" no nome do c_a2 não soma na
--     comissão dele (8.000, não 11.000) e reduz o VGV próprio da S1 (450.000, não 500.000).
SELECT pg_temp.ok((pg_temp.v('adm', 'c_a2', 'comissao'))::numeric = 8000
                  AND (pg_temp.v('adm', 'c_a2', 'vgv'))::numeric = 450000,
                  'R4: parceria externa sem cadastro fora');
-- R5: captou e vendeu a mesma venda (S8) = 2 lados; comissão 2.000 + 3.000.
SELECT pg_temp.ok((pg_temp.v('adm', 'c_a3', 'vendas'))::int = 2 AND (pg_temp.v('adm', 'c_a3', 'comissao'))::numeric = 5000
                  AND (pg_temp.v('adm', 'c_a2', 'vendas'))::int = 1,
                  'R5: lados captou + vendeu = 2');
-- R6: VGV próprio proporcional: S8 300.000 × (15.000 − 3.000 da parceria) ÷ 15.000 = 240.000 (1 vez, mesmo com 2
--     lados); S6 sem parceria = 200.000 inteiro; quem só é indicador/líder também recebe o VGV próprio da venda.
SELECT pg_temp.ok((pg_temp.v('adm', 'c_a3', 'vgv'))::numeric = 240000
                  AND (pg_temp.v('adm', 'c_b1', 'vgv'))::numeric = 200000
                  AND (pg_temp.v('adm', 'tl_a', 'vgv'))::numeric = 450000
                  AND (pg_temp.v('adm', 'c_sem', 'vgv'))::numeric = 0,
                  'R6: VGV proprio proporcional');
-- R7: CRE só status em fluxo: c_a1 tem rascunho, devolvida, enviada, em_assinatura (4) + aprovada, enviada
--     descartada e enviada finalizada/arquivada (fora) = 4; módulo ligado na A; sem captação = 0.
SELECT pg_temp.ok((pg_temp.v('adm', 'c_a1', 'captacoes'))::int = 4
                  AND (pg_temp.v('adm', 'c_a2', 'captacoes'))::int = 0
                  AND (SELECT (j ->> 'captacoes_ligadas')::boolean FROM saida WHERE quem = 'adm'),
                  'R7: CRE so status em fluxo (aprovada e descartada fora)');
-- R8: módulo captacao_exclusiva desligado (imobiliária B) → captacoes_ligadas = false e captacoes = null (chave
--     presente, valor null), mesmo com a captação em fluxo do c_orgb.
SELECT pg_temp.ok((SELECT (j ->> 'captacoes_ligadas')::boolean = false FROM saida WHERE quem = 'adm_b')
                  AND jsonb_typeof(pg_temp.v('adm_b', 'c_orgb', 'captacoes')) = 'null',
                  'R8: modulo captacao desligado -> captacoes null');
-- R9: saída só com {captacoes_ligadas, pessoas} e cada pessoa só com {user_id, comissao, vendas, vgv, captacoes}:
--     nenhuma chave de meta, ajuste, nome de ajustador ou venda individual (em nenhuma saída guardada).
SELECT pg_temp.ok(
  (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(s.j) k) = ARRAY['captacoes_ligadas', 'pessoas'])
     FROM saida s)
  AND (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(x) k)
                       = ARRAY['captacoes', 'comissao', 'user_id', 'vendas', 'vgv'])
         FROM saida s, jsonb_array_elements(s.j -> 'pessoas') x)
  AND (SELECT count(*) FROM saida s, jsonb_array_elements(s.j -> 'pessoas') x) = 17
  AND (SELECT count(*) FROM saida WHERE j::text ~* '(meta|ajust|updated|nome|sale_id|venda_em)') = 0,
  'R9: saida sem chave de meta, ajuste ou nome de ajustador');
-- R10: a função não escreve: md5 de TODAS as tabelas do public igual antes e depois das 12 chamadas da matriz e das
--      3 guardadas; e o catálogo diz STABLE + SECURITY DEFINER + search_path ''.
SELECT pg_temp.ok((SELECT antes FROM foto_r10) = pg_temp.acomp_md5_dados()
                  AND (SELECT p.provolatile = 's' AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']
                         FROM pg_proc p WHERE p.oid = 'public.metas_acompanhar_andamento(uuid)'::regprocedure),
                  'R10: funcao nao escreve (dados iguais antes e depois)');
-- R11: rollback remove SÓ a função: antes existia, depois do rollback não existe, e o catálogo do public sem ela
--      (funções, tabelas, policies, ACL) ficou idêntico; a migration reaplica limpa depois.
SELECT pg_temp.ok((SELECT funcao_existe FROM acomp_foto WHERE etapa = 'antes')
                  AND NOT (SELECT funcao_existe FROM acomp_foto WHERE etapa = 'depois')
                  AND (SELECT catalogo FROM acomp_foto WHERE etapa = 'antes') = (SELECT catalogo FROM acomp_foto WHERE etapa = 'depois')
                  AND to_regprocedure('public.metas_acompanhar_andamento(uuid)') IS NOT NULL,
                  'R11: rollback remove so a funcao');
-- R12: rollback preserva metas_quadro_ajuste populada (2 ajustes; md5 igual) e todos os dados do public.
SELECT pg_temp.ok((SELECT ajuste FROM acomp_foto WHERE etapa = 'antes') = (SELECT ajuste FROM acomp_foto WHERE etapa = 'depois')
                  AND (SELECT ajuste FROM acomp_foto WHERE etapa = 'depois') LIKE '2/%'
                  AND (SELECT dados FROM acomp_foto WHERE etapa = 'antes') = (SELECT dados FROM acomp_foto WHERE etapa = 'depois'),
                  'R12: rollback preserva metas_quadro_ajuste populada');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
