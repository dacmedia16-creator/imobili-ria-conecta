-- Uso exclusivamente dentro do contêiner isolado. Simula a capacidade da F2;
-- não existe parâmetro no produto para abrir esta porta.
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT true$$;
create function preparar() returns setof uuid language sql as $$
 select envio_id from lead_aquecer_preparar_chips(array['11900000001','11900000002','11900000003','11900000004'],'2026-12-14 12:00-03')$$;
create function conferir(ids uuid[]) returns uuid language sql as $$select (lead_reativo_lote_previa(ids)->>'revisao')::uuid$$;
create function usados(n int) returns void language plpgsql as $$begin
  insert into reativo_lote.historico select uid(-1),i::text,'159'||(10000000+i),now()-interval '1 day',uid(i+9000),true from generate_series(1001,1000+n)i;
  update reativo_lote.rodada set conciliados=n;
end $$;
