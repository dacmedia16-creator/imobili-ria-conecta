-- Pré-uso apenas. Depois de qualquer uso: desligar ações, manter proteções e reconciliar.
set local lock_timeout='5s';
lock table public.locacoes,loc_ciclo.portas,loc_ciclo.ficha,loc_ciclo.operacoes,loc_ciclo.reservas,
 loc_ciclo.limpezas,loc_ciclo.originais,public.locacao_avisos in access exclusive mode;
do $$declare t regclass; r record; begin
 if exists(select from loc_ciclo.ficha where versao>0 or arquivada is not null)
  or exists(select from loc_ciclo.portas) or exists(select from loc_ciclo.operacoes)
  or exists(select from loc_ciclo.limpezas) or exists(select from loc_ciclo.reservas)
  or exists(select from public.locacao_avisos where evento in ('correcao_pre','reenvio_pre')) then
  raise exception 'Reversão recusada: preservar o ciclo.' using errcode='55000';
 end if;
 for r in select * from loc_ciclo.originais loop
  if pg_get_functiondef(r.funcao) is distinct from r.novo then raise exception 'RPC alterada após F1'; end if;
  execute r.ddl;
 end loop;
 for t in select rel from loc_ciclo.grafo union all select unnest(array['public.locacao_link_arquivos','public.locacao_pre_link_arquivos','public.locacao_parceiro_pagamento']::regclass[]) loop
  execute format('drop trigger locacao_ciclo_guard on %s',t);
 end loop;
end$$;
drop trigger locacao_00_ciclo on public.locacoes;
drop trigger locacao_01_ciclo on public.locacoes;
alter table public.locacao_avisos drop constraint locacao_avisos_evento_check;
alter table public.locacao_avisos add constraint locacao_avisos_evento_check check(evento in
 ('minuta_enviada','pendencia','ajuste','devolvida','andamento','vistoria_vespera','vistoria_2h','vistoria_concluida','troca_pedida','troca_recusada'));
drop function public.locacao_excluir(uuid,uuid,jsonb,uuid),public.locacao_arquivar(uuid,uuid,uuid),
 public.locacao_reabrir(uuid,uuid,uuid),public.locacao_recibo(uuid),public.locacao_ciclo_servico(uuid,text,uuid);
drop trigger proteger on loc_ciclo.ficha;
do $$declare r regprocedure; begin
 for r in select oid from pg_proc where pronamespace='loc_ciclo'::regnamespace loop execute format('drop function %s',r); end loop;
end$$;
drop table loc_ciclo.grafo,loc_ciclo.portas,loc_ciclo.ficha,loc_ciclo.operacoes,loc_ciclo.reservas,loc_ciclo.limpezas,loc_ciclo.originais;
drop schema loc_ciclo restrict;
drop index public.locacoes_org_id_ciclo;
