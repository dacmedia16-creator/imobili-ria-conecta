-- Guarda das suítes lead_mensagens_rls (t_508dca89, spec t_8ba2517e §6/§7). Roda ANTES da migration, pelo runner do kit,
-- na transação DESFEITA. Monta dados 100% fictícios (2 imobiliárias, ids fixos) e grava o BASELINE com a política
-- ORIGINAL: md5 do texto da política e, por papel, o conjunto de lead_mensagens.id visíveis (anon: o SQLSTATE).
-- Não imprime nada (o runner só aceita linhas do protocolo).
--
-- Fixtures (cada lead tem 1 conversa com 1 mensagem):
--   org A: admin_a, dono_a (2º admin, dono do Reativo), gestor_a (lidera equipe TG com corretor_a), tl_a (team_leader,
--          lidera equipe TT com membro_tl), corretor_a, membro_tl, corretor_c (sem equipe), so_locacao_a (só Locação).
--   org B: admin_b, corretor_b.
--   L1 corretor_a aceito · L2 corretor_a NÃO aceito · L3 corretor_a NO BANCO (aceito) · L4 membro_tl aceito ·
--   L5 sem responsável · L6 Reativação não distribuída (corretor_a aceito; dono do Reativo = dono_a) · L7 org B.
-- L3: pela regra atual lead no banco não tem responsável (CHECK leads_banco_sem_responsavel). Para cobrir a célula da
-- spec (gestor vê / corretor não vê lead no banco), a restrição sai SÓ nesta transação desfeita e volta NOT VALID.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
-- Age como usuário logado (uid) ou anônimo (uid NULL => papel anon, sem sub). Limpa o cache de contexto da org.
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  IF _uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'anon', true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
END $$;
-- Conjunto de mensagens visíveis do papel atual (ou o SQLSTATE do erro). Ordenado, para comparar por igualdade.
CREATE FUNCTION pg_temp.visiveis() RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  SELECT coalesce(string_agg(id::text, ',' ORDER BY id), '') INTO s FROM public.lead_mensagens;
  RETURN s;
EXCEPTION WHEN others THEN RETURN 'erro:' || SQLSTATE;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text), pg_temp.visiveis() TO authenticated, anon;

-- ---------- Dados fictícios ----------
SET LOCAL session_replication_role = replica;   -- sem gatilhos de sincronização/aviso nas inserções de montagem
CREATE TEMP TABLE u(papel text PRIMARY KEY, uid uuid);
INSERT INTO u VALUES
  ('admin_a',      'a5080000-0000-4000-8000-000000000001'), ('dono_a',      'a5080000-0000-4000-8000-000000000002'),
  ('gestor_a',     'a5080000-0000-4000-8000-000000000003'), ('tl_a',        'a5080000-0000-4000-8000-000000000004'),
  ('corretor_a',   'a5080000-0000-4000-8000-000000000005'), ('membro_tl',   'a5080000-0000-4000-8000-000000000006'),
  ('corretor_c',   'a5080000-0000-4000-8000-000000000007'), ('so_locacao_a','a5080000-0000-4000-8000-000000000008'),
  ('admin_b',      'b5080000-0000-4000-8000-000000000001'), ('corretor_b',  'b5080000-0000-4000-8000-000000000002'),
  ('anon',         NULL);
GRANT SELECT ON u TO authenticated, anon;
CREATE TEMP TABLE lid(k text PRIMARY KEY, lead uuid, conversa uuid, msg uuid);
GRANT SELECT ON lid TO authenticated, anon;

DO $$
DECLARE
  A uuid := 'a5080000-0000-4000-8000-0000000000a0'; B uuid := 'b5080000-0000-4000-8000-0000000000b0';
  TG uuid := 'a5080000-0000-4000-8000-0000000000e1'; TT uuid := 'a5080000-0000-4000-8000-0000000000e2';
  r record; _l uuid; _c uuid; _m uuid;
  ua uuid := (SELECT uid FROM u WHERE papel = 'admin_a');   ud uuid := (SELECT uid FROM u WHERE papel = 'dono_a');
  ug uuid := (SELECT uid FROM u WHERE papel = 'gestor_a');  ut uuid := (SELECT uid FROM u WHERE papel = 'tl_a');
  uc uuid := (SELECT uid FROM u WHERE papel = 'corretor_a'); um uuid := (SELECT uid FROM u WHERE papel = 'membro_tl');
  ux uuid := (SELECT uid FROM u WHERE papel = 'corretor_c'); ul uuid := (SELECT uid FROM u WHERE papel = 'so_locacao_a');
  ub uuid := (SELECT uid FROM u WHERE papel = 'admin_b');   cb uuid := (SELECT uid FROM u WHERE papel = 'corretor_b');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-t508-a', 'Imobiliaria Ficticia T508 A', 'ativa'), (B, 'teste-t508-b', 'Imobiliaria Ficticia T508 B', 'ativa');
  INSERT INTO auth.users (id) SELECT uid FROM u WHERE uid IS NOT NULL;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT uid, 'Pessoa Ficticia ' || papel, 't508-' || papel || '@exemplo.test', true,
         CASE WHEN papel IN ('admin_b', 'corretor_b') THEN B ELSE A END FROM u WHERE uid IS NOT NULL;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN papel IN ('admin_b', 'corretor_b') THEN B ELSE A END, uid, true FROM u WHERE uid IS NOT NULL;
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (ua, 'admin', A), (ud, 'admin', A), (ug, 'gestor', A), (ut, 'team_leader', A), (uc, 'corretor', A),
    (um, 'corretor', A), (ux, 'corretor', A), (ul, 'locacao', A), (ub, 'admin', B), (cb, 'corretor', B);
  INSERT INTO public.teams (id, nome, lider_id, organization_id) VALUES
    (TG, 'Equipe Ficticia T508 G', ug, A), (TT, 'Equipe Ficticia T508 T', ut, A);
  INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES (TG, uc, A), (TT, um, A);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.lead_config (organization_id, reativo_dono_id) VALUES (A, ud), (B, NULL)
  ON CONFLICT (organization_id) DO UPDATE SET reativo_dono_id = excluded.reativo_dono_id;

  ALTER TABLE public.leads DROP CONSTRAINT leads_banco_sem_responsavel;
  FOR r IN SELECT * FROM (VALUES
      ('L1', A, uc,   true,  false, 'manual', NULL::text),
      ('L2', A, uc,   false, false, 'manual', NULL),
      ('L3', A, uc,   true,  true,  'manual', NULL),
      ('L4', A, um,   true,  false, 'manual', NULL),
      ('L5', A, NULL, false, false, 'manual', NULL),
      ('L6', A, uc,   true,  false, 'outro',  'c2s-reativ:t508-l6'),
      ('L7', B, cb,   true,  false, 'manual', NULL)) v(k, org, resp, aceito, banco, origem, ext)
  LOOP
    INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, responsavel_id,
                              atribuido_em, aceito_em, no_banco_desde)
    VALUES (r.org, 'Lead Ficticio T508 ' || r.k, '1590000508' || right(r.k, 1), r.origem, r.ext, 'novo', r.resp,
            CASE WHEN r.resp IS NOT NULL THEN now() END, CASE WHEN r.aceito THEN now() END,
            CASE WHEN r.banco THEN now() END)
    RETURNING id INTO _l;
    INSERT INTO public.lead_conversas (organization_id, lead_id, canal) VALUES (r.org, _l, 'teste') RETURNING id INTO _c;
    INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
    VALUES (r.org, _c, 'ia', 'Mensagem ficticia ' || r.k, 'simulada') RETURNING id INTO _m;
    INSERT INTO lid VALUES (r.k, _l, _c, _m);
  END LOOP;
  ALTER TABLE public.leads ADD CONSTRAINT leads_banco_sem_responsavel
    CHECK (no_banco_desde IS NULL OR responsavel_id IS NULL) NOT VALID;
END $$;
SET LOCAL session_replication_role = origin;

-- ---------- Baseline com a política ORIGINAL ----------
CREATE TEMP TABLE base_pol AS
  SELECT md5(pg_get_expr(p.polqual, p.polrelid)) AS h, pg_get_expr(p.polqual, p.polrelid) AS q
    FROM pg_policy p WHERE p.polrelid = 'public.lead_mensagens'::regclass AND p.polname = 'lead_mensagens_read';
CREATE TEMP TABLE base_vis(papel text PRIMARY KEY, ids text);
GRANT ALL ON base_vis TO authenticated, anon;
DO $$ DECLARE l record; BEGIN
  FOR l IN SELECT * FROM u WHERE papel IN ('admin_a','gestor_a','tl_a','corretor_a','corretor_c','so_locacao_a','admin_b','anon') LOOP
    PERFORM pg_temp.as_user(l.uid);
    INSERT INTO base_vis VALUES (l.papel, pg_temp.visiveis());
    RESET ROLE;
  END LOOP; END $$;
