-- Suíte da Nota do imóvel F2 (SPEC t_cdf9952f §6-F2 e §13-F2; cartão t_2274a578; migration 20270420120000).
-- Roda SEMPRE pelo runner do kit (fabrica/kit-testes/runner-sql.sh, COMO ESTÁ), numa transação DESFEITA, em banco
-- descartável (nunca produção). Lista do runner, nesta ordem:
--   nota_imovel_respostas_montagem.sql  <migration>  <rollback>  nota_imovel_respostas_foto_rollback.sql  <migration>
-- (ver supabase/tests/run-nota-imovel-respostas.sh). Dados 100% fictícios (montagem).
-- TOTAL = 39 = 6 positivos de escrita + 12 negativos de escrita (6 papéis × 2 provas) + 10 de leitura + 11 regras.
-- Saída: só rótulo e ok/FALHA (nenhuma linha de tabela; erros comparados aqui dentro só pelo SQLSTATE).

CREATE TEMP TABLE r (n serial, ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r (ok, msg) VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE TEMP TABLE _vis (k text PRIMARY KEY, v bigint);
GRANT ALL ON _vis TO PUBLIC;

-- Executa _sql como a pessoa _k (JWT igual ao do PostgREST) ou como anônimo ('anon'); devolve só o SQLSTATE do
-- erro (NULL = passou). Volta para o superusuário no fim, com ou sem erro.
CREATE FUNCTION pg_temp.como(_k text, _sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _st text;
BEGIN
  IF _k = 'anon' THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'anon', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.id(_k), 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', pg_temp.id(_k)::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN others THEN _st := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN _st;
END $c$;
-- Chamada da função de gravar (texto SQL), com NULL = "não enviar".
CREATE FUNCTION pg_temp.resp(_cap text, _t3 int, _t5 int) RETURNS text LANGUAGE sql AS $c$
  SELECT format('SELECT public.nota_imovel_responder(%L::uuid, %s::smallint, %s::smallint)', pg_temp.id(_cap),
                coalesce(_t3::text, 'NULL'), coalesce(_t5::text, 'NULL')) $c$;
-- Linha gravada de uma captação, lida como superusuário (fora da RLS).
CREATE FUNCTION pg_temp.linha(_cap text) RETURNS public.nota_imovel_respostas LANGUAGE sql AS $c$
  SELECT * FROM public.nota_imovel_respostas WHERE capture_id = pg_temp.id(_cap) $c$;
-- Impressão digital da tabela inteira (para provar "nada criado nem alterado").
CREATE FUNCTION pg_temp.tab() RETURNS text LANGUAGE sql AS $c$
  SELECT count(*) || ':' || coalesce(md5(string_agg(x::text, ',' ORDER BY x.capture_id)), '-')
    FROM public.nota_imovel_respostas x $c$;

-- ============ 6 positivos de escrita: (captor, admin, super_admin) × (grava T3, grava T5) ============
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K1', 3, NULL)) IS NULL
  AND (pg_temp.linha('K1')).t3_posicao_preco = 3 AND (pg_temp.linha('K1')).t3_em = now()
  AND (pg_temp.linha('K1')).t5_posicionamento IS NULL AND (pg_temp.linha('K1')).t5_em IS NULL
  AND (pg_temp.linha('K1')).respondido_por = pg_temp.id('CA'),
  'gravar: captor grava T3 (linha criada com o valor)');
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K1', NULL, 4)) IS NULL
  AND (pg_temp.linha('K1')).t5_posicionamento = 4 AND (pg_temp.linha('K1')).t5_em = now()
  AND (pg_temp.linha('K1')).t3_posicao_preco = 3,
  'gravar: captor grava T5 (linha atualizada com o valor)');
SELECT pg_temp.ok(pg_temp.como('AA', pg_temp.resp('K2', 2, NULL)) IS NULL
  AND (pg_temp.linha('K2')).t3_posicao_preco = 2 AND (pg_temp.linha('K2')).t5_posicionamento IS NULL
  AND (pg_temp.linha('K2')).respondido_por = pg_temp.id('AA'),
  'gravar: admin grava T3 (linha criada com o valor)');
SELECT pg_temp.ok(pg_temp.como('AA', pg_temp.resp('K2', NULL, 3)) IS NULL
  AND (pg_temp.linha('K2')).t5_posicionamento = 3 AND (pg_temp.linha('K2')).t3_posicao_preco = 2,
  'gravar: admin grava T5 (linha atualizada com o valor)');
SELECT pg_temp.ok(pg_temp.como('SA', pg_temp.resp('K1', 5, NULL)) IS NULL
  AND (pg_temp.linha('K1')).t3_posicao_preco = 5 AND (pg_temp.linha('K1')).t5_posicionamento = 4
  AND (pg_temp.linha('K1')).respondido_por = pg_temp.id('SA'),
  'gravar: super_admin grava T3 (linha atualizada com o valor)');
SELECT pg_temp.ok(pg_temp.como('SA', pg_temp.resp('K2', NULL, 1)) IS NULL
  AND (pg_temp.linha('K2')).t5_posicionamento = 1 AND (pg_temp.linha('K2')).t3_posicao_preco = 2
  AND (pg_temp.linha('K2')).respondido_por = pg_temp.id('SA'),
  'gravar: super_admin grava T5 (linha atualizada com o valor)');

-- ============ 12 negativos de escrita: 6 papéis × (erro 42501; nada criado nem alterado) ============
-- Cada papel tenta atualizar K1 (já respondida) e criar K3 (sem resposta), com T3 e T5.
CREATE TEMP TABLE _neg (k text PRIMARY KEY, papel text, erros text, antes text, depois text, k3 boolean);
INSERT INTO _neg (k, papel) VALUES ('GL', 'gestor líder do captor'), ('GX', 'gestor não líder'),
  ('CX', 'outro corretor'), ('FA', 'financeiro'), ('BA', 'admin de outra imobiliária'), ('anon', 'anônimo (sem login)');
DO $d$ DECLARE _k text; _antes text; _e text;
BEGIN
  FOR _k IN SELECT k FROM _neg ORDER BY k LOOP
    _antes := pg_temp.tab();
    _e := concat_ws(',', coalesce(pg_temp.como(_k, pg_temp.resp('K1', 1, 2)), 'nenhum'),
                         coalesce(pg_temp.como(_k, pg_temp.resp('K3', 1, NULL)), 'nenhum'),
                         coalesce(pg_temp.como(_k, pg_temp.resp('K3', NULL, 1)), 'nenhum'));
    UPDATE _neg SET erros = _e, antes = _antes, depois = pg_temp.tab(),
                    k3 = EXISTS (SELECT 1 FROM public.nota_imovel_respostas WHERE capture_id = pg_temp.id('K3'))
     WHERE k = _k;
  END LOOP;
END $d$;
SELECT pg_temp.ok(erros = '42501,42501,42501', 'negar gravar: ' || papel || ' — erro 42501') FROM _neg ORDER BY k;
SELECT pg_temp.ok(antes = depois AND NOT k3, 'negar gravar: ' || papel || ' — nada criado nem alterado')
  FROM _neg ORDER BY k;

-- ============ 10 de leitura direta na tabela (RLS) ============
-- K1 e K2 (imobiliária A) respondidas acima; KB (imobiliária B) recebe 1 linha agora, para provar o isolamento.
INSERT INTO public.nota_imovel_respostas (capture_id, organization_id, t3_posicao_preco, t3_em, respondido_por)
VALUES (pg_temp.id('KB'), pg_temp.id('B'), 3, now(), pg_temp.id('BA'));
CREATE TEMP TABLE _ler (k text PRIMARY KEY, papel text, ve_a bigint, ve_total bigint, ord int);
INSERT INTO _ler (k, papel, ve_a, ve_total, ord) VALUES
  ('CA', 'captor (dono)', 2, 2, 1), ('AA', 'admin', 2, 2, 2), ('SA', 'super_admin', 2, 2, 3),
  ('GL', 'gestor líder do captor', 2, 2, 4), ('TL', 'team leader líder do captor', 2, 2, 5),
  ('GX', 'gestor não líder', 0, 0, 6), ('CX', 'outro corretor', 0, 0, 7), ('FA', 'financeiro', 0, 0, 8),
  ('BA', 'admin de outra imobiliária', 0, 1, 9);
DO $d$ DECLARE _k text; _e1 text; _e2 text;
BEGIN
  FOR _k IN SELECT k FROM _ler ORDER BY ord LOOP
    _e1 := pg_temp.como(_k, format('INSERT INTO _vis SELECT %L, count(*) FROM public.nota_imovel_respostas '
      || 'WHERE capture_id IN (%L, %L)', 'a:' || _k, pg_temp.id('K1'), pg_temp.id('K2')));
    _e2 := pg_temp.como(_k, format('INSERT INTO _vis SELECT %L, count(*) FROM public.nota_imovel_respostas',
      't:' || _k));
    IF _e1 IS NOT NULL OR _e2 IS NOT NULL THEN INSERT INTO _vis VALUES ('erro:' || _k, 1); END IF;
  END LOOP;
END $d$;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM _vis WHERE k = 'erro:' || l.k)
    AND (SELECT v FROM _vis WHERE k = 'a:' || l.k) = l.ve_a AND (SELECT v FROM _vis WHERE k = 't:' || l.k) = l.ve_total,
  CASE WHEN l.ve_a > 0 THEN 'ler: ' || l.papel || ' vê as respostas da captação'
       WHEN l.k = 'BA' THEN 'ler: ' || l.papel || ' — 0 linhas da imobiliária A (só a própria)'
       ELSE 'ler: ' || l.papel || ' — 0 linhas' END)
  FROM _ler l ORDER BY l.ord;
-- Anônimo: não tem SELECT na tabela (42501) e, portanto, 0 linhas.
SELECT pg_temp.ok(pg_temp.como('anon', format('INSERT INTO _vis SELECT %L, count(*) FROM public.nota_imovel_respostas',
    't:anon')) = '42501' AND NOT EXISTS (SELECT 1 FROM _vis WHERE k = 't:anon'),
  'ler: anônimo (sem login) — 0 linhas (sem permissão de leitura)');

-- ============ 11 regras ============
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K3', 0, NULL)) = '22023' AND pg_temp.linha('K3') IS NULL,
  'regra: T3=0 recusado e nada gravado');
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K3', 6, NULL)) = '22023' AND pg_temp.linha('K3') IS NULL,
  'regra: T3=6 recusado e nada gravado');
CREATE TEMP TABLE _k1 AS SELECT pg_temp.tab() AS t;
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K1', NULL, 5)) = '22023'
    AND pg_temp.como('CA', pg_temp.resp('K1', 3, 5)) = '22023' AND pg_temp.tab() = (SELECT t FROM _k1),
  'regra: T5=5 recusado e nada gravado (nem o T3 enviado junto)');
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K1', 2, 3)) IS NULL
    AND (SELECT count(*) FROM public.nota_imovel_respostas WHERE capture_id = pg_temp.id('K1')) = 1
    AND (pg_temp.linha('K1')).t3_posicao_preco = 2 AND (pg_temp.linha('K1')).t5_posicionamento = 3,
  'regra: nova resposta atualiza a mesma linha (1 linha por captação)');
-- Data antiga conhecida no T5 para provar que mandar só o T3 não mexe no T5 nem no t5_em.
UPDATE public.nota_imovel_respostas SET t5_em = '2026-01-02 12:00-03' WHERE capture_id = pg_temp.id('K1');
DROP TABLE _k1; CREATE TEMP TABLE _k1 AS SELECT pg_temp.tab() AS t;
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('K1', 4, NULL)) IS NULL
    AND (pg_temp.linha('K1')).t3_posicao_preco = 4 AND (pg_temp.linha('K1')).t3_em = now()
    AND (pg_temp.linha('K1')).t5_posicionamento = 3 AND (pg_temp.linha('K1')).t5_em = '2026-01-02 12:00-03'
    AND pg_temp.como('CA', pg_temp.resp('K1', NULL, NULL)) = '22023'
    AND (pg_temp.linha('K1')).t3_posicao_preco = 4 AND (pg_temp.linha('K1')).t5_posicionamento = 3,
  'regra: enviar só T3 não apaga T5 nem o t5_em; sem nenhum valor é recusado');
SELECT pg_temp.ok(
    (SELECT pg_get_function_identity_arguments('public.nota_imovel_responder(uuid,smallint,smallint)'::regprocedure))
      = '_capture uuid, _t3 smallint, _t5 smallint'
    AND NOT EXISTS (SELECT 1 FROM public.nota_imovel_respostas x JOIN public.exclusive_captures c ON c.id = x.capture_id
                     WHERE x.organization_id IS DISTINCT FROM c.organization_id)
    AND (pg_temp.linha('K2')).organization_id = pg_temp.id('A'),
  'regra: organization_id vem da captação, nunca do chamador');
CREATE TEMP TABLE _st AS SELECT pg_temp.tab() AS t;
SELECT pg_temp.ok(pg_temp.como('CA', pg_temp.resp('KR', 3, NULL)) = '55000'
    AND pg_temp.como('CA', pg_temp.resp('KA', 3, NULL)) = '55000'
    AND pg_temp.como('CA', pg_temp.resp('KF', 3, NULL)) = '55000'
    AND pg_temp.como('CA', pg_temp.resp('KD', 3, NULL)) = '42501'
    AND pg_temp.como('AA', pg_temp.resp('KA', NULL, 2)) = '55000'
    AND pg_temp.tab() = (SELECT t FROM _st),
  'regra: captação não aprovada, finalizada, arquivada ou descartada recusa e nada é gravado');
SELECT pg_temp.ok(has_table_privilege('authenticated', 'public.nota_imovel_respostas', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.nota_imovel_respostas', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.nota_imovel_respostas', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.nota_imovel_respostas', 'DELETE')
    AND NOT has_table_privilege('anon', 'public.nota_imovel_respostas', 'SELECT,INSERT,UPDATE,DELETE')
    AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.nota_imovel_respostas'::regclass)
    AND (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.nota_imovel_respostas'::regclass) = 1
    AND (SELECT polcmd = 'r' FROM pg_policy WHERE polrelid = 'public.nota_imovel_respostas'::regclass),
  'regra: authenticated sem INSERT/UPDATE/DELETE na tabela (só SELECT com RLS)');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.nota_imovel_responder(uuid,smallint,smallint)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.nota_imovel_responder(uuid,smallint,smallint)', 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                     WHERE p.oid = 'public.nota_imovel_responder(uuid,smallint,smallint)'::regprocedure
                       AND a.grantee = 0)
    AND (SELECT prosecdef AND proconfig = ARRAY['search_path=""'] FROM pg_proc
          WHERE oid = 'public.nota_imovel_responder(uuid,smallint,smallint)'::regprocedure),
  'regra: anon sem EXECUTE (PUBLIC também não); SECURITY DEFINER com search_path vazio');
SELECT pg_temp.ok((SELECT v FROM _foto WHERE k = 'dados_antes') = pg_temp.dados(),
  'regra: não altera dados existentes (contagem e md5 de exclusive_captures e exclusive_plan_done)');
SELECT pg_temp.ok((SELECT v FROM _foto WHERE k = 'catalogo_pos_rollback') = (SELECT v FROM _foto WHERE k = 'catalogo_antes')
    AND (SELECT v FROM _foto WHERE k = 'tabela_pos_rollback') = 'true'
    AND (SELECT v FROM _foto WHERE k = 'funcao_pos_rollback') = 'true'
    AND (SELECT v FROM _foto WHERE k = 'catalogo_antes') <> pg_temp.catalogo(),
  'regra: rollback devolve o catálogo igual ao inicial');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
