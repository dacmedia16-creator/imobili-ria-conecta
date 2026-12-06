-- Suíte da distribuição em 4 modos (t_737ad55e, SPEC t_f6d0fcc3 §10). Roda DEPOIS da migration 20270224120000, como
-- postgres, na transação desfeita do runner. Ordem por id dos corretores da A: ANA BRU DIE FER NOV GAB HEL IGO.
-- Equipe Alfa (tmh): TL (team_leader), ANA, BRU, DIE, FER. Equipe Beta (líder GA): GAB, HEL, IGO. NOV sem equipe.

-- ===== F1 =====================================================================================================
-- T2 modo 1 (dono da captação)
DO $x$ DECLARE L uuid; BEGIN
  PERFORM pg_temp.cfg('captador');
  L := pg_temp.lead('T2a', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T2 modo 1: lead com captador elegível vai ao captador, prazo gravado = agora + 60 min',
    pg_temp.r(L) = 'ANA' AND pg_temp.min(L) = 60 AND pg_temp.nota(L) LIKE '%captador do imovel', pg_temp.r(L) || ' ' || pg_temp.min(L));
  L := pg_temp.lead('T2b', NULL);
  PERFORM pg_temp.ok('T2 modo 1: sem imóvel + dist_sem_imovel=rodizio -> rodízio geral',
    pg_temp.r(L) = 'ANA' AND pg_temp.nota(L) LIKE '%rodizio' AND pg_temp.ponteiro() = 'ANA', pg_temp.r(L) || ' ' || pg_temp.nota(L));
  UPDATE public.lead_config SET dist_sem_imovel = 'gestor' WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T2c', NULL);
  PERFORM pg_temp.ok('T2 modo 1: sem imóvel + dist_sem_imovel=gestor -> banco',
    pg_temp.r(L) = 'BANCO' AND pg_temp.nota(L) LIKE '%sem imovel identificado%', pg_temp.r(L) || ' ' || pg_temp.nota(L));
  UPDATE public.lead_config SET dist_sem_imovel = 'rodizio' WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.pausar('ANA');
  L := pg_temp.lead('T2d', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T2 modo 1: captador pausado = como sem imóvel (Q5) -> rodízio geral, nunca o captador',
    pg_temp.r(L) = 'BRU' AND pg_temp.nota(L) LIKE '%rodizio', pg_temp.r(L));
  DELETE FROM public.lead_fila_pausa WHERE user_id = pg_temp.u('ANA');
  PERFORM pg_temp.ativo('ANA', false);
  L := pg_temp.lead('T2e', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T2 modo 1: captador inativo -> rodízio geral', pg_temp.r(L) = 'DIE', pg_temp.r(L));
END $x$;

-- T3 modo 1 vencido
DO $x$ DECLARE L uuid; _ev integer; BEGIN
  PERFORM pg_temp.cfg('captador');
  L := pg_temp.lead('T3a', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T3 modo 1 vencido + gestor -> banco (avisa o gestor)',
    pg_temp.passa(L) = 'BANCO' AND pg_temp.nota(L) LIKE '%captador nao aceitou%', pg_temp.r(L) || ' ' || pg_temp.nota(L));
  UPDATE public.lead_config SET dist_captador_sem_aceite = 'continua' WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T3b', pg_temp.u('ANA'));
  SELECT count(*) INTO _ev FROM public.lead_eventos WHERE lead_id = L;
  PERFORM pg_temp.ok('T3 modo 1 vencido + continua -> job não redistribui (0 eventos novos, segue com o captador)',
    pg_temp.passa(L) = 'ANA' AND pg_temp.q(format('SELECT count(*)::text FROM public.lead_eventos WHERE lead_id = %L', L))::int = _ev, pg_temp.r(L));
  PERFORM pg_temp.ok('T3 modo 1 continua: o captador ainda aceita depois do prazo',
    pg_temp.chamar(pg_temp.u('ANA'), format('SELECT (public.lead_aceitar(%L) IS NOT NULL)::text', L)) = 'true', 'ok');
END $x$;

-- T4 modo 3: ordem da fila editável, ponteiro
DO $x$ DECLARE L1 uuid; L2 uuid; L3 uuid; L4 uuid; L5 uuid; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  PERFORM pg_temp.ok('T4 admin ordena a fila geral (HEL, ANA, GAB)',
    pg_temp.e(pg_temp.chamar(pg_temp.u('AA'), 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('HEL', 'ANA', 'GAB') || ')::text')) = 'ok', 'ok');
  L1 := pg_temp.lead('T4a', pg_temp.u('ANA')); L2 := pg_temp.lead('T4b', NULL); L3 := pg_temp.lead('T4c', NULL);
  L4 := pg_temp.lead('T4d', NULL);
  PERFORM pg_temp.ok('T4 modo 3 segue a ordem da fila (não o id); sem linha = fim, por id',
    pg_temp.r(L1) || ',' || pg_temp.r(L2) || ',' || pg_temp.r(L3) || ',' || pg_temp.r(L4) = 'HEL,ANA,GAB,BRU',
    pg_temp.r(L1) || ',' || pg_temp.r(L2) || ',' || pg_temp.r(L3) || ',' || pg_temp.r(L4));
  PERFORM pg_temp.ok('T4 quem recebeu move o ponteiro; prazo 60', pg_temp.ponteiro() = 'BRU' AND pg_temp.min(L4) = 60, pg_temp.ponteiro());
  PERFORM pg_temp.ok('T4 sem aceite + proximo -> o seguinte da fila', pg_temp.passa(L1) = 'DIE', pg_temp.r(L1));
  UPDATE public.lead_config SET rodizio_ultimo_id = pg_temp.u('TL') WHERE organization_id = pg_temp.u('A');
  L5 := pg_temp.lead('T4e', NULL);
  PERFORM pg_temp.ok('T4 ponteiro fora da fila -> começa do 1º', pg_temp.r(L5) = 'HEL', pg_temp.r(L5));
  UPDATE public.lead_config SET dist_rodizio_sem_aceite = 'gestor' WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.ok('T4 sem aceite + gestor -> banco', pg_temp.passa(L5) = 'BANCO' AND pg_temp.nota(L5) LIKE '%rodizio sem aceite%', pg_temp.r(L5));
  -- Sem fila nenhuma = ordem e ponteiro de produção (id > ponteiro), inclusive ponteiro de quem não está no rodízio.
  DELETE FROM public.lead_fila WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.ok('T4 sem fila: igual à produção (próximo id depois do ponteiro TL = ANA)',
    pg_temp.ap(public.lead_rodizio_proximo(pg_temp.u('A'), pg_temp.u('TL'), '{}')::text) = 'ANA'
    AND pg_temp.ap(public.lead_rodizio_proximo(pg_temp.u('A'), pg_temp.u('IGO'), '{}')::text) = 'ANA'
    AND pg_temp.ap(public.lead_rodizio_proximo(pg_temp.u('A'), pg_temp.u('FER'), '{}')::text) = 'NOV', 'ok');
END $x$;

-- T5 / T6 / T7 pausa e manual
DO $x$ DECLARE L uuid; L2 uuid; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  L := pg_temp.lead('T5a', NULL);
  PERFORM pg_temp.ok('T5 (controle) sem pausa o 1º é ANA', pg_temp.r(L) = 'ANA', pg_temp.r(L));
  PERFORM pg_temp.ok('T5 admin pausa ANA pela RPC',
    pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_fila_pausar(%L, true)::text', pg_temp.u('ANA'))) = 'true', 'ok');
  PERFORM pg_temp.job();
  PERFORM pg_temp.ok('T5 lead que já está com o pausado permanece com ele', pg_temp.r(L) = 'ANA', pg_temp.r(L));
  UPDATE public.lead_config SET rodizio_ultimo_id = NULL WHERE organization_id = pg_temp.u('A');
  L2 := pg_temp.lead('T5b', NULL);
  PERFORM pg_temp.ok('T5 modo 3: pausado nunca é escolhido (ponteiro zerado pula ANA)', pg_temp.r(L2) = 'BRU', pg_temp.r(L2));
  PERFORM pg_temp.ok('T5 admin despausa ANA pela RPC',
    pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_fila_pausar(%L, false)::text', pg_temp.u('ANA'))) = 'false', 'ok');
  PERFORM pg_temp.ok('T5 despausada volta a ser a 1ª da fila', pg_temp.ap(public.lead_rodizio_proximo(pg_temp.u('A'), NULL, '{}')::text) = 'ANA', 'ok');
  PERFORM pg_temp.pausar('ANA', 'BRU', 'DIE', 'FER', 'NOV', 'GAB', 'HEL', 'IGO');
  L := pg_temp.lead('T6', NULL);
  PERFORM pg_temp.ok('T6 todos pausados -> banco, sem erro', pg_temp.r(L) = 'BANCO' AND pg_temp.nota(L) LIKE '%ninguem disponivel%', pg_temp.r(L));
  PERFORM pg_temp.cfg('manual');
  L := pg_temp.lead('T7', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T7 modo 4 -> banco, nenhum responsável',
    pg_temp.r(L) = 'BANCO' AND (SELECT responsavel_id IS NULL AND prazo_aceite_ate IS NULL FROM public.leads WHERE id = L), pg_temp.r(L));
END $x$;

-- T8 lead_fila_ordenar / T9 lead_distribuicao_salvar (validação)
DO $x$ DECLARE AA uuid := pg_temp.u('AA'); BEGIN
  PERFORM pg_temp.cfg('rodizio');
  PERFORM pg_temp.ok('T8 ordenar rejeita corretor de outra imobiliária (22023)',
    pg_temp.chamar(AA, 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('ANA', 'CB') || ')::text') = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T8 ordenar rejeita inelegível (team_leader) (22023)',
    pg_temp.chamar(AA, 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('ANA', 'TL') || ')::text') = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T8 ordenar rejeita repetido (22023)',
    pg_temp.chamar(AA, 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('ANA', 'BRU', 'ANA') || ')::text') = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T8 ordenar equipe rejeita colega de outra equipe (22023)',
    pg_temp.chamar(AA, format('SELECT public.lead_fila_ordenar(%L, ', pg_temp.u('ALFA')) || pg_temp.arr('ANA', 'GAB') || ')::text') = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T8 ordenar aceita ordem válida (geral e equipe) e grava as posições',
    pg_temp.e(pg_temp.chamar(AA, 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('IGO', 'ANA') || ')::text')) = 'ok'
    AND pg_temp.e(pg_temp.chamar(AA, format('SELECT public.lead_fila_ordenar(%L, ', pg_temp.u('ALFA')) || pg_temp.arr('FER', 'ANA', 'BRU', 'DIE') || ')::text')) = 'ok'
    AND pg_temp.q($q$SELECT string_agg(pg_temp.ap(user_id::text) || posicao, ',' ORDER BY team_id NULLS FIRST, posicao) FROM public.lead_fila
          WHERE organization_id = pg_temp.u('A')$q$) = 'IGO1,ANA2,FER1,ANA2,BRU3,DIE4', 'ok');
  PERFORM pg_temp.ok('T9 salvar rejeita modo inválido e o antigo captador_depois_rodizio (22023)',
    pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('xyz', 60, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador_depois_rodizio', 60, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T9 salvar rejeita prazo fora da faixa (0 e 1441) e opção inválida (22023)',
    pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador', 0, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador', 1441, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador', 60, 30, 'banco', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador', 60, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', NULL)::text$s$) = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T9 salvar válido grava tudo (lido pela lead_fila_ler)',
    pg_temp.e(pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador', 45, 30, 'gestor', 'rodizio', 'proximo', 'continua', false)::text$s$)) = 'ok'
    AND pg_temp.q($q$SELECT distribuicao || prazo_aceite_min || dist_sem_imovel || dist_captador_sem_aceite || dist_fora_horario::text FROM public.lead_config
          WHERE organization_id = pg_temp.u('A')$q$) = 'captador45gestorcontinuafalse'
    AND (pg_temp.chamar(AA, 'SELECT public.lead_fila_ler()->''config''->>''distribuicao''')) = 'captador', 'ok');
  PERFORM pg_temp.ok('T9 lead_config_salvar (antigo) aceita os 5 valores e segue rejeitando inválido',
    pg_temp.e(pg_temp.chamar(AA, $s$SELECT public.lead_config_salvar(60, 7, 30, 'captador_equipe')::text$s$)) = 'ok'
    AND pg_temp.e(pg_temp.chamar(AA, $s$SELECT public.lead_config_salvar(60, 7, 30, 'captador_depois_rodizio')::text$s$)) = 'ok'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_config_salvar(60, 7, 30, 'xyz')::text$s$) = 'ERRO:22023', 'ok');
END $x$;

-- T10 negativos de papel (42501, nenhum dado) e positivos do admin; cross-org
DO $x$ DECLARE k text; _r text; _neg boolean := true; _info text := ''; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  INSERT INTO public.lead_fila_pausa (organization_id, user_id) VALUES (pg_temp.u('B'), pg_temp.u('CB'));
  FOREACH k IN ARRAY ARRAY['GA', 'TL', 'ANA', 'JU', 'FI', 'LO'] LOOP
    FOREACH _r IN ARRAY ARRAY[
      pg_temp.chamar(pg_temp.u(k), $s$SELECT public.lead_distribuicao_salvar('rodizio', 60, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', true)::text$s$),
      pg_temp.chamar(pg_temp.u(k), 'SELECT public.lead_fila_ler()::text'),
      pg_temp.chamar(pg_temp.u(k), 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('ANA') || ')::text'),
      pg_temp.chamar(pg_temp.u(k), format('SELECT public.lead_fila_pausar(%L, true)::text', pg_temp.u('BRU'))),
      pg_temp.chamar(pg_temp.u(k), 'SELECT count(*)::text FROM public.lead_fila'),
      pg_temp.chamar(pg_temp.u(k), 'SELECT count(*)::text FROM public.lead_fila_pausa'),
      pg_temp.chamar(pg_temp.u(k), 'SELECT dist_sem_imovel FROM public.lead_config LIMIT 1')] LOOP
      IF _r IS DISTINCT FROM 'ERRO:42501' THEN _neg := false; _info := _info || k || '=' || coalesce(_r, 'null') || ' '; END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.ok('T10 gestor, TL, corretor, jurídico, financeiro e locação: 42501 nas 4 RPCs, nas 2 tabelas e na config nova', _neg, _info);
  _neg := true; _info := '';
  FOREACH _r IN ARRAY ARRAY[
    pg_temp.chamar(NULL, $s$SELECT public.lead_distribuicao_salvar('rodizio', 60, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', true)::text$s$, 'anon'),
    pg_temp.chamar(NULL, 'SELECT public.lead_fila_ler()::text', 'anon'),
    pg_temp.chamar(NULL, 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('ANA') || ')::text', 'anon'),
    pg_temp.chamar(NULL, format('SELECT public.lead_fila_pausar(%L, true)::text', pg_temp.u('BRU')), 'anon'),
    pg_temp.chamar(NULL, 'SELECT count(*)::text FROM public.lead_fila', 'anon'),
    pg_temp.chamar(NULL, 'SELECT count(*)::text FROM public.lead_fila_pausa', 'anon'),
    pg_temp.chamar(NULL, 'SELECT public.lead_fila_ler()::text', 'authenticated'),
    pg_temp.chamar(pg_temp.u('ANA'), format('SELECT public.lead_distribuir(%L, NULL, NULL, NULL)::text', gen_random_uuid())),
    pg_temp.chamar(pg_temp.u('AA'), 'SELECT public.leads_processar_prazos()::text'),
    pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_proxima_abertura(%L)::text', now())),
    pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_equipe_proximo(%L, %L, NULL, NULL)::text', pg_temp.u('A'), pg_temp.u('ALFA')))] LOOP
    IF _r IS DISTINCT FROM 'ERRO:42501' THEN _neg := false; _info := _info || coalesce(_r, 'null') || ' '; END IF;
  END LOOP;
  PERFORM pg_temp.ok('T10 sem login (anon e authenticated sem sessão) e funções internas (distribuir, job, janela, equipe): 42501', _neg, _info);
  PERFORM pg_temp.ok('T10 nada mudou com as tentativas negadas (fila e pausa da A vazias; pausa da B intacta)',
    NOT EXISTS (SELECT 1 FROM public.lead_fila WHERE organization_id = pg_temp.u('A'))
    AND NOT EXISTS (SELECT 1 FROM public.lead_fila_pausa WHERE organization_id = pg_temp.u('A'))
    AND (SELECT distribuicao FROM public.lead_config WHERE organization_id = pg_temp.u('A')) = 'rodizio'
    AND EXISTS (SELECT 1 FROM public.lead_fila_pausa WHERE organization_id = pg_temp.u('B')), 'ok');
  _r := pg_temp.chamar(pg_temp.u('AA'), 'SELECT public.lead_fila_ler()::text');
  PERFORM pg_temp.ok('T10 admin lê a fila só da própria imobiliária (8 corretores, 2 equipes, sem gente da B)',
    jsonb_array_length(_r::jsonb->'geral') = 8 AND jsonb_array_length(_r::jsonb->'equipes') = 2
    AND _r NOT LIKE '%' || pg_temp.u('CB') || '%' AND _r NOT LIKE '%' || pg_temp.u('TL') || '%'
    AND (SELECT string_agg(m->>'nome', ',' ORDER BY (m->>'posicao')::int) FROM jsonb_array_elements(_r::jsonb->'equipes'->0->'membros') m)
        = 'Pessoa Ficticia ANA,Pessoa Ficticia BRU,Pessoa Ficticia DIE,Pessoa Ficticia FER'
    AND (_r::jsonb->'geral'->0->>'proximo')::boolean, left(_r, 300));
  PERFORM pg_temp.ok('T10 cross-org: admin da B não ordena nem pausa corretor da A (22023) e não vê a fila da A',
    pg_temp.chamar(pg_temp.u('BA'), 'SELECT public.lead_fila_ordenar(NULL, ' || pg_temp.arr('ANA') || ')::text') = 'ERRO:22023'
    AND pg_temp.chamar(pg_temp.u('BA'), format('SELECT public.lead_fila_pausar(%L, true)::text', pg_temp.u('ANA'))) = 'ERRO:22023'
    AND pg_temp.chamar(pg_temp.u('BA'), 'SELECT public.lead_fila_ler()::text') NOT LIKE '%' || pg_temp.u('ANA') || '%'
    AND (pg_temp.chamar(pg_temp.u('BA'), 'SELECT public.lead_fila_ler()::text'))::jsonb->'geral'->0->>'pausado' = 'true'
    AND NOT EXISTS (SELECT 1 FROM public.lead_fila_pausa WHERE organization_id = pg_temp.u('A')), 'ok');
  PERFORM pg_temp.ok('T10 admin da B salva só a própria distribuição (A segue rodizio)',
    pg_temp.e(pg_temp.chamar(pg_temp.u('BA'), $s$SELECT public.lead_distribuicao_salvar('manual', 60, 30, 'rodizio', 'rodizio', 'proximo', 'gestor', true)::text$s$)) = 'ok'
    AND pg_temp.q($q$SELECT distribuicao FROM public.lead_config WHERE organization_id = pg_temp.u('B')$q$) = 'manual'
    AND pg_temp.q($q$SELECT distribuicao FROM public.lead_config WHERE organization_id = pg_temp.u('A')$q$) = 'rodizio', 'ok');
END $x$;

-- T11 prazo_aceite_ate / distribuir_apos do lead (RLS de leads)
DO $x$ DECLARE L uuid; q text; BEGIN
  PERFORM pg_temp.cfg('captador');
  L := pg_temp.lead('T11', pg_temp.u('HEL'));
  q := format('SELECT coalesce((SELECT (prazo_aceite_ate IS NOT NULL)::text || ''/'' || (distribuir_apos IS NULL)::text FROM public.leads WHERE id = %L), ''sem linha'')', L);
  PERFORM pg_temp.ok('T11 próprio corretor e admin veem o prazo do lead; gestor da equipe também',
    pg_temp.chamar(pg_temp.u('HEL'), q) = 'true/true' AND pg_temp.chamar(pg_temp.u('AA'), q) = 'true/true'
    AND pg_temp.chamar(pg_temp.u('GA'), q) = 'true/true',
    pg_temp.chamar(pg_temp.u('HEL'), q) || ' ' || pg_temp.chamar(pg_temp.u('AA'), q) || ' ' || pg_temp.chamar(pg_temp.u('GA'), q));
  PERFORM pg_temp.ok('T11 outro corretor, TL de outra equipe e admin de outra imobiliária não veem (sem linha)',
    pg_temp.chamar(pg_temp.u('ANA'), q) = 'sem linha' AND pg_temp.chamar(pg_temp.u('TL'), q) = 'sem linha'
    AND pg_temp.chamar(pg_temp.u('BA'), q) = 'sem linha' AND pg_temp.chamar(pg_temp.u('CB'), q) = 'sem linha',
    pg_temp.chamar(pg_temp.u('ANA'), q) || ' ' || pg_temp.chamar(pg_temp.u('TL'), q) || ' ' || pg_temp.chamar(pg_temp.u('BA'), q));
END $x$;

-- T12 aviso a quem age na vez (trigger zz_lead_portal_aviso do PR1)
DO $x$ DECLARE L uuid; L2 uuid; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  UPDATE public.lead_config SET portal_aviso_whats = true WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T12a', NULL, 'grupo_olx');
  PERFORM pg_temp.ok('T12 aviso pendente para quem recebeu', pg_temp.av(L) = 'portal:ANA:pendente', pg_temp.av(L));
  UPDATE public.lead_avisos_corretor SET status = 'enviada' WHERE lead_id = L;
  PERFORM pg_temp.passa(L);
  PERFORM pg_temp.ok('T12 troca pelo job: 1 aviso, agora para o NOVO responsável (nunca o anterior nem o admin)',
    pg_temp.r(L) = 'BRU' AND pg_temp.av(L) = 'portal:BRU:pendente', pg_temp.av(L));
  UPDATE public.lead_avisos_corretor SET status = 'enviada' WHERE lead_id = L;
  UPDATE public.leads SET responsavel_id = responsavel_id WHERE id = L;
  PERFORM pg_temp.ok('T12 mesmo corretor não duplica nem reenvia', pg_temp.av(L) = 'portal:BRU:enviada', pg_temp.av(L));
  UPDATE public.lead_config SET portal_aviso_whats = false WHERE organization_id = pg_temp.u('A');
  L2 := pg_temp.lead('T12b', NULL, 'grupo_olx');
  PERFORM pg_temp.passa(L2);
  PERFORM pg_temp.ok('T12 chave desligada -> 0 avisos', pg_temp.av(L2) = '' AND pg_temp.r(L2) NOT IN ('-', 'BANCO'), pg_temp.av(L2));
END $x$;

-- Prazo gravado por lead: lead_atribuir grava; outra reatribuição que só mexe em atribuido_em limpa (cálculo antigo)
DO $x$ DECLARE L uuid; BEGIN
  PERFORM pg_temp.cfg('manual');
  L := pg_temp.lead('TP', NULL);
  PERFORM pg_temp.ok('prazo: atribuição à mão (admin, lead no banco) -> prazo_aceite_ate = agora + prazo de aceite',
    pg_temp.ap(pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_atribuir(%L, %L)::text', L, pg_temp.u('HEL')))) = 'HEL'
    AND pg_temp.min(L) = 60, coalesce(pg_temp.min(L)::text, 'nulo'));
  UPDATE public.leads SET atribuido_em = now() - interval '1 second' WHERE id = L;
  PERFORM pg_temp.ok('prazo: reatribuição que não grava o prazo (IA, reativo...) volta ao cálculo antigo (prazo nulo)',
    (SELECT prazo_aceite_ate IS NULL FROM public.leads WHERE id = L), 'ok');
END $x$;

-- ===== F2 (modo 2: captador + rodízio na equipe) ==============================================================
-- T16 + T21: ANA (60) -> BRU (30) -> FER (30; DIE pausado) -> geral (NOV); ponteiro só no geral
DO $x$ DECLARE L uuid; s text; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  UPDATE public.lead_config SET portal_aviso_whats = true, rodizio_ultimo_id = pg_temp.u('IGO') WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.pausar('DIE');
  L := pg_temp.lead('T16', pg_temp.u('ANA'), 'grupo_olx');
  s := pg_temp.r(L) || pg_temp.min(L) || ':' || pg_temp.av(L);
  PERFORM pg_temp.passa(L); s := s || ' > ' || pg_temp.r(L) || pg_temp.min(L) || ':' || pg_temp.av(L) || ':' || pg_temp.nota(L);
  PERFORM pg_temp.ok('T21 fase de equipe não move o ponteiro geral', pg_temp.ponteiro() = 'IGO', pg_temp.ponteiro());
  PERFORM pg_temp.passa(L); s := s || ' > ' || pg_temp.r(L) || pg_temp.min(L) || ':' || pg_temp.av(L);
  PERFORM pg_temp.passa(L); s := s || ' > ' || pg_temp.r(L) || pg_temp.min(L) || ':' || pg_temp.av(L) || ':' || pg_temp.nota(L);
  PERFORM pg_temp.ok('T16 sequência exata com prazos 60/30/30/60, evento e aviso ao novo em cada passo',
    s = 'ANA60:portal:ANA:pendente > BRU30:portal:BRU:pendente:nao aceito em 1 h; equipe do captador > FER30:portal:FER:pendente > NOV60:portal:NOV:pendente:nao aceito em 30 min; rodizio', s);
  PERFORM pg_temp.ok('T21 fase geral move o ponteiro', pg_temp.ponteiro() = 'NOV', pg_temp.ponteiro());
  PERFORM pg_temp.ok('T16 4 eventos de atribuição (1 atribuido + 3 redistribuido)',
    (SELECT count(*) FILTER (WHERE tipo = 'atribuido') || '+' || count(*) FILTER (WHERE tipo = 'redistribuido') FROM public.lead_eventos WHERE lead_id = L) = '1+3', 'ok');
END $x$;

-- Ordem da fila da equipe editável: começa depois do captador e dá a volta
DO $x$ DECLARE L uuid; s text; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  INSERT INTO public.lead_fila (organization_id, team_id, user_id, posicao)
  SELECT pg_temp.u('A'), pg_temp.u('ALFA'), pg_temp.u(k), o FROM unnest(ARRAY['FER', 'ANA', 'BRU', 'DIE']) WITH ORDINALITY x(k, o);
  PERFORM pg_temp.pausar('DIE');
  L := pg_temp.lead('TQ', pg_temp.u('ANA'));
  s := pg_temp.r(L); s := s || '>' || pg_temp.passa(L); s := s || '>' || pg_temp.passa(L);
  PERFORM pg_temp.ok('Q2 fila da equipe (FER, ANA, BRU, DIE): depois da ANA vem BRU, DIE pausado, volta a FER', s = 'ANA>BRU>FER', s);
END $x$;

-- T17 equipe vazia / sem equipe / só pausados -> dist_fim_equipe
DO $x$ DECLARE L uuid; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  L := pg_temp.lead('T17a', pg_temp.u('NOV'));
  PERFORM pg_temp.ok('T17 captador sem equipe vigente + fim=rodizio -> rodízio geral',
    pg_temp.r(L) = 'NOV' AND pg_temp.passa(L) = 'ANA' AND pg_temp.nota(L) LIKE '%rodizio', pg_temp.r(L));
  UPDATE public.lead_config SET dist_fim_equipe = 'gestor' WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T17b', pg_temp.u('NOV'));
  PERFORM pg_temp.ok('T17 captador sem equipe + fim=gestor -> banco',
    pg_temp.passa(L) = 'BANCO' AND pg_temp.nota(L) LIKE '%ninguem da equipe aceitou%', pg_temp.r(L));
  PERFORM pg_temp.pausar('HEL', 'IGO');
  L := pg_temp.lead('T17c', pg_temp.u('GAB'));
  PERFORM pg_temp.ok('T17 equipe só com pausados + fim=gestor -> banco', pg_temp.passa(L) = 'BANCO', pg_temp.r(L));
  UPDATE public.lead_config SET dist_fim_equipe = 'rodizio', rodizio_ultimo_id = NULL WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T17d', pg_temp.u('GAB'));
  PERFORM pg_temp.ok('T17 equipe só com pausados + fim=rodizio -> rodízio geral (pula pausados)',
    pg_temp.passa(L) = 'ANA' AND pg_temp.nota(L) LIKE '%rodizio', pg_temp.r(L));
  -- Equipe vazia: equipe nova só com o captador.
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES ('d1500000-0000-4000-8000-0000000000f3', pg_temp.u('TL'), 'Equipe Ficticia Gama', pg_temp.u('A'));
  INSERT INTO public.team_membership_history (membro_id, team_id, vigente_de, origem, organization_id)
  VALUES (pg_temp.u('NOV'), 'd1500000-0000-4000-8000-0000000000f3', now() - interval '1 day', 'carga_inicial', pg_temp.u('A'));
  UPDATE public.lead_config SET dist_fim_equipe = 'gestor' WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T17e', pg_temp.u('NOV'));
  PERFORM pg_temp.ok('T17 equipe vazia (só o captador) + fim=gestor -> banco', pg_temp.passa(L) = 'BANCO', pg_temp.r(L));
  DELETE FROM public.team_membership_history WHERE team_id = 'd1500000-0000-4000-8000-0000000000f3';
  DELETE FROM public.teams WHERE id = 'd1500000-0000-4000-8000-0000000000f3';
END $x$;

-- T18 outra equipe nunca recebe na fase de equipe; sem loop: termina no banco sem repetir ninguém
DO $x$ DECLARE L uuid; s text; i integer := 0; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  L := pg_temp.lead('T18', pg_temp.u('ANA'));
  s := pg_temp.r(L);
  WHILE pg_temp.r(L) <> 'BANCO' AND i < 15 LOOP s := s || ',' || pg_temp.passa(L); i := i + 1; END LOOP;
  PERFORM pg_temp.ok('T18 Alfa inteira antes de qualquer colega da Beta; cada um uma vez; termina no banco',
    s = 'ANA,BRU,DIE,FER,NOV,GAB,HEL,IGO,BANCO', s);
END $x$;

-- T19 captador inativo/pausado pula à equipe; sem imóvel -> dist_sem_imovel; captador líder usa a equipe dele
DO $x$ DECLARE L uuid; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  PERFORM pg_temp.ativo('ANA', false);
  L := pg_temp.lead('T19a', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T19 captador inativo -> direto à equipe dele (BRU, 30 min)', pg_temp.r(L) = 'BRU' AND pg_temp.min(L) = 30, pg_temp.r(L));
  PERFORM pg_temp.ativo('ANA', true);
  PERFORM pg_temp.pausar('ANA');
  L := pg_temp.lead('T19b', pg_temp.u('ANA'));
  PERFORM pg_temp.ok('T19 captador pausado -> direto à equipe (BRU)', pg_temp.r(L) = 'BRU', pg_temp.r(L));
  DELETE FROM public.lead_fila_pausa WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T19c', NULL);
  PERFORM pg_temp.ok('T19 sem imóvel + rodizio -> rodízio geral (60 min)', pg_temp.r(L) = 'ANA' AND pg_temp.min(L) = 60 AND pg_temp.nota(L) LIKE '%rodizio', pg_temp.r(L));
  UPDATE public.lead_config SET dist_sem_imovel = 'gestor' WHERE organization_id = pg_temp.u('A');
  L := pg_temp.lead('T19d', NULL);
  PERFORM pg_temp.ok('T19 sem imóvel + gestor -> banco', pg_temp.r(L) = 'BANCO', pg_temp.r(L));
  L := pg_temp.lead('T19e', pg_temp.u('GA'));
  PERFORM pg_temp.ok('T19 captador que é líder (sem history) -> recebe e depois vai à equipe que lidera (GAB)',
    pg_temp.r(L) = 'GA' AND pg_temp.passa(L) = 'GAB', pg_temp.r(L));
END $x$;

-- T20 atribuído à mão a quem não é o captador e não aceitou -> rodízio geral, sem fase de equipe
DO $x$ DECLARE L uuid; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  L := pg_temp.lead('T20', pg_temp.u('ANA'));
  UPDATE public.lead_config SET rodizio_ultimo_id = pg_temp.u('FER') WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_atribuir(%L, %L)::text', L, pg_temp.u('HEL')));
  PERFORM pg_temp.ok('T20 (controle) atribuído à mão à HEL', pg_temp.r(L) = 'HEL', pg_temp.r(L));
  PERFORM pg_temp.ok('T20 HEL não aceitou -> rodízio geral depois do ponteiro (NOV), não a equipe da ANA (BRU)',
    pg_temp.passa(L) = 'NOV' AND pg_temp.nota(L) LIKE '%rodizio', pg_temp.r(L) || ' ' || pg_temp.nota(L));
END $x$;

-- T22 papel e validação dos campos do modo 2
DO $x$ DECLARE AA uuid := pg_temp.u('AA'); BEGIN
  PERFORM pg_temp.cfg('rodizio');
  PERFORM pg_temp.ok('T22 prazo da equipe fora da faixa (4 e 1441) e fim inválido -> 22023',
    pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador_equipe', 60, 4, 'rodizio', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador_equipe', 60, 1441, 'rodizio', 'rodizio', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023'
    AND pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador_equipe', 60, 30, 'rodizio', 'proximo', 'proximo', 'gestor', false)::text$s$) = 'ERRO:22023', 'ok');
  PERFORM pg_temp.ok('T22 gestor e TL não gravam prazo da equipe/fim (42501) e nada muda',
    pg_temp.chamar(pg_temp.u('GA'), $s$SELECT public.lead_distribuicao_salvar('captador_equipe', 60, 15, 'rodizio', 'gestor', 'proximo', 'gestor', false)::text$s$) = 'ERRO:42501'
    AND pg_temp.chamar(pg_temp.u('TL'), $s$SELECT public.lead_distribuicao_salvar('captador_equipe', 60, 15, 'rodizio', 'gestor', 'proximo', 'gestor', false)::text$s$) = 'ERRO:42501'
    AND (SELECT prazo_aceite_equipe_min || dist_fim_equipe FROM public.lead_config WHERE organization_id = pg_temp.u('A')) = '30rodizio', 'ok');
  PERFORM pg_temp.ok('T22 admin grava prazo da equipe 15 e fim=gestor',
    pg_temp.e(pg_temp.chamar(AA, $s$SELECT public.lead_distribuicao_salvar('captador_equipe', 60, 15, 'rodizio', 'gestor', 'proximo', 'gestor', false)::text$s$)) = 'ok'
    AND pg_temp.q($q$SELECT distribuicao || prazo_aceite_equipe_min || dist_fim_equipe FROM public.lead_config WHERE organization_id = pg_temp.u('A')$q$) = 'captador_equipe15gestor', 'ok');
END $x$;

-- ===== F3 (janela 20h–8h) =====================================================================================
-- T23 lead_proxima_abertura (fuso America/Sao_Paulo; horário de verão histórico)
DO $x$ DECLARE f text := ''; c record; BEGIN
  -- 22:59 UTC = 19:59 em SP (aberto); 23:00 UTC = 20:00 em SP (noite). 2018-11-04 e 2019-02-17: horário de verão.
  FOR c IN SELECT * FROM (VALUES
    ('2026-12-07 19:59:00-03', '2026-12-07 19:59:00-03'), ('2026-12-07 20:00:00-03', '2026-12-08 08:00:00-03'),
    ('2026-12-07 03:00:00-03', '2026-12-07 08:00:00-03'), ('2026-12-07 08:00:00-03', '2026-12-07 08:00:00-03'),
    ('2026-12-07 07:59:59-03', '2026-12-07 08:00:00-03'), ('2026-12-07 23:59:59-03', '2026-12-08 08:00:00-03'),
    ('2026-12-31 21:00:00-03', '2027-01-01 08:00:00-03'), ('2026-11-30 22:30:00-03', '2026-12-01 08:00:00-03'),
    ('2026-12-07 22:59:00+00', '2026-12-07 19:59:00-03'), ('2026-12-07 23:00:00+00', '2026-12-08 08:00:00-03'),
    ('2018-11-03 22:00:00-03', '2018-11-04 08:00:00-02'), ('2019-02-16 23:00:00-02', '2019-02-17 08:00:00-03')) v(a, b) LOOP
    IF public.lead_proxima_abertura(c.a::timestamptz) IS DISTINCT FROM c.b::timestamptz THEN
      f := f || c.a || '->' || public.lead_proxima_abertura(c.a::timestamptz)::text || ' ';
    END IF;
  END LOOP;
  PERFORM pg_temp.ok('T23 próxima abertura: 19:59 igual, 20:00 -> 08:00 do dia seguinte, 03:00 -> 08:00, 08:00 igual, virada de mês/ano, UTC e horário de verão', f = '', f);
END $x$;

-- Relógio simulado: troca lead_proxima_abertura por uma versão "noite" (abre daqui a 10 h) ou "dia" (agora). O corpo
-- real é recolocado no fim e conferido por md5 (runner).
CREATE OR REPLACE FUNCTION pg_temp.relogio(_noite boolean) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  IF _noite THEN
    EXECUTE $f$CREATE OR REPLACE FUNCTION public.lead_proxima_abertura(_ts timestamptz) RETURNS timestamptz LANGUAGE plpgsql
      VOLATILE SET search_path TO '' AS $b$ BEGIN RETURN _ts + interval '10 hours'; END $b$$f$;
  ELSE
    EXECUTE $f$CREATE OR REPLACE FUNCTION public.lead_proxima_abertura(_ts timestamptz) RETURNS timestamptz LANGUAGE plpgsql
      VOLATILE SET search_path TO '' AS $b$ BEGIN RETURN _ts; END $b$$f$;
  END IF;
END $c$;

-- T24 esperar (dist_fora_horario=false): lead da noite fica sem dono, não vai ao banco, sem aviso; às 8h distribui
DO $x$ DECLARE L uuid; j jsonb; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  UPDATE public.lead_config SET dist_fora_horario = false, portal_aviso_whats = true WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.relogio(true);
  L := pg_temp.lead('T24', NULL, 'grupo_olx');
  PERFORM pg_temp.ok('T24 lead às 22h: sem dono, distribuir_apos = abertura, NÃO vai ao banco, sem aviso, sem prazo',
    pg_temp.r(L) = '-' AND (SELECT distribuir_apos > now() AND prazo_aceite_ate IS NULL AND no_banco_desde IS NULL FROM public.leads WHERE id = L)
    AND pg_temp.av(L) = '', pg_temp.r(L) || ' ' || pg_temp.av(L));
  j := pg_temp.job();
  PERFORM pg_temp.ok('T24 job antes das 8h (07:55) não age', pg_temp.r(L) = '-' AND (j->>'sem_responsavel')::int = 0, j::text);
  PERFORM pg_temp.ok('T24 o lead em espera aparece para o admin como aguardando (distribuir_apos legível)',
    pg_temp.chamar(pg_temp.u('AA'), format('SELECT (distribuir_apos IS NOT NULL)::text FROM public.leads WHERE id = %L', L)) = 'true', 'ok');
  UPDATE public.leads SET distribuir_apos = now() - interval '5 minutes' WHERE id = L;
  PERFORM pg_temp.relogio(false);
  j := pg_temp.job();
  PERFORM pg_temp.ok('T24 job às 08:05 distribui: prazo = agora + 60, aviso enviado, espera limpa',
    pg_temp.r(L) = 'ANA' AND pg_temp.min(L) = 60 AND pg_temp.av(L) = 'portal:ANA:pendente'
    AND (SELECT distribuir_apos IS NULL FROM public.leads WHERE id = L), pg_temp.r(L) || ' ' || j::text);
END $x$;

-- T25 prazo que vence à noite: dono atual mantém, ainda pode aceitar; troca só às 8h
DO $x$ DECLARE L uuid; L2 uuid; j jsonb; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  UPDATE public.lead_config SET dist_fora_horario = false WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.relogio(false);
  L := pg_temp.lead('T25a', NULL); L2 := pg_temp.lead('T25b', NULL);
  PERFORM pg_temp.vencer(L); PERFORM pg_temp.vencer(L2);
  PERFORM pg_temp.relogio(true);
  j := pg_temp.job();
  PERFORM pg_temp.ok('T25 prazo vencido às 21h: job não troca (dono atual mantém)',
    pg_temp.r(L) = 'ANA' AND pg_temp.r(L2) = 'BRU' AND (j->>'aceite_vencido')::int = 0, j::text);
  PERFORM pg_temp.ok('T25 dono ainda aceita à noite',
    pg_temp.chamar(pg_temp.u('ANA'), format('SELECT (public.lead_aceitar(%L) IS NOT NULL)::text', L)) = 'true', 'ok');
  PERFORM pg_temp.relogio(false);
  PERFORM pg_temp.job();
  PERFORM pg_temp.ok('T25 às 8h: o aceito fica, o não aceito passa ao próximo', pg_temp.r(L) = 'ANA' AND pg_temp.r(L2) = 'DIE',
    pg_temp.r(L) || ',' || pg_temp.r(L2));
END $x$;

-- T26 distribuir fora do horário (true): na hora, prazo corrido, aviso
DO $x$ DECLARE L uuid; BEGIN
  PERFORM pg_temp.cfg('rodizio');
  UPDATE public.lead_config SET dist_fora_horario = true, portal_aviso_whats = true WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.relogio(true);
  L := pg_temp.lead('T26', NULL, 'grupo_olx');
  PERFORM pg_temp.ok('T26 fora do horário ligado: distribui e avisa na hora, prazo corrido',
    pg_temp.r(L) = 'ANA' AND pg_temp.min(L) = 60 AND pg_temp.av(L) = 'portal:ANA:pendente', pg_temp.r(L));
  PERFORM pg_temp.vencer(L); PERFORM pg_temp.job();
  PERFORM pg_temp.ok('T26 prazo que vence à noite passa na hora', pg_temp.r(L) = 'BRU', pg_temp.r(L));
  PERFORM pg_temp.relogio(false);
END $x$;

-- T27 job idempotente e um lead com falha não trava a rodada
CREATE OR REPLACE FUNCTION public.zz_teste_dist_falha() RETURNS trigger LANGUAGE plpgsql AS $c$ BEGIN
  IF NEW.nome = 'T27 FALHA' AND NEW.responsavel_id IS NOT NULL THEN RAISE EXCEPTION 'falha de teste'; END IF; RETURN NEW; END $c$;
CREATE TRIGGER zz_teste_dist_falha BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION public.zz_teste_dist_falha();
DO $x$ DECLARE L uuid; L2 uuid; j1 jsonb; j2 jsonb; s1 text; s2 text; BEGIN
  PERFORM pg_temp.cfg('captador_equipe');
  L := pg_temp.lead('T27', pg_temp.u('ANA'));
  PERFORM pg_temp.vencer(L);
  j1 := pg_temp.job();
  SELECT string_agg(l.nome || pg_temp.r(l.id) || coalesce(l.prazo_aceite_ate::text, ''), ',') INTO s1 FROM public.leads l WHERE organization_id = pg_temp.u('A');
  j2 := pg_temp.job();
  SELECT string_agg(l.nome || pg_temp.r(l.id) || coalesce(l.prazo_aceite_ate::text, ''), ',') INTO s2 FROM public.leads l WHERE organization_id = pg_temp.u('A');
  PERFORM pg_temp.ok('T27 job 2× seguidas = mesmo estado (a 2ª não faz nada)',
    s1 = s2 AND pg_temp.r(L) = 'BRU' AND (j2->>'aceite_vencido')::int = 0 AND (j2->>'sem_responsavel')::int = 0, j1::text || ' ' || j2::text);
  INSERT INTO public.leads (organization_id, nome, telefone, origem) VALUES (pg_temp.u('A'), 'T27 FALHA', '15900009901', 'manual') RETURNING id INTO L;
  INSERT INTO public.leads (organization_id, nome, telefone, origem) VALUES (pg_temp.u('A'), 'T27 ok', '15900009902', 'manual') RETURNING id INTO L2;
  j1 := pg_temp.job();
  PERFORM pg_temp.ok('T27 lead com falha é desfeito e a rodada segue (o outro é distribuído)',
    (j1->>'falhas')::int = 1 AND pg_temp.r(L) = '-' AND pg_temp.r(L2) NOT IN ('-', 'BANCO'), j1::text);
END $x$;
DROP TRIGGER zz_teste_dist_falha ON public.leads;
DROP FUNCTION public.zz_teste_dist_falha();
