-- Suíte: captador COM CRECI assina como Corretor (migration 20270126120000, t_9e449a79).
-- Roda DENTRO de transação revertida (run-captador-creci-corretor.sh), em banco local descartável;
-- nunca em produção. Dados 100% fictícios, criados aqui.
-- Imobiliária A: gestor G (líder T1), TL (team leader), corretores cr (T1, CRECI real), cz (T1, sem
--   CRECI), cl (líder da T3, CRECI real, sem líder acima), cs (sem equipe, CRECI real), cp (T1, CRECI
--   real e proprietário do imóvel). Imobiliária B: gestor GB.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true) $$;

\set org_a 'a2000000-0000-4000-8000-0000000000a0'
\set org_b 'b2000000-0000-4000-8000-0000000000b0'
\set g   'a2000000-0000-4000-8000-000000000002'
\set tl  'a2000000-0000-4000-8000-000000000003'
\set cr  'a2000000-0000-4000-8000-000000000005'
\set cz  'a2000000-0000-4000-8000-000000000004'
\set cl  'a2000000-0000-4000-8000-000000000006'
\set cs  'a2000000-0000-4000-8000-000000000007'
\set cp  'a2000000-0000-4000-8000-000000000008'
\set gb  'b2000000-0000-4000-8000-000000000001'
\set t1  'a2000000-0000-4000-8000-0000000000f1'
\set t3  'a2000000-0000-4000-8000-0000000000f3'
\set unit 'a2000000-0000-4000-8000-0000000000e1'
\set capr 'c2000000-0000-4000-8000-000000000001'
\set capz 'c2000000-0000-4000-8000-000000000002'
\set capl 'c2000000-0000-4000-8000-000000000003'
\set caps 'c2000000-0000-4000-8000-000000000004'
\set capp 'c2000000-0000-4000-8000-000000000005'
\set capx 'c2000000-0000-4000-8000-000000000006'

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org_a', 'teste-ccc-a', 'Imobiliária CRECI A', 'ativa', '00000000000191', '#112233', '#445566'),
  (:'org_b', 'teste-ccc-b', 'Imobiliária CRECI B', 'ativa', '00000000000272', '#112233', '#445566');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (:'org_a', 'captacao_exclusiva', true), (:'org_b', 'captacao_exclusiva', true);
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'g', :'tl', :'cr', :'cz', :'cl', :'cs', :'cp', :'gb']::uuid[]);
INSERT INTO public.profiles (id, nome, email, cpf, creci, ativo, organization_id) VALUES
  (:'g',  'Gina Gestora',   'gina@exemplo.test',  '52998224725', '12345-F', true, :'org_a'),
  (:'tl', 'Tiago Lider',    'tiago@exemplo.test', '39053344705', '67890-F', true, :'org_a'),
  (:'cr', 'Caio Comcreci',  'caio@exemplo.test',  '98765432100', '55555-F', true, :'org_a'),
  (:'cz', 'Silvia Semcreci','cz@exemplo.test',    '11144477735', NULL,      true, :'org_a'),
  (:'cl', 'Lia Lider',      'lia@exemplo.test',   '12312312387', '44444-F', true, :'org_a'),
  (:'cs', 'Sergio Solto',   'sergio@exemplo.test','45645645600', '33333-F', true, :'org_a'),
  (:'cp', 'Pedro Dono',     'pedro@exemplo.test', '78978978932', '22222-F', true, :'org_a'),
  (:'gb', 'Gil Outra',      'gil@exemplo.test',   '32132132178', '11111-F', true, :'org_b');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'g', true), (:'org_a', :'tl', true), (:'org_a', :'cr', true), (:'org_a', :'cz', true),
  (:'org_a', :'cl', true), (:'org_a', :'cs', true), (:'org_a', :'cp', true), (:'org_b', :'gb', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'g', 'gestor', :'org_a'), (:'tl', 'team_leader', :'org_a'), (:'cr', 'corretor', :'org_a'),
  (:'cz', 'corretor', :'org_a'), (:'cl', 'team_leader', :'org_a'), (:'cs', 'corretor', :'org_a'),
  (:'cp', 'corretor', :'org_a'), (:'gb', 'gestor', :'org_b');
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
  (:'t1', :'g', 'Equipe Um', :'org_a'), (:'t3', :'cl', 'Equipe Lia', :'org_a');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'cr', :'t1', :'org_a'), (:'cz', :'t1', :'org_a'), (:'cp', :'t1', :'org_a');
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
  (:'capl', :'cl', :'cl', 'remax-padrao', :'unit', 'enviada', :'fa', 'Lia Lider',       '12312312387', '44444-F', :'org_a', false),
  (:'caps', :'cs', :'cs', 'remax-padrao', :'unit', 'enviada', :'fa', 'Sergio Solto',    '45645645600', '33333-F', :'org_a', false),
  (:'capp', :'cp', :'cp', 'remax-padrao', :'unit', 'enviada', :'fp', 'Pedro Dono',      '78978978932', '22222-F', :'org_a', false),
  (:'capx', :'cr', :'cr', 'remax-padrao', :'unit', 'enviada', :'fa', 'Caio Comcreci',   '98765432100', '55555-F', :'org_a', false);
INSERT INTO public.exclusive_documents (capture_id, kind, storage_path, file_name, uploaded_by, organization_id, created_at)
  VALUES (:'capr', 'gerado', 'x/capr.pdf', 'capr.pdf', :'g', :'org_a', now() - interval '1 minute'),
         (:'capx', 'gerado', 'x/capx.pdf', 'capx.pdf', :'g', :'org_a', now() - interval '1 minute');
-- capx: PDF fixado ANTES da publicação (regra antiga: captador = testemunha 1, gestor = testemunha 2).
UPDATE public.exclusive_captures SET testemunhas_pdf = jsonb_build_object('path', 'x/capx.pdf',
  'gerado_at', now() - interval '1 minute', 'corretor_id', :'cr', 'gestor_id', :'g',
  'dados', md5('Caio Comcreci|98765432100|Gina Gestora|52998224725'), 'em', now())
  WHERE id = :'capx';
SET LOCAL session_replication_role = origin;

-- 1) Com CRECI: captador = Corretor; testemunha 1 = gestor da equipe; testemunha 2 a escolher ---------
SELECT public.exclusive_testemunhas_resolver(:'capr') AS r1 \gset
SELECT pg_temp.ok(:'r1'::jsonb->>'modo' = 'captador_corretor'
  AND (:'r1'::jsonb->'contrato'->>'id') = :'cr' AND (:'r1'::jsonb->'contrato'->>'creci') = '55555-F'
  AND (:'r1'::jsonb->'contrato'->>'email') = 'caio@exemplo.test' AND (:'r1'::jsonb->'contrato'->>'origem') = 'captador'
  AND (:'r1'::jsonb->>'captador_nome') = 'Caio Comcreci',
  'com CRECI: o captador é o Corretor do contrato (id, CRECI, e-mail do cadastro)');
SELECT pg_temp.ok((:'r1'::jsonb->'corretor'->>'id') = :'g' AND (:'r1'::jsonb->'corretor'->>'origem') = 'equipe'
  AND (:'r1'::jsonb->'corretor'->>'ok')::bool,
  'com CRECI: testemunha 1 = gestor da equipe (líder), completo');
SELECT pg_temp.ok(jsonb_typeof(:'r1'::jsonb->'gestor') = 'null' AND NOT (:'r1'::jsonb->>'ok')::bool
  AND :'r1' LIKE '%Testemunha 2: escolha um gestor ou team leader desta imobiliária ou informe uma pessoa avulsa%',
  'com CRECI sem testemunha 2: bloqueia com mensagem clara (fail-closed)');
SELECT pg_temp.ok(NOT (:'r1' LIKE '%Caio Comcreci%' AND (:'r1'::jsonb->'corretor'->>'id') = :'cr'),
  'com CRECI: o captador nunca é testemunha');

-- 2) Testemunha 2 = usuário da imobiliária ------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'cr');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'tl'))
  LIKE '%Apenas gestor%', 'captador não escolhe a testemunha 2');
SELECT pg_temp.as_user(:'gb');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'tl')) IS NOT NULL,
  'gestor de outra imobiliária não escolhe');
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'g'))
  LIKE '%já é a testemunha 1%', 'gestor da equipe não pode ser testemunha 1 e 2 ao mesmo tempo');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'cr'))
  LIKE '%assina como Corretor%', 'captador não pode ser a testemunha 2');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'cs'))
  LIKE '%gestor ou team leader%', 'testemunha 2 da lista: só gestor/TL (mesma lista de hoje)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'gb')) IS NOT NULL,
  'testemunha 2 de outra imobiliária: recusada');
SELECT public.exclusive_testemunha_2_usuario_escolher(:'capr', :'tl') AS e2 \gset
SELECT pg_temp.ok((:'e2'::jsonb->>'ok')::bool AND (:'e2'::jsonb->'gestor'->>'id') = :'tl'
  AND (:'e2'::jsonb->'gestor'->>'origem') = 'escolhido' AND NOT (:'e2'::jsonb->'gestor' ? 'email')
  AND NOT (:'e2'::jsonb->'contrato' ? 'email'),
  'gestor escolhe TL como testemunha 2: completo; tela sem e-mail');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_gestor_escolher(%L, %L)', :'capr', :'tl'))
  LIKE '%já é a testemunha 2%', 'testemunha 1 escolhida não pode ser a mesma da testemunha 2');

-- 3) Testemunha 2 avulsa --------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)',
  :'capr', 'Joao', '123.456.789-00', 'x')) LIKE '%nome com sobrenome%e-mail válido%',
  -- t_e0053841 (F4): o CPF da digitada deixou de ser exigido; o oráculo confere só nome e e-mail (vale
  -- antes e depois da F4). CPF opcional: suíte captacao_testemunhas_extras.sql.
  'avulsa: nome sem sobrenome e e-mail inválido recusados');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)',
  :'capr', 'Caio Outro', '987.654.321-00', 'c2@exemplo.test')) LIKE '%captador, que assina como Corretor%',
  'avulsa com o CPF do captador: recusada');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)',
  :'capr', 'Caio Outro', '321.321.321-78', 'caio@exemplo.test')) LIKE '%captador, que assina como Corretor%',
  'avulsa com o e-mail do captador: recusada');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)',
  :'capr', 'Ana Outra', '654.654.654-09', 'a2@exemplo.test')) LIKE '%proprietário do imóvel%',
  'avulsa com o CPF do proprietário: recusada');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)',
  :'capr', 'Gina Copia', '529.982.247-25', 'g2@exemplo.test')) LIKE '%testemunha 1%',
  'avulsa com o CPF da testemunha 1 (gestor): recusada');
SELECT pg_temp.ok((SELECT testemunha_2_usuario_id = :'tl' AND testemunha_2_manual IS NULL FROM public.exclusive_captures WHERE id = :'capr'),
  'avulsa recusada não apaga a testemunha 2 escolhida (tudo desfeito)');
SELECT public.exclusive_testemunha_manual_salvar(:'capr', 2, 'Paula  Avulsa Exemplo', '147.258.369-82', 'Paula@Exemplo.test') AS m2 \gset
SELECT pg_temp.ok((:'m2'::jsonb->>'ok')::bool AND (:'m2'::jsonb->'gestor'->>'origem') = 'manual'
  AND (:'m2'::jsonb->'gestor'->>'nome') = 'Paula Avulsa Exemplo' AND (:'m2'::jsonb->'manual'->>'email') = 'paula@exemplo.test',
  'avulsa válida: completo; nome normalizado; quem gere vê o que digitou (e-mail minúsculo)');
SELECT pg_temp.ok((SELECT testemunha_2_usuario_id IS NULL AND testemunha_2_manual IS NOT NULL FROM public.exclusive_captures WHERE id = :'capr'),
  'avulsa substitui a testemunha 2 escolhida da lista');
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_history WHERE capture_id = :'capr'
    AND action IN ('testemunha_digitada', 'testemunha_escolhida')
    AND (detail ~ '[0-9]{11}' OR detail LIKE '%@%')) = 0
  AND (SELECT count(*) FROM public.exclusive_history WHERE capture_id = :'capr' AND action = 'testemunha_digitada') = 1,
  'histórico só com o nome (sem CPF nem e-mail)');
SELECT public.exclusive_testemunha_2_usuario_escolher(:'capr', :'tl') AS e3 \gset
SELECT pg_temp.ok((SELECT testemunha_2_usuario_id = :'tl' AND testemunha_2_manual IS NULL FROM public.exclusive_captures WHERE id = :'capr')
  AND (:'e3'::jsonb->'gestor'->>'id') = :'tl',
  'voltar para a lista apaga a avulsa');
SELECT public.exclusive_testemunha_manual_salvar(:'capr', 2, 'Paula Avulsa Exemplo', '147.258.369-82', 'paula@exemplo.test') AS m3 \gset

-- 4) Fixar o PDF e o envio ------------------------------------------------------------------------------
SELECT public.exclusive_testemunhas(:'capr') AS ts \gset
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas_fixar(%L, %L, NULL, %L, %L)',
  :'capr', :'cr', 'x/capr.pdf', :'ts'::jsonb->>'dados')) LIKE '%mudaram%',
  'fixar com o captador como testemunha 1 (regra antiga): recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas_fixar(%L, %L, NULL, %L, %L)',
  :'capr', :'g', 'x/capr.pdf', :'ts'::jsonb->>'dados')) IS NULL, 'fixar com gestor (T1) + avulsa (T2): ok');
RESET ROLE;
SELECT public.exclusive_testemunhas_resolver(:'capr') AS r4 \gset
SELECT pg_temp.ok((:'r4'::jsonb->>'pdf_ok')::bool
  AND (SELECT (testemunhas_pdf->>'contrato_id')::uuid = :'cr' AND (testemunhas_pdf->>'corretor_id')::uuid = :'g'
    AND testemunhas_pdf->>'gestor_id' IS NULL FROM public.exclusive_captures WHERE id = :'capr'),
  'depois de fixar: pdf_ok; registro com captador (Corretor), gestor (T1) e avulsa (T2)');
SELECT pg_temp.ok((:'r4'::jsonb->'gestor'->>'email') = 'paula@exemplo.test' AND (:'r4'::jsonb->'corretor'->>'email') = 'gina@exemplo.test',
  'resolvedor (service_role) entrega os e-mails para a Clicksign');
UPDATE public.profiles SET nome = 'Caio Comcreci Silva' WHERE id = :'cr';
SELECT pg_temp.ok(NOT (public.exclusive_testemunhas_resolver(:'capr')->>'pdf_ok')::bool,
  'nome do captador mudou depois do PDF: deixa de valer (o bloco Corretor entra na impressão digital)');
UPDATE public.profiles SET nome = 'Caio Comcreci' WHERE id = :'cr';
SELECT pg_temp.ok((public.exclusive_testemunhas_resolver(:'capr')->>'pdf_ok')::bool, 'nome volta: PDF vale de novo');

-- 5) PDF gerado antes da publicação deixa de valer; envelopes não são tocados ---------------------------
SELECT pg_temp.ok(NOT (public.exclusive_testemunhas_resolver(:'capx')->>'pdf_ok')::bool,
  'PDF fixado na regra antiga (captador testemunha): deixa de valer para envio (gera de novo)');
SELECT pg_temp.ok((SELECT testemunhas_pdf->>'corretor_id' = :'cr' FROM public.exclusive_captures WHERE id = :'capx'),
  'a migration não altera o registro antigo (só deixa de casar)');

-- 6) Ausência de gestor da equipe (fail-closed) ---------------------------------------------------------
SELECT public.exclusive_testemunhas_resolver(:'capl') AS rl \gset
SELECT pg_temp.ok(:'rl'::jsonb->>'modo' = 'captador_corretor' AND NOT (:'rl'::jsonb->>'ok')::bool
  AND :'rl'::jsonb->>'motivo' = 'corretor_e_lider' AND (:'rl'::jsonb->'corretor'->>'id') IS NULL
  AND :'rl' LIKE '%Testemunha 1: o captador é o próprio líder da equipe%',
  'captador líder da própria equipe: sem testemunha 1, bloqueia com mensagem clara');
SELECT public.exclusive_testemunhas_resolver(:'caps') AS rs \gset
SELECT pg_temp.ok(NOT (:'rs'::jsonb->>'ok')::bool AND :'rs'::jsonb->>'motivo' = 'sem_equipe'
  AND :'rs' LIKE '%Testemunha 1: o captador não está em nenhuma equipe com líder%',
  'captador sem equipe: sem testemunha 1, bloqueia com mensagem clara');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_gestor_escolher(%L, %L)', :'capl', :'cl'))
  LIKE '%assina como Corretor%', 'testemunha 1 escolhida não pode ser o próprio captador');
SELECT public.exclusive_testemunha_gestor_escolher(:'capl', :'g') AS el \gset
SELECT public.exclusive_testemunha_2_usuario_escolher(:'capl', :'tl') AS el2 \gset
SELECT pg_temp.ok((:'el2'::jsonb->>'ok')::bool AND (:'el2'::jsonb->'corretor'->>'id') = :'g'
  AND (:'el2'::jsonb->'corretor'->>'origem') = 'escolhido' AND (:'el2'::jsonb->'gestor'->>'id') = :'tl',
  'staff escolhe a testemunha 1 (gestor) e a 2 (TL): completo');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_history WHERE capture_id = :'capl'
  AND detail IN ('Testemunha 1: Gina Gestora', 'Testemunha 2: Tiago Lider')) = 2,
  'histórico das escolhas com o número certo da testemunha');
-- Gestor da equipe que também é proprietário do imóvel: parte não é testemunha (t_77132312).
UPDATE public.exclusive_captures SET form_data = '{"proprietario_1":{"nome_completo":"Gina Gestora","cpf":"529.982.247-25","email":"gx@exemplo.test"}}' WHERE id = :'capr';
SELECT public.exclusive_testemunhas_resolver(:'capr') AS rg \gset
SELECT pg_temp.ok(NOT (:'rg'::jsonb->>'ok')::bool
  AND :'rg' LIKE '%Testemunha 1 (gestor da equipe Gina Gestora)%proprietário do imóvel%',
  'gestor da equipe que é proprietário: testemunha 1 bloqueada com aviso');
UPDATE public.exclusive_captures SET form_data = :'fa' WHERE id = :'capr';
SELECT pg_temp.ok((public.exclusive_testemunhas_resolver(:'capr')->>'ok')::bool, 'caso normal volta a ficar completo');

-- 7) Sem CRECI e captador proprietário: como antes ------------------------------------------------------
SELECT public.exclusive_testemunhas_resolver(:'capz') AS rz \gset
SELECT pg_temp.ok(:'rz'::jsonb->>'modo' = 'sem_creci' AND (:'rz'::jsonb->'contrato'->>'id') = :'g'
  AND (:'rz'::jsonb->'corretor'->>'id') = :'cz' AND :'rz' LIKE '%testemunha 2 é digitada%'
  AND (:'rz'::jsonb->>'captador_nome') = 'Silvia Semcreci',
  'sem CRECI: igual a antes (gestor/TL no contrato, captador testemunha 1, testemunha 2 digitada)');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capz', :'tl'))
  LIKE '%só é escolhida assim quando o captador tem CRECI%', 'sem CRECI: testemunha 2 da lista continua indisponível');
RESET ROLE;
SELECT public.exclusive_testemunhas_resolver(:'capp') AS rp \gset
SELECT pg_temp.ok(:'rp'::jsonb->>'modo' = 'padrao' AND (:'rp'::jsonb->>'captador_proprietario')::bool
  AND NOT (:'rp'::jsonb ? 'contrato') AND :'rp' LIKE '%Digite a testemunha 1%',
  'captador com CRECI que é proprietário: igual a antes (2 testemunhas digitadas, sem Corretor)');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capp', :'tl')) IS NOT NULL,
  'captador proprietário: testemunha 2 da lista indisponível (continua digitada)');
RESET ROLE;

-- 8) Tela: o captador vê sem e-mail, sem CPF e sem a avulsa ------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'cr');
SELECT public.exclusive_testemunhas(:'capr') AS tv \gset
SELECT pg_temp.ok(NOT (:'tv'::jsonb ? 'manual') AND NOT (:'tv'::jsonb ? 'dados')
  AND NOT (:'tv'::jsonb->'gestor' ? 'cpf') AND NOT (:'tv'::jsonb->'gestor' ? 'email')
  AND NOT (:'tv'::jsonb->'contrato' ? 'cpf') AND NOT (:'tv'::jsonb->'corretor' ? 'cpf')
  AND NOT (:'tv'::jsonb->>'pode_gerir')::bool,
  'captador vê o resumo sem e-mail, sem CPF e sem os dados da avulsa');
RESET ROLE;

-- 9) Permissões e transferência ---------------------------------------------------------------------------
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.exclusive_testemunha_2_usuario_escolher(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.exclusive_testemunha_2_usuario_escolher(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.exclusive_testemunhas_resolver(uuid)', 'EXECUTE'),
  'RPC nova: authenticated sim, anon não; resolvedor só service_role');
UPDATE public.exclusive_captures SET captor_id = :'cs' WHERE id = :'capl';
SELECT pg_temp.ok((SELECT testemunha_2_usuario_id IS NULL AND testemunha_gestor_id IS NULL AND testemunhas_pdf IS NULL
  FROM public.exclusive_captures WHERE id = :'capl'), 'transferência: testemunha 2 escolhida e testemunha 1 escolhida zeradas');
-- Envelope em andamento trava as escolhas (não mexe em envelope já enviado).
SET LOCAL session_replication_role = replica;
INSERT INTO public.clicksign_envelopes (organization_id, capture_id, source_document_id, status, is_test, signers, created_by)
  SELECT :'org_a', :'capr', d.id, 'running', true, '[]', :'g' FROM public.exclusive_documents d
  WHERE d.capture_id = :'capr' AND d.kind = 'gerado';
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_2_usuario_escolher(%L, %L)', :'capr', :'tl'))
  LIKE '%em assinatura na Clicksign%', 'envelope em andamento: testemunha 2 não muda');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_manual_salvar(%L, 2, %L, %L, %L)',
  :'capr', 'Outra Pessoa', '321.321.321-78', 'o@exemplo.test')) LIKE '%em assinatura na Clicksign%',
  'envelope em andamento: avulsa não muda');
RESET ROLE;

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
