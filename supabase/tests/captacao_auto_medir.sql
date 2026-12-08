-- Suíte da F1 "medir" (SPEC t_29c5d321 seção 12, T4–T14; cartão t_5e4d5f24; decisão B de Denis 08/12: só a–d
-- bloqueiam, o resto aprova com selo). HOMOLOGAÇÃO, transação DESFEITA pelo runner run-captacao-auto-medir.sh.
-- Pré-requisito: captacao_fim_aprovacao_base.sql (pessoas e helpers fictícios do PR3b) e a migration aplicada.
-- Dados 100% fictícios. Os CPFs são de teste (dígitos válidos, sem pessoa real).
CREATE OR REPLACE FUNCTION pg_temp.ok(_nome text, _ok boolean, _info text DEFAULT NULL) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO _t (nome, ok, info) VALUES (_nome, coalesce(_ok, false), _info) $c$;
-- Pessoas extras: PM = plataforma (MAX), LA = só papel locação na A, TL = team_leader da A (time do corretor CL).
INSERT INTO _ids VALUES ('PM', 'a3b00000-0000-4000-8000-0000000000c1'), ('LA', 'a3b00000-0000-4000-8000-0000000000c2'),
  ('TL', 'a3b00000-0000-4000-8000-0000000000c3'), ('TTL', 'a3b00000-0000-4000-8000-0000000000c4'),
  ('CL', 'a3b00000-0000-4000-8000-0000000000c5')
  ON CONFLICT (k) DO NOTHING;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(ARRAY['PM','LA','TL','CL']) k;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'auto-medir-' || lower(k) || '@exemplo.test', true, pg_temp.id('A')
    FROM unnest(ARRAY['PM','LA','TL','CL']) k;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT pg_temp.id('A'), pg_temp.id(k), true FROM unnest(ARRAY['PM','LA','TL','CL']) k;
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.id('PM'), 'super_admin', pg_temp.id('A')), (pg_temp.id('LA'), 'locacao', pg_temp.id('A')),
  (pg_temp.id('TL'), 'team_leader', pg_temp.id('A')), (pg_temp.id('CL'), 'corretor', pg_temp.id('A'));
INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.id('PM'));
-- TL lidera o time do corretor CL (is_lead_of(TL, CL) = true; de CA/CX = false). membro_id é único: CL é novo.
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
  (pg_temp.id('TTL'), pg_temp.id('TL'), 'Equipe Ficticia TL', pg_temp.id('A'));
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (pg_temp.id('CL'), pg_temp.id('TTL'), pg_temp.id('A'));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE _r (k text PRIMARY KEY, v jsonb);
-- Ação e checagem em COMANDOS separados: a subconsulta de um comando não vê o que uma função do mesmo comando gravou.
CREATE TEMP TABLE _e (k text PRIMARY KEY, e text);
CREATE OR REPLACE FUNCTION pg_temp.acao(_k text, _e text) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO _e (k, e) VALUES (_k, _e) $c$;
CREATE OR REPLACE FUNCTION pg_temp.e(_k text) RETURNS text LANGUAGE sql AS $c$ SELECT e FROM _e WHERE k = _k $c$;
GRANT ALL ON _r TO authenticated, service_role;
-- Resultado (jsonb) de uma expressão SQL executada como a pessoa _k; erro vira {"erro": mensagem}.
CREATE OR REPLACE FUNCTION pg_temp.v(_k text, _expr text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _e text; _tag text := md5(random()::text);
BEGIN
  _e := pg_temp.faz(_k, format('INSERT INTO _r (k, v) SELECT %L, to_jsonb((%s))', _tag, _expr));
  IF _e IS NOT NULL THEN RETURN jsonb_build_object('erro', _e); END IF;
  RETURN (SELECT v FROM _r WHERE k = _tag);
END $c$;
-- Mesma coisa como service_role (o servidor).
CREATE OR REPLACE FUNCTION pg_temp.servico(_sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN SET LOCAL ROLE service_role; EXECUTE _sql; RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLERRM; END;
  RESET ROLE;
  RETURN _r;
END $c$;
-- Mesma coisa como anon (sem login nenhum).
CREATE OR REPLACE FUNCTION pg_temp.anon(_sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN SET LOCAL ROLE anon; EXECUTE _sql; RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLERRM; END;
  RESET ROLE;
  RETURN _r;
END $c$;
CREATE OR REPLACE FUNCTION pg_temp.doc_id(_nome text) RETURNS uuid LANGUAGE sql AS $c$
  SELECT id FROM public.exclusive_documents WHERE capture_id = pg_temp.cap(_nome) AND kind = 'assinado' $c$;
CREATE OR REPLACE FUNCTION pg_temp.doc_path(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT storage_path FROM public.exclusive_documents WHERE capture_id = pg_temp.cap(_nome) AND kind = 'assinado' $c$;
-- Leitura "tudo certo" (PDF lido, data do registro h-10, prazo 180, comissão 6, CPF e endereço iguais ao cadastro) + ajustes.
CREATE OR REPLACE FUNCTION pg_temp.leitura_base(_nome text) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT jsonb_build_object('arquivo_sha256', md5('arq-' || _nome) || md5('arq2-' || _nome),
    'data_corpo', pg_temp.h(10), 'data_registro', pg_temp.h(10), 'data_base', pg_temp.h(10), 'data_fonte', 'registro',
    'pdf_lido', true, 'registro_lido', true, 'rodadas', 1, 'envelope_incompleto', false, 'data_manuscrita', false,
    'eh_contrato', true, 'legivel', true, 'assinatura_proprietario', true, 'prazo_dias', 180, 'comissao', '6',
    'proprietarios', jsonb_build_array(jsonb_build_object('cpf', '111.444.777-35', 'nome', 'Proprietario Ficticio')),
    'endereco', 'Rua Ficticia Pr3b ' || _nome) $c$;
CREATE OR REPLACE FUNCTION pg_temp.grava(_nome text, _ajuste jsonb DEFAULT '{}'::jsonb) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.servico(format('SELECT public.exclusive_auto_gravar_leitura(%L, %L, %L, %L)',
    pg_temp.cap(_nome), pg_temp.doc_id(_nome), pg_temp.doc_path(_nome), pg_temp.leitura_base(_nome) || _ajuste)) $c$;
-- Par (CPF, nome) de teste como o banco guarda.
CREATE OR REPLACE FUNCTION pg_temp.pj(_cpf text, _nome text) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT jsonb_strip_nulls(jsonb_build_object('cpf', _cpf, 'nome', _nome)) $c$;
-- Captação manual em rascunho do corretor _captor, com cadastro completo e contrato assinado anexado.
CREATE OR REPLACE FUNCTION pg_temp.manual(_nome text, _captor text DEFAULT 'CA', _form jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql AS $c$
DECLARE _id uuid;
BEGIN
  _id := pg_temp.nova(_nome, 'A', _captor, 'rascunho', true, NULL, jsonb_build_object(
    'imovel', jsonb_build_object('endereco', 'Rua Ficticia Pr3b ' || _nome, 'municipio', 'Cidade Ficticia'),
    'proprietario_1', jsonb_build_object('nome_completo', 'Proprietario Ficticio', 'cpf', '111.444.777-35'),
    'condicoes', jsonb_build_object('prazo_dias_numero', '180', 'comissao_percentual_numero', '6'),
    'data_assinatura', pg_temp.h(10)::text) || _form);
  PERFORM pg_temp.doc(_nome, 'assinado', pg_temp.h(9));
  RETURN _id;
END $c$;
CREATE OR REPLACE FUNCTION pg_temp.av(_nome text, _quem text DEFAULT 'CA') RETURNS jsonb LANGUAGE sql AS $c$
  SELECT pg_temp.v(_quem, format('public.exclusive_auto_avaliar(%L)', pg_temp.cap(_nome))) $c$;
CREATE OR REPLACE FUNCTION pg_temp.arr(_j jsonb, _k text) RETURNS text LANGUAGE sql AS $c$
  SELECT coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_array_elements_text(_j->_k) x), '') $c$;

-- ============ T10 gravar_leitura: só o servidor ============
SELECT pg_temp.manual('OK');
SELECT pg_temp.ok('T10 gravar_leitura como service_role (servidor) grava', pg_temp.grava('OK') IS NULL,
  coalesce(pg_temp.grava('OK'), 'ok'));
SELECT pg_temp.ok('T10 negativo: ' || k || ' (authenticated) nao grava leitura', e LIKE '%permission denied%', e)
  FROM (SELECT k, pg_temp.faz(k, format('SELECT public.exclusive_auto_gravar_leitura(%L, %L, %L, %L)', pg_temp.cap('OK'),
    pg_temp.doc_id('OK'), pg_temp.doc_path('OK'), pg_temp.leitura_base('OK'))) e FROM unnest(ARRAY['CA','GA','AA','PM']) k) s;
SELECT pg_temp.ok('T10 leitura guarda so md5 de CPF/nome/endereco (nenhum texto do contrato)',
  l.proprietario_md5 = ARRAY[md5('11144477735') || '|' || md5(public.exclusive_auto_norm_nome('Proprietario Ficticio'))]
  AND l::text NOT LIKE '%11144477735%' AND l::text NOT ILIKE '%Proprietario Ficticio%'
  AND l.endereco_md5 = md5(public.exclusive_norm_address('Rua Ficticia Pr3b OK'))
  AND l.data_base = pg_temp.h(10) AND l.data_fonte = 'registro' AND l.pdf_lido IS TRUE, l.data_fonte)
  FROM public.exclusive_auto_leitura l WHERE l.capture_id = pg_temp.cap('OK');
SELECT pg_temp.acao('t10', pg_temp.grava('OK', jsonb_build_object('data_base', pg_temp.h(3))));
SELECT pg_temp.ok('T10 data_base incoerente com a fonte e descartada (servidor nao aceita data solta)',
  pg_temp.e('t10') IS NULL
  AND (SELECT data_base IS NULL AND data_fonte IS NULL FROM public.exclusive_auto_leitura WHERE capture_id = pg_temp.cap('OK')));
-- Coerência da fonte 'corpo' (regra de Denis 08/12: corpo SÓ para papel/foto = ausência confirmada de registro):
SELECT pg_temp.acao('t10b', pg_temp.grava('OK', jsonb_build_object('data_corpo', pg_temp.h(3), 'data_registro', null,
  'data_base', pg_temp.h(3), 'data_fonte', 'corpo', 'registro_lido', true, 'pdf_lido', true)));
SELECT pg_temp.ok('T10 fonte corpo com registro PRESENTE e descartada (incompleto nao e papel)',
  pg_temp.e('t10b') IS NULL
  AND (SELECT data_base IS NULL AND data_fonte IS NULL FROM public.exclusive_auto_leitura WHERE capture_id = pg_temp.cap('OK')));
SELECT pg_temp.acao('t10c', pg_temp.grava('OK', jsonb_build_object('data_corpo', pg_temp.h(3), 'data_registro', null,
  'data_base', pg_temp.h(3), 'data_fonte', 'corpo', 'registro_lido', false, 'pdf_lido', false)));
SELECT pg_temp.ok('T10 fonte corpo com FALHA de leitura do PDF e descartada (falha nao e papel)',
  pg_temp.e('t10c') IS NULL
  AND (SELECT data_base IS NULL AND data_fonte IS NULL AND pdf_lido IS FALSE
       FROM public.exclusive_auto_leitura WHERE capture_id = pg_temp.cap('OK')));
SELECT pg_temp.acao('t10d', pg_temp.grava('OK', jsonb_build_object('data_corpo', pg_temp.h(3), 'data_registro', null,
  'data_base', pg_temp.h(3), 'data_fonte', 'corpo', 'registro_lido', false, 'pdf_lido', true)));
SELECT pg_temp.ok('T10 fonte corpo com ausencia CONFIRMADA de registro (papel/foto) e aceita',
  pg_temp.e('t10d') IS NULL
  AND (SELECT data_base = pg_temp.h(3) AND data_fonte = 'corpo' FROM public.exclusive_auto_leitura
       WHERE capture_id = pg_temp.cap('OK')));
SELECT pg_temp.grava('OK');
SELECT pg_temp.acao('t10e', pg_temp.servico(format('SELECT public.exclusive_auto_gravar_leitura(%L, %L, %L, %L)',
  pg_temp.cap('OK'), pg_temp.doc_id('OK'), pg_temp.doc_path('OK') || '-trocado', pg_temp.leitura_base('OK')
  || jsonb_build_object('data_base', pg_temp.h(3), 'data_registro', pg_temp.h(3)))));
SELECT pg_temp.ok('T10 documento substituido no meio da leitura (caminho diferente no mesmo ID): recusa, leitura atual intacta',
  pg_temp.e('t10e') = 'Documento substituído'
  AND (SELECT data_base = pg_temp.h(10) FROM public.exclusive_auto_leitura WHERE capture_id = pg_temp.cap('OK')),
  pg_temp.e('t10e'));
SELECT pg_temp.acao('t10f', pg_temp.servico(format('SELECT public.exclusive_auto_gravar_leitura(%L, %L, NULL, %L)',
  pg_temp.cap('OK'), pg_temp.doc_id('OK'), pg_temp.leitura_base('OK'))));
SELECT pg_temp.ok('T10 gravacao sem o caminho original: recusa', pg_temp.e('t10f') = 'Documento substituído', pg_temp.e('t10f'));

-- ============ T4 avaliador: tudo certo e um caso por trava ============
SELECT pg_temp.ok('T4 tudo certo -> destino auto, sem nenhuma trava',
  j->>'destino' = 'auto' AND pg_temp.arr(j, 'bloqueios') || pg_temp.arr(j, 'avisos') || pg_temp.arr(j, 'motivos_gestor') = ''
  AND j->>'data_base' = pg_temp.h(10)::text, j::text) FROM (SELECT pg_temp.av('OK') j) s;
SELECT pg_temp.ok('T12 avaliador nao expoe hash do arquivo nem md5 de CPF',
  NOT (j ? 'arquivo_sha256') AND j::text NOT LIKE '%' || md5('11144477735') || '%', 'ok') FROM (SELECT pg_temp.av('OK') j) s;
-- casos: nome, ajuste da leitura, campo, código esperado, destino esperado
CREATE TEMP TABLE _casos (nome text, ajuste jsonb, campo text, codigo text, destino text);
INSERT INTO _casos VALUES
  ('Ta', jsonb_build_object('data_corpo', null, 'data_registro', null, 'data_base', null, 'data_fonte', null), 'bloqueios', 'a', 'bloqueado'),
  ('Tb', jsonb_build_object('prazo_dias', null), 'bloqueios', 'b', 'bloqueado'),
  ('Tc', jsonb_build_object('data_corpo', pg_temp.h(400), 'data_registro', pg_temp.h(400), 'data_base', pg_temp.h(400)), 'bloqueios', 'c', 'bloqueado'),
  ('Td1', jsonb_build_object('legivel', false), 'bloqueios', 'd', 'bloqueado'),
  ('Td2', jsonb_build_object('eh_contrato', false), 'bloqueios', 'd', 'bloqueado'),
  ('Te', jsonb_build_object('proprietarios', jsonb_build_array(pg_temp.pj('529.982.247-25', 'Proprietario Ficticio'))), 'avisos', 'e', 'selo'),
  ('Te2', jsonb_build_object('proprietarios', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Outra Pessoa Ficticia'))), 'avisos', 'e', 'selo'),
  ('Te3', jsonb_build_object('proprietarios', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Proprietario Ficticio'), pg_temp.pj('529.982.247-25', 'Segunda Pessoa Ficticia'))), 'avisos', 'e', 'selo'),
  ('Te4', jsonb_build_object('proprietarios', jsonb_build_array(pg_temp.pj(NULL, 'Outra Pessoa Ficticia'))), 'avisos', 'e', 'selo'),
  ('Te5', jsonb_build_object('proprietarios', jsonb_build_array(pg_temp.pj(NULL, 'Proprietario Ficticio'))), 'avisos', '', 'auto'),
  ('Te6', jsonb_build_object('proprietarios', jsonb_build_array(pg_temp.pj('111.444.777-35', NULL))), 'avisos', '', 'auto'),
  ('Te7', jsonb_build_object('proprietarios', '[]'::jsonb), 'avisos', '', 'auto'),
  ('Ta3', jsonb_build_object('pdf_lido', false, 'registro_lido', false, 'data_registro', null, 'data_base', null, 'data_fonte', null), 'bloqueios', 'a', 'bloqueado'),
  ('Ta4', jsonb_build_object('pdf_lido', true, 'registro_lido', false, 'data_registro', null, 'data_base', pg_temp.h(10), 'data_fonte', 'corpo'), 'bloqueios', '', 'auto'),
  ('Tf', jsonb_build_object('endereco', 'Avenida Outra Ficticia 999'), 'avisos', 'f', 'selo'),
  ('Tg', jsonb_build_object('assinatura_proprietario', false), 'avisos', 'g', 'selo'),
  ('TG1', jsonb_build_object('data_corpo', (pg_temp.h(10) - 365)), 'motivos_gestor', 'G1', 'selo'),
  ('TG2', jsonb_build_object('envelope_incompleto', true), 'motivos_gestor', 'G2', 'selo'),
  ('TG3', jsonb_build_object('rodadas', 2), 'motivos_gestor', 'G3', 'selo'),
  ('TG4', jsonb_build_object('data_registro', null, 'registro_lido', false, 'data_fonte', 'corpo', 'data_manuscrita', true), 'motivos_gestor', 'G4', 'selo');
-- Tb: o cadastro também sem prazo (senão o prazo do formulário cobre a leitura).
SELECT pg_temp.manual(nome, 'CA', CASE WHEN nome = 'Tb' THEN '{"condicoes": {"comissao_percentual_numero": "6"}}'::jsonb ELSE '{}'::jsonb END),
       pg_temp.grava(nome, ajuste) FROM _casos;
SELECT pg_temp.ok('T4 trava ' || c.codigo || ' (' || c.nome || ') -> ' || c.destino,
  pg_temp.arr(j, c.campo) = c.codigo AND j->>'destino' = c.destino
  AND pg_temp.arr(j, 'bloqueios') || pg_temp.arr(j, 'avisos') || pg_temp.arr(j, 'motivos_gestor') = c.codigo, j::text)
  FROM _casos c, LATERAL (SELECT pg_temp.av(c.nome) j) s ORDER BY c.nome;
-- Trava e por PAR com 2 proprietários no cadastro (P1 = CPF1+Nome1, P2 = CPF2+Nome2).
CREATE TEMP TABLE _pares (nome text, props jsonb, form jsonb, esperado text);
INSERT INTO _pares VALUES
  ('Tp_certo', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Proprietario Ficticio'), pg_temp.pj('529.982.247-25', 'Segunda Pessoa Ficticia')), NULL, ''),
  ('Tp_ordem', jsonb_build_array(pg_temp.pj('529.982.247-25', 'Segunda Pessoa Ficticia'), pg_temp.pj('111.444.777-35', 'Proprietario Ficticio')), NULL, ''),
  ('Tp_trocado', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Segunda Pessoa Ficticia'), pg_temp.pj('529.982.247-25', 'Proprietario Ficticio')), NULL, 'e'),
  ('Tp_um_trocado', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Proprietario Ficticio'), pg_temp.pj('529.982.247-25', 'Proprietario Ficticio')), NULL, 'e'),
  ('Tp_so_um', jsonb_build_array(pg_temp.pj('529.982.247-25', 'Segunda Pessoa Ficticia')), NULL, ''),
  ('Tp_cpf_lido_ausente', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Proprietario Ficticio'), pg_temp.pj(NULL, 'Segunda Pessoa Ficticia')), NULL, ''),
  ('Tp_cad_sem_cpf2', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Proprietario Ficticio'), pg_temp.pj(NULL, 'Segunda Pessoa Ficticia')),
     jsonb_build_object('proprietario_2', jsonb_build_object('nome_completo', 'Segunda Pessoa Ficticia')), ''),
  ('Tp_cad_sem_cpf2_lido', jsonb_build_array(pg_temp.pj('111.444.777-35', 'Proprietario Ficticio'), pg_temp.pj('529.982.247-25', 'Segunda Pessoa Ficticia')),
     jsonb_build_object('proprietario_2', jsonb_build_object('nome_completo', 'Segunda Pessoa Ficticia')), 'e');
SELECT pg_temp.manual(nome, 'CA', jsonb_build_object('proprietario_2', coalesce(form->'proprietario_2',
         jsonb_build_object('nome_completo', 'Segunda Pessoa Ficticia', 'cpf', '529.982.247-25')))),
       pg_temp.grava(nome, jsonb_build_object('proprietarios', props)) FROM _pares;
SELECT pg_temp.ok('T4 trava e por par (' || p.nome || ') -> ' || CASE WHEN p.esperado = 'e' THEN 'e/selo' ELSE 'sem aviso/auto' END,
  pg_temp.arr(j, 'avisos') = p.esperado AND j->>'destino' = CASE WHEN p.esperado = 'e' THEN 'selo' ELSE 'auto' END, j::text)
  FROM _pares p, LATERAL (SELECT pg_temp.av(p.nome) j) s ORDER BY p.nome;
SELECT pg_temp.ok('T4 trava e: leitura guarda 1 par por proprietario, sem CPF/nome em claro',
  (SELECT cardinality(proprietario_md5) = 2 AND l::text NOT LIKE '%529982247%' AND l::text NOT ILIKE '%Segunda Pessoa%'
     FROM public.exclusive_auto_leitura l WHERE capture_id = pg_temp.cap('Tp_trocado')));

-- Registro PRESENTE sem data confiável (envelope com data limite) + data no corpo: SEM data base (trava a) e o
-- G2 é preservado (motivo de revisão do gestor). O corpo não vira data base — não é papel/foto.
SELECT pg_temp.manual('Ta2'), pg_temp.grava('Ta2', jsonb_build_object('data_registro', null, 'data_base', null,
  'data_fonte', null, 'registro_lido', true, 'pdf_lido', true, 'envelope_incompleto', true));
SELECT pg_temp.ok('T4 registro incompleto (data limite) com data no corpo -> trava a + G2 preservado (bloqueado)',
  pg_temp.arr(j, 'bloqueios') = 'a' AND pg_temp.arr(j, 'motivos_gestor') = 'G2' AND j->>'destino' = 'bloqueado'
  AND (j->>'tem_leitura')::boolean, j::text) FROM (SELECT pg_temp.av('Ta2') j) s;
-- h: outra captação ATIVA do mesmo imóvel com OUTRO corretor; mesmo corretor só informa.
SELECT pg_temp.manual('Th'), pg_temp.grava('Th');
SELECT pg_temp.nova('Th-outra', 'A', 'CX', 'aprovada', false, pg_temp.h(20), jsonb_build_object('imovel',
  jsonb_build_object('endereco', 'Rua Ficticia Pr3b Th', 'municipio', 'Cidade Ficticia'),
  'condicoes', jsonb_build_object('prazo_dias_numero', '180')));
SELECT pg_temp.ok('T4 trava h: mesmo imovel ativo com outro corretor -> selo', pg_temp.arr(j, 'avisos') = 'h'
  AND j->>'destino' = 'selo', j::text) FROM (SELECT pg_temp.av('Th') j) s;
SELECT pg_temp.manual('Th2'), pg_temp.grava('Th2');
SELECT pg_temp.nova('Th2-minha', 'A', 'CA', 'aprovada', false, pg_temp.h(20), jsonb_build_object('imovel',
  jsonb_build_object('endereco', 'Rua Ficticia Pr3b Th2', 'municipio', 'Cidade Ficticia'),
  'condicoes', jsonb_build_object('prazo_dias_numero', '180')));
SELECT pg_temp.ok('T4 h do MESMO corretor so informa (pergunta 6) -> auto', pg_temp.arr(j, 'avisos') = ''
  AND pg_temp.arr(j, 'informativos') = 'h_mesmo_corretor' AND j->>'destino' = 'auto', j::text) FROM (SELECT pg_temp.av('Th2') j) s;
SELECT pg_temp.manual('Th3'), pg_temp.grava('Th3');
SELECT pg_temp.nova('Th3-vencida', 'A', 'CX', 'aprovada', false, pg_temp.h(400), jsonb_build_object('imovel',
  jsonb_build_object('endereco', 'Rua Ficticia Pr3b Th3', 'municipio', 'Cidade Ficticia'),
  'condicoes', jsonb_build_object('prazo_dias_numero', '180')));
SELECT pg_temp.ok('T4 h: captacao do outro corretor ja VENCIDA nao conta -> auto', j->>'destino' = 'auto', j::text)
  FROM (SELECT pg_temp.av('Th3') j) s;
-- G5: o mesmo arquivo (sha-256) em outra captação da imobiliária.
SELECT pg_temp.manual('TG5'), pg_temp.grava('TG5', jsonb_build_object('arquivo_sha256', md5('arq-OK') || md5('arq2-OK')));
SELECT pg_temp.ok('T4 G5 mesmo arquivo em outra captacao -> selo', pg_temp.arr(j, 'motivos_gestor') = 'G5'
  AND j->>'destino' = 'selo', j::text) FROM (SELECT pg_temp.av('TG5') j) s;
-- G6 ("A data está errada") e G7 (data digitada): F2 grava pelas RPCs da tela; aqui o avaliador já reconhece.
SELECT pg_temp.manual('TG6'), pg_temp.grava('TG6');
UPDATE public.exclusive_auto_leitura SET data_contestada = true WHERE capture_id = pg_temp.cap('TG6');
SELECT pg_temp.ok('T4 G6 data contestada pelo corretor -> selo', pg_temp.arr(j, 'motivos_gestor') = 'G6'
  AND j->>'destino' = 'selo', j::text) FROM (SELECT pg_temp.av('TG6') j) s;
SELECT pg_temp.manual('TG7'), pg_temp.grava('TG7');
UPDATE public.exclusive_auto_leitura SET data_fonte = 'corretor' WHERE capture_id = pg_temp.cap('TG7');
SELECT pg_temp.ok('T4 G7 data digitada pelo corretor -> selo', pg_temp.arr(j, 'motivos_gestor') = 'G7'
  AND j->>'destino' = 'selo', j::text) FROM (SELECT pg_temp.av('TG7') j) s;

-- ============ T5 vencimento conta do início quando existe ============
SELECT pg_temp.manual('T5'), pg_temp.grava('T5', jsonb_build_object('data_corpo', pg_temp.h(400), 'data_registro',
  pg_temp.h(400), 'data_base', pg_temp.h(400), 'data_inicio', pg_temp.h(100)));
SELECT pg_temp.ok('T5 assinatura h-400 mas inicio h-100 (prazo 180) -> nao vencido',
  pg_temp.arr(j, 'bloqueios') = '' AND j->>'vence_em' = (pg_temp.h(100) + 180)::text, j::text) FROM (SELECT pg_temp.av('T5') j) s;
SELECT pg_temp.ok('T5 sem inicio a mesma leitura venceria (controle = Tc)', pg_temp.arr(pg_temp.av('Tc'), 'bloqueios') = 'c');

-- ============ T6 data do formulário (editável) não muda nada ============
CREATE TEMP TABLE _t6 AS SELECT pg_temp.av('OK') AS j;
UPDATE public.exclusive_captures SET form_data = jsonb_set(form_data, '{data_assinatura}', to_jsonb(pg_temp.h(500)::text))
  WHERE id = pg_temp.cap('OK');
SELECT pg_temp.ok('T6 negativo: captador troca form_data.data_assinatura -> avaliacao identica',
  pg_temp.av('OK') = j, pg_temp.av('OK')->>'data_base') FROM _t6;
UPDATE public.exclusive_captures SET form_data = jsonb_set(form_data, '{data_assinatura}', to_jsonb(pg_temp.h(10)::text))
  WHERE id = pg_temp.cap('OK');

-- ============ T7 arquivo trocado depois da leitura ============
SELECT pg_temp.manual('T7'), pg_temp.grava('T7');
UPDATE public.exclusive_documents SET storage_path = replace(storage_path, 'assinado.pdf', 'assinado-novo.pdf')
  WHERE id = pg_temp.doc_id('T7');
SELECT pg_temp.ok('T7 documento trocado -> leitura antiga nao vale (trava a)', (j->>'tem_leitura')::boolean IS FALSE
  AND pg_temp.arr(j, 'bloqueios') = 'a', j::text) FROM (SELECT pg_temp.av('T7') j) s;

-- ============ T9 / T11 modo ============
SELECT pg_temp.ok('T9 imobiliaria sem linha de config = so_registrar (lida pelo corretor)',
  pg_temp.v('CA', format('public.exclusive_auto_modo(%L)', pg_temp.id('A'))) = '"so_registrar"'::jsonb,
  pg_temp.v('CA', format('public.exclusive_auto_modo(%L)', pg_temp.id('A')))::text);
SELECT pg_temp.ok('T9 nenhuma linha de config criada pela migration (padrao so_registrar em todas)',
  (SELECT count(*) FROM public.exclusive_auto_config) = 0);
SELECT pg_temp.ok('T11 negativo: ' || k || ' nao altera o modo', e LIKE 'Só a plataforma%', e)
  FROM (SELECT k, pg_temp.faz(k, format('SELECT public.exclusive_auto_set_modo(%L, %L)', pg_temp.id('A'), 'desligado')) e
    FROM unnest(ARRAY['AA','GA','CA','LA','BA']) k) s;
SELECT pg_temp.ok('T11 plataforma: imobiliaria inexistente -> erro', e = 'Imobiliária inexistente', e)
  FROM (SELECT pg_temp.faz('PM', format('SELECT public.exclusive_auto_set_modo(%L, %L)', gen_random_uuid(), 'desligado')) e) s;
SELECT pg_temp.ok('T11 plataforma: valendo ainda nao pode ser ligado na F1', e = 'Modo inválido', e)
  FROM (SELECT pg_temp.faz('PM', format('SELECT public.exclusive_auto_set_modo(%L, %L)', pg_temp.id('B'), 'valendo')) e) s;
SELECT pg_temp.acao('t11', pg_temp.faz('PM', format('SELECT public.exclusive_auto_set_modo(%L, %L)', pg_temp.id('B'), 'desligado')));
SELECT pg_temp.ok('T11 plataforma (MAX) altera o modo da B para desligado e guarda quem alterou',
  pg_temp.e('t11') IS NULL
  AND (SELECT modo = 'desligado' AND alterado_por = pg_temp.id('PM') FROM public.exclusive_auto_config WHERE organization_id = pg_temp.id('B')));

-- ============ T12 matriz de acesso (chamada direta) ============
-- Captação manual de CX (outro time), uma do corretor CL (time do TL) e uma da org B, para os pares da matriz.
SELECT pg_temp.manual('CXm', 'CX'), pg_temp.grava('CXm');
SELECT pg_temp.manual('CLm', 'CL'), pg_temp.grava('CLm');
SELECT pg_temp.nova('PB9', 'B', 'CB', 'rascunho', true, NULL, jsonb_build_object(
  'imovel', jsonb_build_object('endereco', 'Rua Ficticia Pr3b PB9', 'municipio', 'Cidade Ficticia'),
  'proprietario_1', jsonb_build_object('nome_completo', 'Proprietario Ficticio', 'cpf', '111.444.777-35'),
  'condicoes', jsonb_build_object('prazo_dias_numero', '180', 'comissao_percentual_numero', '6'),
  'data_assinatura', pg_temp.h(10)::text));
SELECT pg_temp.doc('PB9', 'assinado', pg_temp.h(9));
SELECT pg_temp.grava('PB9');
SELECT pg_temp.ok('T12 ' || x.k || ' avaliador da captacao OK de CA: ' || x.esp,
  CASE x.esp WHEN 've' THEN (j->>'destino') IN ('auto', 'selo') AND j ? 'bloqueios' ELSE j->>'erro' = 'Captação não disponível' END, j::text)
  FROM (VALUES ('CA', 've'), ('GA', 've'), ('AA', 've'), ('PM', 've'), ('TL', 'nao ve'), ('CX', 'nao ve'), ('GX', 'nao ve'), ('LA', 'nao ve'),
               ('BA', 'nao ve'), ('CB', 'nao ve'), ('CL', 'nao ve')) x(k, esp),
       LATERAL (SELECT pg_temp.av('OK', x.k) j) s;
SELECT pg_temp.ok('T12 anon (sem login) nao avalia nem le nada: erro',
  pg_temp.anon(format('SELECT public.exclusive_auto_avaliar(%L)', pg_temp.cap('OK'))) IS NOT NULL
  AND pg_temp.anon('SELECT count(*) FROM public.exclusive_auto_leitura') LIKE '%permission denied%'
  AND pg_temp.anon('SELECT count(*) FROM public.exclusive_auto_registro') LIKE '%permission denied%');
SELECT pg_temp.ok('T12 TL ve a captacao do seu time (CLm); TL NAO ve a de outro time (OK de CA, CXm de CX)',
  (pg_temp.av('CLm', 'TL')->>'destino') = 'auto'
  AND (pg_temp.av('OK', 'TL')->>'erro') = 'Captação não disponível'
  AND (pg_temp.av('CXm', 'TL')->>'erro') = 'Captação não disponível');
SELECT pg_temp.ok('T12 leitura completa para quem ve (datas, prazo, flags, sem hash)',
  j->>'prazo_dias' = '180' AND j->>'comissao' = '6' AND j ? 'data_registro' AND j ? 'legivel'
  AND j ? 'envelope_incompleto' AND j ? 'pdf_lido' AND NOT (j ? 'arquivo_sha256'), j::text)
  FROM (SELECT pg_temp.av('OK', 'GA') j) s;
SELECT pg_temp.ok('T12 hash do arquivo SO para a plataforma (MAX); nunca md5 de CPF/nome',
  (SELECT bool_and(NOT (j ? 'arquivo_sha256')) FROM (SELECT pg_temp.av('OK', k) j FROM unnest(ARRAY['CA','GA','AA','TL']) k) s)
  AND (SELECT j->>'arquivo_sha256' = md5('arq-OK') || md5('arq2-OK') FROM (SELECT pg_temp.av('OK', 'PM') j) s)
  AND (SELECT j::text NOT LIKE '%' || md5('11144477735') || '%' AND NOT (j ? 'proprietario_md5')
         AND j::text NOT LIKE '%' || md5(public.exclusive_auto_norm_nome('Proprietario Ficticio')) || '%'
       FROM (SELECT pg_temp.av('OK', 'PM') j) s));
SELECT pg_temp.ok('T12 MAX ve captacao de OUTRA org (PB9, da B) com hash; admin da B sem hash; CA (org A) nao ve',
  (SELECT (j->>'destino') IS NOT NULL AND (j ? 'arquivo_sha256') FROM (SELECT pg_temp.av('PB9', 'PM') j) s)
  AND (SELECT (j->>'destino') IS NOT NULL AND NOT (j ? 'arquivo_sha256') FROM (SELECT pg_temp.av('PB9', 'BA') j) s)
  AND (pg_temp.av('PB9', 'CA')->>'erro') = 'Captação não disponível');
SELECT pg_temp.ok('T12 ' || x.k || ' le a tabela ' || x.t || ' direto: negado',
  pg_temp.faz(x.k, format('SELECT count(*) FROM public.%I', x.t)) LIKE '%permission denied%')
  FROM (SELECT k, t FROM unnest(ARRAY['CA','GA','AA','PM']) k,
          unnest(ARRAY['exclusive_auto_leitura','exclusive_auto_registro','exclusive_auto_config']) t) x;
SELECT pg_temp.ok('T12 ' || k || ' le o modo da A: ' || esp,
  CASE esp WHEN 've' THEN j = '"so_registrar"'::jsonb ELSE j->>'erro' = 'Ação não permitida' END, j::text)
  FROM (VALUES ('CA', 've'), ('GA', 've'), ('AA', 've'), ('PM', 've'), ('TL', 've'), ('CL', 've'), ('LA', 'nao ve'),
               ('BA', 'nao ve'), ('CB', 'nao ve')) x(k, esp),
       LATERAL (SELECT pg_temp.v(x.k, format('public.exclusive_auto_modo(%L)', pg_temp.id('A'))) j) s;

-- ============ T8 so_registrar: envia e aprova como hoje (PR3b) e só registra ============
SELECT pg_temp.manual('T8'), pg_temp.grava('T8', jsonb_build_object('legivel', false));
SELECT pg_temp.ok('T8 so_registrar: bloqueio (d) NAO impede o envio', e IS NULL, e)
  FROM (SELECT pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8'), 'enviar')) e) s;
SELECT pg_temp.ok('T8 so_registrar: status aprovada como em producao (PR3b), signed_on do cadastro',
  pg_temp.st('T8') = 'aprovada|' || pg_temp.h(10), pg_temp.st('T8'));
SELECT pg_temp.ok('T8 so_registrar: registro com destino_previsto bloqueado e codigo d',
  count(*) = 1 AND bool_and(r.modo = 'so_registrar' AND r.destino_previsto = 'bloqueado' AND r.bloqueios = ARRAY['d']
  AND NOT r.enviado_por_escolha AND r.decisao_final IS NULL), count(*)::text)
  FROM public.exclusive_auto_registro r WHERE r.capture_id = pg_temp.cap('T8');
SELECT pg_temp.manual('T8b');
SELECT pg_temp.acao('t8b', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8b'), 'enviar')));
SELECT pg_temp.ok('T8 sem leitura nenhuma: envia e aprova; registro bloqueado (a)',
  pg_temp.e('t8b') IS NULL
  AND pg_temp.st('T8b') LIKE 'aprovada|%'
  AND (SELECT destino_previsto = 'bloqueado' AND bloqueios = ARRAY['a'] FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('T8b')));
SELECT pg_temp.manual('OK2'), pg_temp.grava('OK2');
SELECT pg_temp.acao('ok2', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('OK2'), 'enviar')));
SELECT pg_temp.ok('T8 tudo certo: registro auto, aprovada com a data do cadastro (como hoje)', pg_temp.e('ok2') IS NULL
  AND pg_temp.st('OK2') = 'aprovada|' || pg_temp.h(10)
  AND (SELECT destino_previsto = 'auto' FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('OK2')));
SELECT pg_temp.acao('te', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('Te'), 'enviar')));
SELECT pg_temp.ok('T8 aviso (e): registro selo, aprovada', pg_temp.e('te') IS NULL AND pg_temp.st('Te') LIKE 'aprovada|%'
  AND (SELECT destino_previsto = 'selo' AND avisos = ARRAY['e'] FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('Te')));
SELECT pg_temp.ok('T8 envio recusado pelo banco (sem data) nao deixa registro (transacao desfeita)',
  pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8c'), 'enviar')) LIKE 'Informe a data%'
  AND NOT EXISTS (SELECT 1 FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('T8c')))
  FROM (SELECT pg_temp.manual('T8c', 'CA', '{"data_assinatura": null}'::jsonb)) s;
-- Modo desligado (só a plataforma liga): não registra nada; o envio segue igual.
SELECT pg_temp.faz('PM', format('SELECT public.exclusive_auto_set_modo(%L, %L)', pg_temp.id('A'), 'desligado'));
SELECT pg_temp.manual('T8d');
SELECT pg_temp.acao('t8d', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8d'), 'enviar')));
SELECT pg_temp.ok('T8 modo desligado: envia e aprova, sem registro',
  pg_temp.e('t8d') IS NULL
  AND pg_temp.st('T8d') LIKE 'aprovada|%' AND NOT EXISTS (SELECT 1 FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('T8d')));
SELECT pg_temp.faz('PM', format('SELECT public.exclusive_auto_set_modo(%L, %L)', pg_temp.id('A'), 'so_registrar'));

-- ============ T13 desfazer do admin marca a medição ============
SELECT pg_temp.acao('t13', pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, %L, %L)', pg_temp.cap('T8'), 'devolver', 'teste')));
SELECT pg_temp.ok('T13 admin desfaz a aprovada (devolver com motivo) -> decisao_final desfeita',
  pg_temp.e('t13') IS NULL
  AND (SELECT decisao_final = 'desfeita' FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('T8'))
  AND pg_temp.st('T8') = 'devolvida|-', pg_temp.st('T8'));
SELECT pg_temp.acao('t13b', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8'), 'enviar')));
SELECT pg_temp.ok('T13 reenvio da devolvida = nova avaliacao e novo registro (o anterior fica)',
  pg_temp.e('t13b') IS NULL
  AND (SELECT count(*) = 2 AND count(*) FILTER (WHERE decisao_final = 'desfeita') = 1 FROM public.exclusive_auto_registro
        WHERE capture_id = pg_temp.cap('T8')));

-- ============ Isolamento da telemetria: falha da medição NUNCA impede envio nem desfazer ============
-- Controle: leitura bem-sucedida + envio = exatamente 1 registro (OK2 já aprovada acima).
SELECT pg_temp.ok('T8 controle: leitura ok + envio = exatamente 1 registro da captacao',
  (SELECT count(*) = 1 AND bool_and(destino_previsto = 'auto') FROM public.exclusive_auto_registro
   WHERE capture_id = pg_temp.cap('OK2')), 'ok');
-- Erro da etapa adicional no 'enviar' (avaliador sem a tabela de leitura): vira linha 'erro' e o envio aprova igual.
SELECT pg_temp.manual('T8y'), pg_temp.grava('T8y');
ALTER TABLE public.exclusive_auto_leitura RENAME TO eal_q;
SELECT pg_temp.acao('t8y', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8y'), 'enviar')));
ALTER TABLE public.eal_q RENAME TO exclusive_auto_leitura;
SELECT pg_temp.ok('T8 falha da avaliacao no envio: aprova como hoje e grava registro erro (SQLSTATE), sem travar',
  pg_temp.e('t8y') IS NULL AND pg_temp.st('T8y') LIKE 'aprovada|%'
  AND (SELECT destino_previsto = 'erro' AND avisos[1] LIKE 'erro:%' FROM public.exclusive_auto_registro
       WHERE capture_id = pg_temp.cap('T8y')), pg_temp.st('T8y'));
-- Erro no INSERT da medição (tabela de registro sem a coluna): envio aprova igual, sem registro.
SELECT pg_temp.manual('T8z'), pg_temp.grava('T8z');
ALTER TABLE public.exclusive_auto_registro RENAME COLUMN destino_previsto TO destino_q;
SELECT pg_temp.acao('t8z', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('T8z'), 'enviar')));
ALTER TABLE public.exclusive_auto_registro RENAME COLUMN destino_q TO destino_previsto;
SELECT pg_temp.ok('T8 falha do INSERT da medicao: envia e aprova mesmo assim, sem registro',
  pg_temp.e('t8z') IS NULL AND pg_temp.st('T8z') LIKE 'aprovada|%'
  AND NOT EXISTS (SELECT 1 FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('T8z')), pg_temp.st('T8z'));
-- Erro na marcação da decisão (tabela de registro fora do nome): o desfazer legado do admin segue igual.
ALTER TABLE public.exclusive_auto_registro RENAME TO ear_q;
SELECT pg_temp.acao('t13c', pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, %L, %L)', pg_temp.cap('OK2'), 'devolver', 'revisao do gestor')));
ALTER TABLE public.ear_q RENAME TO exclusive_auto_registro;
SELECT pg_temp.ok('T13 falha da marcacao de decisao: desfazer legado segue (devolvida), sem travar o admin',
  pg_temp.e('t13c') IS NULL AND pg_temp.st('OK2') = 'devolvida|-', pg_temp.st('OK2'));

-- ============ relatório da medição (matriz: só admin da org / plataforma) ============
SELECT pg_temp.ok('T12 admin da A ve o relatorio da medicao da A', (j->>'erro') IS NULL AND jsonb_array_length(j) >= 5,
  left(j::text, 80)) FROM (SELECT pg_temp.v('AA', '(SELECT jsonb_agg(x) FROM public.exclusive_auto_registro_lista(30) x)') j) s;
SELECT pg_temp.ok('T12 ' || k || ' nao ve o relatorio da medicao', j->>'erro' = 'Ação não permitida', j::text)
  FROM unnest(ARRAY['CA','GA','LA']) k, LATERAL (SELECT pg_temp.v(k, '(SELECT jsonb_agg(x) FROM public.exclusive_auto_registro_lista(30) x)') j) s;
SELECT pg_temp.ok('T12 admin da B nao ve nenhuma linha da A (lista vazia, sem erro)', j IS NULL, coalesce(j::text, 'vazia'))
  FROM (SELECT pg_temp.v('BA', '(SELECT jsonb_agg(x) FROM public.exclusive_auto_registro_lista(30) x)') j) s;
