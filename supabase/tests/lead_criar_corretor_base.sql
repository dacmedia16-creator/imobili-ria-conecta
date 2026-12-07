-- Dados 100% fictícios da suíte lead_criar_corretor (t_b9bc4578). Duas imobiliárias novas (A e B), ids inventados,
-- telefones fictícios 15900077xxx / 1590001xxxx. Roda como postgres dentro da transação DESFEITA do runner.
-- Pré-requisitos do runner: _t, _ids, _g, pg_temp.como.
--   A: AA admin; GA gestor (líder da equipe TA com C1); GO team_leader (líder da equipe TB com C2); C1, C2 corretores;
--      CG corretor+gestor; FI só-financeiro; ST só-staff; FA só-fotógrafo; LA só-locação; CX corretor com vínculo INATIVO.
--   B: BA admin; CB corretor.
-- Leads de A já existentes: X1 do C2 (contato que o C1 vai repetir); X2 do C2 arquivado; X3 do C2 perdido;
--   X4 do próprio C1; X5 simulado (não conta como repetido).
SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  A uuid := 'a1d00000-0000-4000-8000-0000000000a0'; B uuid := 'b1d00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a1d00000-0000-4000-8000-000000000001'; GA uuid := 'a1d00000-0000-4000-8000-000000000002';
  C1 uuid := 'a1d00000-0000-4000-8000-000000000003'; GO uuid := 'a1d00000-0000-4000-8000-000000000004';
  C2 uuid := 'a1d00000-0000-4000-8000-000000000005'; CG uuid := 'a1d00000-0000-4000-8000-000000000006';
  FI uuid := 'a1d00000-0000-4000-8000-000000000007'; ST uuid := 'a1d00000-0000-4000-8000-000000000008';
  FA uuid := 'a1d00000-0000-4000-8000-000000000009'; LA uuid := 'a1d00000-0000-4000-8000-00000000000a';
  CX uuid := 'a1d00000-0000-4000-8000-00000000000b';
  BA uuid := 'b1d00000-0000-4000-8000-000000000001'; CB uuid := 'b1d00000-0000-4000-8000-000000000002';
  TA uuid := 'a1d00000-0000-4000-8000-0000000000e1'; TB uuid := 'a1d00000-0000-4000-8000-0000000000e2';
  TODOS uuid[] := ARRAY[AA, GA, C1, GO, C2, CG, FI, ST, FA, LA, CX, BA, CB];
  MA uuid; _id uuid; _k text;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-lead-criar-corretor-a', 'Imobiliaria Ficticia Lead Criar A', 'ativa'),
    (B, 'teste-lead-criar-corretor-b', 'Imobiliaria Ficticia Lead Criar B', 'ativa');
  INSERT INTO auth.users (id) SELECT unnest(TODOS);
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT u, 'Pessoa Ficticia ' || right(u::text, 2), 'leadcriar-' || right(u::text, 4) || '@exemplo.test', true,
         CASE WHEN u IN (BA, CB) THEN B ELSE A END
    FROM unnest(TODOS) u;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN u IN (BA, CB) THEN B ELSE A END, u, u <> CX FROM unnest(TODOS) u;
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (AA, 'admin', A), (GA, 'gestor', A), (C1, 'corretor', A), (GO, 'team_leader', A), (C2, 'corretor', A),
    (CG, 'corretor', A), (CG, 'gestor', A), (FI, 'financeiro', A), (ST, 'staff', A), (FA, 'fotografo', A),
    (LA, 'locacao', A), (CX, 'corretor', A), (BA, 'admin', B), (CB, 'corretor', B);
  INSERT INTO public.teams (id, nome, lider_id, organization_id) VALUES (TA, 'Equipe Ficticia LC-TA', GA, A),
                                                                      (TB, 'Equipe Ficticia LC-TB', GO, A);
  INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES (TA, C1, A), (TB, C2, A);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  PERFORM public.leads_preparar_org(B);
  UPDATE public.lead_config SET ia_ativa = false WHERE organization_id IN (A, B);
  INSERT INTO public.lead_motivos_perda (organization_id, nome, ordem, ativo)
  SELECT A, 'Motivo ficticio lead criar', 99, true
   WHERE NOT EXISTS (SELECT 1 FROM public.lead_motivos_perda m WHERE m.organization_id = A AND m.ativo);
  MA := (SELECT id FROM public.lead_motivos_perda WHERE organization_id = A AND ativo ORDER BY ordem LIMIT 1);
  FOR _k, _id IN
    INSERT INTO public.leads (organization_id, nome, telefone, email, origem, etapa, responsavel_id, atribuido_em,
                              aceito_em, motivo_perda_id, simulado)
    VALUES (A, 'Dono Ficticio X1', '15900077001', 'dono-x1@exemplo.test', 'manual', 'em_atendimento', C2, now(), now(), NULL, false),
           (A, 'Dono Ficticio X2', '15900077002', NULL, 'manual', 'em_atendimento', C2, now(), now(), NULL, false),
           (A, 'Dono Ficticio X3', NULL, 'dono-x3@exemplo.test', 'manual', 'perdido', C2, now(), now(), MA, false),
           (A, 'Dono Ficticio X4', '15900077004', NULL, 'manual', 'em_atendimento', C1, now(), now(), NULL, false),
           (A, 'Dono Ficticio X5', '15900077005', NULL, 'simulador', 'novo', C2, now(), now(), NULL, true)
    RETURNING right(nome, 2), id
  LOOP
    INSERT INTO _ids VALUES (_k, _id);
  END LOOP;
  UPDATE public.leads SET arquivado_em = now(), arquivado_por = C2, arquivado_motivo_id = MA
   WHERE id = (SELECT v FROM _ids WHERE k = 'X2');
  INSERT INTO _ids VALUES ('A', A), ('B', B), ('AA', AA), ('GA', GA), ('C1', C1), ('GO', GO), ('C2', C2), ('CG', CG),
    ('FI', FI), ('ST', ST), ('FA', FA), ('LA', LA), ('CX', CX), ('BA', BA), ('CB', CB);
END $$;
SET LOCAL session_replication_role = origin;

-- Executa lead_criar COMO a pessoa (claims + papel do PostgREST) e devolve id ou erro. _papel = authenticated | anon.
-- _uid NULL = sem sessão.
CREATE OR REPLACE FUNCTION pg_temp.cria(_uid uuid, _tel text, _email text, _origem text DEFAULT 'manual',
                                        _cap uuid DEFAULT NULL, _resp uuid DEFAULT NULL, _papel text DEFAULT 'authenticated',
                                        OUT id uuid, OUT st text, OUT msg text, OUT hint text)
LANGUAGE plpgsql AS $c$
BEGIN
  IF _uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  ELSE
    PERFORM pg_temp.como(_uid);
  END IF;
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', _papel);
    id := public.lead_criar('Cliente Ficticio LC', _tel, _email, _origem, 'mensagem ficticia', _cap, _resp);
    st := 'ok';
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    st := SQLSTATE; msg := SQLERRM;
    GET STACKED DIAGNOSTICS hint = PG_EXCEPTION_HINT;
  END;
END $c$;
