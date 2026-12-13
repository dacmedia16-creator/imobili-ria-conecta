-- Guarda da suíte checklist-trava (cartão t_9e3e573d, SPEC t_10b53014 §6 F1). Roda ANTES da migration, pelo runner do
-- kit, dentro da transação DESFEITA. Monta dados 100% fictícios (ids e códigos fixos, nenhuma pessoa real), confere
-- o papel REAL de cada pessoa em user_roles (falha fechada) e grava o BASELINE do que existe hoje na tabela
-- owner_feedback_action_done (gatilhos e políticas) para o pos_rollback comparar. Não imprime nada.
--
-- Pessoas (org A): admin, principal, gestor e TL da equipe, corretor captador e outro corretor.
--                  (org B): admin_b.
-- Códigos (org A) e captações (captor = corretor):
--   ATV 999100001-1  link ativo           captação aprovada                  -> trava
--   RAS 999100002-1  link ativo           captação rascunho                  -> livre
--   ENV 999100003-1  link ativo           captação enviada                   -> livre
--   ASS 999100004-1  link ativo           captação em_assinatura             -> livre
--   OLD 999100005-1  link encerrado "Trocado por 888100005-1" + link ativo 888100005-1, captação aprovada -> trava
--   AGU 999100006-1  link aguardando_gestor captação aprovada                -> trava
--   SEM 999100007-1  sem captação                                            -> livre
--   DSC 999100008-1  link ativo           captação aprovada DESCARTADA       -> livre
--   org B: 999100001-1 (mesma chave do ATV), sem captação na B              -> livre
-- Catálogo: org A checklist k1..k6, marketing m1, m2; org B checklist kb1.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA

-- ---------- Pessoas, códigos e ações fictícios ----------
CREATE TEMP TABLE u(k text PRIMARY KEY, uid uuid, org text, papel text);
INSERT INTO u VALUES
  ('admin',    'a9e30000-0000-4000-8000-000000000001', 'A', 'admin'),
  ('gestor',   'a9e30000-0000-4000-8000-000000000002', 'A', 'gestor'),
  ('corretor', 'a9e30000-0000-4000-8000-000000000003', 'A', 'corretor'),
  ('outro',    'a9e30000-0000-4000-8000-000000000004', 'A', 'corretor'),
  ('tl',       'a9e30000-0000-4000-8000-000000000005', 'A', 'team_leader'),
  ('principal','a9e30000-0000-4000-8000-000000000006', 'A', 'super_admin'),
  ('admin_b',  'b9e30000-0000-4000-8000-000000000001', 'B', 'admin');
CREATE TEMP TABLE ids(k text PRIMARY KEY, id uuid);
INSERT INTO ids VALUES
  ('A', 'a9e30000-0000-4000-8000-0000000000a0'), ('B', 'b9e30000-0000-4000-8000-0000000000b0'),
  ('team', 'a9e30000-0000-4000-8000-0000000000e1'),
  ('cap_atv', 'a9e30000-0000-4000-8000-0000000000c1'), ('cap_ras', 'a9e30000-0000-4000-8000-0000000000c2'),
  ('cap_env', 'a9e30000-0000-4000-8000-0000000000c3'), ('cap_ass', 'a9e30000-0000-4000-8000-0000000000c4'),
  ('cap_trc', 'a9e30000-0000-4000-8000-0000000000c5'), ('cap_agu', 'a9e30000-0000-4000-8000-0000000000c6'),
  ('cap_dsc', 'a9e30000-0000-4000-8000-0000000000c8'),
  ('k1', 'a9e30000-0000-4000-8000-0000000000f1'), ('k2', 'a9e30000-0000-4000-8000-0000000000f2'),
  ('k3', 'a9e30000-0000-4000-8000-0000000000f3'), ('k4', 'a9e30000-0000-4000-8000-0000000000f4'),
  ('k5', 'a9e30000-0000-4000-8000-0000000000f5'), ('k6', 'a9e30000-0000-4000-8000-0000000000f6'),
  ('m1', 'a9e30000-0000-4000-8000-0000000000d1'), ('m2', 'a9e30000-0000-4000-8000-0000000000d2'),
  ('kc', 'a9e30000-0000-4000-8000-0000000000f7'), ('mc', 'a9e30000-0000-4000-8000-0000000000d3'),
  ('kb1', 'b9e30000-0000-4000-8000-0000000000f1');
CREATE TEMP TABLE cod(k text PRIMARY KEY, code text);
INSERT INTO cod VALUES ('ATV', '999100001-1'), ('RAS', '999100002-1'), ('ENV', '999100003-1'), ('ASS', '999100004-1'),
  ('OLD', '999100005-1'), ('NEW', '888100005-1'), ('AGU', '999100006-1'), ('SEM', '999100007-1'), ('DSC', '999100008-1');
GRANT SELECT ON u, ids, cod TO PUBLIC;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT coalesce((SELECT uid FROM u WHERE k = _k), (SELECT id FROM ids WHERE k = _k)) $$;
CREATE FUNCTION pg_temp.c(_k text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT code FROM cod WHERE k = _k $$;

SET LOCAL session_replication_role = replica;   -- sem gatilhos de aviso/transição nas inserções de montagem
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.id('A'), 'teste-t9e3-a', 'Imobiliaria Ficticia T9E3 A', 'ativa'),
  (pg_temp.id('B'), 'teste-t9e3-b', 'Imobiliaria Ficticia T9E3 B', 'ativa');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (pg_temp.id('A'), 'feedback_proprietario', true), (pg_temp.id('B'), 'feedback_proprietario', true),
  (pg_temp.id('A'), 'captacao_exclusiva', true), (pg_temp.id('B'), 'captacao_exclusiva', true);
INSERT INTO auth.users (id) SELECT uid FROM u;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT uid, 'Pessoa Ficticia T9E3 ' || k, 't9e3-' || replace(k, '_', '-') || '@exemplo.test', true, pg_temp.id(org) FROM u;
INSERT INTO public.organization_members (organization_id, user_id, ativo) SELECT pg_temp.id(org), uid, true FROM u;
INSERT INTO public.user_roles (user_id, role, organization_id) SELECT uid, papel::public.app_role, pg_temp.id(org) FROM u;
INSERT INTO public.teams (id, lider_id, nome, organization_id)
  VALUES (pg_temp.id('team'), pg_temp.id('gestor'), 'Equipe Ficticia T9E3', pg_temp.id('A'));
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id)
  VALUES (pg_temp.id('team'), pg_temp.id('tl'), pg_temp.id('A'));
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (pg_temp.id('corretor'), pg_temp.id('team'), pg_temp.id('A')), (pg_temp.id('outro'), pg_temp.id('team'), pg_temp.id('A'));
INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, organization_id, signed_on,
                                       discarded_at, discarded_by)
  SELECT pg_temp.id(k), pg_temp.id('corretor'), pg_temp.id('corretor'), 'campolim', st, pg_temp.id('A'),
         CASE WHEN st = 'aprovada' THEN date '2026-12-01' END,
         CASE WHEN k = 'cap_dsc' THEN now() END, CASE WHEN k = 'cap_dsc' THEN pg_temp.id('admin') END
    FROM (VALUES ('cap_atv', 'aprovada'), ('cap_ras', 'rascunho'), ('cap_env', 'enviada'), ('cap_ass', 'em_assinatura'),
                 ('cap_trc', 'aprovada'), ('cap_agu', 'aprovada'), ('cap_dsc', 'aprovada')) v(k, st);
INSERT INTO public.exclusive_listing_links (organization_id, capture_id, listing_code, status, linked_by, note, ended_at)
  SELECT pg_temp.id('A'), pg_temp.id(cap), pg_temp.c(c), st, pg_temp.id('corretor'), nt,
         CASE WHEN st = 'encerrado' THEN now() END
    FROM (VALUES ('cap_atv', 'ATV', 'ativo', NULL), ('cap_ras', 'RAS', 'ativo', NULL), ('cap_env', 'ENV', 'ativo', NULL),
                 ('cap_ass', 'ASS', 'ativo', NULL), ('cap_trc', 'OLD', 'encerrado', 'Trocado por 888100005-1'),
                 ('cap_trc', 'NEW', 'ativo', NULL), ('cap_agu', 'AGU', 'aguardando_gestor', NULL),
                 ('cap_dsc', 'DSC', 'ativo', NULL)) v(cap, c, st, nt);
-- Números coletados: o corretor é o responsável do anúncio (permite RLS owner_feedback_can_edit p/ corretor e gestor).
INSERT INTO public.portal_listing_snapshots (organization_id, portal, collected_on, listing_code, broker_id, window_kind, views, contacts)
  SELECT pg_temp.id('A'), 'zap', current_date, code, pg_temp.id('corretor'), 'last30', 10, 1 FROM cod;
INSERT INTO public.portal_listing_snapshots (organization_id, portal, collected_on, listing_code, broker_id, window_kind, views, contacts)
  VALUES (pg_temp.id('B'), 'zap', current_date, pg_temp.c('ATV'), pg_temp.id('admin_b'), 'last30', 10, 1);
INSERT INTO public.owner_feedback_actions (id, organization_id, list, category, label, weight, sort)
  SELECT pg_temp.id(k), pg_temp.id(CASE WHEN k = 'kb1' THEN 'B' ELSE 'A' END),
         CASE WHEN k LIKE 'm%' THEN 'marketing' ELSE 'checklist' END, 'Teste', 'Acao ficticia ' || k, 'vital', n
    FROM (VALUES ('k1', 1), ('k2', 2), ('k3', 3), ('k4', 4), ('k5', 5), ('k6', 6), ('kc', 9), ('m1', 7), ('m2', 8),
                 ('mc', 10), ('kb1', 1)) v(k, n);
-- Marcações existentes: ATV k1 + k3 (k3 só para a manutenção postgres apagar) + m1 + mc; RAS k1/k2/k3 (uma por
-- papel) + kc; ENV k2 (leitura em captação NÃO ativa; nunca alterada pela suíte).
-- Catálogo: kc = checklist com marcação só em RAS (apagar do catálogo é livre); mc = marketing com marcação em ATV.
INSERT INTO public.owner_feedback_action_done (organization_id, listing_code, action_id, done_by)
  SELECT pg_temp.id('A'), pg_temp.c(c), pg_temp.id(a), pg_temp.id('corretor')
    FROM (VALUES ('ATV', 'k1'), ('ATV', 'k3'), ('ATV', 'm1'), ('ATV', 'mc'), ('RAS', 'k1'), ('RAS', 'k2'), ('RAS', 'k3'),
                 ('RAS', 'kc'), ('ENV', 'k2')) v(c, a);
SET LOCAL session_replication_role = origin;

-- ---------- Papel real da fixture (falha fechada) ----------
DO $$ BEGIN
  IF (SELECT count(*) FROM u JOIN public.user_roles ur ON ur.user_id = u.uid AND ur.role::text = u.papel
                                                     AND ur.organization_id = pg_temp.id(u.org)) <> 7
     OR (SELECT count(*) FROM public.user_roles ur WHERE ur.user_id IN (SELECT uid FROM u)) <> 7 THEN
    RAISE EXCEPTION 'fixture: papel em user_roles diferente do esperado' USING ERRCODE = 'P0001';
  END IF;
END $$;

-- ---------- Baseline da tabela (gatilhos + políticas) e funções novas ausentes ----------
CREATE TEMP TABLE base_tab AS SELECT
  (SELECT md5(coalesce(string_agg(t.tgname || '|' || pg_get_triggerdef(t.oid), E'\n' ORDER BY t.tgname), ''))
     FROM pg_trigger t WHERE t.tgrelid = 'public.owner_feedback_action_done'::regclass AND NOT t.tgisinternal) AS gatilhos,
  (SELECT md5(coalesce(string_agg(p.polname || '|' || p.polcmd::text || '|' || p.polpermissive || '|' || p.polroles::text || '|' ||
            coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
            E'\n' ORDER BY p.polname), ''))
     FROM pg_policy p WHERE p.polrelid = 'public.owner_feedback_action_done'::regclass) AS politicas,
  (SELECT md5(coalesce(string_agg(t.tgname || '|' || pg_get_triggerdef(t.oid), E'\n' ORDER BY t.tgname), ''))
     FROM pg_trigger t WHERE t.tgrelid = 'public.owner_feedback_actions'::regclass AND NOT t.tgisinternal) AS gatilhos_cat,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('owner_feedback_checklist_travado', 'owner_feedback_done_trava', 'owner_feedback_actions_trava')) AS funcoes_novas;
DO $$ BEGIN
  IF (SELECT funcoes_novas FROM base_tab) <> 0 THEN
    RAISE EXCEPTION 'baseline: funções da trava já existem antes da migration' USING ERRCODE = 'P0001';
  END IF;
END $$;
