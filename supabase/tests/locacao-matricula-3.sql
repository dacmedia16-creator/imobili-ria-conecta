-- Locação: matrícula com no máximo 3 arquivos (migration 20270521120000, t_2fd50925). Roda dentro de transação revertida
-- (runner-sql.sh do kit) no banco descartável montado por run-locacao-matricula-3.sh (base do ciclo + seed.sql).
-- Atores do seed: 3 = corretor responsável (org 101), 4 = outro corretor (org 101), 17 = admin da outra imobiliária (102),
-- 18 = sem login. Só dados fictícios; a suíte nunca imprime linha de tabela.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE up(k text PRIMARY KEY, path text);
CREATE TEMP TABLE toks(k text PRIMARY KEY, t text);
GRANT ALL ON r, up, toks TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Engole o retorno (o runner só aceita linhas do protocolo). plpgsql: o argumento sempre é avaliado (sql seria expandido sem ele).
CREATE FUNCTION pg_temp.e(_x anyelement) RETURNS void LANGUAGE plpgsql AS $$ BEGIN NULL; END $$;
CREATE FUNCTION pg_temp.p(_k text) RETURNS text LANGUAGE sql AS $$ SELECT path FROM up WHERE k = _k $$;
CREATE FUNCTION pg_temp.t(_k text) RETURNS text LANGUAGE sql AS $$ SELECT t FROM toks WHERE k = _k $$;
CREATE FUNCTION pg_temp.ip() RETURNS text LANGUAGE sql AS $$ SELECT repeat('1', 64) $$;
-- Cria o objeto no Storage (simula o envio pela URL assinada); roda como dono da sessão.
CREATE FUNCTION pg_temp.objeto(_path text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO storage.objects(bucket_id, name) VALUES ('locacao-documentos', _path) $$;
CREATE FUNCTION pg_temp.ndocs(_loc uuid, _item text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT count(*) FROM public.locacao_documentos WHERE locacao_id = _loc AND item = _item AND removido_em IS NULL $$;
CREATE FUNCTION pg_temp.item(_loc uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT public.locacao_pre_item_matricula(l) FROM public.locacoes l WHERE l.id = _loc $$;
CREATE FUNCTION pg_temp.item_renda(_loc uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT public.locacao_pre_item_renda(l) FROM public.locacoes l WHERE l.id = _loc $$;
CREATE FUNCTION pg_temp.docid(_path text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT id FROM public.locacao_documentos WHERE storage_path = _path $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role, anon;

-- Preparação (como dono): 4 locações de fiador na pré-análise e 1 de caução (renda) para provar que a renda não mudou.
CREATE TEMP TABLE alvo(k text PRIMARY KEY, id uuid);
GRANT ALL ON alvo TO authenticated, service_role, anon;
INSERT INTO alvo SELECT k, ensaio.id(n) FROM (VALUES ('FIC', 301), ('LNK', 302), ('LOC', 303), ('CAU', 304)) v(k, n);
UPDATE public.locacoes SET etapa = 'pre_analise', situacao = 'ativa', devolvida = false, garantia = 'fiador',
  ficha = '{"cep":"18035-120"}'::jsonb WHERE id IN (SELECT id FROM alvo WHERE k IN ('FIC', 'LNK'));
UPDATE public.locacoes SET etapa = 'pre_analise', situacao = 'ativa', devolvida = false, garantia = 'caucao',
  ficha = '{"cep":"18035-120"}'::jsonb, pre_renda_dispensada = false, pre_renda_tipo = 'holerites'
  WHERE id IN (SELECT id FROM alvo WHERE k IN ('LOC', 'CAU'));
INSERT INTO public.locacao_pre_modos(locacao_id, organization_id, modo) SELECT id, ensaio.id(101), 'cliente' FROM alvo
  WHERE k IN ('LNK', 'LOC') ON CONFLICT (locacao_id) DO UPDATE SET modo = 'cliente';

SELECT pg_temp.ok(pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')) IS NOT NULL, 'preparo: a lista do fiador tem item de matrícula');

-- 1) Ficha do corretor: matrícula até 3 -------------------------------------------------------------------------------
SELECT ensaio.login(3);
INSERT INTO up SELECT 'f' || n, public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'FIC'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')), 'pdf')->>'path' FROM generate_series(1, 3) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'f%';
SELECT ensaio.login(3);
SELECT pg_temp.e(public.locacao_documento_registrar((SELECT id FROM alvo WHERE k = 'FIC'), pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')),
  path, k || '.pdf')) FROM up WHERE k LIKE 'f%' ORDER BY k;
SELECT pg_temp.ok(pg_temp.ndocs((SELECT id FROM alvo WHERE k = 'FIC'), pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC'))) = 3,
  'ficha: 3 arquivos de matrícula aceitos');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', (SELECT id FROM alvo WHERE k = 'FIC'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')))) = '22023', 'ficha: o 4º arquivo de matrícula é recusado (preparar)');
RESET ROLE;
INSERT INTO up VALUES ('f4', (SELECT o.name FROM (SELECT (SELECT id FROM alvo WHERE k = 'FIC')::text AS l) x,
  LATERAL (SELECT ensaio.id(101)::text || '/' || x.l || '/' || gen_random_uuid()::text || '.pdf' AS name) o));
SELECT pg_temp.objeto(pg_temp.p('f4'));
SELECT ensaio.login(3);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_registrar(%L, %L, %L, ''f4.pdf'')', (SELECT id FROM alvo WHERE k = 'FIC'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')), pg_temp.p('f4'))) = '22023', 'ficha: o 4º arquivo de matrícula é recusado (registrar, mesmo com preparo burlado)');
SELECT pg_temp.ok(pg_temp.ndocs((SELECT id FROM alvo WHERE k = 'FIC'), pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC'))) = 3,
  'ficha: depois da recusa continuam 3 arquivos (nada gravado)');
SELECT pg_temp.e(public.locacao_documento_remover(pg_temp.docid(pg_temp.p('f3'))));
SELECT pg_temp.ok(pg_temp.ndocs((SELECT id FROM alvo WHERE k = 'FIC'), pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC'))) = 2,
  'ficha: remover um arquivo de matrícula');
SELECT pg_temp.ok(public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'FIC'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')), 'jpg') ? 'path', 'ficha: depois de remover, volta a aceitar matrícula');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, ''Documento fora da lista'', ''pdf'')',
  (SELECT id FROM alvo WHERE k = 'FIC'))) = '22023', 'ficha: item fora da lista continua recusado');

-- Matriz vê/não vê da escrita na matrícula (ficha) ------------------------------------------------------------------
SELECT ensaio.login(4);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', (SELECT id FROM alvo WHERE k = 'LNK'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'LNK')))) = '42501', 'não vê: outro corretor da mesma imobiliária não anexa matrícula');
SELECT ensaio.login(17);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', (SELECT id FROM alvo WHERE k = 'FIC'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')))) = '42501', 'não vê: outra imobiliária não anexa matrícula');
SELECT ensaio.login(18);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', (SELECT id FROM alvo WHERE k = 'FIC'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC')))) IN ('42501', '28000'), 'não vê: sem login não anexa matrícula');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.ndocs((SELECT id FROM alvo WHERE k = 'FIC'), pg_temp.item((SELECT id FROM alvo WHERE k = 'FIC'))) = 2,
  'negativos da ficha não gravaram nada');

-- 2) Link do fiador: matrícula até 3 ----------------------------------------------------------------------------------
SELECT ensaio.login(3);
INSERT INTO toks SELECT k, public.locacao_pre_links_emitir((SELECT id FROM alvo WHERE k = k2), 'fiador')->>'token'
  FROM (VALUES ('LNK', 'LNK')) v(k, k2);
RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO up SELECT 'l' || n, public.locacao_pre_link_preparar(pg_temp.t('LNK'), pg_temp.ip(), 'pdf')->>'path' FROM generate_series(1, 3) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'l_';
SET LOCAL ROLE service_role;
SELECT pg_temp.e(public.locacao_pre_link_registrar(pg_temp.t('LNK'), pg_temp.ip(), path, k || '.pdf')) FROM up WHERE k LIKE 'l_' ORDER BY k;
SELECT pg_temp.ok(jsonb_array_length(public.locacao_pre_link_ler(pg_temp.t('LNK'), pg_temp.ip())->'arquivos') = 3,
  'link: 3 arquivos de matrícula do fiador aceitos e listados');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('LNK'), pg_temp.ip(), 'pdf')->>'ok')::boolean,
  'link: o 4º arquivo de matrícula é recusado (preparar)');
RESET ROLE;
INSERT INTO up VALUES ('l4', ensaio.id(101)::text || '/' || (SELECT id FROM alvo WHERE k = 'LNK')::text || '/pre-fiador/' || gen_random_uuid()::text || '.pdf');
INSERT INTO public.locacao_pre_link_arquivos(link_id, organization_id, path)
  SELECT k.id, k.organization_id, pg_temp.p('l4') FROM public.locacao_pre_links k WHERE k.locacao_id = (SELECT id FROM alvo WHERE k = 'LNK');
SELECT pg_temp.objeto(pg_temp.p('l4'));
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_registrar(pg_temp.t('LNK'), pg_temp.ip(), pg_temp.p('l4'), 'l4.pdf')->>'ok')::boolean,
  'link: o 4º arquivo de matrícula é recusado (registrar, mesmo com preparo burlado)');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_pre_link_ler(pg_temp.t('LNK'), pg_temp.ip())->'arquivos') = 3,
  'link: continua com 3 arquivos listados');
RESET ROLE;
-- (a remoção pelo cliente não existe no link; o corretor cancela o link e emite outro, que zera a lista)
SELECT ensaio.login(3);
SELECT pg_temp.e(public.locacao_pre_links_emitir((SELECT id FROM alvo WHERE k = 'LNK'), 'fiador'));
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.locacao_pre_link_arquivos a JOIN public.locacao_pre_links k ON k.id = a.link_id
  WHERE k.locacao_id = (SELECT id FROM alvo WHERE k = 'LNK')) = 0, 'link novo do fiador começa sem arquivos (contador por link)');

-- Matriz do link: token inválido, sem token e service_role só ------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(repeat('a', 64), pg_temp.ip(), 'pdf')->>'ok')::boolean,
  'não vê: token inexistente não anexa matrícula pelo link');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(NULL, pg_temp.ip(), 'pdf')->>'ok')::boolean, 'não vê: sem token não anexa');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_pre_link_preparar(%L, %L, ''pdf'')', repeat('a', 64), pg_temp.ip())) = '42501',
  'não vê: sem login (anon) não chama o RPC do link direto');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_pre_link_registrar(%L, %L, %L, ''x.pdf'')', repeat('a', 64), pg_temp.ip(), 'x')) = '42501',
  'não vê: usuário logado não chama o RPC do link direto (só a server function)');
RESET ROLE;

-- 3) Separação renda × matrícula no link ------------------------------------------------------------------------------
SELECT ensaio.login(3);
INSERT INTO toks SELECT 'LOC', public.locacao_pre_links_emitir((SELECT id FROM alvo WHERE k = 'LOC'), 'locatario')->>'token';
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_ler(pg_temp.t('LOC'), pg_temp.ip())->>'anexo_matricula')::boolean,
  'link do locatário não oferece matrícula (a seção de matrícula é só do fiador)');
SELECT pg_temp.ok((public.locacao_pre_link_ler(pg_temp.t('LNK'), pg_temp.ip()) IS NOT NULL), 'link do fiador lê');
RESET ROLE;

-- 4) A renda continua como antes (teto 3 na ficha) ----------------------------------------------------------------------
SELECT ensaio.login(3);
SELECT pg_temp.ok(public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'CAU'),
  pg_temp.item_renda((SELECT id FROM alvo WHERE k = 'CAU')), 'pdf') ? 'path',
  'renda: continua aceitando o 1º arquivo');
RESET ROLE;


-- 5) Soma ficha + link: o item de matrícula nunca passa de 3 arquivos ativos (revisão 1) ----------------------------
INSERT INTO alvo SELECT k, ensaio.id(n) FROM (VALUES ('S2', 305), ('S3', 306), ('SE', 307)) v(k, n);
UPDATE public.locacoes SET etapa = 'pre_analise', situacao = 'ativa', devolvida = false, garantia = 'fiador',
  ficha = '{"cep":"18035-120"}'::jsonb WHERE id IN (SELECT id FROM alvo WHERE k IN ('S2', 'S3', 'SE'));
INSERT INTO public.locacao_pre_modos(locacao_id, organization_id, modo) SELECT id, ensaio.id(101), 'cliente' FROM alvo
  WHERE k IN ('S2', 'S3', 'SE') ON CONFLICT (locacao_id) DO UPDATE SET modo = 'cliente';
-- 5a) 2 pela ficha + link: o 1º do link entra, o 2º é recusado
SELECT ensaio.login(3);
INSERT INTO up SELECT 'sa' || n, public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'S2'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'S2')), 'pdf')->>'path' FROM generate_series(1, 2) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'sa%';
SELECT ensaio.login(3);
SELECT pg_temp.e(public.locacao_documento_registrar((SELECT id FROM alvo WHERE k = 'S2'), pg_temp.item((SELECT id FROM alvo WHERE k = 'S2')),
  path, k || '.pdf')) FROM up WHERE k LIKE 'sa%' ORDER BY k;
RESET ROLE;
SELECT ensaio.login(3);
INSERT INTO toks SELECT 'S2', public.locacao_pre_links_emitir((SELECT id FROM alvo WHERE k = 'S2'), 'fiador')->>'token';
RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO up SELECT 'sl1', public.locacao_pre_link_preparar(pg_temp.t('S2'), pg_temp.ip(), 'pdf')->>'path';
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('sl1'));
SET LOCAL ROLE service_role;
SELECT pg_temp.e(public.locacao_pre_link_registrar(pg_temp.t('S2'), pg_temp.ip(), pg_temp.p('sl1'), 'sl1.pdf'));
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('S2'), pg_temp.ip(), 'pdf')->>'ok')::boolean,
  'soma: 2 pela ficha + 1 pelo link; o 2º do link é recusado (preparar)');
RESET ROLE;
INSERT INTO up VALUES ('sl2', ensaio.id(101)::text || '/' || (SELECT id FROM alvo WHERE k = 'S2')::text || '/pre-fiador/' || gen_random_uuid()::text || '.pdf');
INSERT INTO public.locacao_pre_link_arquivos(link_id, organization_id, path)
  SELECT k.id, k.organization_id, pg_temp.p('sl2') FROM public.locacao_pre_links k WHERE k.locacao_id = (SELECT id FROM alvo WHERE k = 'S2');
SELECT pg_temp.objeto(pg_temp.p('sl2'));
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_registrar(pg_temp.t('S2'), pg_temp.ip(), pg_temp.p('sl2'), 'sl2.pdf')->>'ok')::boolean,
  'soma: o 2º do link é recusado (registrar, mesmo com preparo burlado)');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_pre_link_ler(pg_temp.t('S2'), pg_temp.ip())->'arquivos') = 1,
  'soma: o link continua com 1 arquivo registrado');
RESET ROLE;
-- 5b) 3 pela ficha: o link recusa já o 1º
SELECT ensaio.login(3);
INSERT INTO up SELECT 'sb' || n, public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'S3'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'S3')), 'pdf')->>'path' FROM generate_series(1, 3) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'sb%';
SELECT ensaio.login(3);
SELECT pg_temp.e(public.locacao_documento_registrar((SELECT id FROM alvo WHERE k = 'S3'), pg_temp.item((SELECT id FROM alvo WHERE k = 'S3')),
  path, k || '.pdf')) FROM up WHERE k LIKE 'sb%' ORDER BY k;
RESET ROLE;
SELECT ensaio.login(3);
INSERT INTO toks SELECT 'S3', public.locacao_pre_links_emitir((SELECT id FROM alvo WHERE k = 'S3'), 'fiador')->>'token';
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('S3'), pg_temp.ip(), 'pdf')->>'ok')::boolean,
  'soma: 3 pela ficha; o 1º do link é recusado (preparar)');
RESET ROLE;
INSERT INTO up VALUES ('sb4', ensaio.id(101)::text || '/' || (SELECT id FROM alvo WHERE k = 'S3')::text || '/pre-fiador/' || gen_random_uuid()::text || '.pdf');
INSERT INTO public.locacao_pre_link_arquivos(link_id, organization_id, path)
  SELECT k.id, k.organization_id, pg_temp.p('sb4') FROM public.locacao_pre_links k WHERE k.locacao_id = (SELECT id FROM alvo WHERE k = 'S3');
SELECT pg_temp.objeto(pg_temp.p('sb4'));
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_registrar(pg_temp.t('S3'), pg_temp.ip(), pg_temp.p('sb4'), 'sb4.pdf')->>'ok')::boolean,
  'soma: 3 pela ficha; o 1º do link é recusado (registrar, mesmo com preparo burlado)');
RESET ROLE;
-- 5c) Envio: 1 pela ficha + 2 pelo link (cabe); depois o corretor anexa mais 1 pela ficha (ativos 2) -> o envio copia só 1
SELECT ensaio.login(3);
INSERT INTO up SELECT 'sc' || n, public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'SE'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'SE')), 'pdf')->>'path' FROM generate_series(1, 1) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'sc%';
SELECT ensaio.login(3);
SELECT pg_temp.e(public.locacao_documento_registrar((SELECT id FROM alvo WHERE k = 'SE'), pg_temp.item((SELECT id FROM alvo WHERE k = 'SE')),
  path, k || '.pdf')) FROM up WHERE k LIKE 'sc%' ORDER BY k;
RESET ROLE;
SELECT ensaio.login(3);
INSERT INTO toks SELECT 'SE', public.locacao_pre_links_emitir((SELECT id FROM alvo WHERE k = 'SE'), 'fiador')->>'token';
RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO up SELECT 'se1', public.locacao_pre_link_preparar(pg_temp.t('SE'), pg_temp.ip(), 'pdf')->>'path';
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('se1'));
SET LOCAL ROLE service_role;
SELECT pg_temp.e(public.locacao_pre_link_registrar(pg_temp.t('SE'), pg_temp.ip(), pg_temp.p('se1'), 'se1.pdf'));
RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO up SELECT 'se2', public.locacao_pre_link_preparar(pg_temp.t('SE'), pg_temp.ip(), 'pdf')->>'path';
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('se2'));
SET LOCAL ROLE service_role;
SELECT pg_temp.e(public.locacao_pre_link_registrar(pg_temp.t('SE'), pg_temp.ip(), pg_temp.p('se2'), 'se2.pdf'));
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(jsonb_array_length(public.locacao_pre_link_ler(pg_temp.t('SE'), pg_temp.ip())->'arquivos') = 2,
  'envio: 1 pela ficha + 2 pelo link cabem (1+2=3)');
RESET ROLE;
SELECT ensaio.login(3);
INSERT INTO up SELECT 'sd' || n, public.locacao_documento_preparar((SELECT id FROM alvo WHERE k = 'SE'),
  pg_temp.item((SELECT id FROM alvo WHERE k = 'SE')), 'pdf')->>'path' FROM generate_series(1, 1) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'sd%';
SELECT ensaio.login(3);
SELECT pg_temp.e(public.locacao_documento_registrar((SELECT id FROM alvo WHERE k = 'SE'), pg_temp.item((SELECT id FROM alvo WHERE k = 'SE')),
  path, k || '.pdf')) FROM up WHERE k LIKE 'sd%' ORDER BY k;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.e(public.locacao_pre_link_salvar(pg_temp.t('SE'), pg_temp.ip(),
  '{"nome":"Fiador Ficticio Teste","cpf":"529.982.247-25","renda":"5000","matricula":"12345"}'::jsonb));
SELECT pg_temp.ok((public.locacao_pre_link_enviar(pg_temp.t('SE'), pg_temp.ip())->>'ok')::boolean, 'envio: o link do fiador é enviado');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.ndocs((SELECT id FROM alvo WHERE k = 'SE'), pg_temp.item((SELECT id FROM alvo WHERE k = 'SE'))) = 3,
  'envio: o item de matrícula termina com no máximo 3 arquivos ativos (copia só o que cabe)');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
