-- Montagem fictícia das suítes metas_quadro*.sql (migration 20270407120000, t_9c25788e). Só banco descartável.
-- Roda ANTES da migration na lista do runner (kit v3). Nenhuma pessoa real; IDs fixos e legíveis.
--
-- Imobiliária A:
--   adm  = admin (diretoria);
--   eqA  = equipe A: líder gest_a (papel gestor), co-líder tl_a (team_leader + corretor), corretores c_a1, c_a2;
--   eqB  = outra equipe da MESMA imobiliária: líder gest_b (gestor), co-líder tl_b (team_leader + corretor), c_b1;
--   c_sem = corretor sem equipe (só a diretoria vê);  loc = só Locação.
-- Imobiliária B: adm_b (admin) e c_orgb (corretor).
-- Ajustes/histórico iniciais (gravados direto, como se já existissem): c_a1, c_b1, c_sem (org A) e c_orgb (org B).
\set org_a 'a9000000-0000-4000-8000-0000000000a0'
\set org_b 'b9000000-0000-4000-8000-0000000000b0'
\set adm    'a9000000-0000-4000-8000-000000000001'
\set gest_a 'a9000000-0000-4000-8000-000000000002'
\set tl_a   'a9000000-0000-4000-8000-000000000003'
\set c_a1   'a9000000-0000-4000-8000-000000000004'
\set c_a2   'a9000000-0000-4000-8000-000000000005'
\set gest_b 'a9000000-0000-4000-8000-000000000006'
\set tl_b   'a9000000-0000-4000-8000-000000000007'
\set c_b1   'a9000000-0000-4000-8000-000000000008'
\set c_sem  'a9000000-0000-4000-8000-000000000009'
\set loc    'a9000000-0000-4000-8000-00000000000a'
\set adm_b  'b9000000-0000-4000-8000-000000000001'
\set c_orgb 'b9000000-0000-4000-8000-000000000002'
\set c_a3   'a9000000-0000-4000-8000-00000000000b'
\set c_a4   'a9000000-0000-4000-8000-00000000000c'
\set eqa    'a9000000-0000-4000-8000-00000000e00a'
\set eqb    'a9000000-0000-4000-8000-00000000e00b'

CREATE TEMP TABLE pessoas(rotulo text PRIMARY KEY, uid uuid NOT NULL UNIQUE);
INSERT INTO pessoas VALUES ('adm', :'adm'), ('gest_a', :'gest_a'), ('tl_a', :'tl_a'), ('c_a1', :'c_a1'),
  ('c_a2', :'c_a2'), ('gest_b', :'gest_b'), ('tl_b', :'tl_b'), ('c_b1', :'c_b1'), ('c_sem', :'c_sem'),
  ('loc', :'loc'), ('adm_b', :'adm_b'), ('c_orgb', :'c_orgb'), ('c_a3', :'c_a3'), ('c_a4', :'c_a4');
-- IDs fictícios por rótulo (pessoas + imobiliárias + equipes), para uso dentro de DO $$ (lá o psql não troca :'x').
CREATE TEMP TABLE ids(rotulo text PRIMARY KEY, uid uuid NOT NULL);
INSERT INTO ids SELECT rotulo, uid FROM pessoas;
INSERT INTO ids VALUES ('org_a', :'org_a'), ('org_b', :'org_b'), ('eqa', :'eqa'), ('eqb', :'eqb');
CREATE FUNCTION pg_temp.id(_r text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT uid FROM ids WHERE rotulo = _r $$;
GRANT SELECT ON pessoas, ids TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.id(text) TO authenticated, anon;

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (:'org_a', 'teste-mq-a', 'Imobiliaria MQ A', 'ativa'),
  (:'org_b', 'teste-mq-b', 'Imobiliaria MQ B', 'ativa');
INSERT INTO auth.users (id) SELECT uid FROM pessoas;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT uid, 'Pessoa MQ ' || rotulo, rotulo || '@mq.test', true,
         CASE WHEN rotulo IN ('adm_b', 'c_orgb') THEN :'org_b'::uuid ELSE :'org_a'::uuid END
    FROM pessoas;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN rotulo IN ('adm_b', 'c_orgb') THEN :'org_b'::uuid ELSE :'org_a'::uuid END, uid, true FROM pessoas;
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'adm', 'admin', :'org_a'),
  (:'gest_a', 'gestor', :'org_a'), (:'tl_a', 'team_leader', :'org_a'), (:'tl_a', 'corretor', :'org_a'),
  (:'c_a1', 'corretor', :'org_a'), (:'c_a2', 'corretor', :'org_a'),
  (:'gest_b', 'gestor', :'org_a'), (:'tl_b', 'team_leader', :'org_a'), (:'tl_b', 'corretor', :'org_a'),
  (:'c_b1', 'corretor', :'org_a'), (:'c_sem', 'corretor', :'org_a'), (:'loc', 'locacao', :'org_a'),
  (:'adm_b', 'admin', :'org_b'), (:'c_orgb', 'corretor', :'org_b');
INSERT INTO public.teams (id, nome, organization_id, lider_id, created_at) VALUES
  (:'eqa', 'Equipe MQ A', :'org_a', :'gest_a', now() - interval '60 days'),
  (:'eqb', 'Equipe MQ B', :'org_a', :'gest_b', now() - interval '60 days');
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES
  (:'eqa', :'tl_a', :'org_a'), (:'eqb', :'tl_b', :'org_a');
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
  (:'eqa', :'tl_a', :'org_a'), (:'eqa', :'c_a1', :'org_a'), (:'eqa', :'c_a2', :'org_a'),
  (:'eqb', :'tl_b', :'org_a'), (:'eqb', :'c_b1', :'org_a');
INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, origem, organization_id) VALUES
  (:'tl_a', :'eqa', now() - interval '30 days', 'team_members', :'org_a'),
  (:'c_a1', :'eqa', now() - interval '30 days', 'team_members', :'org_a'),
  (:'c_a2', :'eqa', now() - interval '30 days', 'team_members', :'org_a'),
  (:'tl_b', :'eqb', now() - interval '30 days', 'team_members', :'org_a'),
  (:'c_b1', :'eqb', now() - interval '30 days', 'team_members', :'org_a'),
  (:'c_a3', :'eqa', now() - interval '30 days', 'team_members', :'org_a');
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (:'c_a3', 'corretor', :'org_a');
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES (:'eqa', :'c_a3', :'org_a');
-- c_a3 = corretor da equipe A COM Meu Plano e meta oficial gravada (recálculo). A meta oficial é exatamente
-- metaOficialDoPlano(calc(respostas)) de src/lib/meu-plano-2027/regras.ts: transações 12+8 = 20, VGC 20 × 5.000 =
-- 100.000, VGV (20 ÷ 2) × 400.000 = 4.000.000. O vitest metas-quadro-recalculo.test.ts lê as duas linhas marcadas
-- RECALC_RESPOSTAS / RECALC_META_OFICIAL daqui e confere com regras.ts.
INSERT INTO public.carreira_plano (organization_id, user_id, ano, respostas, meta_oficial, meta_oficial_em) VALUES
  (:'org_a', :'c_a3', 2027,
   '{"mt.tCapt": "12", "mt.tVenda": "8", "mt.comMedia": "5.000", "m.ticket": "400.000"}'::jsonb, -- RECALC_RESPOSTAS
   '{"meta_comissao": 100000, "meta_vgv": 4000000, "meta_vendas": 20, "meta_captacoes": null}'::jsonb, -- RECALC_META_OFICIAL
   now() - interval '5 days');
-- c_a4 = corretor da equipe A com plano PARCIAL: as MESMAS respostas do c_a3 (inclusive ticket 400.000), mas SEM meta
-- oficial gravada. Pela R7 o original dele é "—": o ticket das respostas não pode virar base do recálculo.
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (:'c_a4', 'corretor', :'org_a');
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES (:'eqa', :'c_a4', :'org_a');
INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, origem, organization_id) VALUES
  (:'c_a4', :'eqa', now() - interval '30 days', 'team_members', :'org_a');
INSERT INTO public.carreira_plano (organization_id, user_id, ano, respostas, meta_oficial, meta_oficial_em) VALUES
  (:'org_a', :'c_a4', 2027,
   '{"mt.tCapt": "12", "mt.tVenda": "8", "mt.comMedia": "5.000", "m.ticket": "400.000"}'::jsonb, NULL, NULL);
SET LOCAL session_replication_role = origin;
