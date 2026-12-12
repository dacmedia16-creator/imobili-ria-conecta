-- Marca o corpo de portal_ingest da F1 (20270415130000) para a suíte comparar com o rollback. Não imprime nada.
CREATE TEMP TABLE marca(k text PRIMARY KEY, md5 text);
INSERT INTO marca SELECT 'f1', md5(pg_get_functiondef('public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure));
