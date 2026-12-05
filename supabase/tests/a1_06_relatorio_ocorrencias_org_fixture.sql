-- A1-06: fixture sintética org A × org B para relatorio_ocorrencias_concluidas(). Dados fictícios.
-- Usado por supabase/tests/run-a1-06-relatorio-ocorrencias-org.sh dentro de BEGIN … ROLLBACK. Nunca produção.
-- Prefixos: a6…a = org A, a6…b = org B. Sem nomes reais.
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _fx (k text PRIMARY KEY, v uuid, org char(1));
INSERT INTO _fx (k, v, org) VALUES
  ('org_a', 'a6000000-0000-4000-8000-0000000000a0', 'A'), ('org_b', 'a6000000-0000-4000-8000-0000000000b0', 'B'),
  -- org A: um usuário por papel da lista
  ('corretor_a', 'a6000000-0000-4000-8000-00000000a001', 'A'), ('gestor_a', 'a6000000-0000-4000-8000-00000000a002', 'A'),
  ('tl_a', 'a6000000-0000-4000-8000-00000000a003', 'A'), ('financeiro_a', 'a6000000-0000-4000-8000-00000000a004', 'A'),
  ('admin_a', 'a6000000-0000-4000-8000-00000000a005', 'A'), ('super_admin_a', 'a6000000-0000-4000-8000-00000000a006', 'A'),
  ('juridico_a', 'a6000000-0000-4000-8000-00000000a007', 'A'), ('lancamento_a', 'a6000000-0000-4000-8000-00000000a008', 'A'),
  ('colider_a', 'a6000000-0000-4000-8000-00000000a009', 'A'), ('staff_a', 'a6000000-0000-4000-8000-00000000a00a', 'A'),
  ('inativo_a', 'a6000000-0000-4000-8000-00000000a00b', 'A'), ('sem_org', 'a6000000-0000-4000-8000-00000000a00c', 'A'),
  ('papel_so_b', 'a6000000-0000-4000-8000-00000000a00d', 'A'), ('visitante', 'a6000000-0000-4000-8000-00000000a00e', 'A'),
  ('sa_sem_pa', 'a6000000-0000-4000-8000-00000000a00f', 'A'), ('sa_sem_pa_sid', 'a6000000-0000-4000-8000-0000000af00f', 'A'),
  ('sale_a1', 'a6000000-0000-4000-8000-00000000a101', 'A'), ('sale_a2', 'a6000000-0000-4000-8000-00000000a102', 'A'),
  ('occ_a1', 'a6000000-0000-4000-8000-00000000a201', 'A'), ('occ_a2', 'a6000000-0000-4000-8000-00000000a202', 'A'),
  ('team_a', 'a6000000-0000-4000-8000-00000000a301', 'A'),
  -- org B
  ('corretor_b', 'a6000000-0000-4000-8000-00000000b001', 'B'), ('admin_b', 'a6000000-0000-4000-8000-00000000b005', 'B'),
  ('super_admin_b', 'a6000000-0000-4000-8000-00000000b006', 'B'), ('colider_b', 'a6000000-0000-4000-8000-00000000b009', 'B'),
  ('lider_b', 'a6000000-0000-4000-8000-00000000b003', 'B'),
  ('sale_b1', 'a6000000-0000-4000-8000-00000000b101', 'B'), ('occ_b1', 'a6000000-0000-4000-8000-00000000b201', 'B'),
  ('team_b', 'a6000000-0000-4000-8000-00000000b301', 'B'),
  -- plataforma (platform_admins), sem papel em user_roles, perfil de origem em B
  ('plat', 'a6000000-0000-4000-8000-0000000000ff', 'P'), ('plat_sid_a', 'a6000000-0000-4000-8000-0000000f00a0', 'P'),
  ('plat_sid_b', 'a6000000-0000-4000-8000-0000000f00b0', 'P');
-- Linhas de org B "penduradas" em ocorrência/venda de A (N16): ids próprios, todos org B.
INSERT INTO _fx (k, v, org) VALUES
  ('oc_b_em_a', 'a6000000-0000-4000-8000-00000000b401', 'B'), ('op_b_em_a', 'a6000000-0000-4000-8000-00000000b402', 'B'),
  ('hist_b_em_a', 'a6000000-0000-4000-8000-00000000b403', 'B');

CREATE FUNCTION pg_temp.fx(_k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM _fx WHERE k = _k $$;

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (pg_temp.fx('org_a'), 'teste-a106-a', 'Imobiliaria A106 A', 'ativa'),
  (pg_temp.fx('org_b'), 'teste-a106-b', 'Imobiliaria A106 B', 'ativa');
INSERT INTO auth.users (id)
  SELECT v FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT LIKE 'sale_%' AND k NOT LIKE 'occ_%' AND k NOT LIKE 'team_%'
    AND k NOT LIKE '%_sid%' AND k NOT LIKE '%_em_a';
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT v, 'Pessoa ' || k, k || '@a106.test', k <> 'inativo_a',
         CASE WHEN org = 'A' AND k NOT IN ('visitante') THEN pg_temp.fx('org_a') ELSE pg_temp.fx('org_b') END
  FROM _fx WHERE k NOT LIKE 'org_%' AND k NOT LIKE 'sale_%' AND k NOT LIKE 'occ_%' AND k NOT LIKE 'team_%'
    AND k NOT LIKE '%_sid%' AND k NOT LIKE '%_em_a';
-- Vínculos ativos: todos da A em A (menos sem_org); visitante tem perfil de origem B, vínculo ativo só em A
-- (multiunidade, D5); papel_so_b é membro de A mas tem papel só em B. B em B. Plataforma sem vínculo.
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT pg_temp.fx('org_a'), v, true FROM _fx
   WHERE org = 'A' AND k IN ('corretor_a','gestor_a','tl_a','financeiro_a','admin_a','super_admin_a','juridico_a',
                             'lancamento_a','colider_a','staff_a','inativo_a','papel_so_b','visitante','sa_sem_pa')
  UNION ALL
  SELECT pg_temp.fx('org_b'), v, true FROM _fx WHERE k IN ('corretor_b','admin_b','super_admin_b','colider_b','lider_b');
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.fx('corretor_a'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('gestor_a'), 'gestor', pg_temp.fx('org_a')),
  (pg_temp.fx('tl_a'), 'team_leader', pg_temp.fx('org_a')),
  (pg_temp.fx('financeiro_a'), 'financeiro', pg_temp.fx('org_a')),
  (pg_temp.fx('admin_a'), 'admin', pg_temp.fx('org_a')),
  (pg_temp.fx('super_admin_a'), 'super_admin', pg_temp.fx('org_a')),
  (pg_temp.fx('juridico_a'), 'juridico', pg_temp.fx('org_a')),
  (pg_temp.fx('lancamento_a'), 'lancamento', pg_temp.fx('org_a')),
  (pg_temp.fx('colider_a'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('staff_a'), 'staff', pg_temp.fx('org_a')),
  (pg_temp.fx('inativo_a'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('sem_org'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('papel_so_b'), 'corretor', pg_temp.fx('org_b')),
  (pg_temp.fx('visitante'), 'corretor', pg_temp.fx('org_a')),
  (pg_temp.fx('sa_sem_pa'), 'super_admin', pg_temp.fx('org_a')),
  (pg_temp.fx('corretor_b'), 'corretor', pg_temp.fx('org_b')),
  (pg_temp.fx('admin_b'), 'admin', pg_temp.fx('org_b')),
  (pg_temp.fx('super_admin_b'), 'super_admin', pg_temp.fx('org_b')),
  (pg_temp.fx('lider_b'), 'gestor', pg_temp.fx('org_b')),
  (pg_temp.fx('colider_b'), 'corretor', pg_temp.fx('org_b')),
  -- N15: o corretor da A também tem papel válido em B (não pode ligar pessoa de B ao relatório de A, nem vice-versa)
  (pg_temp.fx('corretor_b'), 'gestor', pg_temp.fx('org_b'));
INSERT INTO public.teams (id, nome, organization_id, lider_id, parent_team_id) VALUES
  (pg_temp.fx('team_a'), 'Equipe A106 A', pg_temp.fx('org_a'), pg_temp.fx('tl_a'), NULL),
  (pg_temp.fx('team_b'), 'Equipe A106 B', pg_temp.fx('org_b'), pg_temp.fx('lider_b'), NULL);
INSERT INTO public.team_members (team_id, membro_id, organization_id) VALUES
  (pg_temp.fx('team_a'), pg_temp.fx('corretor_a'), pg_temp.fx('org_a')),
  (pg_temp.fx('team_b'), pg_temp.fx('corretor_b'), pg_temp.fx('org_b'));
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES
  (pg_temp.fx('team_a'), pg_temp.fx('colider_a'), pg_temp.fx('org_a')),
  (pg_temp.fx('team_b'), pg_temp.fx('colider_b'), pg_temp.fx('org_b'));
INSERT INTO public.sales (id, organization_id, corretor_id, codigo_interno, status) VALUES
  (pg_temp.fx('sale_a1'), pg_temp.fx('org_a'), pg_temp.fx('corretor_a'), '106000001-1', 'ocorrencia_concluida'),
  (pg_temp.fx('sale_a2'), pg_temp.fx('org_a'), pg_temp.fx('corretor_a'), '106000002-1', 'ocorrencia_concluida'),
  (pg_temp.fx('sale_b1'), pg_temp.fx('org_b'), pg_temp.fx('corretor_b'), '106000003-1', 'ocorrencia_concluida');
INSERT INTO public.occurrences (id, sale_id, organization_id, status, valor_comissao, data_assinatura) VALUES
  (pg_temp.fx('occ_a1'), pg_temp.fx('sale_a1'), pg_temp.fx('org_a'), 'concluida', 1000, DATE '2026-11-01'),
  (pg_temp.fx('occ_a2'), pg_temp.fx('sale_a2'), pg_temp.fx('org_a'), 'concluida', 2000, DATE '2026-11-02'),
  (pg_temp.fx('occ_b1'), pg_temp.fx('sale_b1'), pg_temp.fx('org_b'), 'concluida', 3000, DATE '2026-11-03');
-- Histórico de assinatura legítimo da A (a1) e da B.
INSERT INTO public.sale_status_history (sale_id, para, organization_id, created_at) VALUES
  (pg_temp.fx('sale_a1'), 'contrato_assinado', pg_temp.fx('org_a'), TIMESTAMPTZ '2026-10-10 12:00-03'),
  (pg_temp.fx('sale_b1'), 'contrato_assinado', pg_temp.fx('org_b'), TIMESTAMPTZ '2026-10-11 12:00-03');
-- Comissões: participante da A em a1 (com o visitante multiunidade) e da B em b1; sócio da A em a1.
INSERT INTO public.occurrence_commissions (occurrence_id, papel, organization_id, user_id, nome, valor) VALUES
  (pg_temp.fx('occ_a1'), 'corretor_vendedor', pg_temp.fx('org_a'), pg_temp.fx('corretor_a'), 'Pessoa corretor_a', 300),
  (pg_temp.fx('occ_a1'), 'corretor_captador', pg_temp.fx('org_a'), pg_temp.fx('corretor_a'), 'Pessoa corretor_a', 50),
  (pg_temp.fx('occ_a1'), 'corretor_vendedor', pg_temp.fx('org_a'), pg_temp.fx('visitante'), 'Pessoa visitante', 100),
  (pg_temp.fx('occ_b1'), 'corretor_vendedor', pg_temp.fx('org_b'), pg_temp.fx('corretor_b'), 'Pessoa corretor_b', 500);
INSERT INTO public.occurrence_partners (occurrence_id, organization_id, valor, tipo) VALUES
  (pg_temp.fx('occ_a1'), pg_temp.fx('org_a'), 100, 'imobiliaria_externa');
-- N16: linhas com organization_id de B apontando para ocorrência/venda de A (só possível sem RLS/trigger).
INSERT INTO public.occurrence_commissions (id, occurrence_id, papel, organization_id, user_id, nome, valor, sem_cadastro_confirmado)
  VALUES (pg_temp.fx('oc_b_em_a'), pg_temp.fx('occ_a2'), 'corretor_vendedor', pg_temp.fx('org_b'), pg_temp.fx('corretor_b'),
          'Pessoa corretor_b', 700, true);
INSERT INTO public.occurrence_partners (id, occurrence_id, organization_id, valor, tipo)
  VALUES (pg_temp.fx('op_b_em_a'), pg_temp.fx('occ_a2'), pg_temp.fx('org_b'), 400, 'imobiliaria_externa');
INSERT INTO public.sale_status_history (id, sale_id, para, organization_id, created_at)
  VALUES (pg_temp.fx('hist_b_em_a'), pg_temp.fx('sale_a2'), 'contrato_assinado', pg_temp.fx('org_b'),
          TIMESTAMPTZ '2026-12-01 12:00-03');
-- Plataforma: administrador da plataforma com duas sessões de contexto válidas (A e B).
-- O super_admin da A tenta o mesmo sem estar em platform_admins (deve ser ignorado pelo mt_pc_context_id).
INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.fx('plat'));
INSERT INTO auth.sessions (id, user_id) VALUES
  (pg_temp.fx('plat_sid_a'), pg_temp.fx('plat')), (pg_temp.fx('plat_sid_b'), pg_temp.fx('plat')),
  (pg_temp.fx('sa_sem_pa_sid'), pg_temp.fx('sa_sem_pa'));
INSERT INTO public.platform_org_context_sessions (actor_user_id, auth_session_id, organization_id, expires_at) VALUES
  (pg_temp.fx('plat'), pg_temp.fx('plat_sid_a'), pg_temp.fx('org_a'), now() + interval '1 hour'),
  (pg_temp.fx('plat'), pg_temp.fx('plat_sid_b'), pg_temp.fx('org_b'), now() + interval '1 hour'),
  (pg_temp.fx('sa_sem_pa'), pg_temp.fx('sa_sem_pa_sid'), pg_temp.fx('org_b'), now() + interval '1 hour');
SET LOCAL session_replication_role = origin;

-- Chamada como usuário (claims + role authenticated). Erro vira {"erro": SQLSTATE}.
CREATE FUNCTION pg_temp.rel(_uid uuid, _sid uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', (jsonb_build_object('sub', _uid, 'role', 'authenticated')
    || CASE WHEN _sid IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('session_id', _sid) END)::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  SET LOCAL ROLE authenticated;
  BEGIN _r := public.relatorio_ocorrencias_concluidas();
  EXCEPTION WHEN OTHERS THEN _r := jsonb_build_object('erro', SQLSTATE); END;
  RESET ROLE;
  RETURN _r;
END $c$;
-- Todos os uuids presentes no payload (qualquer chave, qualquer profundidade).
CREATE FUNCTION pg_temp.uuids(_j jsonb) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg(DISTINCT (x #>> '{}')::uuid), '{}')
    FROM jsonb_path_query(_j, 'strict $.** ? (@.type() == "string")') x
   WHERE (x #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' $$;
CREATE FUNCTION pg_temp.ids_org(_o char) RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT array_agg(v) FROM _fx WHERE org = _o AND k NOT LIKE 'org_%' $$;
-- ids da chave _k (campo _f) do payload
CREATE FUNCTION pg_temp.col(_j jsonb, _k text, _f text) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg((e ->> _f)::uuid ORDER BY (e ->> _f)), '{}') FROM jsonb_array_elements(_j -> _k) e
   WHERE e ->> _f IS NOT NULL $$;
-- S1: simula a perda da proteção implícita (a org_isolation das 10 tabelas, ou a herança
-- mt_1b_definer -> authenticated) só durante a chamada. Subtransação desfeita com RAISE; devolve o payload.
CREATE FUNCTION pg_temp.s1(_uid uuid, _modo text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _j jsonb; _t text;
BEGIN
  BEGIN
    IF _modo = 'sem_org_isolation' THEN
      FOREACH _t IN ARRAY ARRAY['occurrences','sales','sale_status_history','occurrence_partners','occurrence_commissions',
                                'profiles','user_roles','team_members','teams','team_co_leaders'] LOOP
        EXECUTE format('DROP POLICY org_isolation ON public.%I', _t);
      END LOOP;
    ELSIF _modo = 'sem_heranca' THEN
      EXECUTE 'REVOKE authenticated FROM mt_1b_definer';
    ELSE RAISE EXCEPTION 'modo invalido %', _modo;
    END IF;
    _j := pg_temp.rel(_uid);
    RAISE EXCEPTION USING ERRCODE = 'P0A06', MESSAGE = 'desfaz s1';
  EXCEPTION WHEN SQLSTATE 'P0A06' THEN NULL;
  END;
  RETURN _j;
END $c$;
CREATE FUNCTION pg_temp.ids_b(_j jsonb) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT cardinality(ARRAY(SELECT unnest(pg_temp.uuids(_j)) INTERSECT SELECT unnest(pg_temp.ids_org('B')))) $$;
CREATE FUNCTION pg_temp.ok(_nome text, _ok boolean, _info text DEFAULT '') RETURNS void LANGUAGE sql AS
  $$ INSERT INTO _t (nome, ok, info) VALUES (_nome, coalesce(_ok, false), _info) $$;
