-- Dados 100% fictícios da suíte leads-origens (t_badc5082). Duas imobiliárias inventadas (A e B), telefones
-- fictícios 1590000xxxx, e-mails @exemplo.test. Roda como postgres dentro da transação DESFEITA do runner.
--   A: AA admin; GA gestor; TL team_leader; C1, C2 corretores com celular; C3 corretor SEM celular.
--   B: BA admin; CB corretor.
-- A tem Grupo ZAP e C2S ligados (tokens conhecidos só desta suíte); B tem só o Grupo ZAP.
SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  A uuid := 'a2c00000-0000-4000-8000-0000000000a0'; B uuid := 'b2c00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a2c00000-0000-4000-8000-000000000001'; GA uuid := 'a2c00000-0000-4000-8000-000000000002';
  TL uuid := 'a2c00000-0000-4000-8000-000000000003'; C1 uuid := 'a2c00000-0000-4000-8000-000000000004';
  C2 uuid := 'a2c00000-0000-4000-8000-000000000005'; C3 uuid := 'a2c00000-0000-4000-8000-000000000006';
  BA uuid := 'b2c00000-0000-4000-8000-000000000001'; CB uuid := 'b2c00000-0000-4000-8000-000000000002';
  u uuid;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-origens-a', 'Imobiliaria Ficticia Origens A', 'ativa'),
    (B, 'teste-origens-b', 'Imobiliaria Ficticia Origens B', 'ativa');
  FOREACH u IN ARRAY ARRAY[AA, GA, TL, C1, C2, C3, BA, CB] LOOP
    INSERT INTO auth.users (id, email) VALUES (u, 'origens-' || left(u::text, 2) || right(u::text, 4) || '@exemplo.test');
    INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone)
    VALUES (u, 'Pessoa Ficticia ' || right(u::text, 2), 'origens-' || left(u::text, 2) || right(u::text, 4) || '@exemplo.test', true,
            CASE WHEN u IN (BA, CB) THEN B ELSE A END,
            CASE WHEN u = C3 THEN NULL ELSE '1599990' || right(u::text, 4) END);
    INSERT INTO public.organization_members (organization_id, user_id, ativo)
    VALUES (CASE WHEN u IN (BA, CB) THEN B ELSE A END, u, true);
  END LOOP;
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (AA, 'admin', A), (GA, 'gestor', A), (TL, 'team_leader', A), (C1, 'corretor', A), (C2, 'corretor', A),
    (C3, 'corretor', A), (BA, 'admin', B), (CB, 'corretor', B);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  PERFORM public.leads_preparar_org(B);
  -- Rodízio entre C1, C2 e C3 (ordem por id). Prazo de aceite 60 min. Dedupe padrão (24 h).
  UPDATE public.lead_config SET distribuicao = 'rodizio', prazo_aceite_min = 60, reativo_dono_id = NULL,
         grupo_olx_token_hash = encode(extensions.digest('zapA_' || repeat('a', 40), 'sha256'), 'hex'),
         grupo_olx_token_em = now(),
         c2s_token_hash = encode(extensions.digest('c2sA_' || repeat('c', 40), 'sha256'), 'hex'),
         c2s_desde = now() - interval '1 day'
   WHERE organization_id = A;
  UPDATE public.lead_config SET distribuicao = 'rodizio', reativo_dono_id = NULL,
         grupo_olx_token_hash = encode(extensions.digest('zapB_' || repeat('b', 40), 'sha256'), 'hex'),
         grupo_olx_token_em = now()
   WHERE organization_id = B;
END $$;
SET LOCAL session_replication_role = origin;
