-- Casos que rodam só DEPOIS da migration 20270302120000 (t_b9bc4578). Pré-requisitos: base + fase 1 + migration + fase 2.
DO $$
DECLARE
  A uuid := (SELECT v FROM _ids WHERE k = 'A'); B uuid := (SELECT v FROM _ids WHERE k = 'B');
  C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); C2 uuid := (SELECT v FROM _ids WHERE k = 'C2');
  GO uuid := (SELECT v FROM _ids WHERE k = 'GO'); GA uuid := (SELECT v FROM _ids WHERE k = 'GA');
  CB uuid := (SELECT v FROM _ids WHERE k = 'CB');
  X1 uuid := (SELECT v FROM _ids WHERE k = 'X1');
  L1 uuid := (SELECT v FROM _ids WHERE k = 'F21'); LT uuid := (SELECT v FROM _ids WHERE k = 'F22');
  r record; n0 bigint; nl bigint; na bigint; cap uuid; l public.leads; xa public.leads; k int; u text; caso record;
BEGIN
  -- T4: _responsavel_id = o próprio uid também funciona.
  r := pg_temp.cria(C1, '15900081001', NULL, 'whatsapp', NULL, C1);
  INSERT INTO _t (nome, ok, info) SELECT 'T4 corretor com _responsavel_id = ele mesmo cadastra para si',
    r.st = 'ok' AND (SELECT responsavel_id FROM public.leads WHERE id = r.id) = C1, coalesce(r.st || ' ' || r.msg, r.st);

  -- N1: corretor e TL com responsável de outra pessoa -> 42501 e nenhuma linha nova.
  FOR caso IN SELECT * FROM (VALUES ('corretor', C1, C2, '1'), ('team leader', GO, C2, '2'), ('corretor (responsavel = gestor)', C1, GA, '3')) v(p, uid, outro, s) LOOP
    nl := (SELECT count(*) FROM public.leads WHERE organization_id = A);
    r := pg_temp.cria(caso.uid, '1590008200' || caso.s, NULL, 'manual', NULL, caso.outro);
    INSERT INTO _t (nome, ok, info) SELECT 'N1 ' || caso.p || ' com _responsavel_id alheio -> 42501, nenhum lead criado',
      r.st = '42501' AND (SELECT count(*) FROM public.leads WHERE organization_id = A) = nl, r.st || ' ' || coalesce(r.msg, '');
  END LOOP;

  -- N2: origens de portal/integração recusadas para corretor.
  FOR u IN SELECT unnest(ARRAY['c2s', 'grupo_olx', 'chavesnamao', 'imovelweb']) LOOP
    r := pg_temp.cria(C1, '15900083' || lpad((length(u))::text, 3, '0'), NULL, u);
    INSERT INTO _t (nome, ok, info) SELECT 'N2 corretor com origem ' || u || ' -> 22023', r.st = '22023', r.st || ' ' || coalesce(r.msg, '');
  END LOOP;

  -- N3/N4: contato repetido -> PT409, frase exata, sem dono na mensagem, sem linha nova, X1 intacto.
  SELECT * INTO xa FROM public.leads WHERE id = X1;
  FOR caso IN SELECT * FROM (VALUES
      ('telefone com mascara/DDI do lead de outro corretor (X1)', '+55 (15) 90007-7001', NULL::text),
      ('e-mail em MAIUSCULAS do lead de outro corretor (X1)', NULL, ' DONO-X1@Exemplo.TEST '),
      ('telefone de lead ARQUIVADO de outro (X2)', '15900077002', NULL),
      ('e-mail de lead PERDIDO de outro (X3)', NULL, 'dono-x3@exemplo.test'),
      ('telefone do PROPRIO lead (X4), com DDI 55', '+55 15 90007-7004', NULL),
      ('telefone recem cadastrado pelo TL (F22) tentado pelo corretor', '(15) 90008-2201', NULL)) v(n, tel, em) LOOP
    nl := (SELECT count(*) FROM public.leads); n0 := (SELECT count(*) FROM public.notifications);
    r := pg_temp.cria(C1, caso.tel, caso.em);
    INSERT INTO _t (nome, ok, info) SELECT 'N3 contato repetido: ' || caso.n || ' -> PT409 com a frase exata, nada criado',
      r.st = 'PT409' AND r.msg = 'Já existe um lead com esse contato. Fale com o gestor.'
      AND (SELECT count(*) FROM public.leads) = nl AND (SELECT count(*) FROM public.notifications) = n0,
      r.st || ' ' || coalesce(r.msg, '');
    INSERT INTO _t (nome, ok, info) SELECT 'N3 a recusa nao revela dono (nome, id, e-mail, telefone) - ' || caso.n,
      position('Ficticio' IN coalesce(r.msg, '')) = 0 AND position(C2::text IN coalesce(r.msg, '')) = 0
      AND position('exemplo' IN coalesce(r.msg, '')) = 0 AND coalesce(r.msg, '') !~ '[0-9]', 'ok';
  END LOOP;
  SELECT * INTO l FROM public.leads WHERE id = X1;
  INSERT INTO _t (nome, ok, info) SELECT 'N3 lead alheio X1 intacto (mesmo responsavel, etapa, aceite; sem evento novo)',
    l.responsavel_id = xa.responsavel_id AND l.etapa = xa.etapa AND l.aceito_em = xa.aceito_em AND l.updated_at = xa.updated_at
    AND NOT EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = X1), 'ok';
  r := pg_temp.cria(C1, '15900077005', NULL);
  INSERT INTO _t (nome, ok, info) SELECT 'N3 controle: contato de lead SIMULADO nao conta como repetido', r.st = 'ok', r.st || ' ' || coalesce(r.msg, '');
  r := pg_temp.cria(CB, '15900077001', NULL);
  INSERT INTO _t (nome, ok, info) SELECT 'N3 controle: mesmo telefone em OUTRA imobiliaria nao conta (escopo = org)',
    r.st = 'ok' AND (SELECT organization_id FROM public.leads WHERE id = r.id) = B, r.st || ' ' || coalesce(r.msg, '');
  r := pg_temp.cria(GA, '15900077001', NULL);
  INSERT INTO _t (nome, ok, info) SELECT 'N3 controle: gestor segue sem checagem de repetido (igual a producao)', r.st = 'ok', r.st || ' ' || coalesce(r.msg, '');

  -- N7: _capture_id do corretor é ignorado.
  cap := (SELECT id FROM public.exclusive_captures WHERE organization_id = A LIMIT 1);
  r := pg_temp.cria(C1, '15900084001', NULL, 'manual', coalesce(cap, gen_random_uuid()));
  INSERT INTO _t (nome, ok, info) SELECT 'N7 _capture_id informado pelo corretor e ignorado (capture_id e captador_id nulos)',
    r.st = 'ok' AND (SELECT capture_id IS NULL AND captador_id IS NULL FROM public.leads WHERE id = r.id), r.st || ' ' || coalesce(r.msg, '');

  -- N8: papéis sem corretor/TL -> 42501; corretor com vínculo inativo -> 42501.
  FOR caso IN SELECT * FROM (VALUES ('FI', 'financeiro'), ('ST', 'staff'), ('FA', 'fotografo'), ('LA', 'locacao'),
                                    ('CX', 'corretor com vinculo inativo')) v(k, p) LOOP
    nl := (SELECT count(*) FROM public.leads);
    r := pg_temp.cria((SELECT v FROM _ids WHERE _ids.k = caso.k), '15900085' || lpad(length(caso.p)::text, 3, '0'), NULL);
    INSERT INTO _t (nome, ok, info) SELECT 'N8 ' || caso.p || ' -> 42501, nada criado',
      r.st = '42501' AND (SELECT count(*) FROM public.leads) = nl, r.st || ' ' || coalesce(r.msg, '');
  END LOOP;

  -- N9: corretor de outra org cria só na própria; Única/A intacta.
  na := (SELECT count(*) FROM public.leads WHERE organization_id = A);
  n0 := (SELECT count(*) FROM public.notifications WHERE organization_id = A);
  r := pg_temp.cria(CB, '15900086001', NULL);
  INSERT INTO _t (nome, ok, info) SELECT 'N9 corretor de outra org cria so na propria org (B), responsavel = ele',
    r.st = 'ok' AND (SELECT organization_id = B AND responsavel_id = CB FROM public.leads WHERE id = r.id), r.st || ' ' || coalesce(r.msg, '');
  r := pg_temp.cria(CB, '15900086002', NULL, 'manual', NULL, C1);
  INSERT INTO _t (nome, ok, info) SELECT 'N9 corretor de outra org nao poe lead no corretor da org A (42501)',
    r.st = '42501', r.st || ' ' || coalesce(r.msg, '');
  INSERT INTO _t (nome, ok, info) SELECT 'N9 org A: leads e notifications iguais depois das tentativas da org B',
    (SELECT count(*) FROM public.leads WHERE organization_id = A) = na
    AND (SELECT count(*) FROM public.notifications WHERE organization_id = A) = n0, 'ok';

  -- N10: anon e sem sessão.
  r := pg_temp.cria(NULL, '15900087001', NULL, 'manual', NULL, NULL, 'anon');
  INSERT INTO _t (nome, ok, info) SELECT 'N10 anon -> 42501 (sem EXECUTE)', r.st = '42501', r.st || ' ' || coalesce(r.msg, '');
  r := pg_temp.cria(NULL, '15900087002', NULL);
  INSERT INTO _t (nome, ok, info) SELECT 'N10 authenticated sem sessao -> 42501', r.st = '42501', r.st || ' ' || coalesce(r.msg, '');
  INSERT INTO _t (nome, ok, info) SELECT 'N10 anon nao tem EXECUTE em lead_criar',
    NOT has_function_privilege('anon', 'public.lead_criar(text,text,text,text,text,uuid,uuid)', 'EXECUTE'), 'ok';
END $$;

-- T5 / N11: visibilidade e ações pela RLS como authenticated (cada ação num bloco com captura de erro).
CREATE TEMP TABLE _vis (k text PRIMARY KEY, n bigint, err text);
CREATE OR REPLACE FUNCTION pg_temp.ver(_k text, _uid uuid, _sql text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _n bigint; _e text;
BEGIN
  PERFORM pg_temp.como(_uid);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE _sql INTO _n;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN RESET ROLE; _n := NULL; _e := SQLSTATE; END;
  INSERT INTO _vis VALUES (_k, _n, _e);
END $c$;
DO $$
DECLARE
  C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); C2 uuid := (SELECT v FROM _ids WHERE k = 'C2');
  GA uuid := (SELECT v FROM _ids WHERE k = 'GA');
  F21 text := quote_literal((SELECT v FROM _ids WHERE k = 'F21')); F22 text := quote_literal((SELECT v FROM _ids WHERE k = 'F22'));
  X1 text := quote_literal((SELECT v FROM _ids WHERE k = 'X1'));
BEGIN
  PERFORM pg_temp.ver('c1_ve_proprio', C1, 'SELECT count(*) FROM public.leads WHERE id = ' || F21);
  PERFORM pg_temp.ver('c1_ve_x1_alheio', C1, 'SELECT count(*) FROM public.leads WHERE id = ' || X1);
  PERFORM pg_temp.ver('c1_ve_tl', C1, 'SELECT count(*) FROM public.leads WHERE id = ' || F22);
  PERFORM pg_temp.ver('c1_contato_proprio', C1, 'SELECT count(*) FROM public.lead_contatos(ARRAY[' || F21 || '::uuid]) c WHERE c.telefone IS NOT NULL');
  PERFORM pg_temp.ver('c1_contato_x1', C1, 'SELECT count(*) FROM public.lead_contatos(ARRAY[' || X1 || '::uuid]) c WHERE c.telefone IS NOT NULL');
  PERFORM pg_temp.ver('c1_eventos_proprio', C1, 'SELECT count(*) FROM public.lead_eventos WHERE lead_id = ' || F21);
  PERFORM pg_temp.ver('c1_update_x1', C1, 'WITH u AS (UPDATE public.leads SET nome = ''invadido'' WHERE id = ' || X1 || ' RETURNING 1) SELECT count(*) FROM u');
  PERFORM pg_temp.ver('c1_delete', C1, 'WITH d AS (DELETE FROM public.leads WHERE id IN (' || X1 || ', ' || F21 || ') RETURNING 1) SELECT count(*) FROM d');
  PERFORM pg_temp.ver('c2_ve_lead_do_c1', C2, 'SELECT count(*) FROM public.leads WHERE id = ' || F21);
  PERFORM pg_temp.ver('c2_eventos_lead_do_c1', C2, 'SELECT count(*) FROM public.lead_eventos WHERE lead_id = ' || F21);
  PERFORM pg_temp.ver('ga_ve_lead_do_c1_equipe', GA, 'SELECT count(*) FROM public.leads WHERE id = ' || F21);
END $$;
INSERT INTO _t (nome, ok, info) SELECT 'T5 autor (corretor) ve o proprio lead, os 2 eventos e o contato (lead aceito)',
  (SELECT n FROM _vis WHERE k = 'c1_ve_proprio') = 1 AND (SELECT n FROM _vis WHERE k = 'c1_contato_proprio') = 1
  AND (SELECT n FROM _vis WHERE k = 'c1_eventos_proprio') = 2,
  (SELECT string_agg(k || '=' || coalesce(n::text, err), ' ' ORDER BY k) FROM _vis WHERE k IN ('c1_ve_proprio', 'c1_contato_proprio', 'c1_eventos_proprio'));
INSERT INTO _t (nome, ok, info) SELECT 'T5 outro corretor (sem vinculo de equipe) NAO ve o lead nem os eventos',
  (SELECT n FROM _vis WHERE k = 'c2_ve_lead_do_c1') = 0 AND (SELECT n FROM _vis WHERE k = 'c2_eventos_lead_do_c1') = 0,
  (SELECT string_agg(k || '=' || coalesce(n::text, err), ' ' ORDER BY k) FROM _vis WHERE k LIKE 'c2_%');
INSERT INTO _t (nome, ok, info) SELECT 'T5 corretor NAO ve lead alheio (X1 do C2), nem o contato dele, nem o lead do TL',
  (SELECT n FROM _vis WHERE k = 'c1_ve_x1_alheio') = 0 AND (SELECT n FROM _vis WHERE k = 'c1_ve_tl') = 0
  AND coalesce((SELECT n FROM _vis WHERE k = 'c1_contato_x1'), 0) = 0,
  (SELECT string_agg(k || '=' || coalesce(n::text, err), ' ' ORDER BY k) FROM _vis WHERE k IN ('c1_ve_x1_alheio', 'c1_ve_tl', 'c1_contato_x1'));
INSERT INTO _t (nome, ok, info) SELECT 'T5 gestor da equipe do autor ve o lead (RLS de equipe atual; ve, mas nao e avisado)',
  (SELECT n FROM _vis WHERE k = 'ga_ve_lead_do_c1_equipe') = 1, 'ok';
INSERT INTO _t (nome, ok, info) SELECT 'N11 corretor nao edita lead alheio nem apaga lead (UPDATE/DELETE direto: erro ou 0 linhas)',
  coalesce((SELECT n FROM _vis WHERE k = 'c1_update_x1'), 0) = 0 AND coalesce((SELECT n FROM _vis WHERE k = 'c1_delete'), 0) = 0
  AND (SELECT nome FROM public.leads WHERE id = (SELECT v FROM _ids WHERE k = 'X1')) = 'Dono Ficticio X1'
  AND EXISTS (SELECT 1 FROM public.leads WHERE id = (SELECT v FROM _ids WHERE k = 'F21')),
  (SELECT string_agg(k || '=' || coalesce(n::text, err), ' ' ORDER BY k) FROM _vis WHERE k IN ('c1_update_x1', 'c1_delete'));

DO $$
DECLARE e text; s text; X1 uuid := (SELECT v FROM _ids WHERE k = 'X1'); C1 uuid := (SELECT v FROM _ids WHERE k = 'C1');
BEGIN
  PERFORM pg_temp.como(C1);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_atribuir(X1, C1);
    RESET ROLE; s := 'ok';
  EXCEPTION WHEN OTHERS THEN RESET ROLE; s := SQLSTATE; e := SQLERRM; END;
  INSERT INTO _t (nome, ok, info) SELECT 'N11 corretor nao distribui/atribui lead alheio (lead_atribuir -> erro, X1 segue com o dono)',
    s <> 'ok' AND (SELECT responsavel_id FROM public.leads WHERE id = (SELECT v FROM _ids WHERE k = 'X1')) = (SELECT v FROM _ids WHERE k = 'C2'),
    s || ' ' || coalesce(e, '');
END $$;

-- N12: DDL. Nada além do corpo de lead_criar mudou.
INSERT INTO _t (nome, ok, info) SELECT 'N12 lead_criar: SECURITY DEFINER, search_path vazio e ACL iguais aos de antes',
  p.prosecdef AND p.proconfig::text = (SELECT cfg FROM _ddl) AND coalesce(p.proacl::text, '') = (SELECT acl FROM _ddl),
  coalesce(p.proconfig::text, '-') FROM pg_proc p WHERE p.oid = 'public.lead_criar(text,text,text,text,text,uuid,uuid)'::regprocedure;
INSERT INTO _t (nome, ok, info) SELECT 'N12 demais funcoes de leads e politicas de leads iguais (md5)',
  (SELECT h FROM _ddl) = (SELECT md5(string_agg(x, ',' ORDER BY x)) FROM (
     SELECT p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) x FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('leads_gestor', 'lead_inserir', 'lead_pode_ser_responsavel',
            'lead_ctx', 'lead_distribuir', 'lead_notificar', 'lead_atribuir', 'leads_responsaveis_visiveis', 'lead_contatos')
     UNION ALL SELECT policyname || cmd || coalesce(qual, '') || coalesce(with_check, '') FROM pg_policies WHERE schemaname = 'public' AND tablename = 'leads') s), 'ok';
INSERT INTO _t (nome, ok, info) SELECT 'N12 nenhuma politica de INSERT em leads para authenticated (insert so via RPC)',
  NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'leads' AND cmd = 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.leads', 'INSERT'), 'ok';
