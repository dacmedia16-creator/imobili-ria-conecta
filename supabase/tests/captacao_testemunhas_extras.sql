-- Suíte: testemunhas EXTRAS da captação (20270318120000) e testemunhas digitadas sem CPF (20270319120000),
-- t_e0053841 / SPEC t_79718a84. Roda DENTRO de transação revertida (run-captacao-testemunhas-extras.sh), em
-- banco local descartável; nunca em produção. Dados 100% fictícios, criados aqui.
-- Imobiliária A: gestor G (líder T1, CRECI), TL (team leader), admin AD, corretores cr (T1, CRECI real),
--   cz (T1, sem CRECI), cp (T1, CRECI e proprietário do imóvel), co (T1, outro corretor), fotógrafo VF,
--   pessoa SE (sem e-mail no cadastro). Imobiliária B: gestor GB.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;

\set org_a 'a3000000-0000-4000-8000-0000000000a0'
\set org_b 'b3000000-0000-4000-8000-0000000000b0'
\set g   'a3000000-0000-4000-8000-000000000002'
\set tl  'a3000000-0000-4000-8000-000000000003'
\set cz  'a3000000-0000-4000-8000-000000000004'
\set cr  'a3000000-0000-4000-8000-000000000005'
\set ad  'a3000000-0000-4000-8000-000000000006'
\set co  'a3000000-0000-4000-8000-000000000007'
\set cp  'a3000000-0000-4000-8000-000000000008'
\set vf  'a3000000-0000-4000-8000-000000000009'
\set se  'a3000000-0000-4000-8000-00000000000a'
\set gb  'b3000000-0000-4000-8000-000000000001'
\set jr  'a3000000-0000-4000-8000-00000000000b'
\set t1  'a3000000-0000-4000-8000-0000000000f1'
\set unit 'a3000000-0000-4000-8000-0000000000e1'
\set capr 'c3000000-0000-4000-8000-000000000001'
\set capz 'c3000000-0000-4000-8000-000000000002'
\set capp 'c3000000-0000-4000-8000-000000000003'
\set capq 'c3000000-0000-4000-8000-000000000004'
\set capd 'c3000000-0000-4000-8000-000000000005'

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org_a', 'teste-tx-a', 'Imobiliária Extra A', 'ativa', '00000000000191', '#112233', '#445566'),
  (:'org_b', 'teste-tx-b', 'Imobiliária Extra B', 'ativa', '00000000000272', '#112233', '#445566');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (:'org_a', 'captacao_exclusiva', true), (:'org_b', 'captacao_exclusiva', true);
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'g', :'tl', :'cz', :'cr', :'ad', :'co', :'cp', :'vf', :'se', :'gb', :'jr']::uuid[]);
INSERT INTO public.profiles (id, nome, email, cpf, creci, ativo, organization_id) VALUES
  (:'g',  'Gina Gestora',    'gina@exemplo.test',   '52998224725', '12345-F', true, :'org_a'),
  (:'tl', 'Tiago Lider',     'tiago@exemplo.test',  '39053344705', '67890-F', true, :'org_a'),
  (:'cz', 'Silvia Semcreci', 'cz@exemplo.test',     '11144477735', NULL,      true, :'org_a'),
  (:'cr', 'Caio Comcreci',   'caio@exemplo.test',   '98765432100', '55555-F', true, :'org_a'),
  (:'ad', 'Alice Admin',     'alice@exemplo.test',  '12345678909', NULL,      true, :'org_a'),
  (:'co', 'Otavio Outro',    'otavio@exemplo.test', '45645645600', '33333-F', true, :'org_a'),
  (:'cp', 'Pedro Dono',      'pedro@exemplo.test',  '78978978932', '22222-F', true, :'org_a'),
  (:'vf', 'Vera Foto',       'vera@exemplo.test',   NULL,          NULL,      true, :'org_a'),
  (:'se', 'Sem Email Teste', NULL,                  NULL,          NULL,      true, :'org_a'),
  (:'gb', 'Gil Outra',       'gil@exemplo.test',    '32132132178', '11111-F', true, :'org_b'),
  (:'jr', 'Julia Juridico',  'julia@exemplo.test',  NULL,          NULL,      true, :'org_a');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'g', true), (:'org_a', :'tl', true), (:'org_a', :'cz', true), (:'org_a', :'cr', true),
  (:'org_a', :'ad', true), (:'org_a', :'co', true), (:'org_a', :'cp', true), (:'org_a', :'vf', true),
  (:'org_a', :'se', true), (:'org_b', :'gb', true), (:'org_a', :'jr', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'g', 'gestor', :'org_a'), (:'tl', 'team_leader', :'org_a'), (:'cz', 'corretor', :'org_a'),
  (:'cr', 'corretor', :'org_a'), (:'ad', 'admin', :'org_a'), (:'co', 'corretor', :'org_a'),
  (:'cp', 'corretor', :'org_a'), (:'vf', 'fotografo', :'org_a'), (:'se', 'corretor', :'org_a'),
  (:'gb', 'gestor', :'org_b'), (:'jr', 'juridico', :'org_a');
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES (:'t1', :'g', 'Equipe Um', :'org_a');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'cr', :'t1', :'org_a'), (:'cz', :'t1', :'org_a'), (:'cp', :'t1', :'org_a'), (:'co', :'t1', :'org_a');
INSERT INTO public.clicksign_org_settings (organization_id, enabled, sale_enabled, test_mode, access_token_secret_id)
  VALUES (:'org_a', true, false, true, gen_random_uuid());
INSERT INTO public.exclusive_units (id, organization_id, nome, creci, razao_social, endereco, cidade, estado, cnpj, nome_comercial)
  VALUES (:'unit', :'org_a', 'Unidade Exemplo', 'J-0001', 'Exemplo Ltda', 'Rua Exemplo, 1', 'Sorocaba', 'SP', '00000000000191', 'Exemplo');
SELECT jsonb_build_object('proprietario_1', jsonb_build_object('nome_completo', 'Ana Dona Exemplo',
  'cpf', '654.654.654-09', 'email', 'ana@exemplo.test')) AS fa \gset
SELECT jsonb_build_object('proprietario_1', jsonb_build_object('nome_completo', 'Pedro Dono',
  'cpf', '789.789.789-32', 'email', 'pedro@exemplo.test')) AS fp \gset
INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, unit_id, status, form_data,
    broker_name, broker_cpf, broker_creci, organization_id, manual) VALUES
  (:'capr', :'cr', :'cr', 'remax-padrao', :'unit', 'enviada', :'fa', 'Caio Comcreci',   '98765432100', '55555-F', :'org_a', false),
  (:'capz', :'cz', :'cz', 'remax-padrao', :'unit', 'enviada', :'fa', 'Silvia Semcreci', '11144477735', '',        :'org_a', false),
  (:'capp', :'cp', :'cp', 'remax-padrao', :'unit', 'enviada', :'fp', 'Pedro Dono',      '78978978932', '22222-F', :'org_a', false),
  (:'capq', :'cr', :'co', 'remax-padrao', :'unit', 'enviada', :'fa', 'Caio Comcreci',   '98765432100', '55555-F', :'org_a', false),
  (:'capd', :'cr', :'cr', 'remax-padrao', :'unit', 'enviada', :'fa', 'Caio Comcreci',   '98765432100', '55555-F', :'org_a', false);
INSERT INTO public.exclusive_documents (capture_id, kind, storage_path, file_name, uploaded_by, organization_id, created_at)
  VALUES (:'capr', 'gerado', 'x/capr.pdf', 'capr.pdf', :'g', :'org_a', now() - interval '1 minute');
SET LOCAL session_replication_role = origin;

-- 0) Estrutura e permissões ----------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.exclusive_capture_witnesses'::regclass)
  AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.exclusive_capture_witnesses'::regclass),
  'tabela com RLS ligada e sem policy');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.exclusive_capture_witnesses', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.exclusive_capture_witnesses', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.exclusive_capture_witnesses', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.exclusive_capture_witnesses', 'SELECT'),
  'N13: authenticated/anon sem acesso direto à tabela');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.exclusive_testemunhas_extras_envio(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.exclusive_testemunhas_extras_envio(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.exclusive_testemunhas_extras_envio(uuid)', 'EXECUTE'),
  'N14: extras_envio (com e-mail) só para service_role');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.exclusive_testemunhas_extras_dados(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.exclusive_testemunhas_extras_evitar(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.exclusive_testemunha_extra_conflito(uuid,jsonb,text,uuid,uuid)', 'EXECUTE'),
  'funções internas (com e-mail) fechadas para authenticated');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.exclusive_testemunha_extra_adicionar(uuid,uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.exclusive_testemunha_extra_remover(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.exclusive_testemunha_candidatos_extra(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.exclusive_testemunha_extra_adicionar(uuid,uuid,text,text)', 'EXECUTE'),
  'RPCs da tela: authenticated sim, anon não');
SELECT pg_temp.ok((SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']) AND count(*) = 6 FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN
  ('exclusive_testemunha_extra_adicionar', 'exclusive_testemunha_extra_remover', 'exclusive_testemunha_candidatos_extra',
   'exclusive_testemunhas_extras_envio', 'exclusive_testemunhas_extras_dados', 'exclusive_testemunhas_extras_evitar')),
  'funções novas: SECURITY DEFINER e search_path vazio');

-- Antes de qualquer extra: a resposta ganha extras = [] e o resto não muda (pdf_ok/dados).
SELECT public.exclusive_testemunhas_resolver(:'capr') AS r0 \gset
SET LOCAL ROLE authenticated;

-- 1) Gerir (gestor G) em captador com CRECI (captador_corretor) ---------------------------------------
SELECT pg_temp.as_user(:'g');
SELECT public.exclusive_testemunhas(:'capr') AS t0 \gset
SELECT pg_temp.ok(:'t0'::jsonb->'extras' = '[]'::jsonb AND (:'t0'::jsonb->>'extras_max')::int = 10
  AND :'t0'::jsonb->>'modo' = 'captador_corretor', 'sem extras: lista vazia e teto 10 na resposta');

SELECT public.exclusive_testemunha_candidatos_extra(:'capr') AS cand \gset
SELECT pg_temp.ok(:'cand' LIKE '%' || :'tl' || '%' AND :'cand' LIKE '%' || :'co' || '%'
  AND :'cand' NOT LIKE '%' || :'cr' || '%' AND :'cand' NOT LIKE '%' || :'g' || '%'
  AND :'cand' NOT LIKE '%' || :'gb' || '%' AND :'cand' !~ '@' AND :'cand' !~* 'cpf',
  'candidatos: só da mesma imobiliária, sem captador nem testemunha 1, sem e-mail nem CPF');
SELECT pg_temp.ok((SELECT NOT (x->>'ok')::bool AND x->>'falta' LIKE '%e-mail%'
  FROM jsonb_array_elements(:'cand'::jsonb) x WHERE x->>'id' = :'se'),
  'candidato sem e-mail no cadastro aparece marcado com o que falta');

SELECT public.exclusive_testemunha_extra_adicionar(:'capr', :'co') AS a1 \gset
SELECT pg_temp.ok(jsonb_array_length(:'a1'::jsonb->'extras') = 1
  AND :'a1'::jsonb->'extras'->0->>'nome' = 'Otavio Outro' AND :'a1'::jsonb->'extras'->0->>'origem' = 'usuario'
  AND (:'a1'::jsonb->'extras'->0->>'ok')::bool AND :'a1' !~ 'otavio@',
  'P1: gerir adiciona pessoa do sistema; resposta com nome, sem e-mail');
SELECT public.exclusive_testemunha_extra_adicionar(:'capr', NULL, '  Paula   Avulsa Exemplo ', '  Paula.X@Exemplo.TEST ') AS a2 \gset
SELECT pg_temp.ok(jsonb_array_length(:'a2'::jsonb->'extras') = 2
  AND :'a2'::jsonb->'extras'->1->>'nome' = 'Paula Avulsa Exemplo' AND :'a2'::jsonb->'extras'->1->>'origem' = 'manual'
  AND :'a2' !~ '@', 'P2: gerir adiciona digitada (nome + e-mail); resposta sem e-mail');
SELECT pg_temp.ok((:'a2'::jsonb->'extras') IS NOT NULL AND (:'a2'::jsonb->'extras')::text !~* 'cpf'
  AND (:'a2'::jsonb->'extras')::text !~ '@', 'N15: extras na resposta sem e-mail e sem CPF');

-- Negativos de pessoa repetida
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Ana Outro Nome', ' ANA@exemplo.test')) LIKE '%já assina este contrato (é proprietário do imóvel)%',
  'N1: e-mail igual ao do proprietário: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capr', :'cr'))
  LIKE '%já assina este contrato%', 'N2: o captador (Corretor) como extra: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Caio Outro', 'caio@exemplo.test')) LIKE '%já assina este contrato%',
  'N2: e-mail do captador digitado: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capr', :'g'))
  LIKE '%já é a testemunha 1%', 'N3: testemunha 1 (gestor) como extra: recusado');
SELECT public.exclusive_testemunha_2_usuario_escolher(:'capr', :'tl') AS e2 \gset
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Tiago Outro', 'tiago@exemplo.test')) LIKE '%já é a testemunha 2%',
  'N3: e-mail da testemunha 2 digitado: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capr', :'co'))
  LIKE '%outra testemunha extra%', 'N5: mesma pessoa do sistema duas vezes: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Paula Repetida', ' PAULA.x@exemplo.test ')) LIKE '%outra testemunha extra%',
  'N5: mesmo e-mail com maiúsculas/espaços: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Otavio Digitado', 'otavio@exemplo.test')) LIKE '%outra testemunha extra%',
  'N5: digitar o e-mail de uma extra do sistema: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Beto Exemplo', 'beto@exemplo')) LIKE '%e-mail válido%', 'N6: e-mail inválido: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Beto', 'beto@exemplo.test')) LIKE '%nome completo%', 'N7: sem sobrenome: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capr', :'gb'))
  LIKE '%desta imobiliária%', 'N8: usuário de outra imobiliária: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capr', :'se'))
  LIKE '%falta e-mail válido%', 'usuário sem e-mail no cadastro: recusado com o que falta');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L, %L, %L)',
  :'capr', :'tl', 'Nome Junto', 'junto@exemplo.test')) LIKE '%só um dos dois%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L)', :'capr')) LIKE '%só um dos dois%',
  'pessoa do sistema E digitada juntas (ou nenhuma): recusado');

-- P3/teto: até 10 extras; a 11ª é recusada.
SELECT count(public.exclusive_testemunha_extra_adicionar(:'capr', NULL, 'Extra Numero ' || i, 'extra' || i || '@exemplo.test')) AS ax
  FROM generate_series(3, 10) i \gset
SELECT pg_temp.ok(jsonb_array_length(public.exclusive_testemunhas(:'capr')->'extras') = 10,
  'P3: 10 extras na mesma captação');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Extra Demais', 'demais@exemplo.test')) LIKE '%Limite de 10%', 'teto: a 11ª extra é recusada');

-- P4: remover antes do envio
SELECT (SELECT x->>'id' FROM jsonb_array_elements(public.exclusive_testemunhas(:'capr')->'extras') x
  WHERE x->>'nome' = 'Extra Numero 10') AS x10 \gset
SELECT public.exclusive_testemunha_extra_remover(:'capr', :'x10') AS rm \gset
SELECT pg_temp.ok(jsonb_array_length(:'rm'::jsonb->'extras') = 9 AND :'rm' NOT LIKE '%Extra Numero 10%',
  'P4: remover antes do envio: some da lista');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capr', :'x10'))
  LIKE '%não encontrada%', 'remover de novo: não encontrada');
RESET ROLE;
SELECT pg_temp.ok((SELECT email FROM public.exclusive_capture_witnesses WHERE capture_id = :'capr' AND nome = 'Paula Avulsa Exemplo')
  = 'paula.x@exemplo.test', 'P6: e-mail normalizado (minúsculo, sem espaços)');
SELECT pg_temp.ok((SELECT count(*) = 11 AND bool_and(detail !~ '@') FROM public.exclusive_history
  WHERE capture_id = :'capr' AND action = 'testemunha_extra'), 'P5: histórico com só o nome (10 + 1 remoção, sem e-mail)');
SELECT pg_temp.ok((SELECT organization_id FROM public.exclusive_capture_witnesses WHERE capture_id = :'capr' LIMIT 1) = :'org_a',
  'organization_id = o da captação');
-- N16: organization_id de fora é ignorado (gatilho usa o da captação)
INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, nome, email)
  VALUES (:'org_b', :'capq', 'Intrusa Exemplo', 'intrusa@exemplo.test');
SELECT pg_temp.ok((SELECT organization_id FROM public.exclusive_capture_witnesses WHERE email = 'intrusa@exemplo.test') = :'org_a',
  'N16: organization_id enviado de fora é trocado pelo da captação');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, user_id, nome, email) VALUES (%L, %L, %L, %L, %L)',
  :'org_a', :'capq', :'gb', 'Gil Outra', 'gil@exemplo.test')) LIKE '%desta imobiliária%',
  'gatilho: usuário de outra imobiliária não entra nem por fora das RPCs');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, nome, email) VALUES (%L, %L, %L, %L)',
  :'org_a', :'capq', 'Semsobrenome', 'x@exemplo.test')) LIKE '%nome_ck%'
  AND pg_temp.err(format('INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, nome, email) VALUES (%L, %L, %L, %L)',
  :'org_a', :'capq', 'Nome Certo', 'X@Exemplo.test')) LIKE '%email_ck%',
  'CHECK: nome sem sobrenome e e-mail fora do padrão recusados pela tabela');
DELETE FROM public.exclusive_capture_witnesses WHERE capture_id = :'capq';

-- P9: service_role recebe nome + e-mail (para a edge)
SET LOCAL ROLE service_role;
SELECT public.exclusive_testemunhas_extras_envio(:'capr') AS env \gset
RESET ROLE;
SELECT pg_temp.ok(jsonb_array_length(:'env'::jsonb) = 9 AND :'env'::jsonb->0->>'email' = 'otavio@exemplo.test'
  AND :'env'::jsonb->1->>'email' = 'paula.x@exemplo.test' AND (:'env'::jsonb->1->>'ok')::bool,
  'P9: extras_envio (service_role) com nome + e-mail, na ordem em que foram adicionadas');

-- Revisão 1, item 2: pessoa do sistema usa o e-mail ATUAL do cadastro (nunca a cópia de quando foi
-- adicionada); a duplicidade é reavaliada com o e-mail novo; a tela nunca recebe o contato.
UPDATE public.profiles SET email = 'Otavio.Novo@Exemplo.test' WHERE id = :'co';
SET LOCAL ROLE service_role;
SELECT public.exclusive_testemunhas_extras_envio(:'capr') AS envn \gset
RESET ROLE;
SELECT pg_temp.ok(:'envn'::jsonb->0->>'email' = 'otavio.novo@exemplo.test' AND (:'envn'::jsonb->0->>'ok')::bool
  AND :'envn' NOT LIKE '%otavio@exemplo.test%',
  'e-mail do cadastro mudou: o envio usa o e-mail novo e o antigo não aparece');
UPDATE public.profiles SET email = 'paula.x@exemplo.test' WHERE id = :'co';
SET LOCAL ROLE service_role;
SELECT public.exclusive_testemunhas_extras_envio(:'capr') AS envd \gset
RESET ROLE;
SELECT pg_temp.ok(NOT (:'envd'::jsonb->0->>'ok')::bool AND :'envd'::jsonb->0->>'falta' LIKE '%outra testemunha extra%'
  AND NOT (:'envd'::jsonb->1->>'ok')::bool,
  'e-mail do cadastro passou a ser o de outra extra: as duas ficam marcadas (o envio recusa)');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT public.exclusive_testemunhas(:'capr') AS tvd \gset
RESET ROLE;
SELECT pg_temp.ok(NOT (:'tvd'::jsonb->'extras'->0->>'ok')::bool AND :'tvd' !~ '@',
  'duplicidade reavaliada aparece na tela sem nenhum e-mail');
UPDATE public.profiles SET email = 'sem-arroba' WHERE id = :'co';
SET LOCAL ROLE service_role;
SELECT public.exclusive_testemunhas_extras_envio(:'capr') AS envi \gset
RESET ROLE;
SELECT pg_temp.ok(NOT (:'envi'::jsonb->0->>'ok')::bool AND :'envi'::jsonb->0->>'falta' LIKE '%e-mail válido no cadastro%',
  'e-mail do cadastro ficou inválido: extra marcada com o que falta');
-- Revisão 2, item 1: o UNIQUE não pode usar a cópia antiga do e-mail da pessoa do sistema. Depois que o
-- cadastro troca de e-mail, o endereço ANTIGO fica livre para outra testemunha legítima; o ATUAL é recusado.
UPDATE public.profiles SET email = 'otavio.novo2@exemplo.test' WHERE id = :'co';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
-- (o ATUAL primeiro: a captação já tem 9 extras e a legítima completa o teto de 10)
SELECT coalesce(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Duplicada Atual', 'Otavio.Novo2@Exemplo.test')), 'aceita') AS addatu \gset
SELECT coalesce(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Legitima Antigo', 'otavio@exemplo.test')), 'aceita') AS addant \gset
RESET ROLE;
SELECT pg_temp.ok(:'addant' = 'aceita',
  'e-mail ANTIGO de pessoa do sistema (já trocado no cadastro): liberado para outra testemunha digitada');
SELECT pg_temp.ok(:'addatu' LIKE '%outra testemunha extra%'
  AND NOT EXISTS (SELECT 1 FROM public.exclusive_capture_witnesses
    WHERE capture_id = :'capr' AND user_id IS NULL AND email = 'otavio.novo2@exemplo.test'),
  'e-mail ATUAL de pessoa do sistema: recusado para outra testemunha digitada (sem linha gravada)');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, nome, email) VALUES (%L, %L, %L, %L)',
  :'org_a', :'capr', 'Outra Copia', 'otavio@exemplo.test')) LIKE '%email_uq%',
  'duas digitadas com o mesmo e-mail na mesma captação: o índice único ainda recusa (defesa no banco)');
DELETE FROM public.exclusive_capture_witnesses WHERE capture_id = :'capr' AND user_id IS NULL
  AND email = 'otavio@exemplo.test';
UPDATE public.profiles SET email = 'otavio@exemplo.test' WHERE id = :'co';

-- P11: adicionar/remover extra não muda pdf_ok nem a impressão digital do PDF
SELECT public.exclusive_testemunhas_resolver(:'capr') AS r1 \gset
SELECT pg_temp.ok(:'r1'::jsonb->>'dados' = (SELECT public.exclusive_testemunhas_resolver(:'capr')->>'dados')
  AND (:'r0'::jsonb - 'gestor' - 'dados' - 'ok' - 'problemas' - 'pdf_ok') = (:'r1'::jsonb - 'gestor' - 'dados' - 'ok' - 'problemas' - 'pdf_ok'),
  'resolvedor (envio) não muda com extras');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas_fixar(%L, %L, %L, %L, %L)', :'capr', :'g', :'tl',
  'x/capr.pdf', :'r1'::jsonb->>'dados')) IS NULL, 'fixar o PDF com extras já salvas: ok');
RESET ROLE;
SELECT public.exclusive_testemunhas_resolver(:'capr') AS r2 \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT public.exclusive_testemunha_extra_adicionar(:'capr', :'ad') AS a11 \gset
SELECT public.exclusive_testemunha_extra_remover(:'capr', (SELECT x->>'id' FROM jsonb_array_elements(:'a11'::jsonb->'extras') x
  WHERE x->>'nome' = 'Extra Numero 3')::uuid) AS rm2 \gset
RESET ROLE;
SELECT pg_temp.ok((:'r2'::jsonb->>'pdf_ok')::bool AND (public.exclusive_testemunhas_resolver(:'capr')->>'pdf_ok')::bool
  AND (public.exclusive_testemunhas_resolver(:'capr')->>'dados') = (:'r2'::jsonb->>'dados'),
  'P11: adicionar/remover extra depois do PDF não invalida o PDF (pdf_ok e dados iguais)');

-- 2) Quem só vê, outros papéis e outra imobiliária -----------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'cr');
SELECT coalesce(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capr')), 'sem erro') AS ve \gset
SELECT CASE WHEN :'ve' = 'sem erro' THEN public.exclusive_testemunhas(:'capr')::text ELSE '{}' END AS tv \gset
SELECT pg_temp.ok(:'ve' = 'sem erro' AND jsonb_array_length(:'tv'::jsonb->'extras') = 9 AND :'tv' !~ '@'
  AND NOT (:'tv'::jsonb->>'pode_gerir')::bool, 'P8: corretor da captação (só vê) lê os nomes das extras, sem e-mail');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capr', 'Joana Exemplo', 'joana@exemplo.test')) LIKE '%Apenas%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capr', :'x10')) LIKE '%Apenas%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_candidatos_extra(%L)', :'capr')) LIKE '%Apenas%',
  'N10: quem só vê não adiciona, não remove nem lista candidatos');
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capr')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capr', 'Joana Exemplo', 'joana@exemplo.test')) LIKE '%não disponível%',
  'N10: outro corretor não vê nem adiciona');
SELECT pg_temp.as_user(:'vf');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capr')) IS NOT NULL
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capr', 'Joana Exemplo', 'joana@exemplo.test')) IS NOT NULL,
  'N10: vistoria (fotógrafo) não vê nem adiciona');
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capr', :'x10')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_candidatos_extra(%L)', :'capr')) LIKE '%Apenas%',
  'matriz: outro corretor não remove nem lista candidatos');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capq')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capq', 'Outra Pessoa Exemplo', 'outra@exemplo.test')) LIKE '%não disponível%',
  'matriz: quem criou mas não pode ver a captação não ganha acesso às testemunhas');
SELECT pg_temp.as_user(:'vf');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capr', :'x10')) IS NOT NULL
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_candidatos_extra(%L)', :'capr')) LIKE '%Apenas%',
  'matriz: vistoria (fotógrafo) não remove nem lista candidatos');
SELECT pg_temp.as_user(:'tl');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capr')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capr', 'Joana Exemplo', 'joana@exemplo.test')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capr', :'x10')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_candidatos_extra(%L)', :'capr')) LIKE '%Apenas%',
  'matriz: team leader que não lidera o captador não vê, não adiciona, não remove, não lista');
SELECT pg_temp.as_user(:'jr');
SELECT public.exclusive_testemunhas(:'capr') AS tj \gset
SELECT public.exclusive_testemunha_candidatos_extra(:'capr') AS cj \gset
SELECT pg_temp.ok((:'tj'::jsonb->>'pode_gerir')::bool AND jsonb_array_length(:'tj'::jsonb->'extras') = 9 AND :'tj' !~ '@'
  AND jsonb_typeof(:'cj'::jsonb) = 'array' AND :'cj' !~ '@',
  'matriz: contratos (jurídico com Clicksign) vê os nomes, sem e-mail, e lista candidatos');
SELECT public.exclusive_testemunha_extra_adicionar(:'capr', NULL, 'Lara Contratos Exemplo', 'lara@exemplo.test') AS aj \gset
SELECT pg_temp.ok(jsonb_array_length(public.exclusive_testemunha_extra_remover(:'capr',
    (SELECT x->>'id' FROM jsonb_array_elements(:'aj'::jsonb->'extras') x WHERE x->>'nome' = 'Lara Contratos Exemplo')::uuid)->'extras') = 9,
  'matriz: contratos (jurídico com Clicksign) adiciona e remove');
SELECT pg_temp.as_user(:'gb');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capr')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capr', 'Joana Exemplo', 'joana@exemplo.test')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capr', :'x10')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_candidatos_extra(%L)', :'capr')) LIKE '%Apenas%',
  'N9: gestor de outra imobiliária não vê, não adiciona, não remove, não lista');
SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.ok(jsonb_array_length(public.exclusive_testemunha_extra_adicionar(:'capq', NULL, 'Rui Admin Exemplo', 'rui@exemplo.test')->'extras') = 1,
  'admin da imobiliária gere as extras');
SELECT pg_temp.ok(pg_temp.err('SELECT count(*) FROM public.exclusive_capture_witnesses') LIKE '42501%'
  AND pg_temp.err(format('INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, nome, email) VALUES (%L, %L, %L, %L)',
    :'org_a', :'capq', 'Direto Exemplo', 'direto@exemplo.test')) LIKE '42501%'
  AND pg_temp.err('DELETE FROM public.exclusive_capture_witnesses') LIKE '42501%',
  'N13: authenticated (até admin) não lê, não grava nem apaga a tabela direto');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas_extras_envio(%L)', :'capr')) LIKE '42501%',
  'N14: authenticated não executa extras_envio');

-- 3) Envelope ativo trava; cancelado destrava ----------------------------------------------------------
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.clicksign_envelopes (organization_id, origem, capture_id, source_document_id,
    envelope_key, document_key, status, is_test, created_by, signers)
  VALUES (:'org_a', 'captacao', :'capq', gen_random_uuid(), 'env-q', 'doc-q', 'running', true, :'g', '[]');
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT (public.exclusive_testemunhas(:'capq')->'extras'->0->>'id') AS xq \gset
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capq', 'Joana Exemplo', 'joana@exemplo.test')) LIKE '%em assinatura%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'capq', :'xq')) LIKE '%em assinatura%',
  'N11: envelope em assinatura: não adiciona nem remove');
RESET ROLE;
UPDATE public.clicksign_envelopes SET status = 'canceled' WHERE capture_id = :'capq';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(jsonb_array_length(public.exclusive_testemunha_extra_adicionar(:'capq', NULL, 'Joana Exemplo', 'joana@exemplo.test')->'extras') = 2
  AND jsonb_array_length(public.exclusive_testemunha_extra_remover(:'capq', :'xq')->'extras') = 1,
  'P10: envelope cancelado destrava adicionar e remover');

-- 4) Arquivada / descartada --------------------------------------------------------------------------
RESET ROLE;
UPDATE public.exclusive_captures SET archived_at = now() WHERE id = :'capq';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capq', 'Lia Exemplo', 'lia@exemplo.test')) IS NOT NULL
  AND coalesce(public.exclusive_testemunhas(:'capq')->'extras', '[]') = '[]'::jsonb,
  'N12: captação arquivada: não adiciona e não mostra extras');
RESET ROLE;
UPDATE public.exclusive_captures SET archived_at = NULL, discarded_at = now() WHERE id = :'capq';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'capq')) LIKE '%não disponível%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capq', 'Lia Exemplo', 'lia@exemplo.test')) LIKE '%não disponível%',
  'N12: captação descartada: não vê nem adiciona');

-- 5) Outros modos: sem CRECI e captador proprietário (P7) + Fatia 4 (digitadas sem CPF) --------------
SELECT public.exclusive_testemunha_extra_adicionar(:'capz', :'tl') AS z1 \gset
SELECT pg_temp.ok(:'z1'::jsonb->>'modo' = 'sem_creci' AND jsonb_array_length(:'z1'::jsonb->'extras') = 1,
  'P7: captador sem CRECI aceita extra');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capz', :'g'))
  LIKE '%assina como Corretor%', 'N4: corretor do contrato (gestor/TL, sem CRECI) como extra: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)', :'capz',
  'Silvia Copia', 'CZ@exemplo.test')) LIKE '%já assina este contrato%', 'N2: e-mail do captador sem CRECI: recusado');
-- F4: testemunha 2 digitada só com nome + e-mail
SELECT public.exclusive_testemunha_manual_salvar(:'capz', 2, 'Rita Digitada Exemplo', '', 'Rita@Exemplo.test') AS z2 \gset
SELECT pg_temp.ok((:'z2'::jsonb->>'ok')::bool AND (:'z2'::jsonb->'gestor'->>'ok')::bool
  AND (:'z2'::jsonb->'gestor'->>'cpf') = '' AND :'z2'::jsonb->'manual'->>'email' = 'rita@exemplo.test',
  'P23 (F4): testemunha 2 digitada sem CPF salva e fica completa (CPF em branco)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)', :'capz',
  'Ana Outra Exemplo', '', 'ana@exemplo.test')) LIKE '%proprietário%',
  'N21 (F4): digitada sem CPF com e-mail do proprietário: recusada');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)', :'capz',
  'Silvia Outra', '', 'cz@exemplo.test')) LIKE '%testemunha 1%',
  'N21 (F4): digitada sem CPF com e-mail do captador: recusada');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)', :'capz',
  'Gina Outra', '', 'gina@exemplo.test')) LIKE '%corretor do contrato%',
  'N21 (F4): digitada sem CPF com e-mail do corretor do contrato: recusada');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)', :'capz',
  'Rita', '', 'rita@exemplo')) LIKE '%nome com sobrenome%e-mail válido%'
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)', :'capz',
  'Rita', '', 'rita@exemplo')) NOT LIKE '%CPF%', 'F4: erro da digitada não pede mais CPF');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)', :'capz',
  'Rita Copia', 'rita@exemplo.test')) LIKE '%já é a testemunha 2%', 'extra com e-mail da testemunha 2 digitada: recusado');
-- CPF válido já digitado (legado) continua valendo: impresso e usado
SELECT public.exclusive_testemunha_manual_salvar(:'capz', 2, 'Rita Digitada Exemplo', '123.456.789-09', 'rita@exemplo.test') AS z3 \gset
SELECT pg_temp.ok((:'z3'::jsonb->'gestor'->>'cpf') = '12345678909' AND (:'z3'::jsonb->>'ok')::bool,
  'F4: CPF válido digitado (legado) continua guardado e impresso');
SELECT public.exclusive_testemunha_manual_salvar(:'capz', 2, 'Rita Digitada Exemplo', '111', 'rita@exemplo.test') AS z4 \gset
SELECT pg_temp.ok((:'z4'::jsonb->'gestor'->>'cpf') = '' AND (:'z4'::jsonb->>'ok')::bool,
  'F4: CPF inválido não bloqueia; sai em branco');
-- Captador proprietário: as duas digitadas só com nome + e-mail; extra também vale
SELECT public.exclusive_testemunha_manual_salvar(:'capp', 1, 'Bruna Uma Exemplo', '', 'bruna@exemplo.test') AS p1 \gset
SELECT public.exclusive_testemunha_manual_salvar(:'capp', 2, 'Davi Dois Exemplo', '', 'davi@exemplo.test') AS p2 \gset
SELECT pg_temp.ok((:'p2'::jsonb->>'captador_proprietario')::bool AND (:'p2'::jsonb->>'ok')::bool
  AND (:'p2'::jsonb->'corretor'->>'cpf') = '' AND (:'p2'::jsonb->'gestor'->>'cpf') = '',
  'P23 (F4): captador proprietário: testemunhas 1 e 2 digitadas sem CPF ficam completas');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)', :'capp',
  'Bruna Copia', '', 'bruna@exemplo.test')) LIKE '%testemunha 1%',
  'N21 (F4): digitada 2 com o e-mail da digitada 1: recusada');
SELECT public.exclusive_testemunha_extra_adicionar(:'capp', NULL, 'Eva Extra Exemplo', 'eva@exemplo.test') AS p3 \gset
SELECT pg_temp.ok(jsonb_array_length(:'p3'::jsonb->'extras') = 1 AND :'p3' !~ 'eva@',
  'P7: captador proprietário aceita extra');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, %L)', :'capp', :'cp'))
  LIKE '%já assina este contrato%' AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
  :'capp', 'Bruna Copia', 'bruna@exemplo.test')) LIKE '%já é a testemunha 1%',
  'captador proprietário: o próprio captador e a digitada 1 não viram extra');
-- Fixar o PDF com digitadas sem CPF: ok (impressão digital com CPF vazio)
RESET ROLE;
INSERT INTO public.exclusive_documents (capture_id, kind, storage_path, file_name, uploaded_by, organization_id, created_at)
  VALUES (:'capp', 'gerado', 'x/capp.pdf', 'capp.pdf', :'g', :'org_a', now() - interval '1 minute');
SELECT public.exclusive_testemunhas_resolver(:'capp')->>'dados' AS dp \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas_fixar(%L, NULL, NULL, %L, %L)', :'capp',
  'x/capp.pdf', :'dp')) IS NULL, 'F4: PDF com testemunhas digitadas sem CPF é fixado (pode enviar)');
RESET ROLE;
SELECT pg_temp.ok((public.exclusive_testemunhas_resolver(:'capp')->>'pdf_ok')::bool, 'F4: pdf_ok depois de fixar');

-- 6) Conflito novo depois de salvar (troca de testemunha 1) aparece no envio ---------------------------
-- capd: extra = TL; depois o staff escolhe TL como testemunha 1 -> a extra fica marcada (ok=false).
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT public.exclusive_testemunha_extra_adicionar(:'capd', :'tl') AS d1 \gset
SELECT public.exclusive_testemunha_gestor_escolher(:'capd', :'tl') AS d2 \gset
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.exclusive_testemunhas_extras_envio(:'capd') AS denv \gset
RESET ROLE;
SELECT pg_temp.ok(NOT (:'denv'::jsonb->0->>'ok')::bool AND :'denv'::jsonb->0->>'falta' LIKE '%testemunha 1%',
  'conflito novo depois de salvar: extra marcada no envio (o envio recusa e pede para remover)');
-- Captação excluída: extras vão junto (cascade)
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.exclusive_capture_witnesses WHERE capture_id = :'capd'),
  'antes de excluir: capd tem extra');
DELETE FROM public.exclusive_history WHERE capture_id = :'capd';
DELETE FROM public.exclusive_captures WHERE id = :'capd';
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.exclusive_capture_witnesses WHERE capture_id = :'capd'),
  'captação excluída: extras apagadas junto');

-- 7) Reserva do envelope confere as extras com a trava da captação (revisão 1, item 1) + P15 ----------
-- Monta os signatários como a edge (sha256 do e-mail): 2 testemunhas do sistema + as extras de agora.
SET LOCAL ROLE service_role;
SELECT public.exclusive_testemunhas_extras_envio(:'capr') AS envr \gset
RESET ROLE;
CREATE FUNCTION pg_temp.sha(_t text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(_t, 'UTF8')), 'hex') $$;
CREATE FUNCTION pg_temp.signers(_ex jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(
      jsonb_build_object('papel', 'proprietario_1', 'nome', 'Ana Dona Exemplo', 'email_sha256', pg_temp.sha('ana@exemplo.test')),
      jsonb_build_object('papel', 'testemunha', 'nome', 'Gina Gestora', 'email_sha256', pg_temp.sha('gina@exemplo.test'), 'cadastro', true),
      jsonb_build_object('papel', 'testemunha', 'nome', 'Tiago Lider', 'email_sha256', pg_temp.sha('tiago@exemplo.test'), 'cadastro', true))
    || coalesce((SELECT jsonb_agg(jsonb_build_object('papel', 'testemunha', 'nome', e.x->>'nome',
        'email_sha256', pg_temp.sha(e.x->>'email'), 'cadastro', true) ORDER BY e.n)
      FROM jsonb_array_elements(_ex) WITH ORDINALITY e(x, n)), '[]'::jsonb) $$;
CREATE FUNCTION pg_temp.reservar(_cap uuid, _signers jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.err(format('INSERT INTO public.clicksign_envelopes (organization_id, origem, capture_id, source_document_id,
    status, is_test, signers, created_by) VALUES (%L, %L, %L, %L, %L, true, %L, %L)',
    (SELECT organization_id FROM public.exclusive_captures WHERE id = _cap), 'captacao', _cap,
    (SELECT id FROM public.exclusive_documents WHERE capture_id = _cap AND kind = 'gerado' ORDER BY created_at DESC LIMIT 1),
    'sending', _signers, 'a3000000-0000-4000-8000-000000000002')) $$;
SELECT pg_temp.ok(pg_temp.reservar(:'capr', pg_temp.signers(:'envr'::jsonb - (jsonb_array_length(:'envr'::jsonb) - 1)))
    LIKE '%testemunhas_mudaram%'
  AND pg_temp.reservar(:'capr', pg_temp.signers(:'envr'::jsonb || jsonb_build_array(jsonb_build_object('nome', 'Removida Exemplo',
    'email', 'removida@exemplo.test')))) LIKE '%testemunhas_mudaram%'
  AND pg_temp.reservar(:'capr', pg_temp.signers(jsonb_build_array(:'envr'::jsonb->1, :'envr'::jsonb->0)
    || (:'envr'::jsonb - 0 - 0))) LIKE '%testemunhas_mudaram%',
  'reserva com lista diferente da de agora (sem a nova, com a removida, fora de ordem): recusada');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.clicksign_envelopes WHERE capture_id = :'capr'),
  'reserva recusada não deixa linha de envelope');
UPDATE public.profiles SET email = 'otavio.troca@exemplo.test' WHERE id = :'co';
SELECT pg_temp.ok(pg_temp.reservar(:'capr', pg_temp.signers(:'envr'::jsonb)) LIKE '%testemunhas_mudaram%',
  'reserva com o e-mail ANTIGO de uma pessoa do sistema: recusada (o antigo nunca recebe o link)');
UPDATE public.profiles SET email = 'otavio@exemplo.test' WHERE id = :'co';
SELECT coalesce(pg_temp.reservar(:'capr', pg_temp.signers(:'envr'::jsonb)), 'aceita') AS resv \gset
SELECT pg_temp.ok(:'resv' = 'aceita', 'reserva com exatamente as extras de agora: aceita');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok((public.exclusive_testemunhas(:'capr')->>'envelope_ativo')::bool
  AND pg_temp.err(format('SELECT public.exclusive_testemunha_extra_adicionar(%L, NULL, %L, %L)',
    :'capr', 'Joana Exemplo', 'joana@exemplo.test')) LIKE '%em envio%',
  'envelope em envio (sending): tela recebe envelope_ativo e adicionar é recusado');
RESET ROLE;
-- P15: rótulo real (clicksign_papel_por_sha) e aviso "assinou" idempotente com evento repetido.
UPDATE public.clicksign_envelopes SET status = 'running', envelope_key = 'env-r', document_key = 'doc-r'
  WHERE capture_id = :'capr';
CREATE FUNCTION pg_temp.papel(_cap uuid, _email text) RETURNS text LANGUAGE sql AS $$
  SELECT public.clicksign_papel_por_sha(e, pg_temp.sha(_email)) FROM public.clicksign_envelopes e WHERE e.capture_id = _cap $$;
SELECT pg_temp.ok(pg_temp.papel(:'capr', :'envr'::jsonb->0->>'email') = 'Testemunha 3'
  AND pg_temp.papel(:'capr', :'envr'::jsonb->1->>'email') = 'Testemunha 4'
  AND pg_temp.papel(:'capr', 'tiago@exemplo.test') = 'Testemunha 2',
  'P15: clicksign_papel_por_sha devolve Testemunha 3 e 4 para as extras (e 2 para a do sistema)');
SELECT (SELECT id FROM public.clicksign_envelopes WHERE capture_id = :'capr') AS envid \gset
SELECT public.clicksign_aviso_assinou(:'envid', pg_temp.sha(:'envr'::jsonb->0->>'email'), 501) AS av1 \gset
SELECT public.clicksign_aviso_assinou(:'envid', pg_temp.sha(:'envr'::jsonb->0->>'email'), 502) AS av2 \gset
SELECT pg_temp.ok(:'av1'::int > 0 AND :'av2'::int = 0
  AND (SELECT count(*) FROM public.clicksign_avisos WHERE envelope_id = :'envid' AND chave LIKE 'assinou:%') = 1
  AND (SELECT count(*) FROM public.notifications WHERE tipo = 'clicksign_status' AND titulo LIKE '%Testemunha 3 assinou%')
    = :'av1'::int,
  'P15: aviso "Testemunha 3 assinou" sai 1 vez; evento repetido não avisa de novo');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
