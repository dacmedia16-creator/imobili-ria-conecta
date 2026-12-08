-- Fixture COMMITADA do teste de concorrência das testemunhas extras (t_e0053841). Só em banco
-- DESCARTÁVEL (o runner exige max.banco_descartavel=sim). Dados 100% fictícios; o runner apaga no fim.
-- Imobiliária C: gestor G (líder da equipe do captador CR, CRECI), team leader TL, corretor CO.
\set org 'c4000000-0000-4000-8000-0000000000c0'
\set g   'c4000000-0000-4000-8000-000000000002'
\set tl  'c4000000-0000-4000-8000-000000000003'
\set cr  'c4000000-0000-4000-8000-000000000005'
\set co  'c4000000-0000-4000-8000-000000000007'
\set t1  'c4000000-0000-4000-8000-0000000000f1'
\set unit 'c4000000-0000-4000-8000-0000000000e1'
\set cap 'c4000000-0000-4000-8000-00000000cafe'
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org', 'teste-conc-c', 'Imobiliária Concorrência C', 'ativa', '00000000000353', '#112233', '#445566');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (:'org', 'captacao_exclusiva', true);
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'g', :'tl', :'cr', :'co']::uuid[]);
INSERT INTO public.profiles (id, nome, email, cpf, creci, ativo, organization_id) VALUES
  (:'g',  'Gina Concorrencia',  'gina.c@exemplo.test',  '52998224725', '12345-F', true, :'org'),
  (:'tl', 'Tiago Concorrencia', 'tiago.c@exemplo.test', '39053344705', '67890-F', true, :'org'),
  (:'cr', 'Caio Concorrencia',  'caio.c@exemplo.test',  '98765432100', '55555-F', true, :'org'),
  (:'co', 'Otavio Concorrencia','otavio.c@exemplo.test','45645645600', '33333-F', true, :'org');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org', :'g', true), (:'org', :'tl', true), (:'org', :'cr', true), (:'org', :'co', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'g', 'gestor', :'org'), (:'tl', 'team_leader', :'org'), (:'cr', 'corretor', :'org'), (:'co', 'corretor', :'org');
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES (:'t1', :'g', 'Equipe Conc', :'org');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'cr', :'t1', :'org'), (:'co', :'t1', :'org');
INSERT INTO public.clicksign_org_settings (organization_id, enabled, sale_enabled, test_mode, access_token_secret_id)
  VALUES (:'org', true, false, true, gen_random_uuid());
INSERT INTO public.exclusive_units (id, organization_id, nome, creci, razao_social, endereco, cidade, estado, cnpj, nome_comercial)
  VALUES (:'unit', :'org', 'Unidade Conc', 'J-0002', 'Conc Ltda', 'Rua Exemplo, 2', 'Sorocaba', 'SP', '00000000000353', 'Conc');
INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, unit_id, status, form_data,
    broker_name, broker_cpf, broker_creci, organization_id, manual) VALUES
  (:'cap', :'cr', :'cr', 'remax-padrao', :'unit', 'enviada',
   jsonb_build_object('proprietario_1', jsonb_build_object('nome_completo', 'Ana Dona Conc',
     'cpf', '654.654.654-09', 'email', 'ana.c@exemplo.test')),
   'Caio Concorrencia', '98765432100', '55555-F', :'org', false);
INSERT INTO public.exclusive_documents (capture_id, kind, storage_path, file_name, uploaded_by, organization_id, created_at)
  VALUES (:'cap', 'gerado', 'x/conc.pdf', 'conc.pdf', :'g', :'org', now() - interval '1 minute');
-- Extra inicial (digitada), criada como o staff faria (direto: a RPC exige sessão de usuário).
SET LOCAL session_replication_role = origin;
INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, nome, email, created_by)
  VALUES (:'org', :'cap', 'Paula Conc Exemplo', 'paula.c@exemplo.test', :'g');
COMMIT;
