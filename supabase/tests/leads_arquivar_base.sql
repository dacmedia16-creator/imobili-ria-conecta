-- Dados fictícios do "Arquivar" (t_8be64394). Org "Agência A (fictícia)". Contas QA: C2 = QA A Corretor Dois (corretor),
-- ADM = QA A Admin, GE = UE Gestor. Telefones 1590000081..87 (fictícios). Pré-requisitos do runner: _t, _ids, pg_temp.como.
-- L1: do C2, aceito, parado há 60 dias, conversa ativa (vai ser arquivado; controle: hoje cairia no banco).
-- L2: do C2, sem aceite. L3: de outro corretor (GE). L4: ganho. L5: SAIR em OUTRA imobiliária. L6: igual ao L1, não arquivado.
-- L7: do C2, outro motivo (prova que o motivo não muda a lista da reativação).
-- L8: do C2, parado há 60 dias, fica arquivado até o rollback (prova que o rollback zera o relógio de prazos).
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  C2 uuid := 'ebffaded-075c-493f-89e2-1d3d62901dc4';
  GE uuid := '10000000-0000-4000-8000-000000000002';
  OUTRA uuid := (SELECT id FROM public.organizations WHERE id <> A ORDER BY created_at LIMIT 1);
  V timestamptz := now() - interval '60 days';
  L1 uuid; L2 uuid; L3 uuid; L4 uuid; L5 uuid; L6 uuid; L7 uuid; L8 uuid; CV uuid; CV5 uuid;
BEGIN
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  UPDATE public.lead_config SET ia_ativa = false, aquecer_ativo = false WHERE organization_id = A;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em,
                            ultima_interacao_em, created_at)
  VALUES (A, 'Teste Arquivar Parado', '15900000081', 'manual', 'em_atendimento', 'venda', C2, V, V, V, V) RETURNING id INTO L1;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em)
  VALUES (A, 'Teste Arquivar Sem Aceite', '15900000082', 'manual', 'novo', 'venda', C2, now()) RETURNING id INTO L2;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em)
  VALUES (A, 'Teste Arquivar De Outro', '15900000083', 'manual', 'novo', 'venda', GE, now(), now()) RETURNING id INTO L3;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em)
  VALUES (A, 'Teste Arquivar Ganho', '15900000084', 'manual', 'ganho', 'venda', C2, now(), now()) RETURNING id INTO L4;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em,
                            ultima_interacao_em)
  VALUES (A, 'Teste Arquivar Pediu Sair', '15900000085', 'manual', 'em_atendimento', 'venda', C2, now(), now(), now()) RETURNING id INTO L5;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em,
                            ultima_interacao_em, created_at)
  VALUES (A, 'Teste Arquivar Controle', '15900000086', 'manual', 'em_atendimento', 'venda', C2, V, V, V, V) RETURNING id INTO L6;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em,
                            ultima_interacao_em)
  VALUES (A, 'Teste Arquivar Outro Motivo', '15900000087', 'manual', 'em_atendimento', 'venda', C2, now(), now(), now()) RETURNING id INTO L7;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, responsavel_id, atribuido_em, aceito_em,
                            ultima_interacao_em, created_at)
  VALUES (A, 'Teste Arquivar Fica Arquivado', '15900000088', 'manual', 'em_atendimento', 'venda', C2, V, V, V, V) RETURNING id INTO L8;
  INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo)
  VALUES (A, L1, 'teste', 'ativa', 'interesse') RETURNING id INTO CV;
  INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo, encerrada_em)
  VALUES (A, L5, 'teste', 'parada', 'fim', now()) RETURNING id INTO CV5;
  -- SAIR registrado em OUTRA imobiliária (a regra de hoje vale para qualquer imobiliária).
  INSERT INTO public.lead_ia_optouts (organization_id, contato) VALUES (OUTRA, '15900000085') ON CONFLICT DO NOTHING;
  INSERT INTO _ids VALUES ('L1', L1), ('L2', L2), ('L3', L3), ('L4', L4), ('L5', L5), ('L6', L6), ('L7', L7), ('L8', L8), ('CV', CV), ('CV5', CV5);
  INSERT INTO _t (nome, ok, info) SELECT 'controle: L1 elegivel ao aquecimento automatico antes de arquivar',
    public.lead_aquecer_elegivel(l, 30), 'ok' FROM public.leads l WHERE l.id = L1;
END $$;
