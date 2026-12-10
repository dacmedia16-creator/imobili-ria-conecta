-- Montagem da suíte ficha_listar_cadastro (migration 20270418120000, cartão t_762be97b).
-- Roda pelo runner do kit (run-ficha-listar-cadastro.sh), numa transação desfeita, em banco descartável.
-- Dados 100% fictícios, criados aqui. Nada aqui imprime linha de tabela.
--
-- Imobiliária A: staff, admin, super_admin (porteiro "vê"); corretor, gestor, team_leader, financeiro ("não vê");
--   ALVO (corretor com CPF/CRECI/ID/links/2 locais), ALVO2 (local inativo), VAZIO (cadastro só com ''/espaços),
--   INATIVO (perfil inativo), DESLIGADO (membro inativo), PLAT (dono da plataforma, membro da A).
-- Imobiliária B: staff B e admin B (outra imobiliária).
-- Locais: R1 ativo e 'ativa' na A; R2 ativo, 'recusada' na A e 'ativa' na B; R3 inativo (r.ativo=false), 'ativa' na A.

-- Helpers (persistem na sessão; usados também pela suíte) ------------------------------------------------
CREATE FUNCTION pg_temp.claims(_uid text, _sid text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
           (json_build_object('sub', _uid, 'role', 'authenticated')::jsonb
            || CASE WHEN _sid IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('session_id', _sid) END)::text, true),
         set_config('request.jwt.claim.sub', coalesce(_uid, ''), true) $$;
-- Chama a RPC como o usuário (ou anônimo se _uid = 'anon'). Devolve o jsonb, ou NULL se deu erro.
CREATE FUNCTION pg_temp.chama(_uid text, _sid text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE _r jsonb;
BEGIN
  IF _uid = 'anon' THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'anon', true);
  ELSE
    PERFORM pg_temp.claims(_uid, _sid);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
  BEGIN
    _r := public.ficha_colaboradores_listar();
  EXCEPTION WHEN others THEN _r := NULL;
  END;
  RESET ROLE;
  RETURN _r;
END $$;
-- Mesmo que chama(), mas devolve só o SQLSTATE do erro (NULL se passou). Nunca a mensagem.
CREATE FUNCTION pg_temp.codigo(_uid text, _sid text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _c text;
BEGIN
  IF _uid = 'anon' THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'anon', true);
  ELSE
    PERFORM pg_temp.claims(_uid, _sid);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
  BEGIN
    PERFORM public.ficha_colaboradores_listar();
    _c := NULL;
  EXCEPTION WHEN others THEN _c := SQLSTATE;
  END;
  RESET ROLE;
  RETURN _c;
END $$;
-- Linha de UMA pessoa no retorno (ou NULL se ela não está na lista).
CREATE FUNCTION pg_temp.pessoa(_res jsonb, _uid text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT e FROM jsonb_array_elements(coalesce(_res -> 'colaboradores', '[]'::jsonb)) e
   WHERE e ->> 'user_id' = _uid $$;

-- Fotos da função e do retorno em cada etapa (1 = antes, 2 = migration, 3 = rollback): captura.sql.
CREATE TEMP TABLE snap(etapa int, md5 text, cfg text, vol "char", secdef bool, acl text, dono text,
                       res_admin jsonb, res_staff jsonb);

\set org_a 'a1000000-0000-4000-8000-0000000000a0'
\set org_b 'b1000000-0000-4000-8000-0000000000b0'
\set staff 'a1000000-0000-4000-8000-000000000001'
\set admin 'a1000000-0000-4000-8000-000000000002'
\set sa 'a1000000-0000-4000-8000-000000000003'
\set corretor 'a1000000-0000-4000-8000-000000000004'
\set gestor 'a1000000-0000-4000-8000-000000000005'
\set tl 'a1000000-0000-4000-8000-000000000006'
\set fin 'a1000000-0000-4000-8000-000000000007'
\set alvo 'a1000000-0000-4000-8000-000000000008'
\set alvo2 'a1000000-0000-4000-8000-000000000009'
\set vazio 'a1000000-0000-4000-8000-00000000000a'
\set inativo 'a1000000-0000-4000-8000-00000000000b'
\set deslig 'a1000000-0000-4000-8000-00000000000c'
\set plat 'f1000000-0000-4000-8000-000000000001'
\set staff_b 'b1000000-0000-4000-8000-000000000001'
\set admin_b 'b1000000-0000-4000-8000-000000000002'
\set team 'a1000000-0000-4000-8000-0000000000f1'
\set sid_imp 'd1000000-0000-4000-8000-000000000001'

-- Montagem sem gatilhos (só nesta transação) --------------------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  (:'org_a', 'teste-f1-ficha-a', 'Imobiliaria Ficticia A', 'ativa'),
  (:'org_b', 'teste-f1-ficha-b', 'Imobiliaria Ficticia B', 'ativa');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'staff', :'admin', :'sa', :'corretor', :'gestor', :'tl', :'fin',
  :'alvo', :'alvo2', :'vazio', :'inativo', :'deslig', :'plat', :'staff_b', :'admin_b']::uuid[]);
INSERT INTO auth.sessions (id, user_id) VALUES (:'sid_imp', :'admin');
INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone, cpf, creci, remax_id,
                             pagina_pessoal_url, instagram_url) VALUES
  (:'staff', 'Ficticio Staff', 'staff@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'admin', 'Ficticio Admin', 'admin@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'sa', 'Ficticio Super', 'sa@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'corretor', 'Ficticio Corretor', 'c@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'gestor', 'Ficticio Gestor', 'g@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'tl', 'Ficticio Lider', 'tl@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'fin', 'Ficticio Financeiro', 'f@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  -- Valores de formato válido (as CHECKs de profiles valem também com gatilhos desligados), todos fictícios.
  (:'alvo', 'Ficticio Alvo', 'alvo@ficticio.test', true, :'org_a', '15900000901', '529.982.247-25',
     'CRECI-F1-901', '630000901', 'https://exemplo.test/pagina-ficticia', 'https://instagram.com/ficticio_f1'),
  (:'alvo2', 'Ficticio Alvo Dois', 'alvo2@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'vazio', 'Ficticio Vazio', 'vazio@ficticio.test', true, :'org_a', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'inativo', 'Ficticio Inativo', 'ina@ficticio.test', false, :'org_a', NULL, '111.444.777-35', NULL, NULL, NULL, NULL),
  (:'deslig', 'Ficticio Desligado', 'des@ficticio.test', true, :'org_a', NULL, '123.456.789-09', NULL, NULL, NULL, NULL),
  (:'plat', 'Ficticio Plataforma', 'plat@ficticio.test', true, :'org_a', NULL, '390.533.447-05', NULL, NULL, NULL, NULL),
  (:'staff_b', 'Ficticio Staff B', 'sb@ficticio.test', true, :'org_b', NULL, NULL, NULL, NULL, NULL, NULL),
  (:'admin_b', 'Ficticio Admin B', 'ab@ficticio.test', true, :'org_b', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'staff', true), (:'org_a', :'admin', true), (:'org_a', :'sa', true), (:'org_a', :'corretor', true),
  (:'org_a', :'gestor', true), (:'org_a', :'tl', true), (:'org_a', :'fin', true), (:'org_a', :'alvo', true),
  (:'org_a', :'alvo2', true), (:'org_a', :'vazio', true), (:'org_a', :'inativo', true), (:'org_a', :'deslig', false),
  (:'org_a', :'plat', true), (:'org_b', :'staff_b', true), (:'org_b', :'admin_b', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'staff', 'staff', :'org_a'), (:'admin', 'admin', :'org_a'), (:'sa', 'super_admin', :'org_a'),
  (:'corretor', 'corretor', :'org_a'), (:'gestor', 'gestor', :'org_a'), (:'tl', 'team_leader', :'org_a'),
  (:'fin', 'financeiro', :'org_a'), (:'alvo', 'corretor', :'org_a'), (:'alvo2', 'corretor', :'org_a'),
  (:'vazio', 'corretor', :'org_a'), (:'inativo', 'corretor', :'org_a'), (:'deslig', 'corretor', :'org_a'),
  (:'plat', 'super_admin', :'org_a'), (:'staff_b', 'staff', :'org_b'), (:'admin_b', 'admin', :'org_b');
INSERT INTO public.platform_admins (user_id) VALUES (:'plat');
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES (:'team', :'gestor', 'Equipe Ficticia', :'org_a');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES (:'alvo', :'team', :'org_a');
-- "Entrar como": o dono da plataforma operando a conta do admin da A (sessão sid_imp).
INSERT INTO public.operational_impersonation_sessions (actor_user_id, target_user_id, auth_session_id, status,
                                                      started_at, organization_id)
  VALUES (:'plat', :'admin', :'sid_imp', 'active', now(), :'org_a');
-- Locais (ids altos para não colidir com o catálogo do banco).
INSERT INTO public.positioning_regions (id, cidade, uf, zona, nome, tipo, ativo, organization_id) VALUES
  (990000001, 'Cidade Ficticia', 'SP', 'Zona Ficticia Norte', 'Bairro Ficticio Um', 'bairro', true, :'org_a'),
  (990000002, 'Cidade Ficticia', 'SP', 'Zona Ficticia Sul', 'Bairro Ficticio Dois', 'bairro', true, :'org_b'),
  (990000003, 'Cidade Ficticia', 'SP', NULL, 'Bairro Ficticio Tres', 'bairro', false, :'org_a');
INSERT INTO public.positioning_region_orgs (region_id, organization_id, status, decidido_em) VALUES
  (990000001, :'org_a', 'ativa', now()),
  (990000002, :'org_a', 'recusada', now()), (990000002, :'org_b', 'ativa', now()),
  (990000003, :'org_a', 'ativa', now());
INSERT INTO public.corretor_positioning_regions (corretor_id, region_id, organization_id) VALUES
  (:'alvo', 990000001, :'org_a'), (:'alvo', 990000002, :'org_a'), (:'alvo2', 990000003, :'org_a');

-- Devolução 1 do revisor -----------------------------------------------------------------------------------
-- (a) Papéis "não vê" do §8 que não eram instanciados: coordenador, juridico (contratos), locacao, lancamento,
--     fotografo. "Vistoria", "gestora" e "quem pediu" não existem como papel no banco (enum app_role): ficam
--     "não vê" por não terem o porteiro (SPEC §8 *), coberto pelo conjunto de papéis acima.
-- (b) DUPLO: vínculo ativo em A e em B (multiunidade). Escolheu R1 na A e R4 só na B. R4 está ativo no
--     catálogo e 'ativa' NA A E NA B: só a unidade da SELEÇÃO (corretor_positioning_regions.organization_id)
--     separa as duas fichas.
\set coord 'a1000000-0000-4000-8000-00000000000d'
\set jur 'a1000000-0000-4000-8000-00000000000e'
\set loc 'a1000000-0000-4000-8000-00000000000f'
\set lanc 'a1000000-0000-4000-8000-000000000010'
\set foto 'a1000000-0000-4000-8000-000000000011'
\set duplo 'a1000000-0000-4000-8000-000000000012'
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'coord', :'jur', :'loc', :'lanc', :'foto', :'duplo']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (:'coord', 'Ficticio Coordenador', 'co@ficticio.test', true, :'org_a'),
  (:'jur', 'Ficticio Juridico', 'ju@ficticio.test', true, :'org_a'),
  (:'loc', 'Ficticio Locacao', 'lo@ficticio.test', true, :'org_a'),
  (:'lanc', 'Ficticio Lancamento', 'la@ficticio.test', true, :'org_a'),
  (:'foto', 'Ficticio Fotografo', 'fo@ficticio.test', true, :'org_a'),
  (:'duplo', 'Ficticio Duplo', 'du@ficticio.test', true, :'org_a');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'coord', true), (:'org_a', :'jur', true), (:'org_a', :'loc', true), (:'org_a', :'lanc', true),
  (:'org_a', :'foto', true), (:'org_a', :'duplo', true), (:'org_b', :'duplo', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'coord', 'coordenador', :'org_a'), (:'jur', 'juridico', :'org_a'), (:'loc', 'locacao', :'org_a'),
  (:'lanc', 'lancamento', :'org_a'), (:'foto', 'fotografo', :'org_a'),
  (:'duplo', 'corretor', :'org_a'), (:'duplo', 'corretor', :'org_b');
INSERT INTO public.positioning_regions (id, cidade, uf, zona, nome, tipo, ativo, organization_id) VALUES
  (990000004, 'Cidade Ficticia', 'SP', 'Zona Ficticia Leste', 'Bairro Ficticio Quatro', 'bairro', true, :'org_b');
INSERT INTO public.positioning_region_orgs (region_id, organization_id, status, decidido_em) VALUES
  (990000004, :'org_a', 'ativa', now()), (990000004, :'org_b', 'ativa', now());
INSERT INTO public.corretor_positioning_regions (corretor_id, region_id, organization_id) VALUES
  (:'duplo', 990000001, :'org_a'), (:'duplo', 990000004, :'org_b');
SET LOCAL session_replication_role = origin;
