-- Dados 100% fictícios da suíte leads-distribuicao (t_737ad55e). Duas imobiliárias inventadas (A e B), telefones
-- fictícios 1599990xxxx, e-mails @exemplo.test. Roda como postgres dentro da transação DESFEITA do runner.
--   A: AA admin, GA gestor, TL team_leader, JU juridico, FI financeiro, LO locacao (sem módulo de leads na prática);
--      corretores ANA, BRU, DIE, FER (Equipe Alfa, líder TL), GAB, HEL, IGO (Equipe Beta, líder GA), NOV (sem equipe).
--   B: BA admin, CB corretor.
CREATE TEMP TABLE _id (k text PRIMARY KEY, v uuid NOT NULL, org text, papel text);
INSERT INTO _id VALUES
  ('A', 'd1500000-0000-4000-8000-0000000000a0', NULL, NULL), ('B', 'd1500000-0000-4000-8000-0000000000b0', NULL, NULL),
  ('ALFA', 'd1500000-0000-4000-8000-0000000000f1', NULL, NULL), ('BETA', 'd1500000-0000-4000-8000-0000000000f2', NULL, NULL),
  ('AA', 'd1500000-0000-4000-8000-000000000001', 'A', 'admin'), ('GA', 'd1500000-0000-4000-8000-000000000002', 'A', 'gestor'),
  ('TL', 'd1500000-0000-4000-8000-000000000003', 'A', 'team_leader'), ('JU', 'd1500000-0000-4000-8000-000000000004', 'A', 'juridico'),
  ('FI', 'd1500000-0000-4000-8000-000000000005', 'A', 'financeiro'), ('LO', 'd1500000-0000-4000-8000-000000000006', 'A', 'locacao'),
  ('ANA', 'd1500000-0000-4000-8000-000000000011', 'A', 'corretor'), ('BRU', 'd1500000-0000-4000-8000-000000000012', 'A', 'corretor'),
  ('DIE', 'd1500000-0000-4000-8000-000000000013', 'A', 'corretor'), ('FER', 'd1500000-0000-4000-8000-000000000014', 'A', 'corretor'),
  ('NOV', 'd1500000-0000-4000-8000-000000000015', 'A', 'corretor'), ('GAB', 'd1500000-0000-4000-8000-000000000021', 'A', 'corretor'),
  ('HEL', 'd1500000-0000-4000-8000-000000000022', 'A', 'corretor'), ('IGO', 'd1500000-0000-4000-8000-000000000023', 'A', 'corretor'),
  ('BA', 'd1500000-0000-4000-8000-0000000000b1', 'B', 'admin'), ('CB', 'd1500000-0000-4000-8000-0000000000b2', 'B', 'corretor');
CREATE OR REPLACE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql STABLE AS $c$ SELECT v FROM _id WHERE k = _k $c$;
-- Apelido de um id (ou o próprio texto): os resultados nunca mostram id.
CREATE OR REPLACE FUNCTION pg_temp.ap(_x text) RETURNS text LANGUAGE sql STABLE AS
  $c$ SELECT coalesce((SELECT k FROM _id WHERE v::text = _x), _x, '-') $c$;
-- Responsável do lead: apelido, BANCO ou '-' (sem dono, fora do banco).
CREATE OR REPLACE FUNCTION pg_temp.r(_l uuid) RETURNS text LANGUAGE sql STABLE AS $c$
  SELECT CASE WHEN l.responsavel_id IS NOT NULL THEN pg_temp.ap(l.responsavel_id::text)
              WHEN l.no_banco_desde IS NOT NULL THEN 'BANCO' ELSE '-' END FROM public.leads l WHERE l.id = _l $c$;
-- Lead fictício na imobiliária A (com ou sem captador) e distribuído como os receptores fazem.
CREATE OR REPLACE FUNCTION pg_temp.lead(_nome text, _cap uuid, _origem text DEFAULT 'manual') RETURNS uuid LANGUAGE plpgsql AS $c$
DECLARE _id uuid;
BEGIN
  -- created_at = relógio real: o job ordena por created_at e, com now() fixo na transação, a ordem ficaria ao acaso.
  INSERT INTO public.leads (organization_id, nome, telefone, origem, captador_id, created_at)
  VALUES (pg_temp.u('A'), _nome, '1590000' || lpad((abs(hashtext(_nome)) % 10000)::text, 4, '0'), _origem, _cap, clock_timestamp())
  RETURNING id INTO _id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para) VALUES (pg_temp.u('A'), _id, 'criado', _origem);
  PERFORM public.lead_distribuir(_id, NULL, 'teste', NULL);
  RETURN _id;
END $c$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE r record; A uuid := pg_temp.u('A'); B uuid := pg_temp.u('B');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-distribuicao-a', 'Imobiliaria Ficticia Distribuicao A', 'ativa'),
    (B, 'teste-distribuicao-b', 'Imobiliaria Ficticia Distribuicao B', 'ativa');
  FOR r IN SELECT k, v, CASE org WHEN 'A' THEN A ELSE B END AS o, papel FROM _id WHERE papel IS NOT NULL LOOP
    INSERT INTO auth.users (id, email) VALUES (r.v, 'dist-' || lower(r.k) || '@exemplo.test');
    INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone)
    VALUES (r.v, 'Pessoa Ficticia ' || r.k, 'dist-' || lower(r.k) || '@exemplo.test', true, r.o, '1599990' || right(r.v::text, 4));
    INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (r.o, r.v, true);
    INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (r.v, r.papel::public.app_role, r.o);
  END LOOP;
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
    (pg_temp.u('ALFA'), pg_temp.u('TL'), 'Equipe Ficticia Alfa', A), (pg_temp.u('BETA'), pg_temp.u('GA'), 'Equipe Ficticia Beta', A);
  INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, origem, organization_id)
  SELECT pg_temp.u(m), pg_temp.u(t), now() - interval '30 days', 'carga_inicial', A
    FROM (VALUES ('TL', 'ALFA'), ('ANA', 'ALFA'), ('BRU', 'ALFA'), ('DIE', 'ALFA'), ('FER', 'ALFA'),
                 ('GAB', 'BETA'), ('HEL', 'BETA'), ('IGO', 'BETA')) x(m, t);
  -- NOV saiu da Alfa (vigência encerrada): não conta como da equipe.
  INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, vigente_ate, origem, organization_id)
  VALUES (pg_temp.u('NOV'), pg_temp.u('ALFA'), now() - interval '60 days', now() - interval '31 days', 'carga_inicial', A);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  PERFORM public.leads_preparar_org(B);
  UPDATE public.lead_config SET distribuicao = 'captador_depois_rodizio', prazo_aceite_min = 60, reativo_dono_id = NULL,
         ia_ativa = false, ia_corretor_passagem_id = NULL, rodizio_ultimo_id = NULL
   WHERE organization_id IN (A, B);
END $$;
SET LOCAL session_replication_role = origin;
-- team_members (a RLS do gestor/TL usa esta tabela; a história acima é a que a distribuição usa). Sem triggers.
SET LOCAL session_replication_role = replica;
INSERT INTO public.team_members (team_id, membro_id, tipo, organization_id)
SELECT pg_temp.u(t), pg_temp.u(m), 'corretor', pg_temp.u('A')
  FROM (VALUES ('ANA', 'ALFA'), ('BRU', 'ALFA'), ('DIE', 'ALFA'), ('FER', 'ALFA'), ('GAB', 'BETA'), ('HEL', 'BETA'), ('IGO', 'BETA')) x(m, t);
SET LOCAL session_replication_role = origin;
-- Ativa/desativa um corretor fictício (a trava enforce_profiles_ativo_lock só deixa o admin logado; aqui é fixture).
CREATE OR REPLACE FUNCTION pg_temp.ativo(_k text, _v boolean) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE public.profiles SET ativo = _v WHERE id = pg_temp.u(_k);
  SET LOCAL session_replication_role = origin;
END $c$;
