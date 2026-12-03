-- Suíte da migration 20270203120000 (t_25ae4815, auditoria t_75233d5a C2/C7): depois que a Ocorrência existe,
-- ela é a fonte dos valores; a sincronização vinda da venda só preenche campo vazio. Roda DENTRO de transação
-- revertida (run-ocorrencia-fonte-dos-valores.sh). Dados fictícios.
-- Caso-modelo: negociado R$ 300.000, comissão 5% = R$ 15.000, pagamento com financiamento "Caixa".
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;

\set org 'e25ae481-0000-4000-8000-0000000000a0'
\set capt 'e25ae481-0000-4000-8000-000000000002'
\set gestor 'e25ae481-0000-4000-8000-000000000003'

-- Montagem (sem gatilhos, só nesta transação) -----------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org', 'teste-fonte-valores', 'Imobiliaria Exemplo Fonte', 'ativa', '00000000000191', '#112233', '#445566');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'capt', :'gestor']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (:'capt', 'Carlos Captador', 'capt-fonte@exemplo.test', true, :'org'),
  (:'gestor', 'Gustavo Gestor Admin', 'gestor-fonte@exemplo.test', true, :'org');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org', :'capt', true), (:'org', :'gestor', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'capt', 'corretor', :'org'), (:'gestor', 'gestor', :'org'), (:'gestor', 'admin', :'org');

-- Venda em _status (Resumo sem previsão) + Pagamento com financiamento "Caixa" + Ocorrência 'pendente' já
-- CORRIGIDA na aba Ocorrência: anunciado 298.000, 5,1% = R$ 15.300, financiamento "Banco Exemplo" R$ 210.000,
-- OBA marcado e previsão em 2 parcelas de R$ 7.650.
CREATE FUNCTION pg_temp.venda(_cod text, _status text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE _s uuid := gen_random_uuid(); _o uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_captador,
    coordenador_id, status, modalidade, imovel_id, codigo_interno, midia, valor_anunciado, valor_negociado,
    percentual_comissao, valor_total_comissao, percentual_remax, valor_remax, valor_comissao_captador)
  VALUES (_s, 'e25ae481-0000-4000-8000-0000000000a0', 'e25ae481-0000-4000-8000-000000000002',
    'e25ae481-0000-4000-8000-000000000002', 'Carlos Captador', 'e25ae481-0000-4000-8000-000000000003',
    _status::public.sale_status, 'padrao', 'QA-FV-' || _cod, '999999997-' || (ascii(_cod) - 60), 'Placa',
    300000, 300000, 5, 15000, 5, 15000, 9000);
  INSERT INTO public.sale_payment (sale_id, organization_id, tipo_pagamento, entrada_valor, financiamento,
    financiamento_valor, financiamento_banco, financiamento_correspondente, financiamento_previsao, oba_credito)
  VALUES (_s, 'e25ae481-0000-4000-8000-0000000000a0', 'financiamento', 100000, true,
    200000, 'Caixa', 'Corresp Venda', DATE '2027-01-20', false);
  INSERT INTO public.occurrences (id, sale_id, organization_id, status, aceita_financeiro, midia,
    valor_anunciado, valor_negociado, percentual_comissao, valor_comissao,
    financiamento, financiamento_valor, financiamento_banco, financiamento_correspondente,
    financiamento_previsao, oba_credito,
    prev_recebimento_valor, prev_recebimento_data, prev_recebimento_forma,
    prev_recebimento2_valor, prev_recebimento2_data, prev_recebimento2_forma)
  VALUES (_o, _s, 'e25ae481-0000-4000-8000-0000000000a0', 'pendente', false, 'Placa',
    298000, 300000, 5.1, 15300,
    true, 210000, 'Banco Exemplo', 'Corresp Ocorrencia', DATE '2027-02-20', true,
    7650, DATE '2027-01-10', 'PIX', 7650, DATE '2027-02-10', 'TED');
  INSERT INTO public.occurrence_commissions (occurrence_id, organization_id, papel, nome, user_id, valor,
    percentual, managed_by_sale)
  VALUES (_o, 'e25ae481-0000-4000-8000-0000000000a0', 'corretor_captador', 'Carlos Captador',
    'e25ae481-0000-4000-8000-000000000002', 9000, 60, true);
  RETURN _s;
END $$;

CREATE TEMP TABLE v(k text PRIMARY KEY, id uuid);
INSERT INTO v VALUES
  ('t1', pg_temp.venda('A', 'ocorrencia_pendente')),            -- teste 1 do relatório
  ('vazia', pg_temp.venda('B', 'ocorrencia_pendente')),         -- Ocorrência vazia herda tudo
  ('parcial', pg_temp.venda('C', 'ocorrencia_pendente')),       -- financiamento só com o banco
  ('desmarcado', pg_temp.venda('D', 'ocorrencia_pendente')),    -- financiamento desmarcado na Ocorrência
  ('parc', pg_temp.venda('E', 'ocorrencia_pendente')),          -- parceria corrigida na Ocorrência
  ('parc_rm', pg_temp.venda('I', 'ocorrencia_pendente')),       -- parceria removida na venda
  ('ordem', pg_temp.venda('F', 'ocorrencia_pendente')),         -- C7: envio direto com previsão só no Resumo
  ('devolvida', pg_temp.venda('G', 'ocorrencia_devolvida_gestor')),
  ('assinatura', pg_temp.venda('H', 'aguardando_assinatura'));
CREATE FUNCTION pg_temp.s(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM v WHERE k = _k $$;

-- 'vazia': Ocorrência sem valores, sem financiamento, sem previsão e sem parceria; Resumo com parceria no
-- outro lado (lado REMAX 2,5% = R$ 7.500; parceira 50% = R$ 7.500; captador R$ 4.500) e previsão de
-- R$ 7.500 (= 15.000 − parceria).
UPDATE public.occurrences SET valor_anunciado = NULL, valor_negociado = NULL, percentual_comissao = NULL,
       valor_comissao = NULL, financiamento = false, financiamento_valor = NULL, financiamento_banco = NULL,
       financiamento_correspondente = NULL, financiamento_previsao = NULL, oba_credito = false,
       prev_recebimento_valor = NULL, prev_recebimento_data = NULL, prev_recebimento_forma = NULL,
       prev_recebimento2_valor = NULL, prev_recebimento2_data = NULL, prev_recebimento2_forma = NULL
 WHERE sale_id = pg_temp.s('vazia');
UPDATE public.sales SET parceria_tipo = 'imobiliaria_externa', parceria_nome = 'Parceira Exemplo',
       parceria_percentual = 50, parceria_valor = 7500, percentual_remax = 2.5, valor_remax = 7500,
       valor_comissao_captador = 4500,
       previsao_recebimento_valor = 7500, previsao_recebimento_data = DATE '2027-03-10', previsao_recebimento_forma = 'Boleto'
 WHERE id = pg_temp.s('vazia');
-- 'parcial': financiamento marcado na Ocorrência só com o banco.
UPDATE public.occurrences SET financiamento_valor = NULL, financiamento_correspondente = '  ',
       financiamento_previsao = NULL, oba_credito = false
 WHERE sale_id = pg_temp.s('parcial');
-- 'desmarcado': a Ocorrência diz "sem financiamento" (só OBA marcado).
UPDATE public.occurrences SET financiamento = false, financiamento_valor = NULL, financiamento_banco = NULL,
       financiamento_correspondente = NULL, financiamento_previsao = NULL, oba_credito = true
 WHERE sale_id = pg_temp.s('desmarcado');
-- 'parc': venda com parceria R$ 1.500; linha da Ocorrência corrigida para R$ 2.000 e com e-mail, sem nome.
UPDATE public.sales SET parceria_tipo = 'imobiliaria_externa', parceria_nome = 'Parceira Exemplo',
       parceria_percentual = 10, parceria_valor = 1500
 WHERE id IN (pg_temp.s('parc'), pg_temp.s('parc_rm'));
INSERT INTO public.occurrence_partners (occurrence_id, organization_id, from_sale, tipo, nome, email, percentual, valor)
SELECT o.id, :'org', true, 'imobiliaria_externa', NULL, 'parceira@exemplo.test', 10, 2000
  FROM public.occurrences o WHERE o.sale_id IN (pg_temp.s('parc'), pg_temp.s('parc_rm'));
-- 'ordem': Ocorrência com valores e comissão iguais à venda, sem previsão; previsão só no Resumo.
UPDATE public.occurrences SET valor_comissao = 15000, percentual_comissao = 5,
       prev_recebimento_valor = NULL, prev_recebimento_data = NULL, prev_recebimento_forma = NULL,
       prev_recebimento2_valor = NULL, prev_recebimento2_data = NULL, prev_recebimento2_forma = NULL
 WHERE sale_id = pg_temp.s('ordem');
UPDATE public.sales SET previsao_recebimento_valor = 15000, previsao_recebimento_data = DATE '2027-03-10',
       previsao_recebimento_forma = 'Boleto'
 WHERE id = pg_temp.s('ordem');
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.occ(_k text) RETURNS public.occurrences LANGUAGE sql AS
  $$ SELECT o FROM public.occurrences o WHERE o.sale_id = pg_temp.s(_k) $$;
CREATE FUNCTION pg_temp.prev(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', o.prev_recebimento_valor, o.prev_recebimento_data, o.prev_recebimento_forma,
                        o.prev_recebimento2_valor, o.prev_recebimento2_data, o.prev_recebimento2_forma,
                        o.prev_recebimento3_valor, o.prev_recebimento3_data, o.prev_recebimento3_forma)
    FROM public.occurrences o WHERE o.sale_id = pg_temp.s(_k) $$;
-- Valores + financiamento da Ocorrência numa linha (para comparar de uma vez).
CREATE FUNCTION pg_temp.val(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', o.valor_anunciado, o.valor_negociado, o.percentual_comissao, o.valor_comissao,
                        o.financiamento, o.financiamento_valor, o.financiamento_banco,
                        nullif(btrim(o.financiamento_correspondente), ''), o.financiamento_previsao, o.oba_credito)
    FROM public.occurrences o WHERE o.sale_id = pg_temp.s(_k) $$;
CREATE FUNCTION pg_temp.st(_k text) RETURNS text LANGUAGE sql AS
  $$ SELECT status::text FROM public.sales WHERE id = pg_temp.s(_k) $$;
CREATE FUNCTION pg_temp.parc(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT count(*) || ':' || coalesce(string_agg(concat_ws('|', p.tipo, p.nome, p.email, p.percentual, p.valor), ';'), '')
    FROM public.occurrence_partners p WHERE p.occurrence_id = (pg_temp.occ(_k)).id AND p.from_sale $$;

-- Gravações como a tela: o gestor logado. Resultado de cada uma (NULL = aceita) fica em e.
CREATE TEMP TABLE e(k text PRIMARY KEY, erro text);
GRANT ALL ON e TO authenticated;
GRANT SELECT ON v TO authenticated;
CREATE FUNCTION pg_temp.faz(_k text, _sql text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO e VALUES (_k, pg_temp.err(replace(_sql, '$S', quote_literal((SELECT id FROM v WHERE k = split_part(_k, ':', 1)))))) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'gestor', 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', :'gestor', true), set_config('mt.ctx', '', true);
SET LOCAL ROLE authenticated;
-- Teste 1 do relatório: salvar Resumo (muda o anunciado da venda), Pagamento SEM mudança, extras e enviar.
SELECT pg_temp.faz('t1:resumo', 'UPDATE public.sales SET valor_anunciado = 305000 WHERE id = $S');
SELECT pg_temp.faz('t1:pagamento', 'UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = $S');
SELECT pg_temp.faz('t1:extras', 'INSERT INTO public.sale_commission_extras (sale_id, papel, nome, user_id, origem, valor)
  VALUES ($S, ''outro'', ''Carlos Captador'', ''e25ae481-0000-4000-8000-000000000002'', ''imobiliaria'', 300)');
SELECT pg_temp.faz('t1:envio', 'SELECT public.change_sale_status($S, ''ocorrencia_analise_financeiro'')');
-- Ocorrência vazia: o Pagamento sem mudança dispara a sincronização, que preenche tudo; depois o envio.
SELECT pg_temp.faz('vazia', 'UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = $S');
SELECT pg_temp.faz('vazia:envio', 'SELECT public.change_sale_status($S, ''ocorrencia_analise_financeiro'')');
SELECT pg_temp.faz('parcial', 'UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = $S');
SELECT pg_temp.faz('desmarcado', 'UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = $S');
SELECT pg_temp.faz('parc', 'UPDATE public.sales SET parceria_valor = 1600 WHERE id = $S');
SELECT pg_temp.faz('parc_rm', 'UPDATE public.sales SET parceria_tipo = NULL, parceria_nome = NULL, parceria_percentual = NULL, parceria_valor = NULL WHERE id = $S');
-- C7: envio direto; a previsão está só no Resumo (a cópia precisa rodar antes da validação).
SELECT pg_temp.faz('ordem', 'SELECT public.change_sale_status($S, ''ocorrencia_analise_financeiro'')');
SELECT pg_temp.faz('devolvida', 'UPDATE public.sales SET valor_anunciado = 290000, valor_total_comissao = 14500, percentual_comissao = 4.83 WHERE id = $S');
SELECT pg_temp.faz('assinatura', 'UPDATE public.sales SET valor_anunciado = 290000 WHERE id = $S');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
CREATE FUNCTION pg_temp.erro(_k text) RETURNS text LANGUAGE sql AS $$ SELECT erro FROM e WHERE k = _k $$;

-- Teste 1 ------------------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.erro('t1:resumo') IS NULL AND pg_temp.erro('t1:pagamento') IS NULL AND pg_temp.erro('t1:extras') IS NULL,
  'teste 1: Resumo, Pagamento sem mudança e extras aceitos [' || coalesce(pg_temp.erro('t1:resumo'), '-') || ' / '
  || coalesce(pg_temp.erro('t1:pagamento'), '-') || ' / ' || coalesce(pg_temp.erro('t1:extras'), '-') || ']');
SELECT pg_temp.ok(pg_temp.erro('t1:envio') IS NULL AND pg_temp.st('t1') = 'ocorrencia_analise_financeiro',
  'teste 1: envio ao Financeiro aceito [' || coalesce(pg_temp.erro('t1:envio'), '-') || ']');
SELECT pg_temp.ok(pg_temp.val('t1') = '298000.00|300000.00|5.100|15300.00|t|210000.00|Banco Exemplo|Corresp Ocorrencia|2027-02-20|t',
  'teste 1: valores, comissão, financiamento e OBA corrigidos na Ocorrência não somem [' || coalesce(pg_temp.val('t1'), '-') || ']');
SELECT pg_temp.ok(pg_temp.prev('t1') = '7650.00|2027-01-10|PIX|7650|2027-02-10|TED',
  'teste 1: previsão da Ocorrência não some [' || coalesce(pg_temp.prev('t1'), '-') || ']');
SELECT pg_temp.ok((SELECT count(*) = 1 FROM public.occurrence_commissions c
                    WHERE c.occurrence_id = (pg_temp.occ('t1')).id AND c.managed_by_sale AND c.papel = 'outro' AND c.valor = 300),
  'teste 1: divisão da comissão continua vindo da venda (extra chegou à Ocorrência)');
-- Ocorrência vazia herda ------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.erro('vazia') IS NULL AND pg_temp.erro('vazia:envio') IS NULL AND pg_temp.st('vazia') = 'ocorrencia_analise_financeiro',
  'vazia: Pagamento e envio aceitos [' || coalesce(pg_temp.erro('vazia'), '-') || ' / ' || coalesce(pg_temp.erro('vazia:envio'), '-') || ']');
SELECT pg_temp.ok(pg_temp.val('vazia') = '300000.00|300000.00|5.000|15000.00|t|200000.00|Caixa|Corresp Venda|2027-01-20|f',
  'vazia: Ocorrência sem valores herda valores, comissão e financiamento da venda [' || coalesce(pg_temp.val('vazia'), '-') || ']');
SELECT pg_temp.ok(pg_temp.prev('vazia') = '7500.00|2027-03-10|Boleto',
  'vazia: herda a previsão do Resumo [' || coalesce(pg_temp.prev('vazia'), '-') || ']');
SELECT pg_temp.ok(pg_temp.parc('vazia') = '1:imobiliaria_externa|Parceira Exemplo|50.000|7500.00',
  'vazia: herda a parceria da venda [' || coalesce(pg_temp.parc('vazia'), '-') || ']');
-- Financiamento parcial / desmarcado ---------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.erro('parcial') IS NULL
  AND pg_temp.val('parcial') = '298000.00|300000.00|5.100|15300.00|t|200000.00|Banco Exemplo|Corresp Venda|2027-01-20|f',
  'parcial: mantém o banco da Ocorrência e só completa valor, correspondente e previsão vazios [' || coalesce(pg_temp.val('parcial'), '-') || ']');
SELECT pg_temp.ok(pg_temp.erro('desmarcado') IS NULL
  AND pg_temp.val('desmarcado') = '298000.00|300000.00|5.100|15300.00|f|t',
  'desmarcado: "sem financiamento" na Ocorrência não volta a ser marcado pelo Pagamento [' || coalesce(pg_temp.val('desmarcado'), '-') || ']');
-- Parceria -----------------------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.erro('parc') IS NULL AND pg_temp.parc('parc') = '1:imobiliaria_externa|Parceira Exemplo|parceira@exemplo.test|10.000|2000.00',
  'parceria: valor corrigido na Ocorrência fica; só o nome vazio é preenchido; sem linha duplicada [' || coalesce(pg_temp.parc('parc'), '-') || ']');
SELECT pg_temp.ok(pg_temp.erro('parc_rm') IS NULL AND pg_temp.parc('parc_rm') = '0:',
  'parceria: removida na venda, a linha vinda da venda sai da Ocorrência (como antes) [' || coalesce(pg_temp.erro('parc_rm'), '-') || ']');
-- C7 --------------------------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.erro('ordem') IS NULL AND pg_temp.st('ordem') = 'ocorrencia_analise_financeiro'
  AND pg_temp.prev('ordem') = '15000.00|2027-03-10|Boleto',
  'C7: envio direto copia a previsão do Resumo ANTES da validação e é aceito [' || coalesce(pg_temp.erro('ordem'), '-') || ']');
-- Outros status que sincronizam ------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.erro('devolvida') IS NULL AND pg_temp.val('devolvida') = '298000.00|300000.00|5.100|15300.00|t|210000.00|Banco Exemplo|Corresp Ocorrencia|2027-02-20|t',
  'devolvida ao gestor: edição no Resumo não sobrescreve a Ocorrência [' || coalesce(pg_temp.erro('devolvida'), pg_temp.val('devolvida')) || ']');
SELECT pg_temp.ok(pg_temp.erro('assinatura') IS NULL AND (pg_temp.occ('assinatura')).valor_anunciado = 298000,
  'aguardando_assinatura: edição no Resumo não sobrescreve a Ocorrência [' || coalesce(pg_temp.erro('assinatura'), '-') || ']');

-- Ordem dos gatilhos (snapshot): falha se aparecer gatilho novo ou se o nome/ordem mudar sem atualizar aqui.
CREATE FUNCTION pg_temp.trg(_t text, _when text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(t.tgname, ',' ORDER BY t.tgname) FROM pg_trigger t
   WHERE t.tgrelid = ('public.' || _t)::regclass AND NOT t.tgisinternal
     AND CASE WHEN t.tgtype & 2 = 2 THEN 'BEFORE' ELSE 'AFTER' END = _when $$;
SELECT pg_temp.ok(pg_temp.trg('sales', 'BEFORE') =
  'enforce_co_leader_sale_scope,enforce_matricula_descricao,trg_00_org,trg_a_sales_sync_antes_financeiro_status,'
  'trg_bloquear_avanco_a_midia,trg_bloquear_avanco_com_previsao_incompleta,trg_bloquear_avanco_sem_endereco,'
  'trg_bloquear_avanco_sem_ficha_imovel,trg_bloquear_pagamento_inconsistente,trg_bloquear_participante_sem_cadastro,'
  'trg_sales_comissao_lock,trg_sales_ficha_confirmacao,trg_sales_proteger_vinculo_captacao,trg_sales_updated,'
  'trg_validar_data_venda_lancamento_mes_atual,trg_validar_distribuicao_aprovar_gestor,'
  'trg_validar_distribuicao_concluir_lancamento,trg_validate_sale_status',
  'ordem: gatilhos BEFORE de sales (cópia antes da validação) [' || coalesce(pg_temp.trg('sales', 'BEFORE'), '-') || ']');
SELECT pg_temp.ok(pg_temp.trg('sales', 'AFTER') =
  'audit_operational_impersonation,trg_bloquear_valor_negociado_inconsistente,trg_destravar_ocorrencia_ao_devolver_gestor,'
  'trg_record_sale_juridico_reached,trg_sales_captacao_historico,trg_sales_sync_antes_financeiro,'
  'trg_zz_clicksign_saiu_assinatura,trg_zz_mural_conquistas,trg_zz_pc_audit,zz_venda_distribuicao',
  'ordem: gatilhos AFTER de sales [' || coalesce(pg_temp.trg('sales', 'AFTER'), '-') || ']');
SELECT pg_temp.ok(pg_temp.trg('sale_payment', 'BEFORE') = 'trg_00_org'
  AND pg_temp.trg('sale_payment', 'AFTER') = 'audit_operational_impersonation,trg_bloquear_edicao_pagamento_inconsistente,trg_sale_payment_sync_ocorrencia,trg_zz_pc_audit',
  'ordem: gatilhos de sale_payment [' || coalesce(pg_temp.trg('sale_payment', 'AFTER'), '-') || ']');
SELECT pg_temp.ok(pg_temp.trg('sale_commission_extras', 'BEFORE') = 'trg_00_org,trg_bloquear_participacao_extra_vazia,trg_validar_percentual_valor_comissao_lancamento'
  AND pg_temp.trg('sale_commission_extras', 'AFTER') = 'audit_operational_impersonation,trg_sale_commission_extras_sync_ocorrencia,trg_zz_pc_audit,zz_venda_distribuicao',
  'ordem: gatilhos de sale_commission_extras [' || coalesce(pg_temp.trg('sale_commission_extras', 'AFTER'), '-') || ']');
SELECT pg_temp.ok((SELECT p.proname FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                    WHERE t.tgrelid = 'public.sales'::regclass AND t.tgname = 'trg_a_sales_sync_antes_financeiro_status') = 'trg_sales_sync_antes_financeiro',
  'ordem: o gatilho renomeado chama a mesma função de antes');

-- Funções sem chamador removidas; sincronização continua fechada para usuários.
SELECT pg_temp.ok(to_regprocedure('public.sincronizar_previsao_ocorrencia_pendente(uuid)') IS NULL
  AND to_regprocedure('public.trg_sincronizar_previsao_ocorrencia_pendente()') IS NULL
  AND to_regprocedure('public.sincronizar_base_financeira_ocorrencia(uuid)') IS NULL,
  'as 3 funções sem chamador foram removidas');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.sincronizar_ocorrencia_antes_financeiro(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.sincronizar_ocorrencia_antes_financeiro(uuid)', 'EXECUTE')
  AND (SELECT prosecdef FROM pg_proc WHERE oid = 'public.sincronizar_ocorrencia_antes_financeiro(uuid)'::regprocedure),
  'sincronizar_ocorrencia_antes_financeiro continua SECURITY DEFINER e sem EXECUTE para authenticated/anon');

SELECT CASE WHEN ok THEN 'ok ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;
