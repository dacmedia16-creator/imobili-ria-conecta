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
-- Cada pessoa tenta atualizar K1 (já respondida) e criar K3 (sem resposta), com T3 e T5. A linha de liderança
-- testa as DUAS pessoas que leem a captação mas não gravam: o gestor líder (GL) e o team leader colíder (TL).
-- O estado da tabela é comparado logo antes e logo depois das chamadas de CADA pessoa.
CREATE TEMP TABLE _neg (k text PRIMARY KEY, papel text, quem text[], erros text, intacto boolean);
INSERT INTO _neg (k, papel, quem) VALUES
  ('GL', 'gestor e team leader líderes do captor', ARRAY['GL', 'TL']), ('GX', 'gestor não líder', ARRAY['GX']),
  ('CX', 'outro corretor', ARRAY['CX']), ('FA', 'financeiro', ARRAY['FA']),
  ('BA', 'admin de outra imobiliária', ARRAY['BA']), ('anon', 'anônimo (sem login)', ARRAY['anon']);
DO $d$ DECLARE _n record; _q text; _antes text; _e text; _todos text; _intacto boolean;
BEGIN
  FOR _n IN SELECT k, quem FROM _neg ORDER BY k LOOP
    _todos := NULL; _intacto := true;
    FOREACH _q IN ARRAY _n.quem LOOP
      -- Mede e depois DESFAZ (subtransação): se uma pessoa gravar indevidamente, a falha fica só no rótulo dela e
      -- não contamina os testes seguintes. As variáveis do PL/pgSQL sobrevivem ao desfazer.
      BEGIN
        _antes := pg_temp.tab();
        _e := concat_ws(',', coalesce(pg_temp.como(_q, pg_temp.resp('K1', 1, 2)), 'nenhum'),
                             coalesce(pg_temp.como(_q, pg_temp.resp('K3', 1, NULL)), 'nenhum'),
                             coalesce(pg_temp.como(_q, pg_temp.resp('K3', NULL, 1)), 'nenhum'));
        _intacto := _intacto AND pg_temp.tab() = _antes
                    AND NOT EXISTS (SELECT 1 FROM public.nota_imovel_respostas WHERE capture_id = pg_temp.id('K3'));
        _todos := concat_ws(';', _todos, _q || '=' || _e);
        RAISE EXCEPTION USING ERRCODE = 'TNEG0';
      EXCEPTION WHEN SQLSTATE 'TNEG0' THEN NULL;
      END;
    END LOOP;
    UPDATE _neg SET erros = _todos, intacto = _intacto WHERE k = _n.k;
  END LOOP;
END $d$;
SELECT pg_temp.ok(erros = (SELECT string_agg(q || '=42501,42501,42501', ';' ORDER BY o) FROM unnest(quem) WITH ORDINALITY u(q, o)),
  'negar gravar: ' || papel || ' — erro 42501') FROM _neg ORDER BY k;
SELECT pg_temp.ok(intacto, 'negar gravar: ' || papel || ' — nada criado nem alterado') FROM _neg ORDER BY k;

-- ============ 10 de leitura direta na tabela (RLS): conjunto EXATO de captações visíveis ============
-- Respostas existentes: K1 e K2 (equipe TA do captor CA, imobiliária A, gravadas acima); KY (equipe TY, outra
-- equipe da MESMA imobiliária A, gravada agora pelo próprio dono CY pela função); KB (imobiliária B).
-- Gestor/TL líderes de TA têm de ver K1,K2 e NÃO KY; admin/super_admin de A veem K1,K2,KY; ninguém de A vê KB.
CREATE TEMP TABLE _ky AS SELECT pg_temp.como('CY', pg_temp.resp('KY', 4, 2)) AS erro;
INSERT INTO public.nota_imovel_respostas (capture_id, organization_id, t3_posicao_preco, t3_em, respondido_por)
VALUES (pg_temp.id('KB'), pg_temp.id('B'), 3, now(), pg_temp.id('BA'));
CREATE TEMP TABLE _chave (nome text PRIMARY KEY, id uuid UNIQUE);
INSERT INTO _chave SELECT k, pg_temp.id(k) FROM unnest(ARRAY['K1','K2','K3','KR','KA','KF','KD','KY','KB']) k;
GRANT SELECT ON _chave TO PUBLIC;
CREATE TEMP TABLE _visto (k text PRIMARY KEY, v text);
GRANT ALL ON _visto TO PUBLIC;
CREATE TEMP TABLE _ler (k text PRIMARY KEY, papel text, espera text, ord int);
INSERT INTO _ler (k, papel, espera, ord) VALUES
  ('CA', 'captor (dono)', 'K1,K2', 1), ('AA', 'admin', 'K1,K2,KY', 2), ('SA', 'super_admin', 'K1,K2,KY', 3),
  ('GL', 'gestor líder do captor', 'K1,K2', 4), ('TL', 'team leader líder do captor', 'K1,K2', 5),
  ('GX', 'gestor não líder', '', 6), ('CX', 'outro corretor', '', 7), ('FA', 'financeiro', '', 8),
  ('BA', 'admin de outra imobiliária', 'KB', 9);
DO $d$ DECLARE _k text; _e text;
BEGIN
  FOR _k IN SELECT k FROM _ler ORDER BY ord LOOP
    -- Captação desconhecida aparece como '?' (nunca some do conjunto).
    _e := pg_temp.como(_k, format('INSERT INTO _visto SELECT %L, coalesce(string_agg(coalesce(c.nome, ''?''), '','' '
      || 'ORDER BY coalesce(c.nome, ''?'')), '''') FROM public.nota_imovel_respostas x LEFT JOIN _chave c ON c.id = x.capture_id',
      _k));
    IF _e IS NOT NULL THEN INSERT INTO _visto VALUES ('erro:' || _k, _e); END IF;
  END LOOP;
END $d$;
-- Pré-condição dos conjuntos: as 4 respostas existem (vistas pelo superusuário) e a de KY foi gravada sem erro.
CREATE TEMP TABLE _pre AS SELECT (SELECT erro FROM _ky) IS NULL
  AND (SELECT string_agg(c.nome, ',' ORDER BY c.nome) FROM public.nota_imovel_respostas x JOIN _chave c ON c.id = x.capture_id)
      = 'K1,K2,KB,KY'
  AND (SELECT count(*) FROM public.nota_imovel_respostas) = 4 AS ok;
SELECT pg_temp.ok((SELECT ok FROM _pre) AND NOT EXISTS (SELECT 1 FROM _visto WHERE k = 'erro:' || l.k)
    AND (SELECT v FROM _visto WHERE k = l.k) = l.espera,
  CASE WHEN l.k = 'BA' THEN 'ler: ' || l.papel || ' — 0 linhas da imobiliária A (só a própria)'
       WHEN l.espera <> '' THEN 'ler: ' || l.papel || ' vê as respostas da captação'
       ELSE 'ler: ' || l.papel || ' — 0 linhas' END)
  FROM _ler l ORDER BY l.ord;
-- Anônimo: não tem SELECT na tabela (42501) e, portanto, 0 linhas.
SELECT pg_temp.ok(pg_temp.como('anon', 'INSERT INTO _visto SELECT ''anon'', count(*)::text FROM public.nota_imovel_respostas')
    = '42501' AND NOT EXISTS (SELECT 1 FROM _visto WHERE k = 'anon'),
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
