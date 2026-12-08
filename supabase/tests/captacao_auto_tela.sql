-- Suíte da F2 "tela do corretor" (SPEC t_29c5d321 §12 T15–T16, T21–T26 lado banco, matriz §8; cartão t_e37cca2b;
-- decisão B de Denis 08/12: só a–d bloqueiam, o resto aprova com selo). HOMOLOGAÇÃO, transação DESFEITA pelo runner
-- run-captacao-auto-tela.sh. Pré-requisito: base do PR3b + helpers da F1 (cabeçalho de captacao_auto_medir.sql) +
-- migrations F1 e F2 aplicadas. Dados 100% fictícios.
-- 'valendo' ainda não pode ser ligado por exclusive_auto_set_modo (F3); aqui a linha de config é gravada direto
-- (dono da transação), só dentro desta transação desfeita.
CREATE OR REPLACE FUNCTION pg_temp.modo(_org text, _modo text) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO public.exclusive_auto_config (organization_id, modo) VALUES (pg_temp.id(_org), _modo)
  ON CONFLICT (organization_id) DO UPDATE SET modo = excluded.modo $c$;
-- Captação manual já 'enviada' (estado em que as RPCs de data valem), com contrato e leitura gravada.
CREATE OR REPLACE FUNCTION pg_temp.enviada(_nome text, _captor text DEFAULT 'CA', _ajuste jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql AS $c$
BEGIN
  PERFORM pg_temp.manual(_nome, _captor);
  UPDATE public.exclusive_captures SET status = 'enviada' WHERE id = pg_temp.cap(_nome);
  IF _ajuste IS NOT NULL THEN PERFORM pg_temp.grava(_nome, _ajuste); END IF;
END $c$;
CREATE OR REPLACE FUNCTION pg_temp.sso(_k text, _nome text, _d date) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_set_signed_on(%L, %L)', pg_temp.cap(_nome), _d)) $c$;
CREATE OR REPLACE FUNCTION pg_temp.cfd(_k text, _nome text, _d date) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_confirmar_data_assinatura(%L, %L, %L)', pg_temp.cap(_nome), _d, _d)) $c$;
CREATE OR REPLACE FUNCTION pg_temp.inf(_k text, _nome text, _d date) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_auto_informar_data(%L, %L)', pg_temp.cap(_nome), _d)) $c$;
CREATE OR REPLACE FUNCTION pg_temp.eg(_k text, _nome text, _errada boolean DEFAULT false) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_auto_enviar_gestor(%L, %L)', pg_temp.cap(_nome), _errada)) $c$;
CREATE OR REPLACE FUNCTION pg_temp.tela(_nome text, _quem text) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT pg_temp.v(_quem, format('public.exclusive_auto_tela(%L)', pg_temp.cap(_nome))) $c$;
CREATE OR REPLACE FUNCTION pg_temp.ult(_nome text) RETURNS public.exclusive_auto_registro LANGUAGE sql AS $c$
  SELECT r FROM public.exclusive_auto_registro r WHERE r.capture_id = pg_temp.cap(_nome) ORDER BY r.criado_em DESC, r.id LIMIT 1 $c$;
CREATE OR REPLACE FUNCTION pg_temp.lt(_nome text) RETURNS public.exclusive_auto_leitura LANGUAGE sql AS $c$
  SELECT l FROM public.exclusive_auto_leitura l WHERE l.capture_id = pg_temp.cap(_nome) $c$;
CREATE OR REPLACE FUNCTION pg_temp.so(_nome text) RETURNS date LANGUAGE sql AS $c$
  SELECT signed_on FROM public.exclusive_captures WHERE id = pg_temp.cap(_nome) $c$;

-- ============ T15 'valendo': captador NÃO altera data que veio da leitura; gestor altera ============
SELECT pg_temp.modo('A', 'valendo');
SELECT pg_temp.enviada('F2V1');                                         -- leitura com data do registro (h-10)
SELECT pg_temp.acao('t15a', pg_temp.sso('CA', 'F2V1', pg_temp.h(5)));
SELECT pg_temp.acao('t15b', pg_temp.cfd('CA', 'F2V1', pg_temp.h(5)));
SELECT pg_temp.ok('T15 valendo: captador chama exclusive_set_signed_on em data lida -> negado',
  pg_temp.e('t15a') = 'A data veio do contrato assinado: só o gestor corrige' AND pg_temp.so('F2V1') IS NULL, pg_temp.e('t15a'));
SELECT pg_temp.ok('T15 valendo: captador chama exclusive_confirmar_data_assinatura em data lida -> negado',
  pg_temp.e('t15b') = 'A data veio do contrato assinado: só o gestor corrige' AND pg_temp.so('F2V1') IS NULL, pg_temp.e('t15b'));
SELECT pg_temp.acao('t15c', pg_temp.sso('GA', 'F2V1', pg_temp.h(5)));
SELECT pg_temp.ok('T15 valendo: gestor do time corrige pela exclusive_set_signed_on -> ok',
  pg_temp.e('t15c') IS NULL AND pg_temp.so('F2V1') = pg_temp.h(5), coalesce(pg_temp.e('t15c'), 'ok'));
SELECT pg_temp.acao('t15d', pg_temp.cfd('AA', 'F2V1', pg_temp.h(6)));
SELECT pg_temp.ok('T15 valendo: admin corrige pela exclusive_confirmar_data_assinatura -> ok (tela de gestor)',
  pg_temp.e('t15d') IS NULL AND pg_temp.so('F2V1') = pg_temp.h(6), coalesce(pg_temp.e('t15d'), 'ok'));
SELECT pg_temp.ok('T15 gestor corrige: data_fonte da leitura NAO muda (continua registro)',
  (pg_temp.lt('F2V1')).data_fonte = 'registro', (pg_temp.lt('F2V1')).data_fonte);
-- Fora da trava: leitura sem data (caso a), leitura 'corretor', sem leitura, so_registrar, desligado: como hoje.
SELECT pg_temp.enviada('F2V2', 'CA', jsonb_build_object('data_registro', null, 'data_base', null, 'data_fonte', null));
SELECT pg_temp.acao('t15e', pg_temp.sso('CA', 'F2V2', pg_temp.h(5)));
SELECT pg_temp.ok('T15 valendo, leitura SEM data: captador informa como hoje (set_signed_on ok)',
  pg_temp.e('t15e') IS NULL AND pg_temp.so('F2V2') = pg_temp.h(5), coalesce(pg_temp.e('t15e'), 'ok'));
SELECT pg_temp.enviada('F2V3', 'CA', NULL);                              -- sem leitura nenhuma
SELECT pg_temp.acao('t15f', pg_temp.cfd('CA', 'F2V3', pg_temp.h(5)));
SELECT pg_temp.ok('T15 valendo, SEM leitura: captador confirma como hoje (confirmar ok)',
  pg_temp.e('t15f') IS NULL AND pg_temp.so('F2V3') = pg_temp.h(5), coalesce(pg_temp.e('t15f'), 'ok'));
SELECT pg_temp.modo('A', 'so_registrar');
SELECT pg_temp.enviada('F2S1');
SELECT pg_temp.acao('t15g', pg_temp.sso('CA', 'F2S1', pg_temp.h(5)));
SELECT pg_temp.acao('t15h', pg_temp.cfd('CA', 'F2S1', pg_temp.h(4)));
SELECT pg_temp.ok('T15/T26 so_registrar: captador altera a data como hoje (set_signed_on e confirmar ok)',
  pg_temp.e('t15g') IS NULL AND pg_temp.e('t15h') IS NULL AND pg_temp.so('F2S1') = pg_temp.h(4),
  coalesce(pg_temp.e('t15g'), '') || coalesce(pg_temp.e('t15h'), ''));
SELECT pg_temp.modo('A', 'desligado');
SELECT pg_temp.acao('t15i', pg_temp.sso('CA', 'F2S1', pg_temp.h(3)));
SELECT pg_temp.ok('T15 desligado: captador altera a data como hoje',
  pg_temp.e('t15i') IS NULL AND pg_temp.so('F2S1') = pg_temp.h(3), coalesce(pg_temp.e('t15i'), 'ok'));
DELETE FROM public.exclusive_auto_config WHERE organization_id = pg_temp.id('A');
SELECT pg_temp.acao('t15j', pg_temp.sso('CA', 'F2S1', pg_temp.h(2)));
SELECT pg_temp.ok('T15 org sem linha de config (= so_registrar): captador altera como hoje',
  pg_temp.e('t15j') IS NULL AND pg_temp.so('F2S1') = pg_temp.h(2), coalesce(pg_temp.e('t15j'), 'ok'));
-- Leitura de documento ANTIGO (contrato trocado depois): não trava (o avaliador já trata como sem leitura).
SELECT pg_temp.modo('A', 'valendo');
SELECT pg_temp.enviada('F2V4');
UPDATE public.exclusive_documents SET storage_path = replace(storage_path, 'assinado.pdf', 'assinado-novo.pdf')
  WHERE id = pg_temp.doc_id('F2V4');
SELECT pg_temp.acao('t15k', pg_temp.sso('CA', 'F2V4', pg_temp.h(5)));
SELECT pg_temp.ok('T15 leitura de documento antigo (contrato trocado) nao trava a data',
  pg_temp.e('t15k') IS NULL, coalesce(pg_temp.e('t15k'), 'ok'));
-- Captação NÃO manual (normal, Clicksign) nunca trava, mesmo em valendo.
SELECT pg_temp.nova('F2N1', 'A', 'CA', 'enviada', false, NULL);
SELECT pg_temp.doc('F2N1', 'gerado', pg_temp.h(8)), pg_temp.doc('F2N1', 'assinado', pg_temp.h(7));
SELECT pg_temp.acao('t15l', pg_temp.sso('CA', 'F2N1', pg_temp.h(7)));
SELECT pg_temp.ok('T15 captacao normal (nao manual) em valendo: captador como hoje',
  pg_temp.e('t15l') IS NULL, coalesce(pg_temp.e('t15l'), 'ok'));
SELECT pg_temp.ok('T15 exclusive_auto_data_travada nao e chamavel pelo app (authenticated/anon/service_role)',
  NOT has_function_privilege('authenticated', 'public.exclusive_auto_data_travada(uuid)', 'execute')
  AND NOT has_function_privilege('anon', 'public.exclusive_auto_data_travada(uuid)', 'execute')
  AND NOT has_function_privilege('service_role', 'public.exclusive_auto_data_travada(uuid)', 'execute'));

-- ============ T16 informar_data: só sem data lida; vira data_fonte='corretor' (G7) ============
SELECT pg_temp.manual('F2I1');
SELECT pg_temp.grava('F2I1', jsonb_build_object('data_registro', null, 'data_base', null, 'data_fonte', null));
SELECT pg_temp.ok('T16 antes: leitura sem data -> bloqueio a', pg_temp.arr(pg_temp.av('F2I1'), 'bloqueios') = 'a',
  pg_temp.arr(pg_temp.av('F2I1'), 'bloqueios'));
SELECT pg_temp.ok('T16 negativo: ' || x.k || ' nao informa a data da captacao de CA',
  pg_temp.inf(x.k, 'F2I1', pg_temp.h(12)) = 'Ação não permitida', pg_temp.inf(x.k, 'F2I1', pg_temp.h(12)))
  FROM unnest(ARRAY['GA','AA','PM','CX','TL','BA','LA']) x(k);
SELECT pg_temp.ok('T16 anon nao informa a data', pg_temp.anon(format('SELECT public.exclusive_auto_informar_data(%L, %L)',
  pg_temp.cap('F2I1'), pg_temp.h(12))) LIKE '%permission denied%');
SELECT pg_temp.ok('T16 data futura recusada', pg_temp.inf('CA', 'F2I1', pg_temp.h(-1)) LIKE 'Data de assinatura inválida%');
SELECT pg_temp.acao('t16', pg_temp.inf('CA', 'F2I1', pg_temp.h(12)));
SELECT pg_temp.ok('T16 captador informa: data_base = informada, data_fonte = corretor',
  pg_temp.e('t16') IS NULL AND (pg_temp.lt('F2I1')).data_base = pg_temp.h(12) AND (pg_temp.lt('F2I1')).data_fonte = 'corretor',
  coalesce(pg_temp.e('t16'), (pg_temp.lt('F2I1')).data_fonte));
SELECT pg_temp.ok('T16 depois: sem bloqueio a, motivo G7 (aprova com selo)',
  pg_temp.arr(pg_temp.av('F2I1'), 'bloqueios') = '' AND pg_temp.arr(pg_temp.av('F2I1'), 'motivos_gestor') = 'G7'
  AND pg_temp.av('F2I1')->>'destino' = 'selo', pg_temp.av('F2I1')::text);
SELECT pg_temp.acao('t16b', pg_temp.inf('CA', 'F2I1', pg_temp.h(13)));
SELECT pg_temp.ok('T16 corretor pode corrigir a propria data digitada (continua corretor/G7)',
  pg_temp.e('t16b') IS NULL AND (pg_temp.lt('F2I1')).data_base = pg_temp.h(13) AND (pg_temp.lt('F2I1')).data_fonte = 'corretor');
SELECT pg_temp.manual('F2I2'); SELECT pg_temp.grava('F2I2');
SELECT pg_temp.ok('T16 leitura COM data (registro): informar_data negado e data intacta',
  pg_temp.inf('CA', 'F2I2', pg_temp.h(3)) = 'A data veio do contrato assinado: só o gestor corrige'
  AND (pg_temp.lt('F2I2')).data_base = pg_temp.h(10) AND (pg_temp.lt('F2I2')).data_fonte = 'registro');
SELECT pg_temp.manual('F2I3');
SELECT pg_temp.ok('T16 sem leitura: informar_data pede nova leitura',
  pg_temp.inf('CA', 'F2I3', pg_temp.h(3)) LIKE 'O contrato ainda não foi lido%', pg_temp.inf('CA', 'F2I3', pg_temp.h(3)));
SELECT pg_temp.modo('A', 'so_registrar');
SELECT pg_temp.manual('F2I4');
SELECT pg_temp.grava('F2I4', jsonb_build_object('data_registro', null, 'data_base', null, 'data_fonte', null));
SELECT pg_temp.ok('T16/T26 so_registrar: informar_data negado (tela e medicao como hoje)',
  pg_temp.inf('CA', 'F2I4', pg_temp.h(3)) = 'Ação não permitida' AND (pg_temp.lt('F2I4')).data_base IS NULL);
SELECT pg_temp.modo('A', 'valendo');
UPDATE public.exclusive_captures SET status = 'enviada' WHERE id = pg_temp.cap('F2I3');
SELECT pg_temp.ok('T16 captacao ja enviada: informar_data negado', pg_temp.inf('CA', 'F2I3', pg_temp.h(3)) = 'Ação não permitida');

-- ============ Tela: exclusive_auto_tela (matriz §8: quem vê a captação; hash nunca) ============
SELECT pg_temp.ok('TELA ' || x.k || ' na captacao manual I1 de CA (valendo): ' || x.esp,
  CASE x.esp WHEN 've' THEN j->>'modo' = 'valendo' AND (j->'avaliacao'->>'destino') = 'selo'
         AND NOT (j->'avaliacao' ? 'arquivo_sha256') AND j::text NOT LIKE '%' || md5('11144477735') || '%'
       ELSE j->>'erro' = 'Captação não disponível' END, j::text)
  FROM (VALUES ('CA', 've'), ('GA', 've'), ('AA', 've'), ('PM', 've'), ('TL', 'nao ve'), ('CX', 'nao ve'),
               ('GX', 'nao ve'), ('LA', 'nao ve'), ('BA', 'nao ve'), ('CB', 'nao ve'), ('CL', 'nao ve')) x(k, esp),
       LATERAL (SELECT pg_temp.tela('F2I1', x.k) j) s;
SELECT pg_temp.ok('TELA anon: negado', pg_temp.anon(format('SELECT public.exclusive_auto_tela(%L)', pg_temp.cap('F2I1')))
  LIKE '%permission denied%');
SELECT pg_temp.ok('TELA V1 (data do registro) em valendo: data_travada = true; I1 (data do corretor): false',
  (pg_temp.tela('F2V1', 'CA')->>'data_travada')::boolean AND NOT (pg_temp.tela('F2I1', 'CA')->>'data_travada')::boolean);
SELECT pg_temp.modo('A', 'so_registrar');
SELECT pg_temp.ok('TELA/T26 so_registrar: modo so_registrar e SEM avaliacao (tela de hoje)',
  j->>'modo' = 'so_registrar' AND j->'avaliacao' = 'null'::jsonb AND NOT (j->>'data_travada')::boolean, j::text)
  FROM (SELECT pg_temp.tela('F2I1', 'CA') j) s;
DELETE FROM public.exclusive_auto_config WHERE organization_id = pg_temp.id('A');
SELECT pg_temp.ok('TELA org sem config = so_registrar, sem avaliacao',
  j->>'modo' = 'so_registrar' AND j->'avaliacao' = 'null'::jsonb, j::text) FROM (SELECT pg_temp.tela('F2I1', 'CA') j) s;
SELECT pg_temp.modo('A', 'valendo');
SELECT pg_temp.ok('TELA captacao normal: sem avaliacao (so o cadastro manual tem)',
  j->>'manual' = 'false' AND j->'avaliacao' = 'null'::jsonb, j::text) FROM (SELECT pg_temp.tela('F2N1', 'CA') j) s;

-- ============ T21–T23 avisos e/f/g/duplicado: o Enviar principal aprova (com selo), não bloqueia ============
SELECT pg_temp.manual('F2W1');
SELECT pg_temp.grava('F2W1', jsonb_build_object('assinatura_proprietario', false, 'endereco', 'Outra Rua Ficticia 9',
  'proprietarios', jsonb_build_array(pg_temp.pj('529.982.247-25', 'Outro Nome Ficticio'))));
SELECT pg_temp.ok('T21 avaliacao W1: avisos e,f,g; sem bloqueio; destino selo',
  pg_temp.arr(pg_temp.av('F2W1'), 'avisos') = 'e,f,g' AND pg_temp.arr(pg_temp.av('F2W1'), 'bloqueios') = ''
  AND pg_temp.av('F2W1')->>'destino' = 'selo', pg_temp.av('F2W1')::text);
SELECT pg_temp.acao('t21', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('F2W1'), 'enviar')));
SELECT pg_temp.ok('T21–T23 Enviar com avisos: envio aceito, registro com avisos e destino selo, nao por escolha',
  pg_temp.e('t21') IS NULL AND split_part(pg_temp.st('F2W1'), '|', 1) = 'aprovada' AND (pg_temp.ult('F2W1')).destino_previsto = 'selo'
  AND (pg_temp.ult('F2W1')).avisos = ARRAY['e','f','g'] AND NOT (pg_temp.ult('F2W1')).enviado_por_escolha,
  coalesce(pg_temp.e('t21'), split_part(pg_temp.st('F2W1'), '|', 1)));


-- ============ Enviar (botão principal, exclusive_auto_enviar): data da leitura gravada NO SERVIDOR ============
SELECT pg_temp.modo('A', 'valendo');
-- Formulário antigo com outra data (h-30) e signed_on legado (h-40): o envio usa a data da leitura vigente (h-10).
SELECT pg_temp.manual('F2E1', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2E1');
UPDATE public.exclusive_captures SET signed_on = pg_temp.h(40) WHERE id = pg_temp.cap('F2E1');
SELECT pg_temp.ok('ENVIAR negado: ' || x.k, pg_temp.faz(x.k, format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E1')))
  = 'Ação não permitida', pg_temp.faz(x.k, format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E1'))))
  FROM unnest(ARRAY['GA','AA','PM','CX','TL','BA','LA']) x(k);
SELECT pg_temp.ok('ENVIAR anon negado', pg_temp.anon(format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E1')))
  LIKE '%permission denied%');
SELECT pg_temp.acao('e1', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E1'))));
SELECT pg_temp.ok('T25 ENVIAR tudo certo: aprovada com signed_on = data da LEITURA (nao a do formulario antigo nem a legada)',
  pg_temp.e('e1') IS NULL AND pg_temp.st('F2E1') = 'aprovada|' || pg_temp.h(10), coalesce(pg_temp.e('e1'), pg_temp.st('F2E1')));
SELECT pg_temp.ok('T25 ENVIAR historico: enviar + aprovar com a data lida; registro destino auto, nao por escolha',
  pg_temp.nh('F2E1', 'enviar') = 1 AND EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('F2E1')
    AND action = 'aprovar' AND detail LIKE '%(assinado em ' || to_char(pg_temp.h(10), 'DD/MM/YYYY') || ')')
  AND (pg_temp.ult('F2E1')).destino_previsto = 'auto' AND NOT (pg_temp.ult('F2E1')).enviado_por_escolha);
-- Corpo do contrato diferente da última assinatura do registro: vale a do registro (data_base da leitura).
SELECT pg_temp.manual('F2E2'); SELECT pg_temp.grava('F2E2', jsonb_build_object('data_corpo', pg_temp.h(20)));
SELECT pg_temp.acao('e2', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E2'))));
SELECT pg_temp.ok('T25 corpo (h-20) diferente da ultima assinatura (h-10): signed_on = ultima assinatura',
  pg_temp.e('e2') IS NULL AND pg_temp.st('F2E2') = 'aprovada|' || pg_temp.h(10), coalesce(pg_temp.e('e2'), pg_temp.st('F2E2')));
-- Bloqueios: o Enviar principal recusa e NADA muda (status, signed_on, histórico, registro).
SELECT pg_temp.manual('F2E3'); SELECT pg_temp.grava('F2E3', jsonb_build_object('legivel', false));
SELECT pg_temp.acao('e3', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E3'))));
SELECT pg_temp.ok('ENVIAR com bloqueio d: recusado, nada gravado',
  pg_temp.e('e3') LIKE 'Este contrato precisa de correção antes do envio (d)%' AND pg_temp.st('F2E3') = 'rascunho|-'
  AND pg_temp.nh('F2E3', 'enviar') = 0 AND (pg_temp.ult('F2E3')).id IS NULL, coalesce(pg_temp.e('e3'), pg_temp.st('F2E3')));
SELECT pg_temp.manual('F2E4');                                   -- sem leitura nenhuma
SELECT pg_temp.acao('e4', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E4'))));
SELECT pg_temp.ok('ENVIAR sem leitura (bloqueio a): recusado, nada gravado',
  pg_temp.e('e4') LIKE 'Este contrato precisa de correção antes do envio (a)%' AND pg_temp.st('F2E4') = 'rascunho|-'
  AND pg_temp.nh('F2E4', 'enviar') = 0, coalesce(pg_temp.e('e4'), pg_temp.st('F2E4')));
-- Prazo/comissão corrigidos no formulário (caso b) -> nova avaliação libera o envio.
SELECT pg_temp.manual('F2E5', 'CA', jsonb_build_object('condicoes', jsonb_build_object('prazo_dias_numero', '', 'comissao_percentual_numero', '')));
SELECT pg_temp.grava('F2E5', jsonb_build_object('prazo_dias', null, 'comissao', null));
SELECT pg_temp.acao('e5a', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E5'))));
UPDATE public.exclusive_captures SET form_data = form_data || jsonb_build_object('condicoes',
  jsonb_build_object('prazo_dias_numero', '180', 'comissao_percentual_numero', '6')) WHERE id = pg_temp.cap('F2E5');
SELECT pg_temp.acao('e5b', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E5'))));
SELECT pg_temp.ok('ENVIAR bloqueio b: recusado antes; depois de preencher prazo/comissao, aprovado com a data lida',
  pg_temp.e('e5a') LIKE '%(b)%' AND pg_temp.e('e5b') IS NULL AND pg_temp.st('F2E5') = 'aprovada|' || pg_temp.h(10),
  coalesce(pg_temp.e('e5a'), '-') || ' / ' || coalesce(pg_temp.e('e5b'), pg_temp.st('F2E5')));
-- Caso (a) + data informada pelo corretor (G7): aprova com selo e com a data informada.
SELECT pg_temp.manual('F2E6', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(50)::text));
SELECT pg_temp.grava('F2E6', jsonb_build_object('data_registro', null, 'data_base', null, 'data_fonte', null));
SELECT pg_temp.acao('e6i', pg_temp.inf('CA', 'F2E6', pg_temp.h(12)));
SELECT pg_temp.acao('e6', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E6'))));
SELECT pg_temp.ok('ENVIAR depois de informar a data (G7): aprovada com a data informada (h-12), registro selo G7',
  pg_temp.e('e6i') IS NULL AND pg_temp.e('e6') IS NULL AND pg_temp.st('F2E6') = 'aprovada|' || pg_temp.h(12)
  AND (pg_temp.ult('F2E6')).motivos_gestor = ARRAY['G7'] AND (pg_temp.ult('F2E6')).destino_previsto = 'selo',
  coalesce(pg_temp.e('e6i'), pg_temp.e('e6'), pg_temp.st('F2E6')));
-- Troca de arquivo depois da leitura: a leitura antiga não vale (sem leitura -> bloqueio a), nada é aprovado.
SELECT pg_temp.manual('F2E7'); SELECT pg_temp.grava('F2E7');
SET LOCAL session_replication_role = replica;
UPDATE public.exclusive_documents SET storage_path = storage_path || '-trocado' WHERE id = pg_temp.doc_id('F2E7');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.acao('e7', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E7'))));
SELECT pg_temp.ok('ENVIAR depois de trocar o arquivo: leitura antiga ignorada, recusado (a), nada gravado',
  pg_temp.e('e7') LIKE '%(a)%' AND pg_temp.st('F2E7') = 'rascunho|-', coalesce(pg_temp.e('e7'), pg_temp.st('F2E7')));
-- Duplicado com OUTRO corretor (h): aprova com selo e o motivo fica gravado no registro.
SELECT pg_temp.manual('F2D0', 'CL', jsonb_build_object('imovel', jsonb_build_object('endereco', 'Rua Ficticia Duplicada 7', 'municipio', 'Cidade Ficticia')));
SELECT pg_temp.manual('F2D1', 'CA', jsonb_build_object('imovel', jsonb_build_object('endereco', 'Rua Ficticia Duplicada 7', 'municipio', 'Cidade Ficticia')));
SELECT pg_temp.grava('F2D1', jsonb_build_object('endereco', 'Rua Ficticia Duplicada 7'));
SELECT pg_temp.acao('d1', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2D1'))));
SELECT pg_temp.ok('T23 duplicado com outro corretor: aprovada com selo, registro avisos = {h}',
  pg_temp.e('d1') IS NULL AND split_part(pg_temp.st('F2D1'), '|', 1) = 'aprovada' AND (pg_temp.ult('F2D1')).avisos = ARRAY['h']
  AND (pg_temp.ult('F2D1')).destino_previsto = 'selo', coalesce(pg_temp.e('d1'), pg_temp.st('F2D1')));
-- T21–T23 avisos e/f/g pelo Enviar: aprova com selo.
SELECT pg_temp.manual('F2W2');
SELECT pg_temp.grava('F2W2', jsonb_build_object('assinatura_proprietario', false, 'endereco', 'Outra Rua Ficticia 9',
  'proprietarios', jsonb_build_array(pg_temp.pj('529.982.247-25', 'Outro Nome Ficticio'))));
SELECT pg_temp.acao('w2', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2W2'))));
SELECT pg_temp.ok('T21–T23 ENVIAR com avisos e,f,g: aprovada com selo e data lida, registro com os avisos',
  pg_temp.e('w2') IS NULL AND pg_temp.st('F2W2') = 'aprovada|' || pg_temp.h(10) AND (pg_temp.ult('F2W2')).avisos = ARRAY['e','f','g']
  AND (pg_temp.ult('F2W2')).destino_previsto = 'selo', coalesce(pg_temp.e('w2'), pg_temp.st('F2W2')));
-- Captação manual do próprio gestor (GA captador): o mesmo envio vale para ele.
SELECT pg_temp.manual('F2P1', 'GA'); SELECT pg_temp.grava('F2P1');
SELECT pg_temp.acao('p1', pg_temp.faz('GA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2P1'))));
SELECT pg_temp.ok('ENVIAR captacao manual do proprio gestor (GA): aprovada com a data lida',
  pg_temp.e('p1') IS NULL AND pg_temp.st('F2P1') = 'aprovada|' || pg_temp.h(10), coalesce(pg_temp.e('p1'), pg_temp.st('F2P1')));
-- Fora de 'valendo' o Enviar novo não existe: so_registrar, desligado e sem config negam e NADA muda.
SELECT pg_temp.manual('F2E8'); SELECT pg_temp.grava('F2E8');
SELECT pg_temp.modo('A', 'so_registrar');
SELECT pg_temp.acao('e8a', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E8'))));
SELECT pg_temp.modo('A', 'desligado');
SELECT pg_temp.acao('e8b', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E8'))));
DELETE FROM public.exclusive_auto_config WHERE organization_id = pg_temp.id('A');
SELECT pg_temp.acao('e8c', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2E8'))));
SELECT pg_temp.ok('ENVIAR fora de valendo (so_registrar, desligado, sem config): negado e nada gravado',
  pg_temp.e('e8a') = 'Ação não permitida' AND pg_temp.e('e8b') = 'Ação não permitida' AND pg_temp.e('e8c') = 'Ação não permitida'
  AND pg_temp.st('F2E8') = 'rascunho|-' AND (pg_temp.ult('F2E8')).id IS NULL);

-- ============ "Enviar para o gestor" (exclusive_auto_enviar_gestor) ============
SELECT pg_temp.modo('A', 'valendo');
SELECT pg_temp.manual('F2G1');
SELECT pg_temp.grava('F2G1', jsonb_build_object('legivel', false));      -- bloqueio d
SELECT pg_temp.ok('ENVIAR_GESTOR negado: ' || x.k, pg_temp.eg(x.k, 'F2G1') = 'Ação não permitida', pg_temp.eg(x.k, 'F2G1'))
  FROM unnest(ARRAY['GA','AA','PM','CX','TL','BA','LA']) x(k);
SELECT pg_temp.ok('ENVIAR_GESTOR anon negado', pg_temp.anon(format('SELECT public.exclusive_auto_enviar_gestor(%L, false)',
  pg_temp.cap('F2G1'))) LIKE '%permission denied%');
SELECT pg_temp.acao('eg1', pg_temp.eg('CA', 'F2G1'));
SELECT pg_temp.ok('ENVIAR_GESTOR com bloqueio d: vai para enviada (aguarda o gestor), NAO aprova, signed_on intacto',
  pg_temp.e('eg1') IS NULL AND pg_temp.st('F2G1') = 'enviada|-' AND pg_temp.nh('F2G1', 'aprovar') = 0,
  coalesce(pg_temp.e('eg1'), pg_temp.st('F2G1')));
SELECT pg_temp.ok('ENVIAR_GESTOR bloqueio d: historico enviar "Enviada ao gestor pelo corretor" + registro bloqueado por escolha',
  EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('F2G1') AND action = 'enviar'
            AND detail = 'Enviada ao gestor pelo corretor' AND actor_id = pg_temp.id('CA'))
  AND (pg_temp.ult('F2G1')).enviado_por_escolha AND (pg_temp.ult('F2G1')).bloqueios = ARRAY['d']
  AND (pg_temp.ult('F2G1')).destino_previsto = 'bloqueado');
SELECT pg_temp.ok('ENVIAR_GESTOR em captacao ja enviada: negado', pg_temp.eg('CA', 'F2G1') = 'Ação não permitida');
-- Sem leitura E sem data em lugar nenhum (formulário sem data, signed_on vazio): a saída para o gestor funciona.
SELECT pg_temp.manual('F2G6', 'CA', jsonb_build_object('data_assinatura', ''));
SELECT pg_temp.acao('eg6', pg_temp.eg('CA', 'F2G6'));
SELECT pg_temp.ok('ENVIAR_GESTOR sem leitura e sem data nenhuma: enviada, sem data inventada, registro bloqueado {a}',
  pg_temp.e('eg6') IS NULL AND pg_temp.st('F2G6') = 'enviada|-' AND (pg_temp.ult('F2G6')).bloqueios = ARRAY['a']
  AND (pg_temp.ult('F2G6')).destino_previsto = 'bloqueado' AND (pg_temp.ult('F2G6')).enviado_por_escolha,
  coalesce(pg_temp.e('eg6'), pg_temp.st('F2G6')));
-- Leitura sem data (a) e formulário sem data.
SELECT pg_temp.manual('F2G7', 'CA', jsonb_build_object('data_assinatura', ''));
SELECT pg_temp.grava('F2G7', jsonb_build_object('data_registro', null, 'data_base', null, 'data_fonte', null));
SELECT pg_temp.acao('eg7', pg_temp.eg('CA', 'F2G7'));
SELECT pg_temp.ok('ENVIAR_GESTOR leitura sem data (a) e formulario sem data: enviada, signed_on vazio',
  pg_temp.e('eg7') IS NULL AND pg_temp.st('F2G7') = 'enviada|-', coalesce(pg_temp.e('eg7'), pg_temp.st('F2G7')));
-- Vencido (c) e sem prazo (b): também vão ao gestor sem aprovar.
SELECT pg_temp.manual('F2G8'); SELECT pg_temp.grava('F2G8', jsonb_build_object('prazo_dias', 5));
SELECT pg_temp.acao('eg8', pg_temp.eg('CA', 'F2G8'));
SELECT pg_temp.ok('ENVIAR_GESTOR vencido (c): enviada, nao aprovada, registro bloqueado {c}',
  pg_temp.e('eg8') IS NULL AND pg_temp.st('F2G8') = 'enviada|-' AND (pg_temp.ult('F2G8')).bloqueios = ARRAY['c'],
  coalesce(pg_temp.e('eg8'), pg_temp.st('F2G8')));
-- O gestor recebe a captação enviada e pode devolver com orientação (caminho de hoje).
SELECT pg_temp.acao('eg8d', pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, %L, %L)', pg_temp.cap('F2G8'),
  'devolver', 'Anexe o contrato atual')));
SELECT pg_temp.ok('ENVIAR_GESTOR -> gestor devolve com motivo (fluxo de hoje)',
  pg_temp.e('eg8d') IS NULL AND pg_temp.st('F2G8') = 'devolvida|-', coalesce(pg_temp.e('eg8d'), pg_temp.st('F2G8')));
-- Sem bloqueio: "Enviar para o gestor" = mesmo envio, aprovada com selo e a data da leitura (servidor).
SELECT pg_temp.manual('F2G9', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(33)::text)); SELECT pg_temp.grava('F2G9');
SELECT pg_temp.acao('eg9', pg_temp.eg('CA', 'F2G9'));
SELECT pg_temp.ok('ENVIAR_GESTOR sem bloqueio: aprovada com a data lida (h-10, nao a do formulario), registro por escolha',
  pg_temp.e('eg9') IS NULL AND pg_temp.st('F2G9') = 'aprovada|' || pg_temp.h(10) AND (pg_temp.ult('F2G9')).enviado_por_escolha,
  coalesce(pg_temp.e('eg9'), pg_temp.st('F2G9')));

-- ============ T24 "A data está errada" (G6), vinculado ao documento mostrado ============
SELECT pg_temp.manual('F2G2'); SELECT pg_temp.grava('F2G2');
SELECT pg_temp.acao('t24x', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2G2'), gen_random_uuid(), (pg_temp.lt('F2G2')).lido_em)));
SELECT pg_temp.ok('T24 documento diferente do mostrado: recusado, nada marcado nem enviado',
  pg_temp.e('t24x') = 'O contrato mudou desde que a tela abriu. Confira a data de novo.' AND NOT (pg_temp.lt('F2G2')).data_contestada
  AND pg_temp.st('F2G2') = 'rascunho|-', coalesce(pg_temp.e('t24x'), pg_temp.st('F2G2')));
SELECT pg_temp.acao('t24', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2G2'), pg_temp.doc_id('F2G2'), (pg_temp.lt('F2G2')).lido_em)));
SELECT pg_temp.ok('T24 "A data esta errada": G6 na leitura do documento mostrado e no registro, aprovada com selo',
  pg_temp.e('t24') IS NULL AND (pg_temp.lt('F2G2')).data_contestada AND (pg_temp.ult('F2G2')).motivos_gestor = ARRAY['G6']
  AND (pg_temp.ult('F2G2')).enviado_por_escolha AND (pg_temp.ult('F2G2')).destino_previsto = 'selo'
  AND pg_temp.st('F2G2') = 'aprovada|' || pg_temp.h(10), coalesce(pg_temp.e('t24'), pg_temp.st('F2G2')));
SELECT pg_temp.ok('T24 historico com o motivo da data',
  EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('F2G2') AND action = 'enviar'
            AND detail = 'Enviada ao gestor: o corretor indicou que a data está errada'));
-- Versão da leitura: confirmação aberta antes de uma releitura do MESMO documento => recusa, nada marcado nem enviado.
SELECT pg_temp.manual('F2GV'); SELECT pg_temp.grava('F2GV');
CREATE TEMP TABLE _gv AS SELECT (pg_temp.lt('F2GV')).lido_em AS antes;
UPDATE public.exclusive_auto_leitura SET lido_em = lido_em + interval '1 second' WHERE capture_id = pg_temp.cap('F2GV');
SELECT pg_temp.acao('gv1', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2GV'), pg_temp.doc_id('F2GV'), (SELECT antes FROM _gv))));
SELECT pg_temp.acao('gv0', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L)',
  pg_temp.cap('F2GV'), pg_temp.doc_id('F2GV'))));
SELECT pg_temp.ok('T24 versao: leitura relida depois de abrir a confirmacao (ou sem versao): recusado, nada marcado nem enviado',
  pg_temp.e('gv1') LIKE 'O contrato mudou%' AND pg_temp.e('gv0') LIKE 'O contrato mudou%' AND NOT (pg_temp.lt('F2GV')).data_contestada
  AND pg_temp.st('F2GV') = 'rascunho|-' AND pg_temp.nh('F2GV', 'enviar') = 0 AND (pg_temp.ult('F2GV')).id IS NULL,
  coalesce(pg_temp.e('gv1'), pg_temp.st('F2GV')));
SELECT pg_temp.acao('gv2', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2GV'), pg_temp.doc_id('F2GV'), (pg_temp.lt('F2GV')).lido_em)));
SELECT pg_temp.ok('T24 versao: com a leitura vigente (positivo estavel) marca G6 e envia',
  pg_temp.e('gv2') IS NULL AND (pg_temp.lt('F2GV')).data_contestada AND split_part(pg_temp.st('F2GV'), '|', 1) = 'aprovada',
  coalesce(pg_temp.e('gv2'), pg_temp.st('F2GV')));
-- Arquivo trocado depois da leitura: a leitura antiga NÃO é marcada (nem com o id do documento atual).
SELECT pg_temp.manual('F2GA'); SELECT pg_temp.grava('F2GA');
SET LOCAL session_replication_role = replica;
UPDATE public.exclusive_documents SET storage_path = storage_path || '-trocado' WHERE id = pg_temp.doc_id('F2GA');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.acao('t24t', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2GA'), pg_temp.doc_id('F2GA'), (pg_temp.lt('F2GA')).lido_em)));
SELECT pg_temp.ok('T24 arquivo trocado: recusado e a leitura substituida NAO fica contestada',
  pg_temp.e('t24t') LIKE 'O contrato mudou%' AND NOT (pg_temp.lt('F2GA')).data_contestada AND pg_temp.st('F2GA') = 'rascunho|-',
  coalesce(pg_temp.e('t24t'), pg_temp.st('F2GA')));
-- A marca de "escolha" vale só para aquele envio: um Enviar normal depois, na mesma transação, não herda.
SELECT pg_temp.manual('F2G3'); SELECT pg_temp.grava('F2G3');
SELECT pg_temp.acao('g3', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2G3'))));
SELECT pg_temp.ok('ESCOLHA nao vaza: Enviar normal depois do "Enviar para o gestor" registra por_escolha=false e destino auto',
  pg_temp.e('g3') IS NULL AND NOT (pg_temp.ult('F2G3')).enviado_por_escolha AND (pg_temp.ult('F2G3')).destino_previsto = 'auto');
-- Falha no envio desfaz tudo (uma transação só): sem G6, sem registro, sem mudança de status.
SELECT pg_temp.manual('F2G4'); SELECT pg_temp.grava('F2G4');
UPDATE public.exclusive_captures SET broker_name = '' WHERE id = pg_temp.cap('F2G4');
SELECT pg_temp.acao('g4', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2G4'), pg_temp.doc_id('F2G4'), (pg_temp.lt('F2G4')).lido_em)));
SELECT pg_temp.ok('ENVIAR_GESTOR que falha nao deixa G6 marcado nem registro (atomico)',
  pg_temp.e('g4') = 'Ação não permitida' AND NOT (pg_temp.lt('F2G4')).data_contestada AND (pg_temp.ult('F2G4')).id IS NULL
  AND split_part(pg_temp.st('F2G4'), '|', 1) = 'rascunho', coalesce(pg_temp.e('g4'), 'sem erro'));
SELECT pg_temp.manual('F2GB'); SELECT pg_temp.grava('F2GB', jsonb_build_object('legivel', false));
UPDATE public.exclusive_captures SET broker_name = '' WHERE id = pg_temp.cap('F2GB');
SELECT pg_temp.acao('gb', pg_temp.eg('CA', 'F2GB'));
SELECT pg_temp.ok('ENVIAR_GESTOR com bloqueio que falha: nada gravado (status, historico, registro)',
  pg_temp.e('gb') = 'Ação não permitida' AND pg_temp.st('F2GB') = 'rascunho|-' AND pg_temp.nh('F2GB', 'enviar') = 0
  AND (pg_temp.ult('F2GB')).id IS NULL, coalesce(pg_temp.e('gb'), pg_temp.st('F2GB')));
SELECT pg_temp.nova('F2N2', 'A', 'CA', 'rascunho', false, NULL);
SELECT pg_temp.ok('ENVIAR_GESTOR em captacao normal (nao manual): negado', pg_temp.eg('CA', 'F2N2') = 'Ação não permitida');
-- Fora de 'valendo': nenhum efeito novo (sem G6, sem registro por escolha, sem mudança de status).
SELECT pg_temp.manual('F2G5'); SELECT pg_temp.grava('F2G5');
SELECT pg_temp.modo('A', 'so_registrar');
SELECT pg_temp.acao('g5a', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('F2G5'), pg_temp.doc_id('F2G5'), (pg_temp.lt('F2G5')).lido_em)));
SELECT pg_temp.modo('A', 'desligado');
SELECT pg_temp.acao('g5b', pg_temp.eg('CA', 'F2G5'));
DELETE FROM public.exclusive_auto_config WHERE organization_id = pg_temp.id('A');
SELECT pg_temp.acao('g5c', pg_temp.eg('CA', 'F2G5'));
SELECT pg_temp.ok('ENVIAR_GESTOR fora de valendo (so_registrar, desligado, sem config): negado, nenhum efeito novo',
  pg_temp.e('g5a') = 'Ação não permitida' AND pg_temp.e('g5b') = 'Ação não permitida' AND pg_temp.e('g5c') = 'Ação não permitida'
  AND NOT (pg_temp.lt('F2G5')).data_contestada AND (pg_temp.ult('F2G5')).id IS NULL AND pg_temp.st('F2G5') = 'rascunho|-');
-- Legado em so_registrar: o 'enviar' de hoje (exclusive_transition) segue igual — aprova com a data do formulário.
SELECT pg_temp.acao('g5l', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('F2G5'), 'enviar')));
SELECT pg_temp.ok('LEGADO sem config (= so_registrar): enviar de hoje aprova com a data do formulario, registro nao por escolha',
  pg_temp.e('g5l') IS NULL AND pg_temp.st('F2G5') = 'aprovada|' || pg_temp.h(10) AND NOT (pg_temp.ult('F2G5')).enviado_por_escolha
  AND (pg_temp.ult('F2G5')).modo = 'so_registrar', coalesce(pg_temp.e('g5l'), pg_temp.st('F2G5')));
SELECT pg_temp.ok('ENVIAR/ENVIAR_GESTOR/DATA_VIGENTE: grants (app chama so as 2 portas; data_vigente interna)',
  has_function_privilege('authenticated', 'public.exclusive_auto_enviar(uuid)', 'execute')
  AND has_function_privilege('authenticated', 'public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamptz,boolean)', 'execute')
  AND NOT has_function_privilege('anon', 'public.exclusive_auto_enviar(uuid)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.exclusive_auto_data_vigente(uuid)', 'execute')
  AND NOT has_function_privilege('anon', 'public.exclusive_auto_data_vigente(uuid)', 'execute'));

-- ============ Regra B em TODA entrada pública do envio manual (devolução 2): o 'enviar' de hoje em 'valendo' ============
-- exclusive_transition(_id, 'enviar') chamado direto (aba antiga, modo mudou com a tela aberta, chamada à RPC):
-- o portão (registrar, AUTO_PORTAO) aplica a–d e a data da leitura vigente ANTES do aprovador.
SELECT pg_temp.modo('A', 'valendo');
CREATE OR REPLACE FUNCTION pg_temp.tr(_k text, _nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap(_nome), 'enviar')) $c$;
SELECT pg_temp.manual('F2L1', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text));
UPDATE public.exclusive_captures SET signed_on = pg_temp.h(40) WHERE id = pg_temp.cap('F2L1');
SELECT pg_temp.grava('F2L1', jsonb_build_object('legivel', false));                                  -- d
SELECT pg_temp.manual('F2L2'); SELECT pg_temp.grava('F2L2', jsonb_build_object('data_registro', null, 'data_base', null,
  'data_fonte', null));                                                                               -- a
SELECT pg_temp.manual('F2L3', 'CA', jsonb_build_object('condicoes', jsonb_build_object('prazo_dias_numero', '',
  'comissao_percentual_numero', ''))); SELECT pg_temp.grava('F2L3', jsonb_build_object('prazo_dias', null, 'comissao', null)); -- b
SELECT pg_temp.manual('F2L4'); SELECT pg_temp.grava('F2L4', jsonb_build_object('prazo_dias', 5));     -- c
SELECT pg_temp.manual('F2L5');                                                                        -- sem leitura
SELECT pg_temp.acao('l' || x, pg_temp.tr('CA', 'F2L' || x)) FROM generate_series(1, 5) x;
SELECT pg_temp.ok('LEGADO valendo ' || x || ': enviar de hoje recusado pela regra B, nada muda (status, data, historico, registro)',
  pg_temp.e('l' || x) LIKE 'Este contrato precisa de correção antes do envio (' || c || ')%'
  AND pg_temp.st('F2L' || x) = 'rascunho|' || CASE WHEN x = 1 THEN pg_temp.h(40)::text ELSE '-' END
  AND pg_temp.nh('F2L' || x, 'enviar') = 0 AND pg_temp.nh('F2L' || x, 'aprovar') = 0 AND (pg_temp.ult('F2L' || x)).id IS NULL,
  coalesce(pg_temp.e('l' || x), pg_temp.st('F2L' || x)))
  FROM (VALUES (1, 'd'), (2, 'a'), (3, 'b'), (4, 'c'), (5, 'a')) v(x, c);
-- Positivo: formulário antigo (h-30) e signed_on legado (h-40); o aprovador usa a data da leitura vigente (h-10).
SELECT pg_temp.manual('F2L6', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2L6');
UPDATE public.exclusive_captures SET signed_on = pg_temp.h(40) WHERE id = pg_temp.cap('F2L6');
SELECT pg_temp.acao('l6', pg_temp.tr('CA', 'F2L6'));
SELECT pg_temp.ok('LEGADO valendo positivo: aprovada com a data da LEITURA (nao a do formulario nem a legada), registro auto',
  pg_temp.e('l6') IS NULL AND pg_temp.st('F2L6') = 'aprovada|' || pg_temp.h(10) AND (pg_temp.ult('F2L6')).destino_previsto = 'auto'
  AND NOT (pg_temp.ult('F2L6')).enviado_por_escolha, coalesce(pg_temp.e('l6'), pg_temp.st('F2L6')));
-- Corpo (h-20) diferente da última assinatura (h-10) pelo legado: vale a leitura vigente.
SELECT pg_temp.manual('F2L7'); SELECT pg_temp.grava('F2L7', jsonb_build_object('data_corpo', pg_temp.h(20)));
SELECT pg_temp.acao('l7', pg_temp.tr('CA', 'F2L7'));
SELECT pg_temp.ok('LEGADO valendo: corpo diferente da ultima assinatura -> signed_on = leitura vigente (h-10)',
  pg_temp.e('l7') IS NULL AND pg_temp.st('F2L7') = 'aprovada|' || pg_temp.h(10), coalesce(pg_temp.e('l7'), pg_temp.st('F2L7')));
-- Arquivo trocado depois da leitura: o legado também recusa (sem leitura vigente).
SELECT pg_temp.manual('F2L8'); SELECT pg_temp.grava('F2L8');
SET LOCAL session_replication_role = replica;
UPDATE public.exclusive_documents SET storage_path = storage_path || '-trocado' WHERE id = pg_temp.doc_id('F2L8');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.acao('l8', pg_temp.tr('CA', 'F2L8'));
SELECT pg_temp.ok('LEGADO valendo: arquivo trocado depois da leitura -> recusado, nada gravado',
  pg_temp.e('l8') LIKE '%(a)%' AND pg_temp.st('F2L8') = 'rascunho|-', coalesce(pg_temp.e('l8'), pg_temp.st('F2L8')));
-- Captação manual própria do gestor (GA) pelo legado: mesma regra (bloqueio recusa; positivo com a data lida).
SELECT pg_temp.manual('F2L9', 'GA'); SELECT pg_temp.grava('F2L9', jsonb_build_object('legivel', false));
SELECT pg_temp.acao('l9', pg_temp.tr('GA', 'F2L9'));
SELECT pg_temp.manual('F2LA', 'GA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2LA');
SELECT pg_temp.acao('la', pg_temp.tr('GA', 'F2LA'));
SELECT pg_temp.ok('LEGADO valendo captacao propria do gestor: bloqueio d recusado; positivo aprovado com a data lida',
  pg_temp.e('l9') LIKE '%(d)%' AND pg_temp.st('F2L9') = 'rascunho|-' AND pg_temp.e('la') IS NULL
  AND pg_temp.st('F2LA') = 'aprovada|' || pg_temp.h(10), coalesce(pg_temp.e('l9'), '-') || ' / ' || coalesce(pg_temp.e('la'), pg_temp.st('F2LA')));
-- Avaliação indisponível (função falha): o legado NÃO aprova às cegas; "Enviar para o gestor" vai ao gestor sem aprovar.
CREATE TEMP TABLE _avdef AS SELECT pg_get_functiondef('public.exclusive_auto_avaliar(uuid)'::regprocedure) AS d,
  md5(pg_get_functiondef('public.exclusive_auto_avaliar(uuid)'::regprocedure)) AS m;
CREATE OR REPLACE FUNCTION public.exclusive_auto_avaliar(_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$ BEGIN RAISE EXCEPTION 'falha simulada'; END $function$;
SELECT pg_temp.manual('F2LB'); SELECT pg_temp.grava('F2LB');
SELECT pg_temp.acao('lb', pg_temp.tr('CA', 'F2LB'));
SELECT pg_temp.manual('F2LC'); SELECT pg_temp.grava('F2LC');
SELECT pg_temp.acao('lc', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2LC'))));
SELECT pg_temp.acao('lc2', pg_temp.eg('CA', 'F2LC'));
-- Saída do estado de erro (_so_encaminhar): falha PERSISTENTE da avaliação -> enviada, sem aprovar, sem data.
CREATE OR REPLACE FUNCTION pg_temp.enc(_k text, _nome text, _errada boolean DEFAULT false) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.faz(_k, format('SELECT public.exclusive_auto_enviar_gestor(%L, %L, NULL, NULL, true)',
    pg_temp.cap(_nome), _errada)) $c$;
SELECT pg_temp.manual('F2LF', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2LF');
SELECT pg_temp.acao('lf', pg_temp.enc('CA', 'F2LF'));
DO $d$ BEGIN EXECUTE (SELECT d FROM _avdef); END $d$;
SELECT pg_temp.ok('ENCAMINHAR (saida do erro) com avaliacao indisponivel: enviada, sem aprovar, signed_on intacto, historico e registro por escolha',
  pg_temp.e('lf') IS NULL AND pg_temp.st('F2LF') = 'enviada|-' AND pg_temp.nh('F2LF', 'aprovar') = 0
  AND EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('F2LF') AND action = 'enviar'
            AND detail = 'Enviada ao gestor pelo corretor: conferência automática indisponível')
  AND (pg_temp.ult('F2LF')).enviado_por_escolha, coalesce(pg_temp.e('lf'), pg_temp.st('F2LF')));
-- Avaliação RECUPERADA antes do clique (captação elegível, sem bloqueio): o pedido explícito continua só encaminhando.
SELECT pg_temp.manual('F2LG', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2LG');
UPDATE public.exclusive_captures SET signed_on = pg_temp.h(40) WHERE id = pg_temp.cap('F2LG');
SELECT pg_temp.ok('ENCAMINHAR controle: F2LG e elegivel (avaliacao sem bloqueio) depois da recuperacao',
  pg_temp.arr(pg_temp.av('F2LG'), 'bloqueios') = '' AND pg_temp.av('F2LG')->>'destino' <> 'bloqueado', pg_temp.av('F2LG')::text);
SELECT pg_temp.acao('lg', pg_temp.enc('CA', 'F2LG'));
SELECT pg_temp.ok('ENCAMINHAR com avaliacao recuperada antes do clique: enviada (NAO aprovada), signed_on legado intacto, sem aprovar no historico',
  pg_temp.e('lg') IS NULL AND pg_temp.st('F2LG') = 'enviada|' || pg_temp.h(40) AND pg_temp.nh('F2LG', 'aprovar') = 0
  AND pg_temp.nh('F2LG', 'enviar') = 1 AND (pg_temp.ult('F2LG')).enviado_por_escolha
  AND (SELECT status FROM public.exclusive_captures WHERE id = pg_temp.cap('F2LG')) = 'enviada',
  coalesce(pg_temp.e('lg'), pg_temp.st('F2LG')));
SELECT pg_temp.ok('ENCAMINHAR grava 1 registro so (sem duplicar pelo aprovador)',
  (SELECT count(*) FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('F2LG')) = 1);
-- Controle normal elegível na mesma situação: Enviar principal (e o gestor sem a marca) aprova como antes.
SELECT pg_temp.manual('F2LH', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2LH');
SELECT pg_temp.acao('lh', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('F2LH'))));
SELECT pg_temp.manual('F2LI', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text)); SELECT pg_temp.grava('F2LI');
SELECT pg_temp.acao('li', pg_temp.eg('CA', 'F2LI'));
SELECT pg_temp.ok('ENCAMINHAR controle normal elegivel: Enviar e Enviar para o gestor sem a marca aprovam com a data lida',
  pg_temp.e('lh') IS NULL AND pg_temp.st('F2LH') = 'aprovada|' || pg_temp.h(10)
  AND pg_temp.e('li') IS NULL AND pg_temp.st('F2LI') = 'aprovada|' || pg_temp.h(10),
  concat_ws(' / ', pg_temp.e('lh'), pg_temp.st('F2LH'), pg_temp.e('li'), pg_temp.st('F2LI')));
-- Marca + "data errada" juntos, fora do autor, e fora de 'valendo': recusado sem efeito.
SELECT pg_temp.manual('F2LJ'); SELECT pg_temp.grava('F2LJ');
SELECT pg_temp.acao('lj1', pg_temp.enc('CA', 'F2LJ', true));
SELECT pg_temp.acao('lj2', pg_temp.enc('GA', 'F2LJ'));
SELECT pg_temp.modo('A', 'so_registrar'); SELECT pg_temp.acao('lj3', pg_temp.enc('CA', 'F2LJ'));
SELECT pg_temp.modo('A', 'valendo');
SELECT pg_temp.ok('ENCAMINHAR negado: junto com data errada, por outra pessoa, fora de valendo; nada gravado',
  pg_temp.e('lj1') = 'Ação não permitida' AND pg_temp.e('lj2') = 'Ação não permitida' AND pg_temp.e('lj3') = 'Ação não permitida'
  AND pg_temp.st('F2LJ') = 'rascunho|-' AND (pg_temp.ult('F2LJ')).id IS NULL AND NOT (pg_temp.lt('F2LJ')).data_contestada,
  concat_ws(' / ', pg_temp.e('lj1'), pg_temp.e('lj2'), pg_temp.e('lj3')));
SELECT pg_temp.ok('AVALIACAO indisponivel: legado e Enviar recusam sem efeito; Enviar para o gestor -> enviada, sem aprovar',
  pg_temp.e('lb') LIKE 'Não consegui conferir o contrato agora%' AND pg_temp.st('F2LB') = 'rascunho|-'
  AND pg_temp.nh('F2LB', 'enviar') = 0 AND pg_temp.e('lc') LIKE 'Não consegui conferir%'
  AND pg_temp.e('lc2') IS NULL AND pg_temp.st('F2LC') = 'enviada|-' AND pg_temp.nh('F2LC', 'aprovar') = 0
  AND (pg_temp.ult('F2LC')).enviado_por_escolha AND (pg_temp.ult('F2LC')).destino_previsto = 'erro',
  concat_ws(' / ', pg_temp.e('lb'), pg_temp.e('lc'), pg_temp.e('lc2'), pg_temp.st('F2LC')));
SELECT pg_temp.ok('AVALIACAO restaurada identica (md5)',
  md5(pg_get_functiondef('public.exclusive_auto_avaliar(uuid)'::regprocedure)) = (SELECT m FROM _avdef));
-- Fora de 'valendo' o legado fica IGUAL ao de hoje, mesmo com bloqueio d: aprova com a data do formulário.
SELECT pg_temp.manual('F2LD', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text));
SELECT pg_temp.grava('F2LD', jsonb_build_object('legivel', false));
SELECT pg_temp.manual('F2LE', 'CA', jsonb_build_object('data_assinatura', pg_temp.h(30)::text));
SELECT pg_temp.grava('F2LE', jsonb_build_object('legivel', false));
SELECT pg_temp.modo('A', 'so_registrar'); SELECT pg_temp.acao('ld', pg_temp.tr('CA', 'F2LD'));
SELECT pg_temp.modo('A', 'desligado');    SELECT pg_temp.acao('le', pg_temp.tr('CA', 'F2LE'));
SELECT pg_temp.ok('LEGADO so_registrar/desligado com bloqueio d: igual a hoje (aprova com a data do formulario); medicao so em so_registrar',
  pg_temp.e('ld') IS NULL AND pg_temp.st('F2LD') = 'aprovada|' || pg_temp.h(30) AND (pg_temp.ult('F2LD')).bloqueios = ARRAY['d']
  AND (pg_temp.ult('F2LD')).modo = 'so_registrar' AND pg_temp.e('le') IS NULL AND pg_temp.st('F2LE') = 'aprovada|' || pg_temp.h(30)
  AND (pg_temp.ult('F2LE')).id IS NULL, concat_ws(' / ', pg_temp.e('ld'), pg_temp.st('F2LD'), pg_temp.e('le'), pg_temp.st('F2LE')));
SELECT pg_temp.ok('PORTAO interno: sem EXECUTE para authenticated/anon/service_role',
  NOT has_function_privilege('authenticated', 'public.exclusive_auto_portao(uuid)', 'execute')
  AND NOT has_function_privilege('anon', 'public.exclusive_auto_portao(uuid)', 'execute')
  AND NOT has_function_privilege('service_role', 'public.exclusive_auto_portao(uuid)', 'execute'));
SELECT pg_temp.modo('A', 'valendo');
