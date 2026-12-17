-- Somente fixtures. Sem origem autoritativa, os registros privados ficam VAZIOS.
insert into reativo_lote.rodada(org,denis,corte,conciliados,saude_ate,historico_ate)
values(uid(-1),uid(1),now()-interval '5 days',0,now()+interval '1 hour',now()+interval '1 hour');
insert into reativo_lote.coorte select uid(-1),uid(i),i::text,'159'||(10000000+i) from generate_series(1001,1300)i;
insert into reativo_lote.prova select org,lead,c2s,fone,gen_random_uuid(),true,now()-interval '1 day',now(),now()+interval '1 hour',true,'reativacao',gen_random_uuid(),now()-interval '1 year',false from reativo_lote.coorte;
insert into reativo_lote.canal select organization_id,id,numero,'oficial',gen_random_uuid(),now()+interval '1 hour' from lead_aquecer_chips;
insert into reativo_lote.modelo select x.*,gen_random_uuid(),now()+interval '1 hour' from (select distinct uid(-1),m.versao,public.lead_aquecer_texto('primeira_reativacao','Ana',null,'Victoria','Imobiliária Teste',c.lead::text) primeira,public.lead_aquecer_texto('lembrete_reativacao','Ana',null,'Victoria','Imobiliária Teste',c.lead::text||':l') lembrete from reativo_lote.coorte c cross join reativo_lote.canal m) x;
