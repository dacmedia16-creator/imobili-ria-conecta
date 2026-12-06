-- Lote A (t_d4b69854): asserções. Roda DEPOIS da fixture (clicksign_aviso_venda_sem_usuario_fixture.sql) e da
-- migration 20270217120000, dentro da transação revertida de run-clicksign-aviso-venda-sem-usuario.sh.
-- Com SEM_MIGRATION=1 o runner roda isto SEM a migration: os casos de venda sem usuário e da sincronização
-- sem usuário TÊM de dar FALHA (reprodução do defeito).
-- Pessoas por apelido: capt, vend, extra, lider, colider, criador (org A); inativo (perfil inativo);
-- lanc/legado (corretor_id); gestor_x (extra não corretor); b_* (org B).

-- ===== Reprodução registrada na fixture (antes da migration, service_role sem JWT) =====
SELECT pg_temp.ok((SELECT v FROM antes WHERE k = 'dest:e_padrao') = 'criador',
  'antes: venda sem usuário avisava só quem criou o envio [' || (SELECT v FROM antes WHERE k = 'dest:e_padrao') || ']');

-- ===== a) venda sem usuário: corretores + líder + co-líder + quem criou =====
SELECT pg_temp.jwt(NULL);
SET LOCAL ROLE service_role;
CREATE TEMP TABLE dest AS
  SELECT x.k, pg_temp.nomes(ARRAY(SELECT public.clicksign_aviso_destinos(e, NULL)
    FROM public.clicksign_envelopes e WHERE e.id = x.id)) AS v
  FROM env x;
CREATE FUNCTION pg_temp.d(_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM dest WHERE k = _k $$;
SELECT pg_temp.ok(pg_temp.d('e_padrao') = 'capt,colider,criador,extra,lider,vend',
  'a) venda sem usuário (service_role): captador, vendedor, extra corretor, líder, co-líder e quem criou ['
  || pg_temp.d('e_padrao') || ']');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.nomes(ARRAY(SELECT public.clicksign_aviso_destinos(e, NULL) FROM public.clicksign_envelopes e
    WHERE e.id = pg_temp.e('e_padrao'))) = 'capt,colider,criador,extra,lider,vend',
  'a) venda sem usuário (postgres, rotina do servidor): mesma lista');

-- ===== b) lançamento -> corretor_id; legado sem captador/vendedor -> corretor_id =====
SELECT pg_temp.ok(pg_temp.d('e_lanc') = 'criador,lanc',
  'b) lançamento: só o corretor_id (captador e extra da venda não entram) [' || pg_temp.d('e_lanc') || ']');
SELECT pg_temp.ok(pg_temp.d('e_legado') = 'criador,legado',
  'b) venda sem captador/vendedor/extras: cai no corretor_id [' || pg_temp.d('e_legado') || ']');

-- ===== c) negativos: outra org, inativo, _sem, papel não corretor =====
SELECT pg_temp.ok(pg_temp.d('e_ab') = 'criador',
  'c) envelope da org A com venda da org B: nenhum corretor da B [' || pg_temp.d('e_ab') || ']');
SELECT pg_temp.ok(position('b_' IN pg_temp.d('e_padrao')) = 0,
  'c) extra da org B, co-líder gravado na org B e equipe da org B (vendedor ligado por engano) não entram');
SELECT pg_temp.ok(position('inativo' IN pg_temp.d('e_padrao')) = 0 AND position('gestor_x' IN pg_temp.d('e_padrao')) = 0,
  'c) extra com perfil inativo e extra de papel gestor (não corretor) não entram');
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.nomes(ARRAY(SELECT public.clicksign_aviso_destinos(e, pg_temp.p('vend'))
    FROM public.clicksign_envelopes e WHERE e.id = pg_temp.e('e_padrao'))) = 'capt,colider,criador,extra,lider',
  'c) _sem (quem agiu) fica fora da lista');
RESET ROLE;

-- ===== d) captação: igual a antes (regressão) =====
SELECT pg_temp.ok(pg_temp.d('e_cap') = (SELECT v FROM antes WHERE k = 'dest:e_cap')
  AND pg_temp.d('e_cap') = 'capt,colider,criador,lider',
  'd) captação: destinos iguais antes/depois [' || pg_temp.d('e_cap') || ' / ' || (SELECT v FROM antes WHERE k = 'dest:e_cap') || ']');
SELECT pg_temp.ok((SELECT count(*) FROM antes a JOIN dest d ON 'dest:' || d.k = a.k
                    WHERE d.k IN ('e_cap') AND a.v = d.v) = 1
  AND (SELECT v FROM antes WHERE k = 'pg:e_cap') = (SELECT v FROM antes WHERE k = 'dest:e_cap'),
  'd) captação: service_role e postgres davam a mesma lista antes');

-- ===== a) ponta a ponta: o gatilho do envelope avisa sem usuário (sino + fila do WhatsApp) =====
SELECT pg_temp.jwt(NULL);
SET LOCAL ROLE service_role;
UPDATE public.clicksign_envelopes SET status = 'running', last_event = 'activated' WHERE id = pg_temp.e('e_padrao');
SELECT public.clicksign_aviso_assinou(pg_temp.e('e_padrao'), NULL, 1);
RESET ROLE;
CREATE FUNCTION pg_temp.sino(_like text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.nomes(ARRAY(SELECT n.user_id FROM public.notifications n
    WHERE n.tipo = 'clicksign_status' AND n.sale_id = pg_temp.s('v_padrao') AND n.titulo LIKE _like)) $$;
SELECT pg_temp.ok(pg_temp.sino('%contrato enviado para assinatura') = 'capt,colider,extra,lider,vend',
  'a) enviado sem usuário: sino para captador, vendedor, extra, líder e co-líder (quem enviou não se avisa) ['
  || pg_temp.sino('%contrato enviado para assinatura') || ']');
SELECT pg_temp.ok(pg_temp.nomes(ARRAY(SELECT f.user_id FROM public.clicksign_whatsapp_fila f
    WHERE f.envelope_id = pg_temp.e('e_padrao') AND f.evento = 'enviado')) = 'capt,colider,extra,lider,vend',
  'a) enviado sem usuário: fila do WhatsApp para os mesmos 5 (nada é enviado no teste)');
SELECT pg_temp.ok(pg_temp.sino('%assinou') = 'capt,colider,criador,extra,lider,vend',
  'a) assinou (webhook) sem usuário: sino para os 6 [' || pg_temp.sino('%assinou') || ']');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications n JOIN pessoa p ON p.id = n.user_id
                    WHERE p.k LIKE 'b\_%' OR p.k IN ('inativo', 'gestor_x')) = 0,
  'c) nenhum sino para org B, inativo ou extra não corretor');

-- ===== permissões de clicksign_aviso_destinos =====
SELECT pg_temp.ok((SELECT pg_get_userbyid(proowner) = 'postgres' AND prosecdef AND proconfig = ARRAY['search_path=""']
                     FROM pg_proc WHERE oid = 'public.clicksign_aviso_destinos(public.clicksign_envelopes,uuid)'::regprocedure),
  'grants: clicksign_aviso_destinos dono postgres, SECURITY DEFINER, search_path vazio');
SELECT pg_temp.ok(has_function_privilege('service_role', 'public.clicksign_aviso_destinos(public.clicksign_envelopes,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.clicksign_aviso_destinos(public.clicksign_envelopes,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.clicksign_aviso_destinos(public.clicksign_envelopes,uuid)', 'EXECUTE'),
  'grants: clicksign_aviso_destinos só service_role (authenticated/anon não)');
SELECT pg_temp.jwt('capt');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err('SELECT count(*) FROM public.clicksign_envelopes e, public.clicksign_aviso_destinos(e, NULL)') LIKE '42501%',
  'grants: usuário logado chamando clicksign_aviso_destinos recebe 42501');
RESET ROLE;

-- ===== e) sincronizar_* =====
-- e1) Gatilho do Pagamento disparado SEM usuário (service_role, sem JWT) sincroniza a Ocorrência vazia.
SELECT pg_temp.jwt(NULL);
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.err(format('UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = %L',
  pg_temp.s('s_srv'))) IS NULL, 'e) sem usuário: gravação do Pagamento aceita');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.occ('s_srv') = (SELECT v FROM antes WHERE k = 'user0')
  AND pg_temp.occ('s_srv') LIKE '300000.00|300000.00|5.000|15000.00|t|200000.00|Caixa|2027-01-20|%',
  'e) sem usuário: Ocorrência sincroniza (valores, comissão, financiamento e divisão) igual ao caminho com usuário ['
  || coalesce(pg_temp.occ('s_srv'), '-') || ']');
-- e2) Usuário logado da mesma org: resultado igual ao de antes da migration.
SELECT pg_temp.jwt('criador');
SET LOCAL ROLE authenticated;
INSERT INTO antes VALUES ('user1:erro', pg_temp.err(format(
  'UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = %L', pg_temp.s('s_user1'))));
RESET ROLE;
SELECT pg_temp.jwt(NULL);
SELECT pg_temp.ok((SELECT v FROM antes WHERE k = 'user0:erro') IS NULL AND (SELECT v FROM antes WHERE k = 'user1:erro') IS NULL
  AND pg_temp.occ('s_user1') = (SELECT v FROM antes WHERE k = 'user0'),
  'e) gestor logado da mesma org: Ocorrência igual à de antes da migration [' || coalesce(pg_temp.occ('s_user1'), '-')
  || ' / antes ' || coalesce((SELECT v FROM antes WHERE k = 'user0'), '-') || ' / erros '
  || coalesce((SELECT v FROM antes WHERE k = 'user0:erro'), '-') || ' ' || coalesce((SELECT v FROM antes WHERE k = 'user1:erro'), '-') || ']');
-- e3) Usuário de OUTRA org não altera a venda alheia.
SELECT pg_temp.jwt('b_lider');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.sincronizar_ocorrencia_antes_financeiro(%L)', pg_temp.s('s_gate'))) LIKE '42501%'
  AND pg_temp.err(format('SELECT public.sincronizar_comissao_ocorrencia_em_analise(%L)', pg_temp.s('a_gate'))) LIKE '42501%',
  'e) usuário da org B chamando as sincronizar_* direto: 42501');
SELECT pg_temp.err(format('UPDATE public.sale_payment SET entrada_valor = entrada_valor WHERE sale_id = %L', pg_temp.s('s_gate')));
RESET ROLE;
-- Mesmo pelo papel que tem EXECUTE (mt_1b_definer), com o JWT da org B: a trava mt_1b_gate barra.
SET LOCAL ROLE mt_1b_definer;
SELECT pg_temp.err(format('SELECT public.sincronizar_ocorrencia_antes_financeiro(%L)', pg_temp.s('s_gate')));
SELECT pg_temp.err(format('SELECT public.sincronizar_comissao_ocorrencia_em_analise(%L)', pg_temp.s('a_gate')));
RESET ROLE;
SELECT pg_temp.jwt(NULL);
SELECT pg_temp.ok(pg_temp.occ('s_gate') = 'f|0',
  'e) usuário da org B: Ocorrência da venda da org A continua vazia [' || coalesce(pg_temp.occ('s_gate'), '-') || ']');
-- e4) Em análise do Financeiro: comissão corrigida na venda chega à Ocorrência sem usuário.
SET LOCAL session_replication_role = replica;
UPDATE public.sales SET percentual_comissao = 6, valor_total_comissao = 10800 WHERE id IN (pg_temp.s('a_srv'), pg_temp.s('a_gate'));
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE service_role;
SELECT public.sincronizar_comissao_ocorrencia_em_analise(pg_temp.s('a_srv'));
RESET ROLE;
SELECT pg_temp.jwt('b_lider');
SET LOCAL ROLE mt_1b_definer;
SELECT public.sincronizar_comissao_ocorrencia_em_analise(pg_temp.s('a_gate'));
RESET ROLE;
SELECT pg_temp.jwt(NULL);
SELECT pg_temp.ok(split_part(pg_temp.occ('a_srv'), '|', 4) = '10800.00',
  'e) em análise sem usuário: comissão R$ 10.800 chega à Ocorrência [' || coalesce(pg_temp.occ('a_srv'), '-') || ']');
SELECT pg_temp.ok(split_part(pg_temp.occ('a_gate'), '|', 4) = '5400.00',
  'e) em análise com JWT da org B: Ocorrência da org A não muda [' || coalesce(pg_temp.occ('a_gate'), '-') || ']');

-- ===== permissões das sincronizar_* =====
SELECT pg_temp.ok((SELECT bool_and(pg_get_userbyid(proowner) = 'postgres' AND prosecdef AND proconfig = ARRAY['search_path=""'])
                     FROM pg_proc WHERE oid IN ('public.sincronizar_ocorrencia_antes_financeiro(uuid)'::regprocedure,
                                                'public.sincronizar_comissao_ocorrencia_em_analise(uuid)'::regprocedure)),
  'grants: sincronizar_* dono postgres, SECURITY DEFINER, search_path vazio');
SELECT pg_temp.ok((SELECT bool_and(has_function_privilege('service_role', o, 'EXECUTE') AND has_function_privilege('mt_1b_definer', o, 'EXECUTE')
                     AND NOT has_function_privilege('authenticated', o, 'EXECUTE') AND NOT has_function_privilege('anon', o, 'EXECUTE'))
                     FROM unnest(ARRAY['public.sincronizar_ocorrencia_antes_financeiro(uuid)'::regprocedure,
                                       'public.sincronizar_comissao_ocorrencia_em_analise(uuid)'::regprocedure]) o),
  'grants: sincronizar_* só service_role e mt_1b_definer (como antes); authenticated/anon não');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' FALHAS=' || count(*) FILTER (WHERE NOT ok) FROM r;
