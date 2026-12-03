-- Suíte da migration 20270208120000 (caução: comprovante de renda do locatário na pré-análise, t_e5abad95). Roda
-- DENTRO de transação revertida (run-locacao-caucao-renda.sh), na homologação, só com dados fictícios.
-- Homologação: A = Agência A (…-0001), B = Agência B (2a…b0). c2 = QA A Corretor Dois (dono), ges = QA A Corretor Tres
-- (papel gestora), b1 = QA B Corretor Um. As locações OLD1/OLD2/NEW0 são criadas pelo runner ANTES da migration.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE ids(k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE toks(k text PRIMARY KEY, t text);
CREATE TEMP TABLE js(k text PRIMARY KEY, v jsonb);
CREATE TEMP TABLE up(k text PRIMARY KEY, path text);
GRANT ALL ON r, ids, toks, js, up TO authenticated, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true), set_config('mt.ctx', '', true) $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.t(_k text) RETURNS text LANGUAGE sql AS $$ SELECT t FROM toks WHERE k = _k $$;
CREATE FUNCTION pg_temp.j(_k text) RETURNS jsonb LANGUAGE sql AS $$ SELECT v FROM js WHERE k = _k $$;
CREATE FUNCTION pg_temp.p(_k text) RETURNS text LANGUAGE sql AS $$ SELECT path FROM up WHERE k = _k $$;
CREATE FUNCTION pg_temp.put(_k text, _v jsonb) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO js VALUES (_k, _v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v; SELECT _v $$;
CREATE FUNCTION pg_temp.ip(_c text) RETURNS text LANGUAGE sql AS $$ SELECT repeat(_c, 64) $$;
-- Dados completos da pré-aprovação (imóvel + locatário com renda) para uma garantia.
CREATE FUNCTION pg_temp.pre(_g text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('garantia', _g, 'endereco', 'Rua Exemplo, 120 · Sorocaba', 'aluguel', 2500, 'condominio', 420,
    'iptu', 95, 'ficha', jsonb_build_object('cep', '18035-120'),
    'candidato', jsonb_build_object('cpf', '529.982.247-25', 'nome', 'Ana Exemplo Fictícia', 'nascimento', '1990-04-12',
      'telefone', '(15) 90000-0000', 'email', 'ana@exemplo.invalid', 'renda', '7800.00')) $$;
-- Prepara o upload do corretor e cria o objeto no Storage (simula o envio pela URL assinada).
CREATE FUNCTION pg_temp.subir(_k text, _loc text, _item text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _p text;
BEGIN
  _p := public.locacao_documento_preparar(pg_temp.id(_loc), _item, 'pdf')->>'path';
  INSERT INTO up VALUES (_k, _p) ON CONFLICT (k) DO UPDATE SET path = EXCLUDED.path;
  RETURN _p;
END $$;
CREATE FUNCTION pg_temp.objeto(_path text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO storage.objects(bucket_id, name) VALUES ('locacao-documentos', _path) $$;
CREATE FUNCTION pg_temp.loc(_k text) RETURNS public.locacoes LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT l FROM public.locacoes l WHERE l.id = (SELECT v FROM ids WHERE k = _k) $$;
CREATE FUNCTION pg_temp.ndocs(_k text, _item text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT count(*) FROM public.locacao_documentos WHERE locacao_id = (SELECT v FROM ids WHERE k = _k) AND item = _item
       AND removido_em IS NULL $$;
CREATE FUNCTION pg_temp.docid(_path text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT id FROM public.locacao_documentos WHERE storage_path = _path $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;

INSERT INTO ids VALUES ('orgA', '00000000-0000-4000-8000-000000000001'), ('orgB', '2a000000-0000-4000-8000-0000000000b0'),
  ('c2', 'ebffaded-075c-493f-89e2-1d3d62901dc4'), ('ges', 'a742cfda-4731-4fa8-989a-374d2fdf0820'),
  ('b1', '23e65aaf-2614-463e-baec-cf562bb94244'),
  ('OLD1', '7e000000-0000-4000-8000-0000000000a1'), ('OLD2', '7e000000-0000-4000-8000-0000000000a2'),
  ('NEW0', '7e000000-0000-4000-8000-0000000000a3');
INSERT INTO ids SELECT k, gen_random_uuid() FROM unnest(ARRAY['CAU','CAU3','SEG','FIA','CLI','CLI3','CLI4','CLI5','CLIS','PJ','PJL']) k;
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (pg_temp.id('orgA'), 'locacao', true),
  (pg_temp.id('orgB'), 'locacao', true)
ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
INSERT INTO public.locacao_papeis (organization_id, user_id, papel) VALUES (pg_temp.id('orgA'), pg_temp.id('ges'), 'gestora')
ON CONFLICT DO NOTHING;
INSERT INTO public.locacoes(id, organization_id, corretor_id, garantia, imovel_tipo)
  SELECT pg_temp.id(k), pg_temp.id('orgA'), pg_temp.id('c2'), 'seguro_fianca', 'casa'
    FROM unnest(ARRAY['CAU','CAU3','SEG','FIA','CLI','CLI3','CLI4','CLI5','CLIS','PJ','PJL']) k;
DO $$ DECLARE _i text := 'Comprovante de renda do locatário'; BEGIN PERFORM set_config('t.item', _i, false); END $$;

-- 0) Estrutura e permissões --------------------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT column_default = 'false' AND is_nullable = 'NO' FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'locacoes' AND column_name = 'pre_renda_dispensada')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'locacoes'
   AND column_name = 'pre_renda_tipo' AND is_nullable = 'YES'),
  'colunas pre_renda_tipo (vazia) e pre_renda_dispensada (padrão false)');
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.locacoes SET pre_renda_tipo = ''boleto'' WHERE id = %L', pg_temp.id('SEG'))) LIKE '23514%',
  'banco só aceita holerites ou extratos');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_pre_item_renda', 'locacao_pre_exige_renda', 'locacao_pre_renda_completa')
   AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))),
  'regras internas novas fechadas ao navegador');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_pre_link_ler', 'locacao_pre_link_salvar', 'locacao_pre_link_preparar', 'locacao_pre_link_registrar',
                     'locacao_pre_link_enviar')
   AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
        OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))),
  'link do cliente continua só pela server function (service_role)');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_salvar_pre', 'locacao_documento_preparar', 'locacao_documento_registrar', 'locacao_documento_remover',
                     'locacao_pre_links_lista')
   AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
        OR NOT p.prosecdef OR NOT coalesce('search_path=""' = ANY (p.proconfig), false))),
  'RPCs do corretor: só com login, SECURITY DEFINER, search_path vazio');

-- 1) Locações que já existiam (criadas antes da migration) ---------------------------------------------------------
SELECT pg_temp.ok((SELECT pre_renda_dispensada FROM pg_temp.loc('OLD1')), 'pré-análise já enviada à gestora antes: dispensada');
SELECT pg_temp.ok((SELECT pre_renda_dispensada FROM pg_temp.loc('OLD2')), 'locação já na Documentação: dispensada');
SELECT pg_temp.ok(NOT (SELECT pre_renda_dispensada FROM pg_temp.loc('NEW0')), 'pré-análise nunca enviada: passa a pedir o comprovante');
SELECT pg_temp.ok(NOT (public.locacao_pre_faltando(pg_temp.loc('OLD1')) @> ARRAY['comprovante de renda (holerites ou extratos)']),
  'enviada antes: nada novo trava');
SELECT pg_temp.ok(public.locacao_pre_faltando(pg_temp.loc('NEW0')) = ARRAY['comprovante de renda (holerites ou extratos)'],
  'nunca enviada (caução completa): só falta o comprovante');

-- 2) Isolamento ----------------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_salvar_pre(pg_temp.id('CAU'), pg_temp.pre('caucao'));
SELECT pg_temp.as_user(pg_temp.id('b1')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', pg_temp.id('CAU'), current_setting('t.item'))) LIKE '42501%',
  'outra imobiliária não anexa na caução da A');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_salvar_pre(%L, ''{"pre_renda_tipo":"holerites"}'')', pg_temp.id('CAU'))) LIKE '42501%',
  'outra imobiliária não escolhe o tipo na caução da A');

-- 3) Corretor anexa (modo "Eu preencho") -----------------------------------------------------------------------------
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_enviar_pre(%L)', pg_temp.id('CAU')))
  LIKE '22023%Preencha: comprovante de renda (holerites ou extratos)', 'caução sem comprovante: não envia à gestora (aviso exato)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_salvar_pre(%L, ''{"pre_renda_tipo":"boleto"}'')', pg_temp.id('CAU'))) LIKE '22023%',
  'tipo fora da lista recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''exe'')', pg_temp.id('CAU'), current_setting('t.item'))) LIKE '22023%',
  'só PDF ou imagem');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, ''RG/CNH do locatário'', ''pdf'')', pg_temp.id('CAU'))) LIKE '22023%',
  'outros documentos continuam só depois da aprovação');
SELECT pg_temp.subir('cau1', 'CAU', current_setting('t.item'));
SELECT pg_temp.ok(pg_temp.p('cau1') ~ ('^' || pg_temp.id('orgA') || '/' || pg_temp.id('CAU') || '/[0-9a-f-]{36}[.]pdf$'),
  'caminho dentro da pasta imobiliária/locação');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_registrar(%L, %L, %L, ''h.pdf'')', pg_temp.id('CAU'), current_setting('t.item'), pg_temp.p('cau1'))) LIKE '22023%Arquivo não encontrado%',
  'sem o arquivo no Storage não registra');
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('cau1'));
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_documento_registrar(pg_temp.id('CAU'), current_setting('t.item'), pg_temp.p('cau1'), 'holerites-3-meses.pdf');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_enviar_pre(%L)', pg_temp.id('CAU')))
  LIKE '22023%comprovante de renda (holerites ou extratos)', 'com arquivo mas sem escolher o tipo: ainda não envia');
SELECT public.locacao_salvar_pre(pg_temp.id('CAU'), '{"pre_renda_tipo":"holerites"}');
SELECT pg_temp.ok((SELECT pre_renda_tipo = 'holerites' AND aluguel = 2500 FROM pg_temp.loc('CAU')), 'tipo gravado sem mexer no resto');
SELECT public.locacao_salvar_pre(pg_temp.id('CAU'), '{"aluguel": 2600}');
SELECT pg_temp.ok((SELECT pre_renda_tipo = 'holerites' FROM pg_temp.loc('CAU')), 'salvar sem mandar o tipo mantém a escolha');
SELECT pg_temp.ok(public.locacao_enviar_pre(pg_temp.id('CAU'))->>'etapa' = 'aprovacao', 'tipo + 1 arquivo (3 meses num PDF só): envia');

-- Limite de 3 arquivos e remoção na pré-análise.
SELECT public.locacao_salvar_pre(pg_temp.id('CAU3'), pg_temp.pre('caucao') || '{"pre_renda_tipo":"extratos"}');
SELECT pg_temp.subir('c3a', 'CAU3', current_setting('t.item'));
SELECT pg_temp.subir('c3b', 'CAU3', current_setting('t.item'));
SELECT pg_temp.subir('c3c', 'CAU3', current_setting('t.item'));
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p(k)) FROM unnest(ARRAY['c3a', 'c3b', 'c3c']) k;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_documento_registrar(pg_temp.id('CAU3'), current_setting('t.item'), pg_temp.p(k), 'extrato-' || k || '.pdf')
  FROM unnest(ARRAY['c3a', 'c3b', 'c3c']) k;
SELECT pg_temp.ok(pg_temp.ndocs('CAU3', current_setting('t.item')) = 3, '3 arquivos aceitos');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', pg_temp.id('CAU3'), current_setting('t.item')))
  LIKE '22023%Limite de 3 arquivos%', 'o 4º arquivo é recusado');
SELECT public.locacao_documento_remover(pg_temp.docid(pg_temp.p('c3c')));
SELECT pg_temp.ok(pg_temp.ndocs('CAU3', current_setting('t.item')) = 2, 'corretor remove arquivo do comprovante na pré-análise');
SELECT pg_temp.ok(public.locacao_documento_preparar(pg_temp.id('CAU3'), current_setting('t.item'), 'jpg') ? 'path',
  'depois de remover, volta a aceitar (imagem)');

-- 4) Fiador e seguro-fiança como estavam ------------------------------------------------------------------------------
SELECT public.locacao_salvar_pre(pg_temp.id('SEG'), pg_temp.pre('seguro_fianca'));
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', pg_temp.id('SEG'), current_setting('t.item'))) LIKE '22023%',
  'seguro-fiança: sem anexo de renda na pré-análise');
SELECT pg_temp.ok(public.locacao_enviar_pre(pg_temp.id('SEG'))->>'etapa' = 'aprovacao', 'seguro-fiança: envia só com os dados (como antes)');
SELECT public.locacao_salvar_pre(pg_temp.id('FIA'), pg_temp.pre('fiador') || jsonb_build_object('ficha',
  '{"cep":"18035-120","fiador":{"nome":"Bruno Exemplo Fictício","cpf":"111.444.777-35","renda":"12000.00","matricula":"45678"}}'::jsonb));
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', pg_temp.id('FIA'), current_setting('t.item'))) LIKE '22023%',
  'fiador: sem anexo de renda na pré-análise');
SELECT pg_temp.ok(public.locacao_documento_preparar(pg_temp.id('FIA'), 'Matrícula do imóvel do fiador (quitado)', 'pdf') ? 'path',
  'fiador: anexo opcional da matrícula continua');
SELECT pg_temp.ok(public.locacao_enviar_pre(pg_temp.id('FIA'))->>'etapa' = 'aprovacao', 'fiador: envia sem comprovante (como antes)');

-- Enviada antes da mudança e devolvida: continua enviando sem o comprovante.
SELECT pg_temp.ok(public.locacao_enviar_pre(pg_temp.id('OLD1'))->>'etapa' = 'aprovacao', 'locação antiga devolvida: reenvia sem travar');

-- 5) Gestora vê e abre; Documentação aproveita os arquivos -------------------------------------------------------------
SELECT pg_temp.as_user(pg_temp.id('ges')::text);
SELECT pg_temp.put('ges', public.locacao_detalhe(pg_temp.id('CAU')));
SELECT pg_temp.ok(pg_temp.j('ges')->>'pre_renda_tipo' = 'holerites'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.j('ges')->'documentos') x
    WHERE x->>'item' = current_setting('t.item') AND x->>'nome_arquivo' = 'holerites-3-meses.pdf'),
  'gestora vê o tipo e o arquivo na análise');
SELECT pg_temp.ok(public.locacao_documento_ver((SELECT (x->>'id')::uuid FROM jsonb_array_elements(pg_temp.j('ges')->'documentos') x
    WHERE x->>'item' = current_setting('t.item') LIMIT 1))->>'path' = pg_temp.p('cau1'), 'gestora abre o arquivo (link assinado)');
SELECT public.locacao_gestora_decidir(pg_temp.id('CAU'), true, NULL);
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.put('doc', public.locacao_detalhe(pg_temp.id('CAU')));
SELECT pg_temp.ok(pg_temp.j('doc')->>'etapa' = 'documentacao' AND NOT (pg_temp.j('doc')->'faltando' ? current_setting('t.item'))
  AND pg_temp.j('doc')->'faltando' ? 'RG/CNH do locatário',
  'Documentação: comprovante de renda já entregue (não pede de novo); o resto continua pedido');
SELECT pg_temp.as_user(pg_temp.id('b1')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_ver(%L)', (SELECT (x->>'id')::uuid FROM jsonb_array_elements(pg_temp.j('ges')->'documentos') x
    WHERE x->>'item' = current_setting('t.item') LIMIT 1))) LIKE '42501%', 'outra imobiliária não abre o arquivo');

-- 6) Locatário anexa pelo link da pré-análise ------------------------------------------------------------------------
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_salvar_pre(pg_temp.id(k), pg_temp.pre('caucao') - 'candidato') FROM unnest(ARRAY['CLI', 'CLI3', 'CLI4', 'CLI5']) k;
SELECT public.locacao_salvar_pre(pg_temp.id('CLIS'), pg_temp.pre('seguro_fianca') - 'candidato');
SELECT public.locacao_pre_links_modo(pg_temp.id(k), 'cliente') FROM unnest(ARRAY['CLI', 'CLI3', 'CLI4', 'CLI5', 'CLIS']) k;
INSERT INTO toks SELECT k, public.locacao_pre_links_emitir(pg_temp.id(k), 'locatario')->>'token' FROM unnest(ARRAY['CLI', 'CLI3', 'CLI4', 'CLI5', 'CLIS']) k;
-- CLI4: o corretor completa o comprovante pela tela dele; o link deixa de pedir.
SELECT public.locacao_salvar_pre(pg_temp.id('CLI4'), '{"pre_renda_tipo":"extratos"}');
SELECT pg_temp.subir('c4', 'CLI4', current_setting('t.item'));
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('c4'));
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_documento_registrar(pg_temp.id('CLI4'), current_setting('t.item'), pg_temp.p('c4'), 'extratos-corretor.pdf');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.put('ler', public.locacao_pre_link_ler(pg_temp.t('CLI'), pg_temp.ip('1')));
SELECT pg_temp.ok((pg_temp.j('ler')->>'pede_comprovante_renda')::boolean AND pg_temp.j('ler')->>'parte' = 'locatario',
  'caução: o link do locatário pede o comprovante');
SELECT pg_temp.ok(NOT (pg_temp.j('ler')::text ~ '(aluguel|condominio|iptu|endereco|2500|Comprovante de renda do locat)'),
  'link continua sem valores da negociação nem nomes internos');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_ler(pg_temp.t('CLIS'), pg_temp.ip('1'))->>'pede_comprovante_renda')::boolean
  AND NOT (public.locacao_pre_link_preparar(pg_temp.t('CLIS'), pg_temp.ip('1'), 'pdf')->>'ok')::boolean,
  'seguro-fiança: link não pede nem aceita arquivo (como antes)');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_ler(pg_temp.t('CLI4'), pg_temp.ip('1'))->>'pede_comprovante_renda')::boolean,
  'corretor já completou: o link não pede de novo');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_salvar(pg_temp.t('CLI'), pg_temp.ip('1'), '{"renda_tipo":"boleto"}')->>'ok')::boolean,
  'link: tipo fora da lista recusado');
SELECT pg_temp.ok((public.locacao_pre_link_salvar(pg_temp.t('CLI'), pg_temp.ip('1'),
  '{"cpf":"529.982.247-25","nome":"Cliente Caução Fictício","nascimento":"1991-05-20","telefone":"(15) 98888-0000","email":"cli@exemplo.invalid","renda":"6500.00","renda_tipo":"extratos"}')->>'ok')::boolean,
  'link: locatário escolhe "extratos" e salva');
SELECT pg_temp.ok(public.locacao_pre_link_enviar(pg_temp.t('CLI'), pg_temp.ip('1'))->'faltando' = '["comprovante de renda (holerites ou extratos)"]',
  'link: sem arquivo não envia (mesmo aviso)');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('CLI'), pg_temp.ip('1'), 'exe')->>'ok')::boolean, 'link: só PDF ou imagem');
INSERT INTO up SELECT 'cli1', public.locacao_pre_link_preparar(pg_temp.t('CLI'), pg_temp.ip('1'), 'pdf')->>'path';
SELECT pg_temp.ok(pg_temp.p('cli1') ~ ('^' || pg_temp.id('orgA') || '/' || pg_temp.id('CLI') || '/pre-locatario/[0-9a-f-]{36}[.]pdf$'),
  'link: arquivo só na pasta imobiliária/locação/pre-locatario');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_registrar(pg_temp.t('CLI'), pg_temp.ip('1'), pg_temp.p('cli1'), 'extratos.pdf')->>'ok')::boolean,
  'link: sem arquivo no Storage não registra');
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('cli1'));
SET LOCAL ROLE service_role;
SELECT pg_temp.ok((public.locacao_pre_link_registrar(pg_temp.t('CLI'), pg_temp.ip('1'), pg_temp.p('cli1'), 'extratos-3-meses.pdf')->>'ok')::boolean,
  'link: arquivo registrado');
SELECT pg_temp.ok(public.locacao_pre_link_ler(pg_temp.t('CLI'), pg_temp.ip('1'))->'arquivos' = '["extratos-3-meses.pdf"]',
  'link: locatário vê o arquivo enviado');
SELECT pg_temp.ok((public.locacao_pre_link_enviar(pg_temp.t('CLI'), pg_temp.ip('1'))->>'ok')::boolean, 'link: com tipo e arquivo, envia ao corretor');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('CLI'), pg_temp.ip('1'), 'pdf')->>'ok')::boolean,
  'link: depois de enviar, não anexa mais');
-- CLI4: corretor já completou → o locatário envia sem arquivo.
SELECT public.locacao_pre_link_salvar(pg_temp.t('CLI4'), pg_temp.ip('1'),
  '{"cpf":"529.982.247-25","nome":"Cliente Quatro Fictício","nascimento":"1991-05-20","telefone":"(15) 98888-0004","email":"c4@exemplo.invalid","renda":"6500.00"}');
SELECT pg_temp.ok((public.locacao_pre_link_enviar(pg_temp.t('CLI4'), pg_temp.ip('1'))->>'ok')::boolean,
  'link: comprovante já anexado pelo corretor, o locatário envia sem arquivo');
-- CLI3: limite de 3 arquivos pelo link.
INSERT INTO up SELECT 'l3' || n, public.locacao_pre_link_preparar(pg_temp.t('CLI3'), pg_temp.ip('1'), 'png')->>'path' FROM generate_series(1, 3) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'l3%';
SET LOCAL ROLE service_role;
SELECT public.locacao_pre_link_registrar(pg_temp.t('CLI3'), pg_temp.ip('1'), path, k || '.png') FROM up WHERE k LIKE 'l3%';
SELECT pg_temp.ok(jsonb_array_length(public.locacao_pre_link_ler(pg_temp.t('CLI3'), pg_temp.ip('1'))->'arquivos') = 3
  AND NOT (public.locacao_pre_link_preparar(pg_temp.t('CLI3'), pg_temp.ip('1'), 'pdf')->>'ok')::boolean,
  'link: no máximo 3 arquivos');
-- Revisão (rodada 1): o item de renda nunca passa de 3 arquivos ativos somando corretor + link.
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('CLI4'), pg_temp.ip('1'), 'pdf')->>'ok')::boolean,
  'link: corretor já completou, o link não aceita mais arquivo');
-- CLI5: o locatário registra 2 pelo link; depois o corretor anexa 2 (sem escolher o tipo) → ativos 2 + link 2.
INSERT INTO up SELECT 'l5' || n, public.locacao_pre_link_preparar(pg_temp.t('CLI5'), pg_temp.ip('1'), 'pdf')->>'path' FROM generate_series(1, 2) n;
RESET ROLE;
SELECT pg_temp.objeto(path) FROM up WHERE k LIKE 'l5%';
SET LOCAL ROLE service_role;
SELECT public.locacao_pre_link_registrar(pg_temp.t('CLI5'), pg_temp.ip('1'), path, k || '.pdf') FROM up WHERE k LIKE 'l5%';
SELECT public.locacao_pre_link_salvar(pg_temp.t('CLI5'), pg_temp.ip('1'),
  '{"cpf":"529.982.247-25","nome":"Cliente Cinco Fictício","nascimento":"1992-02-02","telefone":"(15) 98888-0005","email":"c5@exemplo.invalid","renda":"6100.00","renda_tipo":"holerites"}');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.subir('c5a', 'CLI5', current_setting('t.item'));
SELECT pg_temp.subir('c5b', 'CLI5', current_setting('t.item'));
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('c5a')); SELECT pg_temp.objeto(pg_temp.p('c5b'));
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_documento_registrar(pg_temp.id('CLI5'), current_setting('t.item'), pg_temp.p('c5a'), 'h1-corretor.pdf');
SELECT public.locacao_documento_registrar(pg_temp.id('CLI5'), current_setting('t.item'), pg_temp.p('c5b'), 'h2-corretor.pdf');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_preparar(pg_temp.t('CLI5'), pg_temp.ip('1'), 'pdf')->>'ok')::boolean,
  'link: ativos do corretor + arquivos do link já somam 3 ou mais, não aceita outro');
SELECT pg_temp.ok((public.locacao_pre_link_enviar(pg_temp.t('CLI5'), pg_temp.ip('1'))->>'ok')::boolean, 'link CLI5 envia');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.ndocs('CLI5', current_setting('t.item')) = 3,
  'link enviado: item de renda fica com 3 arquivos (2 do corretor + 1 do link), nunca 4');
SET LOCAL ROLE service_role;
RESET ROLE;
SELECT pg_temp.ok((SELECT pre_renda_tipo = 'extratos' FROM pg_temp.loc('CLI'))
  AND pg_temp.ndocs('CLI', current_setting('t.item')) = 1
  AND EXISTS (SELECT 1 FROM public.locacao_documentos WHERE locacao_id = pg_temp.id('CLI') AND storage_path = pg_temp.p('cli1')),
  'link enviado: tipo e arquivo chegam à locação (item de renda da Documentação)');
SELECT pg_temp.ok((SELECT pre_renda_tipo = 'extratos' FROM pg_temp.loc('CLI4')) AND pg_temp.ndocs('CLI4', current_setting('t.item')) = 1,
  'escolha do corretor não é sobrescrita pelo link');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.ok((SELECT l->'arquivos'->0->>'item' = 'Comprovante de renda' AND l->'arquivos'->0->>'nome' = 'extratos-3-meses.pdf'
    AND l->'dados'->>'renda_tipo' = 'extratos'
  FROM jsonb_array_elements(public.locacao_pre_links_lista(pg_temp.id('CLI'))->'links') l WHERE l->>'parte' = 'locatario'),
  'corretor vê no painel do link o tipo e o arquivo recebido');
SELECT pg_temp.ok(public.locacao_enviar_pre(pg_temp.id('CLI'))->>'etapa' = 'aprovacao', 'corretor confere e envia à gestora');

-- 7) Locatário PJ (decisão de Denis 03/12): exige extratos da empresa OU balanço/DRE, qualquer que seja a lista ----------
SELECT public.locacao_salvar_pre(pg_temp.id(k), pg_temp.pre('caucao') || jsonb_build_object('ficha',
  '{"cep":"18035-120","locatario_pessoa":"pj"}'::jsonb)) FROM unnest(ARRAY['PJ', 'PJL']) k;
RESET ROLE;
DO $$ BEGIN PERFORM set_config('t.itempj', public.locacao_pre_item_renda(pg_temp.loc('PJ')), false); END $$;
SELECT pg_temp.ok(current_setting('t.itempj') <> '' AND public.locacao_pre_exige_renda(pg_temp.loc('PJ'))
  AND public.locacao_pre_item_renda(pg_temp.loc('SEG')) = current_setting('t.item'),
  'PJ na caução: sempre há item de renda da empresa e a exigência vale; PF segue com o item garantido');
-- Lista PJ sem item de renda: item fixo da empresa.
INSERT INTO public.locacao_config (organization_id, documentos)
VALUES (pg_temp.id('orgA'), public.locacao_docs_padrao() || '{"locatario_pj":["Cartão CNPJ da empresa locatária"]}'::jsonb)
ON CONFLICT (organization_id) DO UPDATE SET documentos = jsonb_set(coalesce(public.locacao_config.documentos, '{}'::jsonb),
  '{locatario_pj}', '["Cartão CNPJ da empresa locatária"]'::jsonb);
SELECT pg_temp.ok(public.locacao_pre_item_renda(pg_temp.loc('PJ')) = 'Comprovante de renda da empresa locatária',
  'PJ com lista sem item de renda: usa "Comprovante de renda da empresa locatária"');
DO $$ BEGIN PERFORM set_config('t.itempj', public.locacao_pre_item_renda(pg_temp.loc('PJ')), false); END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_enviar_pre(%L)', pg_temp.id('PJ')))
  LIKE '%comprovante de renda da empresa (extratos ou balanço/DRE)%', 'PJ sem comprovante: não envia, aviso da empresa');
SELECT public.locacao_salvar_pre(pg_temp.id('PJ'), '{"pre_renda_tipo":"holerites"}');
SELECT pg_temp.subir('pj1', 'PJ', current_setting('t.itempj'));
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('pj1'));
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_documento_registrar(pg_temp.id('PJ'), current_setting('t.itempj'), pg_temp.p('pj1'), 'balanco.pdf');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_enviar_pre(%L)', pg_temp.id('PJ')))
  LIKE '%comprovante de renda da empresa%', 'PJ com "holerites": não vale para empresa, continua travado');
SELECT public.locacao_salvar_pre(pg_temp.id('PJ'), '{"pre_renda_tipo":"balanco_dre"}');
SELECT pg_temp.ok(public.locacao_enviar_pre(pg_temp.id('PJ'))->>'etapa' = 'aprovacao', 'PJ com Balanço/DRE + 1 arquivo: envia');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_salvar_pre(%L, ''{"pre_renda_tipo":"boleto"}'')', pg_temp.id('PJL')))
  LIKE '22023%', 'tipo fora da lista recusado');
-- PJ pelo link do locatário.
SELECT public.locacao_pre_links_modo(pg_temp.id('PJL'), 'cliente');
INSERT INTO toks SELECT 'PJL', public.locacao_pre_links_emitir(pg_temp.id('PJL'), 'locatario')->>'token';
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok((public.locacao_pre_link_ler(pg_temp.t('PJL'), pg_temp.ip('1'))->>'locatario_pj')::boolean
  AND (public.locacao_pre_link_ler(pg_temp.t('PJL'), pg_temp.ip('1'))->>'pede_comprovante_renda')::boolean,
  'link PJ: pede comprovante e indica empresa');
INSERT INTO up SELECT 'pjl1', public.locacao_pre_link_preparar(pg_temp.t('PJL'), pg_temp.ip('1'), 'pdf')->>'path';
RESET ROLE;
SELECT pg_temp.objeto(pg_temp.p('pjl1'));
SET LOCAL ROLE service_role;
SELECT public.locacao_pre_link_registrar(pg_temp.t('PJL'), pg_temp.ip('1'), pg_temp.p('pjl1'), 'extratos-empresa.pdf');
SELECT public.locacao_pre_link_salvar(pg_temp.t('PJL'), pg_temp.ip('1'),
  '{"cpf":"529.982.247-25","nome":"Responsável Fictício","nascimento":"1985-03-03","telefone":"(15) 98888-0009","email":"pj@exemplo.invalid","renda":"20000.00","renda_tipo":"holerites"}');
SELECT pg_temp.ok(public.locacao_pre_link_enviar(pg_temp.t('PJL'), pg_temp.ip('1'))->'faltando'
  = '["comprovante de renda da empresa (extratos ou balanço/DRE)"]', 'link PJ: "holerites" não vale, aviso da empresa');
SELECT public.locacao_pre_link_salvar(pg_temp.t('PJL'), pg_temp.ip('1'), '{"renda_tipo":"extratos"}');
SELECT pg_temp.ok((public.locacao_pre_link_enviar(pg_temp.t('PJL'), pg_temp.ip('1'))->>'ok')::boolean, 'link PJ: extratos da empresa + arquivo, envia');
RESET ROLE;
SELECT pg_temp.ok((SELECT pre_renda_tipo = 'extratos' FROM pg_temp.loc('PJL')) AND pg_temp.ndocs('PJL', current_setting('t.itempj')) = 1,
  'link PJ: tipo e arquivo chegam ao item de renda da empresa na Documentação');

SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
SELECT 'FALHA ' || msg FROM r WHERE NOT ok;
SELECT 'ok   ' || msg FROM r WHERE ok;
