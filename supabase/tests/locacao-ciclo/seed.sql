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
