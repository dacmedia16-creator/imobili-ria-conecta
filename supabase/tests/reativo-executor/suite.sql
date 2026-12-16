-- F2 · contrato do executor (migration 20270503120000). Kit: uma linha por rótulo; NULL nunca passa.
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
  UPDATE reativo_lote.rodada SET erro=null,conciliados=0;
$$;
CREATE FUNCTION pg_temp.selar(ids uuid[]) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE rev uuid; BEGIN
  PERFORM login(1); rev:=conferir(ids);
  IF rev IS NULL OR lead_reativo_lote_iniciar(rev)->>'lote' IS DISTINCT FROM rev::text THEN RAISE EXCEPTION 'selo'; END IF;
  RETURN rev;
END $$;
CREATE FUNCTION pg_temp.prep(ts timestamptz) RETURNS int LANGUAGE sql AS
  $$ SELECT count(*)::int FROM lead_aquecer_preparar_chips(array['11900000001'], ts) $$;
CREATE FUNCTION pg_temp.sp(dia date, h text) RETURNS timestamptz LANGUAGE sql AS
  $$ SELECT (dia + h::time) AT TIME ZONE 'America/Sao_Paulo' $$;

-- Matriz 20 × 5: o contrato do executor é interno (só service_role). Nenhum usuário, papel, titular,
-- plataforma, outra imobiliária ou visitante chama as RPCs nem lê/escreve as colunas novas.
DO $$ DECLARE
  atores text[]:=array['titular','admin','super_admin','gestor','team_leader','staff','juridico','financeiro','lancamento','fotografo','locacao','contratos','corretor_locacao','gestora','vistoria','corretor','outro_titular','plataforma','outra_org','anon'];
  a text; ca boolean; cb boolean; cc boolean; cd boolean; ce boolean;
BEGIN
  FOR i IN 1..20 LOOP
    a:=atores[i];
    IF i=18 THEN INSERT INTO platform_admins VALUES(uid(i)); END IF;
    PERFORM login(CASE WHEN i=19 THEN 1 ELSE i END, CASE WHEN i=19 THEN -2 ELSE -1 END);
    IF i=20 THEN PERFORM set_config('request.jwt.claims','{}',true); SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
    ca:=pg_temp.err('select lead_reativo_saida(gen_random_uuid())')='42501';
    cb:=pg_temp.err($q$select lead_reativo_conciliar(gen_random_uuid(),'aceito','x',now())$q$)='42501';
    cc:=pg_temp.err($q$select lead_reativo_preparo_falhou('57014')$q$)='42501';
    cd:=pg_temp.err('select reativo_lote.autorizar(gen_random_uuid())')='42501'
      AND pg_temp.err($q$select reativo_lote.conciliar(gen_random_uuid(),'sem_id',null,null)$q$)='42501'
      AND pg_temp.err($q$select reativo_lote.preparo_falhou('57014')$q$)='42501'
      AND pg_temp.err('select reativo_lote.barrado(null::leads)')='42501';
    ce:=pg_temp.err('select resposta,entrega from reativo_lote.membro')='42501'
      AND pg_temp.err('update reativo_lote.membro set resposta=null')='42501';
    RESET ROLE;
    -- Efeito ausente: nada registrado por quem foi negado.
    cc:=cc AND NOT EXISTS(SELECT FROM reativo_lote.rodada WHERE erro IS NOT NULL);
    ce:=ce AND NOT EXISTS(SELECT FROM reativo_lote.membro WHERE resposta IS NOT NULL);
    PERFORM pg_temp.ok(ca,a||' A'); PERFORM pg_temp.ok(cb,a||' B'); PERFORM pg_temp.ok(cc,a||' C');
    PERFORM pg_temp.ok(cd,a||' D'); PERFORM pg_temp.ok(ce,a||' E');
  END LOOP;
  DELETE FROM platform_admins;
END $$;

-- (1) Fila comum/antiga: não escolhe, não reserva e não abre a primeira da Reativação da Única;
--     lead comum, outra imobiliária e quem já respondeu seguem iguais.
DO $$ DECLARE z boolean; cv uuid; cvc uuid;
BEGIN
  PERFORM pg_temp.limpar();
  UPDATE lead_config SET ia_primeira_auto=true, ia_envio_modo='todos', ia_envio_desde=now()-interval '10 days';
  UPDATE leads SET created_at=now() WHERE id=uid(1001);
  INSERT INTO leads(id,organization_id,telefone,nome,origem,created_at) VALUES(uid(7001),uid(-1),'15920000001','Caio','portal',now()-interval '1 hour');
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado) VALUES(uid(-1),uid(1001),'ziontalk','ativa') RETURNING id INTO cv;
  INSERT INTO lead_conversas(organization_id,lead_id,canal,estado) VALUES(uid(-1),uid(7001),'ziontalk','ativa') RETURNING id INTO cvc;
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status,created_at)
    VALUES(uid(-1),cv,'ia','Oi','pendente',now()),(uid(-1),cvc,'ia','Oi','pendente',now());
  z:=(SELECT array_agg(lead_id)=array[uid(7001)] FROM lead_ia_primeira_auto_proximo())
    AND NOT EXISTS(SELECT FROM lead_ia_envio_reservar(uid(1001)))
    AND (SELECT count(*)=1 FROM lead_ia_envio_reservar(uid(7001)))
    AND (SELECT status='pendente' FROM lead_mensagens WHERE conversa_id=cv);
  CREATE TRIGGER lab_iniciar AFTER INSERT ON leads FOR EACH ROW EXECUTE FUNCTION lead_ia_iniciar();
  INSERT INTO lead_config(organization_id) VALUES(uid(-2));
  INSERT INTO leads(id,organization_id,telefone,nome,externo_id) VALUES(uid(7002),uid(-1),'15920000002','Duda','c2s-reativ:7002'),
    (uid(7004),uid(-2),'15920000004','Eva','c2s-reativ:7004');
  INSERT INTO leads(id,organization_id,telefone,nome,origem) VALUES(uid(7003),uid(-1),'15920000003','Fabi','portal');
  DROP TRIGGER lab_iniciar ON leads;
  z:=z AND NOT EXISTS(SELECT FROM lead_conversas WHERE lead_id=uid(7002))
    AND EXISTS(SELECT FROM lead_conversas WHERE lead_id=uid(7003)) AND EXISTS(SELECT FROM lead_conversas WHERE lead_id=uid(7004));
  -- Quem já escreveu continua com a conversa (respostas preservadas).
  INSERT INTO lead_mensagens(organization_id,conversa_id,autor,texto,status,created_at) VALUES(uid(-1),cv,'cliente','sim','recebida',now());
  z:=z AND NOT reativo_lote.barrado((SELECT l FROM leads l WHERE id=uid(1001)))
    AND (SELECT count(*)=1 FROM lead_ia_envio_reservar(uid(1001)));
  PERFORM pg_temp.ok(z,'legado sem primeira de reativacao');
  DELETE FROM lead_config WHERE organization_id=uid(-2);
  DELETE FROM leads WHERE id IN (uid(7001),uid(7002),uid(7003),uid(7004));
  UPDATE lead_config SET ia_primeira_auto=false, ia_envio_desde=null;
  UPDATE leads SET created_at=now()-interval '100 days' WHERE id=uid(1001);
END $$;

-- (2) As seis entradas legadas têm o filtro; só o executor (service_role) acessa o contrato novo.
SELECT pg_temp.ok((SELECT count(*)=6 FROM pg_proc WHERE proname IN ('lead_ia_iniciar','lead_ia_primeira_auto_proximo',
    'lead_ia_reengajar_reservar','lead_ia_toque15_elegivel','lead_ia_espera_preparar','lead_ia_envio_reservar')
    AND pronamespace='public'::regnamespace AND position('reativo_lote.barrado(' IN prosrc)>0)
  AND has_function_privilege('service_role','lead_reativo_saida(uuid)','execute')
  AND has_function_privilege('service_role','lead_reativo_conciliar(uuid,text,text,timestamptz)','execute')
  AND has_function_privilege('service_role','lead_reativo_preparo_falhou(text)','execute')
  AND NOT has_function_privilege('authenticated','lead_reativo_saida(uuid)','execute')
  AND NOT has_function_privilege('anon','lead_reativo_conciliar(uuid,text,text,timestamptz)','execute')
  AND NOT has_function_privilege('service_role','reativo_lote.autorizar(uuid)','execute'),'filtro nas seis entradas');

-- (3) Caminho positivo: lote selado, reserva do preparo real e autorização única antes do efeito.
DO $$ DECLARE e uuid; x jsonb; y jsonb;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1001)]);
  SELECT envio_id INTO e FROM lead_aquecer_preparar_chips(array['11900000001'],'2026-12-14 12:00-03');
  SET LOCAL ROLE service_role; x:=lead_reativo_saida(e); y:=lead_reativo_saida(e); RESET ROLE;
  PERFORM pg_temp.ok(x->>'exige'='true' AND x->>'ok'='true' AND x->>'org'=uid(-1)::text
    AND y->>'ok'='false' AND y->>'motivo' IS NOT NULL
    AND (SELECT saida IS NOT NULL AND bloqueio IS NULL AND envio=e FROM reativo_lote.membro)
    AND reativo_lote.consumo(uid(-1))=1,'saida unica autorizada');
END $$;

-- (4) Revalidação imediata: reabertura, evento, virada SP, histórico, recusa, base e chip pausado entre
--     a reserva e a saída → zero autorização, motivo registrado, sem substituto nem estorno.
DO $$ DECLARE e uuid; mudanca text; res text; z boolean:=true; n int:=0;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1002)]);
  SELECT envio_id INTO e FROM lead_aquecer_preparar_chips(array['11900000001'],'2026-12-14 12:00-03');
  FOREACH mudanca IN ARRAY ARRAY[
    'update reativo_lote.prova set arquivado=false',
    'update reativo_lote.prova set evento=gen_random_uuid()',
    $q$update reativo_lote.prova set data_arquivo=reativo_lote.inicio(now())-interval '1 microsecond'$q$,
    'update reativo_lote.prova set vigente_ate=now()',
    $q$insert into reativo_lote.historico select org,c2s,fone,now()-interval '2 years',gen_random_uuid(),true from reativo_lote.membro$q$,
    'insert into lead_ia_optouts select uid(-2),fone from reativo_lote.membro',
    'update reativo_lote.prova set revogada=true',
    'update lead_aquecer_chips set pausado_em=now()'] LOOP
    BEGIN
      EXECUTE mudanca;
      res:=(SELECT (x->>'ok')||'|'||coalesce(x->>'motivo','')||'|'||(SELECT count(*) FROM lead_aquecer)||'|'||reativo_lote.consumo(uid(-1))
            FROM lead_reativo_saida(e) x);
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE=res;
    EXCEPTION WHEN raise_exception THEN
      n:=n+1; z:=z AND SQLERRM ~ '^false\|[a-z_]+\|1\|1$' AND SQLERRM !~ '^false\|sem_lote';
    END;
  END LOOP;
  PERFORM pg_temp.ok(z AND n=8 AND (SELECT saida IS NULL FROM reativo_lote.membro)
    AND (lead_reativo_saida(e)->>'ok')='true','revalidacao antes da saida');
END $$;

-- (5) Sem prova não há transporte: envio desconhecido, primeira de Reativação fora do lote e trava fechada.
DO $$ DECLARE e uuid; f uuid; a uuid; x jsonb; y jsonb; w text;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1003)]);
  SELECT envio_id INTO e FROM lead_aquecer_preparar_chips(array['11900000001'],'2026-12-14 12:00-03');
  INSERT INTO lead_aquecer(organization_id,lead_id,estado,modo_real,chip_numero) VALUES(uid(-1),uid(1100),'enviando',true,'11900000002') RETURNING id INTO a;
  INSERT INTO lead_aquecer_envios(organization_id,aquecer_id,tipo,texto,modo_real,chip_numero) VALUES(uid(-1),a,'primeira','Oi',true,'11900000002') RETURNING id INTO f;
  SET LOCAL ROLE service_role; x:=lead_reativo_saida(gen_random_uuid()); y:=lead_reativo_saida(f); RESET ROLE;
  BEGIN
    CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $f$SELECT false$f$;
    w:=(SELECT (z->>'exige')||(z->>'ok') FROM lead_reativo_saida(e) z);
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE=w;
  EXCEPTION WHEN raise_exception THEN w:=SQLERRM; END;
  PERFORM pg_temp.ok(x->>'exige'='true' AND x->>'ok'='false' AND x->>'motivo'='sem_lote'
    AND y->>'exige'='true' AND y->>'ok'='false' AND w='truefalse'
    AND (SELECT saida IS NULL FROM reativo_lote.membro WHERE envio=e),'sem prova sem transporte');
END $$;

-- (6) Lembrete do lote, lead comum da Única e outra imobiliária não dependem da autorização.
DO $$ DECLARE lem uuid; com uuid; out uuid; a uuid; z boolean;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1004)]);
  PERFORM lead_aquecer_preparar_chips(array['11900000001'],'2026-12-14 12:00-03');
  INSERT INTO lead_aquecer_envios(organization_id,aquecer_id,tipo,texto,modo_real,chip_numero)
    SELECT uid(-1),reserva,'lembrete','Oi',true,'11900000001' FROM reativo_lote.membro RETURNING id INTO lem;
  INSERT INTO leads(id,organization_id,telefone,nome,origem) VALUES(uid(7101),uid(-1),'15920000101','Gil','portal');
  INSERT INTO leads(id,organization_id,telefone,nome,externo_id) VALUES(uid(7102),uid(-2),'15920000102','Hugo','c2s-reativ:7102');
  INSERT INTO lead_aquecer(organization_id,lead_id,estado,modo_real) VALUES(uid(-1),uid(7101),'enviando',true) RETURNING id INTO a;
  INSERT INTO lead_aquecer_envios(organization_id,aquecer_id,tipo,texto,modo_real) VALUES(uid(-1),a,'primeira','Oi',true) RETURNING id INTO com;
  INSERT INTO lead_aquecer(organization_id,lead_id,estado,modo_real) VALUES(uid(-2),uid(7102),'enviando',true) RETURNING id INTO a;
  INSERT INTO lead_aquecer_envios(organization_id,aquecer_id,tipo,texto,modo_real) VALUES(uid(-2),a,'primeira','Oi',true) RETURNING id INTO out;
  z:=(SELECT bool_and(x->>'exige'='false') FROM (SELECT lead_reativo_saida(v) x FROM unnest(array[lem,com,out]) v) q)
    AND (SELECT saida IS NULL FROM reativo_lote.membro);
  PERFORM pg_temp.ok(z,'comum lembrete e outra imobiliaria');
  DELETE FROM lead_aquecer_envios; DELETE FROM lead_aquecer; DELETE FROM leads WHERE id IN (uid(7101),uid(7102));
END $$;

-- (7) Conciliação: 201 sem ID mantém comprometido; aceite só com ID e hora; entrega só do mesmo ID;
--     recusa após reserva não estorna; nunca rebaixa; sem saída não concilia; nunca reenvia.
-- Cada passo com efeito é uma instrução própria (a ordem de um AND não é garantida no PostgreSQL).
DO $$ DECLARE e uuid; f uuid; z boolean:=true; v text[]:='{}';
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1005),uid(1006)]);
  SELECT envio_id INTO e FROM lead_aquecer_preparar_chips(array['11900000001'],'2026-12-14 12:00-03');
  SELECT envio_id INTO f FROM lead_aquecer_preparar_chips(array['11900000002'],'2026-12-14 12:00-03');
  v:=v||(lead_reativo_conciliar(e,'sem_id')->>'resultado');
  v:=v||(lead_reativo_saida(e)->>'ok');
  v:=v||(lead_reativo_saida(f)->>'ok');
  v:=v||(lead_reativo_conciliar(e,'sem_id')->>'resultado');
  z:=(SELECT resposta='sem_id' AND aceite IS NULL AND provedor IS NULL FROM reativo_lote.membro WHERE envio=e);
  v:=v||(lead_reativo_conciliar(e,'aceito','prov-1',clock_timestamp())->>'resultado');
  v:=v||(lead_reativo_conciliar(e,'aceito','prov-2',clock_timestamp())->>'resultado');
  v:=v||(lead_reativo_conciliar(e,'entregue','prov-9',clock_timestamp()+interval '1 second')->>'resultado');
  v:=v||(lead_reativo_conciliar(e,'entregue','prov-1',clock_timestamp()+interval '1 second')->>'resultado');
  v:=v||(lead_reativo_conciliar(e,'recusado')->>'resultado');
  v:=v||pg_temp.err($q$select lead_reativo_conciliar(gen_random_uuid(),'aceito',null,null)$q$);
  v:=v||pg_temp.err($q$select lead_reativo_conciliar(gen_random_uuid(),'enviada')$q$);
  v:=v||(lead_reativo_conciliar(gen_random_uuid(),'sem_id')->>'resultado');
  v:=v||(lead_reativo_conciliar(f,'recusado')->>'resultado');
  v:=v||(lead_reativo_conciliar(f,'incerto')->>'resultado');
  z:=z AND v=array['sem_saida','true','true','ok','ok','divergente','divergente','ok','mantido','22023','22023','sem_lote','ok','ok'];
  PERFORM pg_temp.ok(z AND (SELECT resposta='entregue' AND provedor='prov-1' AND entrega>=aceite FROM reativo_lote.membro WHERE envio=e)
    AND (SELECT resposta='incerto' AND reserva IS NOT NULL FROM reativo_lote.membro WHERE envio=f)
    AND reativo_lote.consumo(uid(-1))=2 AND (lead_reativo_saida(f)->>'ok')='false'
    AND (SELECT count(*)=2 FROM lead_aquecer_envios),'conciliacao do provedor');
END $$;

-- (8) Falha de preparo (inclusive 57014) em transação própria: registra o impedimento, sem débito, sem reabrir.
DO $$ DECLARE z boolean; antes int;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1007)]);
  antes:=reativo_lote.consumo(uid(-1));
  SET LOCAL ROLE service_role;
  z:=lead_reativo_preparo_falhou('57014',array['11900000001'])=1 AND lead_reativo_preparo_falhou('preparo',array['11900000001'])=0;
  RESET ROLE;
  z:=z AND (SELECT erro='57014' FROM reativo_lote.rodada) AND lead_reativo_preparo_falhou('57014')=0 AND reativo_lote.impedimento(uid(-1),now())='preparo'
    AND pg_temp.err($q$select lead_reativo_preparo_falhou('99999')$q$)='22023'
    AND pg_temp.prep('2026-12-14 12:00-03')=0 AND reativo_lote.consumo(uid(-1))=antes AND antes=0
    AND NOT EXISTS(SELECT FROM lead_aquecer);
  PERFORM pg_temp.ok(z,'preparo 57014 sem debito');
  UPDATE reativo_lote.rodada SET erro=null;
END $$;

-- (9) Janela seg–sáb 09:00–18:59 SP e intervalo de 5–9 min por chip, no preparo real.
DO $$ DECLARE d date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date; z boolean; p timestamptz; v int[]:='{}';
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1008),uid(1009)]);
  v:=v||pg_temp.prep(pg_temp.sp(d,'08:59'));
  v:=v||pg_temp.prep(pg_temp.sp(d,'19:00'));
  v:=v||pg_temp.prep('2026-12-13 12:00-03'); -- domingo
  v:=v||pg_temp.prep(pg_temp.sp(d,'09:00'));
  SELECT proximo_em INTO p FROM lead_aquecer_chips WHERE numero='11900000001';
  z:=p BETWEEN now()+interval '300 seconds' AND now()+interval '540 seconds';
  v:=v||pg_temp.prep(pg_temp.sp(d,'18:59')); -- dentro da janela, mas no intervalo do chip
  UPDATE lead_aquecer_chips SET proximo_em=null; UPDATE lead_aquecer_envios SET created_at=now()-interval '10 minutes';
  v:=v||pg_temp.prep(pg_temp.sp(d,'18:59'));
  PERFORM pg_temp.ok(z AND v=array[0,0,0,1,0,1] AND reativo_lote.consumo(uid(-1))=2,'janela e intervalo');
END $$;

-- (10) Até 15 por chip/dia contando o lembrete único: com 14, o lembrete de 2h ganha da primeira;
--      antes de 2h, com resposta ou com chip pausado não sai lembrete; no teto não sai mais nada.
DO $$ DECLARE d date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date; z boolean; w text; n int;
BEGIN
  PERFORM pg_temp.limpar(); PERFORM pg_temp.selar(array[uid(1010),uid(1011)]);
  UPDATE lead_aquecer_chips SET rampa_desde=d-30;
  z:=pg_temp.prep(pg_temp.sp(d,'10:00'))=1;
  -- (sequencial: cada passo com efeito é uma instrução)
  UPDATE lead_aquecer SET estado='enviado', enviado_em=now()-interval '121 minutes';
  UPDATE lead_aquecer_envios SET status='enviada', created_at=now()-interval '6 minutes';
  INSERT INTO lead_aquecer_envios(organization_id,tipo,texto,modo_real,chip_numero,status,created_at)
    SELECT uid(-1),'primeira','Oi',true,'11900000001','enviada',now()-interval '10 minutes' FROM generate_series(1,13);
  UPDATE lead_aquecer_chips SET proximo_em=null;
  FOREACH w IN ARRAY ARRAY[$q$update lead_aquecer set enviado_em=now()-interval '119 minutes'$q$,
    'update lead_aquecer set respondeu_em=now()', 'update lead_aquecer_chips set pausado_em=now()'] LOOP
    BEGIN
      -- Sem lembrete elegível, o slot 15 vai para a primeira do outro membro (ou nada com chip pausado).
      EXECUTE w; n:=pg_temp.prep(pg_temp.sp(d,'10:30'));
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE=(SELECT count(*) FROM lead_aquecer_envios WHERE tipo='lembrete')::text;
    EXCEPTION WHEN raise_exception THEN z:=z AND SQLERRM='0'; END;
  END LOOP;
  n:=pg_temp.prep(pg_temp.sp(d,'10:30'));
  z:=z AND n=1 AND (SELECT count(*)=1 FROM lead_aquecer_envios WHERE tipo='lembrete' AND chip_numero='11900000001');
  UPDATE lead_aquecer_chips SET proximo_em=null; UPDATE lead_aquecer_envios SET created_at=now()-interval '6 minutes' WHERE tipo='lembrete';
  n:=pg_temp.prep(pg_temp.sp(d,'11:00'));
  PERFORM pg_temp.ok(z AND n=0 AND (SELECT count(*)=15 FROM lead_aquecer_envios)
    AND (SELECT count(*)=1 FROM reativo_lote.membro WHERE envio IS NULL AND bloqueio IS NULL),'lembrete de 2h no teto de 15');
END $$;

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
