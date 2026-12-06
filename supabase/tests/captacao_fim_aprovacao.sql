-- Suíte de COMPORTAMENTO do PR3b (SPEC t_9394be96 seção 4.8, cartão t_07a05e76). Roda 2 vezes no runner
-- run-captacao-fim-aprovacao.sh: fase "antes" (funções de PRODUÇÃO) e fase "depois" (com a migration).
-- Os testes de comportamento NOVO levam o prefixo "ANTES (esperado FALHAR)" na fase antes e TÊM de falhar lá
-- ("falhou antes / passa depois"). Os demais (controles) passam nas duas fases.
-- Usa os helpers e as pessoas de captacao_fim_aprovacao_base.sql. Captações próprias (S*), criadas aqui.
CREATE OR REPLACE FUNCTION pg_temp.t(_novo boolean, _nome text, _ok boolean, _info text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $c$
  INSERT INTO _t (nome, ok, info) VALUES (
    CASE WHEN _novo AND current_setting('suite.fase') = 'antes' THEN 'ANTES (esperado FALHAR) ' ELSE '' END
      || current_setting('suite.fase') || ': ' || _nome,
    coalesce(_ok, false), _info) $c$;
-- Envelope Clicksign em andamento (enviado pelo gestor GA) + PDF assinado no Storage, para o webhook.
CREATE OR REPLACE FUNCTION pg_temp.envelope(_nome text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _id uuid := pg_temp.cap(_nome);
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.clicksign_envelopes (id, organization_id, origem, capture_id, source_document_id, envelope_key,
      document_key, status, is_test, created_by, signers)
  SELECT gen_random_uuid(), d.organization_id, 'captacao', _id, d.id, gen_random_uuid()::text, gen_random_uuid()::text,
    'running', false, pg_temp.id('GA'), '[]'::jsonb
    FROM public.exclusive_documents d WHERE d.capture_id = _id AND d.kind = 'gerado';
  SET LOCAL session_replication_role = origin;
  INSERT INTO storage.objects (bucket_id, name, metadata)
    VALUES ('exclusive-captures', pg_temp.pdf(_id, 1), '{"mimetype":"application/pdf"}'::jsonb);
END $c$;
CREATE OR REPLACE FUNCTION pg_temp.objeto(_nome text, _n int) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _p text := pg_temp.pdf(pg_temp.cap(_nome), _n);
BEGIN
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('exclusive-captures', _p, '{"mimetype":"application/pdf"}'::jsonb);
  RETURN _p;
END $c$;

-- Captações da suíte -------------------------------------------------------------------------------------------
SELECT pg_temp.nova('SC1', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SC1', 'gerado', pg_temp.h(1)),
       pg_temp.envelope('SC1');
SELECT pg_temp.nova('SC3', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SC3', 'gerado', pg_temp.h(1)),
       pg_temp.envelope('SC3');
SELECT pg_temp.nova('SG1', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SG1', 'gerado', pg_temp.h(2)),
       pg_temp.doc('SG1', 'assinado', pg_temp.h(1));
SELECT pg_temp.nova('SG2', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SG2', 'gerado', pg_temp.h(2)),
       pg_temp.doc('SG2', 'assinado', pg_temp.h(1));
SELECT pg_temp.nova('SG3', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SG3', 'gerado', pg_temp.h(2)),
       pg_temp.doc('SG3', 'assinado', pg_temp.h(1));
SELECT pg_temp.nova('SM1', 'A', 'CA', 'rascunho', true, NULL, jsonb_build_object('data_assinatura', pg_temp.h(15)::text)),
       pg_temp.doc('SM1', 'assinado', pg_temp.h(14));
SELECT pg_temp.nova('SM2', 'A', 'CA', 'rascunho', true, NULL), pg_temp.doc('SM2', 'assinado', pg_temp.h(14));
SELECT pg_temp.nova('SM3', 'A', 'CA', 'rascunho', true, NULL, jsonb_build_object('data_assinatura', pg_temp.h(-3)::text)),
       pg_temp.doc('SM3', 'assinado', pg_temp.h(14));
SELECT pg_temp.nova('SM4', 'A', 'CA', 'rascunho', true, NULL, jsonb_build_object('data_assinatura', '1999-12-31')),
       pg_temp.doc('SM4', 'assinado', pg_temp.h(14));
SELECT pg_temp.nova('SM5', 'A', 'CA', 'rascunho', true, NULL, jsonb_build_object('data_assinatura', pg_temp.h(15)::text));
SELECT pg_temp.nova('SD1', 'A', 'CA', 'aprovada', false, pg_temp.h(30)), pg_temp.doc('SD1', 'assinado', pg_temp.h(30));
SELECT pg_temp.nova('SD2', 'A', 'CA', 'aprovada', false, pg_temp.h(30)), pg_temp.doc('SD2', 'assinado', pg_temp.h(30));
SELECT pg_temp.nova('SD4', 'A', 'CA', 'aprovada', false, pg_temp.h(30));
SELECT pg_temp.nova('SD5', 'A', 'CA', 'aprovada', false, pg_temp.h(30));
SELECT pg_temp.nova('SE1', 'A', 'CA', 'enviada', false, NULL);
SELECT pg_temp.nova('SX1', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SX1', 'gerado', pg_temp.h(2));
SELECT pg_temp.nova('SX2', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SX2', 'gerado', pg_temp.h(2));
SELECT pg_temp.nova('SX3', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('SX3', 'gerado', pg_temp.h(2));
SELECT pg_temp.nova('SDB', 'B', 'CB', 'aprovada', false, pg_temp.h(10));
DO $$ BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.sales (id, organization_id, corretor_id, exclusive_capture_id)
    VALUES (md5('pr3b-venda-SD4')::uuid, pg_temp.id('A'), pg_temp.id('CA'), pg_temp.cap('SD4'));
  SET LOCAL session_replication_role = origin;
END $$;

-- 1) Clicksign assina -> aprovada sozinha (porta 'clicksign'); webhook repetido não duplica -----------------------
CREATE TEMP TABLE _r AS SELECT pg_temp.webhook(pg_temp.cap('SC1')) AS r1;
SELECT pg_temp.t(false, 'clicksign: webhook anexa e devolve attached', r1 = 'attached', r1) FROM _r;
SELECT pg_temp.t(false, 'clicksign: captacao aprovada com signed_on = hoje', pg_temp.st('SC1') = 'aprovada|' || (SELECT d FROM _hoje),
  pg_temp.st('SC1'));
SELECT pg_temp.t(false, 'clicksign: 1 historico aprovar "Aprovada automaticamente: contrato assinado pela Clicksign"',
  count(*) = 1 AND bool_and(detail LIKE 'Aprovada automaticamente%Clicksign%'), count(*)::text)
  FROM public.exclusive_history WHERE capture_id = pg_temp.cap('SC1') AND action = 'aprovar';
UPDATE _r SET r1 = pg_temp.webhook(pg_temp.cap('SC1'));
SELECT pg_temp.t(false, 'idempotencia: webhook repetido devolve already e nao duplica aprovar/documento',
  r1 = 'already' AND pg_temp.nh('SC1', 'aprovar') = 1 AND pg_temp.nd('SC1', 'assinado') = 1, r1) FROM _r;

-- 2) Erro injetado em exclusive_aprovar_auto desfaz o anexo (nada de "assinado anexado e não aprovado") ------------
CREATE TEMP TABLE _inj (r text, st text, nd bigint, nh bigint, env text);
DO $$
DECLARE _r text; _st text; _nd bigint; _nh bigint; _env text;
BEGIN
  BEGIN
    CREATE OR REPLACE FUNCTION public.exclusive_aprovar_auto(_id uuid, _origem text) RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$ BEGIN RAISE EXCEPTION 'falha injetada'; END $f$;
    _r := pg_temp.webhook(pg_temp.cap('SC3'));
    _st := pg_temp.st('SC3'); _nd := pg_temp.nd('SC3', 'assinado'); _nh := pg_temp.nh('SC3', 'documento_anexado');
    SELECT status || '|' || coalesce(signed_document_id::text, '-') INTO _env
      FROM public.clicksign_envelopes WHERE capture_id = pg_temp.cap('SC3');
    RAISE EXCEPTION 'desfaz_injecao';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'desfaz_injecao' THEN _r := 'ERRO-MONTAGEM: ' || SQLERRM; END IF;
  END;
  INSERT INTO _inj VALUES (_r, _st, _nd, _nh, _env);
END $$;
SELECT pg_temp.t(true, 'erro injetado: webhook falha (a Edge repete), PDF NAO fica anexado, envelope segue aberto, status igual',
  r LIKE 'ERRO:%falha injetada%' AND st = 'em_assinatura|-' AND nd = 0 AND nh = 0 AND env = 'running|-',
  concat_ws(' ', r, st, nd, nh, env)) FROM _inj;
UPDATE _r SET r1 = pg_temp.webhook(pg_temp.cap('SC3'));
SELECT pg_temp.t(false, 'erro injetado: a repeticao do webhook (funcao normal) anexa e aprova',
  r1 = 'attached' AND pg_temp.st('SC3') LIKE 'aprovada|%', r1 || ' ' || pg_temp.st('SC3')) FROM _r;

-- 3) Ninguém aprova pelo botão/RPC ---------------------------------------------------------------------------------
CREATE TEMP TABLE _e AS SELECT pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, ''aprovar'')', pg_temp.cap('SG1'))) AS e;
SELECT pg_temp.t(true, 'aprovar: gestor da equipe recebe "Acao nao permitida" e a captacao nao muda',
  e = 'Ação não permitida' AND pg_temp.st('SG1') = 'em_assinatura|-', coalesce(e, 'sem erro') || ' ' || pg_temp.st('SG1')) FROM _e;
UPDATE _e SET e = pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, ''aprovar'')', pg_temp.cap('SG2')));
SELECT pg_temp.t(true, 'aprovar: admin tambem recebe "Acao nao permitida"',
  e = 'Ação não permitida' AND pg_temp.st('SG2') = 'em_assinatura|-', coalesce(e, 'sem erro')) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''aprovar'')', pg_temp.cap('SG3')));
SELECT pg_temp.t(false, 'aprovar: corretor recusado', e IS NOT NULL AND pg_temp.st('SG3') = 'em_assinatura|-', e) FROM _e;
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_aprovar_auto(%L, ''clicksign'')', pg_temp.cap('SG3')));
SELECT pg_temp.t(true, 'exclusive_aprovar_auto e interna: authenticated sem permissao de executar',
  e LIKE 'permission denied%' AND pg_temp.st('SG3') = 'em_assinatura|-', e) FROM _e;
CREATE TEMP TABLE _acl AS SELECT
  coalesce((SELECT has_function_privilege(r, 'public.exclusive_aprovar_auto(uuid,text)', 'EXECUTE')::text
    FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,
      (SELECT oid FROM pg_proc WHERE proname = 'exclusive_aprovar_auto' AND pronamespace = 'public'::regnamespace), 'EXECUTE')
    LIMIT 1), 'ninguem') AS quem,
  EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'exclusive_aprovar_auto' AND pronamespace = 'public'::regnamespace) AS existe;
SELECT pg_temp.t(true, 'exclusive_aprovar_auto existe e nenhum de anon/authenticated/service_role executa', existe AND quem = 'ninguem',
  quem) FROM _acl;

-- 4) Cadastro manual (pergunta 3) ----------------------------------------------------------------------------------
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''enviar'')', pg_temp.cap('SM1')));
SELECT pg_temp.t(true, 'manual: assinado + data valida -> aprovada na hora com signed_on = data do contrato',
  e IS NULL AND pg_temp.st('SM1') = 'aprovada|' || pg_temp.h(15), coalesce(e, '') || ' ' || pg_temp.st('SM1')) FROM _e;
SELECT pg_temp.t(true, 'manual: historico enviar + 1 aprovar "Aprovada automaticamente: cadastro manual"',
  pg_temp.nh('SM1', 'enviar') = 1 AND count(*) = 1 AND bool_and(detail LIKE 'Aprovada automaticamente: cadastro manual%')
  AND bool_and(actor_id = pg_temp.id('CA')), count(*)::text)
  FROM public.exclusive_history WHERE capture_id = pg_temp.cap('SM1') AND action = 'aprovar';
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''enviar'')', pg_temp.cap('SM1')));
SELECT pg_temp.t(true, 'idempotencia: reenviar o manual e recusado e nao duplica aprovar',
  e IS NOT NULL AND pg_temp.nh('SM1', 'aprovar') = 1 AND pg_temp.st('SM1') LIKE 'aprovada|%', e) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''enviar'')', pg_temp.cap('SM2')));
SELECT pg_temp.t(true, 'manual: sem data recusado e continua rascunho (nada gravado)',
  e LIKE 'Informe a data de assinatura%' AND pg_temp.st('SM2') = 'rascunho|-' AND pg_temp.nh('SM2', 'enviar') = 0,
  coalesce(e, 'sem erro') || ' ' || pg_temp.st('SM2')) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''enviar'')', pg_temp.cap('SM3')));
SELECT pg_temp.t(true, 'manual: data futura recusada', e LIKE 'Informe a data de assinatura%' AND pg_temp.st('SM3') = 'rascunho|-',
  coalesce(e, 'sem erro')) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''enviar'')', pg_temp.cap('SM4')));
SELECT pg_temp.t(true, 'manual: data anterior a 2000-01-01 recusada', e LIKE 'Informe a data de assinatura%'
  AND pg_temp.st('SM4') = 'rascunho|-', coalesce(e, 'sem erro')) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''enviar'')', pg_temp.cap('SM5')));
SELECT pg_temp.t(false, 'manual: sem contrato assinado recusado', e LIKE 'Anexe o contrato assinado%'
  AND pg_temp.st('SM5') = 'rascunho|-', e) FROM _e;

-- 5) Desfazer aprovada: só admin, com motivo, sem venda ativa (pergunta 2) -------------------------------------------
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''motivo teste'')', pg_temp.cap('SD1')));
SELECT pg_temp.t(true, 'desfazer: gestor da equipe recusado e a aprovada nao muda',
  e LIKE 'Só o administrador%' AND pg_temp.st('SD1') = 'aprovada|' || pg_temp.h(30), coalesce(e, 'sem erro')) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''motivo teste'')', pg_temp.cap('SD2')));
SELECT pg_temp.t(false, 'desfazer: corretor recusado', e IS NOT NULL AND pg_temp.st('SD2') LIKE 'aprovada|%', e) FROM _e;
UPDATE _e SET e = pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''  '')', pg_temp.cap('SD2')));
SELECT pg_temp.t(false, 'desfazer: admin sem motivo recusado', e IS NOT NULL AND pg_temp.st('SD2') LIKE 'aprovada|%', e) FROM _e;
UPDATE _e SET e = pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''contrato errado'')', pg_temp.cap('SD4')));
SELECT pg_temp.t(false, 'desfazer: admin bloqueado com venda ativa ligada', e LIKE '%venda ativa%'
  AND pg_temp.st('SD4') LIKE 'aprovada|%', e) FROM _e;
UPDATE _e SET e = pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''contrato errado'')', pg_temp.cap('SD2')));
SELECT pg_temp.t(false, 'desfazer: admin com motivo -> devolvida, sem signed_on, assinado mantido, historico aprovacao_desfeita',
  e IS NULL AND pg_temp.st('SD2') = 'devolvida|-' AND pg_temp.nd('SD2', 'assinado') = 1
  AND pg_temp.nh('SD2', 'aprovacao_desfeita') = 1, coalesce(e, '') || ' ' || pg_temp.st('SD2')) FROM _e;

-- 6) Conferência ANTES da assinatura continua com o gestor da equipe (pergunta 1) -----------------------------------
UPDATE _e SET e = pg_temp.faz('GX', format('SELECT public.exclusive_transition(%L, ''devolver'', ''motivo teste'')', pg_temp.cap('SE1')));
SELECT pg_temp.t(false, 'devolver antes de assinar: gestor de OUTRA equipe recusado', e IS NOT NULL AND pg_temp.st('SE1') = 'enviada|-', e) FROM _e;
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''falta IPTU'')', pg_temp.cap('SE1')));
SELECT pg_temp.t(false, 'devolver antes de assinar: gestor da equipe devolve', e IS NULL AND pg_temp.st('SE1') = 'devolvida|-',
  coalesce(e, '')) FROM _e;

-- 7) Corrigir a data de assinatura da aprovada (pergunta 11) ---------------------------------------------------------
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''data do contrato conferida'')',
  pg_temp.cap('SD5'), pg_temp.h(25)));
SELECT pg_temp.t(true, 'corrigir data: gestor da equipe corrige com motivo (historico com data antiga, nova e motivo)',
  e IS NULL AND pg_temp.st('SD5') = 'aprovada|' || pg_temp.h(25)
  AND (SELECT count(*) FROM public.exclusive_history WHERE capture_id = pg_temp.cap('SD5') AND action = 'data_assinatura_corrigida'
       AND detail = 'de ' || to_char(pg_temp.h(30), 'DD/MM/YYYY') || ' para ' || to_char(pg_temp.h(25), 'DD/MM/YYYY')
                    || ' · motivo: data do contrato conferida') = 1,
  coalesce(e, '') || ' ' || pg_temp.st('SD5')) FROM _e;
UPDATE _e SET e = pg_temp.faz('AA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''ajuste'')',
  pg_temp.cap('SD5'), pg_temp.h(24)));
SELECT pg_temp.t(true, 'corrigir data: admin corrige', e IS NULL AND pg_temp.st('SD5') = 'aprovada|' || pg_temp.h(24), coalesce(e, '')) FROM _e;
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''ajuste'')',
  pg_temp.cap('SD5'), pg_temp.h(20)));
SELECT pg_temp.t(false, 'corrigir data: corretor recusado', e IS NOT NULL AND pg_temp.st('SD5') NOT LIKE '%' || pg_temp.h(20), e) FROM _e;
UPDATE _e SET e = pg_temp.faz('GX', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''ajuste'')',
  pg_temp.cap('SD5'), pg_temp.h(20)));
SELECT pg_temp.t(false, 'corrigir data: gestor de OUTRA equipe recusado', e IS NOT NULL AND pg_temp.st('SD5') NOT LIKE '%' || pg_temp.h(20), e) FROM _e;
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''  '')',
  pg_temp.cap('SD5'), pg_temp.h(20)));
SELECT pg_temp.t(false, 'corrigir data: sem motivo recusado', e IS NOT NULL AND pg_temp.st('SD5') NOT LIKE '%' || pg_temp.h(20), e) FROM _e;
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''ajuste'')',
  pg_temp.cap('SD5'), pg_temp.h(-1)));
SELECT pg_temp.t(false, 'corrigir data: data futura recusada', e IS NOT NULL AND pg_temp.st('SD5') NOT LIKE '%' || pg_temp.h(-1), e) FROM _e;
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_set_signed_on(%L, %L::date)', pg_temp.cap('SD1'), pg_temp.h(29)));
SELECT pg_temp.t(true, 'corrigir data: exclusive_set_signed_on nao muda mais a aprovada (sem motivo)',
  e LIKE 'Captação aprovada: corrija a data%' AND pg_temp.st('SD1') = 'aprovada|' || pg_temp.h(30), coalesce(e, 'sem erro')) FROM _e;

-- 8) Portas da aprovação: SÓ Clicksign (seção 1) e cadastro manual (seção 4); o gestor não aprova por nenhuma RPC --
-- (revisão round 1: a porta 'assinatura_externa' saiu; a terceira via da SPEC é a migração, sem ação de pessoa).
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_register_document(%L, ''assinado'', 0, %L, ''assinado.pdf'')',
  pg_temp.cap('SX3'), pg_temp.objeto('SX3', 8)));
SELECT pg_temp.t(true, 'portas: gestor nao anexa assinado solto no fluxo normal (nada anexado, nao aprova)',
  e = 'No fluxo normal o contrato assinado chega pela Clicksign' AND pg_temp.nd('SX3', 'assinado') = 0
  AND pg_temp.st('SX3') = 'em_assinatura|-', coalesce(e, 'sem erro') || ' ' || pg_temp.st('SX3')) FROM _e;
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_anexar_assinado_externo(%L, %L, ''assinado.pdf'', %L::date)',
  pg_temp.cap('SX1'), pg_temp.objeto('SX1', 7), pg_temp.h(1)));
SELECT pg_temp.t(false, 'portas: RPC exclusive_anexar_assinado_externo nao existe (gestor nao aprova por ela)',
  e LIKE 'function public.exclusive_anexar_assinado_externo%does not exist%' AND pg_temp.nd('SX1', 'assinado') = 0
  AND pg_temp.st('SX1') = 'em_assinatura|-', coalesce(e, 'sem erro')) FROM _e;
UPDATE _e SET e = pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, ''aprovar'')', pg_temp.cap('SX2')));
SELECT pg_temp.t(true, 'portas: admin tambem nao aprova pela transition (fluxo normal, sem assinado)',
  e = 'Ação não permitida' AND pg_temp.st('SX2') = 'em_assinatura|-', coalesce(e, 'sem erro')) FROM _e;
-- Quem chama exclusive_aprovar_auto no banco: exatamente clicksign_attach_signed e exclusive_transition (enviar manual).
CREATE TEMP TABLE _chamadores AS SELECT coalesce(string_agg(p.proname, ',' ORDER BY p.proname), '-') AS lista
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'exclusive_aprovar_auto'
   AND p.prosrc ~ 'exclusive_aprovar_auto\(';
SELECT pg_temp.t(true, 'portas: so clicksign_attach_signed e exclusive_transition chamam exclusive_aprovar_auto',
  lista = 'clicksign_attach_signed,exclusive_transition', lista) FROM _chamadores;
-- Chamada direta como dono (sem papel authenticated): simula uma função interna tentando outra origem.
CREATE OR REPLACE FUNCTION pg_temp.interno(_sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  BEGIN EXECUTE _sql; EXCEPTION WHEN OTHERS THEN _r := coalesce(nullif(SQLERRM, ''), SQLSTATE); END;
  RETURN _r;
END $c$;
CREATE TEMP TABLE _origens AS SELECT
  pg_temp.interno(format('SELECT public.exclusive_aprovar_auto(%L, ''assinatura_externa'')', pg_temp.cap('SX2'))) AS e1,
  pg_temp.interno(format('SELECT public.exclusive_aprovar_auto(%L, ''gestor'')', pg_temp.cap('SX2'))) AS e2;
SELECT pg_temp.t(true, 'portas: exclusive_aprovar_auto recusa origem fora de clicksign/manual (mesmo chamada por dentro)',
  e1 = 'Origem de aprovação inválida' AND e2 = 'Origem de aprovação inválida' AND pg_temp.st('SX2') = 'em_assinatura|-',
  concat_ws(' | ', e1, e2)) FROM _origens;

-- 9) 2 organizações (SPEC 7.2), também com a RLS desligada (o filtro tem de estar nas funções DEFINER) ---------------
DO $$
DECLARE _e1 text; _e2 text; _e3 text; _ok boolean;
BEGIN
  IF current_setting('suite.fase') <> 'depois' THEN RETURN; END IF;
  FOR _i IN 1..2 LOOP
    IF _i = 2 THEN
      ALTER TABLE public.exclusive_captures DISABLE ROW LEVEL SECURITY;
      ALTER TABLE public.exclusive_documents DISABLE ROW LEVEL SECURITY;
      ALTER TABLE public.exclusive_history DISABLE ROW LEVEL SECURITY;
    END IF;
    _e1 := pg_temp.faz('BA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''x'')', pg_temp.cap('SD1'), pg_temp.h(28)));
    _e2 := pg_temp.faz('BA', format('SELECT public.exclusive_transition(%L, ''aprovar'')', pg_temp.cap('SX2')));
    _e3 := pg_temp.faz('BA', format('SELECT public.exclusive_transition(%L, ''devolver'', ''x'')', pg_temp.cap('SD1')));
    _ok := _e1 IS NOT NULL AND _e2 IS NOT NULL AND _e3 IS NOT NULL AND pg_temp.st('SD1') = 'aprovada|' || pg_temp.h(30)
      AND pg_temp.nd('SX2', 'assinado') = 0;
    PERFORM pg_temp.t(false, '2 orgs' || CASE WHEN _i = 2 THEN ' + RLS desligada' ELSE '' END
      || ': admin da B nao corrige data, nao aprova e nao desfaz na A', _ok, concat_ws(' | ', _e1, _e2, _e3));
  END LOOP;
  _e1 := pg_temp.faz('BA', format('SELECT public.exclusive_corrigir_data_assinatura(%L, %L::date, ''ajuste'')', pg_temp.cap('SDB'), pg_temp.h(9)));
  PERFORM pg_temp.t(false, '2 orgs + RLS desligada: admin da B corrige a data na propria B', _e1 IS NULL
    AND pg_temp.st('SDB') = 'aprovada|' || pg_temp.h(9), coalesce(_e1, ''));
  ALTER TABLE public.exclusive_captures ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.exclusive_documents ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.exclusive_history ENABLE ROW LEVEL SECURITY;
END $$;
DROP TABLE _r, _inj, _e, _acl, _chamadores, _origens;
-- Limpa as captações S* desta fase (a suíte roda de novo na fase "depois" com os mesmos ids e a migração não pode
-- enxergá-las). Vouchers/fotos da A são todos fictícios desta transação.
DO $$
DECLARE _ids uuid[] := ARRAY(SELECT pg_temp.cap(n) FROM unnest(ARRAY['SC1','SC3','SG1','SG2','SG3','SM1','SM2','SM3','SM4','SM5',
  'SD1','SD2','SD4','SD5','SE1','SX1','SX2','SX3','SDB']) n);
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.clicksign_whatsapp_fila WHERE envelope_id IN (SELECT id FROM public.clicksign_envelopes WHERE capture_id = ANY(_ids));
  DELETE FROM public.notifications WHERE exclusive_capture_id = ANY(_ids);
  DELETE FROM public.clicksign_envelopes WHERE capture_id = ANY(_ids);
  DELETE FROM public.sales WHERE exclusive_capture_id = ANY(_ids);
  DELETE FROM public.exclusive_history WHERE capture_id = ANY(_ids);
  DELETE FROM public.exclusive_documents WHERE capture_id = ANY(_ids);
  DELETE FROM public.exclusive_captures WHERE id = ANY(_ids);
  DELETE FROM storage.objects WHERE bucket_id = 'exclusive-captures' AND split_part(name, '/', 2)::uuid = ANY(_ids)
    AND split_part(name, '/', 1) IN (pg_temp.id('A')::text, pg_temp.id('B')::text);
  DELETE FROM public.photo_history WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
  DELETE FROM public.photo_vouchers WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
  SET LOCAL session_replication_role = origin;
END $$;
