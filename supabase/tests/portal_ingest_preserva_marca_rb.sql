-- Marca o corpo de portal_ingest depois do rollback desta migration. Não imprime nada.
INSERT INTO marca SELECT 'rb', md5(pg_get_functiondef('public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure));
