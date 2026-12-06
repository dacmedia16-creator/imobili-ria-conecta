-- Lote A (t_d4b69854): fixture SINTÉTICA org A × org B para o aviso Clicksign de venda sem usuário e para a
-- sincronização da Ocorrência sem usuário. Roda DENTRO da transação revertida de
-- run-clicksign-aviso-venda-sem-usuario.sh, ANTES da migration (guarda o "antes" para comparar). Dados fictícios.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE antes(k text PRIMARY KEY, v text);
GRANT ALL ON r, antes TO authenticated, service_role, mt_1b_definer;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
-- Pessoa fictícia pelo apelido (k) e o apelido pelo id (para mensagens legíveis, sem nomes reais).
CREATE TEMP TABLE pessoa(k text PRIMARY KEY, id uuid UNIQUE);
GRANT ALL ON pessoa TO authenticated, service_role, mt_1b_definer;
INSERT INTO pessoa VALUES
  ('capt',      'd4b69854-0000-4000-8000-0000000000a1'), -- corretor captador (equipe A1)
  ('vend',      'd4b69854-0000-4000-8000-0000000000a2'), -- corretor vendedor (por engano em equipe da org B)
  ('extra',     'd4b69854-0000-4000-8000-0000000000a3'), -- extra corretor_vendedor
  ('lider',     'd4b69854-0000-4000-8000-0000000000a4'), -- líder da equipe A1
  ('colider',   'd4b69854-0000-4000-8000-0000000000a5'), -- co-líder da equipe A1
  ('criador',   'd4b69854-0000-4000-8000-0000000000a6'), -- quem enviou à Clicksign (gestor/admin)
  ('inativo',   'd4b69854-0000-4000-8000-0000000000a7'), -- extra corretor_captador com perfil inativo
  ('lanc',      'd4b69854-0000-4000-8000-0000000000a8'), -- corretor_id da venda de lançamento
  ('legado',    'd4b69854-0000-4000-8000-0000000000a9'), -- corretor_id da venda sem captador/vendedor
  ('gestor_x',  'd4b69854-0000-4000-8000-0000000000aa'), -- extra de papel gestor (não é corretor)
  ('b_corr',    'd4b69854-0000-4000-8000-0000000000b1'), -- corretor da org B
  ('b_lider',   'd4b69854-0000-4000-8000-0000000000b2'), -- líder de equipe da org B
  ('b_extra',   'd4b69854-0000-4000-8000-0000000000b3'), -- extra da org B grudado na venda da A
  ('b_colider', 'd4b69854-0000-4000-8000-0000000000b4'); -- co-líder (org B) grudado na equipe A1
CREATE FUNCTION pg_temp.p(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM pessoa WHERE k = _k $$;
-- Lista ordenada de apelidos (k) para um conjunto de ids.
CREATE FUNCTION pg_temp.nomes(_ids uuid[]) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(coalesce(p.k, '?'), ',' ORDER BY coalesce(p.k, '?')), '')
    FROM unnest(_ids) u LEFT JOIN pessoa p ON p.id = u $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role, mt_1b_definer;

\set orgA 'd4b69854-0000-4000-8000-00000000a0a0'
\set orgB 'd4b69854-0000-4000-8000-00000000b0b0'

SET LOCAL session_replication_role = replica;  -- só para montar o cenário (inclui os vínculos "por engano")
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (:'orgA', 'teste-lote-a-org-a', 'Imobiliaria Exemplo A', 'ativa'),
  (:'orgB', 'teste-lote-a-org-b', 'Imobiliaria Exemplo B', 'ativa');
INSERT INTO auth.users (id) SELECT id FROM pessoa;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
SELECT id, 'Pessoa ' || k, k || '@exemplo.test', k <> 'inativo',
       CASE WHEN k LIKE 'b\_%' THEN :'orgB'::uuid ELSE :'orgA'::uuid END FROM pessoa;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
SELECT CASE WHEN k LIKE 'b\_%' THEN :'orgB'::uuid ELSE :'orgA'::uuid END, id, k <> 'inativo' FROM pessoa;
INSERT INTO public.user_roles (user_id, role, organization_id)
SELECT id, CASE WHEN k IN ('criador') THEN 'gestor' WHEN k IN ('lider', 'b_lider') THEN 'team_leader' ELSE 'corretor' END::public.app_role,
       CASE WHEN k LIKE 'b\_%' THEN :'orgB'::uuid ELSE :'orgA'::uuid END FROM pessoa;
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (pg_temp.p('criador'), 'admin', :'orgA');

-- Equipes: A1 (líder 'lider', membro 'capt', co-líderes 'colider' da A e 'b_colider' gravado com org B).
-- B1 (org B, líder 'b_lider') com 'vend' como membro gravado na org B (vínculo por engano).
INSERT INTO public.teams (id, organization_id, lider_id, nome) VALUES
  ('d4b69854-0000-4000-8000-00000000e0a1', :'orgA', pg_temp.p('lider'), 'Equipe Exemplo A1'),
  ('d4b69854-0000-4000-8000-00000000e0b1', :'orgB', pg_temp.p('b_lider'), 'Equipe Exemplo B1');
INSERT INTO public.team_members (team_id, organization_id, membro_id) VALUES
  ('d4b69854-0000-4000-8000-00000000e0a1', :'orgA', pg_temp.p('capt')),
  ('d4b69854-0000-4000-8000-00000000e0b1', :'orgB', pg_temp.p('vend'));
INSERT INTO public.team_co_leaders (team_id, organization_id, user_id) VALUES
  ('d4b69854-0000-4000-8000-00000000e0a1', :'orgA', pg_temp.p('colider')),
  ('d4b69854-0000-4000-8000-00000000e0a1', :'orgB', pg_temp.p('b_colider'));

-- Vendas (todas fictícias):
--  v_padrao (A): captador 'capt', vendedor 'vend', corretor_id 'capt'; extras: corretor_vendedor 'extra',
--    corretor_captador 'inativo' (perfil inativo), gestor 'gestor_x' (não corretor), corretor_captador 'b_extra'
--    gravado com org B (por engano).
--  v_lanc (A, lançamento): corretor_id 'lanc'; captador 'capt' e extra 'extra' NÃO contam no lançamento.
--  v_legado (A): sem captador/vendedor/extras -> corretor_id 'legado'.
--  v_b (B): corretor da org B.
CREATE TEMP TABLE v(k text PRIMARY KEY, id uuid);
GRANT ALL ON v TO authenticated, service_role, mt_1b_definer;
INSERT INTO v VALUES ('v_padrao', 'd4b69854-0000-4000-8000-0000000005a1'), ('v_lanc', 'd4b69854-0000-4000-8000-0000000005a2'),
  ('v_legado', 'd4b69854-0000-4000-8000-0000000005a3'), ('v_b', 'd4b69854-0000-4000-8000-0000000005b1');
CREATE FUNCTION pg_temp.s(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM v WHERE k = _k $$;
GRANT EXECUTE ON FUNCTION pg_temp.s(text) TO authenticated, service_role, mt_1b_definer;
INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_vendedor_id, modalidade, status, imovel_id) VALUES
  (pg_temp.s('v_padrao'), :'orgA', pg_temp.p('capt'), pg_temp.p('capt'), pg_temp.p('vend'), 'padrao', 'aguardando_assinatura', 'QA-LA-1'),
  (pg_temp.s('v_lanc'), :'orgA', pg_temp.p('lanc'), pg_temp.p('capt'), NULL, 'lancamento', 'aguardando_assinatura', 'QA-LA-2'),
  (pg_temp.s('v_legado'), :'orgA', pg_temp.p('legado'), NULL, NULL, 'padrao', 'aguardando_assinatura', 'QA-LA-3'),
  (pg_temp.s('v_b'), :'orgB', pg_temp.p('b_corr'), pg_temp.p('b_corr'), NULL, 'padrao', 'aguardando_assinatura', 'QA-LA-4');
INSERT INTO public.sale_commission_extras (sale_id, organization_id, papel, user_id, origem) VALUES
  (pg_temp.s('v_padrao'), :'orgA', 'corretor_vendedor', pg_temp.p('extra'), 'vendedor'),
  (pg_temp.s('v_padrao'), :'orgA', 'corretor_captador', pg_temp.p('inativo'), 'captador'),
  (pg_temp.s('v_padrao'), :'orgA', 'gestor', pg_temp.p('gestor_x'), 'imobiliaria'),
  (pg_temp.s('v_padrao'), :'orgB', 'corretor_captador', pg_temp.p('b_extra'), 'captador'),
  (pg_temp.s('v_lanc'), :'orgA', 'corretor_vendedor', pg_temp.p('extra'), 'vendedor');

-- Captação (A) do 'capt' para a regressão do aviso de captação.
INSERT INTO public.exclusive_captures (id, organization_id, captor_id, created_by, template, status)
  VALUES ('d4b69854-0000-4000-8000-0000000c0a01', :'orgA', pg_temp.p('capt'), pg_temp.p('capt'), 'campolim', 'em_assinatura');

-- Envelopes em "sending" (o teste ponta a ponta passa para "running" sem usuário).
CREATE TEMP TABLE env(k text PRIMARY KEY, id uuid);
GRANT ALL ON env TO authenticated, service_role, mt_1b_definer;
INSERT INTO env VALUES ('e_padrao', 'd4b69854-0000-4000-8000-00000000ee01'), ('e_lanc', 'd4b69854-0000-4000-8000-00000000ee02'),
  ('e_legado', 'd4b69854-0000-4000-8000-00000000ee03'), ('e_ab', 'd4b69854-0000-4000-8000-00000000ee04'),
  ('e_cap', 'd4b69854-0000-4000-8000-00000000ee05');
CREATE FUNCTION pg_temp.e(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM env WHERE k = _k $$;
GRANT EXECUTE ON FUNCTION pg_temp.e(text) TO authenticated, service_role, mt_1b_definer;
INSERT INTO public.clicksign_envelopes (id, organization_id, origem, sale_id, capture_id, source_document_id, status,
    is_test, signers, created_by, envelope_key, document_key) VALUES
  (pg_temp.e('e_padrao'), :'orgA', 'venda', pg_temp.s('v_padrao'), NULL, gen_random_uuid(), 'sending', true, '[]', pg_temp.p('criador'), gen_random_uuid()::text, gen_random_uuid()::text),
  (pg_temp.e('e_lanc'), :'orgA', 'venda', pg_temp.s('v_lanc'), NULL, gen_random_uuid(), 'sending', true, '[]', pg_temp.p('criador'), gen_random_uuid()::text, gen_random_uuid()::text),
  (pg_temp.e('e_legado'), :'orgA', 'venda', pg_temp.s('v_legado'), NULL, gen_random_uuid(), 'sending', true, '[]', pg_temp.p('criador'), gen_random_uuid()::text, gen_random_uuid()::text),
  -- Envelope da org A apontando (por engano) para a venda da org B.
  (pg_temp.e('e_ab'), :'orgA', 'venda', pg_temp.s('v_b'), NULL, gen_random_uuid(), 'sending', true, '[]', pg_temp.p('criador'), gen_random_uuid()::text, gen_random_uuid()::text),
  (pg_temp.e('e_cap'), :'orgA', 'captacao', NULL, 'd4b69854-0000-4000-8000-0000000c0a01', gen_random_uuid(), 'sending', true, '[]', pg_temp.p('criador'), gen_random_uuid()::text, gen_random_uuid()::text);

-- ===== Sincronização da Ocorrência (e) =====
-- Vendas com Ocorrência 'pendente' VAZIA (sem valores) e Pagamento com financiamento "Caixa":
--   s_srv: gatilho disparado SEM usuário (service_role); s_user0/s_user1: gestor logado da org A antes/depois da
--   migration (resultado tem de ser igual); s_gate: chamada direta com usuário da org B (não pode alterar).
-- Vendas em análise do Financeiro, Ocorrência 3% / R$ 5.400: a_srv (sem usuário), a_gate (usuário da org B).
CREATE TEMP SEQUENCE cod_seq START 11;
CREATE FUNCTION pg_temp.venda_occ(_k text, _status text, _occ_vazia boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE _s uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_captador, coordenador_id,
    status, modalidade, imovel_id, codigo_interno, midia, valor_anunciado, valor_negociado, percentual_comissao,
    valor_total_comissao, percentual_remax, valor_remax, valor_comissao_captador)
  VALUES (_s, 'd4b69854-0000-4000-8000-00000000a0a0', pg_temp.p('capt'), pg_temp.p('capt'), 'Pessoa capt',
    pg_temp.p('criador'), _status::public.sale_status, 'padrao', 'QA-LA-' || _k, '999999996-' || lpad(nextval('pg_temp.cod_seq')::text, 2, '0'),
    'Placa', 300000, 300000, CASE WHEN _occ_vazia THEN 5 ELSE 3 END, CASE WHEN _occ_vazia THEN 15000 ELSE 5400 END,
    5, 15000, 9000);
  INSERT INTO public.sale_payment (sale_id, organization_id, tipo_pagamento, entrada_valor, financiamento,
    financiamento_valor, financiamento_banco, financiamento_correspondente, financiamento_previsao, oba_credito)
  VALUES (_s, 'd4b69854-0000-4000-8000-00000000a0a0', 'financiamento', 100000, true, 200000, 'Caixa', 'Corresp Venda',
    DATE '2027-01-20', false);
  INSERT INTO public.occurrences (sale_id, organization_id, status, aceita_financeiro, midia, valor_anunciado,
    valor_negociado, percentual_comissao, valor_comissao)
  VALUES (_s, 'd4b69854-0000-4000-8000-00000000a0a0', 'pendente', false, 'Placa',
    CASE WHEN _occ_vazia THEN NULL ELSE 300000 END, CASE WHEN _occ_vazia THEN NULL ELSE 300000 END,
    CASE WHEN _occ_vazia THEN NULL ELSE 3 END, CASE WHEN _occ_vazia THEN NULL ELSE 5400 END);
  INSERT INTO v VALUES (_k, _s);
  RETURN _s;
END $$;
SELECT pg_temp.venda_occ(k, st, vz) FROM (VALUES ('s_srv', 'ocorrencia_pendente', true), ('s_user0', 'ocorrencia_pendente', true),
  ('s_user1', 'ocorrencia_pendente', true), ('s_gate', 'ocorrencia_pendente', true),
  ('a_srv', 'ocorrencia_analise_financeiro', false), ('a_gate', 'ocorrencia_analise_financeiro', false)) x(k, st, vz);
SET LOCAL session_replication_role = origin;

-- Ocorrência numa linha (valores + financiamento + nº de linhas de comissão vindas da venda).
CREATE FUNCTION pg_temp.occ(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', o.valor_anunciado, o.valor_negociado, o.percentual_comissao, o.valor_comissao,
    o.financiamento, o.financiamento_valor, o.financiamento_banco, o.financiamento_previsao,
    (SELECT count(*) FROM public.occurrence_commissions c WHERE c.occurrence_id = o.id AND c.managed_by_sale))
  FROM public.occurrences o WHERE o.sale_id = pg_temp.s(_k) $$;
GRANT EXECUTE ON FUNCTION pg_temp.occ(text) TO authenticated, service_role, mt_1b_definer;
CREATE FUNCTION pg_temp.jwt(_k text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN _k IS NULL THEN '' ELSE
           json_build_object('sub', pg_temp.p(_k), 'role', 'authenticated')::text END, true),
         set_config('request.jwt.claim.sub', coalesce(pg_temp.p(_k)::text, ''), true),
         set_config('mt.ctx', '', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.jwt(text) TO authenticated, service_role, mt_1b_definer;

-- Destinos do aviso calculados SEM usuário (service_role, sem request.jwt.claims), antes da migration.
SELECT pg_temp.jwt(NULL);
SET LOCAL ROLE service_role;
INSERT INTO antes SELECT 'dest:' || x.k, pg_temp.nomes(ARRAY(
    SELECT public.clicksign_aviso_destinos(e, NULL) FROM public.clicksign_envelopes e WHERE e.id = x.id))
  FROM env x;
RESET ROLE;
-- Mesmo cálculo como postgres sem claims (rotina do servidor).
INSERT INTO antes SELECT 'pg:' || x.k, pg_temp.nomes(ARRAY(
    SELECT public.clicksign_aviso_destinos(e, NULL) FROM public.clicksign_envelopes e WHERE e.id = x.id))
  FROM env x;
-- Ocorrência com o gestor logado da org A ANTES da migration (referência do "resultado igual ao atual").
GRANT SELECT ON v TO authenticated;
SELECT pg_temp.jwt('criador');
SET LOCAL ROLE authenticated;
INSERT INTO antes VALUES ('user0:erro', pg_temp.err(format(
  'UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = %L', pg_temp.s('s_user0'))));
RESET ROLE;
SELECT pg_temp.jwt(NULL);
INSERT INTO antes VALUES ('user0', pg_temp.occ('s_user0'));
\echo [fixture ok]
