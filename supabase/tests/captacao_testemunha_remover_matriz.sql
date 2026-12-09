-- Fatia 3 da SPEC t_1877a57d (cartão t_52f3e05b): matriz §6 "Remover testemunha extra (item 4)" contra a
-- GUARDA REAL do banco (exclusive_testemunhas_acesso → pode_gerir; exclusive_testemunha_extra_remover).
-- Nada muda no banco nesta fatia: a suíte só prova a regra de hoje, que o teste da tela espelha
-- (TestemunhasExtras.test.tsx, T8). Rode SÓ pelo kit (transação revertida, banco descartável):
--   PSQL="docker exec -i <pg> psql -U supabase_admin -d postgres" bash runner-sql.sh \
--     supabase/tests/captacao_testemunha_remover_matriz.sql 16 supabase/tests/captacao_testemunha_remover_matriz.catalogo.txt \
--     supabase/migrations/20270324120000_captacao_testemunhas_extras.sql \
--     supabase/migrations/20270325120000_captacao_testemunhas_digitadas_sem_cpf.sql
-- TOTAL = 16 = 8 papéis da §6 × 2 (tela: pode_gerir / ação: remover com efeito conferido).
-- Dados 100% fictícios. A saída tem só rótulo, ok/FALHA e contagens.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
-- Só devolve SQLSTATE para o caso anon/controles; mensagem nunca sai no relatório.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Uma negativa autenticada só passa pela recusa ESPECÍFICA da guarda real.
-- A comparação interna não devolve a mensagem (nem um erro imprevisto) ao runner.
CREATE FUNCTION pg_temp.recusa(_sql text, _codigo text, _mensagem text)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE _sql;
  RETURN false;
EXCEPTION WHEN others THEN
  RETURN SQLSTATE = _codigo AND SQLERRM = _mensagem;
END $$;
-- Mesmo efeito do JWT no PostgREST; zera o cache de vínculo da sessão (cada requisição é nova).
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('mt.ctx_m', '', false), set_config('mt.ctx', '', false),
         set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true) $$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('mt.ctx_m', '', false), set_config('mt.ctx', '', false),
         set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true),
         set_config('request.jwt.claim.sub', '', true) $$;
-- Quantas extras existem (contagem como superusuário via SECURITY DEFINER temporária: prova o efeito).
CREATE FUNCTION pg_temp.n_extras(_cap uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT count(*) FROM public.exclusive_capture_witnesses WHERE capture_id = _cap $$;
CREATE FUNCTION pg_temp.existe(_extra uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT EXISTS (SELECT 1 FROM public.exclusive_capture_witnesses WHERE id = _extra) $$;
-- pode_gerir que a TELA recebe. Só a recusa de acesso prevista significa sem_bloco;
-- falha interna inesperada não pode virar um falso negativo positivo.
CREATE FUNCTION pg_temp.tela(_cap uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN RETURN CASE WHEN (public.exclusive_testemunhas(_cap)->>'pode_gerir')::bool THEN 'gerir' ELSE 'ver' END;
EXCEPTION WHEN others THEN
  IF SQLSTATE = 'P0001' AND SQLERRM = 'Captação não disponível' THEN RETURN 'sem_bloco'; END IF;
  RETURN 'erro_inesperado';
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

\set org_a 'a5200000-0000-4000-8000-0000000000a0'
\set org_b 'b5200000-0000-4000-8000-0000000000b0'
\set cr  'a5200000-0000-4000-8000-000000000001'
\set co  'a5200000-0000-4000-8000-000000000002'
\set g   'a5200000-0000-4000-8000-000000000003'
\set ad  'a5200000-0000-4000-8000-000000000004'
\set sa  'a5200000-0000-4000-8000-000000000005'
\set lc  'a5200000-0000-4000-8000-000000000006'
\set gb  'b5200000-0000-4000-8000-000000000001'
\set t1  'a5200000-0000-4000-8000-0000000000f1'
\set unit 'a5200000-0000-4000-8000-0000000000e1'
\set cap 'c5200000-0000-4000-8000-000000000001'
\set xg  'd5200000-0000-4000-8000-000000000001'
\set xa  'd5200000-0000-4000-8000-000000000002'
\set xs  'd5200000-0000-4000-8000-000000000003'
\set xn  'd5200000-0000-4000-8000-000000000004'

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org_a', 'teste-f3-a', 'Imobiliária F3 A', 'ativa', '00000000000191', '#112233', '#445566'),
  (:'org_b', 'teste-f3-b', 'Imobiliária F3 B', 'ativa', '00000000000272', '#112233', '#445566');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (:'org_a', 'captacao_exclusiva', true), (:'org_b', 'captacao_exclusiva', true);
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'cr', :'co', :'g', :'ad', :'sa', :'lc', :'gb']::uuid[]);
INSERT INTO public.profiles (id, nome, email, cpf, creci, ativo, organization_id) VALUES
  (:'cr', 'Caio Captador',  'caio@exemplo.test',  '98765432100', '55555-F', true, :'org_a'),
  (:'co', 'Otavio Outro',   'otavio@exemplo.test', '45645645600', '33333-F', true, :'org_a'),
  (:'g',  'Gina Gestora',   'gina@exemplo.test',  '52998224725', '12345-F', true, :'org_a'),
  (:'ad', 'Alice Admin',    'alice@exemplo.test', '12345678909', NULL,      true, :'org_a'),
  (:'sa', 'Max Plataforma', 'max@exemplo.test',   NULL,          NULL,      true, :'org_a'),
  (:'lc', 'Lia Locacao',    'lia@exemplo.test',   NULL,          NULL,      true, :'org_a'),
  (:'gb', 'Gil Outra',      'gil@exemplo.test',   '32132132178', '11111-F', true, :'org_b');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'cr', true), (:'org_a', :'co', true), (:'org_a', :'g', true), (:'org_a', :'ad', true),
  (:'org_a', :'sa', true), (:'org_a', :'lc', true), (:'org_b', :'gb', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'cr', 'corretor', :'org_a'), (:'co', 'corretor', :'org_a'), (:'g', 'gestor', :'org_a'),
  (:'ad', 'admin', :'org_a'), (:'sa', 'super_admin', :'org_a'), (:'lc', 'locacao', :'org_a'),
  (:'gb', 'corretor', :'org_b');
INSERT INTO public.locacao_papeis (organization_id, user_id, papel) VALUES (:'org_a', :'lc', 'contratos');
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES (:'t1', :'g', 'Equipe F3', :'org_a');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'cr', :'t1', :'org_a'), (:'co', :'t1', :'org_a');
INSERT INTO public.clicksign_org_settings (organization_id, enabled, sale_enabled, test_mode, access_token_secret_id)
  VALUES (:'org_a', true, false, true, gen_random_uuid());
INSERT INTO public.exclusive_units (id, organization_id, nome, creci, razao_social, endereco, cidade, estado, cnpj, nome_comercial)
  VALUES (:'unit', :'org_a', 'Unidade F3', 'J-0001', 'Exemplo Ltda', 'Rua Exemplo, 1', 'Sorocaba', 'SP', '00000000000191', 'Exemplo');
INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, unit_id, status, form_data,
    broker_name, broker_cpf, broker_creci, organization_id, manual) VALUES
  (:'cap', :'cr', :'cr', 'remax-padrao', :'unit', 'enviada', '{}'::jsonb, 'Caio Captador', '98765432100', '55555-F', :'org_a', false);
INSERT INTO public.exclusive_capture_witnesses (id, organization_id, capture_id, nome, email, created_by) VALUES
  (:'xg', :'org_a', :'cap', 'Extra Gestor Exemplo', 'xg@exemplo.test', :'g'),
  (:'xa', :'org_a', :'cap', 'Extra Admin Exemplo',  'xa@exemplo.test', :'g'),
  (:'xs', :'org_a', :'cap', 'Extra Max Exemplo',    'xs@exemplo.test', :'g'),
  (:'xn', :'org_a', :'cap', 'Extra Nunca Exemplo',  'xn@exemplo.test', :'g');
SET LOCAL session_replication_role = origin;

-- Negativos primeiro (a extra xn tem de continuar lá depois de cada tentativa), depois os positivos.
SET LOCAL ROLE authenticated;

-- Captador (corretor da captação): vê os nomes, sem gerir; não remove.
SELECT pg_temp.as_user(:'cr');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'ver', 'tela: captador (corretor) vê sem gerir');
SELECT pg_temp.ok(pg_temp.recusa(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xn'),
    'P0001', 'Apenas gestor, team leader, jurídico ou admin da imobiliária pode alterar o contrato')
  AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 4, 'remover: captador (corretor) não remove');

-- Outro corretor da mesma imobiliária.
SELECT pg_temp.as_user(:'co');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'sem_bloco', 'tela: outro corretor sem bloco');
SELECT pg_temp.ok(pg_temp.recusa(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xn'),
    'P0001', 'Captação não disponível')
  AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 4, 'remover: outro corretor não remove');

-- Locação (setor de contratos da locação).
SELECT pg_temp.as_user(:'lc');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'sem_bloco', 'tela: locação sem bloco');
SELECT pg_temp.ok(pg_temp.recusa(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xn'),
    'P0001', 'Captação não disponível')
  AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 4, 'remover: locação não remove');

-- Corretor de OUTRA imobiliária (célula da §6).
SELECT pg_temp.as_user(:'gb');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'sem_bloco', 'tela: outra imobiliária sem bloco');
SELECT pg_temp.ok(pg_temp.recusa(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xn'),
    'P0001', 'Captação não disponível')
  AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 4, 'remover: outra imobiliária não remove');

-- Sem login (papel anon do PostgREST): nem executa as RPCs.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.as_anon();
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunhas(%L)', :'cap')) = '42501',
  'tela: sem login sem bloco (42501)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xn')) = '42501'
  AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 4, 'remover: sem login não remove (42501)');
RESET ROLE;
SET LOCAL ROLE authenticated;

-- Positivos: gestor (líder do captador), admin da imobiliária e MAX (super_admin) — gerir hoje.
SELECT pg_temp.as_user(:'g');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'gerir', 'tela: gestor gere');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xg')) IS NULL
  AND NOT pg_temp.existe(:'xg') AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 3, 'remover: gestor remove');

SELECT pg_temp.as_user(:'ad');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'gerir', 'tela: admin gere');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xa')) IS NULL
  AND NOT pg_temp.existe(:'xa') AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 2, 'remover: admin remove');

SELECT pg_temp.as_user(:'sa');
SELECT pg_temp.ok(pg_temp.tela(:'cap') = 'gerir', 'tela: MAX (super_admin) gere');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_testemunha_extra_remover(%L, %L)', :'cap', :'xs')) IS NULL
  AND NOT pg_temp.existe(:'xs') AND pg_temp.existe(:'xn') AND pg_temp.n_extras(:'cap') = 1, 'remover: MAX (super_admin) remove');
RESET ROLE;

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
