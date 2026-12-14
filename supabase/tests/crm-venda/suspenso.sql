DO $$ DECLARE q text; BEGIN
  PERFORM pg_temp.as_user('ca');
  PERFORM pg_temp.exigir((SELECT count(id) FROM leads)>1 AND (leads_painel_contagem()->>'total')::int>1,'cliente antigo');
  FOREACH q IN ARRAY ARRAY['SELECT crm_venda_quadro()', 'SELECT crm_venda_quentes_por_corretor(''todos'')',
   'SELECT crm_venda_temperatura_definir(pg_temp.id(''lca''),''frio'',1,''2026-01-01T00:00:00.123456Z'')',
   'SELECT lead_id,temperatura,revisao FROM crm_venda_temperaturas','SELECT id FROM crm_venda_leitura.recorte'] LOOP
    PERFORM pg_temp.exigir(pg_temp.err(q)='42501','acesso suspenso');
  END LOOP;
  RESET ROLE;
  PERFORM pg_temp.exigir((SELECT count(*) FROM crm_venda_temperaturas WHERE revisao=1 AND temperatura='quente')=(SELECT count(*) FROM atores),'preservação');
END $$;
