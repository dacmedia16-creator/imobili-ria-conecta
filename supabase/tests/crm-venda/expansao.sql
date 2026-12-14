DO $$ DECLARE j jsonb; BEGIN
 PERFORM pg_temp.as_user('c1'); j:=crm_venda_quadro(); RESET ROLE;
 PERFORM pg_temp.ok((SELECT foto=pg_temp.legado() FROM anterior) AND NOT EXISTS (SELECT FROM crm_venda_temperaturas)
   AND j->>'total'='49' AND (SELECT count(*) FROM jsonb_array_elements(j->'itens') i
   WHERE i @> '{"temperatura":null,"revisao":0}' AND i ? 'portal_temperatura')=49,'S01');
END $$;
DELETE FROM leads WHERE nome='Anterior';
INSERT INTO crm_venda_temperaturas(lead_id,organization_id,temperatura,revisao)
 SELECT id,organization_id,'quente',1 FROM leads;
