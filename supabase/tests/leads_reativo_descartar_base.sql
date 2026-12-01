-- Dados fictícios do "Descartar" (t_bc62f5dc). Org "Agência A (fictícia)"; dono do Reativo = UE Admin (10000000).
-- LR: respondeu com interesse (retomado, conversa ativa, responsável = dono, como na passagem real). LS: aguardando.
-- LN: lead comum (fora da reativação) com conversa, para provar que o gatilho não mexe nele.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  DONO uuid := '10000000-0000-4000-8000-000000000001';
  LR uuid; LS uuid; LN uuid; CV uuid; CVN uuid;
BEGIN
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.lead_config (organization_id) VALUES (A) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET reativo_dono_id = DONO, ia_ativa = false, aquecer_ativo = false WHERE organization_id = A;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, responsavel_id, atribuido_em, aceito_em)
  VALUES (A, 'Teste Descartar Interesse', '15900000071', 'outro', 'c2s-reativ:teste-1-tbc62f5dc', 'novo', 'venda', true, DONO, now(), now())
  RETURNING id INTO LR;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo)
  VALUES (A, 'Teste Descartar Aguardando', '15900000072', 'outro', 'c2s-reativ:teste-2-tbc62f5dc', 'novo', 'venda', true) RETURNING id INTO LS;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, responsavel_id, atribuido_em, aceito_em)
  VALUES (A, 'Teste Descartar Comum', '15900000073', 'manual', 'novo', DONO, now(), now()) RETURNING id INTO LN;
  INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo, resumo)
  VALUES (A, LR, 'teste', 'ativa', 'interesse', 'Cliente disse que ainda procura casa.') RETURNING id INTO CV;
  INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo)
  VALUES (A, LN, 'teste', 'parada', 'fim') RETURNING id INTO CVN;
  INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, enviado_em, respondeu_em, retomado_em)
  VALUES (A, LR, CV, 'retomado', false, now() - interval '2 days', now() - interval '1 day', now() - interval '1 day');
  INSERT INTO public.lead_aquecer (organization_id, lead_id, estado, modo_real, enviado_em, lembrete_em)
  VALUES (A, LS, 'lembrete', false, now() - interval '4 days', now() - interval '1 day');
  INSERT INTO _ids VALUES ('LR', LR), ('LS', LS), ('LN', LN), ('CV', CV), ('CVN', CVN), ('RESP', DONO);
END $$;
