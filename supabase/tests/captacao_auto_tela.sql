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

-- ============ "Enviar para o gestor" e T24 "A data está errada" ============
SELECT pg_temp.manual('F2G1');
SELECT pg_temp.grava('F2G1', jsonb_build_object('legivel', false));      -- bloqueio d
SELECT pg_temp.ok('ENVIAR_GESTOR negado: ' || x.k, pg_temp.eg(x.k, 'F2G1') = 'Ação não permitida', pg_temp.eg(x.k, 'F2G1'))
  FROM unnest(ARRAY['GA','AA','PM','CX','TL','BA','LA']) x(k);
SELECT pg_temp.ok('ENVIAR_GESTOR anon negado', pg_temp.anon(format('SELECT public.exclusive_auto_enviar_gestor(%L, false)',
  pg_temp.cap('F2G1'))) LIKE '%permission denied%');
SELECT pg_temp.acao('eg1', pg_temp.eg('CA', 'F2G1'));
SELECT pg_temp.ok('ENVIAR_GESTOR com bloqueio d (decisao B / pergunta 5): envio segue o fluxo de hoje e fica marcado',
  pg_temp.e('eg1') IS NULL AND split_part(pg_temp.st('F2G1'), '|', 1) = 'aprovada' AND (pg_temp.ult('F2G1')).enviado_por_escolha
  AND (pg_temp.ult('F2G1')).bloqueios = ARRAY['d'] AND (pg_temp.ult('F2G1')).destino_previsto = 'bloqueado',
  coalesce(pg_temp.e('eg1'), split_part(pg_temp.st('F2G1'), '|', 1)));
SELECT pg_temp.ok('ENVIAR_GESTOR historico: enviar com detalhe "Enviada ao gestor pelo corretor"',
  EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('F2G1') AND action = 'enviar'
            AND detail = 'Enviada ao gestor pelo corretor' AND actor_id = pg_temp.id('CA')));
SELECT pg_temp.ok('ENVIAR_GESTOR em captacao ja aprovada: negado', pg_temp.eg('CA', 'F2G1') = 'Ação não permitida');
SELECT pg_temp.manual('F2G2'); SELECT pg_temp.grava('F2G2');
SELECT pg_temp.acao('t24', pg_temp.eg('CA', 'F2G2', true));
SELECT pg_temp.ok('T24 "A data esta errada": marca G6 na leitura e no registro, envia so esta captacao',
  pg_temp.e('t24') IS NULL AND (pg_temp.lt('F2G2')).data_contestada AND (pg_temp.ult('F2G2')).motivos_gestor = ARRAY['G6']
  AND (pg_temp.ult('F2G2')).enviado_por_escolha AND (pg_temp.ult('F2G2')).destino_previsto = 'selo' AND split_part(pg_temp.st('F2G2'), '|', 1) = 'aprovada',
  coalesce(pg_temp.e('t24'), split_part(pg_temp.st('F2G2'), '|', 1)));
SELECT pg_temp.ok('T24 historico com o motivo da data',
  EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('F2G2') AND action = 'enviar'
            AND detail = 'Enviada ao gestor: o corretor indicou que a data está errada'));
-- A marca de "escolha" vale só para aquele envio: um Enviar normal depois, na mesma transação, não herda.
SELECT pg_temp.manual('F2G3'); SELECT pg_temp.grava('F2G3');
SELECT pg_temp.acao('g3', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('F2G3'), 'enviar')));
SELECT pg_temp.ok('ESCOLHA nao vaza: Enviar normal depois do "Enviar para o gestor" registra por_escolha=false e destino auto',
  pg_temp.e('g3') IS NULL AND NOT (pg_temp.ult('F2G3')).enviado_por_escolha AND (pg_temp.ult('F2G3')).destino_previsto = 'auto');
-- Falha no envio (sem Plano de Marketing etc.) desfaz a marca G6 junto (uma transação só).
SELECT pg_temp.manual('F2G4'); SELECT pg_temp.grava('F2G4');
UPDATE public.exclusive_captures SET broker_name = '' WHERE id = pg_temp.cap('F2G4');
SELECT pg_temp.acao('g4', pg_temp.eg('CA', 'F2G4', true));
SELECT pg_temp.ok('ENVIAR_GESTOR que falha nao deixa G6 marcado nem registro (atomico)',
  pg_temp.e('g4') = 'Ação não permitida' AND NOT (pg_temp.lt('F2G4')).data_contestada AND (pg_temp.ult('F2G4')).id IS NULL
  AND split_part(pg_temp.st('F2G4'), '|', 1) = 'rascunho', coalesce(pg_temp.e('g4'), 'sem erro'));
SELECT pg_temp.nova('F2N2', 'A', 'CA', 'rascunho', false, NULL);
SELECT pg_temp.ok('ENVIAR_GESTOR em captacao normal (nao manual): negado', pg_temp.eg('CA', 'F2N2') = 'Ação não permitida');
SELECT pg_temp.modo('A', 'so_registrar');
SELECT pg_temp.manual('F2G5'); SELECT pg_temp.grava('F2G5');
SELECT pg_temp.acao('g5', pg_temp.eg('CA', 'F2G5'));
SELECT pg_temp.ok('ENVIAR_GESTOR em so_registrar: mesmo envio de hoje, registro modo so_registrar por escolha',
  pg_temp.e('g5') IS NULL AND split_part(pg_temp.st('F2G5'), '|', 1) = 'aprovada' AND (pg_temp.ult('F2G5')).modo = 'so_registrar'
  AND (pg_temp.ult('F2G5')).enviado_por_escolha);
