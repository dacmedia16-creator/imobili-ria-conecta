-- Dados 100% fictícios da suíte leads_painel_contagem (t_2cffae73). Duas imobiliárias novas (A e B), ids inventados,
-- telefones fictícios 159000090xx. Roda como postgres dentro da transação DESFEITA do runner. Pré-requisitos: _t, _ids.
--   A: AA admin; GA gestor (líder da equipe TA com C1); GO team_leader (líder da equipe TB com C2); C1, C2 corretores;
--      LA só-Locação; FA só-fotógrafo; FI só-financeiro.
--   B: BA admin; CB corretor.
-- Leads de A: A1 C1 em_atendimento (ATIVO) · A2 sem dono no banco · A3 C1 arquivado · A4 C1 ganho · A5 C1 perdido ·
--   A6 C2 novo · A7 sem dono novo (ATIVO, sem responsável) · A8 Reativação ainda não distribuída (sem dono) ·
--   A9 GA proposta, aluguel (Locação) · + 520 leads novos do C2 (a lista do app traz só 500).
SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  A uuid := 'a1c00000-0000-4000-8000-0000000000a0'; B uuid := 'b1c00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a1c00000-0000-4000-8000-000000000001'; GA uuid := 'a1c00000-0000-4000-8000-000000000002';
  C1 uuid := 'a1c00000-0000-4000-8000-000000000003'; GO uuid := 'a1c00000-0000-4000-8000-000000000004';
  C2 uuid := 'a1c00000-0000-4000-8000-000000000005'; LA uuid := 'a1c00000-0000-4000-8000-000000000006';
  FA uuid := 'a1c00000-0000-4000-8000-000000000007'; FI uuid := 'a1c00000-0000-4000-8000-000000000009';
  BA uuid := 'b1c00000-0000-4000-8000-000000000001'; CB uuid := 'b1c00000-0000-4000-8000-000000000002';
  TA uuid := 'a1c00000-0000-4000-8000-0000000000e1'; TB uuid := 'a1c00000-0000-4000-8000-0000000000e2';
  _id uuid; _k text; MA uuid;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-painel-contagem-a', 'Imobiliaria Ficticia Painel A', 'ativa'),
    (B, 'teste-painel-contagem-b', 'Imobiliaria Ficticia Painel B', 'ativa');
  INSERT INTO auth.users (id) SELECT unnest(ARRAY[AA, GA, C1, GO, C2, LA, FA, FI, BA, CB]);
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT u, 'Pessoa Ficticia ' || right(u::text, 2), 'painel-' || right(u::text, 4) || '@exemplo.test', true,
         CASE WHEN u IN (BA, CB) THEN B ELSE A END
    FROM unnest(ARRAY[AA, GA, C1, GO, C2, LA, FA, FI, BA, CB]) u;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN u IN (BA, CB) THEN B ELSE A END, u, true FROM unnest(ARRAY[AA, GA, C1, GO, C2, LA, FA, FI, BA, CB]) u;
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (AA, 'admin', A), (GA, 'gestor', A), (C1, 'corretor', A), (GO, 'team_leader', A), (C2, 'corretor', A),
    (LA, 'locacao', A), (FA, 'fotografo', A), (FI, 'financeiro', A), (BA, 'admin', B), (CB, 'corretor', B);
  INSERT INTO public.teams (id, nome, lider_id, organization_id) VALUES (TA, 'Equipe Ficticia TA', GA, A),
                                                                      (TB, 'Equipe Ficticia TB', GO, A);
  INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES (TA, C1, A), (TB, C2, A);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  PERFORM public.leads_preparar_org(B);
  UPDATE public.lead_config SET reativo_dono_id = NULL WHERE organization_id IN (A, B);
  -- Motivo de perda/arquivo de cada imobiliária (exigências leads_perdido_tem_motivo e leads_arquivado_tem_motivo).
  INSERT INTO public.lead_motivos_perda (organization_id, nome, ordem, ativo)
  SELECT o, 'Motivo ficticio painel', 99, true FROM unnest(ARRAY[A, B]) o
   WHERE NOT EXISTS (SELECT 1 FROM public.lead_motivos_perda m WHERE m.organization_id = o AND m.ativo);
  MA := (SELECT id FROM public.lead_motivos_perda WHERE organization_id = A AND ativo ORDER BY ordem LIMIT 1);
  INSERT INTO _ids VALUES ('MB', (SELECT id FROM public.lead_motivos_perda WHERE organization_id = B AND ativo ORDER BY ordem LIMIT 1));

  FOR _k, _id IN
    INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, responsavel_id, no_banco_desde,
                              motivo_perda_id, portal_transacao, simulado)
    VALUES (A, 'Teste Painel A1', '15900009001', 'manual', NULL, 'em_atendimento', C1, NULL, NULL, NULL, false),
           (A, 'Teste Painel A2', '15900009002', 'manual', NULL, 'novo', NULL, now(), NULL, NULL, false),
           (A, 'Teste Painel A3', '15900009003', 'manual', NULL, 'novo', C1, NULL, NULL, NULL, false),
           (A, 'Teste Painel A4', '15900009004', 'manual', NULL, 'ganho', C1, NULL, NULL, NULL, false),
           (A, 'Teste Painel A5', '15900009005', 'manual', NULL, 'perdido', C1, NULL, MA, NULL, false),
           (A, 'Teste Painel A6', '15900009006', 'manual', NULL, 'novo', C2, NULL, NULL, 'venda', false),
           (A, 'Teste Painel A7', '15900009007', 'manual', NULL, 'novo', NULL, NULL, NULL, NULL, false),
           (A, 'Teste Painel A8', '15900009008', 'outro', 'c2s-reativ:painel-a8', 'novo', NULL, NULL, NULL, NULL, false),
           (A, 'Teste Painel A9', '15900009009', 'manual', NULL, 'proposta', GA, NULL, NULL, 'aluguel', false)
    RETURNING right(nome, 2), id
  LOOP
    INSERT INTO _ids VALUES (_k, _id);
  END LOOP;
  UPDATE public.leads SET arquivado_em = now(), arquivado_por = C1, arquivado_motivo_id = MA
   WHERE id = (SELECT v FROM _ids WHERE k = 'A3');
  INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, responsavel_id, simulado)
  SELECT A, 'Teste Painel Extra ' || g, '159000' || lpad(g::text, 5, '0'), 'manual', 'novo', C2, false FROM generate_series(1, 520) g;
END $$;
SET LOCAL session_replication_role = origin;
INSERT INTO _t (nome, ok, info) SELECT 'controle: A8 e lead da Reativacao ainda nao distribuido',
  reativacao AND reativo_distribuido_em IS NULL, 'ok' FROM public.leads WHERE id = (SELECT v FROM _ids WHERE k = 'A8');
INSERT INTO _t (nome, ok, info) SELECT 'controle: org A tem 529 leads (lista do app traria so 500)', count(*) = 529, count(*)::text
  FROM public.leads WHERE organization_id = 'a1c00000-0000-4000-8000-0000000000a0';
