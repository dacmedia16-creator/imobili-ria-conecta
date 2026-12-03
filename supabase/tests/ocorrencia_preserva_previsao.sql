-- Suíte da migration 20270202120000 (t_c0e1c558): a sincronização venda → Ocorrência não apaga mais as
-- parcelas previstas digitadas na Ocorrência. Roda DENTRO de transação revertida
-- (run-ocorrencia-preserva-previsao.sh). Dados fictícios.
-- Caso-modelo: negociado R$ 300.000, comissão 5% = R$ 15.000, sem parceria (comissão própria = R$ 15.000).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;

\set org 'c0e1c558-0000-4000-8000-0000000000a0'
\set capt 'c0e1c558-0000-4000-8000-000000000002'
\set gestor 'c0e1c558-0000-4000-8000-000000000003'

-- Montagem (sem gatilhos, só nesta transação) -----------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org', 'teste-preserva-previsao', 'Imobiliaria Exemplo Previsao', 'ativa', '00000000000191', '#112233', '#445566');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'capt', :'gestor']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (:'capt', 'Carlos Captador', 'capt-prev@exemplo.test', true, :'org'),
  (:'gestor', 'Gustavo Gestor Admin', 'gestor-prev@exemplo.test', true, :'org');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org', :'capt', true), (:'org', :'gestor', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'capt', 'corretor', :'org'), (:'gestor', 'gestor', :'org'), (:'gestor', 'admin', :'org');

-- Venda em _status com Resumo SEM previsão; Ocorrência 'pendente' com (_parcelas) parcelas de R$ 15.000/n.
CREATE FUNCTION pg_temp.venda(_cod text, _status text, _parcelas int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE _s uuid := gen_random_uuid(); _o uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_captador,
    coordenador_id, status, modalidade, imovel_id, codigo_interno, midia, valor_anunciado, valor_negociado,
    percentual_comissao, valor_total_comissao, percentual_remax, valor_remax, valor_comissao_captador)
  VALUES (_s, 'c0e1c558-0000-4000-8000-0000000000a0', 'c0e1c558-0000-4000-8000-000000000002',
    'c0e1c558-0000-4000-8000-000000000002', 'Carlos Captador', 'c0e1c558-0000-4000-8000-000000000003',
    _status::public.sale_status, 'padrao', 'QA-PRV-' || _cod, '999999998-' || (ascii(_cod) - 60), 'Placa',
    300000, 300000, 5, 15000, 2.5, 7500, 9000);
  INSERT INTO public.sale_payment (sale_id, organization_id, tipo_pagamento, entrada_valor)
  VALUES (_s, 'c0e1c558-0000-4000-8000-0000000000a0', 'vista', 300000);
  INSERT INTO public.occurrences (id, sale_id, organization_id, status, aceita_financeiro, midia,
    valor_anunciado, valor_negociado, percentual_comissao, valor_comissao,
    prev_recebimento_valor, prev_recebimento_data, prev_recebimento_forma,
    prev_recebimento2_valor, prev_recebimento2_data, prev_recebimento2_forma)
  VALUES (_o, _s, 'c0e1c558-0000-4000-8000-0000000000a0', 'pendente', false, 'Placa',
    300000, 300000, 5, 15000,
    CASE _parcelas WHEN 1 THEN 15000 WHEN 2 THEN 7500 END,
    CASE WHEN _parcelas >= 1 THEN DATE '2027-01-10' END,
    CASE WHEN _parcelas >= 1 THEN 'PIX' END,
    CASE WHEN _parcelas = 2 THEN 7500 END,
    CASE WHEN _parcelas = 2 THEN DATE '2027-02-10' END,
    CASE WHEN _parcelas = 2 THEN 'TED' END);
  INSERT INTO public.occurrence_commissions (occurrence_id, organization_id, papel, nome, user_id, valor,
    percentual, managed_by_sale)
  VALUES (_o, 'c0e1c558-0000-4000-8000-0000000000a0', 'corretor_captador', 'Carlos Captador',
    'c0e1c558-0000-4000-8000-000000000002', 9000, 60, true);
  RETURN _s;
END $$;

CREATE TEMP TABLE v(k text PRIMARY KEY, id uuid);
INSERT INTO v VALUES
  ('envio', pg_temp.venda('A', 'ocorrencia_pendente', 2)),       -- (a)
  ('edicao', pg_temp.venda('B', 'ocorrencia_pendente', 2)),      -- (b)
  ('vazia', pg_temp.venda('C', 'ocorrencia_pendente', 0)),       -- (c)
  ('trava', pg_temp.venda('D', 'ocorrencia_pendente', 0)),       -- (d)
  ('devolvida', pg_temp.venda('E', 'ocorrencia_devolvida_gestor', 1)),
  ('assinatura', pg_temp.venda('F', 'aguardando_assinatura', 1)),
  ('so_forma', pg_temp.venda('G', 'ocorrencia_pendente', 0));
-- (c) Resumo com previsão completa (venda antiga, antes de t_8f18d797) e Ocorrência vazia.
UPDATE public.sales SET previsao_recebimento_valor = 15000, previsao_recebimento_data = DATE '2027-03-10',
       previsao_recebimento_forma = 'Boleto'
 WHERE id = (SELECT id FROM v WHERE k = 'vazia');
-- 'so_forma': Ocorrência com só a forma da parcela 1 preenchida (não está vazia) e Resumo com previsão.
UPDATE public.occurrences SET prev_recebimento_forma = 'PIX' WHERE sale_id = (SELECT id FROM v WHERE k = 'so_forma');
UPDATE public.sales SET previsao_recebimento_valor = 15000, previsao_recebimento_data = DATE '2027-03-10',
       previsao_recebimento_forma = 'Boleto'
 WHERE id = (SELECT id FROM v WHERE k = 'so_forma');
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.s(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM v WHERE k = _k $$;
CREATE FUNCTION pg_temp.occ(_k text) RETURNS public.occurrences LANGUAGE sql AS
  $$ SELECT o FROM public.occurrences o WHERE o.sale_id = pg_temp.s(_k) $$;
CREATE FUNCTION pg_temp.prev(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', o.prev_recebimento_valor, o.prev_recebimento_data, o.prev_recebimento_forma,
                        o.prev_recebimento2_valor, o.prev_recebimento2_data, o.prev_recebimento2_forma,
                        o.prev_recebimento3_valor, o.prev_recebimento3_data, o.prev_recebimento3_forma)
    FROM public.occurrences o WHERE o.sale_id = pg_temp.s(_k) $$;

SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.sincronizar_ocorrencia_antes_financeiro(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.sincronizar_ocorrencia_antes_financeiro(uuid)', 'EXECUTE'),
  'sincronizar_ocorrencia_antes_financeiro continua sem EXECUTE para authenticated/anon');

-- Ações como a tela: o gestor logado grava a venda (o dono da sincronização, mt_1b_definer, só enxerga a
-- venda com JWT da org). O resultado de cada gravação (NULL = aceita; senão SQLSTATE + mensagem) fica em e;
-- as conferências rodam depois, sem papel, para não depender do RLS de leitura.
CREATE TEMP TABLE e(k text PRIMARY KEY, erro text);
GRANT ALL ON e TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;
CREATE FUNCTION pg_temp.grava(_k text, _set text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO e VALUES (_k, pg_temp.err(format('UPDATE public.sales SET %s WHERE id = %L', _set,
    (SELECT id FROM v WHERE k = split_part(_k, ':', 1))))) $$;
GRANT SELECT ON v TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'gestor', 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', :'gestor', true), set_config('mt.ctx', '', true);
SET LOCAL ROLE authenticated;
-- (a) envio ao Financeiro com Resumo vazio e 2 parcelas só na Ocorrência.
SELECT pg_temp.grava('envio', 'status = ''ocorrencia_analise_financeiro''');
-- (b) edição de comissão e parceria em ocorrencia_pendente (gatilho AFTER).
SELECT pg_temp.grava('edicao', 'percentual_comissao = 6, valor_total_comissao = 18000, parceria_tipo = ''imobiliaria_externa'', parceria_nome = ''Parceira Exemplo'', parceria_percentual = 10, parceria_valor = 1800');
-- (c) Ocorrência vazia: edição herda a previsão do Resumo e depois o envio passa.
SELECT pg_temp.grava('vazia', 'valor_anunciado = 310000');
SELECT pg_temp.grava('vazia:envio', 'status = ''ocorrencia_analise_financeiro''');
-- (d) tudo vazio: a trava tem de recusar.
SELECT pg_temp.grava('trava', 'status = ''ocorrencia_analise_financeiro''');
-- Extras.
SELECT pg_temp.grava('devolvida', 'valor_anunciado = 290000, valor_total_comissao = 14500');
SELECT pg_temp.grava('assinatura', 'valor_anunciado = 290000');
SELECT pg_temp.grava('so_forma', 'valor_anunciado = 310000');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

CREATE FUNCTION pg_temp.erro(_k text) RETURNS text LANGUAGE sql AS $$ SELECT erro FROM e WHERE k = _k $$;
CREATE FUNCTION pg_temp.st(_k text) RETURNS text LANGUAGE sql AS
  $$ SELECT status::text FROM public.sales WHERE id = pg_temp.s(_k) $$;

-- (a)
SELECT pg_temp.ok(pg_temp.erro('envio') IS NULL, '(a) envio ao Financeiro aceito com parcelas só na Ocorrência [' || coalesce(pg_temp.erro('envio'), '-') || ']');
SELECT pg_temp.ok(pg_temp.st('envio') = 'ocorrencia_analise_financeiro', '(a) venda ficou em ocorrencia_analise_financeiro');
SELECT pg_temp.ok(pg_temp.prev('envio') = '7500.00|2027-01-10|PIX|7500|2027-02-10|TED',
  '(a) as 2 parcelas da Ocorrência continuam iguais após o envio [' || coalesce(pg_temp.prev('envio'), '-') || ']');
-- (b)
SELECT pg_temp.ok(pg_temp.erro('edicao') IS NULL, '(b) edição aceita [' || coalesce(pg_temp.erro('edicao'), '-') || ']');
SELECT pg_temp.ok(pg_temp.prev('edicao') = '7500.00|2027-01-10|PIX|7500|2027-02-10|TED',
  '(b) edição de comissão/parceria não apaga as parcelas da Ocorrência [' || coalesce(pg_temp.prev('edicao'), '-') || ']');
-- t_25ae4815 (Denis 03/12, "1a"): a Ocorrência é a fonte; a comissão dela (R$ 15.000 / 5%) não é sobrescrita.
SELECT pg_temp.ok((pg_temp.occ('edicao')).valor_comissao = 15000 AND (pg_temp.occ('edicao')).percentual_comissao = 5,
  '(b) comissão da Ocorrência preservada (R$ 15.000 / 5%), venda não sobrescreve (t_25ae4815)');
SELECT pg_temp.ok((SELECT count(*) = 1 AND min(valor) = 1800 FROM public.occurrence_partners
                    WHERE occurrence_id = (pg_temp.occ('edicao')).id AND from_sale),
  '(b) parceria continua sincronizada para a Ocorrência');
-- (c)
SELECT pg_temp.ok(pg_temp.erro('vazia') IS NULL AND pg_temp.erro('vazia:envio') IS NULL,
  '(c) edição e envio aceitos [' || coalesce(pg_temp.erro('vazia'), '-') || ' / ' || coalesce(pg_temp.erro('vazia:envio'), '-') || ']');
SELECT pg_temp.ok(pg_temp.prev('vazia') = '15000.00|2027-03-10|Boleto',
  '(c) Ocorrência sem parcelas herda a previsão do Resumo [' || coalesce(pg_temp.prev('vazia'), '-') || ']');
SELECT pg_temp.ok((pg_temp.occ('vazia')).valor_anunciado = 300000, '(c) anunciado já preenchido na Ocorrência é preservado (t_25ae4815)');
SELECT pg_temp.ok(pg_temp.st('vazia') = 'ocorrencia_analise_financeiro', '(c) venda foi ao Financeiro com a previsão herdada');
-- (d)
SELECT pg_temp.ok(coalesce(pg_temp.erro('trava'), '') LIKE '23514%Previsão de recebimento não informada%',
  '(d) trava de previsão incompleta continua bloqueando (23514) [' || coalesce(pg_temp.erro('trava'), '-') || ']');
SELECT pg_temp.ok(pg_temp.st('trava') = 'ocorrencia_pendente', '(d) venda continua em ocorrencia_pendente');
-- Extras: os outros status que sincronizam também preservam; parcela parcial conta como "não vazia".
SELECT pg_temp.ok(pg_temp.erro('devolvida') IS NULL AND pg_temp.prev('devolvida') = '15000.00|2027-01-10|PIX'
  AND (pg_temp.occ('devolvida')).valor_anunciado = 300000 AND (pg_temp.occ('devolvida')).valor_comissao = 15000,
  'devolvida ao gestor: edição preserva a parcela, o anunciado e a comissão da Ocorrência [' || coalesce(pg_temp.prev('devolvida'), '-') || ']');
SELECT pg_temp.ok(pg_temp.erro('assinatura') IS NULL AND pg_temp.prev('assinatura') = '15000.00|2027-01-10|PIX'
  AND (pg_temp.occ('assinatura')).valor_anunciado = 300000,
  'aguardando_assinatura: edição preserva a parcela e o anunciado da Ocorrência [' || coalesce(pg_temp.prev('assinatura'), '-') || ']');
SELECT pg_temp.ok(pg_temp.erro('so_forma') IS NULL AND pg_temp.prev('so_forma') = 'PIX',
  'Ocorrência com só a forma preenchida não é sobrescrita pelo Resumo [' || coalesce(pg_temp.prev('so_forma'), '-') || ']');

SELECT CASE WHEN ok THEN 'ok ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;
