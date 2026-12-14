-- Após as regras há só a carteira dos dois homônimos. Mais de mil titulares reais e marcas.
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id) SELECT pg_temp.id('v'||i) FROM generate_series(1,1001) i;
INSERT INTO profiles(id,organization_id,ativo,nome,email)
 SELECT pg_temp.id('v'||i),pg_temp.id('a'),true,'Volume',i||'@example.invalid' FROM generate_series(1,1001) i;
INSERT INTO organization_members(user_id,organization_id,ativo)
 SELECT pg_temp.id('v'||i),pg_temp.id('a'),true FROM generate_series(1,1001) i;
INSERT INTO user_roles(user_id,organization_id,role)
 SELECT pg_temp.id('v'||i),pg_temp.id('a'),'corretor' FROM generate_series(1,1001) i;
INSERT INTO leads(id,nome,organization_id,responsavel_id,telefone,origem,funil,aceito_em,created_at)
 SELECT pg_temp.id('mass'||i),'Volume',pg_temp.id('a'),pg_temp.id(CASE WHEN i>1001 THEN 'c1' ELSE 'v'||i END),
 '1100000000','manual','venda',now(),now()-i*interval '1 day' FROM generate_series(1,2002) i;
SET LOCAL session_replication_role=origin;
INSERT INTO crm_venda_temperaturas SELECT pg_temp.id('mass'||i),pg_temp.id('a'),'quente',1 FROM generate_series(1,2002) i;
ANALYZE leads;
ANALYZE crm_venda_temperaturas;
DO $$ DECLARE p jsonb; g jsonb; t timestamptz; fim uuid; BEGIN
 SELECT max(id::text)::uuid INTO fim FROM profiles WHERE id IN (SELECT responsavel_id FROM leads WHERE organization_id=pg_temp.id('a'));
 PERFORM pg_temp.as_user('c1'); t:=clock_timestamp(); p:=crm_venda_quadro();
 RAISE LOG 'volume P ms=% bytes=%',extract(epoch FROM clock_timestamp()-t)*1000,octet_length(p::text);
 RESET ROLE;
 PERFORM pg_temp.as_user('admin'); t:=clock_timestamp(); g:=crm_venda_quentes_por_corretor('todos');
 RAISE LOG 'volume G ms=% bytes=%',extract(epoch FROM clock_timestamp()-t)*1000,octet_length(g::text);
 RESET ROLE;
 PERFORM pg_temp.ok(p->>'total'='1007' AND jsonb_array_length(p->'itens')=1007 AND (p#>>'{itens,-1,id}')::uuid=pg_temp.id('mass2002')
  AND (SELECT count(DISTINCT x->>'id')=1007 FROM jsonb_array_elements(p->'itens') x)
  AND g->>'total_grupos'='1003' AND jsonb_array_length(g->'grupos')=1003 AND (g#>>'{grupos,-1,responsavel_id}')::uuid=fim
  AND (SELECT count(DISTINCT x->>'responsavel_id')=1003 AND sum((x->>'quentes')::int)=2006 FROM jsonb_array_elements(g->'grupos') x),'S11');
END $$;
