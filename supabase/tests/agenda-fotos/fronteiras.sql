CREATE FUNCTION pg_temp.fronteiras(d date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o uuid:=pg_temp.id(100); ob uuid:=pg_temp.id(101); u uuid:=pg_temp.id(1); f uuid:=pg_temp.id(3); novo uuid:=pg_temp.id(5);
 s uuid; v uuid:=md5('v1')::uuid; i int; q text; j jsonb; t timestamptz:=d+time '08:00';
BEGIN
 s:=pg_temp.pedir(10,t,v);
 SET LOCAL session_replication_role=replica;
 INSERT INTO organization_members(user_id,organization_id,ativo,origem,liberado_por) VALUES(u,ob,true,'segunda_unidade',pg_temp.id(4));
 INSERT INTO user_roles(user_id,organization_id,role) VALUES(u,ob,'admin');
 SET LOCAL session_replication_role=origin;
 PERFORM pg_temp.login(1); PERFORM pg_temp.exige(current_org_id()=o AND pg_temp.nega('photo_staff_listar()'),'papéis locais'); RESET ROLE;
 FOR i IN 1..11 LOOP
  BEGIN
   SET LOCAL session_replication_role=replica;
   CASE i
    WHEN 1 THEN UPDATE organization_modules SET enabled=false WHERE organization_id=o;
    WHEN 2 THEN UPDATE profiles SET ativo=false WHERE id=u;
    WHEN 3 THEN UPDATE organization_members SET ativo=false WHERE user_id=u;
    WHEN 4 THEN DELETE FROM user_roles WHERE user_id=u AND organization_id=o;
    WHEN 5 THEN UPDATE profiles SET organization_id=pg_temp.id(102) WHERE id=u;
    -- Perfil avulso, sem violar a FK do titular (revogação dele é o caso 3).
    WHEN 11 THEN DELETE FROM organization_members WHERE user_id=novo;
    ELSE UPDATE user_roles SET role='locacao' WHERE user_id=u AND organization_id=o;
     IF i>6 THEN INSERT INTO locacao_papeis(user_id,organization_id,papel) VALUES(u,o,(ARRAY['contratos','gestora','vistoria','financeiro'])[i-6]); END IF;
   END CASE;
   SET LOCAL session_replication_role=origin;
   PERFORM pg_temp.login(CASE WHEN i=11 THEN 5 ELSE 1 END);
   PERFORM pg_temp.exige(NOT EXISTS(SELECT FROM photo_sessions) AND NOT EXISTS(SELECT FROM photo_vouchers),'RLS');
   FOREACH q IN ARRAY ARRAY['photo_meu_resumo()','photo_grade(current_date,current_date)','photo_horarios_livres(current_date,current_date)',
    'photo_agenda_listar(current_date,current_date)','photo_abertos()','photo_staff_listar()','photo_financeiro(current_date)',
    'photo_configurar(pg_temp.id(5),50)','photo_bloquear_dia(current_date+2)','photo_faixa_salvar(''bloqueio'',now(),now()+interval ''1h'')',
    'photo_faixa_remover(pg_temp.id(19))',format('photo_agendar(pg_temp.id(14),%L)',d+2),format('photo_desmarcar(%L)',s),
    format('photo_responder(%L,true)',s),format('photo_responder(%L,false)',s),format('photo_marcar_feita(%L)',s),
    format('photo_marcar_cobrado(%L)',s),format('photo_aviso_para_envio(%L,''marcada'')',s)] LOOP
     PERFORM pg_temp.exige(pg_temp.nega(q),'nega entrada '||i||' '||split_part(q,'(',1));
   END LOOP;
   IF i BETWEEN 4 AND 10 AND i<>5 THEN
    PERFORM pg_temp.login(4); PERFORM photo_responder(s,false,'teste');
    PERFORM pg_temp.exige(photo_aviso_para_envio(s,'recusada')->'destinos'='[]','sem destino'); RESET ROLE;
    PERFORM pg_temp.exige(NOT EXISTS(SELECT FROM notifications WHERE tipo='foto_recusada'),'sem sino');
   END IF;
   RAISE SQLSTATE 'ZX001';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL; END;
 END LOOP;
 FOR i IN 1..5 LOOP
  BEGIN
   SET LOCAL session_replication_role=replica;
   CASE i WHEN 1 THEN UPDATE photo_settings SET fotografo_id=null WHERE organization_id=o;
    WHEN 2 THEN UPDATE organization_members SET ativo=false WHERE user_id=f;
    WHEN 3 THEN INSERT INTO user_roles(user_id,organization_id,role) VALUES(f,o,'locacao');
    WHEN 4 THEN DELETE FROM user_roles WHERE user_id=f;
    WHEN 5 THEN UPDATE profiles SET ativo=false WHERE id=f;
   END CASE;
   SET LOCAL session_replication_role=origin;
   PERFORM pg_temp.login(3); PERFORM pg_temp.exige(pg_temp.nega(format('photo_responder(%L,true)',s)) AND pg_temp.nega('photo_abertos()'),'inválido');
   PERFORM pg_temp.login(1); j:=photo_grade(d,d);
   PERFORM pg_temp.exige(j @> '{"fotografo_valido":false}' AND j->'dias'->0 @> '{"pendentes":1,"livres":0,"personalizado":false}' AND pg_temp.nega(format('photo_agendar(pg_temp.id(12),%L)',d+1),'22023'),'sem vagas');
   PERFORM pg_temp.login(4);
   IF i>1 THEN PERFORM pg_temp.exige(NOT photo_staff_listar() @> jsonb_build_array(jsonb_build_object('id',f)) AND pg_temp.nega('photo_configurar(pg_temp.id(3),150)','22023'),'escolha'); END IF;
   PERFORM photo_responder(s,false); RAISE SQLSTATE 'ZX001';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL; END;
 END LOOP;
 PERFORM pg_temp.pedir(39,t);
 SET LOCAL session_replication_role=replica;
 INSERT INTO user_org_last_used(user_id,organization_id) VALUES(u,ob);
 SET LOCAL session_replication_role=origin;
 PERFORM pg_temp.login(1);
 PERFORM pg_temp.exige(current_org_id()=ob AND jsonb_array_length(photo_abertos())=1 AND NOT EXISTS(SELECT FROM photo_sessions WHERE id=s) AND pg_temp.nega(format('photo_desmarcar(%L)',s),'P0002') AND pg_temp.nega('photo_configurar(pg_temp.id(3),150)','22023') AND pg_temp.nega(format('photo_agendar(pg_temp.id(12),%L)',d+3)),'visitante em B');
 RESET ROLE; DELETE FROM user_org_last_used WHERE user_id=u;
 SET LOCAL session_replication_role=replica; INSERT INTO user_roles(user_id,organization_id,role) VALUES(novo,o,'admin'); SET LOCAL session_replication_role=origin;
 PERFORM pg_temp.login(4); PERFORM photo_configurar(novo,175);
 PERFORM pg_temp.login(3); PERFORM pg_temp.exige(pg_temp.nega(format('photo_responder(%L,true)',s)) AND NOT EXISTS(SELECT FROM photo_sessions),'anterior');
 PERFORM pg_temp.login(5); PERFORM photo_responder(s,true);
 PERFORM pg_temp.login(1); PERFORM photo_desmarcar(s);
 PERFORM pg_temp.exige(photo_aviso_para_envio(s,'desmarcada')->'destinos'=jsonb_build_array(novo),'destino atual'); RESET ROLE;
 PERFORM pg_temp.exige((SELECT confirmada_por=novo AND fotografo_id=f FROM photo_sessions WHERE id=s) AND (SELECT count(*)=1 AND bool_and(user_id=novo) FROM notifications WHERE tipo='foto_desmarcada') AND EXISTS(SELECT FROM photo_history WHERE session_id=s AND ator_id=novo AND payload->>'papel'='fotografo'),'sino e histórico');
 -- Se o próprio designado é titular, não há envio para o autor em nenhum canal.
 PERFORM pg_temp.login(4); PERFORM photo_configurar(null,150); RESET ROLE;
 SET LOCAL session_replication_role=replica; INSERT INTO user_roles(user_id,organization_id,role) VALUES(u,o,'staff'); SET LOCAL session_replication_role=origin;
 PERFORM pg_temp.login(4); PERFORM photo_configurar(u,150); RESET ROLE;
 s:=pg_temp.pedir(12,d+time '12:00'); PERFORM pg_temp.login(1);
 PERFORM pg_temp.exige(photo_aviso_para_envio(s,'marcada')->'destinos'='[]' AND NOT EXISTS(SELECT FROM notifications WHERE tipo='foto_marcada' AND user_id=u),'autor');
 RESET ROLE; UPDATE photo_settings SET agenda_pausada=true WHERE organization_id=o; PERFORM pg_temp.login(1);
 PERFORM pg_temp.exige(pg_temp.nega(format('photo_agendar(pg_temp.id(14),%L)',d+2),'55000') AND photo_grade(d,d)#>>'{dias,0,personalizado}'='false','pausa segura');
 PERFORM photo_responder(s,false);
END $$;
