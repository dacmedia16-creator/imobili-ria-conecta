-- t_bfdac791 rodada 3 (Denis 07/12, opção A): transferência manual com o WhatsApp LIGADO (c2s_aviso_whats = true).
-- Lead cadastrado à mão por corretor/TL -> o novo dono recebe o WhatsApp com "Cadastro manual" (+ origem), NUNCA "C2S".
-- Controles (C2S, C2S com "Origem no C2S", reativação, lead manual do gestor): texto IGUAL ao de antes da migration.
-- Roda DEPOIS da migration, na transação DESFEITA do runner; o texto sai pelo caminho real de envio
-- (admin chama lead_atribuir, que enfileira -> lead_avisos_corretor_reservar monta). Telefones fictícios 159000992xx / 15999990xxx.
UPDATE public.lead_config SET c2s_aviso_whats = true WHERE organization_id = (SELECT v FROM _ids WHERE k = 'A');
UPDATE public.profiles SET telefone = '15999990002' WHERE id = (SELECT v FROM _ids WHERE k = 'C2');
UPDATE public.profiles SET telefone = '15999990003' WHERE id = (SELECT v FROM _ids WHERE k = 'C1');

CREATE OR REPLACE FUNCTION pg_temp.transfere(_lead uuid, _para uuid, OUT st text, OUT txt text, OUT n_aviso bigint)
LANGUAGE plpgsql AS $c$
BEGIN
  -- Admin da org A (o gestor GA só enxerga a equipe dele; o lead do TL e o da reativação ficam fora dela).
  PERFORM pg_temp.como((SELECT v FROM _ids WHERE k = 'AA'));
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_atribuir(_lead, _para);
    RESET ROLE; st := 'ok';
  EXCEPTION WHEN OTHERS THEN RESET ROLE; st := SQLSTATE || ' ' || SQLERRM; END;
  n_aviso := (SELECT count(*) FROM public.lead_avisos_corretor
               WHERE lead_id = _lead AND evento = 'transferencia' AND user_id = _para AND status = 'pendente');
  SELECT r.texto INTO txt FROM public.lead_avisos_corretor_reservar(_lead) r LIMIT 1;
END $c$;

DO $$
DECLARE
  C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); C2 uuid := (SELECT v FROM _ids WHERE k = 'C2');
  GO uuid := (SELECT v FROM _ids WHERE k = 'GO');
  r record; t record; caso record;
BEGIN
  FOR caso IN SELECT * FROM (VALUES
      ('corretor, origem manual', C1, '15900099211', 'manual', C2, '📍 Cadastro manual · '),
      ('corretor, origem formulario', C1, '15900099212', 'formulario', C2, '📍 Cadastro manual · Formulário · '),
      ('team leader, origem whatsapp', GO, '15900099213', 'whatsapp', C1, '📍 Cadastro manual · WhatsApp · ')) v(n, uid, tel, org, para, rod) LOOP
    r := pg_temp.cria(caso.uid, caso.tel, NULL, caso.org);
    t := pg_temp.transfere(r.id, caso.para);
    INSERT INTO _t (nome, ok, info) SELECT 'AV ' || caso.n || ': transferido com aviso ligado -> 1 WhatsApp \"transferencia\" ao novo dono',
      r.st = 'ok' AND t.st = 'ok' AND t.n_aviso = 1 AND t.txt IS NOT NULL, r.st || ' / ' || t.st || ' n=' || t.n_aviso;
    INSERT INTO _t (nome, ok, info) SELECT 'AV ' || caso.n || ': texto tem \"' || btrim(caso.rod) || '\" e \"Lead transferido para você\"',
      strpos(t.txt, caso.rod) > 0 AND strpos(t.txt, 'Lead transferido para você') > 0,
      coalesce(substring(t.txt from '📍 [^\n]*'), '(sem rodapé)');
    INSERT INTO _t (nome, ok, info) SELECT 'AV ' || caso.n || ': texto NAO contem \"C2S\" em lugar nenhum',
      t.txt IS NOT NULL AND strpos(upper(t.txt), 'C2S') = 0, coalesce(substring(t.txt from '📍 [^\n]*'), '(sem texto)');
  END LOOP;
  -- Controle C2S: a transferência continua saindo com "C2S" e o texto é o MESMO de antes da migration.
  t := pg_temp.transfere((SELECT v FROM _ids WHERE k = 'K1'), C2);
  INSERT INTO _t (nome, ok, info) SELECT 'AV controle C2S: transferido com aviso ligado -> texto com \"📍 C2S\" igual ao de antes da migration',
    t.st = 'ok' AND t.n_aviso = 1 AND strpos(t.txt, '📍 C2S · ') > 0
    AND t.txt = (SELECT transf FROM _aviso_antes WHERE k = 'K1'),
    t.st || ' ' || coalesce(substring(t.txt from '📍 [^\n]*'), '(sem texto)');
  t := pg_temp.transfere((SELECT v FROM _ids WHERE k = 'K2'), C2);
  INSERT INTO _t (nome, ok, info) SELECT 'AV controle C2S com \"Origem no C2S\": texto igual ao de antes (📍 Grupo Zap)',
    t.st = 'ok' AND strpos(t.txt, '📍 Grupo Zap · ') > 0 AND t.txt = (SELECT transf FROM _aviso_antes WHERE k = 'K2'),
    t.st || ' ' || coalesce(substring(t.txt from '📍 [^\n]*'), '(sem texto)');
  t := pg_temp.transfere((SELECT v FROM _ids WHERE k = 'K3'), C2);
  INSERT INTO _t (nome, ok, info) SELECT 'AV controle reativacao (origem outro, sem_prazo): transferencia com texto igual ao de antes (📍 C2S)',
    t.st = 'ok' AND strpos(t.txt, '📍 C2S · ') > 0 AND t.txt = (SELECT transf FROM _aviso_antes WHERE k = 'K3'),
    t.st || ' ' || coalesce(substring(t.txt from '📍 [^\n]*'), '(sem texto)');
END $$;

-- Todos os textos dos controles (transferência, chegada C2S e aviso da reativação) iguais aos de antes da migration.
INSERT INTO _t (nome, ok, info)
SELECT 'AV controle ' || a.k || ': lead_c2s_aviso_texto (transf. e chegada) e lead_reativo_aviso_texto iguais a antes da migration',
       a.transf IS NOT DISTINCT FROM public.lead_c2s_aviso_texto(i.v, true)
       AND a.chegada IS NOT DISTINCT FROM public.lead_c2s_aviso_texto(i.v, false)
       AND a.reativo IS NOT DISTINCT FROM public.lead_reativo_aviso_texto(i.v),
       coalesce(substring(public.lead_c2s_aviso_texto(i.v, true) from '📍 [^\n]*'), '(nulo)')
  FROM _aviso_antes a JOIN _ids i ON i.k = a.k ORDER BY a.k;
INSERT INTO _t (nome, ok, info)
SELECT 'AV controle reativacao K3: aviso do Reativo segue com \"📍 Reativação C2S\"',
       strpos(public.lead_reativo_aviso_texto(v), '📍 Reativação C2S') > 0, 'ok' FROM _ids WHERE k = 'K3';
-- O caminho de envio não mudou: só lead_c2s_aviso_texto ganhou o bloco.
INSERT INTO _t (nome, ok, info)
SELECT 'AV lead_atribuir, lead_avisos_corretor_reservar e lead_reativo_aviso_texto = corpo de producao (md5)',
  (SELECT string_agg(p.proname || '=' || left(md5(pg_get_functiondef(p.oid)), 8), ' ' ORDER BY p.proname) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('lead_atribuir', 'lead_avisos_corretor_reservar', 'lead_reativo_aviso_texto'))
  = 'lead_atribuir=22922e5f lead_avisos_corretor_reservar=e243a2f7 lead_reativo_aviso_texto=3df908dc',
  (SELECT string_agg(p.proname || '=' || left(md5(pg_get_functiondef(p.oid)), 8), ' ' ORDER BY p.proname) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('lead_atribuir', 'lead_avisos_corretor_reservar', 'lead_reativo_aviso_texto'));
UPDATE public.lead_config SET c2s_aviso_whats = false WHERE organization_id = (SELECT v FROM _ids WHERE k = 'A');
