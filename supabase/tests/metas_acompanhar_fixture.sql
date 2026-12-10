-- Montagem fictícia da suíte metas_acompanhar.sql (migration 20270415120000, t_adae31fd). Só banco descartável.
-- Roda DEPOIS de metas_quadro_fixture.sql (pessoas/equipes) e da migration 20270328130000 (tabela de ajustes), e
-- ANTES da migration nova. Nenhuma pessoa real; IDs fixos e legíveis. Valores em R$ fictícios.
--
-- Pessoas extras: fin = financeiro da imobiliária A.
-- Vendas da imobiliária A (status → entra no "em andamento"?):
--   S1 aguardando_assinatura, sem ocorrência → ENTRA. captador c_a1 (líquido 9.000) + extra c_a1 200;
--      vendedor c_a2 (líquido 8.000) + extra SEM CADASTRO confirmado 3.000 no nome do c_a2 (parceria externa sem
--      cadastro: fica fora da comissão e reduz o VGV próprio); indicador do captador tl_a 1.000; líder do vendedor
--      gest_a 500. VGV 500.000, comissão bruta 30.000 → VGV próprio 500.000 × 27.000 ÷ 30.000 = 450.000.
--   S2 contrato_assinado COM evento de assinatura (está em vendas_comerciais_validas = base do Concluído), sem
--      ocorrência → NÃO entra. captador c_a1 líquido 5.000.
--   S3 cancelada → NÃO entra (c_a1 7.000).   S4 arquivada → NÃO entra (c_a1 11.000).
--   S5 enviada_revisao COM ocorrência → NÃO entra (c_a1 13.000).
--   S6 enviada_revisao, sem ocorrência → ENTRA: captador c_b1 (equipe B) 4.000.
--   S8 rascunho, sem ocorrência → ENTRA: c_a3 captou E vendeu (2.000 + 3.000; lados = 2); VGV 300.000, bruta 15.000,
--      parceria externa da venda 3.000 → VGV próprio 300.000 × 12.000 ÷ 15.000 = 240.000.
-- Venda da imobiliária B: S7 aguardando_assinatura → captador c_orgb 6.000.
-- Captações exclusivas da imobiliária A (módulo ligado), todas de c_a1: rascunho, devolvida, enviada, em_assinatura
--   (4 em fluxo) + aprovada + enviada descartada + enviada finalizada/arquivada (3 fora). Uma em fluxo de c_orgb na B
--   (módulo da B desligado → captacoes null).
-- Ajustes de meta já gravados (para provar que o rollback não toca metas_quadro_ajuste): c_a1 e c_b1.
\set fin    'a9000000-0000-4000-8000-00000000000f'
\set s1 'a9000000-0000-4000-8000-0000000005a1'
\set s2 'a9000000-0000-4000-8000-0000000005a2'
\set s3 'a9000000-0000-4000-8000-0000000005a3'
\set s4 'a9000000-0000-4000-8000-0000000005a4'
\set s5 'a9000000-0000-4000-8000-0000000005a5'
\set s6 'a9000000-0000-4000-8000-0000000005a6'
\set s7 'b9000000-0000-4000-8000-0000000005b7'
\set s8 'a9000000-0000-4000-8000-0000000005a8'

INSERT INTO pessoas VALUES ('fin', :'fin');
INSERT INTO ids VALUES ('fin', :'fin'), ('s1', :'s1'), ('s2', :'s2'), ('s3', :'s3'), ('s4', :'s4'), ('s5', :'s5'),
  ('s6', :'s6'), ('s7', :'s7'), ('s8', :'s8');

SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id) VALUES (:'fin');
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  VALUES (:'fin', 'Pessoa MQ fin', 'fin@mq.test', true, :'org_a');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (:'org_a', :'fin', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (:'fin', 'financeiro', :'org_a');

INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (:'org_a', 'captacao_exclusiva', true);

-- Valores de comissão gravados na venda; a distribuição (liquido_captador/vendedor, parceria_externa) é calculada
-- pela função oficial venda_distribuicao_recalcular (calcular_distribuicao_venda), como service_role, no fim.
-- S1: captador 10.200 − indicador 1.000 − extra do lado captador 200 = líquido 9.000; vendedor 8.000.
-- S8: parceria externa da venda 3.000 (imobiliária externa); captador 2.000, vendedor 3.000.
INSERT INTO public.sales (id, organization_id, corretor_id, status, modalidade, valor_negociado, valor_total_comissao,
                          corretor_captador_id, corretor_vendedor_id, valor_comissao_captador, valor_comissao_vendedor,
                          indicador_captador_id, valor_comissao_indicador_captador, lider_vendedor_id,
                          valor_comissao_lider_vendedor, parceria_tipo, parceria_valor) VALUES
  (:'s1', :'org_a', :'c_a1', 'aguardando_assinatura', 'padrao', 500000, 30000, :'c_a1', :'c_a2', 10200, 8000, :'tl_a', 1000, :'gest_a', 500, NULL, NULL),
  (:'s2', :'org_a', :'c_a1', 'contrato_assinado',     'padrao', 400000, 20000, :'c_a1', NULL, 5000, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (:'s3', :'org_a', :'c_a1', 'cancelada',             'padrao', 400000, 20000, :'c_a1', NULL, 7000, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (:'s4', :'org_a', :'c_a1', 'arquivada',             'padrao', 400000, 20000, :'c_a1', NULL, 11000, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (:'s5', :'org_a', :'c_a1', 'enviada_revisao',       'padrao', 400000, 20000, :'c_a1', NULL, 13000, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (:'s6', :'org_a', :'c_b1', 'enviada_revisao',       'padrao', 200000, 10000, :'c_b1', NULL, 4000, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (:'s7', :'org_b', :'c_orgb', 'aguardando_assinatura', 'padrao', 300000, 15000, :'c_orgb', NULL, 6000, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (:'s8', :'org_a', :'c_a3', 'rascunho',              'padrao', 300000, 15000, :'c_a3', :'c_a3', 2000, 3000, NULL, NULL, NULL, NULL, 'imobiliaria_externa', 3000);
INSERT INTO public.sale_commission_extras (sale_id, organization_id, user_id, valor, papel, origem, sem_cadastro_confirmado) VALUES
  (:'s1', :'org_a', :'c_a1', 200, 'outro', 'captador', false),
  (:'s1', :'org_a', :'c_a2', 3000, 'outro', 'imobiliaria', true);
INSERT INTO public.sale_status_history (sale_id, para, organization_id) VALUES (:'s2', 'contrato_assinado', :'org_a');
INSERT INTO public.occurrences (sale_id, organization_id) VALUES (:'s5', :'org_a');

INSERT INTO public.exclusive_captures (captor_id, created_by, template, organization_id, status, discarded_at, archived_at) VALUES
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'rascunho', NULL, NULL),
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'devolvida', NULL, NULL),
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'enviada', NULL, NULL),
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'em_assinatura', NULL, NULL),
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'aprovada', NULL, NULL),
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'enviada', now() - interval '1 day', NULL),
  (:'c_a1', :'c_a1', 'campolim', :'org_a', 'enviada', NULL, now() - interval '1 day'),
  (:'c_orgb', :'c_orgb', 'campolim', :'org_b', 'enviada', NULL, NULL);

INSERT INTO public.metas_quadro_ajuste (organization_id, ano, user_id, captacoes, transacoes, ticket, vgv, vgc,
                                        updated_by, updated_por_papel, updated_at) VALUES
  (:'org_a', 2027, :'c_a1', 10, 8, 500000, 4000000, 120000, :'adm', 'diretoria', now() - interval '2 days'),
  (:'org_a', 2027, :'c_b1', NULL, NULL, NULL, NULL, 90000, :'gest_b', 'gestor', now() - interval '2 days');
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE service_role;
SELECT count(public.venda_distribuicao_recalcular(x)) AS n
  FROM unnest(ARRAY[:'s1', :'s2', :'s3', :'s4', :'s5', :'s6', :'s7', :'s8']::uuid[]) x \gset vd_
RESET ROLE;
