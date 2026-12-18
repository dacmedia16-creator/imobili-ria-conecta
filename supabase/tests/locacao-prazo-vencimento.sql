-- Ensaio da migration 20270527120000 (t_0ee44044): roda num banco ISOLADO (nunca produção), esquema mínimo.
-- Uso: docker exec -i <container> psql -U postgres -d postgres -X -q -At -v ON_ERROR_STOP=1 < este arquivo
-- Só dados fictícios. A matriz de permissão (própria locação / outra imobiliária / sem login) depende de
-- locacao_contrato_valores e locacao_exige_contrato (não alteradas aqui) e roda na homologação (ver PR).
SET client_min_messages = warning;
CREATE TEMP TABLE r(msg text, ok bool);
\set ON_ERROR_STOP 1
DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; -- só no banco isolado de teste
CREATE TABLE public.locacoes (id int, garantia text, ficha jsonb, valores jsonb, exige bool);
CREATE FUNCTION public.locacao_contrato_valores(_l public.locacoes) RETURNS jsonb LANGUAGE sql AS $$ SELECT _l.valores $$;
CREATE FUNCTION public.locacao_exige_contrato(_l public.locacoes) RETURNS boolean LANGUAGE sql AS $$ SELECT _l.exige $$;
CREATE FUNCTION public.locacao_casado(_v text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(_v, '') ~* 'casad' $$;
\i :prod_sql
SELECT 'ANTES chaves_tem_isencao=' || ('isencao_multa_meses' = ANY (public.locacao_contrato_chaves()));
SELECT 'ANTES faltando_exige_inicio=' || ('início do contrato' = ANY (public.locacao_contrato_faltando(l)))
  FROM (SELECT 1 id, 'fiador' garantia, '{}'::jsonb ficha, '{}'::jsonb valores, true exige) l;
\i :mig_sql
INSERT INTO public.locacoes VALUES (1, 'fiador', '{}', '{}', true), (2, 'caucao', '{}', '{}', false);
INSERT INTO r SELECT 'isencao é chave válida', 'isencao_multa_meses' = ANY (public.locacao_contrato_chaves());
INSERT INTO r SELECT 'chaves: inicio continua válida (dado salvo preservado)', 'inicio' = ANY (public.locacao_contrato_chaves());
INSERT INTO r SELECT 'isencao 12 vale', public.locacao_contrato_valor_ok('isencao_multa_meses', '12');
INSERT INTO r SELECT 'isencao 6 vale', public.locacao_contrato_valor_ok('isencao_multa_meses', '6');
INSERT INTO r SELECT 'isencao vazio vale (sem cláusula)', public.locacao_contrato_valor_ok('isencao_multa_meses', '');
INSERT INTO r SELECT 'isencao texto barrada', NOT public.locacao_contrato_valor_ok('isencao_multa_meses', 'doze');
INSERT INTO r SELECT 'isencao 4 dígitos barrada', NOT public.locacao_contrato_valor_ok('isencao_multa_meses', '1234');
INSERT INTO r SELECT 'vencimento 28 vale; 29 e 0 barrados',
  public.locacao_contrato_valor_ok('dia_vencimento', '28') AND NOT public.locacao_contrato_valor_ok('dia_vencimento', '29')
  AND NOT public.locacao_contrato_valor_ok('dia_vencimento', '0');
INSERT INTO r SELECT 'inicio data válida continua aceita', public.locacao_contrato_valor_ok('inicio', '2027-01-01');
INSERT INTO r SELECT 'faltando (exige contrato) NÃO cobra início', NOT ('início do contrato' = ANY (public.locacao_contrato_faltando(l)))
  FROM public.locacoes l WHERE id = 1;
INSERT INTO r SELECT 'faltando (exige contrato) ainda cobra prazo e vencimento',
  'prazo (meses)' = ANY (public.locacao_contrato_faltando(l)) AND 'dia de vencimento' = ANY (public.locacao_contrato_faltando(l))
  FROM public.locacoes l WHERE id = 1;
INSERT INTO r SELECT 'faltando (caução) igual a antes: prazo, vencimento, moradores',
  public.locacao_contrato_faltando(l) = ARRAY['prazo (meses)', 'dia de vencimento', 'moradores']
  FROM public.locacoes l WHERE id = 2;
INSERT INTO r SELECT 'isencao nunca é falta (opcional)', NOT EXISTS (SELECT 1 FROM public.locacoes l, unnest(public.locacao_contrato_faltando(l)) f WHERE f ~* 'isen');
SELECT (CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END) || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
