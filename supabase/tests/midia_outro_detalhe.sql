-- Suíte da migration 20270213120000 (Mídia "Outro" exige o "Qual?"). Só banco descartável ou homologação,
-- dentro de transação desfeita (run-midia-outro-detalhe.sh). Os UPDATEs de status são diretos (postgres):
-- o que se testa é o gatilho, que roda em qualquer caminho (RPC, tela ou API). Outros gatilhos podem
-- recusar pelo motivo deles; aqui só importa se a recusa é pela regra do "Outro".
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

-- Usa uma venda já existente da homologação como molde (org/corretor válidos) e cria cópias sintéticas.
CREATE TABLE mod_test.molde AS SELECT * FROM public.sales ORDER BY created_at LIMIT 1;
CREATE FUNCTION mod_test.venda(st text, midia text, detalhe text, modalidade text DEFAULT 'padrao') RETURNS uuid
LANGUAGE plpgsql AS $$ DECLARE sid uuid := gen_random_uuid(); m public.sales; BEGIN
  SELECT * INTO m FROM mod_test.molde;
  m.id := sid; m.status := st::public.sale_status; m.midia := midia; m.midia_outro_detalhe := detalhe;
  m.modalidade := modalidade; m.imovel_id := 'MOD-' || left(sid::text, 8);
  m.imovel_logradouro := coalesce(m.imovel_logradouro, 'Rua X'); m.imovel_numero := coalesce(m.imovel_numero, '10');
  m.imovel_bairro := coalesce(m.imovel_bairro, 'Centro'); m.imovel_cidade := coalesce(m.imovel_cidade, 'Sorocaba');
  m.imovel_uf := coalesce(m.imovel_uf, 'SP');
  SET LOCAL session_replication_role = replica;  -- insere sem gatilhos de criação (só o molde)
  INSERT INTO public.sales SELECT (m).*;
  SET LOCAL session_replication_role = origin;
  RETURN sid; END $$;
CREATE FUNCTION mod_test.up(sid uuid, st text) RETURNS text LANGUAGE sql AS $$
  SELECT mod_test.dry(format('UPDATE public.sales SET status=%L WHERE id=%L', st, sid)) $$;

DO $$ DECLARE sid uuid; r text; d text; BEGIN
  -- 1. Saindo do rascunho com "Outro" sem detalhe (nulo, vazio, só espaços, 2 letras com espaços): recusado.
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

  -- 2. Com detalhe válido (3+ caracteres sem espaços) a regra do "Outro" libera.
  FOREACH d IN ARRAY ARRAY['Feirão', 'a b c', 'abc'] LOOP
    sid := mod_test.venda('rascunho', 'Outro', d);
    r := mod_test.up(sid, 'enviada_revisao');
    PERFORM mod_test.check(format('rascunho -> enviada_revisao, Outro + %L: não recusa por Outro (%s)', d, r), NOT mod_test.por_outro(r));
  END LOOP;
  sid := mod_test.venda('rascunho', 'Outro', 'Feirão', 'lancamento');
  r := mod_test.up(sid, 'ocorrencia_analise_financeiro');
  PERFORM mod_test.check('Lançamento -> financeiro, Outro + Feirão: não recusa por Outro ('||r||')', NOT mod_test.por_outro(r));

  -- 3. Outras mídias não exigem detalhe.
  sid := mod_test.venda('rascunho', 'Instagram', NULL);
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('Instagram sem detalhe: não recusa por Outro ('||r||')', NOT mod_test.por_outro(r));

  -- 4. Sem mídia: continua a mensagem antiga (a da Mídia), não a do Outro.
  sid := mod_test.venda('rascunho', NULL, NULL);
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('sem mídia: recusa pela Mídia, como antes ('||r||')', mod_test.por_midia(r));

  -- 5. Rascunho salva sem detalhe; arquivar/cancelar livres.
  sid := mod_test.venda('rascunho', 'Outro', NULL);
  r := mod_test.dry(format('UPDATE public.sales SET valor_negociado=coalesce(valor_negociado,100000), midia_outro_detalhe=NULL WHERE id=%L', sid));
  PERFORM mod_test.check('rascunho salva com Outro sem detalhe ('||r||')', r = 'ok:1');
  r := mod_test.up(sid, 'arquivada');
  PERFORM mod_test.check('rascunho -> arquivada, Outro sem detalhe: não recusa por Outro ('||r||')', NOT mod_test.por_outro(r));
  r := mod_test.up(sid, 'cancelada');
  PERFORM mod_test.check('rascunho -> cancelada, Outro sem detalhe: não recusa por Outro ('||r||')', NOT mod_test.por_outro(r));

  -- 6. Não retroativo: venda já fora do rascunho com "Outro" sem detalhe segue o fluxo. Aqui só o gatilho
  -- da Mídia fica ligado (os outros recusariam a venda sintética antes e o teste passaria à toa); o
  -- UPDATE tem de passar de verdade (ok:1). Tudo dentro da transação desfeita.
  ALTER TABLE public.sales DISABLE TRIGGER USER;
  ALTER TABLE public.sales ENABLE TRIGGER trg_bloquear_avanco_a_midia;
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
  -- controle negativo no mesmo isolamento: do rascunho, o mesmo gatilho recusa.
  sid := mod_test.venda('rascunho', 'Outro', NULL);
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('controle (só gatilho da Mídia): rascunho Outro sem detalhe recusado ('||r||')', mod_test.por_outro(r));
  sid := mod_test.venda('rascunho', 'Outro', 'Feirão');
  r := mod_test.up(sid, 'enviada_revisao');
  PERFORM mod_test.check('controle (só gatilho da Mídia): rascunho Outro + Feirão passa ('||r||')', r = 'ok:1');
  ALTER TABLE public.sales ENABLE TRIGGER USER;

  -- 7. Tamanho máximo do texto.
  sid := mod_test.venda('rascunho', 'Outro', NULL);
  r := mod_test.dry(format('UPDATE public.sales SET midia_outro_detalhe=%L WHERE id=%L', repeat('x', 121), sid));
  PERFORM mod_test.check('detalhe com 121 caracteres: recusado pelo CHECK ('||r||')', r LIKE 'erro:23514:%sales_midia_outro_detalhe_tamanho%');

  -- 8. Lista de vendas: devolve midia + detalhe (só com Outro), filtro igual.
  sid := mod_test.venda('rascunho', 'Outro', ' Feirão ');
  PERFORM mod_test.check('base da lista expõe midia_outro_detalhe aparado só com Outro',
    (SELECT CASE WHEN s.midia = 'Outro' THEN nullif(btrim(s.midia_outro_detalhe), '') END FROM public.sales s WHERE s.id = sid) = 'Feirão');
  PERFORM mod_test.check('list_vendas_comerciais_paginadas cita midia_outro_detalhe',
    pg_get_functiondef('public.list_vendas_comerciais_paginadas(integer,integer,text,text[],date,date,text,uuid[],text,text)'::regprocedure) LIKE '%AS midia_outro_detalhe%');
  PERFORM mod_test.check('list_vendas_comerciais_paginadas_fila cita midia_outro_detalhe',
    pg_get_functiondef('public.list_vendas_comerciais_paginadas_fila(integer,integer,text,text[],date,date,text,uuid[],text,text)'::regprocedure) LIKE '%AS midia_outro_detalhe%');

  -- 9. Permissões.
  PERFORM mod_test.check('anon não executa a função do gatilho',
    NOT has_function_privilege('anon','public.bloquear_avanco_sem_midia()','EXECUTE'));
  PERFORM mod_test.check('gatilho continua o mesmo (antes dos outros de avanço)',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='trg_bloquear_avanco_a_midia' AND tgrelid='public.sales'::regclass));
END $$;

SELECT 'FALHA: ' || label FROM mod_test.results WHERE NOT ok ORDER BY n;
SELECT 'ok: ' || label FROM mod_test.results WHERE ok ORDER BY n;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM mod_test.results;
