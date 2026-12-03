-- Suíte da migration 20270209120000 (fiador: estado civil obrigatório, certidão de casamento só se casado/união
-- estável, LOC no Consultar imóvel; t_2e01a599). Roda DENTRO de transação revertida
-- (run-locacao-fiador-estado-civil.sh), na homologação, só com dados fictícios.
-- Homologação: A = Agência A (…-0001), B = Agência B (2a…b0). c2 = QA A Corretor Dois, b1 = QA B Corretor Um.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE ids(k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE toks(k text PRIMARY KEY, t text);
GRANT ALL ON r, ids, toks TO authenticated, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true), set_config('mt.ctx', '', true) $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.t(_k text) RETURNS text LANGUAGE sql AS $$ SELECT t FROM toks WHERE k = _k $$;
CREATE FUNCTION pg_temp.loc(_k text) RETURNS public.locacoes LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT l FROM public.locacoes l WHERE l.id = (SELECT v FROM ids WHERE k = _k) $$;
-- Estado civil do fiador nos dados do contrato (NULL = apaga).
CREATE FUNCTION pg_temp.ec(_k text, _pre text, _v text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_contrato_dados (locacao_id, organization_id, valores)
  VALUES ((SELECT v FROM ids WHERE k = _k), '00000000-0000-4000-8000-000000000001',
          CASE WHEN _v IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(_pre || '_estado_civil', _v) END)
  ON CONFLICT (locacao_id) DO UPDATE SET valores = CASE WHEN _v IS NULL
    THEN public.locacao_contrato_dados.valores - (_pre || '_estado_civil')
    ELSE public.locacao_contrato_dados.valores || jsonb_build_object(_pre || '_estado_civil', _v) END $$;
CREATE FUNCTION pg_temp.tem_cert(_k text) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_setting('t.cert') = ANY (public.locacao_checklist_l(pg_temp.loc(_k))) $$;
CREATE FUNCTION pg_temp.falta_cert(_k text) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_setting('t.cert') = ANY (public.locacao_docs_faltando(pg_temp.loc(_k))) $$;
CREATE FUNCTION pg_temp.cert_partes(_k text) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(public.locacao_partes_json(pg_temp.loc(_k))) p,
    jsonb_array_elements(p->'itens') i WHERE i->>'item' = current_setting('t.cert')) $$;
-- Anexa (sem Storage) um arquivo num item: simula o que o corretor já anexou antes.
CREATE FUNCTION pg_temp.anexa(_k text, _item text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_documentos (organization_id, locacao_id, item, storage_path, nome_arquivo)
  VALUES ('00000000-0000-4000-8000-000000000001', (SELECT v FROM ids WHERE k = _k), _item,
          '00000000-0000-4000-8000-000000000001/' || (SELECT v FROM ids WHERE k = _k) || '/' || gen_random_uuid() || '.pdf', 'x.pdf') $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;

DO $$ BEGIN PERFORM set_config('t.cert', 'Certidão de casamento do fiador (se casado)', false); END $$;
INSERT INTO ids VALUES ('orgA', '00000000-0000-4000-8000-000000000001'), ('orgB', '2a000000-0000-4000-8000-0000000000b0'),
  ('c2', 'ebffaded-075c-493f-89e2-1d3d62901dc4'), ('b1', '23e65aaf-2614-463e-baec-cf562bb94244');
INSERT INTO ids SELECT k, gen_random_uuid() FROM unnest(ARRAY['F','COM','PJ','CAU','LNK','LNK2','LNKPJ','D1','D2']) k;
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (pg_temp.id('orgA'), 'locacao', true),
  (pg_temp.id('orgB'), 'locacao', true)
ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
-- Lista padrão para a A (a homologação pode ter lista própria).
INSERT INTO public.locacao_config (organization_id, documentos) VALUES (pg_temp.id('orgA'), public.locacao_docs_padrao())
ON CONFLICT (organization_id) DO UPDATE SET documentos = public.locacao_docs_padrao();
INSERT INTO public.locacoes(id, organization_id, corretor_id, etapa, garantia, imovel_tipo, tipo, ficha)
  -- O gatilho de abertura deriva o tipo do imóvel: "comercial" vira tipo comercial, o resto residencial.
  SELECT pg_temp.id(k), pg_temp.id('orgA'), pg_temp.id('c2'), 'documentacao', g,
         CASE WHEN t = 'comercial' THEN 'comercial' ELSE 'casa' END, t, f::jsonb
    FROM (VALUES ('F', 'fiador', 'residencial', '{}'), ('COM', 'fiador', 'comercial', '{}'),
                 ('PJ', 'fiador', 'comercial', '{"fiador_pessoa":"pj"}'), ('CAU', 'caucao', 'residencial', '{}'),
                 ('LNK', 'fiador', 'residencial', '{}'), ('LNK2', 'fiador', 'residencial', '{}'),
                 ('LNKPJ', 'fiador', 'residencial', '{"fiador_pessoa":"pj"}'),
                 ('D1', 'fiador', 'residencial', '{"imovel_id":"TESTE-2E01-ID"}'),
                 ('D2', 'fiador', 'residencial', '{"imovel_id":"TESTE-2E01-ID"}')) v(k, g, t, f);

-- 0) Estrutura e permissões ------------------------------------------------------------------------------------------
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_doc_conjugal', 'locacao_docs_parte', 'locacao_checklist_l', 'locacao_partes_json',
                     'locacao_contrato_faltando')
   AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))),
  'regras internas fechadas ao navegador');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.locacao_link_enviar(text,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.locacao_link_enviar(text,text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.locacao_link_enviar(text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.locacao_link_ler(text,text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.locacao_link_ler(text,text)', 'EXECUTE'),
  'link do cliente continua só pela server function (service_role)');
SELECT pg_temp.ok(has_function_privilege('authenticated', 'public.locacao_consultar_imovel(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.locacao_consultar_imovel(text)', 'EXECUTE'),
  'Consultar imóvel: só com login');
SELECT pg_temp.ok(public.locacao_doc_conjugal(current_setting('t.cert')) AND public.locacao_doc_conjugal('Certidão (Se Casado(a))')
  AND NOT public.locacao_doc_conjugal('RG/CNH do fiador') AND NOT public.locacao_doc_conjugal(NULL)
  AND NOT public.locacao_doc_conjugal('Certidão de estado civil do representante da proprietária'),
  'reconhece só item "(se casado…)"');

-- 1) Certidão do fiador conforme o estado civil ----------------------------------------------------------------------
SELECT pg_temp.ok(NOT pg_temp.tem_cert('F') AND NOT pg_temp.falta_cert('F') AND NOT pg_temp.cert_partes('F'),
  'estado civil vazio: certidão não aparece nem trava (checklist, faltando e partes)');
SELECT pg_temp.ok('estado civil do fiador' = ANY (public.locacao_contrato_faltando(pg_temp.loc('F'))),
  'estado civil vazio: trava como "estado civil do fiador"');
SELECT pg_temp.ec('F', 'fia', 'solteiro(a)');
SELECT pg_temp.ok(NOT pg_temp.tem_cert('F') AND NOT pg_temp.falta_cert('F'), 'solteiro(a): não pede certidão');
SELECT pg_temp.ok(NOT ('estado civil do fiador' = ANY (public.locacao_contrato_faltando(pg_temp.loc('F')))),
  'solteiro(a): estado civil preenchido não trava');
SELECT pg_temp.ec('F', 'fia', 'divorciado(a)');
SELECT pg_temp.ok(NOT pg_temp.tem_cert('F'), 'divorciado(a): não pede certidão');
SELECT pg_temp.ec('F', 'fia', 'viúvo(a)');
SELECT pg_temp.ok(NOT pg_temp.tem_cert('F'), 'viúvo(a): não pede certidão');
SELECT pg_temp.ec('F', 'fia', 'separado(a)');
SELECT pg_temp.ok(NOT pg_temp.tem_cert('F'), 'separado(a): não pede certidão');
SELECT pg_temp.ec('F', 'fia', 'casado(a)');
SELECT pg_temp.ok(pg_temp.tem_cert('F') AND pg_temp.falta_cert('F') AND pg_temp.cert_partes('F'),
  'casado(a): pede a certidão e trava sem ela');
SELECT pg_temp.ok((SELECT (i->>'obrigatorio')::boolean FROM jsonb_array_elements(public.locacao_partes_json(pg_temp.loc('F'))) p,
    jsonb_array_elements(p->'itens') i WHERE i->>'item' = current_setting('t.cert')), 'casado(a): certidão obrigatória nas partes');
SELECT pg_temp.ok(public.locacao_contrato_faltando(pg_temp.loc('F')) @> ARRAY['nome do cônjuge do fiador', 'CPF do cônjuge do fiador'],
  'casado(a): dados do cônjuge do fiador continuam cobrados');
SELECT pg_temp.ec('F', 'fia', 'união estável');
SELECT pg_temp.ok(pg_temp.tem_cert('F') AND pg_temp.falta_cert('F'), 'união estável: pede a certidão');
SELECT pg_temp.anexa('F', current_setting('t.cert'));
SELECT pg_temp.ok(pg_temp.tem_cert('F') AND NOT pg_temp.falta_cert('F'), 'união estável + certidão anexada: não falta');
-- Já anexou e depois mudou para solteiro: o arquivo continua visível na lista, mas não trava.
SELECT pg_temp.ec('F', 'fia', 'solteiro(a)');
SELECT pg_temp.ok(pg_temp.tem_cert('F') AND NOT pg_temp.falta_cert('F'), 'certidão já anexada + solteiro: item fica visível, não trava');

-- 2) Corretor: upload e envio ---------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_documento_preparar(%L, %L, ''pdf'')', pg_temp.id('COM'),
    current_setting('t.cert'))) LIKE '22023%', 'fiador sem casamento: certidão fora da lista (upload recusado)');
SELECT pg_temp.ok(position('estado civil do fiador' IN coalesce(pg_temp.err(format('SELECT public.locacao_enviar_documentacao(%L)',
    pg_temp.id('COM'))), '')) > 0 OR position('Faltam' IN coalesce(pg_temp.err(format('SELECT public.locacao_enviar_documentacao(%L)',
    pg_temp.id('COM'))), '')) > 0, 'comercial com fiador: envio travado');
SELECT pg_temp.ok((public.locacao_detalhe(pg_temp.id('COM'))->'contrato'->'faltando') ? 'estado civil do fiador',
  'comercial com fiador PF: detalhe aponta "estado civil do fiador"');
SELECT pg_temp.ok(NOT ((public.locacao_detalhe(pg_temp.id('PJ'))->'contrato'->'faltando') ? 'estado civil do fiador'),
  'fiador PJ: não cobra estado civil');
SELECT pg_temp.ok(NOT ((public.locacao_detalhe(pg_temp.id('CAU'))->'contrato'->'faltando') ? 'estado civil do fiador'),
  'caução: não cobra estado civil do fiador');
SELECT pg_temp.ok(NOT ((public.locacao_detalhe(pg_temp.id('COM'))->'faltando') ? current_setting('t.cert')),
  'detalhe: certidão fora do que falta com estado civil vazio');
SELECT pg_temp.as_user(pg_temp.id('b1')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_detalhe(%L)', pg_temp.id('COM'))) LIKE '42501%',
  'outra imobiliária não vê a locação da A');
RESET ROLE;
-- Envio completo: fiador solteiro sem certidão passa da trava de documentos (ainda falta o resto dos dados).
SELECT pg_temp.ec('COM', 'fia', 'solteiro(a)');
SELECT pg_temp.ok(NOT (current_setting('t.cert') = ANY (public.locacao_docs_faltando(pg_temp.loc('COM'))))
  AND NOT ('estado civil do fiador' = ANY (public.locacao_contrato_faltando(pg_temp.loc('COM')))),
  'comercial, fiador solteiro: nem certidão nem estado civil travam');

-- 3) Link do fiador ---------------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT public.locacao_links_modo(pg_temp.id(k), 'cliente') FROM unnest(ARRAY['LNK', 'LNK2', 'LNKPJ']) k;
INSERT INTO toks SELECT k, public.locacao_links_emitir(pg_temp.id(k), 'fiador')->>'token' FROM unnest(ARRAY['LNK', 'LNK2', 'LNKPJ']) k;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok((SELECT (i->>'conjugal')::boolean FROM jsonb_array_elements(public.locacao_link_ler(pg_temp.t('LNK'), repeat('6', 64))->'itens') i
    WHERE i->>'item' = current_setting('t.cert'))
  AND NOT (SELECT bool_or((i->>'conjugal')::boolean) FROM jsonb_array_elements(public.locacao_link_ler(pg_temp.t('LNK'), repeat('6', 64))->'itens') i
    WHERE i->>'item' <> current_setting('t.cert')),
  'link: certidão marcada como "conjugal", demais itens não');
SELECT pg_temp.ok(public.locacao_link_enviar(pg_temp.t('LNK'), repeat('6', 64)) = '{"ok": false, "erro": "estado_civil"}'::jsonb,
  'link do fiador sem estado civil: não envia (erro estado_civil)');
SELECT pg_temp.ok((SELECT status FROM public.locacao_links WHERE locacao_id = pg_temp.id('LNK') AND parte = 'fiador') <> 'enviado'
  AND NOT EXISTS (SELECT 1 FROM public.locacao_contrato_dados WHERE locacao_id = pg_temp.id('LNK')),
  'link recusado: nada gravado (status e dados do contrato)');
SELECT pg_temp.ok((public.locacao_link_salvar(pg_temp.t('LNK'), repeat('6', 64), '{"fia_estado_civil":"solteiro(a)"}')->>'ok')::boolean,
  'link: fiador salva estado civil solteiro(a)');
SELECT pg_temp.ok((public.locacao_link_enviar(pg_temp.t('LNK'), repeat('6', 64))->>'ok')::boolean,
  'link: fiador solteiro sem certidão envia');
SELECT pg_temp.ok((SELECT valores->>'fia_estado_civil' FROM public.locacao_contrato_dados WHERE locacao_id = pg_temp.id('LNK')) = 'solteiro(a)'
  AND NOT pg_temp.falta_cert('LNK'), 'link enviado: estado civil chega aos dados; certidão não falta');
-- Estado civil já preenchido pelo corretor também vale para o link.
SELECT pg_temp.ec('LNK2', 'fia', 'casado(a)');
SELECT pg_temp.ok((public.locacao_link_enviar(pg_temp.t('LNK2'), repeat('6', 64))->>'ok')::boolean AND pg_temp.falta_cert('LNK2'),
  'link: estado civil já nos dados do contrato (casado) envia; certidão passa a faltar na Documentação');
SELECT pg_temp.ok((public.locacao_link_enviar(pg_temp.t('LNKPJ'), repeat('6', 64))->>'ok')::boolean,
  'link do fiador PJ: não exige estado civil');
RESET ROLE;

-- 4) Mesmo ID em duas locações + LOC no Consultar imóvel ---------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.ok((SELECT count(*) FROM jsonb_array_elements(public.locacao_lista()) x WHERE x->>'codigo' = 'TESTE-2E01-ID') = 2,
  'mesmo ID em 2 locações: as duas na lista, sem trava');
SELECT pg_temp.ok((SELECT count(DISTINCT x->>'numero') FROM jsonb_array_elements(public.locacao_lista()) x WHERE x->>'codigo' = 'TESTE-2E01-ID') = 2,
  'lista traz o número de cada uma (o LOC é montado na tela)');
SELECT pg_temp.ok((SELECT jsonb_array_length(c->'codigos') = 2 AND (c->>'processos_ativos')::int = 2
    AND (c->'codigos'->>0) ~ '^LOC-[0-9]{4,}$' AND (c->'codigos'->>0) < (c->'codigos'->>1)
    FROM jsonb_array_elements(public.locacao_consultar_imovel('TESTE-2E01')) c WHERE c->>'imovel_id' = 'TESTE-2E01-ID'),
  'Consultar imóvel: os 2 códigos LOC em ordem');
SELECT pg_temp.ok(NOT (SELECT bool_or(c ? 'candidato' OR c ? 'aluguel' OR c::text ~ 'cpf')
    FROM jsonb_array_elements(public.locacao_consultar_imovel('TESTE-2E01')) c), 'Consultar imóvel: sem dados pessoais nem valores');
SELECT pg_temp.as_user(pg_temp.id('b1')::text);
SELECT pg_temp.ok(public.locacao_consultar_imovel('TESTE-2E01') = '[]'::jsonb, 'Consultar imóvel: outra imobiliária não vê');
RESET ROLE;

SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
SELECT 'FALHA ' || msg FROM r WHERE NOT ok;
SELECT 'ok   ' || msg FROM r WHERE ok;
