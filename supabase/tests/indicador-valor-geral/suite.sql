-- Suíte da migration 20270526120000 (t_a2289484): indicação sai do valor geral só em venda nova. Dados fictícios.
-- Roda pelo runner-sql.sh do kit: antes.sql → migration → esta suíte (dentro de transação revertida).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.num(_j jsonb, _k text) RETURNS numeric LANGUAGE sql AS $$ SELECT (_j ->> _k)::numeric $$;
CREATE FUNCTION pg_temp.tem(_j jsonb, _txt text) RETURNS boolean LANGUAGE sql AS
  $$ SELECT EXISTS (SELECT 1 FROM jsonb_array_elements_text(_j -> 'inconsistencias') e WHERE e LIKE '%' || _txt || '%') $$;

-- (1) vendas EXISTENTES (criadas em antes.sql): idênticas à foto de antes
SELECT pg_temp.ok((SELECT count(*) FROM public.sales WHERE imovel_id LIKE 'QA-IND-%' AND regra_indicador = 'corretor') = 4
                  AND (SELECT count(*) FROM public.sales WHERE regra_indicador <> 'corretor') = 0,
                  'existentes: todas as vendas existentes ficaram ''corretor''');
SELECT pg_temp.ok((SELECT count(*) FROM public.sales) = (SELECT count(*) FROM public.zz_prova_antes),
                  'existentes: contagem de vendas antes = depois');
SELECT pg_temp.ok((SELECT count(*) FROM public.sales s JOIN public.zz_prova_antes a ON a.id = s.id
                    WHERE coalesce(s.valor_comissao_indicador_captador, 0) + coalesce(s.valor_comissao_indicador_vendedor, 0) > 0) = 3,
                  'existentes com indicador: contagem antes = depois (3)');
-- compara a saída inteira, exceto a chave nova 'regra_indicador'
SELECT pg_temp.ok((SELECT count(*) FROM public.sales s JOIN public.zz_prova_antes a ON a.id = s.id
                    WHERE (public.calcular_distribuicao_venda(s) - 'regra_indicador') IS DISTINCT FROM a.r) = 0,
                  'existentes: saída da função idêntica à de antes (sem recálculo)');
SELECT pg_temp.ok((SELECT count(*) FROM public.sales s JOIN public.zz_prova_antes a ON a.id = s.id
                    WHERE pg_temp.num(public.calcular_distribuicao_venda(s), 'liquido_captador') IS DISTINCT FROM pg_temp.num(a.r, 'liquido_captador')) = 0,
                  'existentes: liquido_captador igual ao de antes');
SELECT pg_temp.ok((SELECT count(*) FROM public.sales s JOIN public.zz_prova_antes a ON a.id = s.id
                    WHERE pg_temp.num(public.calcular_distribuicao_venda(s), 'saldo_liquido_imobiliaria') IS DISTINCT FROM pg_temp.num(a.r, 'saldo_liquido_imobiliaria')) = 0,
                  'existentes: saldo_liquido_imobiliaria igual ao de antes');

-- (1b) gravado: a migration recalculou e conferiu
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.venda_distribuicao_conferir()), 'venda_distribuicao_conferir vazia após a migration');

-- (2) vendas NOVAS (default da coluna)
SET LOCAL session_replication_role = replica;
DO $$ BEGIN PERFORM pg_temp.venda('N1', 978.75, 0); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('N2', 0, 500); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('N3', 0, 0); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('N4', 5000, 0); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('N5', 10000, 0); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('C1', 978.75, 0); END $$;
UPDATE public.sales SET regra_indicador = 'corretor' WHERE imovel_id = 'QA-IND-C1';   -- sistema (sem login)
DO $$ BEGIN PERFORM pg_temp.venda('C2', 5000, 0); END $$;
UPDATE public.sales SET regra_indicador = 'corretor' WHERE imovel_id = 'QA-IND-C2';
DO $$ BEGIN PERFORM pg_temp.venda('C3', 0, 0); END $$;
UPDATE public.sales SET regra_indicador = 'corretor', valor_comissao_imobiliaria = -100 WHERE imovel_id = 'QA-IND-C3';   -- saldo negativo
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE d AS
  SELECT right(s.imovel_id, 2) AS k, public.calcular_distribuicao_venda(s) AS r
    FROM public.sales s WHERE s.imovel_id ~ '^QA-IND-(N|C)';
CREATE FUNCTION pg_temp.r(_k text) RETURNS jsonb LANGUAGE sql AS $$ SELECT r FROM d WHERE k = _k $$;

SELECT pg_temp.ok(pg_temp.num(pg_temp.r('N1'), 'liquido_captador') = 2936.25, 'nova captador+indicador: liquido do captador = comissão cheia (2936.25)');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('N1'), 'saldo_liquido_imobiliaria') = 9127.50 - 978.75, 'nova captador+indicador: saldo da imobiliária cai o indicador (978.75)');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('N1'), 'diferenca_restante') = 0, 'nova captador+indicador: total distribuído bate com o bruto (diferença 0)');
SELECT pg_temp.ok(NOT pg_temp.tem(pg_temp.r('N1'), 'Diferença de R$'), 'nova captador+indicador: sem inconsistência de diferença');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('N2'), 'liquido_vendedor') = 2936.25, 'nova indicador do vendedor: liquido do vendedor = comissão cheia');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('N2'), 'saldo_liquido_imobiliaria') = 9127.50 - 500, 'nova indicador do vendedor: saldo cai o indicador do vendedor');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('N3'), 'liquido_captador') = 2936.25 AND pg_temp.num(pg_temp.r('N3'), 'saldo_liquido_imobiliaria') = 9127.50
                  AND pg_temp.num(pg_temp.r('N3'), 'diferenca_restante') = 0, 'nova sem indicador: igual à regra antiga');
SELECT pg_temp.ok(NOT pg_temp.tem(pg_temp.r('N4'), 'ultrapassa a comissão do captador'), 'nova: indicador maior que a comissão do captador não gera alerta de ultrapassa');
SELECT pg_temp.ok(pg_temp.tem(pg_temp.r('N5'), 'ultrapassam o saldo disponível') AND pg_temp.tem(pg_temp.r('N5'), '(gestores, Team Leaders, extras e indicadores) ultrapassam o saldo disponível'),
                  'nova: saldo negativo por indicador gera alerta de saldo');
SELECT pg_temp.ok(pg_temp.r('N1') ->> 'regra_indicador' = 'imobiliaria', 'nova: função devolve regra_indicador imobiliaria');

-- (3) regra antiga ('corretor') em venda do mesmo formato
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('C1'), 'liquido_captador') = 1957.50, 'corretor: liquido do captador desconta o indicador (1957.50)');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('C1'), 'saldo_liquido_imobiliaria') = 9127.50, 'corretor: saldo da imobiliária não deduz indicador');
SELECT pg_temp.ok(pg_temp.num(pg_temp.r('C1'), 'diferenca_restante') = 0, 'corretor: total distribuído bate com o bruto');
SELECT pg_temp.ok(pg_temp.tem(pg_temp.r('C2'), 'ultrapassa a comissão do captador'), 'corretor: indicador acima da comissão gera alerta de ultrapassa');
SELECT pg_temp.ok(pg_temp.tem(pg_temp.r('C3'), '(gestores, Team Leaders e extras) ultrapassam o saldo disponível'), 'corretor: frase do alerta de saldo idêntica à original');

-- (4) marcador
SELECT pg_temp.ok((SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales' AND column_name = 'regra_indicador') LIKE '%imobiliaria%',
                  'default da coluna é imobiliaria');
SELECT pg_temp.ok(pg_temp.err($q$UPDATE public.sales SET regra_indicador = 'qualquer' WHERE imovel_id = 'QA-IND-N1'$q$) = '23514', 'check recusa valor inválido');
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', 'a2289484-0000-4000-8000-000000000001', true); END $$;
SELECT pg_temp.ok(pg_temp.err($q$UPDATE public.sales SET regra_indicador = 'corretor' WHERE imovel_id = 'QA-IND-N1'$q$) = '42501', 'usuário logado não altera a regra da venda');
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', '', true); END $$;
SELECT pg_temp.ok(pg_temp.err($q$UPDATE public.sales SET regra_indicador = 'corretor' WHERE imovel_id = 'QA-IND-N3'$q$) IS NULL, 'sistema (sem usuário) consegue alterar a regra');

-- (5) sem login
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.calcular_distribuicao_venda(public.sales)', 'execute'), 'anon não executa calcular_distribuicao_venda');


SELECT 'ok    ' || msg FROM r WHERE ok ORDER BY msg;
SELECT 'FALHA ' || msg FROM r WHERE NOT ok ORDER BY msg;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
