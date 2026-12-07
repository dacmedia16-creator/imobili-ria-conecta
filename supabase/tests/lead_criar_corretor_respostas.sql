-- Respostas de Denis 07/12 (t_bfdac791): 1 = sem IA, 3 = "Você já tem esse lead" (opção A), 4 = sem prazo.
-- Roda DEPOIS da migration 20270302120000 (base + fase 1 + migration + fase 2 + lead_criar_corretor.sql), na transação
-- DESFEITA do runner. Dados 100% fictícios (telefones 159000[89]xxxxx). Pré-requisitos: _t, _ids, pg_temp.como, pg_temp.cria.

-- Fixtures extras (sem gatilhos, como na base): leads do próprio C1 para a resposta 3 e um lead SEM dono.
--   X6 (C1, mais antigo) e X7 (C1, mais recente) com o MESMO e-mail -> o hint deve ser o X7.
--   X8 (C1) com o e-mail do X1 (do C2) -> lead do próprio autor tem precedência (D-h).
--   X9 sem responsável (lead no banco) -> frase genérica.
SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := (SELECT v FROM _ids WHERE k = 'A'); C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); _k text; _id uuid;
BEGIN
  FOR _k, _id IN
    INSERT INTO public.leads (organization_id, nome, telefone, email, origem, etapa, responsavel_id, atribuido_em, aceito_em,
                              no_banco_desde, simulado, created_at)
    VALUES (A, 'Dono Ficticio X6', '15900099006', 'c1-dup@exemplo.test', 'manual', 'em_atendimento', C1, now(), now(), NULL, false, now() - interval '2 days'),
           (A, 'Dono Ficticio X7', '15900099007', 'c1-dup@exemplo.test', 'manual', 'em_atendimento', C1, now(), now(), NULL, false, now() - interval '1 day'),
           (A, 'Dono Ficticio X8', NULL, 'dono-x1@exemplo.test', 'manual', 'em_atendimento', C1, now(), now(), NULL, false, now()),
           (A, 'Dono Ficticio X9', '15900099009', NULL, 'manual', 'novo', NULL, NULL, NULL, now(), false, now())
    RETURNING right(nome, 2), id
  LOOP
    INSERT INTO _ids VALUES (_k, _id);
  END LOOP;
END $$;
SET LOCAL session_replication_role = origin;

-- ===== Resposta 3 (D-h): contato repetido =====
DO $$
DECLARE
  C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); GO uuid := (SELECT v FROM _ids WHERE k = 'GO');
  C2 uuid := (SELECT v FROM _ids WHERE k = 'C2');
  r record; nl bigint; caso record;
BEGIN
  FOR caso IN SELECT * FROM (VALUES
      ('corretor: telefone do PROPRIO lead X4, com DDI 55', C1, '+55 15 90007-7004', NULL::text, 'X4'),
      ('corretor: e-mail em MAIUSCULAS de 2 leads proprios -> hint = o mais recente (X7)', C1, NULL, ' C1-DUP@Exemplo.TEST ', 'X7'),
      ('corretor: e-mail que e do proprio (X8) E de outro (X1) -> o proprio tem precedencia', C1, NULL, 'Dono-X1@exemplo.test', 'X8'),
      ('team leader: telefone do proprio lead (F22, cadastrado por ele)', GO, '15 90008-2201', NULL, 'F22')) v(n, uid, tel, em, k) LOOP
    nl := (SELECT count(*) FROM public.leads);
    r := pg_temp.cria(caso.uid, caso.tel, caso.em);
    INSERT INTO _t (nome, ok, info) SELECT 'R3 ' || caso.n || ' -> PT409 \"Voce ja tem esse lead\", hint = id do lead dele, nada criado',
      r.st = 'PT409' AND r.msg = 'Voce ja tem esse lead' AND r.hint = (SELECT v::text FROM _ids WHERE k = caso.k)
      AND (SELECT count(*) FROM public.leads) = nl, r.st || ' ' || coalesce(r.msg, '') || ' hint_ok=' || (r.hint IS NOT DISTINCT FROM (SELECT v::text FROM _ids WHERE k = caso.k))::text;
    INSERT INTO _t (nome, ok, info) SELECT 'R3 o lead apontado no hint e mesmo do autor (responsavel = quem tentou) - ' || caso.n,
      (SELECT responsavel_id FROM public.leads WHERE id::text = r.hint) = caso.uid, 'ok';
  END LOOP;
  -- Lead de outro dono e lead sem dono: frase genérica, SEM hint (nada vaza).
  FOR caso IN SELECT * FROM (VALUES
      ('TL: telefone de lead do corretor C1 (F21)', GO, '(15) 90008-2101'),
      ('corretor: telefone de lead SEM dono (X9, no banco)', C1, '15900099009'),
      ('corretor C2: telefone do lead X6 (do C1)', C2, '15900099006')) v(n, uid, tel) LOOP
    nl := (SELECT count(*) FROM public.leads);
    r := pg_temp.cria(caso.uid, caso.tel, NULL);
    INSERT INTO _t (nome, ok, info) SELECT 'R3 ' || caso.n || ' -> PT409 generica, sem hint, nada criado',
      r.st = 'PT409' AND r.msg = 'Já existe um lead com esse contato. Fale com o gestor.' AND coalesce(r.hint, '') = ''
      AND (SELECT count(*) FROM public.leads) = nl, r.st || ' ' || coalesce(r.msg, '') || ' hint=' || coalesce(nullif(r.hint, ''), '-');
  END LOOP;
END $$;

-- ===== Resposta 1 (D-g): lead do corretor/TL nunca entra na IA; gestor continua como em produção =====
-- IA LIGADA na org A, canal teste, nos dois modos de envio. Para cada modo: corretor cria, TL cria, gestor cria (na
-- MESMA transação, depois deles: prova que a marca app.lead_sem_ia não vaza).
DO $$
DECLARE
  A uuid := (SELECT v FROM _ids WHERE k = 'A'); C1 uuid := (SELECT v FROM _ids WHERE k = 'C1');
  GO uuid := (SELECT v FROM _ids WHERE k = 'GO'); GA uuid := (SELECT v FROM _ids WHERE k = 'GA');
  r record; caso record; modo text; i int := 0; nconv bigint; nmsg bigint; nia bigint; guc text;
BEGIN
  FOREACH modo IN ARRAY ARRAY['lista', 'todos'] LOOP
    UPDATE public.lead_config SET ia_ativa = true, ia_canal = 'teste', ia_envio_modo = modo,
           ia_envio_desde = CASE WHEN modo = 'todos' THEN now() - interval '1 day' END
     WHERE organization_id = A;
    FOR caso IN SELECT * FROM (VALUES ('corretor', C1, false), ('team leader', GO, false), ('gestor (controle, depois deles)', GA, true)) v(p, uid, ia) LOOP
      i := i + 1;
      r := pg_temp.cria(caso.uid, '159000981' || lpad(i::text, 2, '0'), NULL);
      guc := coalesce(current_setting('app.lead_sem_ia', true), '');
      nconv := (SELECT count(*) FROM public.lead_conversas WHERE lead_id = r.id);
      nmsg := (SELECT count(*) FROM public.lead_mensagens m JOIN public.lead_conversas c ON c.id = m.conversa_id WHERE c.lead_id = r.id);
      nia := (SELECT count(*) FROM public.lead_eventos WHERE lead_id = r.id AND tipo = 'ia');
      IF caso.ia THEN
        INSERT INTO _t (nome, ok, info) SELECT 'R1 IA ligada, modo ' || modo || ': ' || caso.p || ' cria -> IA dispara (1 conversa, 1 mensagem, evento ia), sem_prazo=false',
          r.st = 'ok' AND nconv = 1 AND nmsg = 1 AND nia = 1
          AND (SELECT NOT sem_prazo FROM public.leads WHERE id = r.id), r.st || ' conv=' || nconv || ' msg=' || nmsg || ' ia=' || nia;
      ELSE
        INSERT INTO _t (nome, ok, info) SELECT 'R1 IA ligada, modo ' || modo || ': ' || caso.p || ' cria -> 0 lead_conversas, 0 lead_mensagens, 0 evento ia',
          r.st = 'ok' AND nconv = 0 AND nmsg = 0 AND nia = 0, r.st || ' conv=' || nconv || ' msg=' || nmsg || ' ia=' || nia;
      END IF;
      INSERT INTO _t (nome, ok, info) SELECT 'R1 marca app.lead_sem_ia vazia depois do lead_criar (' || caso.p || ', modo ' || modo || ')',
        guc = '', 'guc=' || guc;
    END LOOP;
  END LOOP;
  -- Contato com opt-out da IA: o corretor também não gera o evento 'ia' de opt-out (nem esse caminho do gatilho roda).
  INSERT INTO public.lead_ia_optouts (organization_id, contato) SELECT A, c FROM unnest(public.lead_ia_contatos('15900098199', NULL)) c;
  r := pg_temp.cria(C1, '15900098199', NULL);
  INSERT INTO _t (nome, ok, info) SELECT 'R1 corretor com contato em opt-out -> nenhum evento ia (nem o de opt-out)',
    r.st = 'ok' AND NOT EXISTS (SELECT 1 FROM public.lead_eventos WHERE lead_id = r.id AND tipo = 'ia'), r.st;
  -- Gatilho fora do lead_criar do corretor (INSERT direto como postgres, igual C2S/portais): a marca não está ligada -> IA roda.
  INSERT INTO public.leads (organization_id, nome, telefone, origem, simulado) VALUES (A, 'Cliente Ficticio Direto', '15900098198', 'outro', false)
  RETURNING id INTO r;
  INSERT INTO _t (nome, ok, info) SELECT 'R1 controle: INSERT fora do ramo novo (como portal/C2S) continua acionando a IA',
    (SELECT count(*) FROM public.lead_conversas WHERE lead_id = r.id) = 1, 'ok';
  UPDATE public.lead_config SET ia_ativa = false, ia_envio_modo = 'lista', ia_envio_desde = NULL WHERE organization_id = A;
END $$;

-- ===== Resposta 4 (D-f): sem prazo. leads_processar_prazos() com leads "vencidos" =====
-- Para isolar a rodada (LIMIT 500 por created_at), os leads do teste ficam com created_at no ano 2000 (primeiros da fila).
-- Cenários: aceite vencido (aceito_em nulo + prazo no passado), sem 1ª interação (aceito há 60 dias), sem interação (90 dias).
-- Corretor/TL (sem_prazo = true pelo lead_criar) ficam; o mesmo cenário em lead do gestor atribuído ao C1 (controle) sai.
DO $$
DECLARE
  A uuid := (SELECT v FROM _ids WHERE k = 'A'); C1 uuid := (SELECT v FROM _ids WHERE k = 'C1');
  GO uuid := (SELECT v FROM _ids WHERE k = 'GO'); GA uuid := (SELECT v FROM _ids WHERE k = 'GA');
  r record; caso record; i int := 0; res jsonb; l public.leads;
BEGIN
  UPDATE public.lead_config SET dist_fora_horario = true WHERE organization_id = A;
  CREATE TEMP TABLE _pz (k text, lead uuid, dono uuid, controle boolean, ev0 bigint);
  FOR caso IN SELECT * FROM (VALUES
      ('aceite', C1, false, 'corretor'), ('primeira', C1, false, 'corretor'), ('parado', C1, false, 'corretor'),
      ('primeira', GO, false, 'team leader'),
      ('aceite', C1, true, 'gestor->C1'), ('primeira', C1, true, 'gestor->C1'), ('parado', C1, true, 'gestor->C1')) v(cen, dono, ctl, p) LOOP
    i := i + 1;
    IF caso.ctl THEN
      r := pg_temp.cria(GA, '159000971' || lpad(i::text, 2, '0'), NULL, 'manual', NULL, C1);
    ELSE
      r := pg_temp.cria(caso.dono, '159000971' || lpad(i::text, 2, '0'), NULL);
    END IF;
    IF r.st <> 'ok' THEN RAISE EXCEPTION 'R4 fixture % falhou: % %', i, r.st, r.msg; END IF;
    UPDATE public.leads SET created_at = timestamptz '2000-01-01' + make_interval(mins => i),
           atribuido_em = now() - interval '100 days',
           aceito_em = CASE caso.cen WHEN 'aceite' THEN NULL ELSE now() - interval '100 days' END,
           prazo_aceite_ate = CASE caso.cen WHEN 'aceite' THEN now() - interval '1 day' END,
           ultima_interacao_em = CASE caso.cen WHEN 'parado' THEN now() - interval '90 days' END
     WHERE id = r.id;
    INSERT INTO _pz VALUES (caso.p || ' ' || caso.cen, r.id, caso.dono, caso.ctl,
                            (SELECT count(*) FROM public.lead_eventos WHERE lead_id = r.id));
  END LOOP;
  res := public.leads_processar_prazos();
  FOR caso IN SELECT * FROM _pz LOOP
    SELECT * INTO l FROM public.leads WHERE id = caso.lead;
    IF caso.controle THEN
      INSERT INTO _t (nome, ok, info) SELECT 'R4 controle ' || caso.k || ' vencido: lead do gestor (sem_prazo=false) SAI do corretor (banco/rodizio)',
        NOT l.sem_prazo AND (l.responsavel_id IS DISTINCT FROM caso.dono OR l.no_banco_desde IS NOT NULL
                             OR (SELECT count(*) FROM public.lead_eventos WHERE lead_id = caso.lead) > caso.ev0),
        'resp_mudou=' || (l.responsavel_id IS DISTINCT FROM caso.dono)::text || ' banco=' || (l.no_banco_desde IS NOT NULL)::text;
    ELSE
      INSERT INTO _t (nome, ok, info) SELECT 'R4 ' || caso.k || ' vencido: lead do ' || split_part(caso.k, ' ', 1) || ' FICA com ele (nao vai ao banco nem ao rodizio)',
        l.sem_prazo AND l.responsavel_id = caso.dono AND l.no_banco_desde IS NULL
        AND (SELECT count(*) FROM public.lead_eventos WHERE lead_id = caso.lead) = caso.ev0,
        'sem_prazo=' || l.sem_prazo::text || ' banco=' || (l.no_banco_desde IS NOT NULL)::text;
    END IF;
  END LOOP;
  INSERT INTO _t (nome, ok, info) SELECT 'R4 rodada de prazos sem falhas', coalesce((res->>'falhas')::int, -1) = 0, res::text;
END $$;

-- ===== D-f (b): transferência manual (lead_atribuir) do lead do corretor pelo gestor =====
DO $$
DECLARE
  A uuid := (SELECT v FROM _ids WHERE k = 'A'); C1 uuid := (SELECT v FROM _ids WHERE k = 'C1');
  C2 uuid := (SELECT v FROM _ids WHERE k = 'C2'); GA uuid := (SELECT v FROM _ids WHERE k = 'GA');
  LX uuid := (SELECT v FROM _ids WHERE k = 'F21'); s text; e text; l public.leads; n0 bigint; a0 bigint; res jsonb;
BEGIN
  n0 := (SELECT count(*) FROM public.notifications WHERE user_id = C2);
  a0 := (SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = LX);
  PERFORM pg_temp.como(GA);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_atribuir(LX, C2);
    RESET ROLE; s := 'ok';
  EXCEPTION WHEN OTHERS THEN RESET ROLE; s := SQLSTATE; e := SQLERRM; END;
  SELECT * INTO l FROM public.leads WHERE id = LX;
  INSERT INTO _t (nome, ok, info) SELECT 'Df(b) gestor transfere o lead do corretor (lead_atribuir) -> novo dono, ja aceito, continua sem_prazo',
    s = 'ok' AND l.responsavel_id = C2 AND l.aceito_em IS NOT NULL AND l.sem_prazo AND l.prazo_aceite_ate IS NULL AND l.no_banco_desde IS NULL,
    s || ' ' || coalesce(e, '');
  INSERT INTO _t (nome, ok, info) SELECT 'Df(b) transferencia: evento atribuido \"pelo gestor\" de C1 para C2 + 1 aviso no sistema ao novo dono',
    EXISTS (SELECT 1 FROM public.lead_eventos WHERE lead_id = LX AND tipo = 'atribuido' AND nota = 'pelo gestor' AND de = C1::text AND para = C2::text)
    AND (SELECT count(*) FROM public.notifications WHERE user_id = C2) = n0 + 1, 'ok';
  INSERT INTO _t (nome, ok, info) SELECT 'Df(b) transferencia com c2s_aviso_whats desligado (padrao) -> nenhum WhatsApp enfileirado',
    (SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = LX) = a0, 'ok';
  -- Depois da transferência, o lead continua fixo (agora com o C2): prazos vencidos não o tiram dele.
  UPDATE public.leads SET created_at = timestamptz '2000-01-01', aceito_em = now() - interval '100 days' WHERE id = LX;
  res := public.leads_processar_prazos();
  INSERT INTO _t (nome, ok, info) SELECT 'Df(b) depois da transferencia o lead segue fixo com o novo dono (prazos vencidos nao tiram)',
    (SELECT responsavel_id = C2 AND no_banco_desde IS NULL FROM public.leads WHERE id = LX), res::text;
  -- Corretor não transfere (lead_atribuir continua só do gestor).
  PERFORM pg_temp.como(C2);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_atribuir(LX, C1);
    RESET ROLE; s := 'ok';
  EXCEPTION WHEN OTHERS THEN RESET ROLE; s := SQLSTATE; END;
  INSERT INTO _t (nome, ok, info) SELECT 'Df(b) corretor nao transfere o lead (lead_atribuir -> 42501, segue com o C2)',
    s = '42501' AND (SELECT responsavel_id FROM public.leads WHERE id = LX) = C2, s;
END $$;

-- ===== D-f (a): só o ramo novo grava sem_prazo; gestor (com e sem responsável) segue sem_prazo = false =====
INSERT INTO _t (nome, ok, info) SELECT 'Df(a) leads do gestor/admin desta suite nasceram com sem_prazo = false (como hoje)',
  NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.organization_id = (SELECT v FROM _ids WHERE k = 'A') AND l.sem_prazo
                AND l.created_by IN (SELECT v FROM _ids WHERE k IN ('GA', 'AA', 'CG')))
  AND EXISTS (SELECT 1 FROM public.leads l WHERE l.created_by IN (SELECT v FROM _ids WHERE k IN ('GA', 'AA'))), 'ok';
INSERT INTO _t (nome, ok, info) SELECT 'Df(a) todos os leads criados pelo ramo novo (corretor/TL) tem sem_prazo = true',
  NOT EXISTS (SELECT 1 FROM public.leads l JOIN public.lead_eventos e ON e.lead_id = l.id AND e.nota = 'cadastrado pelo próprio corretor'
               WHERE NOT l.sem_prazo)
  AND EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.nota = 'cadastrado pelo próprio corretor'), 'ok';
INSERT INTO _t (nome, ok, info) SELECT 'Df(a) lead_inserir, lead_atribuir, leads_processar_prazos e lead_portal_aviso_enfileirar = corpo de producao (md5)',
  (SELECT string_agg(p.proname || '=' || left(md5(pg_get_functiondef(p.oid)), 8), ' ' ORDER BY p.proname) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('lead_inserir', 'lead_atribuir', 'leads_processar_prazos', 'lead_portal_aviso_enfileirar'))
  = 'lead_atribuir=22922e5f lead_inserir=0564de47 lead_portal_aviso_enfileirar=185eb540 leads_processar_prazos=8a7c3d39',
  (SELECT string_agg(p.proname || '=' || left(md5(pg_get_functiondef(p.oid)), 8), ' ' ORDER BY p.proname) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('lead_inserir', 'lead_atribuir', 'leads_processar_prazos', 'lead_portal_aviso_enfileirar'));

-- ===== D-g: lead_ia_iniciar = produção + 1 linha; atributos iguais; ninguém mais grava a marca =====
INSERT INTO _t (nome, ok, info) SELECT 'Dg lead_ia_iniciar: SECURITY DEFINER, search_path vazio e ACL iguais aos de antes; 1a linha do bloco = marca',
  p.prosecdef AND p.proconfig::text = d.ia_cfg AND coalesce(p.proacl::text, '') = d.ia_acl
  AND position(E'BEGIN\n  BEGIN\n    IF coalesce(current_setting(''app.lead_sem_ia'', true), '''') = ''on'' THEN RETURN NULL; END IF;\n    IF NEW.etapa' IN pg_get_functiondef(p.oid)) > 0,
  coalesce(p.proconfig::text, '-') FROM pg_proc p, _ddl d WHERE p.oid = 'public.lead_ia_iniciar()'::regprocedure;
INSERT INTO _t (nome, ok, info) SELECT 'Dg so lead_criar grava app.lead_sem_ia (nenhuma outra funcao publica)',
  (SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND pg_get_functiondef(p.oid) LIKE '%set_config(''app.lead_sem_ia''%') = 'lead_criar',
  (SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND pg_get_functiondef(p.oid) LIKE '%set_config(''app.lead_sem_ia''%');
