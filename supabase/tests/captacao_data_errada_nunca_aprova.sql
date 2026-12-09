-- Suíte da Fatia 1 da SPEC t_1877a57d (cartão t_3bf69511): "A data está errada" nunca aprova; leitura já contestada
-- não aprova com selo (P1). Rodar SÓ pelo runner-sql.sh do kit (v3), em homologação ou banco descartável:
--   PSQL="…" bash runner-sql.sh captacao_data_errada_nunca_aprova.sql 23 captacao_data_errada_nunca_aprova.catalogo.txt \
--     guarda.sql captacao_auto_medir_prod.sql captacao_fim_aprovacao_base.sql <F1> <F2> _prod.sql _montagem.sql \
--     <migration> <rollback> _foto_rollback.sql <migration>
-- TOTAL = 23 = 8 papéis × 1 ação (matriz §6) + 15 regras (R1–R15). Dados 100% fictícios.
-- Saída: só rótulo e ok/FALHA (nenhuma linha de tabela, nome, CPF, e-mail; erros comparados aqui dentro).
CREATE TEMP TABLE r (n serial, ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r (ok, msg) VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
SELECT pg_temp.modo('valendo');

-- ============ Matriz §6 (8): enviar_data_errada na captação M1 do captador CA ============
-- Negativos primeiro (erro 'Ação não permitida' E nada muda: status, signed_on, updated_at, G6, histórico, registro).
SELECT pg_temp.manual('M1'); SELECT pg_temp.grava('M1');
CREATE TEMP TABLE _m1 AS SELECT pg_temp.foto('M1') AS f;
CREATE TEMP TABLE matriz (k text, papel text);
INSERT INTO matriz VALUES ('CX', 'outro corretor'), ('GA', 'gestor'), ('AA', 'admin'), ('PM', 'super_admin'),
  ('LA', 'locacao'), ('CB', 'outra org');
SELECT pg_temp.acao('m:' || k, pg_temp.faz(k, pg_temp.sql_errada('M1'))) FROM matriz;
SELECT pg_temp.acao('m:anon', pg_temp.anon_st(pg_temp.sql_errada('M1')));
SELECT pg_temp.ok(pg_temp.e('m:' || k) = 'Ação não permitida' AND pg_temp.foto('M1') = (SELECT f FROM _m1),
  'enviar_data_errada: ' || papel) FROM matriz ORDER BY k;
SELECT pg_temp.ok(pg_temp.e('m:anon') = '42501' AND pg_temp.foto('M1') = (SELECT f FROM _m1)
  AND NOT has_function_privilege('anon', 'public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamptz,boolean)', 'execute'),
  'enviar_data_errada: anon');
SELECT pg_temp.acao('m:CA', pg_temp.faz('CA', pg_temp.sql_errada('M1')));
SELECT pg_temp.ok(pg_temp.e('m:CA') IS NULL AND pg_temp.st('M1') = 'enviada|' || pg_temp.h(40),
  'enviar_data_errada: captador');

-- ============ R1–R7: data errada, leitura boa, sem bloqueio ============
SELECT pg_temp.manual('R1'); SELECT pg_temp.grava('R1');
CREATE TEMP TABLE _r1 AS SELECT
  (SELECT count(*) FROM public.photo_vouchers) AS vouch,
  (SELECT count(*) FROM public.notifications) AS notif,
  (SELECT count(*) FROM public.exclusive_history WHERE capture_id = pg_temp.cap('R1')) AS hist,
  pg_temp.arr(pg_temp.av('R1'), 'bloqueios') AS bloq;
SELECT pg_temp.acao('r1', pg_temp.faz('CA', pg_temp.sql_errada('R1')));
SELECT pg_temp.ok(pg_temp.e('r1') IS NULL AND (SELECT bloq FROM _r1) = ''
  AND split_part(pg_temp.st('R1'), '|', 1) = 'enviada', 'R1 data errada sem bloqueio: enviada, nao aprovada');
SELECT pg_temp.ok((pg_temp.lt('R1')).data_contestada AND pg_temp.st('R1') = 'enviada|' || pg_temp.h(40),
  'R4 data errada: data_contestada=true e signed_on inalterado');
SELECT pg_temp.ok(pg_temp.nh('R1', 'aprovar') = 0 AND pg_temp.nh('R1', 'enviar') = 1
  AND EXISTS (SELECT 1 FROM public.exclusive_history WHERE capture_id = pg_temp.cap('R1') AND action = 'enviar'
                AND detail = 'Enviada ao gestor: o corretor indicou que a data está errada')
  AND (SELECT count(*) FROM public.exclusive_history WHERE capture_id = pg_temp.cap('R1')) = (SELECT hist FROM _r1) + 1,
  'R5 historico: 1 enviar com data errada e nenhuma aprovacao');
SELECT pg_temp.ok((SELECT status FROM public.exclusive_captures WHERE id = pg_temp.cap('R1')) <> 'aprovada'
  AND (SELECT count(*) FROM public.photo_vouchers) = (SELECT vouch FROM _r1)
  AND (SELECT count(*) FROM public.notifications) = (SELECT notif FROM _r1)
  AND pg_temp.nh('R1', 'aprovar') = 0, 'R6 efeitos da aprovacao nao disparam com data errada');
SELECT pg_temp.ok((pg_temp.ult('R1')).enviado_por_escolha AND (pg_temp.ult('R1')).decisao_final IS NULL
  AND (pg_temp.ult('R1')).destino_previsto = 'selo' AND (pg_temp.ult('R1')).motivos_gestor = ARRAY['G6']
  AND (SELECT count(*) FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('R1')) = 1,
  'R7 registro: por escolha, decisao_final nula, destino previsto gravado');

-- R2: data errada com bloqueio (c, vencido). O bloqueio 'a' (sem data) não admite "data errada": sem data lida não há
-- o que contestar (exclusive_auto_data_travada = false → recusa "O contrato mudou…"), regra da F2 que não muda.
SELECT pg_temp.manual('R2'); SELECT pg_temp.grava('R2', jsonb_build_object('prazo_dias', 5));
SELECT pg_temp.acao('r2', pg_temp.faz('CA', pg_temp.sql_errada('R2')));
SELECT pg_temp.ok(pg_temp.e('r2') IS NULL AND pg_temp.st('R2') = 'enviada|' || pg_temp.h(40)
  AND (pg_temp.lt('R2')).data_contestada AND pg_temp.nh('R2', 'aprovar') = 0 AND (pg_temp.ult('R2')).bloqueios = ARRAY['c'],
  'R2 data errada com bloqueio: enviada');

-- R3: data errada com a avaliação falhando → enviada (registro 'erro'); avaliação restaurada idêntica (md5).
CREATE TEMP TABLE _avdef AS SELECT pg_get_functiondef('public.exclusive_auto_avaliar(uuid)'::regprocedure) AS d,
  md5(pg_get_functiondef('public.exclusive_auto_avaliar(uuid)'::regprocedure)) AS m;
SELECT pg_temp.manual('R3'); SELECT pg_temp.grava('R3');
CREATE OR REPLACE FUNCTION public.exclusive_auto_avaliar(_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$ BEGIN RAISE EXCEPTION 'falha simulada'; END $function$;
SELECT pg_temp.acao('r3', pg_temp.faz('CA', pg_temp.sql_errada('R3')));
DO $d$ BEGIN EXECUTE (SELECT d FROM _avdef); END $d$;
SELECT pg_temp.ok(pg_temp.e('r3') IS NULL AND pg_temp.st('R3') = 'enviada|' || pg_temp.h(40)
  AND pg_temp.nh('R3', 'aprovar') = 0 AND (pg_temp.ult('R3')).destino_previsto = 'erro'
  AND md5(pg_get_functiondef('public.exclusive_auto_avaliar(uuid)'::regprocedure)) = (SELECT m FROM _avdef),
  'R3 data errada com avaliacao falhando: enviada');

-- ============ R8, R9: "Enviar para o gestor" sem data errada (regra B intacta) ============
SELECT pg_temp.manual('R8'); SELECT pg_temp.grava('R8', jsonb_build_object('assinatura_proprietario', false));  -- aviso g
SELECT pg_temp.acao('r8', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L)', pg_temp.cap('R8'))));
SELECT pg_temp.ok(pg_temp.e('r8') IS NULL AND pg_temp.st('R8') = 'aprovada|' || pg_temp.h(10)
  AND pg_temp.nh('R8', 'aprovar') = 1 AND (pg_temp.ult('R8')).destino_previsto = 'selo' AND (pg_temp.ult('R8')).enviado_por_escolha
  AND NOT (pg_temp.lt('R8')).data_contestada, 'R8 enviar ao gestor sem data errada e sem bloqueio: aprovada com selo');
SELECT pg_temp.manual('R9'); SELECT pg_temp.grava('R9', jsonb_build_object('legivel', false));                  -- bloqueio d
SELECT pg_temp.acao('r9', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L)', pg_temp.cap('R9'))));
SELECT pg_temp.ok(pg_temp.e('r9') IS NULL AND pg_temp.st('R9') = 'enviada|' || pg_temp.h(40)
  AND pg_temp.nh('R9', 'aprovar') = 0 AND (pg_temp.ult('R9')).bloqueios = ARRAY['d'],
  'R9 enviar ao gestor com bloqueio: enviada');

-- ============ R10: leitura já contestada + captação devolvida: Enviar principal recusa (P1) ============
-- Estado montado direto (gestor devolveu sem corrigir a data): independente do comportamento da função de hoje.
SELECT pg_temp.manual('R10'); SELECT pg_temp.grava('R10');
UPDATE public.exclusive_captures SET status = 'devolvida' WHERE id = pg_temp.cap('R10');
UPDATE public.exclusive_auto_leitura SET data_contestada = true WHERE capture_id = pg_temp.cap('R10');
CREATE TEMP TABLE _r10 AS SELECT pg_temp.foto('R10') AS f;
SELECT pg_temp.acao('r10a', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar(%L)', pg_temp.cap('R10'))));
SELECT pg_temp.acao('r10b', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('R10'), 'enviar')));
CREATE TEMP TABLE _r10b AS SELECT pg_temp.foto('R10') AS f;
SELECT pg_temp.acao('r10c', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L)', pg_temp.cap('R10'))));
SELECT pg_temp.ok(pg_temp.e('r10a') = 'A data deste contrato foi marcada como errada. O gestor precisa corrigir antes. Toque em Enviar para o gestor.'
  AND pg_temp.e('r10b') = pg_temp.e('r10a') AND (SELECT f FROM _r10b) = (SELECT f FROM _r10)
  AND pg_temp.e('r10c') IS NULL AND pg_temp.st('R10') = 'enviada|' || pg_temp.h(40) AND pg_temp.nh('R10', 'aprovar') = 0,
  'R10 leitura contestada e devolvida: Enviar recusa e fica devolvida');

-- ============ R11–R14: regressões ============
SELECT pg_temp.manual('R11'); SELECT pg_temp.grava('R11');
SELECT pg_temp.acao('r11', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, false, NULL, NULL, true)',
  pg_temp.cap('R11'))));
SELECT pg_temp.ok(pg_temp.e('r11') IS NULL AND pg_temp.st('R11') = 'enviada|' || pg_temp.h(40) AND pg_temp.nh('R11', 'aprovar') = 0
  AND NOT (pg_temp.lt('R11')).data_contestada, 'R11 so_encaminhar continua enviada');
SELECT pg_temp.manual('R12'); SELECT pg_temp.grava('R12');
CREATE TEMP TABLE _r12 AS SELECT pg_temp.foto('R12') AS f;
SELECT pg_temp.acao('r12', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L, true)',
  pg_temp.cap('R12'), pg_temp.doc_id('R12'), (pg_temp.lt('R12')).lido_em)));
SELECT pg_temp.ok(pg_temp.e('r12') = 'Ação não permitida' AND pg_temp.foto('R12') = (SELECT f FROM _r12),
  'R12 data errada junto com so_encaminhar: recusa');
SELECT pg_temp.manual('R13'); SELECT pg_temp.grava('R13');
CREATE TEMP TABLE _r13 AS SELECT pg_temp.foto('R13') AS f;
SELECT pg_temp.modo('so_registrar'); SELECT pg_temp.acao('r13a', pg_temp.faz('CA', pg_temp.sql_errada('R13')));
SELECT pg_temp.modo('desligado');    SELECT pg_temp.acao('r13b', pg_temp.faz('CA', pg_temp.sql_errada('R13')));
SELECT pg_temp.modo('valendo');
SELECT pg_temp.ok(pg_temp.e('r13a') = 'Ação não permitida' AND pg_temp.e('r13b') = 'Ação não permitida'
  AND pg_temp.foto('R13') = (SELECT f FROM _r13) AND NOT (pg_temp.lt('R13')).data_contestada,
  'R13 so_registrar ou desligado com data errada: recusa, nada marcado');
SELECT pg_temp.manual('R14'); SELECT pg_temp.grava('R14');
CREATE TEMP TABLE _r14 AS SELECT pg_temp.foto('R14') AS f, (pg_temp.lt('R14')).lido_em AS lido;
SELECT pg_temp.acao('r14a', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('R14'), gen_random_uuid(), (SELECT lido FROM _r14))));
UPDATE public.exclusive_auto_leitura SET lido_em = lido_em + interval '1 second' WHERE capture_id = pg_temp.cap('R14');
UPDATE _r14 SET f = pg_temp.foto('R14');
SELECT pg_temp.acao('r14b', pg_temp.faz('CA', format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)',
  pg_temp.cap('R14'), pg_temp.doc_id('R14'), (SELECT lido FROM _r14))));
SELECT pg_temp.ok(pg_temp.e('r14a') = 'O contrato mudou desde que a tela abriu. Confira a data de novo.'
  AND pg_temp.e('r14b') = pg_temp.e('r14a') AND pg_temp.foto('R14') = (SELECT f FROM _r14)
  AND NOT (pg_temp.lt('R14')).data_contestada, 'R14 documento ou leitura desatualizados: recusa, nada marcado');

-- ============ R15: atributos e rollback ============
-- Depois: corpo = produção + só a linha marcada (DATA_ERRADA em enviar_gestor, DATA_CONTESTADA no portão);
-- exclusive_auto_enviar não muda; dono/DEFINER/search_path/ACL = produção. Rollback (_rb, foto tirada entre o
-- rollback e a reaplicação): md5 = produção de 09/12 = corpo da 20270327120000 (_f2md5), mesmos atributos.
CREATE TEMP TABLE _prod (nome text, m text, atrib text);
INSERT INTO _prod VALUES
  ('exclusive_auto_enviar', 'b7634412e6523cf399801d28de233779', 'postgres:true:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres}'),
  ('exclusive_auto_enviar_gestor', '9dbfb11511681b34f48cee8d6c7df53a', 'postgres:true:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres}'),
  ('exclusive_auto_portao', '4e06892d7bbc1ca3fd72359642393884', 'postgres:true:{"search_path=\"\""}:{postgres=X/postgres}');
CREATE TEMP TABLE _agora AS
  SELECT p.proname::text AS nome, pg_get_functiondef(p.oid) AS d,
         pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || coalesce(p.proconfig::text, '') || ':'
           || coalesce(p.proacl::text, '') AS atrib
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('exclusive_auto_enviar_gestor', 'exclusive_auto_portao', 'exclusive_auto_enviar');
SELECT pg_temp.ok(
  (SELECT count(*) FROM _agora) = 3
  AND (SELECT bool_and(a.atrib = p.atrib) FROM _agora a JOIN _prod p USING (nome))
  AND (SELECT md5(regexp_replace(d, '\n[^\n]*-- DATA_ERRADA', '')) FROM _agora WHERE nome = 'exclusive_auto_enviar_gestor')
      = (SELECT m FROM _prod WHERE nome = 'exclusive_auto_enviar_gestor')
  AND (SELECT d LIKE '%-- DATA_ERRADA%' FROM _agora WHERE nome = 'exclusive_auto_enviar_gestor')
  AND (SELECT md5(regexp_replace(d, '\n[^\n]*-- DATA_CONTESTADA', '')) FROM _agora WHERE nome = 'exclusive_auto_portao')
      = (SELECT m FROM _prod WHERE nome = 'exclusive_auto_portao')
  AND (SELECT d LIKE '%-- DATA_CONTESTADA%' FROM _agora WHERE nome = 'exclusive_auto_portao')
  AND (SELECT md5(d) FROM _agora WHERE nome = 'exclusive_auto_enviar') = (SELECT m FROM _prod WHERE nome = 'exclusive_auto_enviar')
  AND (SELECT count(*) FROM _rb) = 3
  AND (SELECT bool_and(b.m = p.m AND b.atrib = p.atrib) FROM _rb b JOIN _prod p USING (nome))
  AND (SELECT bool_and(b.m = f.m) FROM _rb b JOIN _f2md5 f USING (nome)) AND (SELECT count(*) FROM _f2md5) = 3,
  'R15 atributos = producao + so a condicao nova; rollback = md5 da 20270327120000');

-- Relatório (protocolo do kit): só rótulo e ok/FALHA, e a contagem.
\o
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
