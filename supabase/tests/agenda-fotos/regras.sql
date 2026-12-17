-- Isolamento por caso. Qualquer erro inesperado interrompe o kit.
CREATE FUNCTION pg_temp.move(s uuid,t timestamptz) RETURNS void LANGUAGE sql AS $$
 UPDATE photo_sessions SET inicio=t,fim=t+interval '2h',ocupa_ate=t+interval '3h' WHERE id=s
$$;
CREATE FUNCTION pg_temp.segundo_trecho() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.grupo IS NOT NULL AND NEW.inicio::time=time '12:00' THEN RAISE SQLSTATE 'ZX003'; END IF; RETURN NEW; END $$;
DO $$
DECLARE
 d date:=date_trunc('week',current_date)::date+14; sex date:=d+4; virada date:=(date_trunc('year',current_date)+interval '1 year')::date-1;
 o uuid:=pg_temp.id(100); c uuid:=pg_temp.id(1); f uuid:=pg_temp.id(3); v uuid:=md5('v1')::uuid;
 s uuid; s2 uuid; g uuid; b uuid; t timestamptz; h timestamptz; q text; i int; j jsonb; k jsonb; antes text; nr int; r text;
 esperados uuid[]; recebidos uuid[];
BEGIN
 FOR nr IN 1..16 LOOP
  r:='R'||lpad(nr::text,2,'0');
  BEGIN
   CASE nr
    WHEN 1 THEN
     antes:=pg_temp.estado(); PERFORM pg_temp.login(1);
     PERFORM pg_temp.exige((SELECT array_agg(x) FROM photo_horarios_livres(d,d+6)x)=ARRAY(SELECT (d+n+make_time(hora,0,0))::timestamptz FROM generate_series(0,5)n CROSS JOIN unnest(ARRAY[8,10,14,16])hora WHERE n<5 OR hora<12 ORDER BY 1) AND antes=pg_temp.estado(),r);
    WHEN 2 THEN
     FOREACH t IN ARRAY ARRAY[d+time '08:37',d+time '11:00',d+time '12:00',d+time '13:00',d+time '15:00',d+time '17:00',d+time '19:00',d+5+time '15:00',d+6+time '09:00'] LOOP
      s:=pg_temp.pedir(10,t);
      PERFORM pg_temp.exige(EXISTS(SELECT FROM photo_sessions WHERE id=s AND status='aguardando' AND inicio=t AND fim=t+interval '2h'),r);
      PERFORM pg_temp.login(3); PERFORM photo_responder(s,false);
     END LOOP;
     PERFORM pg_temp.login(1);
     FOREACH q IN ARRAY ARRAY['null','''infinity''','''-infinity''','now()','clock_timestamp()','now()-interval ''1d'''] LOOP
      PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(10),%s,%L)',q,v),'22023'),r);
     END LOOP;
    WHEN 3 THEN
     t:=virada+time '23:30'; UPDATE photo_vouchers SET vence_em=virada WHERE id=v;
     SET LOCAL TIME ZONE 'UTC'; s:=pg_temp.pedir(10,t,v);
     PERFORM pg_temp.exige(EXISTS(SELECT FROM photo_sessions WHERE id=s AND inicio::date=virada+1 AND fim=t+interval '2h' AND voucher_id=v),r);
     PERFORM pg_temp.login(3);
     j:=photo_grade(virada,virada+1);
     PERFORM pg_temp.exige(j#>>'{dias,0,pendentes}'='1' AND j#>>'{dias,1,pendentes}'='0' AND photo_agenda_listar(virada+1,virada+1)#>>'{sessoes,0,id}'=s::text,r);
     PERFORM pg_temp.login(3); PERFORM photo_responder(s,false); RESET ROLE; SET LOCAL TIME ZONE 'America/Sao_Paulo';
     PERFORM pg_temp.login(3); PERFORM photo_faixa_salvar('bloqueio',virada+1+time '00:45',virada+1+time '02:45');
     PERFORM pg_temp.login(1); PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(10),%L,%L)',t,v),'23P01'),r); RESET ROLE;
     PERFORM pg_temp.exige((SELECT status='disponivel' AND vence_em=virada FROM photo_vouchers WHERE id=v),r);
    WHEN 4 THEN
     FOR i IN 0..2 LOOP
      t:=CASE i WHEN 0 THEN d+time '08:00' WHEN 1 THEN d+time '14:00' ELSE d+5+time '08:00' END;
      s:=pg_temp.pedir(10+i*2,t); s2:=pg_temp.pedir(11+i*2,t+interval '2h');
      PERFORM pg_temp.exige(s<>s2,r);
     END LOOP;
     FOR t,h IN SELECT * FROM (VALUES (sex+time '15:00',sex+time '14:00'),(sex+time '15:00',sex+time '16:00'),(sex+time '15:00',sex+time '14:30'),(sex+time '19:00',sex+time '20:30'),(sex+time '23:30',sex+1+time '00:45'))p LOOP
      FOR i IN 1..2 LOOP
       s:=pg_temp.pedir(20,CASE i WHEN 1 THEN t ELSE h END);
       PERFORM pg_temp.login(2); q:=format('photo_agendar(pg_temp.id(21),%L)',CASE i WHEN 1 THEN h ELSE t END);
       PERFORM pg_temp.exige(pg_temp.nega(q,'23P01'),r); PERFORM pg_temp.login(3); PERFORM photo_responder(s,true);
       PERFORM pg_temp.login(2); PERFORM pg_temp.exige(pg_temp.nega(q,'23P01'),r); PERFORM pg_temp.login(3); PERFORM photo_desmarcar(s);
      END LOOP;
     END LOOP;
     PERFORM pg_temp.pedir(20,sex+time '19:00'),pg_temp.pedir(21,sex+time '21:00'),pg_temp.pedir(22,sex+time '23:30'),pg_temp.pedir(23,sex+1+time '01:30');
    WHEN 5 THEN
     PERFORM pg_temp.login(3);
     b:=photo_faixa_salvar('bloqueio',d+time '09:30',d+time '10:30');
     PERFORM pg_temp.exige(photo_grade(d,d)#>>'{dias,0,livres}'='2' AND pg_temp.nega(format('photo_faixa_salvar(''bloqueio'',%L,%L)',d+time '09:30',d+time '10:30'),'22023'),r);
     PERFORM photo_faixa_remover(b);
     FOREACH q IN ARRAY ARRAY['null','''infinity''','current_date-1'] LOOP PERFORM pg_temp.exige(pg_temp.nega('photo_bloquear_dia('||q||')','22023'),r); END LOOP;
     PERFORM pg_temp.exige(pg_temp.nega('photo_faixa_salvar(''bloqueio'',now(),now()+interval ''17h'')','22023') AND pg_temp.nega('photo_faixa_salvar(''bloqueio'',now(),''infinity'')','22023'),r);
     RESET ROLE;
     CREATE TRIGGER falha_segundo BEFORE INSERT ON photo_agenda FOR EACH ROW EXECUTE FUNCTION pg_temp.segundo_trecho();
     PERFORM pg_temp.login(3); PERFORM pg_temp.exige(pg_temp.nega('photo_bloquear_dia(current_date+1)','ZX003'),r); RESET ROLE;
     DROP TRIGGER falha_segundo ON photo_agenda;
     PERFORM pg_temp.login(3); g:=photo_bloquear_dia(current_date);
     PERFORM pg_temp.exige((SELECT min(inicio)>=now() AND max(fim)=current_date+1 FROM photo_agenda WHERE grupo=g),r);
     g:=photo_bloquear_dia(sex+1); PERFORM photo_bloquear_dia(sex+2);
     PERFORM pg_temp.exige((SELECT count(*)=2 AND sum(fim-inicio)=interval '24h' FROM photo_agenda WHERE grupo=g) AND pg_temp.nega(format('photo_bloquear_dia(%L)',sex+1),'22023') AND pg_temp.nega(format('photo_faixa_remover(%L)',(SELECT id FROM photo_agenda WHERE grupo=g LIMIT 1)),'P0002'),r);
     PERFORM pg_temp.login(1);
     FOREACH t IN ARRAY ARRAY[sex+time '23:30',sex+1+time '21:00',sex+2+time '18:00'] LOOP PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(10),%L)',t),'23P01'),r); END LOOP;
     PERFORM pg_temp.pedir(10,sex+time '22:00'); PERFORM pg_temp.login(3); PERFORM photo_faixa_remover(g);
     b:=photo_faixa_salvar('bloqueio',sex+time '23:45',sex+1+time '01:00');
     PERFORM photo_faixa_salvar('bloqueio',sex+1+time '00:45',sex+1+time '02:45'); PERFORM photo_faixa_remover(b);
     PERFORM pg_temp.login(2); PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(11),%L)',sex+1),'23P01'),r);
    WHEN 6,7,8,9 THEN
     t:=sex+time '15:00'; s:=pg_temp.pedir(10,t,v); PERFORM pg_temp.login(1);
     j:=photo_grade(sex,sex)->'dias'->0;
     PERFORM pg_temp.exige(j @> '{"livres":2,"pendentes":1,"reservas":0}' AND pg_temp.nega(format('photo_agendar(pg_temp.id(12),%L)',t),'23P01'),r);
     RESET ROLE;
     PERFORM pg_temp.exige((SELECT count(*)=1 FROM photo_history WHERE session_id=s AND acao='marcada') AND (SELECT count(*)=1 FROM notifications WHERE user_id=f AND tipo='foto_marcada') AND (SELECT status='agendado' FROM photo_vouchers WHERE id=v) AND (SELECT confirmada_por IS NULL AND confirmada_em IS NULL AND valor_congelado IS NULL FROM photo_sessions WHERE id=s),r);
     PERFORM pg_temp.login(4); PERFORM pg_temp.exige(pg_temp.nega(format('photo_responder(%L,true)',s)) AND photo_financeiro(sex) @> '{"a_cobrar":[],"remax":[]}',r);
     PERFORM pg_temp.login(3);
     IF nr=6 THEN
      PERFORM photo_responder(s,false); PERFORM pg_temp.login(1);
      PERFORM pg_temp.exige(photo_aviso_para_envio(s,'marcada') IS NULL,r);
      s:=pg_temp.pedir(10,sex+time '14:00',v);
      PERFORM pg_temp.login(1); PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,blocos,2,estado}'='pendente' AND photo_aviso_para_envio(s,'marcada')->'destinos'=jsonb_build_array(f),r);
      PERFORM pg_temp.login(3); PERFORM photo_responder(s,true);
      PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,blocos,2,estado}'='reservado' AND photo_aviso_para_envio(s,'confirmada')->'destinos'=jsonb_build_array(c),r);
     ELSIF nr=7 THEN
      PERFORM photo_responder(s,true); j:=photo_grade(sex,sex)->'dias'->0;
      PERFORM pg_temp.exige(j @> '{"livres":2,"pendentes":0,"reservas":1}' AND pg_temp.nega(format('photo_responder(%L,true)',s),'22023') AND pg_temp.nega(format('photo_responder(%L,false)',s),'22023') AND pg_temp.nega(format('photo_marcar_feita(%L)',s),'22023'),r);
     ELSIF nr=8 THEN
      PERFORM pg_temp.exige(pg_temp.nega(format('photo_responder(%L,false,repeat(''x'',301))',s),'22023'),r);
      PERFORM photo_responder(s,false,repeat('z',300));
      PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,livres}'='4' AND (SELECT char_length(motivo_cancelamento)=300 FROM photo_sessions WHERE id=s),r);
      RESET ROLE; PERFORM pg_temp.exige((SELECT status='disponivel' AND vence_em=current_date+500 FROM photo_vouchers WHERE id=v) AND NOT EXISTS(SELECT FROM photo_penalidades),r);
      PERFORM pg_temp.login(3); b:=photo_faixa_salvar('bloqueio',sex+time '14:00',t); PERFORM photo_faixa_salvar('bloqueio',t+interval '2h',sex+time '18:00');
      s:=pg_temp.pedir(10,t,v); PERFORM pg_temp.login(3); PERFORM photo_responder(s,false);
      PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,livres}'='2',r); PERFORM photo_faixa_remover(b);
      PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,livres}'='3',r);
     ELSIF nr=9 THEN
      s2:=pg_temp.pedir(11,sex+time '08:00'); PERFORM pg_temp.login(3); PERFORM photo_responder(s2,true); g:=photo_bloquear_dia(sex);
      PERFORM pg_temp.exige(photo_grade(sex,sex)->'dias'->0 @> '{"livres":0,"reservas":1,"pendentes":1,"personalizado":false}',r);
      PERFORM photo_responder(s,false); PERFORM photo_desmarcar(s2); PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,livres}'='0',r);
      PERFORM photo_faixa_remover(g); PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,livres}'='4',r);
      s:=pg_temp.pedir(10,t); PERFORM pg_temp.login(3); g:=photo_bloquear_dia(sex); PERFORM photo_faixa_remover(g); PERFORM photo_responder(s,true);
     END IF;
    WHEN 10 THEN
     UPDATE photo_settings SET agenda_automatica=false WHERE organization_id=o;
     i:=10;
     FOREACH t IN ARRAY ARRAY[d+time '09:00',d+time '13:00',d+1+time '15:00',d+2+time '20:30',d+3+time '23:30',d+4+time '12:00',d+6+time '09:00',d+500+time '10:00'] LOOP
      PERFORM pg_temp.login(3); PERFORM photo_faixa_salvar('livre',t,t+interval '2h'); s:=pg_temp.pedir(i,t); i:=i+1;
     END LOOP;
     PERFORM pg_temp.login(3); PERFORM photo_faixa_salvar('bloqueio',d+time '16:00',d+time '18:00'); RESET ROLE;
     SELECT md5(jsonb_agg(s1 ORDER BY id)::text) INTO antes FROM photo_sessions s1;
     UPDATE photo_settings SET agenda_automatica=true,fotografo_id=pg_temp.id(5) WHERE organization_id=o;
     PERFORM pg_temp.login(5); j:=photo_grade(d,d+1);
     PERFORM pg_temp.exige(jsonb_array_length(photo_abertos())=8 AND jsonb_array_length(photo_agenda_listar(d,d+6)->'faixas')=1 AND j#>>'{dias,0,livres}'='0' AND j#>>'{dias,1,pendentes}'='1' AND photo_abertos((photo_abertos()->6->>'id')::uuid)->0 IS NOT NULL,r);
     RESET ROLE; PERFORM pg_temp.exige(antes=(SELECT md5(jsonb_agg(s1 ORDER BY id)::text) FROM photo_sessions s1),r);
     PERFORM pg_temp.login(5); PERFORM photo_responder(s,true);
    WHEN 11 THEN
     UPDATE exclusive_captures SET captador_original_id=c WHERE id=pg_temp.id(11);
     PERFORM pg_temp.login(1); PERFORM photo_agendar(pg_temp.id(11),d+time '14:00',v);
     PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(12),%L,%L)',d+1,v),'22023') AND pg_temp.nega(format('photo_agendar(pg_temp.id(12),%L,%L)',d+1,md5('v2')::uuid),'P0002'),r); RESET ROLE;
     SET LOCAL session_replication_role=replica;
     UPDATE exclusive_captures SET archived_at=now() WHERE id=pg_temp.id(14);
     UPDATE exclusive_captures SET discarded_at=now() WHERE id=pg_temp.id(16);
     UPDATE exclusive_captures SET status='rascunho' WHERE id=pg_temp.id(18);
     UPDATE exclusive_captures SET signed_on=current_date WHERE id IN (pg_temp.id(20),pg_temp.id(22),pg_temp.id(24)); SET LOCAL session_replication_role=origin;
     PERFORM pg_temp.login(1);
     FOR i IN 7..9 LOOP PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(%s),%L)',2*i,d+1),'22023'),r); END LOOP;
     j:=photo_meu_resumo(); PERFORM pg_temp.exige(j->'mes' @> '{"meta":3,"assinadas":3,"faltam":0}' AND (SELECT count(*)=3 FROM jsonb_array_elements(j->'vouchers') a WHERE a->>'mes_ref'=j#>>'{mes,mes_ref}'),r);
     PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(12),%L,%L)',current_date+501,(j->'vouchers'->0->>'id')::uuid),'22023'),r);
    WHEN 12 THEN
     SET LOCAL session_replication_role=replica; INSERT INTO user_roles(user_id,organization_id,role) VALUES(c,o,'admin'); SET LOCAL session_replication_role=origin;
     FOR i IN 1..3 LOOP s:=pg_temp.pedir(10,d); PERFORM pg_temp.login(1); j:=photo_desmarcar(s); PERFORM pg_temp.exige(j->>'papel'='corretor' AND (j->>'desmarcacoes_30d')::int=i,r); END LOOP;
     PERFORM pg_temp.exige((j->>'bloqueado_ate')::timestamptz=now()+interval '7 days' AND pg_temp.nega(format('photo_agendar(pg_temp.id(10),%L)',d)) AND photo_meu_resumo()->>'desmarcacoes_30d'='0',r);
     RESET ROLE; UPDATE photo_penalidades SET bloqueado_ate=now()-interval '1 second',bloqueado_desde=now()-interval '7 days 1 second';
     PERFORM pg_temp.pedir(10,d);
    WHEN 13 THEN
     t:=(date_trunc('month',current_date)-interval '30 minutes');
     FOR i IN 1..2 LOOP
      s:=pg_temp.pedir(8+2*i,d+i,CASE WHEN i=1 THEN v END); PERFORM pg_temp.login(3); PERFORM photo_responder(s,true);
      PERFORM pg_temp.exige(pg_temp.nega(format('photo_marcar_feita(%L)',s),'22023'),r); RESET ROLE;
      PERFORM pg_temp.move(s,t-(i-1)*interval '3h'); PERFORM pg_temp.login(3); PERFORM photo_marcar_feita(s);
      PERFORM pg_temp.exige(pg_temp.nega(format('photo_marcar_feita(%L)',s),'22023'),r);
     END LOOP;
     PERFORM pg_temp.login(4); PERFORM photo_configurar(f,200); j:=photo_financeiro(t::date);
     PERFORM pg_temp.exige(j @> '{"a_cobrar_total":150,"remax_total":150}' AND (SELECT status='usado' FROM photo_vouchers WHERE id=v),r);
     PERFORM photo_marcar_cobrado(s); PERFORM pg_temp.exige(photo_financeiro(t::date) @> '{"a_cobrar_total":0}',r); PERFORM photo_marcar_cobrado(s,false);
     PERFORM pg_temp.login(1); PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(18),%L,%L)',d+3,v),'22023'),r);
    WHEN 14 THEN PERFORM pg_temp.fronteiras(d);
    WHEN 15 THEN
     s:=pg_temp.pedir(10,d,v); PERFORM pg_temp.move(s,now()-interval '100 days'); PERFORM pg_temp.login(3);
     PERFORM pg_temp.exige(pg_temp.nega(format('photo_responder(%L,true)',s),'22023') AND pg_temp.nega(format('photo_marcar_feita(%L)',s),'22023') AND photo_abertos()->0->>'id'=s::text,r);
     PERFORM pg_temp.login(1); PERFORM pg_temp.exige(photo_meu_resumo()#>>'{minhas_sessoes,0,status}'='aguardando' AND pg_temp.nega(format('photo_aviso_para_envio(%L,''erro'')',s),'22023'),r);
     PERFORM pg_temp.login(4); PERFORM photo_responder(s,false); PERFORM pg_temp.exige(photo_aviso_para_envio(s,'recusada')->'destinos'=jsonb_build_array(c),r);
     RESET ROLE; UPDATE photo_history SET created_at=now()-interval '3 minutes' WHERE session_id=s; PERFORM pg_temp.login(4);
     PERFORM pg_temp.exige(photo_aviso_para_envio(s,'recusada') IS NULL,r);
    WHEN 16 THEN
     UPDATE photo_settings SET agenda_automatica=false WHERE organization_id=o; PERFORM pg_temp.login(3);
     PERFORM pg_temp.exige(photo_grade(d,d) @> '{"automatica":false,"dias":[]}',r);
     b:=photo_faixa_salvar('livre',d+time '08:00',d+time '18:00'); s:=pg_temp.pedir(10,d+time '08:00');
     PERFORM pg_temp.login(2); PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(11),%L)',d+time '10:00'),'23P01'),r);
     RESET ROLE; UPDATE photo_settings SET agenda_automatica=true WHERE organization_id=o; PERFORM pg_temp.login(3);
     PERFORM pg_temp.exige(jsonb_array_length(photo_grade(d,d+62)->'dias')=63 AND photo_agenda_listar(d,d+400) IS NOT NULL,r);
     FOREACH q IN ARRAY ARRAY['photo_grade(current_date,current_date+63)','photo_grade(current_date,current_date-1)','photo_grade(null,null)','photo_horarios_livres(current_date,''infinity'')','photo_agenda_listar(current_date,current_date+401)','photo_agenda_listar(''-infinity'',current_date)'] LOOP PERFORM pg_temp.exige(pg_temp.nega(q,'22023'),r); END LOOP;
     PERFORM photo_faixa_salvar('bloqueio',sex,sex+time '12:00'); PERFORM photo_faixa_salvar('bloqueio',sex+time '12:00',sex+time '23:30');
     PERFORM pg_temp.exige(photo_grade(sex,sex)->'dias'->0 @> '{"livres":0,"personalizado":true}',r);
     g:=photo_bloquear_dia(sex+1); PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,personalizado}'='false',r);
     PERFORM photo_faixa_remover(g); s:=pg_temp.pedir(12,sex+time '23:30'); PERFORM pg_temp.login(3); PERFORM photo_responder(s,false);
     PERFORM pg_temp.exige(photo_grade(sex,sex)#>>'{dias,0,personalizado}'='true',r);

     -- 1 pendente legado + 102 novos em A. Nem o recusado nem o pedido de B entram.
     RESET ROLE;
     SET LOCAL session_replication_role=replica;
     INSERT INTO exclusive_captures(id,organization_id,captor_id,created_by,template,status,signed_on,form_data)
     SELECT pg_temp.id(n),organization_id,captor_id,created_by,template,status,signed_on,form_data
     FROM generate_series(200,301) n JOIN exclusive_captures ON id=pg_temp.id(10+n%2);
     SET LOCAL session_replication_role=origin;
     FOR i IN 200..301 LOOP
      PERFORM pg_temp.pedir(i,d+i+time '08:00');
     END LOOP;
     s2:=pg_temp.pedir(39,d+time '08:00');
     SELECT array_agg(id ORDER BY id) INTO esperados FROM photo_sessions
      WHERE organization_id=o AND status='aguardando';
     PERFORM pg_temp.exige(cardinality(esperados)=103,r);

     PERFORM pg_temp.login(3);
     j:=photo_abertos();
     PERFORM pg_temp.exige(jsonb_array_length(j)=100 AND j=photo_abertos(),r);
     k:=photo_abertos((j-> -1 ->>'id')::uuid);
     PERFORM pg_temp.exige(jsonb_array_length(k)=3 AND k=photo_abertos((j-> -1 ->>'id')::uuid),r);
     -- Comparar na ordem recebida, sem reordenar por ID nem deduplicar.
     SELECT array_agg((item->>'id')::uuid ORDER BY pos) INTO recebidos
      FROM jsonb_array_elements(j||k) WITH ORDINALITY AS pagina(item,pos);
     PERFORM pg_temp.exige(recebidos=esperados AND photo_abertos((k-> -1 ->>'id')::uuid)='[]'::jsonb,r);
     PERFORM pg_temp.login(7); j:=photo_abertos();
     PERFORM pg_temp.exige(jsonb_array_length(j)=1 AND (j->0->>'id')::uuid=s2 AND photo_abertos(s2)='[]'::jsonb,r);
   END CASE;
   RAISE SQLSTATE 'ZX001';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
  END;
  PERFORM pg_temp.ok(true,r);
 END LOOP;
END $$;
