-- Um alvo de cada vez para distinguir ausência, zero e negativa.
DELETE FROM leads WHERE id<>pg_temp.id('lc1');
DELETE FROM crm_venda_temperaturas;
UPDATE leads SET atribuido_em=NULL,ultima_interacao_em=now(),proximo_contato_em=crm_hoje(),proximo_contato_motivo='Teste';
INSERT INTO lead_fila(organization_id,user_id,posicao) VALUES(pg_temp.id('a'),pg_temp.id('c1'),1);
INSERT INTO lead_eventos(organization_id,lead_id,tipo) SELECT organization_id,id,'criado' FROM leads;
INSERT INTO lead_avisos_corretor(organization_id,lead_id,user_id,evento,texto) SELECT organization_id,id,responsavel_id,'passagem','Teste' FROM leads;
INSERT INTO lead_conversas(organization_id,lead_id,canal,estado,passo) SELECT organization_id,id,'teste','ativa','interesse' FROM leads;
INSERT INTO lead_tarefas(organization_id,lead_id,titulo) SELECT organization_id,id,'Teste' FROM leads;
CREATE FUNCTION pg_temp.efeitos() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE f jsonb:='{}'; x text; j jsonb;
BEGIN
 FOR x IN SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND (relname='leads' OR relname LIKE 'lead\_%') LOOP
  EXECUTE format('SELECT jsonb_agg(t ORDER BY to_jsonb(t)) FROM public.%I t',x) INTO j;
  f:=f||jsonb_build_object(x,j);
 END LOOP; RETURN f;
END $$;
DO $$ DECLARE f jsonb:=pg_temp.efeitos(); t text; v int:=0; l uuid:=pg_temp.id('lc1'); q text; BEGIN
 PERFORM pg_temp.w('c1',l,null,0,null,0);
 PERFORM pg_temp.exigir(f=pg_temp.efeitos(),'nulo inicial');
 FOREACH t IN ARRAY ARRAY['frio','morno','quente',null,'quente'] LOOP
  PERFORM pg_temp.w('c1',l,t,v,null,v+1); v:=v+1;
  PERFORM pg_temp.exigir(f=pg_temp.efeitos(),'efeitos');
  PERFORM pg_temp.w('c1',l,t,v,null,v);
  PERFORM pg_temp.exigir(f=pg_temp.efeitos(),'repetição');
 END LOOP;
 PERFORM pg_temp.ok(v=5 AND (SELECT count(*)=1 FROM crm_venda_temperaturas),'S02');
 PERFORM pg_temp.ok(f=pg_temp.efeitos(),'S07');
 FOREACH q IN ARRAY ARRAY['null,''frio'',5,null','pg_temp.id(''lc1''),''ALTA'',5,null','pg_temp.id(''lc1''),'''',5,null',
   'pg_temp.id(''lc1''),''frio'',-1,null','pg_temp.id(''lc1''),''frio'',null,null','pg_temp.id(''lc1''),''frio'',5,''infinity'''] LOOP
   PERFORM pg_temp.negar('c1','SELECT crm_venda_temperatura_definir('||q||')','22023');
 END LOOP;
 FOREACH q IN ARRAY ARRAY['_lead=>pg_temp.id(''lc1''),_revisao=>5,_atribuido_em=>null',
   'pg_temp.id(''lc1''),null,5,null,_ator=>auth.uid()','pg_temp.id(''lc1''),null,5,null,_org=>current_org_id()'] LOOP
   PERFORM pg_temp.negar('c1','SELECT crm_venda_temperatura_definir('||q||')','42883');
 END LOOP;
 PERFORM pg_temp.negar('c1','SELECT crm_venda_temperatura_definir(pg_temp.id(''ausente''),null,0,null)');
 PERFORM pg_temp.negar('admin','SELECT crm_venda_quentes_por_corretor(null)','22023');
 PERFORM pg_temp.negar('admin','SELECT crm_venda_quentes_por_corretor(''locacao'')','22023');
 PERFORM pg_temp.ok(f=pg_temp.efeitos(),'S03');
 FOREACH q IN ARRAY ARRAY['0','3','4','6'] LOOP
  PERFORM pg_temp.negar('c1','SELECT crm_venda_temperatura_definir(pg_temp.id(''lc1''),''quente'','||q||',null)','40001');
 END LOOP;
 PERFORM pg_temp.negar('c1','SELECT crm_venda_temperatura_definir(pg_temp.id(''lc1''),null,5,now())','40001');
 PERFORM pg_temp.ok((SELECT revisao=5 AND temperatura='quente' FROM crm_venda_temperaturas),'S13');
END $$;
-- P/D do ator e G/D do administrador para o mesmo alvo isolado. G usa grupo inteiro.
CREATE FUNCTION pg_temp.alvo(k text,p boolean,w boolean,g boolean, venda boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j jsonb; l uuid:=pg_temp.id('lc1'); t crm_venda_temperaturas; d timestamptz; grupos jsonb;
BEGIN
 SELECT * INTO STRICT t FROM crm_venda_temperaturas WHERE lead_id=l;
 SELECT atribuido_em INTO STRICT d FROM leads WHERE id=l;
 grupos:=jsonb_build_array(pg_temp.grupo(k,1,0,0));
 PERFORM pg_temp.as_user(k); j:=crm_venda_quadro();
 PERFORM pg_temp.exigir(CASE WHEN p THEN j->>'total'='1' AND j#>'{itens,0}' @> jsonb_build_object('id',l,'pode_classificar',w,'revisao',t.revisao,'temperatura','quente')
  ELSE j->>'total'='0' AND j->'itens'='[]' END,'P alvo '||k);
 PERFORM pg_temp.exigir((SELECT count(lead_id) FROM crm_venda_temperaturas)=p::int,'D próprio'); RESET ROLE;
 PERFORM pg_temp.as_user('admin');
 PERFORM pg_temp.exigir(crm_venda_quentes_por_corretor('todos')=pg_temp.painel(CASE WHEN g THEN grupos ELSE '[]' END),'G todos '||k);
 PERFORM pg_temp.exigir(crm_venda_quentes_por_corretor('venda')=pg_temp.painel(CASE WHEN g AND venda THEN grupos ELSE '[]' END),'G venda');
 PERFORM pg_temp.exigir((SELECT count(lead_id) FROM crm_venda_temperaturas)=g::int,'D gestão'); RESET ROLE;
 IF w THEN PERFORM pg_temp.w(k,l,'quente',t.revisao,d,t.revisao);
 ELSE PERFORM pg_temp.negar(k,format('SELECT crm_venda_temperatura_definir(%L,null,%L,%L)',l,t.revisao,d)); END IF;
END $$;
DO $$ DECLARE l uuid:=pg_temp.id('lc1'); m uuid:=pg_temp.id('motivo'); u uuid:=pg_temp.id('c1'); x text; BEGIN
 UPDATE leads SET aceito_em=null;
 PERFORM pg_temp.alvo('c1',true,false,true);
 PERFORM pg_temp.as_user('c1'); PERFORM lead_aceitar(l); RESET ROLE;
 PERFORM pg_temp.alvo('c1',true,true,true);
 UPDATE leads SET responsavel_id=null; PERFORM pg_temp.alvo('c1',false,false,false);
 UPDATE leads SET no_banco_desde=now(); PERFORM pg_temp.alvo('c1',false,false,false);
 -- Estado histórico atribuído é impedido hoje. Isolar a exceção só para esta prova.
 BEGIN
  ALTER TABLE leads DROP CONSTRAINT leads_banco_sem_responsavel;
  UPDATE leads SET responsavel_id=u; PERFORM pg_temp.alvo('c1',true,false,false);
  RAISE SQLSTATE 'Z0001';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
 PERFORM pg_temp.exigir(EXISTS(SELECT FROM pg_constraint WHERE conrelid='leads'::regclass AND conname='leads_banco_sem_responsavel' AND convalidated),'check restaurado');
 UPDATE leads SET no_banco_desde=null,responsavel_id=u,etapa='ganho'; PERFORM pg_temp.alvo('c1',true,false,true);
 UPDATE leads SET etapa='perdido',motivo_perda_id=m; PERFORM pg_temp.alvo('c1',true,false,true);
 UPDATE leads SET etapa='novo',motivo_perda_id=null;
 PERFORM pg_temp.negar('c1',format('SELECT lead_mudar_etapa(%L,''perdido'',%L)',l,m),'22023');
 PERFORM pg_temp.as_user('c1'); PERFORM pg_temp.exigir(EXISTS(SELECT FROM lead_contatos(array[l])) AND EXISTS(SELECT id FROM leads WHERE etapa='novo'),'antes arquivo');
 PERFORM lead_arquivar(l,m); RESET ROLE; PERFORM pg_temp.alvo('c1',false,false,false);
 PERFORM pg_temp.as_user('c1'); PERFORM pg_temp.exigir(NOT EXISTS(SELECT FROM lead_contatos(array[l])),'contato arquivo'); RESET ROLE;
 PERFORM pg_temp.ok((SELECT arquivado_motivo_id=m AND arquivado_em IS NOT NULL FROM leads),'S04');
 PERFORM pg_temp.as_user('admin'); PERFORM lead_desarquivar(l); RESET ROLE;
 PERFORM pg_temp.alvo('c1',true,true,true);
 PERFORM pg_temp.ok((SELECT revisao=5 FROM crm_venda_temperaturas),'S09');
 FOREACH x IN ARRAY ARRAY['captacao','locacao'] LOOP
  UPDATE leads SET funil=x,portal_transacao='venda'; PERFORM pg_temp.alvo('c1',false,false,false);
  UPDATE leads SET funil='venda',portal_transacao='aluguel'; PERFORM pg_temp.alvo('c1',true,true,true,false);
 END LOOP;
 UPDATE leads SET portal_transacao=null; PERFORM pg_temp.ok((SELECT revisao=5 FROM crm_venda_temperaturas),'S05');
 UPDATE leads SET origem='outro',externo_id='c2s-reativ:teste',reativo_distribuido_em=null;
 PERFORM pg_temp.alvo('c1',false,false,false);
 UPDATE leads SET responsavel_id=pg_temp.id('ca');
 PERFORM pg_temp.as_user('ca'); PERFORM pg_temp.exigir(EXISTS(SELECT id FROM leads WHERE id=l) AND jsonb_array_length(lead_reativo_pagina())=1
  AND crm_venda_quentes_por_corretor('todos')=pg_temp.painel('[]'),'dono bruto'); RESET ROLE;
 PERFORM pg_temp.alvo('ca',false,false,false);
 UPDATE leads SET simulado=true; PERFORM pg_temp.alvo('ca',true,false,false);
 UPDATE leads SET reativo_distribuido_em=now(); PERFORM pg_temp.alvo('ca',true,true,true);
 UPDATE leads SET responsavel_id=u,simulado=false; PERFORM pg_temp.alvo('c1',true,true,true);
 PERFORM pg_temp.ok((SELECT revisao=5 FROM crm_venda_temperaturas),'S06');
 UPDATE leads SET responsavel_id=pg_temp.id('cg'),origem='manual',externo_id=null,sem_prazo=false,atribuido_em='2020-01-01T00:00Z';
 PERFORM pg_temp.alvo('cg',true,true,true);
 PERFORM pg_temp.as_user('cg'); PERFORM lead_atribuir(l,u);
 PERFORM pg_temp.exigir(EXISTS(SELECT id FROM leads WHERE id=l AND aceito_em IS NULL) AND crm_venda_quadro()->>'total'='0','ex-dono ainda líder'); RESET ROLE;
 PERFORM pg_temp.negar('cg',format('SELECT crm_venda_temperatura_definir(%L,null,5,now())',l));
 PERFORM pg_temp.alvo('c1',true,false,true);
 PERFORM pg_temp.as_user('c1'); PERFORM lead_aceitar(l); RESET ROLE; PERFORM pg_temp.alvo('c1',true,true,true);
 UPDATE leads SET sem_prazo=true;
 PERFORM pg_temp.as_user('admin'); PERFORM lead_atribuir(l,pg_temp.id('cg')); RESET ROLE;
 PERFORM pg_temp.alvo('cg',true,true,true);
 PERFORM pg_temp.negar('cg',format('SELECT crm_venda_temperatura_definir(%L,null,5,''2020-01-01T00:00Z'')',l),'40001');
 PERFORM pg_temp.ok((SELECT aceito_em IS NOT NULL AND prazo_aceite_ate IS NULL FROM leads),'S08');
 PERFORM pg_temp.w('cg',l,'frio',5,now(),6); PERFORM pg_temp.w('cg',l,'quente',6,now(),7);
 PERFORM pg_temp.as_user('admin'); PERFORM lead_atribuir(l,u); RESET ROLE;
 PERFORM pg_temp.alvo('c1',true,true,true);
 PERFORM pg_temp.as_user('c1'); PERFORM lead_arquivar(l,m); RESET ROLE; PERFORM pg_temp.alvo('c1',false,false,false);
 PERFORM pg_temp.as_user('admin'); PERFORM lead_desarquivar(l); RESET ROLE; PERFORM pg_temp.alvo('c1',true,true,true);
 PERFORM pg_temp.ok((SELECT revisao=7 FROM crm_venda_temperaturas),'S14');
END $$;
-- O contexto de plataforma sintetiza todos os papéis, mas não cria vínculo de corretor.
SET LOCAL session_replication_role=replica;
INSERT INTO auth.sessions(id,user_id) VALUES(pg_temp.id('pc'),pg_temp.id('gestor')),(pg_temp.id('como'),pg_temp.id('c1'));
INSERT INTO platform_admins(user_id) VALUES(pg_temp.id('gestor'));
INSERT INTO platform_org_context_sessions(actor_user_id,auth_session_id,organization_id,expires_at)
 VALUES(pg_temp.id('gestor'),pg_temp.id('pc'),pg_temp.id('a'),now()+interval '1 hour');
INSERT INTO operational_impersonation_sessions(actor_user_id,target_user_id,organization_id,auth_session_id,status,expires_at)
 VALUES(pg_temp.id('gestor'),pg_temp.id('c1'),pg_temp.id('a'),pg_temp.id('como'),'active',now()+interval '15 min');
UPDATE leads SET responsavel_id=pg_temp.id('gestor');
SET LOCAL session_replication_role=origin;
DO $$ DECLARE f jsonb:=pg_temp.marcas(); l uuid:=pg_temp.id('lc1'); BEGIN
 PERFORM pg_temp.as_user('gestor','pc');
 PERFORM pg_temp.exigir(has_role(auth.uid(),'corretor') AND current_setting('mt.ctx_pc')='1','plataforma ativa');
 PERFORM pg_temp.exigir(pg_temp.err('SELECT crm_venda_temperatura_definir(pg_temp.id(''lc1''),null,7,now())')='42501','W plataforma');
 RESET ROLE; PERFORM pg_temp.exigir(f=pg_temp.marcas(),'sem efeito');
 UPDATE leads SET responsavel_id=pg_temp.id('c1');
 PERFORM pg_temp.as_user('c1','como');
 PERFORM pg_temp.exigir(crm_venda_quadro()#>>'{itens,0,pode_classificar}'='false','Ver como');
 PERFORM pg_temp.exigir(pg_temp.err('SELECT crm_venda_temperatura_definir(pg_temp.id(''lc1''),null,7,now())')='42501','W Ver como'); RESET ROLE;
 PERFORM pg_temp.exigir(f=pg_temp.marcas(),'sem efeito');
 PERFORM pg_temp.negar('ca','SELECT * FROM crm_venda_privado.sessao(now())');
 PERFORM pg_temp.negar('c1','SELECT crm_venda_privado.simulado_liberado(pg_temp.id(''lc1''))');
 PERFORM pg_temp.negar('admin','SELECT lead_pega(pg_temp.id(''lc1''),pg_temp.id(''a''))');
 PERFORM pg_temp.exigir(pg_temp.err('UPDATE crm_venda_temperaturas SET organization_id=pg_temp.id(''b'')')='23503','FK');
 PERFORM pg_temp.ok(f=pg_temp.marcas() AND (SELECT relrowsecurity FROM pg_class WHERE oid='crm_venda_temperaturas'::regclass)
  AND (SELECT count(*)=3 AND bool_and(NOT has_function_privilege('anon',oid,'execute') AND NOT has_function_privilege('service_role',oid,'execute')
   AND position('SQLERRM' in upper(prosrc))=0 AND strpos(prosrc,'RAISE LOG')>0) FROM pg_proc
   WHERE pronamespace='public'::regnamespace AND proname IN ('crm_venda_quadro','crm_venda_quentes_por_corretor','crm_venda_temperatura_definir')),'S15');
END $$;
-- Massa §7. Relógio civil substituído só na transação desfeita do kit, nunca no produto.
DELETE FROM leads;
CREATE OR REPLACE FUNCTION public.crm_hoje() RETURNS date LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (current_setting('teste.instante')::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date
$$;
SET LOCAL teste.instante='2027-01-01T02:59:59Z';
INSERT INTO leads(id,organization_id,nome,telefone,origem,etapa,funil,responsavel_id,aceito_em,proximo_contato_em,proximo_contato_motivo,portal_temperatura)
 SELECT pg_temp.id('s'||i),pg_temp.id('a'),'Teste','1100000000',CASE WHEN i IN (3,5,8) THEN 'site' ELSE 'manual' END,
 etapa,'venda',pg_temp.id(CASE WHEN i<=6 THEN 'c1' ELSE 'c2' END),CASE WHEN i<>5 THEN now() END,crm_hoje()+dia,
 CASE WHEN dia IS NOT NULL THEN 'Teste' END,CASE WHEN i=8 THEN 'alta' END
 FROM (VALUES (1,'novo',-2),(2,'novo',0),(3,'visita_agendada',null),(4,'ganho',null),(5,'em_atendimento',null),
 (6,'proposta',-1),(7,'em_atendimento',0),(8,'proposta',-3)) x(i,etapa,dia);
INSERT INTO crm_venda_temperaturas SELECT pg_temp.id('s'||i),pg_temp.id('a'),CASE i WHEN 2 THEN 'frio' WHEN 6 THEN 'morno' ELSE 'quente' END,1
 FROM unnest('{1,2,3,4,6,7}'::int[]) i;
INSERT INTO lead_tarefas(organization_id,lead_id,titulo) SELECT pg_temp.id('a'),pg_temp.id('s2'),'Teste '||i FROM generate_series(1,3)i;
DO $$ DECLARE j jsonb; BEGIN
 PERFORM pg_temp.as_user('admin'); j:=crm_venda_quentes_por_corretor('todos'); RESET ROLE;
 PERFORM pg_temp.exigir(j=pg_temp.painel(jsonb_build_array(pg_temp.grupo('c1',3,1,1),pg_temp.grupo('c2',1,0,0))),'massa');
 UPDATE crm_venda_temperaturas SET temperatura='morno' WHERE lead_id=pg_temp.id('s7');
 PERFORM pg_temp.as_user('admin'); j:=crm_venda_quentes_por_corretor('todos'); RESET ROLE;
 PERFORM pg_temp.ok(j=pg_temp.painel(jsonb_build_array(pg_temp.grupo('c1',3,1,1),pg_temp.grupo('c2',0,0,0))),'S10');
 UPDATE crm_venda_temperaturas SET temperatura='quente' WHERE lead_id=pg_temp.id('s7');
 UPDATE leads SET proximo_contato_em=crm_hoje()+CASE WHEN id=pg_temp.id('s4') THEN -1 ELSE 1 END,proximo_contato_motivo='Teste'
 WHERE id IN (pg_temp.id('s4'),pg_temp.id('s5'));
 PERFORM pg_temp.as_user('admin'); j:=crm_venda_quentes_por_corretor('todos'); RESET ROLE;
 PERFORM pg_temp.exigir(j->>'hoje_sp'='2026-12-31' AND j=pg_temp.painel(jsonb_build_array(pg_temp.grupo('c1',3,1,1),pg_temp.grupo('c2',1,0,0))),'antes SP');
 SET LOCAL teste.instante='2027-01-01T03:00:00Z';
 PERFORM pg_temp.as_user('admin'); j:=crm_venda_quentes_por_corretor('todos'); RESET ROLE;
 PERFORM pg_temp.as_user('c1');
 PERFORM pg_temp.ok(j->>'hoje_sp'='2027-01-01' AND crm_venda_quadro()->>'hoje_sp'='2027-01-01'
  AND j=pg_temp.painel(jsonb_build_array(pg_temp.grupo('c1',3,1,1),pg_temp.grupo('c2',1,1,0))),'S12'); RESET ROLE;
END $$;
