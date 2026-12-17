-- Cada papel assume a posição de um titular anterior e tenta atuar também sobre outro titular.
-- Não usar o helper do produto para decidir o que deve aparecer.
DO $$
DECLARE
  col text; pos int; papel text; interno text; l record; a text; nome text; ok bool; livre bool;
  u int; fot int; d date:=date_trunc('week',current_date)::date+14; o uuid:=pg_temp.id(100);
  meu uuid; alheio uuid; feita uuid; iniciada uuid; faixa uuid; grupo uuid; evento jsonb; j jsonb; x jsonb;
  v uuid:=md5('v1')::uuid; q text; sqls text[]; t timestamptz; i int; ids jsonb; vs jsonb; ant text;
  campos text:='id inicio fim status paga_por voucher_id capture_id corretor_id corretor_nome corretor_telefone imovel endereco valor_congelado cobranca_status cobrado_em feita_em cancelada_em cancelada_papel motivo_cancelamento';
BEGIN
 FOR pos IN 1..18 LOOP
  col:=substr('COGTFSDEAB$LKMIJXØ',pos,1);
  u:=CASE col WHEN 'X' THEN 6 WHEN 'Ø' THEN NULL ELSE 1 END;
  papel:=(ARRAY['corretor','corretor','gestor','team_leader','fotografo','staff','fotografo','staff','admin','super_admin','financeiro','locacao','locacao','locacao','locacao','locacao','corretor','corretor'])[pos];
  interno:=(ARRAY['contratos','gestora','vistoria','financeiro'])[pos-12];
  fot:=CASE WHEN col IN ('F','S') THEN 1 ELSE 3 END;
  BEGIN
   meu:=pg_temp.pedir(10,d+time '08:00',v);
   alheio:=pg_temp.pedir(11,d+time '15:00');
   iniciada:=pg_temp.pedir(13,d+time '19:00');
   feita:=pg_temp.pedir(15,d+time '22:00');
   PERFORM pg_temp.login(3);
   PERFORM photo_responder(iniciada,true),photo_responder(feita,true);
   faixa:=photo_faixa_salvar('bloqueio',d+time '14:00',d+time '15:30');
   RESET ROLE;
   UPDATE photo_sessions SET inicio=inicio-interval '20 days',fim=fim-interval '20 days',ocupa_ate=ocupa_ate-interval '20 days' WHERE id IN (iniciada,feita);
   PERFORM pg_temp.login(3); PERFORM photo_marcar_feita(feita); RESET ROLE;
   SET LOCAL session_replication_role=replica;
   UPDATE exclusive_captures SET archived_at=now() WHERE id=pg_temp.id(11);
   UPDATE user_roles SET role=papel::app_role WHERE user_id=pg_temp.id(1);
   IF interno IS NOT NULL THEN INSERT INTO locacao_papeis(organization_id,user_id,papel) VALUES(o,pg_temp.id(1),interno); END IF;
   UPDATE photo_settings SET fotografo_id=pg_temp.id(fot) WHERE organization_id=o;
   SET LOCAL session_replication_role=origin;
   -- X no contexto B: em R14 também há B ativo com sessão na mesma hora.
   UPDATE organization_modules SET enabled=false WHERE organization_id=pg_temp.id(101);
   PERFORM pg_temp.exige((SELECT role::text=papel FROM user_roles WHERE user_id=pg_temp.id(1)),'papel');
   FOR l IN SELECT * FROM matriz ORDER BY linha LOOP
    a:=substr(l.acesso,pos,1); nome:=lpad(l.linha::text,2,'0')||' '||col||' '||a;
    ok:=false; ant:=pg_temp.estado();
    BEGIN
     SELECT jsonb_agg(to_jsonb(s) ORDER BY id) INTO ids FROM photo_sessions s WHERE a='V' OR (a='P' AND corretor_id=pg_temp.id(u));
     SELECT jsonb_agg(to_jsonb(s) ORDER BY id) INTO vs FROM photo_vouchers s WHERE a='V' OR (a='P' AND corretor_id=pg_temp.id(u));
     PERFORM pg_temp.login(u);
     CASE l.linha
      WHEN 1 THEN
       IF a='N' THEN ok:=pg_temp.nega('photo_grade(current_date,current_date)') AND pg_temp.nega('photo_horarios_livres(current_date,current_date)');
       ELSE
        j:=photo_grade(d,d); x:=j->'dias'->0;
        ok:=pg_temp.campos(j,'automatica hoje agora fotografo_valido aberta dias') AND (j->>'hoje')::date=current_date AND (j->>'agora')::timestamptz=statement_timestamp()
         AND j @> '{"automatica":true,"fotografo_valido":true,"aberta":true}' AND pg_temp.campos(x,'data pausa fechamento pendentes reservas livres blocos personalizado')
         AND (x->>'data')::date=d AND x @> '{"pausa":true,"fechamento":18,"pendentes":2,"reservas":0,"livres":1,"personalizado":true}'
         AND (SELECT count(*)=4 AND bool_and(pg_temp.campos(b,'inicio fim estado motivo') AND (b->>'fim')::timestamptz=(b->>'inicio')::timestamptz+interval '2h')
          AND array_agg(b->>'estado')=ARRAY['pendente','livre','indisponivel','indisponivel'] FROM jsonb_array_elements(x->'blocos') b)
         AND (SELECT array_agg(h)=ARRAY[(d+time '10:00')::timestamptz] FROM photo_horarios_livres(d,d) h);
       END IF;
      WHEN 2,3,4,5 THEN
       IF a='N' THEN ok:=pg_temp.nega('photo_meu_resumo()'); ELSE
        j:=photo_meu_resumo();
        CASE l.linha
         WHEN 2 THEN ok:=j @> jsonb_build_object('hoje',current_date,'eh_fotografo',fot=1,'eh_admin',col IN ('A','B'),'eh_financeiro',col IN ('A','B','$'),'fotografo_nome','Pessoa'||fot,'fotografo_id',pg_temp.id(fot),'valor_sessao',150);
         WHEN 3 THEN ok:=j->'mes'=jsonb_build_object('mes_ref',date_trunc('month',current_date)::date,'assinadas',0,'meta',3,'faltam',3,'vence_em',(date_trunc('month',current_date)+interval '1 month')::date+89)
          AND j->>'desmarcacoes_30d'='0' AND j->'bloqueado_ate'='null' AND (SELECT count(*)=15 AND bool_and(b->>'imovel'='Teste' AND (b->>'id')::uuid IN (SELECT pg_temp.id(n) FROM generate_series(10,38,2)n)
           AND (b->>'tem_sessao_aberta')::bool=((b->>'id')::uuid=pg_temp.id(10)) AND (b->>'voucher_ja_usado')::bool=((b->>'id')::uuid=pg_temp.id(10))) FROM jsonb_array_elements(j->'imoveis') b);
         WHEN 4 THEN ok:=j->'vouchers'=jsonb_build_array(jsonb_build_object('id',v,'mes_ref',date_trunc('month',current_date)::date,'seq',1,'gerado_em',(SELECT gerado_em FROM photo_vouchers WHERE id=v),'vence_em',current_date+500,'status','agendado','sessao_id',meu,'imovel','Teste'));
         WHEN 5 THEN x:=j->'minhas_sessoes'->0; ok:=jsonb_array_length(j->'minhas_sessoes')=1 AND pg_temp.campos(x,campos) AND x @> jsonb_build_object('id',meu,'inicio',(d+time '08:00')::timestamptz,'fim',(d+time '10:00')::timestamptz,'status','aguardando','voucher_id',v,'capture_id',pg_temp.id(10),'corretor_id',auth.uid(),'corretor_nome','Pessoa1','imovel','Teste','endereco','Teste','paga_por','imobiliaria');
        END CASE;
       END IF;
      WHEN 6,7 THEN
       IF a='N' THEN ok:=pg_temp.nega('photo_agenda_listar(current_date,current_date)') AND pg_temp.nega('photo_abertos()'); ELSE
        j:=photo_agenda_listar(d-20,d); x:=photo_abertos();
        IF l.linha=6 THEN ok:=(SELECT count(*)=4 AND bool_and(pg_temp.campos(b,campos)) FROM jsonb_array_elements(j->'sessoes') b)
          AND x @> jsonb_build_array(jsonb_build_object('id',alheio,'endereco','Teste','corretor_nome','Pessoa2')) AND jsonb_array_length(x)=3 AND j->'sessoes' @> x;
        ELSE ok:=j->'faixas'=jsonb_build_array(jsonb_build_object('id',faixa,'grupo',null,'tipo','bloqueio','inicio',(d+time '14:00')::timestamptz,'fim',(d+time '15:30')::timestamptz)); END IF;
       END IF;
      WHEN 8 THEN
       IF a='N' THEN ok:=pg_temp.nega('photo_financeiro(current_date)'); ELSE
        j:=photo_financeiro(d-20); x:=j->'a_cobrar'->0;
        ok:=pg_temp.campos(x,campos) AND (x->>'id')::uuid=feita AND x @> '{"cobranca_status":"a_cobrar","valor_congelado":150}' AND j @> '{"remax":[],"remax_total":0,"a_cobrar_total":150}' AND (j->>'mes_ref')::date=date_trunc('month',d-20)::date;
       END IF;
      WHEN 9 THEN
       IF a='N' THEN ok:=pg_temp.nega('photo_staff_listar()') AND pg_temp.nega('photo_configurar(pg_temp.id(5),199)'); ELSE
        ok:=photo_staff_listar() @> jsonb_build_array(jsonb_build_object('id',pg_temp.id(5),'nome','Pessoa5')) AND NOT photo_staff_listar() @> jsonb_build_array(jsonb_build_object('id',pg_temp.id(7))) AND photo_configurar(pg_temp.id(5),199)->>'valor_sessao'='199.00';
        RESET ROLE; ok:=ok AND (SELECT fotografo_id=pg_temp.id(5) AND valor_sessao=199 FROM photo_settings WHERE organization_id=o);
       END IF;
      WHEN 10 THEN
       IF a='N' THEN ok:=pg_temp.nega(format('photo_aviso_para_envio(%L,''marcada'')',meu)); ELSE
        ok:=photo_aviso_para_envio(alheio,'marcada') IS NULL;
        PERFORM pg_temp.login(4); PERFORM photo_responder(meu,false,'motivo'); evento:=photo_aviso_para_envio(meu,'recusada');
        PERFORM pg_temp.login(u);
        ok:=ok AND evento->'destinos'=jsonb_build_array(auth.uid()) AND (SELECT count(*)=1 FROM notifications WHERE tipo='foto_recusada' AND user_id=auth.uid() AND titulo=evento->>'titulo' AND mensagem=evento->>'mensagem' AND mensagem LIKE 'A administração%08:00%motivo%') AND photo_aviso_para_envio(meu,'recusada') IS NULL;
       END IF;
      WHEN 11 THEN
       ok:=true;
       -- F e D: sem ação de tela, preservada a exceção de titular anterior da RPC (§6).
       FOR i IN 0..3 LOOP
        t:=d+1+i+CASE WHEN i%2=0 THEN time '14:00' ELSE time '15:17' END;
        q:=format('photo_agendar(pg_temp.id(12),%L,%L)',t,CASE WHEN i>=2 THEN v END);
        IF a='N' AND col NOT IN ('F','D') THEN ok:=ok AND pg_temp.nega(q); ELSE
         ok:=ok AND pg_temp.nega(format('photo_agendar(pg_temp.id(17),%L)',t));
         IF i=2 THEN PERFORM photo_desmarcar(meu); END IF;
         x:=to_jsonb(photo_agendar(pg_temp.id(12),t,CASE WHEN i>=2 THEN v END));
         ok:=ok AND EXISTS(SELECT FROM photo_sessions s WHERE to_jsonb(s.id)=x AND s.status='aguardando' AND inicio=t AND fim=t+interval '2 hours' AND (s.voucher_id IS NOT NULL)=(i>=2));
         PERFORM pg_temp.login(4); PERFORM photo_responder((x#>>'{}')::uuid,false); PERFORM pg_temp.login(u);
        END IF;
       END LOOP;
      WHEN 12,13 THEN
       IF a='N' THEN ok:=pg_temp.nega(format('photo_responder(%L,%L)',alheio,l.linha=12)); ELSE
        ok:=photo_responder(alheio,l.linha=12)=CASE l.linha WHEN 12 THEN 'confirmada' ELSE 'recusada' END;
        RESET ROLE; ok:=ok AND EXISTS(SELECT FROM photo_sessions WHERE id=alheio AND coalesce(confirmada_por,cancelada_por)=pg_temp.id(u));
       END IF;
      WHEN 14 THEN
       IF a='N' AND col<>'D' THEN ok:=pg_temp.nega(format('photo_desmarcar(%L)',meu)) AND pg_temp.nega(format('photo_desmarcar(%L)',iniciada)); ELSE
        ok:=photo_desmarcar(meu)->>'papel'='corretor';
        IF a='V' THEN ok:=ok AND photo_desmarcar(iniciada)->>'papel' IN ('admin','fotografo'); ELSE ok:=ok AND pg_temp.nega(format('photo_desmarcar(%L)',iniciada)); END IF;
        RESET ROLE; ok:=ok AND EXISTS(SELECT FROM photo_sessions WHERE id=meu AND status='cancelada') AND EXISTS(SELECT FROM photo_vouchers WHERE id=v AND status='disponivel');
       END IF;
      WHEN 15 THEN
       IF a='N' THEN ok:=pg_temp.nega('photo_bloquear_dia(current_date+1)') AND pg_temp.nega('photo_faixa_salvar(''bloqueio'',now()+interval ''2h'',now()+interval ''3h'')') AND pg_temp.nega(format('photo_faixa_remover(%L)',faixa)); ELSE
        grupo:=photo_bloquear_dia(d+1); ok:=photo_faixa_remover(grupo) AND photo_faixa_remover(faixa) AND photo_faixa_salvar('bloqueio',d+time '21:00',d+time '22:00') IS NOT NULL;
        RESET ROLE; ok:=ok AND (SELECT count(*)=1 AND bool_and(inicio=d+time '21:00') FROM photo_agenda);
       END IF;
      WHEN 16 THEN
       IF a='N' THEN ok:=pg_temp.nega(format('photo_marcar_feita(%L)',iniciada)); ELSE ok:=(photo_marcar_feita(iniciada)->>'valor_congelado')::numeric=150; ok:=ok AND EXISTS(SELECT FROM photo_sessions WHERE id=iniciada AND status='feita'); END IF;
      WHEN 17 THEN
       IF a='N' THEN ok:=pg_temp.nega(format('photo_marcar_cobrado(%L,true)',feita)) AND pg_temp.nega(format('photo_marcar_cobrado(%L,false)',feita)); ELSE
        ok:=photo_marcar_cobrado(feita,true); ok:=ok AND EXISTS(SELECT FROM photo_sessions WHERE id=feita AND cobranca_status='cobrado');
        ok:=ok AND NOT photo_marcar_cobrado(feita,false); ok:=ok AND EXISTS(SELECT FROM photo_sessions WHERE id=feita AND cobranca_status='a_cobrar'); END IF;
      WHEN 18 THEN ok:=pg_temp.nega('photo_faixa_salvar(''livre'',now()+interval ''2h'',now()+interval ''3h'')')
       AND pg_temp.err('update photo_sessions set inicio=now(),status=''feita''')='42501' AND pg_temp.err('delete from photo_sessions')='42501' AND pg_temp.err('select * from photo_history')='42501';
      WHEN 19,20 THEN
       q:=CASE l.linha WHEN 19 THEN 'photo_sessions' ELSE 'photo_vouchers' END;
       IF u IS NULL THEN ok:=pg_temp.nega('* from '||q); ELSE
        EXECUTE 'select jsonb_agg(to_jsonb(s) order by id) from '||q||' s' INTO j;
        ok:=j IS NOT DISTINCT FROM (CASE l.linha WHEN 19 THEN ids ELSE vs END) AND (a='N')=(j IS NULL);
       END IF;
     END CASE;
     RESET ROLE;
     ok:=ok AND (a<>'N' OR (col IN ('D','F') AND l.linha IN (11,14)) OR ant=pg_temp.estado());
     RAISE SQLSTATE 'ZX001';
    EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
    END;
    PERFORM pg_temp.ok(ok,nome);
   END LOOP;
   SELECT jsonb_agg(to_jsonb(r)) INTO j FROM r;
   RAISE SQLSTATE 'ZX002';
  EXCEPTION WHEN SQLSTATE 'ZX002' THEN NULL;
  END;
  TRUNCATE r; INSERT INTO r SELECT * FROM jsonb_populate_recordset(null::pg_temp.r,j);
 END LOOP;
END $$;
