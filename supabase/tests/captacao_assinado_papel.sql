-- Suíte de COMPORTAMENTO da B1 (cartão t_2f8dfddf): anexar o contrato assinado em PAPEL na captação normal.
-- Roda 2 vezes no runner run-captacao-assinado-papel.sh: fase "antes" (funções de PRODUÇÃO) e fase "depois" (com a
-- migration). Testes de comportamento NOVO levam o prefixo "ANTES (esperado FALHAR)" na fase antes e TÊM de falhar lá.
-- Os demais (controles e negativos) passam nas duas fases e, na fase depois, exigem o MOTIVO certo da recusa.
-- Usa as pessoas e helpers de captacao_fim_aprovacao_base.sql (dados 100% fictícios):
--   A: AA admin · GA gestor (equipe de CA) · GX gestor de OUTRA equipe (lidera CX) · CA e CX corretores · B: BA admin, CB.
CREATE OR REPLACE FUNCTION pg_temp.t(_novo boolean, _nome text, _ok boolean, _info text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $c$
  INSERT INTO _t (nome, ok, info) VALUES (
    CASE WHEN _novo AND current_setting('suite.fase') = 'antes' THEN 'ANTES (esperado FALHAR) ' ELSE '' END
      || current_setting('suite.fase') || ': ' || _nome,
    coalesce(_ok, false), _info) $c$;
CREATE OR REPLACE FUNCTION pg_temp.depois() RETURNS boolean LANGUAGE sql AS $c$ SELECT current_setting('suite.fase') = 'depois' $c$;
-- PDF no Storage (como postgres) para a captação, número _n.
CREATE OR REPLACE FUNCTION pg_temp.objeto(_nome text, _n int) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _p text := pg_temp.pdf(pg_temp.cap(_nome), _n);
BEGIN
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('exclusive-captures', _p, '{"mimetype":"application/pdf"}'::jsonb)
    ON CONFLICT DO NOTHING;
  RETURN _p;
END $c$;
-- Envelope Clicksign com status escolhido (enviado pelo gestor GA).
CREATE OR REPLACE FUNCTION pg_temp.envelope_st(_nome text, _st text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _id uuid := pg_temp.cap(_nome);
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.clicksign_envelopes (id, organization_id, origem, capture_id, source_document_id, envelope_key,
      document_key, status, is_test, created_by, signers)
  SELECT gen_random_uuid(), d.organization_id, 'captacao', _id, d.id, gen_random_uuid()::text, gen_random_uuid()::text,
    _st, false, pg_temp.id('GA'), '[]'::jsonb
    FROM public.exclusive_documents d WHERE d.capture_id = _id AND d.kind = 'gerado';
  SET LOCAL session_replication_role = origin;
END $c$;
-- A porta do papel, como a pessoa _k (arquivo _n já no Storage). NULL = deu certo.
CREATE OR REPLACE FUNCTION pg_temp.papel(_k text, _nome text, _n int, _data date) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_anexar_assinado_papel(%L, %L, %L, %L::date)',
    pg_temp.cap(_nome), pg_temp.objeto(_nome, _n), 'contrato-assinado-papel.pdf', _data)) $c$;
-- Upload no Storage COMO a pessoa (políticas de storage.objects valendo). NULL = deu certo.
CREATE OR REPLACE FUNCTION pg_temp.sobe(_k text, _nome text, _n int) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('INSERT INTO storage.objects (bucket_id, name, metadata) VALUES (%L, %L, %L::jsonb)',
    'exclusive-captures', pg_temp.pdf(pg_temp.cap(_nome), _n), '{"mimetype":"application/pdf"}')) $c$;
-- Estado resumido: status|signed_on|nº assinado|nº aprovar
CREATE OR REPLACE FUNCTION pg_temp.est(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.st(_nome) || '|' || pg_temp.nd(_nome, 'assinado') || '|' || pg_temp.nh(_nome, 'aprovar') $c$;

-- Captações da suíte (todas em A salvo indicação): normal, em_assinatura (escolha papel), PDF gerado em h-3 -----------
SELECT pg_temp.nova(n, 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc(n, 'gerado', pg_temp.h(3))
  FROM unnest(ARRAY['PP1','PP2','PP3','PN1','PN2','PN3','PN4','PN5','PN6','PN7','PN8','PN9','PI1','PI2','PS1','PS2','PS3',
    'PR1','PR2']) n;
-- PN2: Clicksign em andamento (running); PE1: envelope cancelado (troca para papel) -> pode anexar.
SELECT pg_temp.envelope_st('PN2', 'running');
SELECT pg_temp.nova('PE1', 'A', 'CA', 'em_assinatura', false, NULL), pg_temp.doc('PE1', 'gerado', pg_temp.h(3)),
       pg_temp.envelope_st('PE1', 'canceled');
-- PQ1: ainda 'enviada' (não foi para a assinatura); PM1: cadastro manual enviada; PB1x: captação da B.
SELECT pg_temp.nova('PQ1', 'A', 'CA', 'enviada', false, NULL), pg_temp.doc('PQ1', 'gerado', pg_temp.h(3));
SELECT pg_temp.nova('PM1', 'A', 'CA', 'enviada', true, NULL), pg_temp.doc('PM1', 'assinado', pg_temp.h(3));
SELECT pg_temp.nova('PB1x', 'B', 'CB', 'em_assinatura', false, NULL), pg_temp.doc('PB1x', 'gerado', pg_temp.h(3));
-- Jornadas completas do cartão "Como vai ser assinado?" (item 5): JP (papel) e JC (Clicksign), ambas 'enviada'.
SELECT pg_temp.nova(n, 'A', 'CA', 'enviada', false, NULL), pg_temp.doc(n, 'gerado', pg_temp.h(2))
  FROM unnest(ARRAY['JP','JC']) n;
-- Captação do próprio gestor (caso da TL): GA é captador e gestor.
SELECT pg_temp.nova('PT1', 'A', 'GA', 'em_assinatura', false, NULL), pg_temp.doc('PT1', 'gerado', pg_temp.h(3));

-- 1) Positivos: captador, gestor da equipe, admin e o próprio gestor anexam -> aprovada na hora -------------------
CREATE TEMP TABLE _e AS SELECT pg_temp.papel('CA', 'PP1', 1, pg_temp.h(1)) AS e;
SELECT pg_temp.t(true, 'papel: captador anexa com data -> aprovada, signed_on = data informada, 1 assinado, 1 aprovar',
  e IS NULL AND pg_temp.est('PP1') = 'aprovada|' || pg_temp.h(1) || '|1|1', coalesce(e, '') || ' ' || pg_temp.est('PP1')) FROM _e;
SELECT pg_temp.t(true, 'papel: historico aprovar = "Aprovada automaticamente: contrato assinado em papel anexado", autor = quem anexou',
  count(*) = 1 AND bool_and(detail = 'Aprovada automaticamente: contrato assinado em papel anexado' AND actor_id = pg_temp.id('CA')),
  count(*)::text) FROM public.exclusive_history WHERE capture_id = pg_temp.cap('PP1') AND action = 'aprovar';
SELECT pg_temp.t(true, 'papel: historico tem documento_anexado assinado:0 e data_assinatura (auditoria)',
  pg_temp.nh('PP1', 'documento_anexado') = 1 AND pg_temp.nh('PP1', 'data_assinatura') = 1,
  pg_temp.nh('PP1', 'documento_anexado') || '/' || pg_temp.nh('PP1', 'data_assinatura'));
-- Fila do aviso (notifyCaptureTransition): a última ação entre enviar/devolver/aprovar/assinatura é 'aprovar' de quem agiu.
SELECT pg_temp.t(true, 'aviso: ultima acao da fila (enviar/devolver/aprovar/assinatura) = aprovar feita por quem anexou',
  (SELECT action || ':' || (actor_id = pg_temp.id('CA'))::text FROM public.exclusive_history
    WHERE capture_id = pg_temp.cap('PP1') AND action IN ('enviar', 'devolver', 'aprovar', 'assinatura')
    ORDER BY created_at DESC, id DESC LIMIT 1) = 'aprovar:true', NULL);
UPDATE _e SET e = pg_temp.papel('GA', 'PP2', 1, pg_temp.h(2));
SELECT pg_temp.t(true, 'papel: gestor da equipe anexa -> aprovada', e IS NULL AND pg_temp.est('PP2') = 'aprovada|' || pg_temp.h(2) || '|1|1',
  coalesce(e, '') || ' ' || pg_temp.est('PP2')) FROM _e;
UPDATE _e SET e = pg_temp.papel('AA', 'PP3', 1, pg_temp.h(0));
SELECT pg_temp.t(true, 'papel: admin da imobiliaria anexa com data de hoje -> aprovada', e IS NULL AND pg_temp.est('PP3') = 'aprovada|' || pg_temp.h(0) || '|1|1',
  coalesce(e, '') || ' ' || pg_temp.est('PP3')) FROM _e;
UPDATE _e SET e = pg_temp.papel('GA', 'PT1', 1, pg_temp.h(1));
SELECT pg_temp.t(true, 'papel: captacao do proprio gestor/TL (caso de 06/12) -> aprovada', e IS NULL AND pg_temp.est('PT1') LIKE 'aprovada|%|1|1',
  coalesce(e, '') || ' ' || pg_temp.est('PT1')) FROM _e;
UPDATE _e SET e = pg_temp.papel('GA', 'PE1', 1, pg_temp.h(1));
SELECT pg_temp.t(true, 'papel: envelope CANCELADO (trocou para papel) nao bloqueia -> aprovada', e IS NULL AND pg_temp.est('PE1') LIKE 'aprovada|%|1|1',
  coalesce(e, '') || ' ' || pg_temp.est('PE1')) FROM _e;
UPDATE _e SET e = pg_temp.papel('CA', 'PP1', 2, pg_temp.h(1));
SELECT pg_temp.t(false, 'repeticao: anexar de novo numa aprovada e recusado e nao duplica aprovar',
  e IS NOT NULL AND pg_temp.nh('PP1', 'aprovar') = (CASE WHEN pg_temp.depois() THEN 1 ELSE 0 END), e) FROM _e;

-- 2) Negativos (item 6): nada muda e o motivo é o certo ------------------------------------------------------------
UPDATE _e SET e = pg_temp.papel('CX', 'PN1', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: corretor de OUTRA equipe nao anexa (captacao fica igual)',
  e IS NOT NULL AND pg_temp.est('PN1') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e = 'Captação não disponível'),
  e || ' ' || pg_temp.est('PN1')) FROM _e;
UPDATE _e SET e = pg_temp.papel('GX', 'PN1', 2, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: gestor de OUTRA equipe nao anexa',
  e IS NOT NULL AND pg_temp.est('PN1') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e = 'Captação não disponível'),
  e || ' ' || pg_temp.est('PN1')) FROM _e;
UPDATE _e SET e = pg_temp.papel('GA', 'PN2', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: com envelope Clicksign ATIVO nao anexa',
  e IS NOT NULL AND pg_temp.est('PN2') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e LIKE 'Contrato assinado não pode ser anexado agora%'),
  e || ' ' || pg_temp.est('PN2')) FROM _e;
UPDATE _e SET e = pg_temp.papel('CA', 'PN3', 1, pg_temp.h(-1));
SELECT pg_temp.t(false, 'negativo: data FUTURA recusada',
  e IS NOT NULL AND pg_temp.est('PN3') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e LIKE 'Informe a data de assinatura%futura%'),
  e || ' ' || pg_temp.est('PN3')) FROM _e;
UPDATE _e SET e = pg_temp.papel('CA', 'PN3', 2, '1999-12-31');
SELECT pg_temp.t(false, 'negativo: data anterior a 01/01/2000 recusada',
  e IS NOT NULL AND pg_temp.est('PN3') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e LIKE 'Informe a data de assinatura%2000%'),
  e) FROM _e;
UPDATE _e SET e = pg_temp.papel('CA', 'PN3', 3, NULL);
SELECT pg_temp.t(false, 'negativo: sem data recusado',
  e IS NOT NULL AND pg_temp.est('PN3') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e LIKE 'Informe a data de assinatura%'), e) FROM _e;
UPDATE _e SET e = pg_temp.papel('BA', 'PN4', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: admin de OUTRA organizacao nao anexa',
  e IS NOT NULL AND pg_temp.est('PN4') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e = 'Captação não disponível'), e) FROM _e;
UPDATE _e SET e = pg_temp.papel('CB', 'PN4', 2, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: corretor de OUTRA organizacao nao anexa',
  e IS NOT NULL AND pg_temp.est('PN4') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e = 'Captação não disponível'), e) FROM _e;
UPDATE _e SET e = pg_temp.papel('AA', 'PB1x', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: admin da A nao anexa na captacao da B',
  e IS NOT NULL AND pg_temp.est('PB1x') = 'em_assinatura|-|0|0', e) FROM _e;
UPDATE _e SET e = pg_temp.papel('GA', 'PQ1', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: captacao ainda enviada (nao foi para assinatura) nao anexa',
  e IS NOT NULL AND pg_temp.est('PQ1') = 'enviada|-|0|0' AND (NOT pg_temp.depois() OR e LIKE 'Contrato assinado não pode ser anexado agora%'), e) FROM _e;
UPDATE _e SET e = pg_temp.papel('CA', 'PM1', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: cadastro manual nao usa esta porta',
  e IS NOT NULL AND pg_temp.st('PM1') = 'enviada|-' AND (NOT pg_temp.depois() OR e LIKE 'No cadastro manual%'), e) FROM _e;
-- Chamada direta de exclusive_register_document('assinado') no fluxo normal continua recusada (sem anexo órfão).
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_register_document(%L, %L, 0, %L, %L)',
  pg_temp.cap('PN5'), 'assinado', pg_temp.objeto('PN5', 1), 'assinado.pdf'));
SELECT pg_temp.t(false, 'negativo: register_document(assinado) DIRETO no fluxo normal continua recusado (nada anexado)',
  e LIKE 'No fluxo normal o contrato assinado chega pela Clicksign%' AND pg_temp.est('PN5') = 'em_assinatura|-|0|0', e) FROM _e;
-- Forjar a marca da porta numa chamada direta não adianta para quem não pode (corretor de outra equipe).
UPDATE _e SET e = pg_temp.faz('CX', format('SELECT set_config(%L, %L, true), public.exclusive_register_document(%L, %L, 0, %L, %L)',
  'exclusive.anexo_papel', pg_temp.cap('PN5')::text, pg_temp.cap('PN5'), 'assinado', pg_temp.objeto('PN5', 2), 'assinado.pdf'));
SELECT pg_temp.t(false, 'negativo: marca da porta forjada por corretor de outra equipe -> recusado', e IS NOT NULL AND pg_temp.est('PN5') = 'em_assinatura|-|0|0', e) FROM _e;
-- Marca forjada pelo próprio captador numa chamada direta: anexaria sem aprovar? Tem de ficar bloqueado o "anexado e não
-- aprovado": o anexo direto sem a porta nunca grava 'assinado' (fase depois: só a porta aprova junto).
UPDATE _e SET e = pg_temp.faz('CA', format('SELECT set_config(%L, %L, true), public.exclusive_register_document(%L, %L, 0, %L, %L)',
  'exclusive.anexo_papel', pg_temp.cap('PN6')::text, pg_temp.cap('PN6'), 'assinado', pg_temp.objeto('PN6', 1), 'assinado.pdf'));
SELECT pg_temp.t(false, 'negativo: captador que forja a marca e chama register_document direto nao deixa assinado sem aprovar',
  pg_temp.est('PN6') IN ('em_assinatura|-|0|0') , coalesce(e, 'sem erro') || ' ' || pg_temp.est('PN6')) FROM _e;
-- exclusive_aprovar_auto continua interna.
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_aprovar_auto(%L, ''papel'')', pg_temp.cap('PN7')));
SELECT pg_temp.t(false, 'negativo: exclusive_aprovar_auto(papel) continua interna (authenticated sem EXECUTE)',
  e LIKE 'permission denied%' AND pg_temp.est('PN7') = 'em_assinatura|-|0|0', e) FROM _e;
-- Sem contrato gerado não anexa.
DELETE FROM public.exclusive_documents WHERE capture_id = pg_temp.cap('PN8') AND kind = 'gerado';
UPDATE _e SET e = pg_temp.papel('GA', 'PN8', 1, pg_temp.h(1));
SELECT pg_temp.t(false, 'negativo: sem o PDF gerado nao anexa',
  e IS NOT NULL AND pg_temp.est('PN8') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e LIKE 'Gere o PDF%'), e) FROM _e;
-- Arquivo que não está no Storage (ou não é PDF) não anexa.
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.exclusive_anexar_assinado_papel(%L, %L, %L, %L::date)',
  pg_temp.cap('PN9'), pg_temp.pdf(pg_temp.cap('PN9'), 9), 'x.pdf', pg_temp.h(1)));
SELECT pg_temp.t(false, 'negativo: arquivo ausente no Storage -> recusado e nada aprovado',
  e IS NOT NULL AND pg_temp.est('PN9') = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e = 'Arquivo ausente ou formato inválido'), e) FROM _e;

-- 3) Tudo ou nada: erro injetado na aprovação desfaz o anexo e a data ----------------------------------------------
CREATE TEMP TABLE _inj (e text, est text);
DO $$
DECLARE _r text; _s text;
BEGIN
  BEGIN
    CREATE OR REPLACE FUNCTION public.exclusive_aprovar_auto(_id uuid, _origem text) RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$ BEGIN RAISE EXCEPTION 'falha injetada'; END $f$;
    _r := pg_temp.papel('GA', 'PI1', 1, pg_temp.h(1));
    _s := pg_temp.est('PI1');
    RAISE EXCEPTION 'desfaz_injecao';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'desfaz_injecao' THEN _r := 'ERRO-MONTAGEM: ' || SQLERRM; END IF;
  END;
  INSERT INTO _inj VALUES (_r, _s);
END $$;
SELECT pg_temp.t(false, 'tudo ou nada: falha na aprovacao -> nada anexado, sem data, status igual',
  e IS NOT NULL AND est = 'em_assinatura|-|0|0' AND (NOT pg_temp.depois() OR e LIKE '%falha injetada%'), concat_ws(' ', e, est)) FROM _inj;

-- 4) Storage: quem pode anexar sobe o PDF; os demais não --------------------------------------------------------------
UPDATE _e SET e = pg_temp.sobe('CA', 'PS1', 5);
SELECT pg_temp.t(true, 'storage: captador sobe o PDF do assinado em papel (em_assinatura, sem envelope)', e IS NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.sobe('GA', 'PS1', 6);
SELECT pg_temp.t(false, 'storage: gestor da equipe sobe o PDF (como antes)', e IS NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.sobe('CX', 'PS2', 5);
SELECT pg_temp.t(false, 'storage: corretor de outra equipe NAO sobe', e IS NOT NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.sobe('CB', 'PS2', 6);
SELECT pg_temp.t(false, 'storage: corretor de outra organizacao NAO sobe', e IS NOT NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.sobe('CA', 'PN2', 5);
SELECT pg_temp.t(false, 'storage: captador NAO sobe com envelope ativo', e IS NOT NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.sobe('CA', 'PQ1', 5);
SELECT pg_temp.t(false, 'storage: captador NAO sobe com a captacao ainda enviada', e IS NOT NULL, e) FROM _e;
-- Jornada do captador pela tela: sobe (RLS) + porta -> aprovada.
UPDATE _e SET e = coalesce(pg_temp.sobe('CA', 'PS3', 1), pg_temp.faz('CA', format(
  'SELECT public.exclusive_anexar_assinado_papel(%L, %L, %L, %L::date)', pg_temp.cap('PS3'), pg_temp.pdf(pg_temp.cap('PS3'), 1),
  'contrato.pdf', pg_temp.h(4))));
SELECT pg_temp.t(true, 'tela do captador: sobe pelo Storage + anexa -> aprovada', e IS NULL AND pg_temp.est('PS3') = 'aprovada|' || pg_temp.h(4) || '|1|1',
  coalesce(e, '') || ' ' || pg_temp.est('PS3')) FROM _e;

-- 5) Item 5: TODA opção de "Como vai ser assinado?" chega à aprovação -------------------------------------------------
-- Papel: gestor escolhe "Manual – papel" (transition 'assinatura') -> em_assinatura -> captador anexa -> aprovada.
UPDATE _e SET e = coalesce(pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, ''assinatura'')', pg_temp.cap('JP'))),
  pg_temp.papel('CA', 'JP', 1, pg_temp.h(0)));
SELECT pg_temp.t(true, 'jornada PAPEL: escolha papel -> anexar com data -> aprovada', e IS NULL AND pg_temp.est('JP') LIKE 'aprovada|%|1|1',
  coalesce(e, '') || ' ' || pg_temp.est('JP')) FROM _e;
-- Clicksign, a partir da ESCOLHA (rodada 2): gestor autoriza (clicksign_capture_authorize) -> a edge reserva o envelope
-- (INSERT 'sending' como service_role, o que a edge faz) -> provedor simulado devolve as chaves -> clicksign_mark_sent
-- (em_assinatura) -> webhook "todos assinaram" -> aprovada. Nenhum envelope é semeado pronto.
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.clicksign_capture_authorize(%L)', pg_temp.cap('JC')));
SELECT pg_temp.t(false, 'jornada CLICKSIGN 1/4: escolha Clicksign -> envio autorizado ao gestor', e IS NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.reserva(pg_temp.cap('JC'));
SELECT pg_temp.t(false, 'jornada CLICKSIGN 2/4: reserva do envelope (sending) aceita com a captacao enviada', e IS NULL, e) FROM _e;
UPDATE _e SET e = pg_temp.erro_sql(format($s$
  UPDATE public.clicksign_envelopes SET envelope_key = gen_random_uuid()::text, document_key = gen_random_uuid()::text
   WHERE capture_id = %L; SELECT public.clicksign_mark_sent((SELECT id FROM public.clicksign_envelopes WHERE capture_id = %L))$s$,
  pg_temp.cap('JC'), pg_temp.cap('JC')));
SELECT pg_temp.t(false, 'jornada CLICKSIGN 3/4: provedor simulado ativou -> mark_sent -> em_assinatura', e IS NULL AND pg_temp.st('JC') = 'em_assinatura|-',
  coalesce(e, '') || ' ' || pg_temp.st('JC')) FROM _e;
INSERT INTO storage.objects (bucket_id, name, metadata)
  VALUES ('exclusive-captures', pg_temp.pdf(pg_temp.cap('JC'), 1), '{"mimetype":"application/pdf"}'::jsonb) ON CONFLICT DO NOTHING;
UPDATE _e SET e = pg_temp.webhook(pg_temp.cap('JC'));
SELECT pg_temp.t(false, 'jornada CLICKSIGN 4/4: todos assinam (webhook) -> aprovada', e = 'attached' AND pg_temp.est('JC') LIKE 'aprovada|%|1|1',
  e || ' ' || pg_temp.est('JC')) FROM _e;
-- Depois de anexado no papel, a Clicksign não volta a ser oferecida (clicksign_capture_authorize recusa).
UPDATE _e SET e = pg_temp.faz('GA', format('SELECT public.clicksign_capture_authorize(%L)', pg_temp.cap('PP2')));
SELECT pg_temp.t(true, 'apos anexar no papel, enviar pela Clicksign e recusado', e IS NOT NULL, e) FROM _e;

-- 6) Rodada 2 — aviso durável na fila (sem navegador): destinos, opt-out e uma entrega lógica ------------------------
-- PP1 foi anexada pelo captador CA: avisa o líder GA, o co-líder CL e o admin AA; nunca CA, GX, CX nem a org B.
SELECT pg_temp.t(true, 'aviso papel: fila do WhatsApp = lider, co-lider e admin (nao o captador que agiu, nem outra equipe/org)',
  pg_temp.fila('PP1') = 'AA:aprovada_papel,CL:aprovada_papel,GA:aprovada_papel', pg_temp.fila('PP1'));
SELECT pg_temp.t(true, 'aviso papel: sino para os mesmos 3 (lider, co-lider, admin)', pg_temp.sino('PP1') = 'AA,CL,GA', pg_temp.sino('PP1'));
-- PP2 foi anexada pelo gestor GA: ele não avisa a si mesmo.
SELECT pg_temp.t(true, 'aviso papel: quem anexou (gestor) nao e avisado de si mesmo', pg_temp.fila('PP2') = 'AA:aprovada_papel,CL:aprovada_papel'
  AND pg_temp.sino('PP2') = 'AA,CL', pg_temp.fila('PP2') || ' ' || pg_temp.sino('PP2'));
-- Idempotência: repetir o aviso da MESMA transição não cria linha nem sino.
CREATE TEMP TABLE _av (n text);
INSERT INTO _av SELECT pg_temp.erro_sql(format('SELECT public.exclusive_aviso_aprovada_papel(%L, %L)', pg_temp.cap('PP1'), pg_temp.id('CA')));
SELECT pg_temp.t(true, 'aviso papel: repetir o aviso da mesma transicao nao duplica (fila e sino iguais)',
  n IS NULL AND pg_temp.fila('PP1') = 'AA:aprovada_papel,CL:aprovada_papel,GA:aprovada_papel' AND pg_temp.sino('PP1') = 'AA,CL,GA',
  coalesce(n, '') || ' ' || pg_temp.fila('PP1')) FROM _av;
-- A rotina de 5 min (service_role) lê as linhas do papel com a captação, o rótulo e o opt-out (notificar_whatsapp).
UPDATE public.user_roles SET notificar_whatsapp = false WHERE user_id = pg_temp.id('CL');
CREATE TEMP TABLE _pend (r text);
DO $$
DECLARE _r text;
BEGIN
  BEGIN
    SET LOCAL ROLE service_role;
    EXECUTE $q$SELECT string_agg(k.k || ':' || p.evento || ':' || (p.ref_id = $1)::text || ':' || p.rotulo || ':' || p.quer_whatsapp::text
      || ':' || p.env_status, ',' ORDER BY k.k) FROM public.clicksign_whatsapp_pendentes(200) p
      JOIN public.clicksign_whatsapp_fila f ON f.id = p.id JOIN _ids k ON k.v = f.user_id WHERE p.evento = 'aprovada_papel'
      AND p.ref_id = $1$q$ INTO _r USING pg_temp.cap('PP1');
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := 'ERRO ' || SQLERRM;
  END;
  RESET ROLE;
  INSERT INTO _pend VALUES (_r);
END $$;
UPDATE public.user_roles SET notificar_whatsapp = true WHERE user_id = pg_temp.id('CL');
SELECT pg_temp.t(true, 'aviso papel: rotina le as 3 linhas com a captacao e o rotulo; co-lider que desligou o WhatsApp vem com quer_whatsapp=false',
  r = 'AA:aprovada_papel:true:Captação #' || upper(left(pg_temp.cap('PP1')::text, 8)) || ':true:papel,'
   || 'CL:aprovada_papel:true:Captação #' || upper(left(pg_temp.cap('PP1')::text, 8)) || ':false:papel,'
   || 'GA:aprovada_papel:true:Captação #' || upper(left(pg_temp.cap('PP1')::text, 8)) || ':true:papel', r) FROM _pend;
-- Linha do papel só existe com captação + transição: sem isso o banco recusa (CHECK).
UPDATE _av SET n = pg_temp.erro_sql(format($s$INSERT INTO public.clicksign_whatsapp_fila (organization_id, evento, user_id)
  VALUES (%L, 'aprovada_papel', %L)$s$, pg_temp.id('A'), pg_temp.id('GA')));
SELECT pg_temp.t(true, 'aviso papel: linha da fila sem captacao/transicao e recusada (CHECK)', n LIKE '%clicksign_whatsapp_fila_papel_check%', n) FROM _av;
-- Falha no enfileiramento DEVE desfazer anexo e aprovação na mesma transação: nunca aprovar sem aviso durável.
CREATE TEMP TABLE _inj2 (e text, est text);
DO $$
DECLARE _r text; _s text;
BEGIN
  BEGIN
    CREATE OR REPLACE FUNCTION public.exclusive_aviso_aprovada_papel(_id uuid, _ator uuid) RETURNS integer
      LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$ BEGIN RAISE EXCEPTION 'aviso injetado'; END $f$;
    _r := pg_temp.papel('CA', 'PI2', 1, pg_temp.h(1));
    _s := pg_temp.est('PI2');
    RAISE EXCEPTION 'desfaz_injecao';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'desfaz_injecao' THEN _r := 'ERRO-MONTAGEM: ' || SQLERRM; END IF;
  END;
  INSERT INTO _inj2 VALUES (_r, _s);
END $$;
SELECT pg_temp.t(true, 'aviso papel: falha ao enfileirar DESFAZ aprovacao, anexo e data (nunca perde aviso)',
  pg_temp.depois() AND e IS NOT NULL AND est = 'em_assinatura|-|0|0', concat_ws(' ', e, est)) FROM _inj2;

-- 7) Rodada 2 — papel × Clicksign nunca avançam juntos (as duas ordens; concorrência real em run-…-concorrencia.sh) ---
-- Ordem A: o papel aprova primeiro; a reserva do envelope (antes de qualquer chamada ao provedor) é recusada.
UPDATE _e SET e = pg_temp.papel('CA', 'PR1', 1, pg_temp.h(1));
UPDATE _e SET e = coalesce(e, '') || '|' || coalesce(pg_temp.reserva(pg_temp.cap('PR1')), 'aceita');
SELECT pg_temp.t(true, 'ordem papel->Clicksign: papel aprova e a reserva do envelope e recusada (nada vai ao provedor)',
  e LIKE '|MXC01 %' AND pg_temp.est('PR1') LIKE 'aprovada|%|1|1'
  AND (SELECT count(*) FROM public.clicksign_envelopes WHERE capture_id = pg_temp.cap('PR1')) = 0, e) FROM _e;
-- Ordem B: a reserva vem primeiro (sending); o papel vê o envelope ativo e recusa, sem anexo.
UPDATE _e SET e = coalesce(pg_temp.reserva(pg_temp.cap('PR2')), 'aceita');
UPDATE _e SET e = e || '|' || coalesce(pg_temp.papel('CA', 'PR2', 1, pg_temp.h(1)), 'anexou');
SELECT pg_temp.t(false, 'ordem Clicksign->papel: reserva aceita e o papel e recusado (envelope em envio), sem anexo',
  e LIKE 'aceita|%' AND e NOT LIKE '%anexou' AND pg_temp.est('PR2') = 'em_assinatura|-|0|0'
  AND (NOT pg_temp.depois() OR e LIKE 'aceita|Contrato assinado não pode ser anexado agora%'), e) FROM _e;
-- Venda continua igual: a trava nova só olha captação.
SELECT pg_temp.t(false, 'reserva de envelope de venda nao passa pela trava da captacao',
  (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE t.tgrelid = 'public.clicksign_envelopes'::regclass
    AND t.tgname = 'clicksign_envelope_captacao_reserva' AND pg_get_functiondef(p.oid) LIKE '%NEW.origem IS DISTINCT FROM ''captacao''%')
  = CASE WHEN pg_temp.depois() THEN 1 ELSE 0 END, NULL);

-- 8) Limpeza: a suíte roda 2 vezes na mesma transação ----------------------------------------------------------------
DO $$
DECLARE _ids uuid[] := ARRAY(SELECT pg_temp.cap(n) FROM unnest(ARRAY['PP1','PP2','PP3','PN1','PN2','PN3','PN4','PN5','PN6','PN7',
  'PN8','PN9','PI1','PI2','PS1','PS2','PS3','PE1','PQ1','PM1','PB1x','JP','JC','PT1','PR1','PR2']) n);
BEGIN
  SET LOCAL session_replication_role = replica;
  BEGIN
    EXECUTE 'DELETE FROM public.clicksign_whatsapp_fila WHERE capture_id = ANY($1)' USING _ids;
  EXCEPTION WHEN undefined_column THEN NULL; -- fase antes: a coluna ainda não existe
  END;
  DELETE FROM public.clicksign_whatsapp_fila WHERE envelope_id IN (SELECT id FROM public.clicksign_envelopes WHERE capture_id = ANY(_ids));
  DELETE FROM public.notifications WHERE exclusive_capture_id = ANY(_ids);
  DELETE FROM public.clicksign_envelopes WHERE capture_id = ANY(_ids);
  DELETE FROM public.exclusive_history WHERE capture_id = ANY(_ids);
  DELETE FROM public.exclusive_documents WHERE capture_id = ANY(_ids);
  DELETE FROM public.exclusive_captures WHERE id = ANY(_ids);
  DELETE FROM storage.objects WHERE bucket_id = 'exclusive-captures' AND split_part(name, '/', 2) = ANY(_ids::text[])
    AND split_part(name, '/', 1) IN (pg_temp.id('A')::text, pg_temp.id('B')::text);
  DELETE FROM public.photo_history WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
  DELETE FROM public.photo_vouchers WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
  SET LOCAL session_replication_role = origin;
END $$;
DROP TABLE IF EXISTS _e, _inj, _inj2, _av, _pend;
