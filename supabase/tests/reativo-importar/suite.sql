-- F4 fatia 1 · importar lote / enviar (migration 20270507120000). Kit: uma linha por rótulo; NULL nunca passa.
-- Só booleanos e contagens; nenhum nome, telefone ou texto sai daqui. Tudo na transação desfeita do runner.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Registros sintéticos da C2S: i=1..n aptos (arquivados há ~60d), telefone 11 9 + 8 dígitos.
CREATE FUNCTION pg_temp.reg(de int, ate int, dias int DEFAULT 60, aberto boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('c2s','S'||i,'tel','5511'||'9'||lpad(i::text,8,'0'),'nome','Pessoa '||i,'cod','AP'||i,
    'aberto',aberto,'arquivado',now()-make_interval(days=>dias,mins=>i),'criado',now()-interval '200 days')),'[]'::jsonb) FROM generate_series(de,ate) i $$;
CREATE FUNCTION pg_temp.baixar(n int, extras jsonb DEFAULT '[]') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE imp uuid; p int:=0; ini int:=1; fim int; ultima boolean; reg jsonb;
BEGIN
  PERFORM login(1);
  imp:=((public.lead_reativo_importar_iniciar(true))->'importacao'->>'id')::uuid;
  WHILE ini<=n LOOP
    p:=p+1; fim:=least(n,ini+99); ultima:=fim>=n;
    reg:=pg_temp.reg(ini,fim)||CASE WHEN ultima THEN extras ELSE '[]' END;
    PERFORM public.lead_reativo_importar_pagina(imp,p,reg,jsonb_build_object('total',jsonb_array_length(reg),'status_aberto',1),ultima);
    ini:=fim+1;
  END LOOP;
  RETURN imp;
END $$;

-- (1) Importar: iniciar, base legal única, página, ordem e validação
DO $$ DECLARE a jsonb; b jsonb; imp uuid; x jsonb;
BEGIN
  PERFORM login(1);
  a:=public.lead_reativo_importar_iniciar(false);
  PERFORM pg_temp.ok(a->'importacao'->>'estado'='baixando' AND (a->>'pendentes')::int=0,'iniciar abre importacao em download');
  PERFORM pg_temp.ok((SELECT base_legal='Lead que procurou a RE/MAX Única Escolha por iniciativa própria (via C2S) e não fechou; contato para retomar o interesse dele em imóvel.'
    FROM reativo_lote.rodada WHERE org=uid(-1)),'base legal exata gravada na rodada');
  UPDATE reativo_lote.rodada SET base_legal='texto antigo';
  PERFORM public.lead_reativo_importar_iniciar(true);
  PERFORM pg_temp.ok((SELECT base_legal='texto antigo' FROM reativo_lote.rodada),'base legal gravada uma vez e nunca sobrescrita');
  UPDATE reativo_lote.rodada SET base_legal=NULL;
  b:=public.lead_reativo_importar_iniciar(false);
  PERFORM pg_temp.ok(b->'importacao'->>'id' IS NOT NULL AND (SELECT count(*) FROM reativo_lote.importacao)=1,'apertar de novo retoma a mesma importacao');
  imp:=(b->'importacao'->>'id')::uuid;
  x:=public.lead_reativo_importar_pagina(imp,3,pg_temp.reg(1,5),'{"total":5}',false);
  PERFORM pg_temp.ok(x->>'impedimento'='pagina_fora_de_ordem','pagina pulada e recusada');
  PERFORM public.lead_reativo_importar_pagina(imp,1,pg_temp.reg(1,5),'{"total":5}',false);
  PERFORM public.lead_reativo_importar_pagina(imp,1,pg_temp.reg(1,5),'{"total":5}',false);
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.baixa)=5 AND (SELECT baixados FROM reativo_lote.importacao WHERE id=imp)=5,'pagina reenviada nao duplica');
  PERFORM pg_temp.ok(pg_temp.err(format($q$select public.lead_reativo_importar_pagina(%L,2,'{"a":1}','{"total":1}',false)$q$,imp))='22023','registros que nao sao lista sao recusados');
  PERFORM pg_temp.ok(pg_temp.err(format($q$select public.lead_reativo_importar_pagina(%L,2,'[]','{"Total x":"1"}',false)$q$,imp))='22023','contagem com chave invalida e recusada');
  PERFORM pg_temp.ok((public.lead_reativo_importar_gravar(imp))->>'impedimento'='download_incompleto','gravar antes do fim do download e recusado');
  PERFORM pg_temp.ok(pg_temp.err(format($q$select public.lead_reativo_importar_pagina(%L,2,%L,'{"total":101}',false)$q$,imp,pg_temp.reg(1,101)))='22023','pagina com mais de 100 registros e recusada');
  PERFORM public.lead_reativo_importar_iniciar(true);
END $$;

-- (2) Gravar: 350 aptos + descartes -> coorte de no máximo 300, prova relaxada, backup, idempotência
DO $$ DECLARE imp uuid; g jsonb; g2 jsonb; ex jsonb;
BEGIN
  DELETE FROM reativo_lote.importacao;
  INSERT INTO lead_ia_optouts VALUES (uid(-1),'11900000010');
  ex:=pg_temp.reg(1001,1001,60,true)||pg_temp.reg(1002,1002,10)||pg_temp.reg(1003,1003,400)
    ||'[{"c2s":"T1","tel":"551190","nome":"x","arquivado":"2026-01-01T00:00:00Z"}]'::jsonb
    ||jsonb_build_array(jsonb_build_object('c2s','1001','tel','5511900000999','arquivado',now()-interval '60 days'));
  imp:=pg_temp.baixar(350,ex);
  g:=public.lead_reativo_importar_gravar(imp);
  PERFORM pg_temp.ok((g->>'gravou')::int=300 AND (SELECT count(*) FROM reativo_lote.coorte)=300,'gravar limita a 300 na coorte');
  PERFORM pg_temp.ok((SELECT count(*) FROM leads WHERE externo_id LIKE 'c2s-reativ:S%')=300,'300 leads criados com o prefixo da reativacao');
  PERFORM pg_temp.ok((g->'descartes'->>'optout')::int=1 AND (g->'descartes'->>'arquivado_ha_menos_de_31d')::int=1
    AND (g->'descartes'->>'arquivado_antes_6m')::int=1 AND (g->'descartes'->>'lotes_anteriores')::int=1,'resumo conta descartes por motivo');
  PERFORM pg_temp.ok((g->>'baixou')::int>=350 AND (g->>'aptos_total')::int>=300,'resumo traz quantos baixou e aptos');
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.prova WHERE arquivado AND evento IS NULL AND documento IS NULL AND whatsapp IS NULL AND vigente_ate IS NULL AND finalidade='reativacao')=300,'prova relaxada: so arquivado, data e telefone');
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.importacao_backup WHERE importacao=imp AND tabela IN ('rodada','canal','coorte','prova'))=4,'backup das 4 tabelas antes de gravar');
  g2:=public.lead_reativo_importar_gravar(imp);
  PERFORM pg_temp.ok((g2->>'repetida')::boolean AND (SELECT count(*) FROM reativo_lote.coorte)=300,'gravar de novo nao duplica nem passa de 300');
  PERFORM pg_temp.ok(NOT EXISTS(SELECT FROM reativo_lote.baixa),'copia de trabalho da C2S apagada ao gravar');
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.modelo)>0 AND (SELECT count(*) FROM reativo_lote.canal)=3,'canal e modelo dos chips cadastrados pela importacao');
  PERFORM pg_temp.ok(reativo_lote.pendentes(uid(-1))=300,'pendentes = 300');
  -- nova importação com a coorte cheia: nada novo
  PERFORM pg_temp.ok((public.lead_reativo_importar_iniciar(false))->>'completo'='true','coorte cheia nao abre nova importacao');
END $$;

-- (3) Prova relaxada e coorte 1..300 no classificador
DO $$ DECLARE n int; m int;
BEGIN
  SELECT count(*) FILTER (WHERE motivo IS NULL), count(*) FILTER (WHERE motivo='base') INTO n,m FROM reativo_lote.fichas(uid(-1),now());
  PERFORM pg_temp.ok(n>0 AND m=0,'fichas aceita a prova relaxada sem evento documento whatsapp nem vigencia');
  UPDATE reativo_lote.rodada SET base_legal='outro texto';
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.fichas(uid(-1),now()) WHERE motivo='base')>0,'base legal diferente do texto exato barra');
  UPDATE reativo_lote.rodada SET base_legal=reativo_lote.base_legal_texto();
  UPDATE reativo_lote.prova SET revogada=true WHERE lead=(SELECT lead FROM reativo_lote.coorte ORDER BY lead LIMIT 1);
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.fichas(uid(-1),now()) WHERE motivo='base')=1,'prova revogada barra so o lead revogado (motivo base)');
  UPDATE reativo_lote.prova SET revogada=NULL;
  UPDATE reativo_lote.prova SET arquivado=false WHERE lead=(SELECT lead FROM reativo_lote.coorte ORDER BY lead LIMIT 1);
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.fichas(uid(-1),now()) WHERE motivo='arquivo')=1,'sem arquivamento barra so o lead sem arquivo');
  UPDATE reativo_lote.prova SET arquivado=true;
  UPDATE reativo_lote.rodada SET saude_ate=now()+interval '1 hour',historico_ate=now()+interval '1 hour',conciliados=0,ativo=true;
  PERFORM pg_temp.ok(coalesce(reativo_lote.impedimento(uid(-1),now()),'-') NOT IN ('fonte','desligado'),'coorte de 300 nao e fonte');
  DELETE FROM reativo_lote.prova WHERE lead IN (SELECT lead FROM reativo_lote.coorte ORDER BY lead OFFSET 7);
  DELETE FROM reativo_lote.coorte WHERE lead IN (SELECT lead FROM reativo_lote.coorte ORDER BY lead OFFSET 7);
  PERFORM pg_temp.ok(coalesce(reativo_lote.impedimento(uid(-1),now()),'-') NOT IN ('fonte','desligado'),'coorte de 7 tambem passa (1 a 300)');
  DELETE FROM reativo_lote.prova; DELETE FROM reativo_lote.coorte;
  PERFORM pg_temp.ok(reativo_lote.impedimento(uid(-1),now())='fonte','coorte vazia continua barrada');
  UPDATE reativo_lote.rodada SET saude_ate=NULL,historico_ate=NULL,ativo=false;
END $$;

-- (4) Desfazer: remove só o que não foi usado
DO $$ DECLARE imp uuid; d jsonb; usado uuid; antes int;
BEGIN
  DELETE FROM reativo_lote.importacao; DELETE FROM leads WHERE externo_id LIKE 'c2s-reativ:S%'; DELETE FROM lead_ia_optouts;
  imp:=pg_temp.baixar(20);
  PERFORM public.lead_reativo_importar_gravar(imp);
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.coorte)=20,'segunda importacao grava 20');
  SELECT lead INTO usado FROM reativo_lote.coorte ORDER BY lead LIMIT 1;
  INSERT INTO lead_aquecer(organization_id,lead_id,estado,modo_real) VALUES (uid(-1),usado,'enviando',true);
  d:=public.lead_reativo_importar_desfazer(imp);
  PERFORM pg_temp.ok((d->>'removidos')::int=19 AND (d->>'mantidos_ja_usados')::int=1,'desfazer remove 19 e mantem o lead ja usado');
  PERFORM pg_temp.ok((SELECT count(*) FROM reativo_lote.coorte)=1 AND EXISTS(SELECT FROM leads WHERE id=usado),'lead usado segue na coorte e no banco');
  PERFORM pg_temp.ok((public.lead_reativo_importar_desfazer(gen_random_uuid()))->>'impedimento'='importacao_invalida','desfazer de importacao inexistente e recusado');
  DELETE FROM lead_aquecer; DELETE FROM reativo_lote.prova; DELETE FROM reativo_lote.coorte; DELETE FROM leads WHERE externo_id LIKE 'c2s-reativ:S%';
  DELETE FROM reativo_lote.importacao;
END $$;

-- Prova revogada ENTRE a reserva e a saida: o caminho lead_reativo_saida nao autoriza (sub-transacao desfeita; devolve ok|motivo).
CREATE FUNCTION pg_temp.saida_com_prova_revogada() RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e uuid; res text; barrou boolean:=false;
BEGIN
  BEGIN
    SELECT envio_id INTO e FROM lead_aquecer_preparar_chips(array['11900000001'],'2026-12-14 12:00-03');
    UPDATE reativo_lote.prova SET revogada=true WHERE lead IN (SELECT lead FROM reativo_lote.membro);
    res:=(SELECT coalesce(x->>'ok','?') FROM lead_reativo_saida(e) x);
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE=coalesce(res,'?');
  EXCEPTION WHEN raise_exception THEN
    barrou:=(SQLERRM='false' AND e IS NOT NULL);
  END;
  RETURN barrou;
END $$;

-- (5) Enviar: gate, saúde real, histórico real, limite, desligar ao fim
DO $$ DECLARE imp uuid; e jsonb; e2 jsonb; n int;
BEGIN
  imp:=pg_temp.baixar(60);
  PERFORM public.lead_reativo_importar_gravar(imp);
  PERFORM pg_temp.ok(NOT reativo_lote.executor_pronto(),'executor_pronto fechado com a chave desligada');
  UPDATE lead_aquecer_chips SET pausado_em=now();
  e:=public.lead_reativo_enviar(50);
  PERFORM pg_temp.ok(e->>'impedimento'='saude' AND NOT EXISTS(SELECT FROM reativo_lote.selo) AND (SELECT NOT ativo AND saude_ate IS NULL FROM reativo_lote.rodada),'todos os chips pausados: nao envia e nao grava validade');
  UPDATE lead_aquecer_chips SET pausado_em=NULL WHERE numero='11900000001';
  PERFORM pg_temp.ok(NOT reativo_lote.executor_pronto(),'executor_pronto continua fechado sem clique');
  PERFORM pg_temp.ok(pg_temp.err('select public.lead_reativo_enviar(51)')='22023' AND pg_temp.err('select public.lead_reativo_enviar(0)')='22023','quantidade acima de 50 ou zero e recusada');
  e:=public.lead_reativo_enviar(50);
  PERFORM pg_temp.ok(e->>'lote' IS NOT NULL AND (e->>'enviando')::int=50,'enviar sela 50 pelo caminho do lote');
  PERFORM pg_temp.ok((SELECT saude_ate>now()+interval '1 hour 50 minutes' AND saude_ate<=now()+interval '2 hours 1 minute'
    AND historico_ate=saude_ate AND liberado_por=uid(1) AND liberado_em IS NOT NULL AND ativo FROM reativo_lote.rodada),'validade de 2h gravada com quem clicou e quando');
  PERFORM pg_temp.ok(reativo_lote.executor_pronto(),'executor_pronto abre so apos o clique com canal modelo e chip ativo');
  e2:=public.lead_reativo_enviar(50);
  PERFORM pg_temp.ok(pg_temp.saida_com_prova_revogada(),'prova revogada depois da reserva barra a saida (lead_reativo_saida)');
  PERFORM pg_temp.ok((e2->>'renovado')::boolean AND (SELECT count(*) FROM reativo_lote.selo)=1 AND (SELECT count(*) FROM reativo_lote.membro)=50,'segundo clique nao duplica o lote em andamento');
  UPDATE reativo_lote.membro SET reserva=gen_random_uuid(),envio=gen_random_uuid(),saida=now(),provedor='p'||lead,aceite=now();
  PERFORM pg_temp.ok(NOT (SELECT ativo FROM reativo_lote.rodada),'ao terminar o lote a chave volta a desligado sozinha');
END $$;

-- (6) Acesso: sem login, anon, outra imobiliária, não titular. O papel é trocado só para a chamada; o registro do resultado vem depois.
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
DO $$ DECLARE z boolean:=true; f text; e text; a boolean; b boolean; c boolean;
BEGIN
  FOREACH f IN ARRAY ARRAY['select public.lead_reativo_enviar(5)','select public.lead_reativo_importar_iniciar(false)','select public.lead_reativo_importar_estado()','select public.lead_reativo_parar()'] LOOP
    PERFORM set_config('request.jwt.claims','',false);
    z:=z AND pg_temp.como('anon',f)='42501';
  END LOOP;
  PERFORM pg_temp.ok(z,'anon nao executa nenhuma RPC nova (42501)');
  z:=true;
  PERFORM login(1);
  FOREACH f IN ARRAY ARRAY['select public.lead_reativo_enviar(5)','select public.lead_reativo_importar_iniciar(false)'] LOOP
    z:=z AND pg_temp.como('service_role',f)='42501';
  END LOOP;
  PERFORM pg_temp.ok(z,'service_role nao executa as RPCs do navegador');
  PERFORM login(2);
  a:=pg_temp.como('authenticated','select public.lead_reativo_enviar(5)') IS NOT NULL
     AND pg_temp.como('authenticated','select public.lead_reativo_importar_iniciar(false)') IS NOT NULL
     AND pg_temp.como('authenticated','select public.lead_reativo_importar_estado()') IS NOT NULL;
  PERFORM pg_temp.ok(a,'usuario da mesma imobiliaria que nao e titular e negado');
  PERFORM login(1,-2);
  b:=pg_temp.como('authenticated','select public.lead_reativo_enviar(5)') IS NOT NULL
     AND pg_temp.como('authenticated','select public.lead_reativo_importar_gravar(gen_random_uuid())') IS NOT NULL;
  PERFORM pg_temp.ok(b,'outra imobiliaria e negada');
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','reativo_lote.enviar(uuid,integer)','execute') AND NOT has_function_privilege('authenticated','reativo_lote.importar_gravar(uuid,uuid)','execute')
    AND NOT has_table_privilege('authenticated','reativo_lote.baixa','select'),'funcoes e tabelas internas sem acesso de cliente');
  PERFORM pg_temp.ok((SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('reativo_lote.importacao'::regclass,'reativo_lote.baixa'::regclass,'reativo_lote.importacao_lead'::regclass,'reativo_lote.importacao_backup'::regclass)),'tabelas novas com RLS ligada');
  PERFORM login(1);
  c:=pg_temp.como('authenticated','select public.lead_reativo_importar_estado()') IS NULL
     AND pg_temp.como('authenticated','select public.lead_reativo_parar()') IS NULL;
  PERFORM pg_temp.ok(c,'titular le o estado e para o envio');
END $$;

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
