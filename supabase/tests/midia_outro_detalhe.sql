-- Suíte da migration 20270213120000 (Mídia "Outro" exige o "Qual?"). Só banco descartável ou homologação,
-- dentro de transação desfeita (run-midia-outro-detalhe.sh, que exige TOTAL=n/n, n esperado e zero FALHA).
-- Parte A (gatilho): UPDATEs de status diretos (postgres) com SÓ o gatilho da Mídia ligado (os outros
-- gatilhos de avanço recusariam a venda sintética pelo motivo deles). Assim todo positivo prova avanço
-- real (ok:1 = 1 linha atualizada) e todo negativo prova recusa pela mensagem do "Outro".
-- Parte B (lista): executa as duas RPCs da lista como usuários QA reais da homologação (JWT simulado, papel
-- authenticated) e confere quem recebe a venda e o detalhe, por papel e por organização.
CREATE SCHEMA mod_test;
CREATE TABLE mod_test.results (n serial, label text, ok boolean);
CREATE FUNCTION mod_test.check(label text, ok boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO mod_test.results(label,ok) VALUES(label,coalesce(ok,false)) $$;
CREATE FUNCTION mod_test.dry(q text) RETURNS text LANGUAGE plpgsql AS $$
 DECLARE n bigint; BEGIN
  BEGIN
   EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT;
   RAISE EXCEPTION USING ERRCODE = 'P0999', MESSAGE = n::text;
  EXCEPTION WHEN SQLSTATE 'P0999' THEN RETURN 'ok:' || SQLERRM;
   WHEN OTHERS THEN RETURN 'erro:' || SQLSTATE || ':' || SQLERRM; END;
 END $$;
CREATE FUNCTION mod_test.por_outro(r text) RETURNS boolean LANGUAGE sql AS $$
 SELECT r LIKE 'erro:23514:Mídia "Outro"%' $$;
CREATE FUNCTION mod_test.por_midia(r text) RETURNS boolean LANGUAGE sql AS $$
 SELECT r LIKE 'erro:23514:Informe a Mídia%' $$;

-- Usuários QA da homologação (contas de teste; nenhum dado de cliente). Org A = Única Escolha; org B = agência B.
CREATE TABLE mod_test.u (k text PRIMARY KEY, id uuid);
INSERT INTO mod_test.u VALUES
  ('dono',         '10000000-0000-4000-8000-000000000003'), -- corretor da venda sintética (org A)
  ('corretor_a',   '23232bf3-3c8f-4417-a0e7-e21963ddad7f'), -- corretor org A que não participa
  ('admin_a',      '7dd997f7-2021-43ea-af9c-e758b826fcfd'), -- admin org A
  ('financeiro_a', 'b5ac36b2-ed7e-4bad-8c7f-4bfbf69ad6ed'), -- financeiro org A
  ('admin_b',      'b3144521-7e3b-4f48-a1e0-29d90fd3f536'), -- admin org B
  ('corretor_b',   '23e65aaf-2614-463e-baec-cf562bb94244'); -- corretor org B
DO $$ BEGIN
  IF (SELECT count(*) FROM mod_test.u u JOIN public.organization_members m ON m.user_id = u.id AND m.ativo) <> 6 THEN
    RAISE EXCEPTION 'cenário: usuários QA esperados não estão ativos nesta base';
  END IF;
END $$;

-- Molde: venda existente da org A, com participantes zerados e corretor = "dono" (cópias sintéticas, desfeitas).
CREATE TABLE mod_test.molde AS SELECT * FROM public.sales
  WHERE organization_id = '00000000-0000-4000-8000-000000000001' ORDER BY created_at LIMIT 1;
UPDATE mod_test.molde SET corretor_id = (SELECT id FROM mod_test.u WHERE k='dono'),
  corretor_captador_id = NULL, corretor_vendedor_id = NULL, lider_captador_id = NULL, lider_vendedor_id = NULL;
CREATE FUNCTION mod_test.venda(st text, midia text, detalhe text, modalidade text DEFAULT 'padrao') RETURNS uuid
LANGUAGE plpgsql AS $$ DECLARE sid uuid := gen_random_uuid(); m public.sales; BEGIN
  SELECT * INTO m FROM mod_test.molde;
  m.id := sid; m.status := st::public.sale_status; m.midia := midia; m.midia_outro_detalhe := detalhe;
  m.modalidade := modalidade; m.imovel_id := 'MOD-' || left(sid::text, 8); m.codigo_interno := NULL;
  m.imovel_logradouro := coalesce(m.imovel_logradouro, 'Rua X'); m.imovel_numero := coalesce(m.imovel_numero, '10');
  m.imovel_bairro := coalesce(m.imovel_bairro, 'Centro'); m.imovel_cidade := coalesce(m.imovel_cidade, 'Sorocaba');
  m.imovel_uf := coalesce(m.imovel_uf, 'SP');
  SET LOCAL session_replication_role = replica;  -- insere sem gatilhos de criação (venda sintética)
  INSERT INTO public.sales SELECT (m).*;
  SET LOCAL session_replication_role = origin;
  RETURN sid; END $$;
CREATE FUNCTION mod_test.up(sid uuid, st text) RETURNS text LANGUAGE sql AS $$
  SELECT mod_test.dry(format('UPDATE public.sales SET status=%L WHERE id=%L', st, sid)) $$;

-- ===================== Parte A: gatilho (só trg_bloquear_avanco_a_midia ligado) =====================
ALTER TABLE public.sales DISABLE TRIGGER USER;
ALTER TABLE public.sales ENABLE TRIGGER trg_bloquear_avanco_a_midia;

DO $$ DECLARE sid uuid; r text; d text; BEGIN
  -- 1. Saindo do rascunho com "Outro" sem detalhe válido (nulo, vazio, espaços, <3 sem espaços): recusado.
  FOREACH d IN ARRAY ARRAY[NULL, '', '   ', 'a b', ' ab '] LOOP
    sid := mod_test.venda('rascunho', 'Outro', d);
    r := mod_test.up(sid, 'enviada_revisao');
    PERFORM mod_test.check(format('rascunho -> enviada_revisao, Outro, detalhe %L: recusado (%s)', d, r), mod_test.por_outro(r));
  END LOOP;
  FOREACH d IN ARRAY ARRAY['aprovada_gestor','em_elaboracao_contrato'] LOOP
    sid := mod_test.venda('rascunho', 'Outro', NULL);
    r := mod_test.up(sid, d);
    PERFORM mod_test.check('rascunho -> '||d||', Outro sem detalhe: recusado ('||r||')', mod_test.por_outro(r));
  END LOOP;
  sid := mod_test.venda('devolvida_ajuste', 'Outro', NULL);
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('devolvida_ajuste -> enviada_revisao, Outro sem detalhe: recusado ('||r||')', mod_test.por_outro(r));
  sid := mod_test.venda('rascunho', 'Outro', NULL, 'lancamento');
  r := mod_test.up(sid, 'ocorrencia_analise_financeiro');
  PERFORM mod_test.check('Lançamento rascunho -> financeiro, Outro sem detalhe: recusado ('||r||')', mod_test.por_outro(r));

  -- 2. Com detalhe válido (3+ caracteres sem espaços) o status AVANÇA (ok:1).
  FOREACH d IN ARRAY ARRAY['Feirão', 'a b c', 'abc'] LOOP
    sid := mod_test.venda('rascunho', 'Outro', d);
    r := mod_test.up(sid, 'enviada_revisao');
    PERFORM mod_test.check(format('rascunho -> enviada_revisao, Outro + %L: avança (%s)', d, r), r = 'ok:1');
  END LOOP;
  sid := mod_test.venda('devolvida_ajuste', 'Outro', 'Feirão');
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('devolvida_ajuste -> enviada_revisao, Outro + Feirão: avança ('||r||')', r = 'ok:1');
  sid := mod_test.venda('rascunho', 'Outro', 'Feirão', 'lancamento');
  r := mod_test.up(sid, 'ocorrencia_analise_financeiro');
  PERFORM mod_test.check('Lançamento rascunho -> financeiro, Outro + Feirão: avança ('||r||')', r = 'ok:1');

  -- 3. Outras mídias não exigem detalhe: avança.
  sid := mod_test.venda('rascunho', 'Instagram', NULL);
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('Instagram sem detalhe: avança ('||r||')', r = 'ok:1');

  -- 4. Sem mídia: continua a mensagem antiga (a da Mídia), não a do Outro.
  sid := mod_test.venda('rascunho', NULL, NULL);
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('sem mídia: recusa pela Mídia, como antes ('||r||')', mod_test.por_midia(r));

  -- 5. Rascunho salva sem detalhe; arquivar e cancelar avançam.
  sid := mod_test.venda('rascunho', 'Outro', NULL);
  r := mod_test.dry(format('UPDATE public.sales SET valor_negociado=coalesce(valor_negociado,100000), midia_outro_detalhe=NULL WHERE id=%L', sid));
  PERFORM mod_test.check('rascunho salva com Outro sem detalhe ('||r||')', r = 'ok:1');
  r := mod_test.up(sid, 'arquivada');
  PERFORM mod_test.check('rascunho -> arquivada, Outro sem detalhe: avança ('||r||')', r = 'ok:1');
  sid := mod_test.venda('rascunho', 'Outro', NULL);
  r := mod_test.up(sid, 'cancelada');
  PERFORM mod_test.check('rascunho -> cancelada, Outro sem detalhe: avança ('||r||')', r = 'ok:1');

  -- 6. Não retroativo: venda já fora do rascunho com "Outro" sem detalhe segue o fluxo (ok:1).
  FOREACH d IN ARRAY ARRAY['enviada_revisao:aprovada_gestor','contrato_conferencia_gestor:contrato_conferencia_corretor',
                           'ocorrencia_pendente:ocorrencia_analise_financeiro'] LOOP
    sid := mod_test.venda(split_part(d, ':', 1), 'Outro', NULL);
    IF split_part(d, ':', 2) = 'ocorrencia_analise_financeiro' THEN
      SET LOCAL session_replication_role = replica;
      INSERT INTO public.occurrences(sale_id, organization_id, status, midia)
        SELECT sid, organization_id, 'pendente', 'Outro' FROM mod_test.molde;
      SET LOCAL session_replication_role = origin;
    END IF;
    r := mod_test.up(sid, split_part(d, ':', 2));
    PERFORM mod_test.check('antiga '||replace(d, ':', ' -> ')||', Outro sem detalhe: passa ('||r||')', r = 'ok:1');
  END LOOP;

  -- 7. Tamanho máximo do texto.
  sid := mod_test.venda('rascunho', 'Outro', NULL);
  r := mod_test.dry(format('UPDATE public.sales SET midia_outro_detalhe=%L WHERE id=%L', repeat('x', 121), sid));
  PERFORM mod_test.check('detalhe com 121 caracteres: recusado pelo CHECK ('||r||')', r LIKE 'erro:23514:%sales_midia_outro_detalhe_tamanho%');
  r := mod_test.dry(format('UPDATE public.sales SET midia_outro_detalhe=%L WHERE id=%L', repeat('x', 120), sid));
  PERFORM mod_test.check('detalhe com 120 caracteres: aceito ('||r||')', r = 'ok:1');
END $$;

ALTER TABLE public.sales ENABLE TRIGGER USER;

-- ===================== Parte B: RPCs da lista, por papel e organização =====================
CREATE TABLE mod_test.lv (k text PRIMARY KEY, sid uuid, imovel text);
DO $$ DECLARE s1 uuid; s2 uuid; BEGIN
  s1 := mod_test.venda('rascunho', 'Outro', ' Feirão ');
  s2 := mod_test.venda('rascunho', 'Instagram', 'Sobra antiga');  -- detalhe gravado, mas mídia não é Outro
  INSERT INTO mod_test.lv SELECT 'outro', s1, imovel_id FROM public.sales WHERE id = s1;
  INSERT INTO mod_test.lv SELECT 'insta', s2, imovel_id FROM public.sales WHERE id = s2;
END $$;

-- Chama a RPC como o usuário (JWT simulado + papel authenticated) filtrando pelo código da venda sintética.
CREATE FUNCTION mod_test.rpc_como(_k text, _fila boolean, _imovel text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid := (SELECT id FROM mod_test.u WHERE k = _k); j jsonb; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF _fila THEN j := public.list_vendas_comerciais_paginadas_fila(0, 50, _q => _imovel);
  ELSE j := public.list_vendas_comerciais_paginadas(0, 50, _q => _imovel); END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN j;
END $$;

DO $$
DECLARE i_outro text := (SELECT imovel FROM mod_test.lv WHERE k='outro');
        i_insta text := (SELECT imovel FROM mod_test.lv WHERE k='insta');
        j jsonb; c record; rpc text;
BEGIN
  -- Matriz atual: lista geral = RLS de sales (dono, admin e financeiro da org veem). Fila = rascunho só para
  -- o responsável (admin/financeiro não). Corretor que não participa e qualquer usuário de outra org nunca veem.
  FOR c IN SELECT * FROM (VALUES
      ('dono', false, true), ('admin_a', false, true), ('financeiro_a', false, true),
      ('corretor_a', false, false), ('admin_b', false, false), ('corretor_b', false, false),
      ('dono', true, true), ('admin_a', true, false), ('financeiro_a', true, false),
      ('corretor_a', true, false), ('admin_b', true, false), ('corretor_b', true, false)
    ) v(k, fila, ve) LOOP
    rpc := CASE WHEN c.fila THEN 'fila' ELSE 'lista' END;
    j := mod_test.rpc_como(c.k, c.fila, i_outro);
    IF c.ve THEN
      PERFORM mod_test.check(format('%s como %s: recebe a venda Outro com detalhe (total=%s, detalhe=%s)',
          rpc, c.k, j->>'total_count', j->'rows'->0->>'midia_outro_detalhe'),
        (j->>'total_count')::int = 1 AND j->'rows'->0->>'midia' = 'Outro'
          AND j->'rows'->0->>'midia_outro_detalhe' = 'Feirão');
    ELSE
      PERFORM mod_test.check(format('%s como %s: NÃO recebe a venda nem o detalhe (total=%s, contém detalhe=%s)',
          rpc, c.k, j->>'total_count', position('Feirão' in j::text) > 0),
        (j->>'total_count')::int = 0 AND jsonb_array_length(j->'rows') = 0 AND position('Feirão' in j::text) = 0);
    END IF;
  END LOOP;

  -- Mídia diferente de Outro: detalhe antigo gravado NÃO aparece (lista e fila, como o dono).
  FOR c IN SELECT * FROM (VALUES (false), (true)) v(fila) LOOP
    j := mod_test.rpc_como('dono', c.fila, i_insta);
    PERFORM mod_test.check(format('%s como dono, mídia Instagram com detalhe gravado: detalhe nulo (midia=%s, detalhe=%s)',
        CASE WHEN c.fila THEN 'fila' ELSE 'lista' END, j->'rows'->0->>'midia', j->'rows'->0->>'midia_outro_detalhe'),
      (j->>'total_count')::int = 1 AND j->'rows'->0->>'midia' = 'Instagram'
        AND (j->'rows'->0->'midia_outro_detalhe') = 'null'::jsonb);
  END LOOP;

  -- Permissões preservadas: anon sem EXECUTE; authenticated e service_role com EXECUTE; SECURITY INVOKER.
  FOREACH rpc IN ARRAY ARRAY['list_vendas_comerciais_paginadas','list_vendas_comerciais_paginadas_fila'] LOOP
    PERFORM mod_test.check(rpc || ': anon sem EXECUTE; authenticated e service_role com EXECUTE; SECURITY INVOKER',
      NOT has_function_privilege('anon', format('public.%I(integer,integer,text,text[],date,date,text,uuid[],text,text)', rpc), 'EXECUTE')
      AND has_function_privilege('authenticated', format('public.%I(integer,integer,text,text[],date,date,text,uuid[],text,text)', rpc), 'EXECUTE')
      AND has_function_privilege('service_role', format('public.%I(integer,integer,text,text[],date,date,text,uuid[],text,text)', rpc), 'EXECUTE')
      AND NOT (SELECT prosecdef FROM pg_proc WHERE oid = format('public.%I(integer,integer,text,text[],date,date,text,uuid[],text,text)', rpc)::regprocedure));
  END LOOP;
  PERFORM mod_test.check('anon não executa a função do gatilho',
    NOT has_function_privilege('anon','public.bloquear_avanco_sem_midia()','EXECUTE'));
  PERFORM mod_test.check('gatilho trg_bloquear_avanco_a_midia continua em sales e ligado',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='trg_bloquear_avanco_a_midia' AND tgrelid='public.sales'::regclass AND tgenabled='O'));
END $$;

SELECT 'FALHA: ' || label FROM mod_test.results WHERE NOT ok ORDER BY n;
SELECT 'ok: ' || label FROM mod_test.results WHERE ok ORDER BY n;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM mod_test.results;
