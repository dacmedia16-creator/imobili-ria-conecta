-- Suíte da ligação automática captação <-> anúncio (migration 20270110130000, t_e697af31). Roda DENTRO de
-- transação revertida (run-ligacao-automatica-anuncio.sh). Homologação: A = Única (00000000-…-0001).
-- Perfis: captador (UE Corretor), corretor de outra equipe (QA A Corretor Dois). Dados fictícios (IDs 630699xxx,
-- endereços inventados).
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE ids(k text PRIMARY KEY, v uuid);
GRANT ALL ON r, ids TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true) $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ids WHERE k = _k $$;
-- vínculo vigente da captação (código) e origem
CREATE FUNCTION pg_temp.cod(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT listing_code FROM public.exclusive_listing_links WHERE capture_id = pg_temp.id(_k) AND status IN ('ativo', 'aguardando_gestor') $$;
CREATE FUNCTION pg_temp.origem(_k text) RETURNS text LANGUAGE sql AS $$
  SELECT origem FROM public.exclusive_listing_links WHERE capture_id = pg_temp.id(_k) AND status IN ('ativo', 'aguardando_gestor') $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

SELECT '00000000-0000-4000-8000-000000000001' AS org_a \gset
INSERT INTO ids VALUES ('captador', '10000000-0000-4000-8000-000000000003'), ('outra', 'ebffaded-075c-493f-89e2-1d3d62901dc4');
UPDATE public.organization_modules SET enabled = true
 WHERE module IN ('captacao_exclusiva', 'feedback_proprietario') AND organization_id = :'org_a';
INSERT INTO ids SELECT 'unit_a', id FROM public.exclusive_units WHERE organization_id = :'org_a' AND ativo ORDER BY nome LIMIT 1;
UPDATE public.profiles SET remax_id = '630699001' WHERE id = pg_temp.id('captador');
INSERT INTO public.remax_site_offices (organization_id, office_id) VALUES (:'org_a', 63059) ON CONFLICT (organization_id, office_id) DO UPDATE SET ativo = true;

-- 0) remax_valor tolerante: formatos válidos iguais; ilegível vira NULL (sem erro)
SELECT pg_temp.ok(public.remax_valor('R$ 480.000,00') = 480000 AND public.remax_valor('480.000') = 480000
  AND public.remax_valor('480000') = 480000 AND public.remax_valor('480000.50') = 480000.50
  AND public.remax_valor('') IS NULL AND public.remax_valor(NULL) IS NULL, 'valor: formatos válidos continuam iguais');
SELECT pg_temp.ok(pg_temp.err($q$SELECT public.remax_valor('9.999,999,99')$q$) IS NULL
  AND public.remax_valor('9.999,999,99') IS NULL AND public.remax_valor('1499.000.00') IS NULL
  AND public.remax_valor('R$ 999.999.') IS NULL, 'valor malformado: ignorado (NULL), sem erro');

-- 1) Captações do captador (todas criadas pela RPC normal)
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('captador')::text);
INSERT INTO ids SELECT k, public.exclusive_create_unit(pg_temp.id('unit_a'))
  FROM unnest(ARRAY['unico','empate','preco','numero','ligado','outra_cap','malformado','desfazer','aprova',
                    'manual','dup1','dup2','oculto','inativo']) k;
RESET ROLE;
CREATE FUNCTION pg_temp.ficha(_end text, _tipo text, _valor text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('imovel', jsonb_build_object('tipo_imovel', _tipo, 'bairro', 'Jardim Teste',
    'endereco', _end, 'valor_imovel', _valor), 'ficha', jsonb_build_object('tipo', _tipo)) $$;
UPDATE public.exclusive_captures c SET status = 'aprovada', signed_on = current_date - 5,
  form_data = c.form_data || x.f
  FROM (VALUES
    ('unico',      pg_temp.ficha('RUA DAS ACACIAS FICTICIAS, 120', 'Casa', 'R$ 640.000,00')),
    ('empate',     pg_temp.ficha('Rua Empate Ficticia, 50', 'Apartamento', 'R$ 300.000,00')),
    ('preco',      pg_temp.ficha('Rua Preco Ficticia, 10', 'Casa', 'R$ 500.000,00')),
    ('numero',     pg_temp.ficha('Rua Numero Ficticia, 77', 'Casa', 'R$ 400.000,00')),
    ('ligado',     pg_temp.ficha('Rua Ligada Ficticia, 5', 'Casa', 'R$ 450.000,00')),
    ('outra_cap',  pg_temp.ficha('Rua Outra Ficticia, 6', 'Casa', 'R$ 450.000,00')),
    ('malformado', pg_temp.ficha('Rua Malformada Ficticia, 9', 'Casa', '9.999,999,99')),
    ('desfazer',   pg_temp.ficha('Rua Desfazer Ficticia, 15', 'Casa', 'R$ 700.000,00')),
    ('manual',     pg_temp.ficha('Rua Manual Ficticia, 44', 'Casa', 'R$ 350.000,00')),
    ('dup1',       pg_temp.ficha('Rua Dupla Ficticia, 8', 'Casa', 'R$ 520.000,00')),
    ('dup2',       pg_temp.ficha('Rua Dupla Ficticia, 8', 'Casa', 'R$ 525.000,00')),
    ('oculto',     pg_temp.ficha('Rua Oculta Ficticia, 3', 'Casa', 'R$ 800.000,00'))) AS x(k, f)
 WHERE c.id = pg_temp.id(x.k);
-- 'aprova' fica em rascunho até depois da coleta
UPDATE public.exclusive_captures c SET form_data = c.form_data || pg_temp.ficha('Rua Aprova Ficticia, 33', 'Casa', 'R$ 610.000,00')
 WHERE c.id = pg_temp.id('aprova');
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_listing_links WHERE capture_id IN (SELECT v FROM ids)) = 0,
  'aprovar sem anúncio na base: nada é ligado');

-- vínculos manuais que já existem (antes da coleta): outra_cap -> -51 ; manual -> -91
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('captador')::text);
SELECT public.exclusive_listing_link(pg_temp.id('outra_cap'), '630699001-51');
SELECT public.exclusive_listing_link(pg_temp.id('manual'), '630699001-91');
-- 'oculto' batia com -111 e -112 (empate); o corretor ligou -111 à mão e desligou: -112 NÃO pode virar "único"
SELECT public.exclusive_listing_link(pg_temp.id('oculto'), '630699001-111');
SELECT public.exclusive_listing_unlink(pg_temp.id('oculto'), 'não era este');
RESET ROLE;
-- 'inativo': captação de outro corretor (mesmo ID fictício próprio), aprovada, mas o corretor está inativo
SELECT pg_temp.as_user('7dd997f7-2021-43ea-af9c-e758b826fcfd'); -- admin fictício da A (trava de profiles.ativo)
UPDATE public.profiles SET remax_id = '630699003', ativo = false WHERE id = pg_temp.id('outra');
UPDATE public.exclusive_captures SET captor_id = pg_temp.id('outra'), status = 'aprovada', signed_on = current_date - 5,
  form_data = form_data || pg_temp.ficha('Rua Inativa Ficticia, 4', 'Casa', 'R$ 300.000,00')
 WHERE id = pg_temp.id('inativo');
CREATE TEMP TABLE antes AS SELECT id, capture_id, listing_code, status, origem FROM public.exclusive_listing_links
 WHERE capture_id IN (SELECT v FROM ids);

-- 2) Coleta do XML (só o anúncio do 'desfazer'): o gatilho da coleta XML liga sozinho
SELECT public.remax_xml_ingest(:'org_a', jsonb_build_array(
  jsonb_build_object('code','630699001-71','tipo','Casa','rua','Rua Desfazer Fictícia','numero','15','bairro','Jardim Teste',
    'cidade','Sorocaba','preco',690000)), 1, now());
SELECT pg_temp.ok(pg_temp.cod('desfazer') = '630699001-71' AND pg_temp.origem('desfazer') = 'automatica',
  'coleta XML: liga o candidato único (origem automática)');
SELECT pg_temp.ok((SELECT fonte = 'xml' AND regra = 'quase_certa_v1' AND status = 'ativo' AND linked_by = pg_temp.id('captador')
  FROM public.exclusive_listing_links WHERE capture_id = pg_temp.id('desfazer') AND status = 'ativo'),
  'vínculo automático grava fonte, regra, status ativo e captador');

-- 3) Coleta do site com todos os casos
CREATE FUNCTION pg_temp.an(_code text, _tipo text, _rua text, _num text, _preco numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('code', _code, 'agent_id', '630699001', 'office_id', 63059, 'status_uid', 160,
    'transacao', 'venda', 'tipo', _tipo, 'rua', _rua, 'numero', _num, 'bairro', 'Jardim Teste', 'cidade', 'Sorocaba',
    'preco', _preco) $$;
SELECT public.remax_site_ingest(:'org_a', jsonb_build_array(
  pg_temp.an('630699001-11', 'casa', 'Rua das Acácias Fictícias', '120', 650000),
  pg_temp.an('630699001-21', 'apartamento', 'Rua Empate Fictícia', '50', 300000),
  pg_temp.an('630699001-22', 'apartamento', 'Rua Empate Fictícia', '50', 310000),
  pg_temp.an('630699001-31', 'casa', 'Rua Preço Fictícia', '10', 560000),
  pg_temp.an('630699001-41', 'casa', 'Rua Número Fictícia', '78', 400000),
  pg_temp.an('630699001-51', 'casa', 'Rua Ligada Fictícia', '5', 450000),
  pg_temp.an('630699001-61', 'casa', 'Rua Malformada Fictícia', '9', 450000),
  pg_temp.an('630699001-71', 'casa', 'Rua Desfazer Fictícia', '15', 690000),
  pg_temp.an('630699001-81', 'casa', 'Rua Aprova Fictícia', '33', 600000),
  pg_temp.an('630699001-92', 'casa', 'Rua Manual Fictícia', '44', 350000),
  pg_temp.an('630699001-101', 'casa', 'Rua Dupla Fictícia', '8', 520000),
  pg_temp.an('630699001-111', 'casa', 'Rua Oculta Fictícia', '3', 800000),
  pg_temp.an('630699001-112', 'casa', 'Rua Oculta Fictícia', '3', 790000),
  jsonb_set(pg_temp.an('630699003-1', 'casa', 'Rua Inativa Fictícia', '4', 300000), '{agent_id}', '"630699003"')), '[]'::jsonb, now());

SELECT pg_temp.ok(pg_temp.cod('unico') = '630699001-11' AND pg_temp.origem('unico') = 'automatica', 'único candidato: ligado automaticamente');
SELECT pg_temp.ok(pg_temp.cod('empate') IS NULL, 'empate (2 anúncios quase certos): nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('preco') IS NULL, 'preço fora de ±10% (+12%): nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('numero') IS NULL, 'número diferente: nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('ligado') IS NULL, 'anúncio já ligado a outra captação: nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('malformado') IS NULL, 'valor malformado: ignorado, nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('aprova') IS NULL, 'captação ainda não aprovada: nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('dup1') IS NULL AND pg_temp.cod('dup2') IS NULL, 'duas captações batem com o mesmo anúncio: nada é ligado');
SELECT pg_temp.ok(pg_temp.cod('oculto') IS NULL, 'empate escondido: desligar um dos dois não faz o outro virar "único"');
SELECT pg_temp.ok(pg_temp.cod('inativo') IS NULL, 'captador inativo: nada é ligado');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM antes a JOIN public.exclusive_listing_links l ON l.id = a.id
   WHERE (l.status, l.listing_code, l.origem) IS DISTINCT FROM (a.status, a.listing_code, a.origem))
  AND pg_temp.cod('manual') = '630699001-91' AND pg_temp.cod('outra_cap') = '630699001-51',
  'vínculos que já existiam não são sobrescritos');
SELECT pg_temp.ok((public.remax_site_rank(pg_temp.id('malformado'), 3)->'items') IS NOT NULL, 'ranking da sugestão não quebra com valor malformado');
SELECT pg_temp.ok(jsonb_array_length(public.remax_site_rank(pg_temp.id('empate'), 3)->'items') >= 1, 'empate: sugestão manual "É este" continua');

-- aviso ao captador + histórico
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.id('captador') AND tipo = 'anuncio_ligado_auto'
   AND exclusive_capture_id IN (pg_temp.id('unico'), pg_temp.id('desfazer'))) = 2
  AND (SELECT mensagem FROM public.notifications WHERE exclusive_capture_id = pg_temp.id('unico') AND tipo = 'anuncio_ligado_auto')
      LIKE 'Ligamos sua captação ao anúncio 630699001-11%Desfazer%', 'captador recebe o aviso "Ligamos sua captação… Desfazer"');
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_history WHERE capture_id = pg_temp.id('unico') AND action = 'anuncio_ligado_auto') = 1,
  'histórico da captação registra a ligação automática');

-- 4) Ao aprovar: o gatilho da aprovação liga
UPDATE public.exclusive_captures SET status = 'aprovada', signed_on = current_date WHERE id = pg_temp.id('aprova');
SELECT pg_temp.ok(pg_temp.cod('aprova') = '630699001-81' AND pg_temp.origem('aprova') = 'automatica', 'ao aprovar: liga o candidato único');

-- 5) Contexto da captação devolve a origem (tela mostra o aviso)
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('captador')::text);
SELECT pg_temp.ok(public.exclusive_listing_context(pg_temp.id('unico'))->'link'->>'origem' = 'automatica'
  AND public.exclusive_listing_context(pg_temp.id('manual'))->'link'->>'origem' = 'manual', 'contexto devolve a origem do vínculo');

-- 6) Permissões
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.remax_auto_ligar(%L)', :'org_a')) LIKE '42501%', 'usuário não dispara a ligação (só o banco/servidor)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT * FROM public.remax_auto_candidatos(%L)', :'org_a')) LIKE '42501%', 'usuário não lê os candidatos direto');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_listing_auto_desfazer(%L)', pg_temp.id('manual'))) LIKE 'PT409%', 'Desfazer só vale para ligação automática');
SELECT pg_temp.as_user(pg_temp.id('outra')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_listing_auto_desfazer(%L)', pg_temp.id('unico'))) LIKE '42501%', 'outra equipe não desfaz');

-- 7) Desfazer: remove o vínculo e o mesmo par nunca é religado automaticamente
SELECT pg_temp.as_user(pg_temp.id('captador')::text);
SELECT public.exclusive_listing_auto_desfazer(pg_temp.id('desfazer'));
SELECT pg_temp.ok(pg_temp.cod('desfazer') IS NULL, 'Desfazer: vínculo removido');
RESET ROLE;
SELECT public.remax_site_ingest(:'org_a', jsonb_build_array(
  pg_temp.an('630699001-11', 'casa', 'Rua das Acácias Fictícias', '120', 650000),
  pg_temp.an('630699001-71', 'casa', 'Rua Desfazer Fictícia', '15', 690000)), '[]'::jsonb, now());
SELECT public.remax_auto_ligar(:'org_a', NULL, 'teste');
UPDATE public.exclusive_captures SET status = 'aprovada' WHERE id = pg_temp.id('desfazer');
SELECT pg_temp.ok(pg_temp.cod('desfazer') IS NULL, 'Desfazer: nova coleta/aprovação NÃO religa o mesmo par');
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_history WHERE capture_id = pg_temp.id('desfazer') AND action = 'anuncio_auto_desfeito') = 1,
  'Desfazer fica no histórico');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('captador')::text);
SELECT pg_temp.ok(public.exclusive_listing_link(pg_temp.id('desfazer'), '630699001-71') = 'ativo' AND pg_temp.origem('desfazer') = 'manual',
  'depois de desfazer, o corretor ainda pode ligar à mão se quiser');
RESET ROLE;

-- 8) Coleta que falha não liga nem quebra
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.remax_site_mark_failed(%L, %L, now())', :'org_a', 'teste')) IS NULL, 'coleta com falha: sem erro');

SELECT CASE WHEN ok THEN 'ok ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;
