-- Montagem fictícia da F1 "Entrar como" (t_0d1e3876), usada pela suíte de 52, pelo ensaio legado/rollback e
-- pelo ensaio de concorrência. Só fixtures ecp-*@example.test nas agências de homologação A e B. Sem saída.
CREATE FUNCTION pg_temp.u(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ecp-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.t(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ecp-team-' || _k)::uuid $$;
GRANT EXECUTE ON FUNCTION pg_temp.u(text), pg_temp.t(text) TO authenticated, anon, service_role;
-- ===================== MONTAGEM (fictícia) =====================
DO $$
DECLARE
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '2a000000-0000-4000-8000-0000000000b0';
  k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['ges','tl','tl2','cor_g','in_g','tl_g','adm_g','sa_g','plat_g','mix_g','sub_g',
    'cor_t','in_t','ges_t','adm_t','sa_t','plat_t','mix_t','aux_t','cor_o','adm_a','sa_a','fin_a','jur_a',
    'plat_p','ges_b','cor_b','adm_b'] LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                            email_confirmed_at, created_at, updated_at)
    VALUES (pg_temp.u(k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'ecp-' || k || '@example.test',
            jsonb_build_object('organization_id', CASE WHEN k IN ('ges_b','cor_b','adm_b') THEN b ELSE a END),
            jsonb_build_object('nome', 'Teste ' || k), now(), now(), now());
  END LOOP;
  -- handle_new_user já deu 'corretor' a todos; troca os papéis de quem não é só corretor.
  DELETE FROM public.user_roles WHERE user_id IN (SELECT pg_temp.u(x) FROM unnest(ARRAY['ges','tl','tl2',
    'tl_g','adm_g','sa_g','ges_t','adm_t','sa_t','adm_a','sa_a','fin_a','jur_a','ges_b','adm_b']) x);
  INSERT INTO public.user_roles (organization_id, user_id, role) VALUES
    (a, pg_temp.u('ges'), 'gestor'), (a, pg_temp.u('tl'), 'team_leader'), (a, pg_temp.u('tl2'), 'team_leader'),
    (a, pg_temp.u('tl_g'), 'team_leader'), (a, pg_temp.u('adm_g'), 'admin'), (a, pg_temp.u('sa_g'), 'super_admin'),
    (a, pg_temp.u('mix_g'), 'financeiro'),
    (a, pg_temp.u('ges_t'), 'gestor'), (a, pg_temp.u('adm_t'), 'admin'), (a, pg_temp.u('sa_t'), 'super_admin'),
    (a, pg_temp.u('mix_t'), 'juridico'),
    (a, pg_temp.u('adm_a'), 'admin'), (a, pg_temp.u('adm_a'), 'gestor'),          -- Q2: admin + gestor
    (a, pg_temp.u('sa_a'), 'super_admin'), (a, pg_temp.u('sa_a'), 'team_leader'),  -- Q2: super_admin + TL
    (a, pg_temp.u('fin_a'), 'financeiro'), (a, pg_temp.u('jur_a'), 'juridico'),
    (b, pg_temp.u('ges_b'), 'gestor'), (b, pg_temp.u('adm_b'), 'admin');
  INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.u('plat_g')), (pg_temp.u('plat_t')), (pg_temp.u('plat_p'));

  INSERT INTO public.teams (id, organization_id, lider_id, nome) VALUES
    (pg_temp.t('g'), a, pg_temp.u('ges'), 'ECP gestor'),
    (pg_temp.t('t'), a, pg_temp.u('tl'), 'ECP tl'),
    (pg_temp.t('aux'), a, pg_temp.u('tl2'), 'ECP auxiliar'),
    (pg_temp.t('o'), a, pg_temp.u('tl2'), 'ECP outra'),
    (pg_temp.t('b'), b, pg_temp.u('ges_b'), 'ECP B');
  INSERT INTO public.teams (id, organization_id, lider_id, nome, parent_team_id) VALUES
    (pg_temp.t('gsub'), a, pg_temp.u('tl2'), 'ECP filha', pg_temp.t('g'));
  INSERT INTO public.team_co_leaders (organization_id, team_id, user_id) VALUES
    (a, pg_temp.t('aux'), pg_temp.u('tl')),     -- TL é líder auxiliar da equipe 'aux'
    (a, pg_temp.t('g'), pg_temp.u('adm_a')),    -- admin+gestor é auxiliar da equipe do gestor (Q2)
    (a, pg_temp.t('g'), pg_temp.u('sa_a'));     -- super_admin+TL idem
  INSERT INTO public.team_members (organization_id, team_id, membro_id)
  SELECT a, pg_temp.t('g'), pg_temp.u(x) FROM unnest(ARRAY['cor_g','in_g','tl_g','adm_g','sa_g','plat_g','mix_g']) x;
  INSERT INTO public.team_members (organization_id, team_id, membro_id)
  SELECT a, pg_temp.t('t'), pg_temp.u(x) FROM unnest(ARRAY['cor_t','in_t','ges_t','adm_t','sa_t','plat_t','mix_t']) x;
  INSERT INTO public.team_members (organization_id, team_id, membro_id) VALUES
    (a, pg_temp.t('gsub'), pg_temp.u('sub_g')), (a, pg_temp.t('aux'), pg_temp.u('aux_t')),
    (a, pg_temp.t('o'), pg_temp.u('cor_o')), (b, pg_temp.t('b'), pg_temp.u('cor_b'));

  -- Inativos (o gatilho de profiles exige um admin: usa o admin da agência, só nesta transação).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('adm_g'), 'role', 'authenticated')::text, true);
  PERFORM set_config('mt.ctx', '', true);
  UPDATE public.profiles SET ativo = false WHERE id IN (pg_temp.u('in_g'), pg_temp.u('in_t'));
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
END $$;

-- Multiunidade (D12): 'adm_m' é admin nas agências B (origem, unidade atual) e A (2ª unidade pela liberação
-- auditada, mesmo grupo).
DO $$
DECLARE
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '2a000000-0000-4000-8000-0000000000b0';
  g uuid;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          email_confirmed_at, created_at, updated_at)
  VALUES (pg_temp.u('adm_m'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ecp-adm_m@example.test', jsonb_build_object('organization_id', b), jsonb_build_object('nome', 'Teste adm_m'),
          now(), now(), now());
  DELETE FROM public.user_roles WHERE user_id = pg_temp.u('adm_m');
  INSERT INTO public.user_roles (organization_id, user_id, role) VALUES (b, pg_temp.u('adm_m'), 'admin');
  -- Sem esquema multiunidade (homologação atual): adm_m fica só na unidade B (caso de outra org).
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                  AND table_name = 'organizations' AND column_name = 'group_id') THEN
    RETURN;
  END IF;
  -- Grupo pelas RPCs oficiais da plataforma (como o painel faz), só nesta transação.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('plat_p'), 'role', 'authenticated')::text, true);
  PERFORM set_config('mt.ctx', '', true);
  g := (SELECT group_id FROM public.organizations WHERE id = a);
  IF g IS NULL THEN
    g := public.platform_group_create('ECP grupo');
    PERFORM public.platform_group_set_org(a, g);
  END IF;
  IF (SELECT group_id FROM public.organizations WHERE id = b) IS DISTINCT FROM g THEN
    PERFORM public.platform_group_set_org(b, NULL);
    PERFORM public.platform_group_set_org(b, g);
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mu.liberacao', '1', true);
  INSERT INTO public.organization_members (organization_id, user_id, ativo, origem) VALUES (a, pg_temp.u('adm_m'), true, 'segunda_unidade');
  PERFORM set_config('mu.liberacao', '', true);
  INSERT INTO public.user_roles (organization_id, user_id, role) VALUES (a, pg_temp.u('adm_m'), 'admin');
END $$;
