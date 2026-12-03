-- Suíte da migration 20270206120000 (t_161120ca): nome da locação = ID do imóvel; LOC-0000 só sem ID.
-- Roda DENTRO da transação revertida do run-locacao-codigo-imovel.sh (homologação ou clone, nunca produção).
-- Não grava em tabela: as locações "com ID" são cópias em memória (jsonb_populate_record) das linhas existentes.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

-- 1) Regra pura ---------------------------------------------------------------------------------------------------
SELECT pg_temp.ok(public.locacao_codigo(27, '{"imovel_id":"AP-103"}') = 'AP-103', 'com ID → mostra o ID');
SELECT pg_temp.ok(public.locacao_codigo(27, '{"imovel_id":"  AP-103  "}') = 'AP-103', 'ID com espaços → sem espaços');
SELECT pg_temp.ok(public.locacao_codigo(27, '{}') = 'LOC-0027', 'sem ID → LOC-0027');
SELECT pg_temp.ok(public.locacao_codigo(27, '{"imovel_id":"   "}') = 'LOC-0027', 'ID em branco → LOC-0027');
SELECT pg_temp.ok(public.locacao_codigo(27, '{"imovel_id":null}') = 'LOC-0027', 'ID nulo → LOC-0027');
SELECT pg_temp.ok(public.locacao_codigo(27, NULL) = 'LOC-0027', 'ficha nula → LOC-0027');
SELECT pg_temp.ok(public.locacao_codigo(12345, NULL) = 'LOC-12345', 'número com 5 dígitos não é cortado');
SELECT pg_temp.ok(public.locacao_codigo(NULL, NULL) = 'LOC', 'sem número nem ID → LOC');

-- 2) locacao_json (lista/detalhe) sobre as locações reais da base ---------------------------------------------------
SELECT pg_temp.ok(count(*) = count(*) FILTER (WHERE public.locacao_json(l)->>'codigo'
         = coalesce(nullif(btrim(l.ficha->>'imovel_id'), ''), 'LOC-' || lpad(l.numero::text, greatest(4, length(l.numero::text)), '0'))),
       'locacao_json: código = ID ou LOC-0000 em todas as ' || count(*) || ' locações da base')
  FROM public.locacoes l;
SELECT pg_temp.ok(count(*) = 0 OR bool_and(public.locacao_json(x)->>'codigo' = 'ZZ-ID-' || x.numero),
       'locacao_json: cópia com ID → mostra o ID (' || count(*) || ')')
  FROM (SELECT (jsonb_populate_record(l, jsonb_build_object('ficha', coalesce(l.ficha, '{}') ||
          jsonb_build_object('imovel_id', 'ZZ-ID-' || l.numero)))).* FROM public.locacoes l) x;
SELECT pg_temp.ok(count(*) = 0 OR bool_and(public.locacao_json(x)->>'codigo' = 'LOC-' || lpad(x.numero::text, greatest(4, length(x.numero::text)), '0')),
       'locacao_json: cópia sem ID → LOC-0000 (' || count(*) || ')')
  FROM (SELECT (jsonb_populate_record(l, jsonb_build_object('ficha', coalesce(l.ficha, '{}') - 'imovel_id'))).*
          FROM public.locacoes l) x;
SELECT pg_temp.ok(count(*) = 0 OR bool_and((public.locacao_json(l)->>'numero')::bigint = l.numero),
       'locacao_json: numero (código interno) continua o mesmo')
  FROM public.locacoes l;

-- 3) Nenhuma das 8 funções monta mais 'LOC-' sozinha; todas usam locacao_codigo -----------------------------------
SELECT pg_temp.ok(count(*) = 8, 'as 8 funções usam locacao_codigo (' || count(*) || ')')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_avisos_reservar', 'locacao_fin_ct_json', 'locacao_fin_painel', 'locacao_final_reservar',
                     'locacao_final_ver', 'locacao_json', 'locacao_pacote_preparar', 'locacao_parceiros_pagar')
   AND pg_get_functiondef(p.oid) LIKE '%public.locacao_codigo(%';
SELECT pg_temp.ok(count(*) = 1, 'só locacao_codigo monta ''LOC-'' (' || string_agg(p.proname, ',') || ')')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND pg_get_functiondef(p.oid) LIKE '%''LOC-''%';

-- 4) Permissões --------------------------------------------------------------------------------------------------
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.locacao_codigo(bigint, jsonb)', 'EXECUTE'),
  'anon não executa locacao_codigo');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.locacao_json(public.locacoes)', 'EXECUTE'),
  'locacao_json segue sem grant para authenticated');
SELECT pg_temp.ok(has_function_privilege('authenticated', 'public.locacao_fin_painel(date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.locacao_avisos_reservar(uuid, integer)', 'EXECUTE'),
  'grants das funções trocadas continuam os mesmos');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
