-- F3a · banco da Reativação (migration 20270506120000). Kit: uma linha por rótulo; NULL nunca passa.
-- Só booleanos e contagens; nenhum nome, telefone ou texto sai daqui. Tudo na transação desfeita do runner.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.limpar() RETURNS void LANGUAGE sql AS $$
  DELETE FROM reativo_lote.membro; DELETE FROM reativo_lote.selo; DELETE FROM reativo_lote.revisao;
  DELETE FROM reativo_lote.historico; DELETE FROM lead_aquecer_envios; DELETE FROM lead_aquecer;
  DELETE FROM lead_mensagens; DELETE FROM lead_conversas; DELETE FROM lead_ia_optouts;
  UPDATE lead_aquecer_chips SET proximo_em=null,pausado_em=null,rampa_desde=null;
  UPDATE reativo_lote.rodada SET erro=null,conciliados=0,ativo=true;
$$;
CREATE FUNCTION pg_temp.selar(ids uuid[]) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE rev uuid; BEGIN
  PERFORM login(1); rev:=conferir(ids);
  IF rev IS NULL OR lead_reativo_lote_iniciar(rev)->>'lote' IS DISTINCT FROM rev::text THEN RAISE EXCEPTION 'selo'; END IF;
  RETURN rev;
END $$;

-- (1) Chave por imobiliária: nasce desligada; a migration não liga nenhuma (ativar.sql liga só dentro desta transação).
SELECT pg_temp.ok((SELECT pg_get_expr(d.adbin,d.adrelid)='false' FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
   WHERE d.adrelid='reativo_lote.rodada'::regclass AND a.attname='ativo'),
  'chave nasce desligada');

-- (2) Chave desligada: impedimento específico em impedimento(), previa e iniciar; outra imobiliária não muda.
DO $$ DECLARE a text; b text; antes text; depois text; z boolean;
BEGIN
  PERFORM pg_temp.limpar();
  antes:=coalesce(reativo_lote.impedimento(uid(-2),now()),'-');
  UPDATE reativo_lote.rodada SET ativo=false WHERE org=uid(-1);
  a:=reativo_lote.impedimento(uid(-1),now());
  PERFORM login(1);
  b:=lead_reativo_lote_previa(array[uid(1001)])->>'impedimento';
  depois:=coalesce(reativo_lote.impedimento(uid(-2),now()),'-');
  z:=a='desligado' AND b='desligado' AND antes=depois;
  PERFORM pg_temp.ok(z,'chave desligada da impedimento especifico');
  PERFORM pg_temp.ok(pg_temp.err($q$select pg_temp.selar(array[uid(1001)])$q$) IS NOT NULL
    AND NOT EXISTS(SELECT FROM reativo_lote.selo) AND NOT EXISTS(SELECT FROM reativo_lote.membro),'chave desligada nao sela nem inicia');
  UPDATE reativo_lote.rodada SET ativo=true WHERE org=uid(-1);
  PERFORM pg_temp.ok(reativo_lote.impedimento(uid(-1),now()) IS DISTINCT FROM 'desligado','chave ligada nao impede');
END $$;

-- (3) barrado(): só a 1ª abordagem. Nunca abordado segue barrado; quem já recebeu a 1ª (fila antiga) fica livre.
DO $$ DECLARE l public.leads; c uuid;
BEGIN
  PERFORM pg_temp.limpar();
  SELECT * INTO l FROM leads WHERE id=uid(1001);
  PERFORM pg_temp.ok(reativo_lote.barrado(l) AND NOT reativo_lote.recebeu_primeira(l),'nunca abordado segue barrado');
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado,primeira_enviada_em) VALUES(uid(-1),uid(1001),'ziontalk','ativa',now()-interval '30 hours') RETURNING id INTO c;
  PERFORM pg_temp.ok(NOT reativo_lote.barrado(l) AND reativo_lote.recebeu_primeira(l),'1a pela fila antiga sem resposta liberada');
  DELETE FROM lead_conversas WHERE id=c;
  SELECT * INTO l FROM leads WHERE id=uid(1002);
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado) VALUES(uid(-1),uid(1002),'ziontalk','ativa') RETURNING id INTO c;
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status,created_at) VALUES(uid(-1),c,'ia','Oi','enviada',now()-interval '30 hours');
  PERFORM pg_temp.ok(NOT reativo_lote.barrado(l),'1a enviada pela fila antiga por mensagem liberada');
  SELECT * INTO l FROM leads WHERE id=uid(1003);
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado) VALUES(uid(-1),uid(1003),'ziontalk','ativa') RETURNING id INTO c;
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status) VALUES(uid(-1),c,'ia','Oi','pendente');
  PERFORM pg_temp.ok(reativo_lote.barrado(l),'so pendente nao conta como enviada');
END $$;

-- (4) Fila comum: quem nunca recebeu a 1ª continua sem reserva; quem já recebeu volta a ter o acompanhamento.
DO $$ DECLARE c1 uuid; c2 uuid; n1 int; n2 int;
BEGIN
  PERFORM pg_temp.limpar();
  UPDATE lead_config SET ia_primeira_auto=true, ia_envio_allowlist=public.lead_ia_contatos('15910001001',NULL)||public.lead_ia_contatos('15910001002',NULL);
  UPDATE leads SET created_at=now() WHERE id IN (uid(1001),uid(1002));
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado) VALUES(uid(-1),uid(1001),'ziontalk','ativa') RETURNING id INTO c1;
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status) VALUES(uid(-1),c1,'ia','Oi','pendente');
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado,primeira_enviada_em) VALUES(uid(-1),uid(1002),'ziontalk','ativa',now()-interval '30 hours') RETURNING id INTO c2;
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status) VALUES(uid(-1),c2,'ia','Oi','pendente');
  SELECT count(*) INTO n1 FROM public.lead_ia_envio_reservar(uid(1001));
  SELECT count(*) INTO n2 FROM public.lead_ia_envio_reservar(uid(1002));
  PERFORM pg_temp.ok(n1=0,'fila comum segue barrada para quem nunca recebeu a 1a');
  PERFORM pg_temp.ok(n2=1,'fila comum libera o envio de quem ja recebeu a 1a');
END $$;

-- (5) Erro de preparo só na imobiliária provada pelos chips; outra imobiliária ou prova ausente não trava a Única.
DO $$ DECLARE n int; z boolean;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1007)]);
  INSERT INTO lead_aquecer_chips(organization_id,numero) VALUES(uid(-2),'11900000004') ON CONFLICT DO NOTHING;
  SET LOCAL ROLE service_role;
  z:=lead_reativo_preparo_falhou('57014',array['11900000004'])=0
     AND lead_reativo_preparo_falhou('57014',NULL)=0
     AND lead_reativo_preparo_falhou('57014',array[]::text[])=0
     AND lead_reativo_preparo_falhou('57014',array['11900000001','11900000004'])=0
     AND lead_reativo_preparo_falhou('57014')=0;
  RESET ROLE;
  PERFORM pg_temp.ok(z AND (SELECT erro IS NULL FROM reativo_lote.rodada WHERE org=uid(-1)),'57014 de outra imobiliaria nao grava erro na Unica');
  SET LOCAL ROLE service_role;
  n:=lead_reativo_preparo_falhou('57014',array['11900000001']);
  RESET ROLE;
  PERFORM pg_temp.ok(n=1 AND (SELECT erro='57014' FROM reativo_lote.rodada WHERE org=uid(-1)),'57014 da propria imobiliaria grava o erro');
END $$;

-- (6) Preparo saudável e limpar_erro: limpam só o erro, nunca outro motivo de bloqueio; só service_role.
DO $$ DECLARE z boolean; n int; v text;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1007)]);
  INSERT INTO lead_aquecer_chips(organization_id,numero) VALUES(uid(-2),'11900000004') ON CONFLICT DO NOTHING;
  UPDATE reativo_lote.rodada SET erro='57014' WHERE org=uid(-1);
  SET LOCAL ROLE service_role;
  n:=lead_reativo_preparo_ok(array['11900000004']);
  RESET ROLE;
  PERFORM pg_temp.ok(n=0 AND (SELECT erro='57014' FROM reativo_lote.rodada WHERE org=uid(-1)),'preparo ok de outra imobiliaria nao limpa');
  SET LOCAL ROLE service_role;
  n:=lead_reativo_preparo_ok(array['11900000001']);
  RESET ROLE;
  PERFORM pg_temp.ok(n=1 AND (SELECT erro IS NULL FROM reativo_lote.rodada WHERE org=uid(-1)),'preparo ok limpa o erro da propria imobiliaria');
  UPDATE reativo_lote.rodada SET erro='preparo' WHERE org=uid(-1);
  SET LOCAL ROLE service_role; v:=lead_reativo_limpar_erro(uid(-1)); RESET ROLE;
  PERFORM pg_temp.ok(v='limpo' AND (SELECT erro IS NULL FROM reativo_lote.rodada WHERE org=uid(-1)),'limpar_erro destrava a mao');
  SET LOCAL ROLE service_role; v:=lead_reativo_limpar_erro(uid(-1)); RESET ROLE;
  PERFORM pg_temp.ok(v='sem_erro','limpar_erro sem erro nao faz nada');
  SET LOCAL ROLE service_role; v:=lead_reativo_limpar_erro(uid(-2)); RESET ROLE;
  PERFORM pg_temp.ok(v='sem_rodada','limpar_erro de org sem rodada nao inventa');
  UPDATE reativo_lote.rodada SET erro='57014', ativo=false WHERE org=uid(-1);
  SET LOCAL ROLE service_role; v:=lead_reativo_limpar_erro(uid(-1)); RESET ROLE;
  PERFORM pg_temp.ok(v='mantido_desligado' AND (SELECT erro='57014' FROM reativo_lote.rodada WHERE org=uid(-1)),'limpar_erro nao limpa com outro motivo de bloqueio');
  UPDATE reativo_lote.rodada SET ativo=true, erro=null WHERE org=uid(-1);
END $$;

-- (7) Só service_role chama as RPCs novas.
DO $$ DECLARE papeis text[]:=array['authenticated','anon']; p text; z boolean:=true;
BEGIN
  PERFORM pg_temp.limpar();
  FOREACH p IN ARRAY papeis LOOP
    EXECUTE format('SET LOCAL ROLE %I',p);
    z:=z AND pg_temp.err($q$select lead_reativo_limpar_erro(uid(-1))$q$)='42501'
         AND pg_temp.err($q$select lead_reativo_preparo_ok(array['11900000001'])$q$)='42501'
         AND pg_temp.err($q$select lead_reativo_preparo_falhou('57014',array['11900000001'])$q$)='42501'
         AND pg_temp.err($q$select reativo_lote.limpar_erro(uid(-1),'x')$q$)='42501'
         AND pg_temp.err($q$select reativo_lote.preparo_ok(array['11900000001'])$q$)='42501';
    RESET ROLE;
  END LOOP;
  PERFORM pg_temp.ok(z AND (SELECT erro IS NULL FROM reativo_lote.rodada WHERE org=uid(-1)),'limpar_erro e preparo negados a authenticated e anon');
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','reativo_lote.limpar_erro(uuid,text)','execute') AND NOT has_function_privilege('anon','reativo_lote.preparo_ok(text[])','execute'),'funcoes internas sem acesso de cliente');
END $$;

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
