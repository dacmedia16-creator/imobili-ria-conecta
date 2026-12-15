begin;
-- F1. Aplicação e reversão em transação única pelo aplicador (-1). Sem janela de classificação.
set local lock_timeout='5s';
lock table public.locacoes in access exclusive mode;
create schema loc_ciclo;
revoke all on schema loc_ciclo from public, anon, authenticated, service_role;
create unique index locacoes_org_id_ciclo on public.locacoes(organization_id,id);
create table loc_ciclo.portas(
 org uuid primary key, acoes boolean not null default false, drenado boolean not null default false,
 limpeza boolean not null default false, avisos boolean not null default false
);
create table loc_ciclo.ficha(
 org uuid not null, loc uuid primary key, foreign key(org,loc) references public.locacoes(organization_id,id) on delete cascade,
 envio text not null check(envio in ('nunca','enviada','incerta')), primeira timestamptz,
 arquivada timestamptz, por uuid, versao bigint not null default 0, revisao uuid not null default gen_random_uuid(),
 ciclo bigint not null default 0, decisao bigint, reativada bigint, submissao bigint,
 check(primeira is null or envio='enviada'), check((arquivada is null)=(por is null))
);
create index ficha_arquivo on loc_ciclo.ficha(org,arquivada);
create table loc_ciclo.operacoes(
 org uuid not null, ator uuid not null, op uuid not null, loc uuid not null, acao text not null,
 origem uuid not null, ciclo bigint not null, decisao bigint, resposta jsonb not null,
 primary key(org,ator,op), unique(loc,origem)
);
create table loc_ciclo.limpezas(
 recibo uuid primary key default gen_random_uuid(), loc uuid unique not null, org uuid not null, ator uuid not null,
 estado text not null default 'pendente' check(estado in ('pendente','em_curso','falhou','concluida')),
 reserva uuid, tentativa timestamptz, criada timestamptz not null default clock_timestamp(), tx xid8 not null default pg_current_xact_id()
);
create table loc_ciclo.reservas(
 reserva uuid primary key default gen_random_uuid(), org uuid not null, loc uuid not null, ciclo bigint not null,
 finalidade text not null, criada timestamptz not null default clock_timestamp(),
 foreign key(org,loc) references public.locacoes(organization_id,id)
);
create index reservas_loc on loc_ciclo.reservas(loc);
create table loc_ciclo.originais(funcao regprocedure primary key, ddl text not null, novo text not null);

-- Travas nos saltos indiretos também. Uma alteração no grafo exige revalidação (inclusive sem FK).
create table loc_ciclo.grafo(rel regclass primary key, preliminar boolean not null);
insert into loc_ciclo.grafo
select conrelid, c.relname in ('locacao_eventos','locacao_documentos','locacao_doc_leituras','locacao_contrato_dados',
 'locacao_avisos','locacao_clientes','locacao_pre_modos','locacao_link_modos','locacao_pre_links','locacao_links')
from pg_constraint k join pg_class c on c.oid=k.conrelid
where k.confrelid='public.locacoes'::regclass and c.relnamespace='public'::regnamespace;
do $$declare t regclass; begin
 if (select count(*) from loc_ciclo.grafo)<>24 then raise exception 'Reconciliar FKs da Locação'; end if;
 for t in select rel from loc_ciclo.grafo order by rel::oid loop
  execute format('lock table %s in share row exclusive mode',t);
 end loop;
end$$;
lock table public.locacao_link_arquivos,public.locacao_pre_link_arquivos,public.locacao_parceiro_pagamento in share row exclusive mode;

create function loc_ciclo.ativo(o uuid,u uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.organization_members m join public.profiles p on p.id=m.user_id
 join public.organizations s on s.id=m.organization_id where m.organization_id=o and m.user_id=u and m.ativo and p.ativo and s.status='ativa')
 and public.locacao_modulo_ligado(o)
$$;
create function loc_ciclo.local_ok(o uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce(o=public.current_org_id() and loc_ciclo.ativo(o,auth.uid())
 and public.mt_pc_auth_session() is not null
 and current_setting('mt.ctx_pc',true) is distinct from '1' and public.mt_pc_context_org() is null
 and not exists(select from public.operational_impersonation_sessions where auth_session_id=nullif(auth.jwt()->>'session_id','')::uuid),false)
$$;
create function loc_ciclo.corretor(o uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.user_roles where organization_id=o and user_id=auth.uid() and role='corretor')
$$;
create function loc_ciclo.gestao(o uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.user_roles where organization_id=o and user_id=auth.uid() and role in ('admin','super_admin'))
 or exists(select from public.locacao_papeis where organization_id=o and user_id=auth.uid() and papel='gestora')
$$;

-- Um sinal posterior protege mesmo sem o evento exato. Não fabrica data para esses casos.
create function loc_ciclo.posterior(l public.locacoes) returns boolean language sql stable set search_path='' as $$
 select l.chave_em is not null or l.minuta<>'{}' or l.assinatura<>'{}' or l.docs_completos_em is not null
 or l.pos<>'{"tit":{"cpfl":{"aplica":true},"saae":{"aplica":true},"gas":{"aplica":false}}}'
 or exists(select from public.locacao_andamentos where locacao_id=l.id)
 or exists(select from public.locacao_anexos where locacao_id=l.id)
 or exists(select from public.locacao_contratos where locacao_id=l.id)
 or exists(select from public.locacao_docs_finais where locacao_id=l.id)
 or exists(select from public.locacao_docs_finais_envios where locacao_id=l.id)
 or exists(select from public.locacao_garantia_pedidos where locacao_id=l.id)
 or exists(select from public.locacao_garantia_trocas where locacao_id=l.id)
 or exists(select from public.locacao_intermediacoes where locacao_id=l.id)
 or exists(select from public.locacao_lancamentos where locacao_id=l.id)
 or exists(select from public.locacao_parceiro_pagamento where locacao_id=l.id)
 or exists(select from public.locacao_minuta_textos where locacao_id=l.id)
 or exists(select from public.locacao_minutas where locacao_id=l.id)
 or exists(select from public.locacao_montagem where locacao_id=l.id)
 or exists(select from public.locacao_moradores where locacao_id=l.id)
 or exists(select from public.locacao_pacote_downloads where locacao_id=l.id)
 or exists(select from public.locacao_documentos d where d.locacao_id=l.id and
  (d.arquivado_troca_id is not null or (d.item is distinct from public.locacao_pre_item_matricula(l)
   and d.item is distinct from public.locacao_pre_item_renda(l))))
$$;

-- Reconcilia a trilha oficial por sequência (em pode empatar na mesma transação).
create function loc_ciclo.trilha(l public.locacoes) returns table(marco text,primeiro timestamptz,fecho bigint,envio_id bigint)
language plpgsql stable set search_path='' as $$
declare e public.locacao_eventos; fase text:='inicio'; ok boolean:=true; sinal boolean; ultima timestamptz:=l.criado_em;
begin
 sinal:=l.etapa<>'pre_analise' or l.situacao<>'ativa' or l.devolvida or l.motivo_devolucao is not null
   or l.pre_renda_dispensada or loc_ciclo.posterior(l);
 for e in select * from public.locacao_eventos where locacao_id=l.id order by id loop
  if e.organization_id<>l.organization_id or e.em<ultima then ok:=false; end if;
  ultima:=e.em;
  if e.etapa<>'pre_analise' or e.descricao ~* '(gestora|aprovad|reprovad|devolvid|encerrad)' then sinal:=true; end if;
  if fase='inicio' and e.papel='corretor' and e.etapa='pre_analise' and e.ator_id=l.corretor_id and e.em=l.criado_em
   and (e.descricao='Pré-análise iniciada' or e.descricao in (select 'Pré-análise iniciada — imóvel: '||public.locacao_imovel_tipo_rotulo(x) from unnest(array['condominio','casa','comercial']) x)) then fase:='pre';
  elsif fase='pre' and e.etapa='aprovacao' and e.descricao='Pré-análise enviada à gestora' and e.papel='corretor' and e.ator_id is not null then
   primeiro:=coalesce(primeiro,e.em); envio_id:=e.id; fase:='enviada';
  elsif fase='enviada' and e.papel='gestora' and e.ator_id is not null and e.descricao like 'Pré-análise REPROVADA: %' and e.etapa='pre_analise' then fase:='pre';
  elsif fase='enviada' and e.papel='gestora' and e.ator_id is not null and e.etapa='aprovacao' and length(btrim(l.motivo_devolucao))>=5
   and e.descricao=left('Pré-análise REPROVADA e locação encerrada: '||l.motivo_devolucao,500) then fecho:=e.id; fase:='encerrada';
  elsif fase='pre' and e.etapa='pre_analise' and e.papel='corretor' and e.descricao ~ '^(Tipo do imóvel: |Documento (anexado|removido): |Link do cliente: |Locação (com|sem) administração)' then null;
  else ok:=false; end if;
 end loop;
 -- O avanço normal após aprovação não apaga um primeiro envio já comprovado.
 if not ok or fase='inicio' then envio_id:=null; fecho:=null; end if;
 if l.situacao<>'encerrada' or l.etapa<>'aprovacao' or l.devolvida or loc_ciclo.posterior(l) then fecho:=null; end if;
 marco:=case when sinal or primeiro is not null then 'enviada' when ok and fase='pre' and l.etapa_desde=l.criado_em then 'nunca' else 'incerta' end;
 return next;
end$$;
insert into loc_ciclo.ficha(org,loc,envio,primeira,decisao,submissao)
 select l.organization_id,l.id,t.marco,t.primeiro,t.fecho,t.envio_id from public.locacoes l cross join lateral loc_ciclo.trilha(l) t;

-- Revalida a malha no momento destrutivo. Não passa por colunas sem FK, inclusive tabelas futuras.
create function loc_ciclo.integra(l public.locacoes) returns boolean language plpgsql stable set search_path='' as $$
declare t record; ruim boolean; raiz text:=l.organization_id||'/'||l.id||'/';
begin
 if (select marco from loc_ciclo.trilha(l))<>'nunca' then return false; end if;
 if exists(select from pg_constraint k where k.confrelid='public.locacoes'::regclass and k.conrelid not in
  (select rel from loc_ciclo.grafo union all select 'loc_ciclo.ficha'::regclass union all select 'loc_ciclo.reservas'::regclass)) then return false; end if;
 for t in select c.oid::regclass rel,g.preliminar from pg_catalog.pg_attribute a join pg_catalog.pg_class c on a.attrelid=c.oid
  left join loc_ciclo.grafo g on g.rel=c.oid where a.attname='locacao_id' and not a.attisdropped and c.relkind in ('r','p','f') and c.relnamespace='public'::regnamespace loop
  if t.preliminar is null and t.rel<>'public.locacao_parceiro_pagamento'::regclass then return false; end if;
  execute format('select exists(select from %s where locacao_id=$1 and (organization_id is distinct from $2 or not $3))',t.rel)
    into ruim using l.id,l.organization_id,coalesce(t.preliminar,false);
  if ruim then return false; end if;
 end loop;
 return not exists(select from public.locacao_doc_leituras a join public.locacao_documentos d on d.id=a.documento_id
   where l.id in (d.locacao_id,a.locacao_id) and (d.locacao_id<>a.locacao_id or d.organization_id<>a.organization_id))
 and not exists(select from (
  select locacao_id,organization_id,storage_path path from public.locacao_documentos
  union all select k.locacao_id,a.organization_id,a.path from public.locacao_link_arquivos a join public.locacao_links k on k.id=a.link_id
  union all select k.locacao_id,a.organization_id,a.path from public.locacao_pre_link_arquivos a join public.locacao_pre_links k on k.id=a.link_id
  union all select locacao_id,organization_id,storage_path from public.locacao_anexos
  union all select locacao_id,organization_id,storage_path from public.locacao_minutas
  union all select locacao_id,organization_id,storage_path from public.locacao_docs_finais) p
  where (p.locacao_id=l.id and (p.organization_id is distinct from l.organization_id or path is null or not starts_with(path,raiz) or length(path)<=length(raiz) or strpos(path,chr(92))>0 or path ~ '(%|[.][.]|//|/[.]/|[[:cntrl:]])'))
   or (p.locacao_id<>l.id and starts_with(path,raiz)));
end$$;

create function loc_ciclo.ocupada(i uuid) returns boolean language sql stable set search_path='' as $$
 -- Reservas do ciclo exigem liberação expressa. Só as filas legadas usam
 -- a janela de locacao_final_reservar: o transporte pode cair sem concluir.
 select exists(select from loc_ciclo.reservas where loc=i)
 or exists(select from public.locacao_avisos where locacao_id=i and status='enviando'
           and coalesce(reservado_em,criado_em) > now() - interval '10 minutes')
 or exists(select from public.locacao_docs_finais_envios where locacao_id=i and status='enviando'
           and criado_em > now() - interval '10 minutes')
$$;
create function loc_ciclo.eliminando(i uuid) returns boolean language sql volatile set search_path='' as $$
 select exists(select from loc_ciclo.limpezas where loc=i and tx=pg_current_xact_id() and ator=auth.uid())
$$;
create function loc_ciclo.proteger() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if not loc_ciclo.eliminando(old.loc) then raise insufficient_privilege; end if;
  return old;
 end if;
 if old.loc<>new.loc or old.org<>new.org or (old.envio='enviada' and new.envio<>'enviada')
    or (old.envio='incerta' and new.envio='nunca') or (old.primeira is not null and new.primeira is distinct from old.primeira)
    or new.ciclo<old.ciclo then raise insufficient_privilege; end if;
 new.versao:=old.versao+1; new.revisao:=gen_random_uuid(); return new;
end$$;
create trigger proteger before update or delete on loc_ciclo.ficha for each row execute function loc_ciclo.proteger();

create function loc_ciclo.pai() returns trigger language plpgsql security definer set search_path='' as $$
declare f loc_ciclo.ficha; enviou boolean;
begin
 if tg_op='INSERT' then
  if exists(select from loc_ciclo.limpezas where loc=new.id) then raise insufficient_privilege; end if;
  insert into loc_ciclo.ficha(org,loc,envio,versao) values(new.organization_id,new.id,
    case when new.etapa='pre_analise' and not new.devolvida and new.situacao='ativa' and new.motivo_devolucao is null
    and not new.pre_renda_dispensada and not loc_ciclo.posterior(new) then 'nunca' else 'enviada' end,1);
  return new;
 end if;
 select * into f from loc_ciclo.ficha where loc=old.id and org=old.organization_id for update;
 if not found or f.arquivada is not null then raise insufficient_privilege using message='Ficha indisponível.'; end if;
 if tg_op='DELETE' then
  if not loc_ciclo.eliminando(old.id) or f.envio<>'nunca' or not loc_ciclo.integra(old) then raise insufficient_privilege; end if;
  return old;
 end if;
 if (old.id,old.organization_id) is distinct from (new.id,new.organization_id)
  or (old.situacao='encerrada' and not (new.situacao='ativa' and new.etapa='pre_analise' and new.devolvida and f.reativada is not null
   and exists(select from loc_ciclo.operacoes where loc=old.id and ciclo=f.ciclo and acao='reabrir' and decisao=f.reativada))) then
   raise insufficient_privilege;
 end if;
 enviou:=old.etapa='pre_analise' and new.etapa='aprovacao';
 if (new.etapa,new.situacao,new.corretor_id) is distinct from (old.etapa,old.situacao,old.corretor_id) and loc_ciclo.ocupada(old.id) then
  raise exception 'Há um envio em curso. Tente novamente.' using errcode='55000';
 end if;
 update loc_ciclo.ficha set envio=case when new.etapa<>'pre_analise' or new.situacao<>'ativa' or new.devolvida
  or new.motivo_devolucao is not null or new.pre_renda_dispensada or loc_ciclo.posterior(new) then 'enviada' else envio end,
  primeira=case when enviou and envio='nunca' then new.etapa_desde else primeira end,
  decisao=case when new.situacao='ativa' then null else decisao end where loc=old.id;
 return new;
end$$;
create trigger locacao_00_ciclo after insert on public.locacoes for each row execute function loc_ciclo.pai();
create trigger locacao_01_ciclo before update or delete on public.locacoes for each row execute function loc_ciclo.pai();

-- Todos os filhos operacionais, inclusive acessos service_role e os dois netos de convite.
-- Não interceptar baixa/repasse independentes do Financeiro.
create function loc_ciclo.filho() returns trigger language plpgsql security definer set search_path='' as $$
declare i uuid; o uuid; l public.locacoes; f loc_ciclo.ficha; k uuid; posterior boolean:=false;
begin
 if tg_op='UPDATE' and old.organization_id<>new.organization_id then raise insufficient_privilege; end if;
 o:=case when tg_op='DELETE' then old.organization_id else new.organization_id end;
 if tg_table_name in ('locacao_link_arquivos','locacao_pre_link_arquivos') then
  if tg_op='UPDATE' and old.link_id<>new.link_id then raise insufficient_privilege; end if;
  k:=case when tg_op='DELETE' then old.link_id else new.link_id end;
  if tg_table_name='locacao_link_arquivos' then select locacao_id into i from public.locacao_links where id=k and organization_id=o;
  else select locacao_id into i from public.locacao_pre_links where id=k and organization_id=o; end if;
  if i is null and tg_op='DELETE' and pg_trigger_depth()>1 then return old; end if;
 else
  if tg_op='UPDATE' and old.locacao_id<>new.locacao_id then raise insufficient_privilege; end if;
  i:=case when tg_op='DELETE' then old.locacao_id else new.locacao_id end;
 end if;
 if tg_op='DELETE' and loc_ciclo.eliminando(i) then return old; end if;
 -- Baixas e manutenção de contrato são do Financeiro, não da esteira.
 -- Nenhum UPDATE move o vínculo e a existência de qualquer deles já veda exclusão.
 if tg_op='UPDATE' and tg_table_name in ('locacao_contratos','locacao_intermediacoes') then return new; end if;
 select * into l from public.locacoes where id=i and organization_id=o for update;
 if not found then raise insufficient_privilege; end if;
 select * into f from loc_ciclo.ficha where loc=i and org=o for update;
 if not found then raise insufficient_privilege; end if;
 -- Uma consulta autorizada reserva internamente apenas estes dois INSERTs,
 -- no mesmo ciclo, transação e identidade. Não é uma edição da ficha.
 if tg_op='INSERT' and tg_table_name in ('locacao_pacote_downloads','locacao_eventos') then
  if tg_table_name='locacao_pacote_downloads' then
   if new.baixado_por=auth.uid() then
    update loc_ciclo.reservas set finalidade='evento:'||auth.uid()||':'||pg_current_xact_id()
     where org=o and loc=i and ciclo=f.ciclo and finalidade='pacote:'||auth.uid()||':'||pg_current_xact_id();
    if found then return new; end if;
   end if;
  elsif new.ator_id=auth.uid() and new.papel='corretor' and new.etapa=l.etapa
      and new.descricao='Pacote para a administradora baixado' then
   delete from loc_ciclo.reservas where org=o and loc=i and ciclo=f.ciclo
     and finalidade='evento:'||auth.uid()||':'||pg_current_xact_id();
   if found then return new; end if;
  end if;
 end if;
 if f.arquivada is not null then raise insufficient_privilege using message='Ficha indisponível.'; end if;
 if tg_table_name='locacao_eventos' then
  if tg_op<>'INSERT' then raise insufficient_privilege; end if;
  posterior:=new.etapa<>'pre_analise' or new.descricao ~* '(gestora|aprovad|reprovad|devolvid|encerrad)';
  if new.descricao='Pré-análise enviada à gestora' and new.etapa='aprovacao' and new.papel='corretor' and l.etapa='aprovacao' then
   update loc_ciclo.ficha set submissao=new.id where loc=i;
  end if;
 elsif tg_table_name='locacao_doc_leituras' and tg_op<>'DELETE' then
  if not exists(select from public.locacao_documentos where id=new.documento_id and locacao_id=i and organization_id=o) then raise insufficient_privilege; end if;
 elsif tg_table_name in ('locacao_documentos','locacao_minutas','locacao_anexos','locacao_docs_finais') and tg_op<>'DELETE' then
  if not starts_with(new.storage_path,o||'/'||i||'/') then raise insufficient_privilege; end if;
  posterior:=tg_table_name<>'locacao_documentos';
 elsif tg_table_name in ('locacao_link_arquivos','locacao_pre_link_arquivos') and tg_op<>'DELETE' then
  if not starts_with(new.path,o||'/'||i||'/') then raise insufficient_privilege; end if;
 else
  posterior:=exists(select from loc_ciclo.grafo where rel=tg_relid and not preliminar);
 end if;
 update loc_ciclo.ficha set envio=case when posterior then 'enviada' else envio end where loc=i;
 if tg_op='DELETE' then return old; end if;
 return new;
end$$;
do $$declare t regclass; begin
 for t in select rel from loc_ciclo.grafo union all select unnest(array['public.locacao_link_arquivos','public.locacao_pre_link_arquivos','public.locacao_parceiro_pagamento']::regclass[]) loop
  execute format('create trigger locacao_ciclo_guard before insert or update or delete on %s for each row execute function loc_ciclo.filho()',t);
 end loop;
end$$;

-- Causa estruturada: só a RPC oficial associa a decisão à submissão corrente.
create function loc_ciclo.decidiu(i uuid) returns void language plpgsql set search_path='' as $$
begin
 update loc_ciclo.ficha f set decisao=e.id from public.locacao_eventos e join public.locacoes l on l.id=e.locacao_id
 where f.loc=i and l.id=i and l.organization_id=e.organization_id and e.ator_id=auth.uid() and e.papel='gestora'
 and l.situacao='encerrada' and l.etapa='aprovacao' and e.etapa='aprovacao' and e.id>f.submissao
 and e.descricao=left('Pré-análise REPROVADA e locação encerrada: '||l.motivo_devolucao,500)
 and e.id=(select max(id) from public.locacao_eventos where locacao_id=i);
end$$;
create function loc_ciclo.p3(l public.locacoes,f loc_ciclo.ficha) returns boolean language sql stable set search_path='' as $$
 select l.etapa='aprovacao' and not l.devolvida and l.situacao='encerrada' and f.envio='enviada' and not loc_ciclo.posterior(l)
 and exists(select from public.locacao_eventos e join public.locacao_eventos s on s.id=f.submissao
  where e.id=f.decisao and e.locacao_id=l.id and e.organization_id=l.organization_id and e.id>s.id and e.papel='gestora'
   and e.ator_id is not null and e.etapa='aprovacao' and s.locacao_id=l.id and s.organization_id=l.organization_id
   and s.papel='corretor' and s.etapa='aprovacao' and s.descricao='Pré-análise enviada à gestora'
   and e.descricao=left('Pré-análise REPROVADA e locação encerrada: '||l.motivo_devolucao,500))
 and not exists(select from public.locacao_eventos where locacao_id=l.id and id>f.decisao and papel<>'ciclo')
$$;

create function loc_ciclo.projecao(l public.locacoes) returns jsonb language plpgsql stable set search_path='' as $$
declare f loc_ciclo.ficha; p loc_ciclo.portas; dono boolean; gerencia boolean; opera boolean; agir boolean; x boolean:=false; a boolean:=false; r boolean:=false; retorno boolean:=false;
begin
 select * into f from loc_ciclo.ficha where org=l.organization_id and loc=l.id;
 select * into p from loc_ciclo.portas where org=l.organization_id;
 dono:=auth.uid()=l.corretor_id and loc_ciclo.corretor(l.organization_id);
 gerencia:=loc_ciclo.gestao(l.organization_id);
 -- Revisão para as escritas já autorizadas, mesmo sem gestão do ciclo. Não é permissão.
 opera:=(auth.uid()=l.corretor_id and (l.etapa in ('pre_analise','documentacao','conferencia','minuta','pos_assinatura','chaves','comissao')
        or (l.etapa='assinatura' and l.assinatura->>'enviado_em' is null)))
    or (l.etapa in ('pre_analise','documentacao') and public.has_any_role(auth.uid(),array['admin','super_admin']::public.app_role[]))
    or (l.etapa='aprovacao' and gerencia)
    or (l.etapa in ('conferencia','minuta','assinatura','pos_assinatura','chaves','comissao') and public.locacao_tem_papel(auth.uid(),'contratos'))
    or (l.etapa in ('assinatura','pos_assinatura','chaves','comissao') and public.locacao_tem_papel(auth.uid(),'vistoria'))
    or (l.etapa in ('minuta','assinatura','pos_assinatura','chaves','comissao') and l.garantia in ('seguro_fianca','loft')
        and (auth.uid()=l.corretor_id or public.locacao_tem_papel(auth.uid(),'vistoria')))
    -- Pedido aberto: o autor ainda visível pode cancelar mesmo após troca de responsável.
    or exists(select from public.locacao_garantia_pedidos q where q.organization_id=l.organization_id and q.locacao_id=l.id
       and q.estado='aberto' and (q.pedido_por=auth.uid() or public.locacao_tem_papel(auth.uid(),'contratos')))
    or exists(select from public.locacao_andamentos n where n.organization_id=l.organization_id and n.locacao_id=l.id
       and n.resolvido_em is null and n.aguardando is not null and (public.locacao_tem_papel(auth.uid(),'contratos')
         or (n.aguardando='corretor' and l.corretor_id=auth.uid())))
    -- Reenvio existente: final ativo, destino do tipo e telefone apto; a trava de
    -- canal, sessão, reserva e limites continuam obrigatórios no serviço.
    or (l.etapa in ('assinatura','pos_assinatura','chaves','comissao') and public.locacao_finais_pode_ver(l)
      and exists(select from public.locacao_docs_finais d cross join lateral unnest(public.locacao_final_destinos(d.tipo)) dest
        where d.organization_id=l.organization_id and d.locacao_id=l.id
          and public.locacao_final_tel_ok(public.locacao_final_telefone(l,dest))));
 agir:=f.loc is not null and loc_ciclo.local_ok(l.organization_id);
 if agir and p.acoes and p.drenado and (dono or gerencia) and not loc_ciclo.ocupada(l.id) then
  if f.envio='nunca' and dono and p.limpeza and f.arquivada is null then x:=loc_ciclo.integra(l);
  elsif f.envio='enviada' then
   retorno:=loc_ciclo.p3(l,f); a:=f.arquivada is null; r:=not a and (l.situacao='ativa' or retorno);
  end if;
 end if;
 return jsonb_build_object('arquivada',f.arquivada is not null,'arquivada_em',f.arquivada,
  'envio',coalesce(f.envio,'incerta'),'primeiro_envio',f.primeira,'reabrir_pre',r and retorno,
  'revisao',case when agir and (x or a or r or (opera and l.situacao='ativa' and f.arquivada is null)) then f.revisao end,
  'excluir',x,'arquivar',a,'reabrir',r);
end$$;

-- Os novos eventos usam fila e trava existentes, sem texto livre. Não suprimir o autoaviso do titular.
alter table public.locacao_avisos drop constraint locacao_avisos_evento_check;
alter table public.locacao_avisos add constraint locacao_avisos_evento_check check(evento in
 ('minuta_enviada','pendencia','ajuste','devolvida','andamento','vistoria_vespera','vistoria_2h','vistoria_concluida',
  'troca_pedida','troca_recusada','correcao_pre','reenvio_pre'));
create function loc_ciclo.aviso(i uuid,ev text) returns void language sql set search_path='' as $$
 insert into public.locacao_avisos(organization_id,locacao_id,evento,chave,destinatario_id,texto)
 select l.organization_id,i,ev,concat(i,':',ev,':',f.ciclo,':',f.submissao,':',m.user_id),m.user_id,
 case when ev='correcao_pre' then 'Reaberta na Pré-análise. Corrija os dados e reenvie à gestora.' else 'Pré-análise reenviada. Confira para decidir.' end
 from public.locacoes l join loc_ciclo.ficha f on f.loc=l.id join public.organization_members m on m.organization_id=l.organization_id
 where l.id=i and f.reativada is not null and loc_ciclo.ativo(l.organization_id,m.user_id)
 and (ev='correcao_pre' or not exists(select from public.locacao_eventos e where e.locacao_id=i and e.id>f.reativada and e.id<f.submissao and e.descricao='Pré-análise enviada à gestora'))
 and ((ev='correcao_pre' and m.user_id=l.corretor_id) or (ev='reenvio_pre' and exists(select from public.locacao_papeis p
 where p.organization_id=l.organization_id and p.user_id=m.user_id and p.papel='gestora')))
 on conflict(chave) do nothing
$$;
create function loc_ciclo.valido(a public.locacao_avisos) returns boolean language sql stable set search_path='' as $$
 select a.evento not in ('correcao_pre','reenvio_pre') or exists(
  select from public.locacoes l join loc_ciclo.ficha f on f.loc=l.id join loc_ciclo.portas p on p.org=f.org
  where l.id=a.locacao_id and l.organization_id=a.organization_id and p.avisos and f.arquivada is null and l.situacao='ativa'
   and loc_ciclo.ativo(f.org,a.destinatario_id) and a.chave=concat(l.id,':',a.evento,':',f.ciclo,':',f.submissao,':',a.destinatario_id)
   and ((a.evento='correcao_pre' and l.corretor_id=a.destinatario_id and l.etapa='pre_analise' and l.devolvida)
    or (a.evento='reenvio_pre' and l.etapa='aprovacao' and exists(select from public.locacao_papeis lp where lp.organization_id=f.org
       and lp.user_id=a.destinatario_id and lp.papel='gestora'))))
$$;

create function loc_ciclo.executar(i uuid,v uuid,conf boolean,op_id uuid,acao_id text) returns jsonb language plpgsql set search_path='' as $$
declare o uuid:=public.locacao_ctx(); u uuid:=auth.uid(); l public.locacoes; f loc_ciclo.ficha; ant loc_ciclo.operacoes;
 p jsonb; r jsonb; b uuid; reativa boolean; destino text; instante timestamptz;
begin
 if conf is not true or op_id is null or v is null or i is null then raise insufficient_privilege; end if;
 select * into l from public.locacoes where id=i and organization_id=o for update;
 select * into f from loc_ciclo.ficha where loc=i and org=o for update;
 if not loc_ciclo.local_ok(o) then raise insufficient_privilege; end if;
 select * into ant from loc_ciclo.operacoes where org=o and ator=u and op=op_id;
 if found then
  if (ant.loc,ant.acao,ant.origem) is distinct from (i,acao_id,v) then raise insufficient_privilege; end if;
  if acao_id='excluir' and loc_ciclo.corretor(o) and exists(select from loc_ciclo.limpezas where loc=i and org=o and ator=u) then return ant.resposta; end if;
  if l.id is not null and public.locacao_pode_ver(l) and (loc_ciclo.gestao(o) or (l.corretor_id=u and loc_ciclo.corretor(o))) then return ant.resposta; end if;
  raise insufficient_privilege;
 end if;
 if l.id is null or f.loc is null or not public.locacao_pode_ver(l) then raise insufficient_privilege; end if;
 p:=loc_ciclo.projecao(l);
 if (p->>acao_id)::boolean is not true or v<>f.revisao then raise insufficient_privilege; end if;
 instante:=clock_timestamp();
 if acao_id='excluir' then
  insert into loc_ciclo.limpezas(org,loc,ator) values(o,i,u) returning recibo into b;
  delete from public.locacoes where id=i and organization_id=o;
  if not found then raise insufficient_privilege; end if;
  r:=jsonb_build_object('ok',true,'situacao','excluida','recibo',b);
  insert into loc_ciclo.operacoes values(o,u,op_id,i,acao_id,v,f.ciclo,null,r);
  return r;
 end if;
 reativa:=acao_id='reabrir' and (p->>'reabrir_pre')::boolean;
 if acao_id='arquivar' then
  -- Revoga o segredo, não apaga as respostas já dadas nem revalida os links ao retornar.
  update public.locacao_links set token_hash=encode(extensions.gen_random_bytes(32),'hex') where locacao_id=i;
  update public.locacao_pre_links set token_hash=encode(extensions.gen_random_bytes(32),'hex') where locacao_id=i;
  update public.locacao_avisos set status='expirado' where locacao_id=i and status in ('pendente','falhou');
  destino:='arquivada';
 else
  update loc_ciclo.ficha set arquivada=null,por=null,reativada=case when reativa then decisao else reativada end where loc=i;
  destino:='ativa';
 end if;
 insert into loc_ciclo.operacoes values(o,u,op_id,i,acao_id,v,f.ciclo,case when reativa then f.decisao end,'{}');
 if reativa then
  update public.locacoes set situacao='ativa',etapa='pre_analise',devolvida=true,etapa_desde=instante,atualizado_em=instante where id=i;
  perform loc_ciclo.aviso(i,'correcao_pre');
 end if;
 insert into public.locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id,em)
 values(o,i,case when reativa then 'pre_analise' else l.etapa end,'ciclo',case when reativa then 'Reaberta na Pré-análise: encerrada arquivada → ativa para correção'
 when destino='ativa' then 'Ficha reaberta: arquivada → ativa' else 'Ficha arquivada: '||l.situacao||' → arquivada' end,u,instante);
 if destino='arquivada' then update loc_ciclo.ficha set arquivada=instante,por=u,ciclo=ciclo+1 where loc=i; end if;
 r:=jsonb_build_object('ok',true,'situacao',destino,'revisao',(select revisao from loc_ciclo.ficha where loc=i),'reativada',reativa);
 update loc_ciclo.operacoes set resposta=r where org=o and ator=u and op=op_id;
 return r;
end$$;

-- Contrato da fronteira de efeitos. Sem TTL automático: crash não prova fim de upload.
create function loc_ciclo.servico(i uuid,modo text,chave uuid) returns jsonb language plpgsql set search_path='' as $$
declare l public.locacoes; f loc_ciclo.ficha; b uuid; t loc_ciclo.limpezas;
begin
 if modo='recibo' then
  select * into t from loc_ciclo.limpezas where recibo=chave and ator=auth.uid() and org=public.locacao_ctx();
  if not found or not loc_ciclo.local_ok(t.org) or not loc_ciclo.corretor(t.org) then raise insufficient_privilege; end if;
  return jsonb_build_object('estado',t.estado);
 end if;
 if current_setting('role',true) is distinct from 'service_role' then raise insufficient_privilege; end if;
 if modo='limpar' then
  select * into t from loc_ciclo.limpezas where (estado in ('pendente','falhou') or (estado='em_curso' and tentativa<clock_timestamp()-interval '30 minutes'))
   and tx<>pg_current_xact_id() order by tentativa nulls first,criada limit 1 for update skip locked;
  if not found then return null; end if;
  update loc_ciclo.limpezas set reserva=gen_random_uuid(),estado='em_curso',tentativa=clock_timestamp() where loc=t.loc returning reserva into b;
  return jsonb_build_object('reserva',b,'prefixo','locacao-documentos/'||t.org||'/'||t.loc||'/');
 elsif modo in ('concluida','falhou') then
  update loc_ciclo.limpezas set estado=modo,reserva=null,tentativa=case when modo='falhou' then tentativa end where reserva=chave and estado='em_curso';
  if not found then raise insufficient_privilege; end if;
  return '{"ok":true}';
 elsif modo='fila' then
  return (select coalesce(jsonb_agg(x.locacao_id),'[]') from (select distinct a.locacao_id from public.locacao_avisos a
   where a.evento in ('correcao_pre','reenvio_pre') and a.status='pendente' and a.criado_em>=now()-interval '24 hours' and loc_ciclo.valido(a) limit 50) x);
 elsif modo='retomar' then
  select locacao_id into i from public.locacao_avisos where id=chave;
 end if;
 select * into l from public.locacoes where id=i for update;
 select * into f from loc_ciclo.ficha where loc=i for update;
 if not found or f.arquivada is not null then raise insufficient_privilege; end if;
 if modo='consultar' and chave is null and l.situacao='ativa' and public.locacao_modulo_ligado(f.org) then
  return jsonb_build_object('revisao',f.revisao);
 elsif modo='consumir' and l.situacao='ativa' and public.locacao_modulo_ligado(f.org) then
  if not exists(select from loc_ciclo.reservas where loc=i and reserva=chave and ciclo=f.ciclo) then raise insufficient_privilege; end if;
  return jsonb_build_object('ok',true);
 elsif modo='liberar' then
  delete from loc_ciclo.reservas where loc=i and reserva=chave;
  if not found then raise insufficient_privilege; end if;
  -- Drenar mesmo quando outra aba venceu. Só continuar a cadeia (p.ex.
  -- leitura em lote) se o chamador ainda tem a versão exata antes da liberação.
  update loc_ciclo.ficha set versao=versao where loc=i;
  if nullif(current_setting('request.headers',true),'')::jsonb->>'x-locacao-revisao'=f.revisao::text then
   return '{"ok":true}'::jsonb || loc_ciclo.sucessora(l);
  end if;
  return '{"ok":true}';
 elsif modo='retomar' then
  update public.locacao_avisos a set status='pendente',erro=null where id=chave and status='falhou' and evento in ('correcao_pre','reenvio_pre') and loc_ciclo.valido(a) and criado_em>=now()-interval '24 hours';
  if not found then raise insufficient_privilege; end if;
  return '{"ok":true}';
 end if;
 if l.situacao<>'ativa' or not public.locacao_modulo_ligado(f.org) or modo is null or modo not in ('upload','download','ia','assinatura','link') or chave is distinct from f.revisao then raise insufficient_privilege; end if;
 insert into loc_ciclo.reservas(org,loc,ciclo,finalidade) values(f.org,i,f.ciclo,modo) returning reserva into b;
 update loc_ciclo.ficha set versao=versao where loc=i returning revisao into f.revisao;
 -- A própria reserva avança a revisão. F2 vincula a sucessora ao upload, sem
 -- reler uma revisão possivelmente já substituída por outra aba antes do registro.
 if modo in ('upload','ia','assinatura') then return jsonb_build_object('reserva',b,'revisao',f.revisao); end if;
 return jsonb_build_object('reserva',b);
end$$;

-- Entradas anteriores continuam com os mesmos nomes, donos e ACLs. Preservar literalmente
-- o restante das funções instaladas e abortar se uma âncora divergir. Guardar DDL p/ reversão.
create function loc_ciclo.aberta(i uuid) returns boolean language plpgsql volatile set search_path='' as $$
declare l public.locacoes;
begin
 select * into l from public.locacoes where id=i for update;
 return l.situacao='ativa' and exists(select from loc_ciclo.ficha where loc=i and org=l.organization_id and arquivada is null for update);
end$$;
create function loc_ciclo.exigir(i uuid) returns void language plpgsql volatile set search_path='' as $$
begin
 if loc_ciclo.aberta(i) is not true then raise insufficient_privilege using message='Ficha indisponível.'; end if;
end$$;
create function loc_ciclo.atual(l public.locacoes) returns void language plpgsql set search_path='' as $$
declare v text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-locacao-revisao'; f loc_ciclo.ficha;
begin
 select * into strict f from loc_ciclo.ficha where loc=l.id;
 if (f.ciclo>0 or v is not null or exists(select from loc_ciclo.portas where org=f.org and acoes))
  and v is distinct from f.revisao::text then raise insufficient_privilege using message='Atualize a ficha antes de continuar.'; end if;
end$$;

-- Só no retorno de sucesso das RPCs de operador abaixo, ainda sob as duas travas.
-- VOLATILE: observar também o último gatilho da própria gravação. Sem cabeçalho
-- no legado, preservar o JSON original. A revisão numérica do texto é independente.
create function loc_ciclo.sucessora(l public.locacoes) returns jsonb language plpgsql volatile set search_path='' as $$
declare v uuid;
begin
 if nullif(current_setting('request.headers',true),'')::jsonb->>'x-locacao-revisao' is null then return '{}'; end if;
 select revisao into strict v from loc_ciclo.ficha where org=l.organization_id and loc=l.id;
 return jsonb_build_object('revisao_ficha',v);
end$$;

do $patch$
declare par record; alvo regprocedure; antes text; depois text;
begin
 for par in select * from (values
 ('lista', $q$(public.locacao_json(l) - 'ficha')$q$, $q$(public.locacao_json(l) - 'ficha') || jsonb_build_object('ciclo',loc_ciclo.projecao(l))$q$),
 ('detalhe','RETURN public.locacao_json(_l)', $q$RETURN public.locacao_json(_l) || jsonb_build_object('ciclo',loc_ciclo.projecao(_l))$q$),
 ('consultar_imovel','SELECT l.numero, l.etapa,','SELECT exists(select from loc_ciclo.ficha where loc=l.id and arquivada is not null) as arquivada, l.numero, l.etapa,'),
 ('consultar_imovel','m.grau > 1','m.grau > 1 and not m.arquivada'),
 ('consultar_imovel','m.cod, m.ender, m.grau,','m.cod, m.ender, m.grau, count(*) filter(where m.arquivada) over(partition by m.chave) as arquivadas,'),
 ('consultar_imovel',$q$'processos_ativos', t.ativos$q$,$q$'arquivadas',t.arquivadas,'processos_ativos', t.ativos$q$),
 ('pega','RETURN _l;', 'perform loc_ciclo.exigir(_l.id); RETURN _l;'),
 ('gestora_decidir','IF _aprovar IS NULL','perform loc_ciclo.atual(_l); IF _aprovar IS NULL'),
 ('gestora_decidir',$q$'Pré-análise REPROVADA e locação encerrada: ' || _m);$q$,$q$'Pré-análise REPROVADA e locação encerrada: ' || _m); perform loc_ciclo.decidiu(_id);$q$),
 -- Escritas operacionais. O carregador da ficha já tomou as duas travas.
 ('corretor_minuta','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('contratos_acao','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('pos_acao','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('moradores_salvar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('vistoria_agendar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('protocolo','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('lancamento_salvar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('andamento_registrar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('andamento_resolver','_l := public.locacao_pega(_n.locacao_id);',$q$_l := public.locacao_pega(_n.locacao_id);
  perform loc_ciclo.atual(_l);
  SELECT * INTO STRICT _n FROM public.locacao_andamentos WHERE id=_andamento AND organization_id=_org AND locacao_id=_l.id FOR UPDATE;$q$),
 ('troca_pedir','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 -- Ponto comum a cancelar e recusar. Trava do pedido sempre depois da ficha.
 ('troca_pedido_pega','SELECT * INTO _p FROM public.locacao_garantia_pedidos','perform loc_ciclo.atual(_l); SELECT * INTO _p FROM public.locacao_garantia_pedidos'),
 -- Cadastro associado ao lançamento, não baixa financeira. A porta de leitura
 -- do Financeiro independe de poder abrir a ficha. Não alterar o JSON sem parceria.
 ('parceiro_pag_ler',$q$RETURN jsonb_build_object('pode', true,$q$,$q$RETURN coalesce((
    select jsonb_build_object('revisao_ficha',f.revisao) from loc_ciclo.ficha f
    join public.locacoes l on l.organization_id=f.org and l.id=f.loc
    where f.org=_org and f.loc=_id and f.arquivada is null and l.situacao='ativa'
      and _x.organization_id=_org and _x.parceria<>'nenhuma' and loc_ciclo.local_ok(_org)
      and (f.ciclo>0 or exists(select from loc_ciclo.portas where org=_org and acoes))
  ),'{}'::jsonb) || jsonb_build_object('pode', true,$q$),
 ('parceiro_pag_salvar','SELECT * INTO _x FROM public.locacao_lancamentos',
   'perform loc_ciclo.exigir(_l.id); perform loc_ciclo.atual(_l); SELECT * INTO _x FROM public.locacao_lancamentos'),
 ('salvar_pre','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('imovel_tipo_definir','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 -- montagem_pega também inicializa _l via locacao_pega.
 ('montagem_salvar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('texto_rascunho_salvar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('texto_regerar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 -- Documentação pode salvar antes de enviar ou preparar a leitura do anexo.
 ('contrato_salvar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('enviar_documentacao','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('leitura_preparar','_l := public.locacao_pega(_d.locacao_id);','_l := public.locacao_pega(_d.locacao_id); perform loc_ciclo.atual(_l);'),
 -- Incluir também o retorno sem mudança do tipo (mesmo UUID).
 ('salvar_pre','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('imovel_tipo_definir','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('montagem_salvar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('texto_rascunho_salvar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('texto_regerar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('documento_registrar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('contrato_salvar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('leitura_preparar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 -- Resposta da última gravação da intenção, não da gravação delegada.
 ('corretor_minuta','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('contratos_acao','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('pos_acao','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('moradores_salvar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('vistoria_agendar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('protocolo','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('lancamento_salvar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('andamento_registrar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('troca_pedir','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('troca_pedido_cancelar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('troca_pedido_recusar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('parceiro_pag_salvar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('final_registrar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('anexo_registrar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('minuta_registrar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('texto_guardar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('leitura_gravar','RETURN jsonb_build_object(', 'RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('texto_guardar_gerada','RETURN _reg || jsonb_build_object(', 'RETURN _reg || loc_ciclo.sucessora(_l) || jsonb_build_object('),
 ('enviar_pre','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 -- O inicializador de _l já travou a locação e a ficha via locacao_pega.
 -- Conferir a revisão da aba antes de substituir ou cancelar qualquer convite.
 ('pre_links_emitir','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('pre_links_modo','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('links_emitir','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('links_modo','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 -- Conferir também no registro (inclusive via texto_guardar/guardar_gerada).
 -- A remoção só resolve a ficha no corpo. A troca arquiva ou reativa anexos.
 ('documento_preparar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('documento_registrar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('documento_remover','_l := public.locacao_pega(_d.locacao_id);','_l := public.locacao_pega(_d.locacao_id); perform loc_ciclo.atual(_l);'),
 ('anexo_preparar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('anexo_registrar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('minuta_preparar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('minuta_registrar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('final_preparar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('final_registrar','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('trocar_garantia','BEGIN','BEGIN perform loc_ciclo.atual(_l);'),
 ('enviar_pre',$q$'Pré-análise enviada à gestora');$q$,$q$'Pré-análise enviada à gestora'); perform loc_ciclo.aviso(_id,'reenvio_pre');$q$),
 ('trg_avisos','ELSIF NEW.devolvida',$q$ELSIF OLD.situacao='encerrada' and NEW.situacao='ativa' THEN RETURN NULL;
    ELSIF NEW.devolvida$q$),
 ('avisos_pode','RETURN _l.id IS NOT NULL','RETURN exists(select from loc_ciclo.ficha where loc=_id and arquivada is null) AND _l.id IS NOT NULL'),
 ('avisos_reservar','BEGIN','BEGIN if loc_ciclo.aberta(_id) is not true then return; end if;'),
 ('avisos_reservar',$q$AND a.status = 'pendente'$q$,$q$AND a.status = 'pendente' and loc_ciclo.valido(a)$q$),
 ('avisos_reservar','AND p.organization_id = u.organization_id',$q$AND (p.organization_id = u.organization_id or u.evento in ('correcao_pre','reenvio_pre'))$q$),
 ('avisos_reservar','(l.corretor_id = u.destinatario_id',$q$(u.evento='reenvio_pre' or l.corretor_id = u.destinatario_id$q$),
 ('vistoria_lembretes_gerar',$q$WHERE l.situacao = 'ativa'$q$,$q$WHERE exists(select from loc_ciclo.ficha where loc=l.id and arquivada is null) and l.situacao = 'ativa'$q$),
 ('vistoria_lembretes_gerar',$q$_a := _r.pos$q$,$q$if loc_ciclo.aberta(_r.id) is not true then continue; end if; _a := _r.pos$q$),
 ('final_reservar','BEGIN','BEGIN if loc_ciclo.aberta((select locacao_id from public.locacao_docs_finais where id=_doc)) is not true then return; end if;'),
 ('leitura_gravar','BEGIN','BEGIN perform loc_ciclo.exigir((select locacao_id from public.locacao_documentos where id=_doc));'),
 ('leitura_gravar','WHERE id = _d.locacao_id FOR UPDATE;', 'WHERE id = _d.locacao_id FOR UPDATE; perform loc_ciclo.atual(_l);'),
 ('final_reservar',$q$IF _l.id IS NULL OR _l.situacao <> 'ativa' THEN RETURN; END IF;$q$,
   $q$IF _l.id IS NULL OR _l.situacao <> 'ativa' THEN RETURN; END IF; perform loc_ciclo.atual(_l);$q$),
 -- Consultas internas (*_ver e pacote_preparar) conservam as permissões originais.
 -- A autorização e o condomínio continuam sendo os da própria RPC. Nunca
 -- aceitar confirmação sem o download E seu evento, nem em caso de falha silenciosa.
 ('pacote_registrar','public.locacao_ctx();','public.locacao_ctx() FOR UPDATE;'),
 ('pacote_registrar','INSERT INTO public.locacao_pacote_downloads',$q$
  PERFORM 1 FROM loc_ciclo.ficha WHERE org=_l.organization_id AND loc=_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  -- Revalidar a disponibilidade após a montagem, sem liberar registro avulso
  -- em Pré sem moradores (histórico posterior impediria a reativação).
  PERFORM public.locacao_pacote_preparar(_id);
  INSERT INTO loc_ciclo.reservas(org,loc,ciclo,finalidade)
    SELECT org,loc,ciclo,'pacote:'||auth.uid()||':'||pg_current_xact_id()
    FROM loc_ciclo.ficha WHERE loc=_id AND org=_l.organization_id;
  INSERT INTO public.locacao_pacote_downloads$q$),
 ('pacote_registrar',$q$PERFORM public.locacao_evento(_l, 'corretor', 'Pacote para a administradora baixado');$q$,$q$
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  INSERT INTO public.locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id)
    VALUES (_l.organization_id,_id,_l.etapa,'corretor','Pacote para a administradora baixado',auth.uid());
  IF NOT FOUND OR EXISTS (SELECT FROM loc_ciclo.reservas WHERE org=_l.organization_id AND loc=_id
    AND finalidade IN ('pacote:'||auth.uid()||':'||pg_current_xact_id(),'evento:'||auth.uid()||':'||pg_current_xact_id()))
  THEN RAISE insufficient_privilege; END IF;$q$),
 ('link_validar','IF _escrita AND _l.id IS NOT NULL THEN','if loc_ciclo.aberta(_l.id) is not true then return null; end if; IF _l.id IS NOT NULL THEN'),
 ('link_validar','PERFORM 1 FROM public.locacoes WHERE id = _l.id FOR UPDATE;', 'SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id FOR UPDATE;'),
 ('pre_link_validar','IF _escrita AND _l.id IS NOT NULL THEN','if loc_ciclo.aberta(_l.id) is not true then return null; end if; IF _l.id IS NOT NULL THEN'),
 ('link_validar',$q$OR _k.status = 'enviado' OR _k.expira_em <= now()$q$,$q$OR (_escrita and _k.status = 'enviado') OR _k.expira_em <= clock_timestamp()$q$),
 ('pre_link_validar',$q$OR _k.status = 'enviado' OR _k.expira_em <= now()$q$,$q$OR (_escrita and _k.status = 'enviado') OR _k.expira_em <= clock_timestamp()$q$)
 ) a(nome,de,para)
 loop
  select oid into strict alvo from pg_proc where pronamespace='public'::regnamespace and proname='locacao_'||par.nome and prosecdef;
  antes:=pg_get_functiondef(alvo); depois:=replace(antes,par.de,par.para);
  if antes=depois then raise exception 'Reconciliar %: %',alvo,par.de; end if;
  execute depois;
  insert into loc_ciclo.originais values(alvo,antes,pg_get_functiondef(alvo)) on conflict(funcao) do update set novo=excluded.novo;
 end loop;
end$patch$;

create function loc_ciclo.chamar(nome text,i uuid,v uuid,conf boolean,op uuid,modo text default null) returns jsonb
language plpgsql set search_path='' as $$
declare inicio timestamptz:=clock_timestamp(); ref uuid:=gen_random_uuid(); org_id uuid; resp jsonb;
begin
 org_id:=public.current_org_id();
 raise log '%',jsonb_build_object('operacao',nome,'correlacao',ref,'org',org_id,'resultado','inicio','ms',0);
 if nome in ('recibo','servico') then resp:=loc_ciclo.servico(i,modo,op);
 else resp:=loc_ciclo.executar(i,v,conf,op,nome); end if;
 raise log '%',jsonb_build_object('operacao',nome,'correlacao',ref,'org',org_id,'resultado','ok','ms',extract(epoch from clock_timestamp()-inicio)*1000);
 return resp;
exception when others then
 raise log '%',jsonb_build_object('operacao',nome,'correlacao',ref,'org',org_id,'resultado','erro','codigo',sqlstate,'ms',extract(epoch from clock_timestamp()-inicio)*1000);
 raise;
end$$;
-- jsonb é intencional: 'true', 1 e 'on' não são uma confirmação booleana.
create function public.locacao_excluir(id uuid,revisao uuid,confirmar jsonb,operacao uuid) returns jsonb
language sql security definer set search_path='' as $$select loc_ciclo.chamar('excluir',id,revisao,confirmar='true'::jsonb,operacao)$$;
create function public.locacao_arquivar(id uuid,revisao uuid,operacao uuid) returns jsonb
language sql security definer set search_path='' as $$select loc_ciclo.chamar('arquivar',id,revisao,true,operacao)$$;
create function public.locacao_reabrir(id uuid,revisao uuid,operacao uuid) returns jsonb
language sql security definer set search_path='' as $$select loc_ciclo.chamar('reabrir',id,revisao,true,operacao)$$;
create function public.locacao_recibo(recibo uuid) returns jsonb
language sql security definer set search_path='' as $$select loc_ciclo.chamar('recibo',null,null,null,recibo,'recibo')$$;
create function public.locacao_ciclo_servico(id uuid,modo text,chave uuid) returns jsonb
language sql security definer set search_path='' as $$select loc_ciclo.chamar('servico',id,null,null,chave,modo)$$;
revoke all on function public.locacao_excluir(uuid,uuid,jsonb,uuid),public.locacao_arquivar(uuid,uuid,uuid),
 public.locacao_reabrir(uuid,uuid,uuid),public.locacao_recibo(uuid),public.locacao_ciclo_servico(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.locacao_excluir(uuid,uuid,jsonb,uuid),public.locacao_arquivar(uuid,uuid,uuid),
 public.locacao_reabrir(uuid,uuid,uuid),public.locacao_recibo(uuid) to authenticated;
grant execute on function public.locacao_ciclo_servico(uuid,text,uuid) to service_role;
do $$declare t regclass; begin
 for t in select oid from pg_class where relnamespace='loc_ciclo'::regnamespace and relkind='r' loop
  execute format('alter table %s enable row level security',t);
 end loop;
end$$;
revoke all on all tables in schema loc_ciclo from public,anon,authenticated,service_role;
revoke all on all functions in schema loc_ciclo from public,anon,authenticated,service_role;
commit;
