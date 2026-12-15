-- Locação F1, 20x16 + 8; protocolo kit v3.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa um comando e devolve só o SQLSTATE do erro (ou NULL se passou). Nunca devolve a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Conta linhas visíveis de uma consulta (para "vê / não vê" sem imprimir dados).
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
-- Age como um usuário logado (mesmo efeito do JWT no PostgREST).
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('role', 'authenticated', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text) TO authenticated;

create temp table matriz(n integer,papel text,celulas text);
insert into matriz values
 (1,'Administrador','VVVVVVVVVVNVNNVV'),
 (2,'Administrador principal','VVVVVVVVVVNVNNVV'),
 (3,'Corretor responsável','PPPPPPNPVPPNPPPP'),
 (4,'Outro corretor','NNNNNNNNVNNNNNNN'),
 (5,'Gestora (só Locação)','VVVVVVNNVNNNNNVV'),
 (6,'Contratos (só Locação)','VVVVVVVVVNNVNNNN'),
 (7,'Vistoria (só Locação)','VVVNVNNNVNNNNNNN'),
 (8,'Quem pediu (corretor da ficha)','PPPPPPNPVPPNPPPP'),
 (9,'Staff','VVVVVNNNNNNNNNNN'),
 (10,'Financeiro global','VVVNNNNNNNNNNNNN'),
 (11,'Financeiro só Locação, não dono','NNNNNNNNVNNNNNNN'),
 (12,'Gestor líder','EEENNNNNVNNNNNNN'),
 (13,'Team Leader líder','EEENNNNNVNNNNNNN'),
 (14,'Gestor não líder','NNNNNNNNVNNNNNNN'),
 (15,'TL não líder','NNNNNNNNVNNNNNNN'),
 (16,'Jurídico','NNNNNNNNNNNNNNNN'),
 (17,'Administrador de B contra A','NNNNNNNNNNNNNNNN'),
 (18,'Sem login (anon)','NNNNNNNNNNNNNNNN'),
 (19,'Inativo','NNNNNNNNNNNNNNNN'),
 (20,'Módulo desligado','NNNNNNNNNNNNNNNN');

-- Oráculo privilegiado separado da chamada. A exceção ZX001 desfaz cada célula positiva.
create function pg_temp.confere(b boolean,msg text) returns void language plpgsql as $$begin
 if b is not true then raise exception 'Subcaso: %',msg; end if; end$$;
create function pg_temp.rev(i uuid) returns uuid language sql as $$select revisao from loc_ciclo.ficha where loc=i$$;
create function pg_temp.foto(i uuid) returns text language sql as $$
 select md5(concat((select to_jsonb(l) from locacoes l where id=i),(select to_jsonb(f) from loc_ciclo.ficha f where loc=i),
  (select count(*) from loc_ciclo.operacoes),(select count(*) from loc_ciclo.limpezas),(select count(*) from locacoes),
  (select count(*) from locacao_eventos),(select count(*) from locacao_avisos),(select count(*) from locacao_garantia_pedidos)))$$;
create function pg_temp.tenta(n int,i uuid,cmd text,erro text default null,v uuid default null) returns jsonb language plpgsql as $$
declare antes text:=pg_temp.foto(i); r jsonb; cod text;
begin
 perform ensaio.login(n,coalesce(v,pg_temp.rev(i)));
 perform pg_temp.confere(current_user=case when n=18 then 'anon' else 'authenticated' end and auth.uid() is not distinct from case when n<>18 then ensaio.id(n) end,'sessão');
 begin execute 'select to_jsonb('||cmd||')' into r; exception when insufficient_privilege or invalid_parameter_value or object_not_in_prerequisite_state then cod:=sqlstate; end;
 reset role;
 if cod is distinct from erro then raise exception 'ator %, RPC %, esperado %, obtido %',n,split_part(cmd,'(',1),erro,cod; end if;
 if erro is not null then perform pg_temp.confere(pg_temp.foto(i)=antes,'sem efeito'); end if;
 return r;
end$$;
create function pg_temp.nova(n int,salvar boolean default false,enviar boolean default false) returns uuid language plpgsql as $$
declare i uuid;
begin
 i:=(pg_temp.tenta(n,null,$q$locacao_criar('casa')$q$)->>'id')::uuid;
 if salvar then perform pg_temp.tenta(n,i,format('locacao_salvar_pre(%L,ensaio.dados())',i)); end if;
 if enviar then perform pg_temp.tenta(n,i,format('locacao_enviar_pre(%L)',i)); end if;
 return i;
end$$;
create function pg_temp.ciclo(n int,i uuid,acao text,erro text default null,v uuid default null,op uuid default gen_random_uuid()) returns jsonb language plpgsql as $$
begin return pg_temp.tenta(n,i,format('locacao_%s(%L,%L,%s%L)',acao,i,coalesce(v,pg_temp.rev(i)),case when acao='excluir' then '''true''::jsonb,' else '' end,op),erro); end$$;
create function pg_temp.nega_excluir(i uuid,n int default 3) returns void language plpgsql as $$begin
 perform pg_temp.ciclo(n,i,'excluir','42501');
 perform pg_temp.confere(pg_temp.tenta(n,i,format('locacao_detalhe(%L)',i))#>>'{ciclo,excluir}'='false','sem excluir'); end$$;
create function pg_temp.completa(i uuid) returns uuid language plpgsql as $$
declare o uuid:=ensaio.id(101); raiz text:=o||'/'||i||'/'; t uuid; p uuid; d uuid;
begin
 update locacoes set etapa='documentacao' where id=i;
 insert into locacao_garantia_trocas(organization_id,locacao_id,de_garantia,para_garantia,de_tipo,para_tipo,de_sem_adm,para_sem_adm,motivo,etapa_antes,etapa_depois,campos_arquivados)
 values(o,i,'caucao','seguro_fianca','residencial','residencial',false,false,'mudança teste','minuta','documentacao','{"restrito":1}') returning id into t;
 perform ensaio.arquivos(i);
 select id into strict d from locacao_docs_finais where locacao_id=i;
 insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo,arquivado_troca_id) values(o,i,'Anterior',raiz||'old','antigo.pdf',t);
 insert into locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id) values(o,i,'documentacao','corretor','Cópia do RG — Morador',ensaio.id(3));
 insert into locacao_anexos(organization_id,locacao_id,tipo,storage_path,nome_arquivo,arquivado_troca_id) values(o,i,'apolice',raiz||'velha','velha.pdf',t);
 insert into locacao_docs_finais_envios(organization_id,locacao_id,doc_final_id,tipo,sha256,destinatario,origem,telefone_final,status) values(o,i,d,'laudo',repeat('a',64),'locatario','auto','0011','enviado');
 insert into locacao_andamentos(organization_id,locacao_id,etapa,texto) values(o,i,'documentacao','andamento teste');
 insert into locacao_garantia_pedidos(organization_id,locacao_id,de_garantia,para_garantia,motivo,pedido_por) select o,i,'seguro_fianca','fiador','pedido teste',corretor_id from locacoes where id=i returning id into p;
 return p;
end$$;

do $$declare l record; i uuid; alvo uuid; pre uuid; arq uuid; fech uuid; ped uuid; j int; dono int; col text; sim boolean; ve boolean;
 d jsonb; z jsonb; a jsonb; b jsonb; c jsonb; hist jsonb; espera text; resposta jsonb; ver boolean; fatia text; o uuid:=ensaio.id(101);
 provas int[]; campos text[]:=string_to_array('L D H M F T X Q C I J R K Excluir Arquivar Reabrir',' ');
begin
 perform pg_temp.ciclo(3,ensaio.id(307),'excluir','42501');
 insert into loc_ciclo.portas values(o,true,true,true,true);
 for l in select * from matriz order by n loop
  perform pg_temp.confere(exists(select from ensaio.atores e left join user_roles u on u.user_id=e.uid and u.organization_id=e.org left join locacao_papeis lp on lp.organization_id=e.org and lp.user_id=e.uid where e.n=l.n and u.role is not distinct from e.geral and lp.papel is not distinct from e.interno),'papel');
  provas:=array_fill(0,array[16]);
  for lado in 1..case when l.n in (3,8,12,13) then 2 else 1 end loop
   begin
    dono:=case when lado=2 then 4 when l.n=8 then 8 else 3 end;
    pre:=pg_temp.nova(dono,true); i:=pg_temp.nova(dono,true,true); ped:=pg_temp.completa(i);
    arq:=pg_temp.nova(dono,true,true); perform pg_temp.ciclo(1,arq,'arquivar');
    fech:=pg_temp.nova(dono,true,true); perform pg_temp.tenta(5,fech,format('locacao_gestora_decidir(%L,false,''justificativa'')',fech));
    if l.n=20 then update organization_modules set enabled=false where organization_id=o; end if;
    ve:=left(l.celulas,1)='V' or (lado=1 and left(l.celulas,1) in ('P','E'));
    espera:=case when not ve then '42501' end;
    a:=pg_temp.tenta(l.n,i,'locacao_lista()',case when l.n in (18,19,20) then '42501' end);
    foreach alvo in array array[pre,i,arq,fech] loop
     select x into b from jsonb_array_elements(a)x where x->>'id'=alvo::text;
     d:=pg_temp.tenta(l.n,alvo,format('locacao_detalhe(%L)',alvo),espera);
     perform pg_temp.confere(case when ve then b->>'id'=alvo::text and b->>'codigo' is not null and b->>'corretor_nome'='Papel '||dono
      and (b#>>'{ciclo,arquivada}')::boolean=(alvo=arq) and (b->>'situacao'='encerrada')=(alvo=fech) and not b?'ficha'
      and b->'ciclo'=d->'ciclo' and d->>'id'=alvo::text and d#>>'{candidato,nome}'='Teste Fictício' and d->>'endereco'='Rua Teste 999'
      and d->>'etapa'=b->>'etapa' and b?'etapa_desde' and (alvo<>fech or d->>'motivo_devolucao'='justificativa')
      and d::text !~ '(storage_path|token_hash|loc_ciclo|prefixo|submissao)' else b is null and d is null end,'lista e detalhe');
     if ve then
      perform pg_temp.confere(d->'ciclo' ? 'revisao' and ((d#>>'{ciclo,revisao}') is not null)=(l.n in (1,2) or (l.n=5 and alvo<>pre) or (l.n=6 and alvo=i) or l.n=dono),'revisão limitada');
      if alvo=arq then perform pg_temp.confere(d->>'eventos' like '%Ficha arquivada%' and d#>>'{ciclo,arquivada_em}' is not null,'histórico de arquivo');end if;
     end if;
     if alvo=i then hist:=d; end if;
    end loop;
    z:=pg_temp.tenta(l.n,i,format('locacao_trocas_ler(%L)',i),espera);
    for j in 1..16 loop
     col:=campos[j]; fatia:=substr(l.celulas,j,1); sim:=fatia='V' or (lado=1 and fatia in ('P','E'));
     espera:=case when not sim then '42501' end;
     begin
      if col in ('L','D') then ver:=ve=sim;
      elsif col='H' then ver:=case when sim then hist#>>'{andamentos,0,texto}'='andamento teste' and hist->>'eventos' like '%Pré-análise enviada%' else hist is null end;
      elsif col='M' then ver:=coalesce(hist->>'documentos' like '%rg.pdf%',false)=sim and coalesce(hist->>'eventos' like '%Cópia do RG%',false)=sim;
       resposta:=pg_temp.tenta(l.n,i,format('locacao_moradores_ler(%L)',i),espera); ver:=ver and coalesce(resposta::text like '%Morador%',false)=sim;
      elsif col='F' then ver:=coalesce(hist#>>'{finais,0,nome_arquivo}'='final.pdf',false)=sim and coalesce(hist#>>'{finais,0,envios,0,telefone_final}'='0011',false)=sim;
      elsif col='T' then ver:=coalesce(z#>>'{trocas,0,motivo}'='mudança teste',false)=sim;
      elsif col='X' then ver:=coalesce(z::text like '%restrito%',false)=sim and coalesce(z::text like '%antigo.pdf%',false)=sim and coalesce(z::text like '%velha.pdf%',false)=sim;
      elsif col='Q' then ver:=coalesce(z#>>'{pedido_aberto,motivo}'='pedido teste',false)=sim and (not sim or (z#>>'{pedido_aberto,meu}')::boolean=(l.n=dono) and z#>>'{pedido_aberto,pedido_por_nome}'='Papel '||dono and z#>>'{pedido_aberto,pedido_em}' is not null);
      elsif col='C' then
       resposta:=pg_temp.tenta(l.n,i,'locacao_criar()',case when l.n<>17 then espera end);
       ver:=exists(select from locacoes where id=(resposta->>'id')::uuid and organization_id=o and corretor_id=ensaio.id(l.n))=sim;
       if l.n=17 then ver:=ver and exists(select from locacoes where id=(resposta->>'id')::uuid and organization_id=ensaio.id(102)); end if;
      elsif col='I' then
       perform pg_temp.tenta(l.n,pre,format('locacao_salvar_pre(%L,''{"aluguel":1300}'')',pre),espera);
       ver:=(select (aluguel=1300)=sim from locacoes where id=pre);
       perform pg_temp.tenta(l.n,pre,format('locacao_enviar_pre(%L)',pre),espera);
       ver:=ver and (select (etapa='aprovacao')=sim from locacoes where id=pre);
      elsif col='J' then
       update locacao_garantia_pedidos set estado='cancelado',resolvido_em=now(),resolvido_por=ensaio.id(dono) where id=ped;
       perform pg_temp.tenta(l.n,i,format('locacao_troca_pedir(%L,''{"garantia":"fiador","motivo":"pedido novo"}'')',i),espera);
       ver:=exists(select from locacao_garantia_pedidos where locacao_id=i and pedido_por=ensaio.id(l.n) and estado='aberto')=sim;
      elsif col in ('R','K') then
       perform pg_temp.tenta(l.n,i,case when col='K' then format('locacao_troca_pedido_cancelar(%L)',ped) else format('locacao_troca_pedido_recusar(%L,''motivo teste'')',ped) end,espera);
       ver:=(select estado=case when not sim then 'aberto' when col='K' then 'cancelado' else 'recusado' end from locacao_garantia_pedidos where id=ped);
      else
       alvo:=case col when 'Excluir' then pre when 'Arquivar' then i else arq end;
       if ve then
        c:=pg_temp.tenta(l.n,alvo,format('locacao_detalhe(%L)',alvo))->'ciclo';
        perform pg_temp.confere((c->>lower(col))::boolean=sim and (not sim or c->>'revisao' is not null),'projeção');
       end if;
       resposta:=pg_temp.ciclo(l.n,alvo,lower(col),espera);
       ver:=case when not sim then resposta is null when col='Excluir' then not exists(select from locacoes where id=alvo) and resposta?'recibo'
        else (select (arquivada is null)=(col='Reabrir') from loc_ciclo.ficha where loc=alvo) and exists(select from locacao_eventos where locacao_id=alvo and papel='ciclo' and ator_id=ensaio.id(l.n)) end;
       if col='Reabrir' and l.n<>20 then
        perform pg_temp.ciclo(1,fech,'arquivar'); perform pg_temp.ciclo(l.n,fech,'reabrir',espera);
        ver:=ver and (select (etapa='pre_analise' and devolvida)=sim from locacoes where id=fech);
       end if;
      end if;
      perform pg_temp.confere(ver,col||' '||l.n||' lado '||lado);
      provas[j]:=provas[j]+1;
      raise sqlstate 'ZX001';
     exception when sqlstate 'ZX001' then null; end;
    end loop;
    if ve then
     perform pg_temp.confere(hist#>>'{minutas,0,nome_arquivo}'='minuta.pdf' and hist#>>'{anexos,0,nome_arquivo}'='atual.pdf' and hist::text like '%comum.pdf%','vigentes');
    end if;
    raise sqlstate 'ZX002';
   exception when sqlstate 'ZX002' then null; end;
  end loop;
  for j in 1..16 loop perform pg_temp.ok(provas[j]=case when l.n in (3,8,12,13) then 2 else 1 end,campos[j]||': '||l.papel); end loop;
 end loop;
end$$;
-- Extras: abortar no primeiro subcaso errado, sem contar a etiqueta.
create function pg_temp.rejeitar(i uuid) returns void language plpgsql as $$begin
 perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,false,''orientação original'')',i)); end$$;
create function pg_temp.serv(i uuid,m text,k uuid) returns jsonb language plpgsql as $$declare b jsonb;begin
 set local role service_role; b:=locacao_ciclo_servico(i,m,k); reset role; return b; end$$;
do $$declare i uuid; v uuid; o uuid:=ensaio.id(101); j int; a jsonb; b jsonb; op uuid; e text; chave uuid; arq jsonb; raiz text; token text; t timestamptz; doc uuid; cli uuid; resp jsonb;
begin
 perform pg_temp.confere((select envio='incerta' from loc_ciclo.ficha where loc=ensaio.id(301)) and (select count(*)=5 from loc_ciclo.ficha where envio='enviada' and loc in(select ensaio.id(x) from generate_series(302,306)x)),'legado');
 for j in 301..306 loop perform pg_temp.nega_excluir(ensaio.id(j)); end loop;
 perform pg_temp.confere((select envio='nunca' from loc_ciclo.ficha where loc=ensaio.id(307)),'abertura');
 for j in 304..305 loop
  i:=ensaio.id(j); perform pg_temp.ciclo(5,i,'arquivar');
  perform pg_temp.ciclo(5,i,'reabrir',case when j=304 then '42501' end);
  perform pg_temp.confere((select (situacao='ativa')=(j=305) from locacoes where id=i),'causa');
 end loop;
 perform pg_temp.confere(pg_temp.err('update loc_ciclo.ficha set envio=''nunca'' where loc=ensaio.id(305)')='42501' and pg_temp.err('delete from loc_ciclo.ficha where loc=ensaio.id(305)')='42501','imutável');
 perform pg_temp.ok((select primeira is not null from loc_ciclo.ficha where loc=ensaio.id(305)),'legado');

 i:=pg_temp.nova(3); v:=pg_temp.rev(i);op:=gen_random_uuid();
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'22023');
 perform pg_temp.ciclo(3,i,'arquivar','42501'); perform pg_temp.ciclo(3,i,'reabrir','42501');
 a:=pg_temp.ciclo(3,i,'excluir',null,v,op); b:=pg_temp.ciclo(3,i,'excluir',null,v,op);
 perform pg_temp.confere(a=b and a?'recibo' and not exists(select from locacoes where id=i),'recibo idempotente');
 perform pg_temp.tenta(1,i,format('locacao_recibo(%L)',a->>'recibo'),'42501');
 perform pg_temp.confere(pg_temp.tenta(3,i,format('locacao_recibo(%L)',a->>'recibo'))='{"estado":"pendente"}' and pg_temp.serv(null,'limpar',null) is null,'pré-commit');
 i:=pg_temp.nova(3,true); v:=pg_temp.rev(i); raiz:=o||'/'||i||'/';
 perform pg_temp.tenta(3,i,format('locacao_pre_links_modo(%L,''cliente'')',i));
 token:=pg_temp.tenta(3,i,format('locacao_pre_links_emitir(%L,''locatario'')',i))->>'token';
 perform pg_temp.ciclo(3,i,'excluir','42501',v);
 set local role service_role;
 a:=locacao_pre_link_salvar(token,repeat('a',64),ensaio.dados()->'candidato');
 b:=locacao_pre_link_enviar(token,repeat('a',64));reset role;
 perform pg_temp.confere(a->>'ok'='true' and b->>'ok'='true','resposta não é envio');
 v:=pg_temp.rev(i);
 insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo,removido_em)
 select o,i,locacao_pre_item_renda(l),raiz||'comprovante.pdf','arquivo',now() from locacoes l where id=i returning id into doc;
 insert into locacao_doc_leituras(documento_id,organization_id,locacao_id,status) values(doc,o,i,'ok');
 perform pg_temp.ciclo(3,i,'excluir','42501',v); perform pg_temp.ciclo(3,i,'excluir');
 perform pg_temp.ok(not exists(select from locacao_pre_links where locacao_id=i) and not exists(select from locacao_doc_leituras where locacao_id=i) and exists(select from locacao_link_tentativas where ip_hash=repeat('a',64)),'rascunhos');

 i:=pg_temp.nova(3,true,true);
 foreach e in array string_to_array('aprovacao documentacao conferencia minuta assinatura pos_assinatura chaves comissao',' ') loop
  update locacoes set etapa=e where id=i;
  perform pg_temp.nega_excluir(i);
  perform pg_temp.confere(pg_temp.err(format('delete from locacoes where id=%L',i))='42501' and exists(select from locacoes where id=i),'DELETE');
 end loop;
 perform pg_temp.ok(pg_temp.err(format('delete from organizations where id=%L',o))='42501' and exists(select from locacoes where id=i),'proibicoes');

 i:=pg_temp.nova(3,true,true);v:=pg_temp.rev(i);select primeira into t from loc_ciclo.ficha where loc=i;
 perform pg_temp.nega_excluir(i);perform pg_temp.rejeitar(i);perform pg_temp.nega_excluir(i);
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'22023');
 perform pg_temp.ciclo(5,i,'arquivar'); perform pg_temp.nega_excluir(i);
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'22023');
 perform pg_temp.ciclo(1,i,'reabrir'); perform pg_temp.nega_excluir(i);
 perform pg_temp.confere((select situacao='ativa' and etapa='pre_analise' and devolvida and motivo_devolucao='orientação original' and etapa_desde>=t from locacoes where id=i)
  and (select count(*)=1 and bool_and(evento='correcao_pre' and destinatario_id=ensaio.id(3) and texto not like '%original%') from locacao_avisos where locacao_id=i),'reativada');
 perform pg_temp.tenta(3,i,format('locacao_salvar_pre(%L,''{"endereco":""}'')',i));
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'22023');
 perform pg_temp.confere((select count(*)=1 from locacao_avisos where locacao_id=i),'falha sem aviso');
 perform pg_temp.tenta(3,i,format('locacao_salvar_pre(%L,ensaio.dados())',i));perform pg_temp.nega_excluir(i);
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i)); perform pg_temp.nega_excluir(i);
 perform pg_temp.confere((select count(*)=1 from locacao_avisos where locacao_id=i and evento='reenvio_pre' and destinatario_id=ensaio.id(5)),'reenvio');
 set local role service_role;
 perform pg_temp.confere((select count(*)=1 and bool_and(evento='reenvio_pre' and ativo) from locacao_avisos_reservar(i)),'vez');
 perform pg_temp.confere(not exists(select from locacao_avisos_reservar(i)),'duplicata');reset role;
 perform pg_temp.ciclo(1,i,'arquivar','42501');
 perform locacao_avisos_concluir((select id from locacao_avisos where locacao_id=i and evento='reenvio_pre'),'enviado');
 perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i),'42501',v);
 perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i));perform pg_temp.nega_excluir(i);
 select to_jsonb(l) into a from locacoes l where id=i;
 perform pg_temp.ciclo(3,i,'arquivar');perform pg_temp.nega_excluir(i);perform pg_temp.ciclo(3,i,'reabrir');perform pg_temp.nega_excluir(i);
 perform pg_temp.confere((select to_jsonb(l)=a and etapa='documentacao' and not devolvida and motivo_devolucao is null from locacoes l where id=i)
 and (select primeira=t from loc_ciclo.ficha where loc=i) and (select count(*) filter(where descricao='Pré-análise enviada à gestora')=2 and count(*) filter(where descricao like 'Pré-análise REPROVADA%original' and ator_id=ensaio.id(5))=1 and count(*) filter(where descricao like 'Reaberta na Pré%')=1 and count(*) filter(where descricao like 'Ficha reaberta%')=1 and count(*) filter(where descricao='Pré-análise APROVADA')=1 from locacao_eventos where locacao_id=i),'histórico');
 update locacoes set etapa='comissao',chave_em=current_date where id=i;
 select to_jsonb(x) into b from locacao_contratos x where locacao_id=i;
 perform pg_temp.ciclo(1,i,'arquivar');
 arq:=pg_temp.tenta(1,i,$q$locacao_consultar_imovel('TESTE123')$q$);
 perform pg_temp.confere(arq#>>'{0,status}'='alugado' and arq#>>'{0,arquivadas}'='1' and arq#>>'{0,processos_ativos}'='0','alugado');
 perform pg_temp.ciclo(1,i,'reabrir');
 perform pg_temp.confere(b is not null and (select to_jsonb(x)=b from locacao_contratos x where locacao_id=i),'financeiro');
 -- A baixa independente continua autorizada no arquivo. Não depende do retorno da ficha.
 i:=pg_temp.nova(3,true,true);
 insert into locacao_intermediacoes(locacao_id,organization_id,valor,vencimento) values(i,o,200,current_date);
 perform pg_temp.ciclo(3,i,'arquivar');
 arq:=pg_temp.tenta(1,i,$q$locacao_consultar_imovel('TESTE123')$q$);
 perform pg_temp.confere(arq#>>'{0,status}'='pre_analise' and arq#>>'{0,arquivadas}'='1' and arq#>>'{0,processos_ativos}'='0' and arq#>'{0,codigos}'='[]'::jsonb,'dois processos');
 perform pg_temp.tenta(3,i,format('locacao_fin_intermediacao_receber(%L,current_date-1)',i),'42501');
 perform pg_temp.tenta(1,i,format('locacao_fin_intermediacao_receber(%L,current_date-1)',i));
 perform pg_temp.confere((select status='recebida' and valor=200 from locacao_intermediacoes where locacao_id=i),'baixa independente');
 for j in 5..7 loop
  i:=pg_temp.nova(j,true,true); perform pg_temp.rejeitar(i);perform pg_temp.ciclo(1,i,'arquivar');perform pg_temp.ciclo(1,i,'reabrir');
  perform pg_temp.confere((select count(*)=1 and bool_and(destinatario_id=ensaio.id(j)) from locacao_avisos where locacao_id=i),'titular sem corretor');
  perform pg_temp.tenta(j,i,format('locacao_salvar_pre(%L,ensaio.dados())',i));perform pg_temp.tenta(j,i,format('locacao_enviar_pre(%L)',i));
  perform pg_temp.rejeitar(i); perform pg_temp.ciclo(5,i,'arquivar');perform pg_temp.ciclo(5,i,'reabrir');
  perform pg_temp.confere((select count(*)=2 from locacao_avisos where locacao_id=i and evento='correcao_pre'),'segunda reprovação');
 end loop;
 update locacao_config set reprovada_volta_ao_corretor=true;
 i:=pg_temp.nova(3,true,true);perform pg_temp.rejeitar(i);select to_jsonb(l) into a from locacoes l where id=i;
 perform pg_temp.ciclo(1,i,'arquivar');perform pg_temp.ciclo(1,i,'reabrir');
 perform pg_temp.ok((select to_jsonb(l)=a and devolvida from locacoes l where id=i) and not exists(select from locacao_avisos where locacao_id=i and evento='correcao_pre'),'jornada');
end$$;

-- Mesma etapa após reabrir: a revisão é da aba, não uma releitura automática no servidor.
create function pg_temp.convite_vigente(i uuid,e text,velha uuid) returns void language plpgsql as $$
declare detalhe text:=format('locacao_detalhe(%L)',i); emitir text:=format('%slinks_emitir(%L,''locatario'')',e,i);
 cancelar text:=format('%slinks_modo(%L,''corretor'')',e,i); cmd text; vigente text; novo text;
 reaberta uuid; v uuid; antes text; cod text; leitura jsonb; ator int;
begin
 reaberta:=(pg_temp.tenta(3,i,detalhe)#>>'{ciclo,revisao}')::uuid;
 perform pg_temp.confere(reaberta=pg_temp.rev(i) and reaberta<>velha,'revisão da reabertura');
 vigente:=pg_temp.tenta(3,i,emitir,null,reaberta)->>'token';
 perform pg_temp.confere(pg_temp.rev(i)<>reaberta,'emissão avança revisão');
 -- Mesmo com a revisão certa, outro corretor, admin B e anon não podem escrever.
 foreach ator in array array[4,17,18] loop
  perform pg_temp.tenta(ator,i,emitir,'42501');
  perform pg_temp.tenta(ator,i,cancelar,'42501');
 end loop;
 antes:=pg_temp.foto(i);
 -- Inclui a aba da própria reabertura, já superada pela emissão, e o desligamento posterior.
 foreach v in array array[velha,reaberta,null::uuid] loop
  foreach cmd in array array[emitir,cancelar] loop
   perform ensaio.login(3,v);
   if v is null then perform set_config('request.headers','{}',true); end if;
   perform pg_temp.confere(current_user='authenticated' and auth.uid()=ensaio.id(3)
     and (current_setting('request.headers')::jsonb->>'x-locacao-revisao') is not distinct from v::text,'aba original');
   cod:=pg_temp.err('select '||cmd);
   reset role;
   perform pg_temp.confere(cod='42501' and pg_temp.foto(i)=antes,'escrita obsoleta sem efeito');
   set local role service_role;
   execute format('select %slink_ler($1,repeat(''c'',64))',e) into leitura using vigente;
   reset role;
   perform pg_temp.confere(leitura->>'ok'='true','convite vigente preservado');
  end loop;
 end loop;
 v:=(pg_temp.tenta(3,i,detalhe)#>>'{ciclo,revisao}')::uuid;
 perform pg_temp.confere(v=pg_temp.rev(i),'revisão para reemitir');
 novo:=pg_temp.tenta(3,i,emitir,null,v)->>'token';
 execute format('select %slink_ler($1,repeat(''c'',64))',e) into leitura using vigente;
 perform pg_temp.confere(leitura='{"ok":false}','reemitir invalida anterior');
 execute format('select %slink_ler($1,repeat(''c'',64))',e) into leitura using novo;
 perform pg_temp.confere(leitura->>'ok'='true','reemitir com revisão atual');
 v:=(pg_temp.tenta(3,i,detalhe)#>>'{ciclo,revisao}')::uuid;
 perform pg_temp.confere(v=pg_temp.rev(i),'revisão para cancelar');
 perform pg_temp.confere(pg_temp.tenta(3,i,cancelar,null,v)='true','modo com revisão atual');
 execute format('select %slink_ler($1,repeat(''c'',64))',e) into leitura using novo;
 perform pg_temp.confere(leitura='{"ok":false}','cancelamento legítimo');
end$$;

-- #4242. Inclui os documentos, não só os contadores e a revisão da ficha.
create function pg_temp.foto_arquivos(i uuid) returns jsonb language sql as $$
 select jsonb_build_array(pg_temp.foto(i),
  (select jsonb_agg(d order by id) from locacao_documentos d where locacao_id=i),
  (select jsonb_agg(a order by id) from locacao_anexos a where locacao_id=i),
  (select jsonb_agg(m order by id) from locacao_minutas m where locacao_id=i),
  (select jsonb_agg(t order by id) from locacao_minuta_textos t where locacao_id=i),
  (select jsonb_agg(f order by id) from locacao_docs_finais f where locacao_id=i),
  (select count(*) from locacao_docs_finais_envios where locacao_id=i),
  (select count(*) from loc_ciclo.reservas where loc=i))
$$;
create function pg_temp.aba(n int,i uuid) returns uuid language plpgsql as $$
declare c jsonb:=pg_temp.tenta(n,i,format('locacao_detalhe(%L)',i))->'ciclo';
begin
 perform pg_temp.confere((c->>'revisao')::uuid=pg_temp.rev(i),'revisão para quem opera');
 if n in (6,7) then perform pg_temp.confere(c @> '{"arquivar":false,"reabrir":false,"excluir":false}','sem gestão'); end if;
 return (c->>'revisao')::uuid;
end$$;
create function pg_temp.nega_arquivo(n int,i uuid,velha uuid,cmd text) returns void language plpgsql as $$
declare antes jsonb:=pg_temp.foto_arquivos(i); v uuid; ator int; cod text;
begin
 perform pg_temp.confere(velha<>pg_temp.rev(i),'aba obsoleta');
 foreach v in array array[velha,null::uuid] loop
  perform ensaio.login(n,v);
  if v is null then perform set_config('request.headers','{}',true); end if;
  cod:=pg_temp.err('select '||cmd);
  reset role;
  perform pg_temp.confere(cod='42501' and antes=pg_temp.foto_arquivos(i),'aba antiga ou ausente: '||split_part(cmd,'(',1));
 end loop;
 -- Revisão correta não dá acesso a outro corretor, leitor, admin B ou anon.
 foreach ator in array array[4,9,17,18] loop
  perform pg_temp.tenta(ator,i,cmd,'42501');
  perform pg_temp.confere(antes=pg_temp.foto_arquivos(i),'sem alteração por terceiro');
 end loop;
end$$;

do $$declare i uuid; renda text; doc uuid; caminho text; preparar text; remover text; registrar text;
 velha uuid; atual uuid; reserva jsonb; resposta jsonb; p3 boolean; n int; caso record; troca text; novo text;
begin
 update locacao_config set reprovada_volta_ao_corretor=false where organization_id=ensaio.id(101);
 foreach p3 in array array[true,false] loop
  i:=pg_temp.nova(3);
  perform pg_temp.tenta(3,i,format($q$locacao_salvar_pre(%L,jsonb_set(ensaio.dados()||'{"garantia":"caucao","pre_renda_tipo":"extratos"}'::jsonb,'{candidato,renda}','"5000"'))$q$,i));
  select locacao_pre_item_renda(l) into strict renda from locacoes l where id=i;
  preparar:=format('locacao_documento_preparar(%L,%L,''pdf'')',i,renda);
  caminho:=pg_temp.tenta(3,i,preparar)->>'path';
  insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
  doc:=(pg_temp.tenta(3,i,format('locacao_documento_registrar(%L,%L,%L,''atual.pdf'')',i,renda,caminho))->>'id')::uuid;
  remover:=format('locacao_documento_remover(%L)',doc);
  perform pg_temp.confere((select locacao_pre_exige_renda(l) and locacao_pre_renda_completa(l) from locacoes l where id=i),'comprovante obrigatório');
  velha:=pg_temp.aba(3,i);
  if p3 then
   caminho:=pg_temp.tenta(3,i,preparar,null,velha)->>'path';
   perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i)); perform pg_temp.rejeitar(i);
  else
   perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i));
   perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i));
   velha:=pg_temp.aba(3,i); caminho:=pg_temp.tenta(3,i,preparar,null,velha)->>'path';
  end if;
  perform pg_temp.ciclo(5,i,'arquivar');
  perform pg_temp.tenta(3,i,remover,case when p3 then '22023' else '42501' end,velha);
  resposta:=pg_temp.ciclo(5,i,'reabrir');
  perform pg_temp.confere((resposta->>'reativada')::boolean=p3,'destino da reabertura');
  -- O arquivo preparado na aba antiga já chegou ao catálogo sintético.
  insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
  registrar:=format('locacao_documento_registrar(%L,%L,%L,''tardio.pdf'')',i,renda,caminho);
  if not p3 then update loc_ciclo.portas set acoes=false where org=ensaio.id(101); end if;
  atual:=pg_temp.aba(3,i);
  perform pg_temp.nega_arquivo(3,i,velha,preparar);
  perform pg_temp.nega_arquivo(3,i,velha,registrar);
  perform pg_temp.nega_arquivo(3,i,velha,remover);
  perform pg_temp.confere(exists(select from locacao_documentos where id=doc and removido_em is null)
   and (select locacao_pre_renda_completa(l) from locacoes l where id=i),'renda preservada');
  perform pg_temp.confere(pg_temp.tenta(3,i,remover,null,atual)='true','remoção vigente');
  perform pg_temp.confere(pg_temp.rev(i)<>atual and exists(select from locacao_documentos where id=doc and removido_em is not null)
   and (not p3 or (select not locacao_pre_renda_completa(l) from locacoes l where id=i)),'remoção efetiva');
  perform pg_temp.nega_arquivo(3,i,atual,registrar);
  atual:=pg_temp.aba(3,i); caminho:=pg_temp.tenta(3,i,preparar,null,atual)->>'path';
  reserva:=pg_temp.serv(i,'upload',atual);
  perform pg_temp.confere((reserva->>'revisao')::uuid=pg_temp.rev(i) and atual<>pg_temp.rev(i),'sucessora atômica do upload');
  insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
  registrar:=format('locacao_documento_registrar(%L,%L,%L,''novo.pdf'')',i,renda,caminho);
  perform pg_temp.nega_arquivo(3,i,atual,registrar);
  perform pg_temp.serv(i,'consumir',(reserva->>'reserva')::uuid);
  resposta:=pg_temp.tenta(3,i,registrar,null,(reserva->>'revisao')::uuid);
  perform pg_temp.serv(i,'liberar',(reserva->>'reserva')::uuid);
  perform pg_temp.confere(exists(select from locacao_documentos where id=(resposta->>'id')::uuid and storage_path=caminho)
   and (select locacao_pre_renda_completa(l) from locacoes l where id=i),'registro atual');
  update loc_ciclo.portas set acoes=true where org=ensaio.id(101);
 end loop;

 for caso in select * from (values
  ('minuta',6,'minuta','''pdf''','anexo'),
  ('minuta',6,'minuta','''pdf''','gerada'),
  ('minuta',3,'anexo','''apolice'',''pdf''',null),
  ('assinatura',6,'final','''contrato_locacao''',null),
  ('chaves',7,'final','''laudo''',null)
 ) c(etapa,ator,tipo,args,origem) loop
  i:=pg_temp.nova(3,true,true); n:=caso.ator;
  update locacoes set etapa=caso.etapa where id=i;
  perform ensaio.arquivos(i);
  velha:=pg_temp.aba(n,i);
  preparar:=format('locacao_%s_preparar(%L,%s)',caso.tipo,i,caso.args);
  caminho:=pg_temp.tenta(n,i,preparar,null,velha)->>'path';
  perform pg_temp.ciclo(5,i,'arquivar'); perform pg_temp.ciclo(5,i,'reabrir');
  insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
  registrar:=case when caso.tipo='anexo' then format('locacao_anexo_registrar(%L,''apolice'',%L,''a.pdf'')',i,caminho)
   when caso.tipo='final' then format('locacao_final_registrar(%L,%s,%L,''f.pdf'',repeat(''b'',64))',i,caso.args,caminho)
   when caso.origem='anexo' then format('locacao_minuta_registrar(%L,%L,''m.pdf'',''anexo'')',i,caminho)
   else format($q$locacao_texto_guardar_gerada(%L,%L,'g.pdf','seguro_porto',0,'{"v":1,"paragrafos":[{"tipo":"p","trechos":[{"t":"Teste"}]}]}','abcdef12','{}')$q$,i,caminho) end;
  update loc_ciclo.portas set acoes=false where org=ensaio.id(101);
  atual:=pg_temp.aba(n,i);
  perform pg_temp.confere(pg_temp.tenta(9,i,format('locacao_detalhe(%L)',i))#>'{ciclo,revisao}'='null','leitor sem revisão');
  perform pg_temp.nega_arquivo(n,i,velha,preparar);
  perform pg_temp.nega_arquivo(n,i,velha,registrar);
  novo:=pg_temp.tenta(n,i,preparar,null,atual)->>'path';
  perform pg_temp.confere(novo<>caminho and starts_with(novo,ensaio.id(101)||'/'||i||'/'),'preparo atual');
  insert into storage.objects values('locacao-documentos',novo,'{"mimetype":"application/pdf"}');
  registrar:=replace(registrar,caminho,novo);
  caminho:=novo;
  resposta:=pg_temp.tenta(n,i,registrar,null,atual); doc:=(resposta->>'id')::uuid;
  perform pg_temp.confere((resposta->>'revisao_ficha')::uuid=pg_temp.rev(i) and pg_temp.rev(i)<>atual and case caso.tipo
   when 'minuta' then exists(select from locacao_minutas where id=doc and storage_path=caminho and versao=2)
   when 'anexo' then exists(select from locacao_anexos where id=doc and storage_path=caminho and arquivado_troca_id is null)
   else exists(select from locacao_docs_finais where id=doc and storage_path=caminho and sha256=repeat('b',64)) end,'novo arquivo vigente');
  if caso.tipo='anexo' then
   -- A troca também arquiva documentos e apólices diretamente.
   troca:=format($q$locacao_trocar_garantia(%L,'{"garantia":"loft","motivo":"troca teste","entendi":true}')$q$,i);
   perform pg_temp.nega_arquivo(6,i,velha,troca);
   resposta:=pg_temp.tenta(6,i,troca,null,pg_temp.aba(6,i));
   perform pg_temp.confere(resposta->>'ok'='true' and exists(select from locacao_anexos where id=doc and arquivado_troca_id=(resposta->>'troca_id')::uuid),'troca autorizada');
  end if;
  update loc_ciclo.portas set acoes=true where org=ensaio.id(101);
 end loop;
 update locacao_config set reprovada_volta_ao_corretor=true where organization_id=ensaio.id(101);
end$$;

-- #4258. pg_temp.tenta é para fixtures: aqui nunca completar a revisão da aba.
-- A foto privilegiada é só oráculo, nunca fonte de cabeçalho para a próxima RPC.
create function pg_temp.foto_cadeia(i uuid) returns jsonb language sql as $$
 select jsonb_build_array(
  (select jsonb_agg(a order by id) from locacao_andamentos a where locacao_id=i),
  (select jsonb_agg(p order by id) from locacao_garantia_pedidos p where locacao_id=i),
  (select to_jsonb(p) from locacao_parceiro_pagamento p where locacao_id=i),
  (select to_jsonb(x) from locacao_lancamentos x where locacao_id=i),
  (select to_jsonb(m) from locacao_moradores m where locacao_id=i),
  (select to_jsonb(m) from locacao_montagem m where locacao_id=i),
  (select to_jsonb(c) from locacao_contrato_dados c where locacao_id=i),
  (select jsonb_agg(d order by documento_id) from locacao_doc_leituras d where locacao_id=i),
  pg_temp.foto_arquivos(i))
$$;
create function pg_temp.passo(n int,i uuid,v uuid,cmd text,erro text default null) returns jsonb language plpgsql as $$
declare r jsonb; cod text; antes jsonb:=pg_temp.foto_cadeia(i);
begin
 perform ensaio.login(n,v);
 if v is null then perform set_config('request.headers','{}',true); end if;
 begin execute 'select '||cmd into r; exception when insufficient_privilege or invalid_parameter_value then cod:=sqlstate; end;
 reset role;
 if cod is distinct from erro then raise exception 'cadeia %, esperado %, obtido %',split_part(cmd,'(',1),erro,cod; end if;
 if erro is not null then perform pg_temp.confere(antes=pg_temp.foto_cadeia(i),'negativa sem efeito'); end if;
 return r;
end$$;
create function pg_temp.gravar(n int,i uuid,v uuid,cmd text) returns jsonb language plpgsql as $$
declare r jsonb; ator int;
begin
 perform pg_temp.passo(n,i,null,cmd,'42501');
 foreach ator in array array[4,9,17,18] loop
  perform pg_temp.passo(ator,i,v,cmd,case when ator=17 and starts_with(cmd,'locacao_leitura_preparar') then '22023' else '42501' end);
 end loop;
 r:=pg_temp.passo(n,i,v,cmd);
 perform pg_temp.confere((r->>'revisao_ficha')::uuid=pg_temp.rev(i) and pg_temp.rev(i)<>v,'sucessora: '||split_part(cmd,'(',1));
 perform pg_temp.passo(n,i,v,cmd,'42501');
 return r;
end$$;

do $$declare i uuid; v uuid; velha uuid; cmd text; tipo text; enviar text; item_atual text; preparar text; caminho text;
 r jsonb; reserva jsonb; leitura jsonb; p3 boolean; texto jsonb; rev int; acao text; guardar text;
begin
 update locacao_config set reprovada_volta_ao_corretor=false where organization_id=ensaio.id(101);
 foreach p3 in array array[false,true] loop
  i:=pg_temp.nova(3,true,p3);
  tipo:=format('locacao_imovel_tipo_definir(%L,''condominio'')',i);
  cmd:=format($q$locacao_salvar_pre(%L,jsonb_set(ensaio.dados()||'{"garantia":"caucao","pre_renda_tipo":"extratos"}'::jsonb,'{candidato,renda}','"5000"'))$q$,i);
  enviar:=format('locacao_enviar_pre(%L)',i);
  if p3 then
   perform pg_temp.rejeitar(i); perform pg_temp.ciclo(5,i,'arquivar'); perform pg_temp.ciclo(5,i,'reabrir');
  end if;
  v:=(pg_temp.passo(3,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
  if p3 then
   velha:=v;
   perform pg_temp.ciclo(5,i,'arquivar'); perform pg_temp.ciclo(5,i,'reabrir');
   perform pg_temp.passo(3,i,velha,tipo,'42501'); perform pg_temp.passo(3,i,velha,cmd,'42501');
   v:=(pg_temp.passo(3,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
  end if;
  r:=pg_temp.gravar(3,i,v,tipo); v:=(r->>'revisao_ficha')::uuid;
  perform pg_temp.confere(r @> '{"ok":true,"tipo":"residencial"}' and pg_temp.passo(3,i,v,tipo)=r,'mesmo tipo sem nova gravação');
  r:=pg_temp.gravar(3,i,v,cmd); v:=(r->>'revisao_ficha')::uuid;
  select locacao_pre_item_renda(l) into strict item_atual from locacoes l where id=i;
  preparar:=format('locacao_documento_preparar(%L,%L,''pdf'')',i,item_atual);
  caminho:=pg_temp.passo(3,i,v,preparar)->>'path';
  -- Outra aba salva entre preparo e reserva. A tentativa original não pode absorvê-la.
  begin
   perform pg_temp.passo(3,i,v,format('locacao_salvar_pre(%L,''{"aluguel":1300}'')',i));
   perform pg_temp.passo(3,i,v,preparar,'42501'); perform pg_temp.passo(3,i,v,enviar,'42501');
   set local role service_role;
   perform pg_temp.confere(pg_temp.err(format('select locacao_ciclo_servico(%L,''upload'',%L)',i,v))='42501','reserva intercalada');
   raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null; end;
  reserva:=pg_temp.serv(i,'upload',v);
  insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
  perform pg_temp.serv(i,'consumir',(reserva->>'reserva')::uuid);
  r:=pg_temp.gravar(3,i,(reserva->>'revisao')::uuid,format('locacao_documento_registrar(%L,%L,%L,''renda.pdf'')',i,item_atual,caminho));
  perform pg_temp.serv(i,'liberar',(reserva->>'reserva')::uuid);
  perform pg_temp.confere((select etapa='pre_analise' and locacao_pre_renda_completa(l) from locacoes l where id=i),'anexar não envia');
  -- Nova intenção explícita, depois de encerrar o upload. Só o salvar fornece o UUID do envio.
  v:=(pg_temp.passo(3,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
  r:=pg_temp.gravar(3,i,v,cmd);
  perform pg_temp.passo(3,i,v,enviar,'42501');
  perform pg_temp.passo(3,i,(r->>'revisao_ficha')::uuid,enviar);
  perform pg_temp.confere((select etapa='aprovacao' and not devolvida from locacoes where id=i),'enviar depois de salvar');
 end loop;
 update locacao_config set reprovada_volta_ao_corretor=true where organization_id=ensaio.id(101);

 -- Montagem → gerar e guardar, ou editor → salvar → regerar → salvar → guardar.
 select jsonb_build_object('v',1,'paragrafos',jsonb_agg(jsonb_build_object('tipo','p','trechos',jsonb_build_array(jsonb_build_object('t',t))))) into texto
 from unnest(array['LOCADOR: Exemplo','LOCATÁRIO: Teste','OBJETO DA LOCAÇÃO: Exemplo','PRAZO DA LOCAÇÃO: Exemplo','LOCADOR:','LOCATÁRIO:']) t;
 foreach acao in array array['gerada','editada'] loop
  i:=pg_temp.nova(3,true,true);
  update locacoes set etapa='minuta' where id=i;
  insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
   select l.organization_id,i,t,l.organization_id||'/'||i||'/'||gen_random_uuid()||'.pdf','teste.pdf'
   from locacoes l cross join lateral unnest(locacao_docs_faltando(l)) t where l.id=i;
  velha:=(pg_temp.passo(6,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
  perform pg_temp.ciclo(5,i,'arquivar'); perform pg_temp.ciclo(5,i,'reabrir');
  v:=(pg_temp.passo(6,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
  cmd:=format($q$locacao_montagem_salvar(%L,'{"numero":"1"}')$q$,i);
  perform pg_temp.passo(6,i,velha,cmd,'42501');
  r:=pg_temp.gravar(6,i,v,cmd); v:=(r->>'revisao_ficha')::uuid;
  if acao='editada' then
   rev:=0;
   foreach tipo in array array['rascunho_salvar','regerar','rascunho_salvar'] loop
    cmd:=format($q$locacao_texto_%s(%L,%L,%s,'seguro_porto',0,'abcdef12','{}')$q$,tipo,i,texto,rev);
    perform pg_temp.passo(6,i,velha,cmd,'42501');
    r:=pg_temp.gravar(6,i,v,cmd); v:=(r->>'revisao_ficha')::uuid;
    perform pg_temp.confere(jsonb_typeof(r->'revisao')='number' and (r->>'revisao')::int>rev,'revisão numérica independente');
    rev:=(r->>'revisao')::int;
    perform pg_temp.passo(6,i,v,cmd,'22023');
   end loop;
  end if;
  preparar:=format('locacao_minuta_preparar(%L,''pdf'')',i);
  begin
   perform pg_temp.ciclo(5,i,'arquivar'); perform pg_temp.ciclo(5,i,'reabrir');
   perform pg_temp.passo(6,i,v,preparar,'42501');
   raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null; end;
  caminho:=pg_temp.passo(6,i,v,preparar)->>'path'; reserva:=pg_temp.serv(i,'upload',v);
  insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
  perform pg_temp.serv(i,'consumir',(reserva->>'reserva')::uuid);
  guardar:=case when acao='gerada' then format($q$locacao_texto_guardar_gerada(%L,%L,'g.pdf','seguro_porto',0,%L,'abcdef12','{}')$q$,i,caminho,texto)
   else format($q$locacao_texto_guardar(%L,%s,%L,'e.pdf','abcdef12','{}',true,true)$q$,i,rev,caminho) end;
  perform pg_temp.passo(6,i,v,guardar,'42501');
  r:=pg_temp.passo(6,i,(reserva->>'revisao')::uuid,guardar);
  perform pg_temp.confere((r->>'revisao_ficha')::uuid=pg_temp.rev(i),'versão após o registro e vínculo do texto');
  perform pg_temp.serv(i,'liberar',(reserva->>'reserva')::uuid);
  perform pg_temp.confere(exists(select from locacao_minuta_textos where locacao_id=i and estado='guardado' and minuta_id=(r->>'id')::uuid),'texto guardado');
 end loop;

 -- Documentação: anexar → salvar alterações locais → preparar leitura ou enviar.
 i:=pg_temp.nova(3,true,true); perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i));
 select (locacao_checklist_l(l))[1] into strict item_atual from locacoes l where id=i;
 v:=(pg_temp.passo(3,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
 caminho:=pg_temp.passo(3,i,v,format('locacao_documento_preparar(%L,%L,''pdf'')',i,item_atual))->>'path';
 reserva:=pg_temp.serv(i,'upload',v);
 insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
 perform pg_temp.serv(i,'consumir',(reserva->>'reserva')::uuid);
 r:=pg_temp.gravar(3,i,(reserva->>'revisao')::uuid,format('locacao_documento_registrar(%L,%L,%L,''teste.pdf'')',i,item_atual,caminho));
 preparar:=format('locacao_leitura_preparar(%L)',r->>'id');
 guardar:=format('locacao_leitura_gravar(%L,ensaio.id(3),''sem_leitura'',null,null)',r->>'id');
 cmd:=format($q$locacao_contrato_salvar(%L,'{"loc_nome":"Teste"}')$q$,i);
 r:=pg_temp.gravar(3,i,(r->>'revisao_ficha')::uuid,cmd);
 leitura:=pg_temp.gravar(3,i,(r->>'revisao_ficha')::uuid,preparar);
 leitura:=pg_temp.serv(i,'ia',(leitura->>'revisao_ficha')::uuid);
 -- Usar somente as sucessoras. Liberar upload antes de registrar a leitura
 -- muda a revisão; uma alteração intercalada encerra a cadeia mesmo após drenar.
 perform set_config('request.headers',jsonb_build_object('x-locacao-revisao',leitura->>'revisao')::text,true);
 r:=pg_temp.serv(i,'liberar',(reserva->>'reserva')::uuid);
 perform pg_temp.confere((r->>'revisao_ficha')::uuid=pg_temp.rev(i),'continuação após upload');
 perform pg_temp.serv(i,'consumir',(leitura->>'reserva')::uuid);
 set local role service_role;
 perform pg_temp.confere(pg_temp.err('select '||guardar)='42501','IA com versão anterior à liberação');
 perform set_config('request.headers','{}',true);
 perform pg_temp.confere(pg_temp.err('select '||guardar)='42501','IA sem versão');
 perform set_config('request.headers',jsonb_build_object('x-locacao-revisao',r->>'revisao_ficha')::text,true);
 execute 'select '||guardar into r;reset role;
 perform pg_temp.confere(r->>'ok'='true' and (r->>'revisao_ficha')::uuid=pg_temp.rev(i)
   and exists(select from locacao_doc_leituras where locacao_id=i and status='sem_leitura'),'conclusão IA');
 perform set_config('request.headers',jsonb_build_object('x-locacao-revisao',r->>'revisao_ficha')::text,true);
 r:=pg_temp.serv(i,'liberar',(leitura->>'reserva')::uuid);
 leitura:=pg_temp.gravar(3,i,(r->>'revisao_ficha')::uuid,preparar);
 leitura:=pg_temp.serv(i,'ia',(leitura->>'revisao_ficha')::uuid);
 perform set_config('request.headers',jsonb_build_object('x-locacao-revisao',leitura->>'revisao')::text,true);
 update locacoes set atualizado_em=clock_timestamp() where id=i;
 perform pg_temp.confere(pg_temp.serv(i,'liberar',(leitura->>'reserva')::uuid)='{"ok":true}','drenar sem absorver alteração alheia');
 insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
  select l.organization_id,i,t,l.organization_id||'/'||i||'/'||gen_random_uuid()||'.pdf','teste.pdf'
  from locacoes l cross join lateral unnest(locacao_docs_faltando(l)) t where l.id=i;
 update locacao_contrato_dados set valores=valores||'{"moradores":"Teste"}'::jsonb where locacao_id=i;
 cmd:=format($q$locacao_contrato_salvar(%L,'{"prazo_meses":"12","dia_vencimento":"10"}')$q$,i);
 enviar:=format('locacao_enviar_documentacao(%L)',i);
 v:=(pg_temp.passo(3,i,null,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
 r:=pg_temp.gravar(3,i,v,cmd);
 perform pg_temp.passo(3,i,v,enviar,'42501'); perform pg_temp.passo(3,i,null,enviar,'42501');
 perform pg_temp.passo(3,i,(r->>'revisao_ficha')::uuid,enviar);
 perform pg_temp.confere((select etapa='conferencia' from locacoes where id=i),'documentação enviada');
end$$;

-- Falha injetada no fim: a tarefa e a ficha devem voltar juntas.
create function pg_temp.falha() returns trigger language plpgsql as $$begin raise exception 'interrupção' using errcode='55000'; end$$;
-- Registrar isoladamente não pode fabricar histórico posterior em uma Pré sem pacote.
do $$declare i uuid:=pg_temp.nova(3,true,true); v uuid;
begin
 update locacoes set imovel_tipo='condominio' where id=i;
 perform pg_temp.rejeitar(i);perform pg_temp.ciclo(5,i,'arquivar');v:=pg_temp.rev(i);
 perform pg_temp.tenta(3,i,format('locacao_pacote_registrar(%L)',i),'22023');
 perform pg_temp.confere(v=pg_temp.rev(i) and not exists(select from locacao_pacote_downloads where locacao_id=i),'sem pacote fictício');
 perform pg_temp.ciclo(5,i,'reabrir');
end$$;

-- Erro na última escrita da consulta: nunca confirmar nem deixar meia trilha.
create function pg_temp.omitir_evento() returns trigger language plpgsql as $$begin return null; end$$;
do $$declare i uuid:=pg_temp.nova(3,true,true); e int; v uuid;
begin
 update locacoes set imovel_tipo='condominio',etapa='documentacao' where id=i;
 perform ensaio.arquivos(i);perform pg_temp.ciclo(5,i,'arquivar');v:=pg_temp.rev(i);
 select count(*) into e from locacao_eventos where locacao_id=i;
 perform ensaio.login(3);reset role;
 perform pg_temp.confere(pg_temp.err(format('insert into locacao_pacote_downloads(organization_id,locacao_id,baixado_por) values(ensaio.id(101),%L,auth.uid())',i))='42501'
  and pg_temp.err(format($q$insert into locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id)
   values(ensaio.id(101),%L,'documentacao','corretor','Pacote para a administradora baixado',auth.uid())$q$,i))='42501','sem exceção por descrição ou ator');
 create trigger zz_sem_evento before insert on locacao_eventos for each row execute function pg_temp.omitir_evento();
 perform pg_temp.tenta(3,i,format('locacao_pacote_registrar(%L)',i),'42501');
 drop trigger zz_sem_evento on locacao_eventos;
 perform pg_temp.confere(pg_temp.rev(i)=v and (select count(*)=e from locacao_eventos where locacao_id=i)
  and not exists(select from locacao_pacote_downloads where locacao_id=i)
  and not exists(select from loc_ciclo.reservas where loc=i),'auditoria atômica');
end$$;

-- #4280. Casos independentes, inclusive chamadas diretas que não passam pelo assinador.
do $$declare i uuid; o uuid:=ensaio.id(101); cmd text; c record; v uuid; antiga uuid; ator int;
 ped uuid; andamento uuid; r jsonb; e int; efeito boolean; doc uuid; s jsonb; res uuid; antes jsonb;
begin
 for c in select * from (values
  ('acordo',3,'minuta'),('envio',6,'assinatura'),('assinar',6,'assinatura'),
  ('vistoria',7,'pos_assinatura'),('moradores',3,'documentacao'),
  ('andamento',6,'minuta'),('resolver',3,'assinatura'),('agendar',7,'chaves'),
  ('protocolo',3,'comissao'),('lancar',7,'comissao'),('parceiro',11,'comissao'),
  ('pedir',3,'conferencia'),('cancelar',3,'assinatura'),('recusar',6,'documentacao')
 ) t(caso,n,etapa) loop
  i:=pg_temp.nova(3,true,true);
  update locacoes set etapa=c.etapa,imovel_tipo='condominio',garantia='caucao',pos='{"tit":{"cpfl":{}}}',
    minuta='{"estado":"com_corretor","versao_enviada":1}',
    assinatura=case when c.caso='assinar' then '{"adm":"pendente","loc":"pendente","vist":"pendente","vist_junto":true,"enviado_em":"2026-12-01"}'::jsonb else '{}' end where id=i;
  if c.caso in ('acordo','envio','assinar','vistoria') then perform ensaio.arquivos(i); end if;
  if c.caso='resolver' then
   insert into locacao_andamentos(organization_id,locacao_id,etapa,texto,aguardando)
    values(o,i,'assinatura','andamento teste','corretor') returning id into andamento;
  elsif c.caso in ('cancelar','recusar') then
   insert into locacao_garantia_pedidos(organization_id,locacao_id,de_garantia,para_garantia,motivo,pedido_por)
    values(o,i,'caucao','fiador','pedido teste',ensaio.id(3)) returning id into ped;
  elsif c.caso='parceiro' then
   perform pg_temp.tenta(7,i,format($q$locacao_lancamento_salvar(%L,'{"aluguel":1200,"taxa_adm":9,"parceria":"externa","parceria_imobiliaria":"Teste","parceria_lado":"captador"}')$q$,i));
  end if;
  cmd:=case c.caso
   when 'acordo' then format('locacao_corretor_minuta(%L,''de_acordo'',''1'')',i)
   when 'envio' then format('locacao_contratos_acao(%L,''registrar_envio'',''{"vist_junto":true}'')',i)
   when 'assinar' then format('locacao_contratos_acao(%L,''marcar_assinado'',''{"documento":"vist"}'')',i)
   when 'vistoria' then format('locacao_pos_acao(%L,''vistoria_pedida'')',i)
   when 'moradores' then format('locacao_moradores_salvar(%L,jsonb_build_array((ensaio.dados()->''candidato'') || jsonb_build_object(''id'',ensaio.id(333))))',i)
   when 'andamento' then format('locacao_andamento_registrar(%L,''atualização'')',i)
   when 'resolver' then format('to_jsonb(locacao_andamento_resolver(%L,''resolvido''))',andamento)
   when 'agendar' then format('locacao_vistoria_agendar(%L,%L,''Teste'',true)',i,to_char(current_date+2,'YYYY-MM-DD')||'T12:00')
   when 'protocolo' then format('locacao_protocolo(%L,''cpfl'',''teste'')',i)
   when 'lancar' then format('locacao_lancamento_salvar(%L,''{"aluguel":1200,"taxa_adm":9}'')',i)
   when 'parceiro' then format($q$locacao_parceiro_pag_salvar(%L,jsonb_build_object('favorecido_tipo','corretor','favorecido_nome','Teste','documento',ensaio.dados()#>>'{candidato,cpf}','pix','teste','emite_nf',false))$q$,i)
   when 'pedir' then format('locacao_troca_pedir(%L,''{"garantia":"fiador","motivo":"pedido novo"}'')',i)
   when 'cancelar' then format('locacao_troca_pedido_cancelar(%L)',ped)
   when 'recusar' then format('locacao_troca_pedido_recusar(%L,''recusa válida'')',ped)
  end;
  antiga:=case when c.n=11 then (pg_temp.passo(11,i,null,format('locacao_parceiro_pag_ler(%L)',i))->>'revisao_ficha')::uuid else pg_temp.aba(c.n,i) end;
  perform pg_temp.confere(antiga=pg_temp.rev(i),'versão original '||c.caso);
  perform pg_temp.ciclo(5,i,'arquivar');
  perform pg_temp.passo(c.n,i,antiga,cmd,'42501');
  if c.n=11 then perform pg_temp.confere(pg_temp.passo(11,i,null,format('locacao_parceiro_pag_ler(%L)',i))->>'revisao_ficha' is null,'parceiro arquivado'); end if;
  perform pg_temp.ciclo(5,i,'reabrir');
  update loc_ciclo.portas set acoes=false where org=o;
  v:=case when c.n=11 then (pg_temp.passo(11,i,null,format('locacao_parceiro_pag_ler(%L)',i))->>'revisao_ficha')::uuid else pg_temp.aba(c.n,i) end;
  perform pg_temp.confere(v<>antiga and v=pg_temp.rev(i) and (select etapa=c.etapa from locacoes where id=i),'reaberta '||c.caso);
  perform pg_temp.passo(c.n,i,antiga,cmd,'42501'); perform pg_temp.passo(c.n,i,null,cmd,'42501');
  foreach ator in array array[4,10,17,18] loop perform pg_temp.passo(ator,i,v,cmd,'42501'); end loop;
  if c.n=11 then
   perform pg_temp.passo(11,i,null,format('locacao_detalhe(%L)',i),'42501');
   perform pg_temp.confere(pg_temp.passo(3,i,null,format('locacao_parceiro_pag_ler(%L)',i))='{"pode":false}','sem acesso financeiro');
  else perform pg_temp.passo(9,i,v,cmd,'42501'); end if;
  select count(*) into e from locacao_eventos where locacao_id=i;
  r:=pg_temp.passo(c.n,i,v,cmd);
  select case c.caso
   when 'acordo' then minuta->>'estado'='aprovada'
   when 'envio' then assinatura->>'loc'='pendente' and assinatura->>'enviado_em' is not null
   when 'assinar' then assinatura->>'vist'='assinado'
   when 'vistoria' then pos->>'vistoria_pedida' is not null
   when 'moradores' then exists(select from locacao_contrato_dados where locacao_id=i and valores ? 'moradores') and jsonb_array_length(r->'rgs')=1
   when 'andamento' then exists(select from locacao_andamentos where locacao_id=i and id=(r->>'id')::uuid)
   when 'resolver' then r='true' and exists(select from locacao_andamentos where id=andamento and resolvido_por=ensaio.id(3))
   when 'agendar' then pos#>>'{vistoria_agenda,vistoriador}'='Teste'
   when 'protocolo' then pos#>>'{tit,cpfl,protocolo}'='teste'
   when 'lancar' then exists(select from locacao_lancamentos where locacao_id=i and aluguel=1200)
   when 'parceiro' then exists(select from locacao_parceiro_pagamento where locacao_id=i and atualizado_por=ensaio.id(11))
   when 'pedir' then exists(select from locacao_garantia_pedidos where locacao_id=i and estado='aberto')
   else exists(select from locacao_garantia_pedidos where id=ped and estado=case c.caso when 'cancelar' then 'cancelado' else 'recusado' end)
  end into efeito from locacoes where id=i;
  perform pg_temp.confere(efeito and pg_temp.rev(i)<>v and (select count(*)>e from locacao_eventos where locacao_id=i)
   and (c.caso='resolver' or (r->>'revisao_ficha')::uuid=pg_temp.rev(i)),'controle atual '||c.caso);
  if c.caso='envio' then
   cmd:=format('locacao_contratos_acao(%L,''marcar_assinado'',''{"documento":"vist"}'')',i);
   perform pg_temp.passo(6,i,v,cmd,'42501');
   perform pg_temp.passo(6,i,(r->>'revisao_ficha')::uuid,cmd);
   perform pg_temp.confere((select assinatura->>'vist'='assinado' from locacoes where id=i),'encadeamento assinatura');
  end if;
  update loc_ciclo.portas set acoes=true where org=o;
 end loop;

 -- Staff: sem destino apto, só consulta. Com destino apto, a reserva é EXCLUSIVA do serviço.
 i:=pg_temp.nova(3,true,true);update locacoes set etapa='assinatura' where id=i;perform ensaio.arquivos(i);
 select id into strict doc from locacao_docs_finais where locacao_id=i;
 perform pg_temp.confere(pg_temp.passo(9,i,null,format('locacao_detalhe(%L)',i))#>'{ciclo,revisao}'='null','só consulta');
 update locacoes set ficha=ficha||jsonb_build_object('proprietario',jsonb_build_object('telefone','1'||repeat('0',10))) where id=i;
 antiga:=pg_temp.aba(9,i);perform pg_temp.ciclo(5,i,'arquivar');
 perform pg_temp.confere(pg_temp.passo(9,i,null,format('locacao_detalhe(%L)',i))#>'{ciclo,revisao}'='null','suspenso');
 perform pg_temp.ciclo(5,i,'reabrir');v:=pg_temp.aba(9,i);
 perform pg_temp.confere(pg_temp.passo(9,i,null,format('locacao_final_ver(%L)',doc))->>'ativa'='true' and
   pg_temp.passo(12,i,null,format('locacao_detalhe(%L)',i))#>'{ciclo,revisao}'='null','destino e escopo');
 cmd:=format('select count(*) from locacao_final_reservar(%L,''reenvio'',''proprietario'',ensaio.id(9))',doc);
 foreach ator in array array[3,9,12,17,18] loop
  perform ensaio.login(ator,v);perform pg_temp.confere(pg_temp.err(cmd)='42501','reserva privada');reset role;
 end loop;
 s:=pg_temp.serv(i,'assinatura',v);res:=(s->>'reserva')::uuid;
 antes:=pg_temp.foto_cadeia(i);
 foreach v in array array[antiga,null::uuid,(s->>'revisao')::uuid] loop
  perform set_config('request.headers',case when v is null then '{}' else jsonb_build_object('x-locacao-revisao',v)::text end,true);
  set local role service_role;
  if v is null or v=antiga then
   perform pg_temp.confere(pg_temp.err(cmd)='42501','reenvio obsoleto');reset role;
   perform pg_temp.confere(antes=pg_temp.foto_cadeia(i),'sem reserva final');
  else
   execute cmd into e;reset role;
   perform pg_temp.confere(e=1 and exists(select from locacao_docs_finais_envios where doc_final_id=doc and solicitado_por=ensaio.id(9) and status='enviando'),'reserva sem envio real');
  end if;
 end loop;
 perform pg_temp.serv(i,'liberar',res);
 -- Autor ainda visível, mas não responsável; só a pendência justifica a revisão.
 i:=pg_temp.nova(3,true,true);update locacoes set etapa='documentacao' where id=i;
 insert into locacao_garantia_pedidos(organization_id,locacao_id,de_garantia,para_garantia,motivo,pedido_por)
  values(o,i,'seguro_fianca','fiador','pedido teste',ensaio.id(12)) returning id into ped;
 v:=pg_temp.aba(12,i);
 perform pg_temp.passo(12,i,v,format('locacao_troca_pedido_cancelar(%L)',ped));
 perform pg_temp.confere(pg_temp.passo(12,i,null,format('locacao_detalhe(%L)',i))#>'{ciclo,revisao}'='null','sem pendência do autor');
end$$;

do $$declare i uuid; v uuid; o uuid:=ensaio.id(101); j int; a jsonb; b jsonb; op uuid; e text; chave uuid; arq jsonb; raiz text; token text; t timestamptz; doc uuid; cli uuid; resp jsonb; vizinha uuid; ped uuid;
begin
 i:=pg_temp.nova(3,true); vizinha:=pg_temp.nova(4,true);
 select cliente_id into strict cli from locacao_clientes where locacao_id=i and papel='locatario';
 perform pg_temp.confere(exists(select from locacao_clientes where cliente_id=cli and locacao_id=vizinha),'cliente compartilhado');
 create trigger falha after delete on locacoes for each row execute function pg_temp.falha();
 perform pg_temp.ciclo(3,i,'excluir','55000');drop trigger falha on locacoes;
 create table public.intrusa(locacao_id uuid);
 perform pg_temp.ciclo(3,i,'excluir','42501'); drop table public.intrusa;
 perform pg_temp.ciclo(3,i,'excluir');
 perform pg_temp.confere(exists(select from clientes where id=cli) and exists(select from locacao_clientes where cliente_id=cli and locacao_id=vizinha) and not exists(select from locacao_clientes where locacao_id=i),'cadastro preservado');
 i:=pg_temp.nova(3);insert into locacao_intermediacoes(locacao_id,organization_id,valor,vencimento) values(i,o,200,current_date);
 perform pg_temp.nega_excluir(i);
 perform pg_temp.ok((select count(*)=24 from loc_ciclo.grafo) and exists(select from locacao_intermediacoes where locacao_id=i),'dependencias');

 -- Aviso criado há dias, reservado agora. O relógio é o da reserva.
 i:=pg_temp.nova(3,true);
 insert into locacao_avisos(organization_id,locacao_id,evento,chave,destinatario_id,texto,status,criado_em,reservado_em)
 values(o,i,'andamento',i::text,ensaio.id(3),'Teste','enviando',now()-interval '2 days',now()-interval '9 minutes');
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'55000');
 update locacao_avisos set reservado_em=now()-interval '10 minutes' where locacao_id=i;
 -- Reserva F1 nunca expira pelo relógio do transporte legado.
 chave:=(pg_temp.serv(i,'upload',pg_temp.rev(i))->>'reserva')::uuid;
 update loc_ciclo.reservas set criada=now()-interval '2 days' where reserva=chave;
 perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'55000');
 perform pg_temp.serv(i,'liberar',chave);
 perform pg_temp.confere(pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i)) @> '{"ok":true,"etapa":"aprovacao"}','aviso expirado');
 perform ensaio.arquivos(i);
 insert into locacao_docs_finais_envios(organization_id,locacao_id,doc_final_id,tipo,sha256,destinatario,origem,status,criado_em)
 select o,i,id,tipo,sha256,'locatario','auto','enviando',now()-interval '9 minutes' from locacao_docs_finais where locacao_id=i;
 perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i),'55000');
 perform pg_temp.ciclo(3,i,'arquivar','42501');
 update locacao_docs_finais_envios set criado_em=now()-interval '10 minutes' where locacao_id=i;
 perform pg_temp.confere(pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i)) @> '{"ok":true,"etapa":"documentacao"}','final expirado');

 for j in 1..2 loop
  i:=pg_temp.nova(3,true,true);if j=1 then perform pg_temp.rejeitar(i); else update locacoes set etapa='documentacao' where id=i; end if;
  e:=case j when 1 then 'locacao_pre_' else 'locacao_' end;
  perform pg_temp.tenta(3,i,format('%slinks_modo(%L,''cliente'')',e,i));
  token:=pg_temp.tenta(3,i,format('%slinks_emitir(%L,''locatario'')',e,i))->>'token';
  execute format('select %slink_ler($1,repeat(''b'',64))',e) into a using token;
  perform pg_temp.confere(a->>'ok'='true','link ativo');
  if j=2 then
   update locacoes set imovel_tipo='condominio' where id=i;
   ped:=pg_temp.completa(i);
   perform ensaio.consultas(i);
  end if;
  v:=pg_temp.rev(i);chave:=(pg_temp.serv(i,'upload',v)->>'reserva')::uuid;
  perform pg_temp.confere(pg_temp.serv(i,'consumir',chave)='{"ok":true}'::jsonb and pg_temp.serv(i,'consultar',null)->>'revisao' is not null,'consumo reservado');
  perform pg_temp.ciclo(1,i,'arquivar','42501');perform pg_temp.serv(i,'liberar',chave);
  perform pg_temp.ciclo(1,i,'arquivar','42501',v);
  v:=(pg_temp.tenta(3,i,format('locacao_detalhe(%L)',i))#>>'{ciclo,revisao}')::uuid;
  perform pg_temp.confere(v=pg_temp.rev(i),'revisão da aba antes do arquivo');
  op:=gen_random_uuid();
  b:=pg_temp.ciclo(1,i,'arquivar',null,v,op);
  perform pg_temp.confere(b=pg_temp.ciclo(1,i,'arquivar',null,v,op),'repetição');
  perform pg_temp.ciclo(1,i,'reabrir','42501',null,op);
  perform pg_temp.ciclo(1,i,'arquivar','42501');perform pg_temp.nega_excluir(i);
  perform pg_temp.tenta(3,i,format('%slinks_emitir(%L,''locatario'')',e,i),'42501');
  perform pg_temp.tenta(3,i,format('locacao_salvar_pre(%L,ensaio.dados())',i),'42501');
  perform pg_temp.tenta(3,i,format('locacao_enviar_pre(%L)',i),'42501');
  perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i),'42501');
  perform pg_temp.tenta(3,i,format('locacao_documento_preparar(%L,''a'',''pdf'')',i),'42501');
  perform pg_temp.confere(pg_temp.err(format('update locacoes set aluguel=123 where id=%L',i))='42501' and not exists(select from locacao_avisos_reservar(i)),'pausa');
  execute format('select %slink_ler($1,repeat(''b'',64))',e) into a using token;
  execute format('select %slink_enviar($1,repeat(''b'',64))',e) into b using token;
  perform pg_temp.confere(a='{"ok":false}' and b='{"ok":false}','convite suspenso');
  if j=2 then
   perform pg_temp.tenta(6,i,format('locacao_troca_pedido_recusar(%L,''recusa válida'')',ped),'42501');
   perform pg_temp.tenta(3,i,format('locacao_troca_pedido_cancelar(%L)',ped),'42501');
   perform pg_temp.tenta(3,i,format('locacao_troca_pedir(%L,''{}'')',i),'42501');
   select id into strict doc from locacao_docs_finais where locacao_id=i;
   perform ensaio.consultas(i);
   arq:=to_jsonb(pg_temp.rev(i));perform ensaio.pacote(i);
   perform pg_temp.confere(arq=to_jsonb(pg_temp.rev(i)) and not exists(select from loc_ciclo.reservas where loc=i),'consulta não edita');
   perform pg_temp.confere(not exists(select from locacao_final_reservar(doc,'auto','locatario',null)),'finais');
   select id into strict doc from locacao_documentos where locacao_id=i and item='Documento';
   perform pg_temp.tenta(3,i,format('locacao_leitura_preparar(%L)',doc),'42501');
   perform pg_temp.confere(pg_temp.tenta(3,i,format('locacao_detalhe(%L)',i))::text like '%comum.pdf%','consulta interna');
  end if;
  perform pg_temp.ciclo(1,i,'reabrir');perform pg_temp.ciclo(1,i,'arquivar','42501',v);
  execute format('select %slink_ler($1,repeat(''b'',64))',e) into a using token;
  perform pg_temp.confere(a='{"ok":false}' and (select count(*)=2 from locacao_eventos where locacao_id=i and papel='ciclo'),'não ressuscita');
  perform pg_temp.convite_vigente(i,e,v);
  update loc_ciclo.portas set acoes=false where org=o;
  perform pg_temp.tenta(3,i,format('%slinks_modo(%L,''cliente'')',e,i));
  perform pg_temp.convite_vigente(i,e,v);
  update loc_ciclo.portas set acoes=true where org=o;
 end loop;
 -- Titular apenas de Locação pode operar convites, mas não arquivar. Leitor não ganha revisão.
 i:=pg_temp.nova(6,true,true);
 perform pg_temp.tenta(5,i,format('locacao_gestora_decidir(%L,true,null)',i));
 a:=pg_temp.tenta(6,i,format('locacao_detalhe(%L)',i))->'ciclo';
 perform pg_temp.confere(a->>'arquivar'='false' and (a->>'revisao')::uuid=pg_temp.rev(i),'titular Documentação');
 perform pg_temp.confere(pg_temp.tenta(9,i,format('locacao_detalhe(%L)',i))#>'{ciclo,revisao}'='null','leitor sem revisão');
 perform pg_temp.tenta(6,i,format('locacao_links_modo(%L,''cliente'')',i),null,(a->>'revisao')::uuid);
 perform pg_temp.tenta(9,i,format('locacao_links_emitir(%L,''locatario'')',i),'42501');
 perform pg_temp.confere(pg_temp.tenta(6,i,format('locacao_links_emitir(%L,''locatario'')',i))->>'token' is not null,'titular emite');
 update locacao_config set reprovada_volta_ao_corretor=false;
 i:=pg_temp.nova(8,true,true);ped:=pg_temp.completa(i);
 insert into user_roles values(ensaio.id(8),o,'staff',true);
 update locacoes set corretor_id=ensaio.id(4) where id=i;
 a:=pg_temp.tenta(8,i,format('locacao_trocas_ler(%L)',i));
 perform pg_temp.confere(a#>>'{pedido_aberto,meu}'='true' and a#>>'{pedido_aberto,motivo}'='pedido teste','autor ainda visível');
 perform pg_temp.ciclo(8,i,'arquivar','42501');perform pg_temp.ciclo(4,i,'arquivar');
 perform pg_temp.ciclo(8,i,'reabrir','42501');delete from user_roles where user_id=ensaio.id(8) and role='staff';
 i:=pg_temp.nova(3,true,true);perform pg_temp.rejeitar(i);perform pg_temp.ciclo(5,i,'arquivar');
 create trigger falha after insert on locacao_avisos for each row execute function pg_temp.falha();
 perform pg_temp.ciclo(5,i,'reabrir','55000');drop trigger falha on locacao_avisos;
 perform pg_temp.ciclo(3,i,'reabrir');
 update loc_ciclo.portas set avisos=false;
 perform pg_temp.confere(not exists(select from locacao_avisos_reservar(i)),'trava desligada');
 update loc_ciclo.portas set avisos=true;
 update organization_modules set enabled=false where organization_id=o;
 perform pg_temp.confere(not exists(select from locacao_avisos_reservar(i)),'módulo desligado');
 update organization_modules set enabled=true where organization_id=o;
 update organization_members set ativo=false where user_id=ensaio.id(3);
 perform pg_temp.confere(not exists(select from locacao_avisos_reservar(i)),'sem substituto');
 update organization_members set ativo=true where user_id=ensaio.id(3);
 perform pg_temp.ok((select count(*)=1 and bool_and(evento='correcao_pre') from locacao_avisos_reservar(i)) and (select count(*)=1 from locacao_avisos where locacao_id=i),'pausa');

 foreach j in array array[1,2,5,6,7,11,12,13] loop
  i:=pg_temp.nova(j);perform pg_temp.nega_excluir(i,j);
 end loop;
 i:=pg_temp.nova(1);insert into user_roles values(ensaio.id(1),o,'corretor',true);
 v:=pg_temp.rev(i);op:=gen_random_uuid();perform pg_temp.ciclo(1,i,'excluir',null,v,op);
 delete from user_roles where user_id=ensaio.id(1) and role='corretor';
 perform pg_temp.ciclo(1,i,'excluir','42501',v,op);
 i:=pg_temp.nova(3);v:=pg_temp.rev(i);
 foreach e in array array['false','null','"true"','1',null] loop perform pg_temp.tenta(3,i,format('locacao_excluir(%L,%L,%L,gen_random_uuid())',i,v,e),'42501'); end loop;
 insert into operational_impersonation_sessions values(ensaio.id(203));perform pg_temp.ciclo(3,i,'excluir','42501');delete from operational_impersonation_sessions;
 insert into platform_admins values(ensaio.id(3));
 insert into platform_org_context_sessions values(gen_random_uuid(),o,ensaio.id(3),ensaio.id(203),null,now()+interval '1 hour');
 perform pg_temp.ciclo(3,i,'excluir','42501');delete from platform_org_context_sessions;
 update auth.sessions set not_after=now()-interval '1 second' where user_id=ensaio.id(3);
 perform pg_temp.ciclo(3,i,'excluir','42501');update auth.sessions set not_after=null;
 insert into organization_members values(ensaio.id(3),ensaio.id(102),true);
 insert into user_org_last_used values(ensaio.id(3),ensaio.id(102));perform pg_temp.ciclo(3,i,'excluir','42501');
 update user_org_last_used set organization_id=o;perform pg_temp.ciclo(3,i,'excluir');
 for j in 1..20 loop
  perform ensaio.login(j);
  perform pg_temp.confere(pg_temp.err('select * from loc_ciclo.ficha')='42501' and pg_temp.err('select * from locacao_avisos')='42501'
   and pg_temp.err('delete from locacoes')='42501' and pg_temp.err('update locacoes set aluguel=20')='42501'
   and pg_temp.err('select locacao_ciclo_servico(null,''limpar'',null)')='42501','ACL direta');reset role;
 end loop;
 perform pg_temp.ok(not exists(select from pg_class where relnamespace='loc_ciclo'::regnamespace and relkind='r' and (not relrowsecurity or has_table_privilege('authenticated',oid,'select,insert,update,delete')))
 and not exists(select from pg_proc where pronamespace='loc_ciclo'::regnamespace and (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute')))
 and not has_function_privilege('anon','locacao_arquivar(uuid,uuid,uuid)','execute') and (select reverteu from ensaio.provas),'privilegios');
 perform pg_temp.ok((select disputas=28 from ensaio.provas),'concorrencia');
end$$;
-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
