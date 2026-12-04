-- Suíte da migration 20270211120000 (texto do contrato editável na tela; t_adc476cc, spec §8.1 item 29 — parte de
-- texto). Roda DENTRO de transação revertida (run-locacao-texto-contrato.sh), DEPOIS de locacao-minuta-seed.sql:
-- a locação L (Agência A, seguro-fiança residencial) está na etapa Minuta com documentos completos. Só dados fictícios.
-- Pessoas (homologação): c2 = corretor dono, ges = gestora, con = setor de contratos, b1 = pessoa da Agência B.
RESET ROLE;
CREATE TEMP TABLE mp(k text PRIMARY KEY, path text);
CREATE TEMP TABLE cnt(k text PRIMARY KEY, n bigint, h text);
GRANT ALL ON mp, cnt TO authenticated, service_role;
CREATE FUNCTION pg_temp.arquivo(_k text, _path text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO mp VALUES (_k, _path) ON CONFLICT (k) DO UPDATE SET path = EXCLUDED.path;
  INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES ('locacao-documentos', _path, NULL,
    jsonb_build_object('mimetype', 'application/pdf'));
  SELECT _path $$;
CREATE FUNCTION pg_temp.p(_k text) RETURNS text LANGUAGE sql AS $$ SELECT path FROM mp WHERE k = _k $$;
CREATE FUNCTION pg_temp.ev(_l uuid, _like text) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.locacao_eventos WHERE locacao_id = _l AND descricao LIKE _like) $$;
-- Documento válido do modelo `_chave`: parágrafos do modelo (campos [X] preenchidos com valor fictício, travados
-- intactos) + os blocos que o sistema preenche (qualificação, objeto, prazo, assinaturas).
CREATE FUNCTION pg_temp.doc(_chave text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  SELECT jsonb_build_object('v', 1, 'paragrafos', (
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('tipo', 'p', 'trava', CASE WHEN tr THEN true END,
             'trechos', jsonb_build_array(jsonb_build_object('t', t)))) ORDER BY o)
      FROM (SELECT o, coalesce(e->>'trava' = 'true', false) tr,
                   CASE WHEN e->>'trava' = 'true' THEN e->>'t' ELSE regexp_replace(e->>'t', '\[([A-Z_]+)\]', 'VALOR', 'g') END t
              FROM jsonb_array_elements((public.locacao_modelo_atual(pg_temp.id('orgA'), _chave)).paragrafos) WITH ORDINALITY x(e, o)
             WHERE e->>'t' !~ '^\[\[' AND (e->>'dest' IS NULL OR e->>'dest' = 'residencial') AND e->>'cond' IS NULL
            UNION ALL SELECT 1000 + n, false, t FROM unnest(ARRAY['LOCADORA: Locadora Teste, brasileira (fictícia).',
              'LOCATÁRIO: Locatário Teste, brasileiro (fictício).', 'OBJETO DA LOCAÇÃO: Rua Fictícia, 99 — Vagas: uma.',
              'PRAZO DA LOCAÇÃO: 30 meses.', 'Cidade Fictícia/XX, 1 de janeiro de 2027.', 'LOCADORA:', 'Locadora Teste',
              'LOCATÁRIO:', 'Locatário Teste']) WITH ORDINALITY y(t, n)) s)) $$;
-- Mesmo documento com o parágrafo `_i` (base 0) trocado por `_t`.
CREATE FUNCTION pg_temp.troca(_d jsonb, _i int, _t text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_set(_d, ARRAY['paragrafos', _i::text], jsonb_build_object('tipo', 'p', 'trechos',
    jsonb_build_array(jsonb_build_object('t', _t)))) $$;
CREATE FUNCTION pg_temp.i_trava(_d jsonb) RETURNS int LANGUAGE sql AS $$
  SELECT (n - 1)::int FROM jsonb_array_elements(_d->'paragrafos') WITH ORDINALITY x(e, n) WHERE e->>'trava' = 'true' ORDER BY n LIMIT 1 $$;
CREATE FUNCTION pg_temp.i_comum(_d jsonb) RETURNS int LANGUAGE sql AS $$
  SELECT (n - 1)::int FROM jsonb_array_elements(_d->'paragrafos') WITH ORDINALITY x(e, n) WHERE e->>'trava' IS NULL ORDER BY n LIMIT 1 $$;
CREATE FUNCTION pg_temp.conta(_k text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO cnt VALUES (_k || ':minutas', (SELECT count(*) FROM public.locacao_minutas), NULL),
    (_k || ':textos', (SELECT count(*) FROM public.locacao_minuta_textos), NULL),
    (_k || ':modelos', (SELECT count(*) FROM public.locacao_modelos),
      (SELECT md5(coalesce(string_agg(row(m.*)::text, ',' ORDER BY m.id), '')) FROM public.locacao_modelos m))
  ON CONFLICT (k) DO UPDATE SET n = EXCLUDED.n, h = EXCLUDED.h $$;
CREATE FUNCTION pg_temp.texto(_l uuid, _estado text) RETURNS public.locacao_minuta_textos LANGUAGE sql SECURITY DEFINER AS $$
  SELECT t FROM public.locacao_minuta_textos t WHERE t.locacao_id = _l AND t.estado = _estado ORDER BY t.criado_em DESC, t.versao DESC NULLS LAST LIMIT 1 $$;
CREATE FUNCTION pg_temp.n_textos(_l uuid, _estado text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.locacao_minuta_textos t WHERE t.locacao_id = _l AND t.estado = _estado $$;
CREATE FUNCTION pg_temp.minuta(_v int) RETURNS public.locacao_minutas LANGUAGE sql SECURITY DEFINER AS $$
  SELECT m FROM public.locacao_minutas m WHERE m.locacao_id = (SELECT v FROM ids WHERE k = 'L') AND m.versao = _v $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;
INSERT INTO public.locacao_montagem (locacao_id, organization_id, campos) VALUES (pg_temp.id('L'), pg_temp.id('orgA'), '{}')
  ON CONFLICT (locacao_id) DO NOTHING;
SELECT pg_temp.put('d', pg_temp.doc('seguro_porto'));
SELECT pg_temp.conta('antes');

-- 0) Estrutura e permissões ----------------------------------------------------------------------------------------
SELECT pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.locacao_minuta_textos'::regclass)
  AND NOT has_table_privilege('authenticated', 'public.locacao_minuta_textos', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.locacao_minuta_textos', 'SELECT'), 'tabela de textos com RLS e fechada ao navegador');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_texto_ler', 'locacao_texto_rascunho_salvar', 'locacao_texto_regerar', 'locacao_texto_guardar',
                     'locacao_minuta_registrar')
   AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
        OR NOT p.prosecdef OR NOT coalesce('search_path=""' = ANY (p.proconfig), false))),
  'RPCs de texto: só com login, SECURITY DEFINER e search_path vazio');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('locacao_texto_validar', 'locacao_texto_blocos_faltando', 'locacao_texto_marcadores',
                     'locacao_texto_trava_alterada', 'locacao_texto_modelo_ok', 'locacao_texto_paragrafos', 'locacao_texto_linhas')
   AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 'funções internas fechadas ao navegador');
SELECT pg_temp.ok((SELECT count(*) FROM pg_proc WHERE proname = 'locacao_minuta_registrar'
   AND pronamespace = 'public'::regnamespace) = 1, 'uma só locacao_minuta_registrar (com _texto_id)');
SELECT pg_temp.ok(pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'locacao_minutas_origem_check')) LIKE '%editada%',
  'origem da minuta aceita ''editada''');

-- 1) Papel, imobiliária, etapa e locação encerrada -----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('c2')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '42501%', 'corretor não edita o texto (42501)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_ler(%L)', pg_temp.id('L'))) LIKE '42501%',
  'corretor não lê o conteúdo do texto (42501)');
SELECT pg_temp.as_user(pg_temp.id('ges')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '42501%', 'gestora não edita o texto (42501)');
SELECT pg_temp.as_user(pg_temp.id('b1')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '42501%', 'outra imobiliária não edita (42501)');
RESET ROLE;
UPDATE public.locacoes SET etapa = 'assinatura' WHERE id = pg_temp.id('L');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('con')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '22023%etapa%', 'fora da etapa Minuta: recusado (22023)');
SELECT pg_temp.ok((public.locacao_texto_ler(pg_temp.id('L'))->>'pode_editar')::boolean = false,
  'fora da etapa Minuta: leitura diz somente leitura');
RESET ROLE;
UPDATE public.locacoes SET etapa = 'minuta', situacao = 'encerrada' WHERE id = pg_temp.id('L');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('con')::text);
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '22023%encerrada%', 'locação encerrada: recusado');
RESET ROLE;
UPDATE public.locacoes SET situacao = 'ativa' WHERE id = pg_temp.id('L');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('con')::text);

-- 2) Modelo da garantia atual e versão vigente ---------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''fiador'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '22023%não tem modelo%', 'modelo de outra garantia: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 7, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '22023%modelo de contrato mudou%', 'versão do modelo desatualizada: recusado');

-- 3) Lista branca do documento --------------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''abcdef12'', ''{}'')',
    pg_temp.id('L'), d)) LIKE '22023%', 'documento inválido recusado: ' || nome)
  FROM (VALUES
    ('tipo de nó fora da lista', '{"v":1,"paragrafos":[{"tipo":"imagem","trechos":[{"t":"x"}]}]}'::jsonb),
    ('HTML/script', '{"v":1,"paragrafos":[{"tipo":"p","trechos":[{"t":"<script>alert(1)</script>"}]}]}'),
    ('marca fora da lista', '{"v":1,"paragrafos":[{"tipo":"p","trechos":[{"t":"x","i":true}]}]}'),
    ('chave extra no documento', '{"v":1,"html":"<b>x</b>","paragrafos":[{"tipo":"p","trechos":[{"t":"x"}]}]}'),
    ('texto vazio', '{"v":1,"paragrafos":[]}'),
    ('parágrafo só com espaços', '{"v":1,"paragrafos":[{"tipo":"p","trechos":[{"t":"   "}]}]}'),
    ('parágrafo > 6.000 caracteres', jsonb_build_object('v', 1, 'paragrafos', jsonb_build_array(jsonb_build_object('tipo', 'p',
       'trechos', jsonb_build_array(jsonb_build_object('t', repeat('a', 6001))))))),
    ('mais de 400 parágrafos', jsonb_build_object('v', 1, 'paragrafos', (SELECT jsonb_agg('{"tipo":"p","trechos":[{"t":"x"}]}'::jsonb)
       FROM generate_series(1, 401))))) v(nome, d);

-- 4) Rascunho e bloqueio otimista ----------------------------------------------------------------------------------
SELECT pg_temp.ok((public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.j('d'), 0, 'seguro_porto', 0, 'aaaa1111',
    '{"aluguel":"2000"}')->>'revisao')::int = 1, 'rascunho criado (revisão 1)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_rascunho_salvar(%L, %L, 0, ''seguro_porto'', 0, ''aaaa1111'', ''{}'')',
    pg_temp.id('L'), pg_temp.j('d'))) LIKE '22023%Outra pessoa editou%', 'salvar com revisão antiga: "Outra pessoa editou" (aba B)');
SELECT pg_temp.ok((public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.troca(pg_temp.j('d'), pg_temp.i_comum(pg_temp.j('d')),
    'Cláusula 1º - Texto ajustado à mão (fictício).'), 1, 'seguro_porto', 0, 'bbbb2222', '{"aluguel":"9"}')->>'revisao')::int = 2,
  'salvar com a revisão certa: revisão 2');
SELECT pg_temp.ok((pg_temp.texto(pg_temp.id('L'), 'rascunho')).hash_dados = 'aaaa1111',
  'autosave não troca os dados-base do texto (a faixa de dados desatualizados continua valendo)');
SELECT pg_temp.ok(pg_temp.n_textos(pg_temp.id('L'), 'rascunho') = 1, 'um rascunho por locação');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_texto_ler(pg_temp.id('L'))->'versoes') = 0
  AND (public.locacao_texto_ler(pg_temp.id('L'))->'rascunho'->>'revisao')::int = 2, 'leitura: rascunho com revisão, nenhuma versão guardada');

-- 5) Guardar como minuta: conferências -----------------------------------------------------------------------------
SELECT pg_temp.arquivo('g1', public.locacao_minuta_preparar(pg_temp.id('L'), 'pdf')->>'path');
-- Sem o bloco do locador (qualificação) e com campo pendente.
SELECT public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.troca(pg_temp.troca(pg_temp.j('d'),
    jsonb_array_length(pg_temp.j('d')->'paragrafos') - 9, 'Texto qualquer no lugar do locador.'),
    pg_temp.i_comum(pg_temp.j('d')), 'Cláusula 1º - Valor {{aluguel}} a definir.'), 2, 'seguro_porto', 0, 'aaaa1111', '{}');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_guardar(%L, 3, %L, ''c.pdf'', ''aaaa1111'', ''{}'')',
    pg_temp.id('L'), pg_temp.p('g1'))) LIKE '22023%Faltam blocos obrigatórios%locador%', 'falta bloco obrigatório: recusa com a lista');
SELECT public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.troca(pg_temp.j('d'), pg_temp.i_comum(pg_temp.j('d')),
    'Cláusula 1º - Valor {{aluguel}} a definir.'), 3, 'seguro_porto', 0, 'aaaa1111', '{}');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_guardar(%L, 4, %L, ''c.pdf'', ''aaaa1111'', ''{}'')',
    pg_temp.id('L'), pg_temp.p('g1'))) LIKE '22023%Campos sem preencher: {{aluguel}}%', 'campo {{...}} pendente: recusa com a lista');
-- Cláusula travada (texto da seguradora) alterada.
SELECT pg_temp.ok((public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.troca(pg_temp.j('d'), pg_temp.i_trava(pg_temp.j('d')),
    'Texto da seguradora mudado (fictício).'), 4, 'seguro_porto', 0, 'aaaa1111', '{}')->>'campos_travados_alterados')::boolean,
  'edição de cláusula travada marca campos_travados_alterados');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_guardar(%L, 5, %L, ''c.pdf'', ''aaaa1111'', ''{}'')',
    pg_temp.id('L'), pg_temp.p('g1'))) LIKE '22023%Cláusula travada%confirme%', 'cláusula travada sem confirmação: recusado');
-- Dados mudaram depois da edição.
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_guardar(%L, 5, %L, ''c.pdf'', ''cccc3333'', ''{}'', true)',
    pg_temp.id('L'), pg_temp.p('g1'))) LIKE '22023%Conferi%', 'dados mudaram: exige "Conferi"');
-- A origem 'editada' não pode ser registrada direto (só pela RPC de texto).
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_minuta_registrar(%L, %L, ''c.pdf'', ''editada'', ''seguro_porto'', 0, %L)',
    pg_temp.id('L'), pg_temp.p('g1'), (pg_temp.texto(pg_temp.id('L'), 'rascunho')).id)) LIKE '22023%Origem inválida%',
  'minuta "editada" registrada por fora da RPC de texto: recusado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_texto_guardar(%L, 1, %L, ''c.pdf'', ''aaaa1111'', ''{}'', true)',
    pg_temp.id('L'), pg_temp.p('g1'))) LIKE '22023%Outra pessoa editou%', 'guardar com revisão antiga: recusado');
SELECT pg_temp.conta('meio');
SELECT pg_temp.ok((public.locacao_texto_guardar(pg_temp.id('L'), 5, pg_temp.p('g1'), 'contrato.pdf', 'cccc3333',
    '{"aluguel":"3000"}', true, true)->>'versao')::int = 1, 'guardado com confirmação + "Conferi": minuta v1');
SELECT pg_temp.ok((pg_temp.minuta(1)).origem = 'editada' AND (pg_temp.minuta(1)).texto_id IS NOT NULL
  AND (pg_temp.minuta(1)).modelo_chave = 'seguro_porto' AND (pg_temp.minuta(1)).modelo_versao = 0,
  'minuta com origem ''editada'', modelo/versão e o texto que a gerou');
SELECT pg_temp.ok((pg_temp.texto(pg_temp.id('L'), 'guardado')).versao = 1
  AND (pg_temp.texto(pg_temp.id('L'), 'guardado')).campos_travados_alterados
  AND (pg_temp.texto(pg_temp.id('L'), 'guardado')).hash_dados = 'cccc3333'
  AND pg_temp.n_textos(pg_temp.id('L'), 'rascunho') = 0, 'texto vira a versão guardada v1 (selo de cláusula travada, dados conferidos)');
SELECT pg_temp.ok(pg_temp.ev(pg_temp.id('L'), 'Texto do contrato editado (v1)')
  AND pg_temp.ev(pg_temp.id('L'), 'Cláusula travada alterada no texto do contrato (v1)')
  AND pg_temp.ev(pg_temp.id('L'), 'Minuta v1 com texto editado na tela%'), 'histórico: texto editado, cláusula travada e minuta v1');
SELECT pg_temp.ok(public.locacao_detalhe(pg_temp.id('L'))->'minutas'->0->>'origem' = 'editada', 'detalhe da locação mostra a origem editada');

-- 6) Voltar à versão gerada não apaga o histórico; rascunho de outro modelo vira arquivado ---------------------------
SELECT public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.j('d'), 0, 'seguro_porto', 0, 'cccc3333', '{}');
SELECT pg_temp.ok((public.locacao_texto_regerar(pg_temp.id('L'), pg_temp.j('d'), 1, 'seguro_porto', 0, 'dddd4444', '{}')->>'revisao')::int = 1,
  'voltar à versão gerada: rascunho novo');
SELECT pg_temp.ok(pg_temp.n_textos(pg_temp.id('L'), 'guardado') = 1 AND pg_temp.n_textos(pg_temp.id('L'), 'arquivado') = 1
  AND (pg_temp.texto(pg_temp.id('L'), 'rascunho')).origem = 'gerado'
  AND pg_temp.ev(pg_temp.id('L'), 'Texto do contrato: voltou à versão gerada%'), 'versão guardada continua; edição anterior arquivada');
RESET ROLE;
UPDATE public.locacao_minuta_textos SET modelo_chave = 'seguro_pottencial' WHERE locacao_id = pg_temp.id('L') AND estado = 'rascunho';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(pg_temp.id('con')::text);
SELECT pg_temp.ok((public.locacao_texto_rascunho_salvar(pg_temp.id('L'), pg_temp.j('d'), 0, 'seguro_porto', 0, 'eeee5555', '{}')->>'revisao')::int = 1,
  'rascunho de outro modelo (garantia trocada) não bloqueia: editor parte do modelo atual');
SELECT pg_temp.ok(pg_temp.n_textos(pg_temp.id('L'), 'arquivado') = 2 AND pg_temp.n_textos(pg_temp.id('L'), 'rascunho') = 1,
  'rascunho do outro modelo ficou arquivado (não apagado)');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_texto_ler(pg_temp.id('L'))->'versoes') = 3
  AND public.locacao_texto_ler(pg_temp.id('L'), (pg_temp.texto(pg_temp.id('L'), 'guardado')).id)->'texto'->>'versao' = '1',
  'histórico lista guardada + arquivadas; abrir a v1 devolve o conteúdo');

-- 7) Regressão: anexar e gerar continuam iguais ---------------------------------------------------------------------
SELECT pg_temp.arquivo('a1', public.locacao_minuta_preparar(pg_temp.id('L'), 'pdf')->>'path');
SELECT pg_temp.ok((public.locacao_minuta_registrar(pg_temp.id('L'), pg_temp.p('a1'), 'a.pdf', 'anexo')->>'versao')::int = 2,
  'anexo manual continua funcionando (chamada antiga, 4 parâmetros)');
SELECT pg_temp.arquivo('g2', public.locacao_minuta_preparar(pg_temp.id('L'), 'pdf')->>'path');
SELECT pg_temp.ok((public.locacao_minuta_registrar(pg_temp.id('L'), pg_temp.p('g2'), 'g.pdf', 'gerada', 'seguro_porto', 0)->>'versao')::int = 3
  AND (pg_temp.minuta(3)).texto_id IS NULL, '"Gerar e guardar" sem editor continua igual (origem gerada, sem texto)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_minuta_registrar(%L, %L, ''a.pdf'', ''anexo'', NULL, NULL, %L)',
    pg_temp.id('L'), pg_temp.p('a1'), gen_random_uuid())) LIKE '22023%Origem inválida%', 'anexo não aceita texto_id');

-- 8) Nada apagado e o modelo não muda ------------------------------------------------------------------------------
RESET ROLE;
SELECT pg_temp.conta('depois');
SELECT pg_temp.ok((SELECT n FROM cnt WHERE k = 'depois:minutas') = (SELECT n FROM cnt WHERE k = 'antes:minutas') + 3,
  'minutas: só acrescentou (3 novas), nenhuma apagada');
SELECT pg_temp.ok((SELECT n FROM cnt WHERE k = 'depois:textos') >= (SELECT n FROM cnt WHERE k = 'meio:textos'),
  'textos: nenhum apagado');
SELECT pg_temp.ok((SELECT (n, h) FROM cnt WHERE k = 'depois:modelos') = (SELECT (n, h) FROM cnt WHERE k = 'antes:modelos'),
  'editar o texto não escreve no modelo (locacao_modelos idêntico)');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
