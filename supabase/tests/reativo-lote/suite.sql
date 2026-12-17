-- Kit: uma linha por célula, NULL nunca passa. Tudo sob a transação do runner.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.sem_efeito() RETURNS boolean LANGUAGE sql AS $$
  SELECT NOT EXISTS(SELECT FROM lead_aquecer) AND NOT EXISTS(SELECT FROM lead_aquecer_envios)
   AND NOT EXISTS(SELECT FROM lead_conversas) AND NOT EXISTS(SELECT FROM lead_mensagens)
   AND NOT EXISTS(SELECT FROM reativo_lote.selo) AND NOT EXISTS(SELECT FROM reativo_lote.membro)
$$;
CREATE FUNCTION pg_temp.negativas(rev uuid) RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN
  RETURN pg_temp.err('select lead_reativo_lote_previa(array[]::uuid[])')='42501'
    AND pg_temp.err('select lead_reativo_lote_previa(array[uid(1001)])')='42501'
    AND pg_temp.err(format('select lead_reativo_lote_iniciar(%L)',rev))='42501'
    AND pg_temp.err('select lead_reativo_lote_estado()')='42501';
END $$;
DO $$ DECLARE
  atores text[]:=array['titular','admin','super_admin','gestor','team_leader','staff','juridico','financeiro','lancamento','fotografo','locacao','contratos','corretor_locacao','gestora','vistoria','corretor','outro_titular','plataforma','outra_org','anon'];
  a text; t text; op text; b boolean; c boolean; d boolean; e boolean; ver boolean; x jsonb; rev uuid; alvo uuid:=uid(1001);
BEGIN
  PERFORM login(1); rev:=conferir(array[alvo]);
  IF rev IS NULL THEN RAISE EXCEPTION 'controle positivo ausente'; END IF;
  FOR i IN REVERSE 20..1 LOOP
    a:=atores[i];
    INSERT INTO user_roles VALUES(uid(i),CASE WHEN i BETWEEN 12 AND 15 THEN 'locacao' WHEN i IN (1,17,18) THEN 'super_admin' ELSE a END,uid(-1));
    IF i BETWEEN 12 AND 15 THEN INSERT INTO locacao_papeis VALUES(uid(i),a,uid(-1)); END IF;
    IF i=18 THEN INSERT INTO platform_admins VALUES(uid(i)); END IF;
    IF i=17 THEN UPDATE lead_config SET reativo_dono_id=uid(i); END IF;
    PERFORM login(CASE WHEN i=19 THEN 1 ELSE i END,CASE WHEN i=19 THEN -2 ELSE -1 END);
    IF i=20 THEN PERFORM set_config('request.jwt.claims','{}',true); SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
    e:=true;
    FOREACH t IN ARRAY ARRAY['rodada','coorte','prova','historico','canal','modelo','revisao','selo','membro'] LOOP
      FOREACH op IN ARRAY ARRAY['select * from %s','insert into %s default values','delete from %s','update %s set org=null'] LOOP
        e:=e AND pg_temp.err(format(op,'reativo_lote.'||t))='42501';
      END LOOP;
    END LOOP;
    e:=e AND pg_temp.err('select reativo_lote.saida(gen_random_uuid())')='42501'
      AND pg_temp.err('select reativo_lote.candidatos(uid(-1))')='42501';
    IF i<>1 THEN
      ver:=pg_temp.err('select lead_reativo_lote_previa(array[]::uuid[])')='42501';
      b:=pg_temp.err('select lead_reativo_lote_previa(array[uid(1001)])')='42501';
      c:=pg_temp.err(format('select lead_reativo_lote_iniciar(%L)',rev))='42501';
      d:=pg_temp.err('select lead_reativo_lote_estado()')='42501';
      RESET ROLE;
      IF i=17 THEN UPDATE lead_config SET reativo_dono_id=uid(1); END IF;
      IF i=18 THEN
        INSERT INTO operational_impersonation_sessions VALUES(uid(101)); PERFORM login(1);
        SET LOCAL ROLE authenticated; IF pg_temp.negativas(rev) IS NOT TRUE THEN RAISE EXCEPTION 'ver como'; END IF; RESET ROLE;
        DELETE FROM operational_impersonation_sessions;
        INSERT INTO platform_org_context_sessions VALUES(uid(101),null);
        SET LOCAL ROLE authenticated; IF pg_temp.negativas(rev) IS NOT TRUE THEN RAISE EXCEPTION 'plataforma'; END IF; RESET ROLE;
        DELETE FROM platform_org_context_sessions;
      END IF;
      IF NOT pg_temp.sem_efeito() OR (SELECT count(*) FROM reativo_lote.revisao)<>1 THEN RAISE EXCEPTION 'efeito indevido'; END IF;
    ELSE
      x:=lead_reativo_lote_previa('{}');
      ver:=jsonb_array_length(x->'opcoes')=300 AND x->>'saldo'='50' AND x->'exclusoes'='{}' AND x->'selecionados'='[]'
       AND x#>>'{opcoes,0,nome}'='Ana Teste 1001' AND x#>>'{opcoes,0,data_arquivo}' IS NOT NULL
       AND NOT (x#>'{opcoes,0}') ?| ARRAY['telefone','c2s','documento'];
      x:=lead_reativo_lote_previa(array[alvo]); RESET ROLE;
      b:=jsonb_array_length(x->'selecionados')=1 AND x#>>'{selecionados,0,id}'=alvo::text
        AND x#>>'{selecionados,0,primeira}'=lead_aquecer_texto('primeira_reativacao','Ana',null,'Victoria','Imobiliária Teste',alvo::text)
        AND x#>>'{selecionados,0,lembrete}'=lead_aquecer_texto('lembrete_reativacao','Ana',null,'Victoria','Imobiliária Teste',alvo::text||':l') AND x->>'revisao' IS NOT NULL;
      SET LOCAL ROLE authenticated;
      e:=e AND pg_temp.err('select lead_reativo_lote_previa(array[uid(1001),uid(1301)])')='42501'
        AND pg_temp.err('select lead_reativo_lote_iniciar(gen_random_uuid())')='42501';
      x:=lead_reativo_lote_iniciar(rev); RESET ROLE;
      c:=x->>'lote'=rev::text AND (SELECT array_agg(lead)=array[alvo] FROM reativo_lote.membro);
      SET LOCAL ROLE authenticated; x:=lead_reativo_lote_estado(); RESET ROLE;
      d:=x->>'lote'=rev::text AND x->>'total'='1' AND x->>'comprometidos'='0' AND x->>'restantes'='1'
         AND x->>'aceitos'='0' AND jsonb_array_length(x->'chips')=3 AND x#>>'{chips,0,limite}'='5' AND x::text NOT LIKE '%11900000001%';
    END IF;
    PERFORM pg_temp.ok(ver,a||' A'); PERFORM pg_temp.ok(b,a||' B'); PERFORM pg_temp.ok(c,a||' C');
    PERFORM pg_temp.ok(d,a||' D'); PERFORM pg_temp.ok(e,a||' E');
  END LOOP;
  DELETE FROM reativo_lote.membro; DELETE FROM reativo_lote.selo;
  UPDATE profiles SET ativo=false WHERE id=uid(1);
  SET LOCAL ROLE authenticated; IF pg_temp.negativas(rev) IS NOT TRUE THEN RAISE EXCEPTION 'inativo'; END IF; RESET ROLE;
  UPDATE profiles SET ativo=true; UPDATE organization_modules SET enabled=false;
  SET LOCAL ROLE authenticated; IF pg_temp.negativas(rev) IS NOT TRUE THEN RAISE EXCEPTION 'módulo'; END IF; RESET ROLE;
  UPDATE organization_modules SET enabled=true;
END $$;

DO $$ DECLARE o uuid:=uid(-1); a uuid:=uid(1001); b uuid:=uid(1002); rev uuid; x jsonb; z boolean; n int; item record;
BEGIN
  PERFORM login(1);
  UPDATE reativo_lote.prova SET data_arquivo=reativo_lote.inicio(now()) WHERE lead=a;
  UPDATE reativo_lote.prova SET data_arquivo=now() WHERE lead=b;
  UPDATE reativo_lote.prova SET data_arquivo=reativo_lote.inicio(now())-interval '1 microsecond' WHERE lead=uid(1003);
  UPDATE leads SET created_at=now()-interval '31 days' WHERE id=uid(1003);
  UPDATE reativo_lote.prova SET data_arquivo=now()+interval '1 day' WHERE lead=uid(1004);
  UPDATE reativo_lote.prova SET data_arquivo=null WHERE lead=uid(1005);
  UPDATE reativo_lote.prova SET arquivado=false WHERE lead=uid(1006);
  UPDATE reativo_lote.prova SET c2s='divergente' WHERE lead=uid(1007);
  x:=lead_reativo_lote_previa(array[a,b]);
  PERFORM pg_temp.ok(x#>>'{exclusoes,arquivo}'='5' AND jsonb_array_length(x->'opcoes')=295 AND x->>'revisao' IS NOT NULL
    AND NOT (x->'opcoes' @> jsonb_build_array(jsonb_build_object('id',uid(1301))))
    AND reativo_lote.inicio('2024-08-31 11:00-03')='2024-02-29 00:00-03','arquivo e janela');
  UPDATE leads SET telefone='+55 (15) 91000-1001' WHERE id=b;
  UPDATE leads SET telefone='xxx' WHERE id=uid(1008);
  x:=lead_reativo_lote_previa(array[a]);
  PERFORM pg_temp.ok(x#>>'{exclusoes,conflito}'='1' AND x#>>'{exclusoes,telefone}'='2' AND x->>'revisao' IS NULL,'duplicatas');
  UPDATE leads SET telefone='15910001002' WHERE id=b;
  INSERT INTO lead_ia_optouts VALUES(uid(-2),'+55 15 91000-1001');
  INSERT INTO lead_conversas(lead_id,estado) VALUES(b,'ativa');
  INSERT INTO reativo_lote.historico VALUES(uid(-2),'1009','15910002001',now()-interval '1 year',uid(99),true),
     (uid(-1),'9999','+55 15 1000-1010',now()-interval '1 year',uid(98),true);
  INSERT INTO lead_aquecer(organization_id,lead_id,estado,modo_real,created_at) VALUES(o,uid(1011),'falhou',true,now()-interval '1 year');
  x:=lead_reativo_lote_previa('{}');
  PERFORM pg_temp.ok(x#>>'{exclusoes,recusa}'='1' AND x#>>'{exclusoes,atendimento}'='1' AND x#>>'{exclusoes,historico}'='3','historico e recusas');
  DELETE FROM lead_conversas; DELETE FROM lead_ia_optouts; DELETE FROM lead_aquecer;
  UPDATE reativo_lote.prova SET arquivado=false WHERE lead=b; -- F4: documento deixou de ser exigido; o arquivamento segue sendo a prova
  z:=conferir(array[b]) IS NULL AND conferir(array[a]) IS NOT NULL;
  UPDATE reativo_lote.canal SET tipo='comum'; z:=z AND lead_reativo_lote_previa(array[a])->>'impedimento'='canal';
  UPDATE reativo_lote.canal SET tipo='oficial'; UPDATE reativo_lote.modelo SET vigente_ate=now();
  z:=z AND conferir(array[a]) IS NULL;
  UPDATE reativo_lote.modelo SET vigente_ate=now()+interval '1 hour'; UPDATE reativo_lote.rodada SET conciliados=null;
  z:=z AND lead_reativo_lote_previa(array[a])->>'impedimento'='conciliacao';
  UPDATE reativo_lote.rodada SET conciliados=0,erro='57014';
  PERFORM pg_temp.ok(z AND lead_reativo_lote_previa(array[a])->>'impedimento'='preparo','provas obrigatorias');
  UPDATE reativo_lote.rodada SET erro=null; UPDATE lead_config SET aquecer_reativacao=false;
  PERFORM preparar(); UPDATE lead_config SET aquecer_reativacao=true;
  rev:=conferir(array[a]); PERFORM pg_temp.ok(pg_temp.sem_efeito() AND rev IS NOT NULL,'sem efeitos');
  UPDATE leads SET telefone='15910008001' WHERE id=a;
  z:=lead_reativo_lote_iniciar(rev)->>'impedimento'='revisao';
  UPDATE leads SET telefone='15910001001',nome='Bia' WHERE id=a;
  z:=z AND lead_reativo_lote_iniciar(rev)->>'impedimento'='revisao';
  UPDATE leads SET nome='Ana Teste 1001' WHERE id=a; UPDATE reativo_lote.prova SET arquivado=false WHERE lead=a;
  PERFORM pg_temp.ok(z AND lead_reativo_lote_iniciar(rev)->>'impedimento'='revisao' AND pg_temp.sem_efeito(),'revisao vinculante');
  -- Controle em outra imobiliária: a reserva legítima dela não entra nos 50 da Única.
  INSERT INTO lead_config(organization_id) VALUES(uid(-2));
  INSERT INTO lead_aquecer_chips(organization_id,numero) VALUES(uid(-2),'11900000004');
  INSERT INTO leads(id,organization_id,telefone,nome,externo_id) VALUES(uid(5000),uid(-2),'15912345000','Bia','c2s-reativ:5000');
  SELECT count(*) INTO n FROM preparar();
  IF n<>1 OR NOT EXISTS(SELECT FROM lead_aquecer WHERE organization_id=uid(-2) AND lead_id=uid(5000)) OR reativo_lote.consumo(o)<>0
  THEN RAISE EXCEPTION 'outra imobiliária'; END IF;
  DELETE FROM lead_aquecer_envios; DELETE FROM lead_aquecer; DELETE FROM lead_config WHERE organization_id=uid(-2);
  PERFORM usados(45);
  rev:=conferir(array(select uid(i) from generate_series(1046,1050)i));
  x:=lead_reativo_lote_iniciar(rev);
  z:=x->>'lote'=rev::text AND lead_reativo_lote_iniciar(rev)->>'lote'=rev::text;
  SELECT count(*) INTO n FROM preparar(); z:=z AND n=3;
  UPDATE lead_aquecer_envios SET status='falhou',created_at=now()-interval '1 day';
  UPDATE lead_aquecer_chips SET proximo_em=null;
  SELECT count(*) INTO n FROM preparar(); z:=z AND n=2;
  UPDATE lead_aquecer_envios SET created_at=now()-interval '1 day'; UPDATE lead_aquecer_chips SET proximo_em=null;
  SELECT count(*) INTO n FROM preparar();
  PERFORM pg_temp.ok(z AND n=0 AND reativo_lote.consumo(o)=50 AND (SELECT count(*)=5 AND count(*) FILTER(WHERE status='falhou')=3 FROM lead_aquecer_envios)
    AND NOT EXISTS(SELECT FROM lead_aquecer WHERE lead_id NOT IN (SELECT uid(i) FROM generate_series(1046,1050)i)),'cinquenta sem reposicao');
  SELECT * INTO item FROM reativo_lote.membro m JOIN lead_aquecer_envios e ON m.envio=e.id WHERE e.status='enviando' LIMIT 1;
  UPDATE reativo_lote.prova SET arquivado=false WHERE lead=item.lead;
  z:=NOT reativo_lote.saida(item.envio);
  UPDATE lead_aquecer SET estado='enviado',enviado_em=now()-interval '2 hours' WHERE id=(select reserva from reativo_lote.membro where lead<>item.lead limit 1);
  SELECT count(*) INTO n FROM preparar();
  PERFORM pg_temp.ok(z AND n=1 AND (SELECT count(*)=1 FROM lead_aquecer_envios e JOIN lead_aquecer q ON e.aquecer_id=q.id WHERE e.tipo='lembrete' AND e.chip_numero=q.chip_numero)
     AND reativo_lote.consumo(o)=50 AND (SELECT count(*)=1 FROM reativo_lote.membro WHERE bloqueio='arquivo')
     AND NOT EXISTS(SELECT FROM lead_aquecer WHERE organization_id<>o),'lembrete e isolamento');
END $$;
-- Provas em sessões independentes, antes da transação deste runner.
SELECT pg_temp.ok((SELECT reservas=1 FROM lab_resultado),'concorrencia 49');
SELECT pg_temp.ok((SELECT saldo_apos_cancelamento=49 AND normal_ms<8000 AND stress_ms<8000 AND comprometidos_apos_reaplicar=50 FROM lab_resultado),'cancelamento carga e reversao');
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
