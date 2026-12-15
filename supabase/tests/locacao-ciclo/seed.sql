-- Apenas no descartável da suíte. Quatro origens de legado + controles de isolamento.
create schema ensaio;
grant usage on schema ensaio to authenticated,anon,service_role;
create function ensaio.id(n integer) returns uuid language sql immutable as $$select md5(n::text)::uuid$$;
create function ensaio.dados() returns jsonb language sql as $$select '{"garantia":"seguro_fianca","aluguel":1200,"endereco":"Rua Teste 999","ficha":{"cep":"18035-120","imovel_id":"TESTE123"},"candidato":{"nome":"Teste Fictício","cpf":"52998224725","telefone":"00000000000","email":"teste@exemplo.invalid","nascimento":"1991-01-01"}}'::jsonb$$;
create table ensaio.atores(n int primary key,org uuid,uid uuid,geral app_role,interno text);
insert into ensaio.atores select n,ensaio.id(case n when 17 then 102 else 101 end),case when n<>18 then ensaio.id(n) end,
 (array['admin','super_admin','corretor','corretor','locacao','locacao','locacao','corretor','staff','financeiro','locacao','gestor','team_leader','gestor','team_leader','juridico','admin',null,'corretor','corretor'])[n]::app_role,
 case n when 5 then 'gestora' when 6 then 'contratos' when 7 then 'vistoria' when 11 then 'financeiro' end from generate_series(1,20)n;
insert into organizations(id) values(ensaio.id(101)),(ensaio.id(102));
insert into organization_modules select id,'locacao',true from organizations;
insert into profiles(id,organization_id,nome,ativo,telefone) select uid,org,'Papel '||n,n<>19,'00000000000' from ensaio.atores where uid is not null;
insert into organization_members(user_id,organization_id) select id,organization_id from profiles;
insert into auth.sessions(id,user_id) select ensaio.id(200+n),uid from ensaio.atores where uid is not null;
insert into user_roles(user_id,organization_id,role) select uid,org,geral from ensaio.atores where uid is not null;
insert into locacao_papeis(organization_id,user_id,papel) select org,uid,interno from ensaio.atores where interno is not null;
insert into teams(id,organization_id,lider_id,nome) values(ensaio.id(99),ensaio.id(101),ensaio.id(12),'Equipe A');
insert into team_co_leaders(team_id,user_id,organization_id) values(ensaio.id(99),ensaio.id(13),ensaio.id(101));
insert into team_members(team_id,organization_id,membro_id) select ensaio.id(99),ensaio.id(101),ensaio.id(n) from (values (3),(8)) t(n);
insert into locacao_config(organization_id,reprovada_volta_ao_corretor) values(ensaio.id(101),false);
create function ensaio.login(n int,v uuid default null) returns void language plpgsql as $$begin
 reset role;
 perform set_config('mt.ctx','',true);
 perform set_config('request.headers',jsonb_build_object('x-locacao-revisao',v)::text,true);
 perform set_config('request.jwt.claim.sub',case n when 18 then '' else ensaio.id(n)::text end,true);
 perform set_config('request.jwt.claims',jsonb_build_object('role',case when n=18 then 'anon' else 'authenticated' end,'sub',case when n<>18 then ensaio.id(n) end,'session_id',ensaio.id(200+n))::text,true);
 perform set_config('role',case n when 18 then 'anon' else 'authenticated' end,true);
end$$;
insert into locacoes(id,organization_id,corretor_id,imovel_tipo) select ensaio.id(x),ensaio.id(101),ensaio.id(3),'casa' from generate_series(301,307)x;
insert into locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id,em)
 select organization_id,id,etapa,'corretor','Pré-análise iniciada',corretor_id,criado_em from locacoes where id<>ensaio.id(301);
update locacoes set devolvida=true where id=ensaio.id(302);
update locacoes set etapa='documentacao' where id=ensaio.id(303);
update locacoes set etapa='aprovacao',situacao='encerrada',motivo_devolucao='Motivo de teste' where id in (ensaio.id(304),ensaio.id(305));
insert into locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id)
 values(ensaio.id(101),ensaio.id(305),'aprovacao','corretor','Pré-análise enviada à gestora',ensaio.id(3)),
 (ensaio.id(101),ensaio.id(305),'aprovacao','gestora','Pré-análise REPROVADA e locação encerrada: Motivo de teste',ensaio.id(5));
update locacoes set pre_renda_dispensada=true where id=ensaio.id(306);

-- Mesmas consultas com a base original, F1 desligada e arquivo efetivo.
create function ensaio.arquivos(i uuid) returns void language plpgsql as $$
declare o uuid:=ensaio.id(101); raiz text:=o||'/'||i||'/';
begin
 insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo) values
 (o,i,'Documento',raiz||'doc','comum.pdf'),(o,i,'Cópia do RG — Morador',raiz||'rg','rg.pdf');
 insert into locacao_moradores(locacao_id,organization_id,pessoas) values(i,o,'[{"nome":"Morador"}]');
 insert into locacao_anexos(organization_id,locacao_id,tipo,storage_path,nome_arquivo) values(o,i,'apolice',raiz||'ap','atual.pdf');
 insert into locacao_minutas(organization_id,locacao_id,versao,origem,storage_path,nome_arquivo) values(o,i,1,'anexo',raiz||'min','minuta.pdf');
 insert into locacao_docs_finais(organization_id,locacao_id,tipo,storage_path,nome_arquivo,sha256) values(o,i,'laudo',raiz||'laudo','final.pdf',repeat('a',64));
end$$;

create function ensaio.consultas(i uuid) returns void language plpgsql as $$
declare n int; raiz text:=ensaio.id(101)||'/'||i||'/'; doc uuid; anexo uuid; minuta uuid; final_id uuid; consulta record; resposta jsonb;
begin
 select id into strict doc from locacao_documentos where locacao_id=i and item='Documento';
 select id into strict anexo from locacao_anexos where locacao_id=i and arquivado_troca_id is null;
 select id into strict minuta from locacao_minutas where locacao_id=i;
 select id into strict final_id from locacao_docs_finais where locacao_id=i;
 foreach n in array array[3,5,4,17,18] loop
  perform ensaio.login(n);
  for consulta in select * from (values
   ('documento_ver',doc,jsonb_build_object('path',raiz||'doc')),
   ('minuta_ver',minuta,jsonb_build_object('path',raiz||'min')),
   ('anexo_ver',anexo,jsonb_build_object('path',raiz||'ap')),
   ('final_ver',final_id,jsonb_build_object('path',raiz||'laudo')),
   ('pacote_preparar',i,'{"moradores":[{"nome":"Morador"}]}'::jsonb)
  ) c(rpc,alvo,esperado) loop
   begin
    execute format('select public.%I($1)','locacao_'||consulta.rpc) into resposta using consulta.alvo;
    if n not in (3,5) or (resposta @> consulta.esperado) is not true then raise exception 'Consulta indevida ou incompleta: %',consulta.rpc; end if;
   exception when insufficient_privilege then
    if n in (3,5) then raise; end if;
   end;
  end loop;
  reset role;
 end loop;
end$$;

-- O handler só entrega depois das duas escritas de auditoria. Rodar inclusive
-- na base anterior a F1, sem cabeçalho e sem efeito de rede.
create function ensaio.pacote(i uuid) returns void language plpgsql as $$
declare n int; d int; e int; ok boolean; r jsonb;
begin
 foreach n in array array[3,5,6,9,4,7,10,11,12,17,18,19] loop
  select count(*) into d from locacao_pacote_downloads where locacao_id=i;
  select count(*) into e from locacao_eventos where locacao_id=i;
  ok:=n in (3,5,6,9);
  perform ensaio.login(n); perform set_config('request.headers','{}',true);
  begin
   r:=locacao_pacote_preparar(i);
   if not ok or r#>>'{moradores,0,nome}' is distinct from 'Morador' then raise exception 'preparar pacote %',n; end if;
  exception when insufficient_privilege then if ok then raise; end if; end;
  begin
   r:=locacao_pacote_registrar(i);
   if not ok or r is distinct from '{"ok":true}'::jsonb then raise exception 'registrar pacote %',n; end if;
  exception when insufficient_privilege then if ok then raise; end if; end;
  reset role;
  if (select count(*) from locacao_pacote_downloads where locacao_id=i)<>d+ok::int
     or (select count(*) from locacao_eventos where locacao_id=i)<>e+ok::int
     or (ok and (not exists(select from locacao_pacote_downloads where locacao_id=i and baixado_por=ensaio.id(n))
       or not exists(select from locacao_eventos where locacao_id=i and ator_id=ensaio.id(n) and descricao='Pacote para a administradora baixado')))
  then raise exception 'trilha pacote %',n; end if;
 end loop;
end$$;

-- Mesmo registro e remoção antes/depois, sem cabeçalho, em ficha sem ciclo.
create function ensaio.documento_legado() returns void language plpgsql as $$
declare i uuid:=ensaio.id(303); item_teste text; caminho text; doc uuid;
begin
 update locacoes set garantia='seguro_fianca' where id=i;
 select (locacao_checklist_l(l))[1] into strict item_teste from locacoes l where id=i;
 perform ensaio.login(3);
 perform set_config('request.headers','{}',true);
 caminho:=locacao_documento_preparar(i,item_teste,'pdf')->>'path';
 reset role;
 insert into storage.objects values('locacao-documentos',caminho,'{"mimetype":"application/pdf"}');
 perform ensaio.login(3);
 perform set_config('request.headers','{}',true);
 doc:=(locacao_documento_registrar(i,item_teste,caminho,'teste.pdf')->>'id')::uuid;
 if locacao_documento_remover(doc) is not true then raise exception 'remoção legada'; end if;
 reset role;
 if not exists(select from locacao_documentos where id=doc and locacao_id=i and removido_em is not null) then
  raise exception 'documento legado';
 end if;
end$$;

-- Mesmas quatro escritas antes e depois da migration, sem portas nem revisão.
create function ensaio.convites_legados() returns void language plpgsql as $$
declare i uuid; e text; convite text; lista jsonb;
begin
 perform ensaio.login(3);
 perform set_config('request.headers','{}',true);
 i:=(locacao_criar('casa')->>'id')::uuid;
 perform locacao_salvar_pre(i,ensaio.dados());
 foreach e in array array['locacao_pre_','locacao_'] loop
  if e='locacao_' then
   perform locacao_enviar_pre(i);
   perform ensaio.login(5);
   perform locacao_gestora_decidir(i,true,null);
   perform ensaio.login(3);
   perform set_config('request.headers','{}',true);
  end if;
  execute format('select %slinks_modo($1,''cliente'')',e) using i;
  execute format('select %slinks_emitir($1,''locatario'')->>''token''',e) into convite using i;
  execute format('select %slinks_lista($1)',e) into lista using i;
  if convite is null or (lista @> '{"modo":"cliente","links":[{"parte":"locatario"}]}') is not true then
   raise exception 'Convite legado';
  end if;
  execute format('select %slinks_modo($1,''corretor'')',e) using i;
  execute format('select %slinks_lista($1)',e) into lista using i;
  if lista is distinct from '{"modo":"corretor","links":[]}'::jsonb then raise exception 'Modo legado'; end if;
 end loop;
 reset role;
end$$;

-- Sem header de revisão: o cliente anterior consegue enviar e decidir mesmo
-- se o transporte antigo caiu entre reservar e concluir. Não repetir o envio.
create function ensaio.fila_antiga() returns void language plpgsql as $$
declare i uuid; o uuid:=ensaio.id(101); t timestamptz:=now()-interval '2 days'; r jsonb;
begin
 perform ensaio.login(3);
 i:=(locacao_criar('casa')->>'id')::uuid;
 perform locacao_salvar_pre(i,ensaio.dados());
 reset role;
 insert into locacao_avisos(organization_id,locacao_id,evento,chave,destinatario_id,texto,status,criado_em,reservado_em)
 values(o,i,'andamento',i::text,ensaio.id(3),'Teste','enviando',t,t);
 perform ensaio.login(3);
 r:=locacao_enviar_pre(i);
 reset role;
 if (r @> '{"ok":true,"etapa":"aprovacao"}') is not true or not exists(select from locacoes where id=i and etapa='aprovacao') then
  raise exception 'Envio pendente';
 end if;
 -- Acrescentar uma reserva antiga de documento final antes da decisão.
 perform ensaio.arquivos(i);
 insert into locacao_docs_finais_envios(organization_id,locacao_id,doc_final_id,tipo,sha256,destinatario,origem,status,criado_em)
 select o,i,id,tipo,sha256,'locatario','auto','enviando',t from locacao_docs_finais where locacao_id=i;
 perform ensaio.login(5);
 r:=locacao_gestora_decidir(i,true,null);
 reset role;
 if (r @> '{"ok":true,"etapa":"documentacao"}') is not true or not exists(select from locacoes where id=i and etapa='documentacao')
  or (select count(*) from locacao_avisos where locacao_id=i and status='enviando')<>1
  or (select count(*) from locacao_docs_finais_envios where locacao_id=i and status='enviando')<>1 then
  raise exception 'Decisão pendente ou fila alterada';
 end if;
end$$;

-- Cliente sem cabeçalho, antes e depois da F1 com as portas vazias.
create function ensaio.cadeia_legada() returns void language plpgsql as $$
declare i uuid; r jsonb; doc jsonb:='{"v":1,"paragrafos":[{"tipo":"p","trechos":[{"t":"Teste"}]}]}';
begin
 perform ensaio.login(3); perform set_config('request.headers','{}',true);
 i:=(locacao_criar('casa')->>'id')::uuid;
 if locacao_imovel_tipo_definir(i,'condominio') is distinct from '{"ok":true,"tipo":"residencial"}'::jsonb
    or locacao_salvar_pre(i,ensaio.dados()) is distinct from '{"ok":true}'::jsonb then raise exception 'Pré legada'; end if;
 reset role;
 update locacoes set etapa='documentacao' where id=i;
 perform ensaio.login(3); perform set_config('request.headers','{}',true);
 r:=locacao_contrato_salvar(i,'{"loc_nome":"Teste"}');
 if (r @> '{"ok":true,"campos":1}' and r ? 'faltando' and not r ? 'revisao_ficha') is not true then raise exception 'Documentação legada'; end if;
 reset role;
 update locacoes set etapa='minuta' where id=i;
 insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
  select l.organization_id,i,t,l.organization_id||'/'||i||'/'||gen_random_uuid()||'.pdf','teste.pdf'
  from locacoes l cross join lateral unnest(locacao_docs_faltando(l)) t where l.id=i;
 perform ensaio.login(6); perform set_config('request.headers','{}',true);
 if locacao_montagem_salvar(i,'{"numero":"1"}') is distinct from '{"ok":true}'::jsonb then raise exception 'Montagem legada'; end if;
 r:=locacao_texto_rascunho_salvar(i,doc,0,'seguro_porto',0,'abcdef12','{}');
 if (r @> '{"revisao":1}' and r ? 'campos_travados_alterados' and not r ? 'revisao_ficha') is not true then raise exception 'Rascunho legado'; end if;
 if locacao_texto_regerar(i,doc,1,'seguro_porto',0,'abcdef12','{}') is distinct from '{"revisao":3}'::jsonb then raise exception 'Regerar legado'; end if;
 reset role;
end$$;
