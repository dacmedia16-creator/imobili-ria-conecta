-- t_4efb8cf0 · parada antecipada do "Importar lote" em 300 aptos (migration 20270509120000). Kit: uma linha por rótulo; NULL nunca passa.
-- Só booleanos e contagens; nenhum nome, telefone ou texto sai daqui. Tudo na transação desfeita do runner.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Arquivados sintéticos: i=de..ate, arquivados há ~60 dias, telefone 11 9 + 8 dígitos.
CREATE FUNCTION pg_temp.reg(de int, ate int, dias int DEFAULT 60) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('c2s','S'||i,'tel','5511'||'9'||lpad(i::text,8,'0'),'nome','Pessoa '||i,'cod','AP'||i,
    'aberto',false,'arquivado',now()-make_interval(days=>dias,mins=>i),'criado',now()-interval '200 days')),'[]'::jsonb) FROM generate_series(de,ate) i $$;
-- Um lead ABERTO (new/under_negotiation) só com o telefone, como o app manda.
CREATE FUNCTION pg_temp.ab(_c2s text, _tel text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object('c2s',_c2s,'tel',_tel,'nome','','aberto',true)) $$;
-- Envia uma página do fluxo novo: contagens com `total` e os sinais pedidos (sinal_fluxo / sinal_fim_novo / sinal_fim_neg).
CREATE FUNCTION pg_temp.pg(_imp uuid, _p int, _reg jsonb, _sinais text[] DEFAULT '{}', _ultima boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.lead_reativo_importar_pagina(_imp,_p,_reg,
    jsonb_build_object('total',jsonb_array_length(_reg))||(SELECT coalesce(jsonb_object_agg(s,1),'{}'::jsonb) FROM unnest(_sinais) s),_ultima)->'importacao' $$;
CREATE FUNCTION pg_temp.nova() RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM login(1);
  DELETE FROM reativo_lote.prova; DELETE FROM reativo_lote.coorte;
  DELETE FROM leads WHERE externo_id LIKE 'c2s-reativ:S%';
  DELETE FROM reativo_lote.importacao;
  RETURN ((public.lead_reativo_importar_iniciar(true))->'importacao'->>'id')::uuid;
END $$;

-- (1) Sem os sinais do fluxo novo (importação antiga): nada muda, não para sozinho
DO $$ DECLARE imp uuid; x jsonb; p int;
BEGIN
  imp:=pg_temp.nova();
  FOR p IN 1..4 LOOP x:=pg_temp.pg(imp,p,pg_temp.reg((p-1)*100+1,least(350,p*100))); END LOOP;
  PERFORM pg_temp.ok(x->>'estado'='baixando' AND x->'resumo'->>'parada' IS NULL,'sem os sinais do fluxo novo nao para sozinho (comportamento antigo)');
END $$;

-- (2) Menos de 300 aptos: só vira pronta com a última página
DO $$ DECLARE imp uuid; x jsonb;
BEGIN
  imp:=pg_temp.nova();
  x:=pg_temp.pg(imp,1,pg_temp.ab('A1','5511988880001'),ARRAY['sinal_fluxo','sinal_fim_novo']);
  x:=pg_temp.pg(imp,2,pg_temp.ab('A2','5511988880002'),ARRAY['sinal_fim_neg']);
  x:=pg_temp.pg(imp,3,pg_temp.reg(1,100));
  x:=pg_temp.pg(imp,4,pg_temp.reg(101,150));
  PERFORM pg_temp.ok(x->>'estado'='baixando' AND (x->'resumo'->>'aptos')::int=150 AND x->'resumo'->>'parada' IS NULL,'com 150 aptos continua baixando e conta os aptos');
  x:=pg_temp.pg(imp,5,pg_temp.reg(151,160),'{}',true);
  PERFORM pg_temp.ok(x->>'estado'='pronta' AND x->'resumo'->>'parada' IS NULL,'menos de 300 aptos: pronta so na ultima pagina e sem parada antecipada');
END $$;

-- (3) 300 aptos: para na página que completa e o gravar recebe os 300; aberto com o mesmo telefone barra o apto
DO $$ DECLARE imp uuid; x jsonb; g jsonb;
BEGIN
  imp:=pg_temp.nova();
  x:=pg_temp.pg(imp,1,pg_temp.ab('A1','5511988880001'),ARRAY['sinal_fluxo','sinal_fim_novo']);
  -- aberto em negociação com o MESMO telefone do apto S5
  x:=pg_temp.pg(imp,2,pg_temp.ab('A2','5511900000005'),ARRAY['sinal_fim_neg']);
  x:=pg_temp.pg(imp,3,pg_temp.reg(1,100));
  x:=pg_temp.pg(imp,4,pg_temp.reg(101,200));
  x:=pg_temp.pg(imp,5,pg_temp.reg(201,300));
  PERFORM pg_temp.ok(x->>'estado'='baixando' AND (x->'resumo'->>'aptos')::int=299,'300 lidos mas um barrado pelo aberto: 299 aptos, ainda baixando');
  x:=pg_temp.pg(imp,6,pg_temp.reg(301,400));
  PERFORM pg_temp.ok(x->>'estado'='pronta' AND x->'resumo'->>'parada'='antecipada' AND (x->>'pagina')::int=6,'completou os 300 aptos: fica pronta, parada antecipada, na pagina que completou');
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.baixa WHERE importacao=imp)=402,'baixa tem so o que foi lido (2 abertos + 400 arquivados)');
  PERFORM pg_temp.ok(NOT (x->'resumo' ? 'sinal_fluxo') AND NOT EXISTS(SELECT FROM reativo_lote.importacao i, jsonb_each(i.resumo->'paginas') e(k,v) WHERE i.id=imp AND v::text LIKE '%sinal%'),'sinais de controle nao viram descarte nem contagem');
  g:=public.lead_reativo_importar_gravar(imp);
  PERFORM pg_temp.ok((g->>'gravou')::int=300 AND (SELECT count(*) FROM reativo_lote.coorte)=300,'gravar depois da parada antecipada grava exatamente 300');
  PERFORM pg_temp.ok((g->'descartes'->>'corretor_cuidando_na_c2s')::int=1 AND NOT EXISTS(SELECT FROM reativo_lote.coorte WHERE c2s='S5'),'o aberto do mesmo telefone barrou o apto no gravar (corretor cuidando)');
  PERFORM pg_temp.ok(NOT (g->'descartes' ? 'sinal_fluxo') AND (g->'descartes'->>'nao_venda') IS NULL,'resumo do gravar sem chave de controle');
END $$;

-- (4) Validação e acesso: valor de sinal inválido; sem login; outra imobiliária; quem não é titular; função interna fechada
CREATE FUNCTION pg_temp.como(_papel text, _sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE e text;
BEGIN
  EXECUTE format('SET LOCAL ROLE %I',_papel);
  e:=pg_temp.err(_sql);
  RESET ROLE;
  RETURN e;
END $$;
GRANT ALL ON r TO PUBLIC;
GRANT EXECUTE ON FUNCTION pg_temp.err(text) TO PUBLIC;
DO $$ DECLARE imp uuid; q text; a boolean; b boolean; c boolean;
BEGIN
  DELETE FROM reativo_lote.prova; DELETE FROM reativo_lote.coorte; DELETE FROM reativo_lote.importacao;
  DELETE FROM leads WHERE externo_id LIKE 'c2s-reativ:S%';
  imp:=pg_temp.nova();
  PERFORM pg_temp.ok(pg_temp.err(format($q$select public.lead_reativo_importar_pagina(%L,1,'[]','{"total":0,"sinal_fluxo":1234567}',false)$q$,imp))='22023','sinal com valor invalido e recusado');
  q:=format($q$select public.lead_reativo_importar_pagina(%L,1,'[]','{"total":0}',false)$q$,imp);
  PERFORM set_config('request.jwt.claims','',false);
  PERFORM pg_temp.ok(pg_temp.como('anon',q)='42501','sem login nao envia pagina (42501)');
  PERFORM login(2);
  a:=pg_temp.como('authenticated',q) IS NOT NULL;
  PERFORM pg_temp.ok(a,'usuario da mesma imobiliaria que nao e titular e negado');
  PERFORM login(1,-2);
  b:=pg_temp.como('authenticated',q) IS NOT NULL;
  PERFORM pg_temp.ok(b,'outra imobiliaria e negada');
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','reativo_lote.classificar_baixa(uuid,uuid,timestamptz)','execute')
    AND NOT has_function_privilege('anon','reativo_lote.classificar_baixa(uuid,uuid,timestamptz)','execute')
    AND NOT has_function_privilege('service_role','reativo_lote.classificar_baixa(uuid,uuid,timestamptz)','execute'),'funcao nova de classificacao sem acesso de cliente');
  PERFORM login(1);
  c:=pg_temp.como('authenticated',q) IS NULL;
  PERFORM pg_temp.ok(c,'titular envia a pagina');
END $$;

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
