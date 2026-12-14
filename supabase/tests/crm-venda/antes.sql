-- Laboratório vazio, já com Arquivar Venda. Montagem anterior à expansão (S01).
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.organizations) OR to_regclass('public.crm_venda_temperaturas') IS NOT NULL
     OR has_column_privilege('authenticated','leads','telefone','SELECT')
     OR has_column_privilege('authenticated','leads','reativo_distribuido_em','SELECT')
     OR has_function_privilege('authenticated','lead_pega(uuid,uuid)','EXECUTE')
     OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='leads'::regclass AND polname='venda_arquivo_gestao')
  THEN RAISE EXCEPTION 'base incorreta'; END IF;
END $$;
CREATE FUNCTION pg_temp.id(k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('venda:'||k)::uuid $$;
CREATE FUNCTION pg_temp.exigir(v boolean, caso text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'Falha: %',caso; END IF; END $$;
CREATE FUNCTION pg_temp.as_user(k text, sid text DEFAULT NULL, exp bigint DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u uuid:=pg_temp.id(nullif(k,'sem-sub')); papel text:=CASE WHEN k IS NULL THEN 'anon' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('mt.ctx','',true),set_config('request.jwt.claim.sub',coalesce(u::text,''),true),
    set_config('request.jwt.claims',jsonb_strip_nulls(jsonb_build_object('sub',u,'role',papel,'session_id',pg_temp.id(sid),'exp',exp))::text,true);
  EXECUTE format('SET LOCAL ROLE %I',papel);
END $$;
CREATE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN NULL; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END $$;
CREATE TEMP TABLE r(ok bool, msg text);
GRANT INSERT ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(v boolean, caso text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES(coalesce(v,false),caso) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;
-- Cada ator tem um lead em seu nome, inclusive os papéis proibidos. Escopos:
-- p = próprio, e = próprio e C1, a/b = imobiliária; gestão nunca implica W.
CREATE TEMP TABLE atores(n int,k text PRIMARY KEY, org text, papeis app_role[], g text, w bool DEFAULT false);
INSERT INTO atores VALUES
 (1,'c1','a','{corretor}',null,true),(2,'c2','a','{corretor}',null,true),
 (3,'gestor','a','{gestor}','e',false),(4,'gestor0','a','{gestor}','p',false),
 (5,'tl','a','{team_leader}','e',false),(6,'tl0','a','{team_leader}','p',false),
 (7,'admin','a','{admin}','a',false),(8,'principal','a','{super_admin}','a',false),
 (9,'cg','a','{corretor,gestor}','e',true),(10,'ct','a','{corretor,team_leader}','e',true),
 (11,'ca','a','{corretor,admin}','a',true),(11,'cs','a','{corretor,super_admin}','a',true),
 (16,'cb','b','{corretor}',null,true);
INSERT INTO atores(n,k,org,papeis,g) VALUES
 (12,'fin','a','{financeiro}',null),(13,'jur','a','{juridico}',null),(13,'staff','a','{staff}',null),
 (13,'lanc','a','{lancamento}',null),(13,'legado','a','{coordenador}',null),(13,'nenhum','a','{}',null),
 (14,'foto','a','{fotografo}',null),(15,'locacao','a','{locacao}',null),(15,'gestora','a','{locacao}',null),
 (15,'contratos','a','{locacao}',null),(15,'vistoria','a','{locacao}',null),(15,'financeiro','a','{locacao}',null),
 (17,'gb','b','{gestor}','p'),(17,'tb','b','{team_leader}','p'),
 (17,'ab','b','{admin}','b'),(17,'sb','b','{super_admin}','b'),(18,'multi','a','{corretor,admin}',null),
 (19,'inativo','a','{corretor,admin}',null),(19,'revogado','a','{corretor,admin}',null),
 (19,'sem-sub','a','{corretor,admin}',null),(19,'exp','a','{corretor,admin}',null),
 (19,'vencida','a','{corretor,admin}',null),(20,'semleads','a','{corretor,admin}',null),
 (21,'semcrm','a','{corretor,admin}',null),(22,'anon','a','{corretor,admin}',null);
SET LOCAL session_replication_role=replica;
INSERT INTO organizations(id,slug,nome,status) SELECT pg_temp.id(k),'teste-'||k,'Teste '||k,'ativa' FROM unnest('{a,b}'::text[]) k;
INSERT INTO auth.users(id) SELECT pg_temp.id(k) FROM atores;
INSERT INTO profiles(id,organization_id,ativo,nome,email) SELECT pg_temp.id(k),pg_temp.id(org),k<>'inativo','Homônimo',k||'@example.invalid' FROM atores;
INSERT INTO organization_members(organization_id,user_id,ativo) SELECT pg_temp.id(org),pg_temp.id(k),k<>'revogado' FROM atores;
INSERT INTO organization_members(organization_id,user_id,ativo) SELECT pg_temp.id('b'),pg_temp.id(k),true FROM unnest('{multi,c1,gestor}'::text[]) k;
INSERT INTO user_org_last_used(user_id,organization_id) VALUES(pg_temp.id('multi'),pg_temp.id('b'));
INSERT INTO user_roles(organization_id,user_id,role) SELECT pg_temp.id(org),pg_temp.id(k),unnest(papeis) FROM atores;
INSERT INTO user_roles(organization_id,user_id,role) VALUES(pg_temp.id('b'),pg_temp.id('c1'),'admin'),(pg_temp.id('b'),pg_temp.id('gestor'),'corretor');
INSERT INTO locacao_papeis(organization_id,user_id,papel) SELECT pg_temp.id(org),pg_temp.id(k),k FROM atores WHERE n=15 AND k<>'locacao';
INSERT INTO organization_modules(organization_id,module,enabled) SELECT id,m,true FROM organizations CROSS JOIN unnest('{leads,crm}'::text[]) m;
INSERT INTO lead_config(organization_id,reativo_dono_id,ia_ativa,aquecer_ativo) VALUES(pg_temp.id('a'),pg_temp.id('ca'),false,false);
INSERT INTO teams(id,organization_id,lider_id,nome,parent_team_id) SELECT pg_temp.id('t'||k),pg_temp.id('a'),pg_temp.id(k),k,
 CASE k WHEN 'tl' THEN pg_temp.id('tgestor') WHEN 'tl0' THEN pg_temp.id('tgestor0') END FROM atores WHERE n IN (3,4,5,6,9);
INSERT INTO team_co_leaders(team_id,user_id,organization_id) VALUES(pg_temp.id('ttl'),pg_temp.id('ct'),pg_temp.id('a'));
INSERT INTO team_co_leaders(team_id,user_id,organization_id) VALUES(pg_temp.id('tgestor'),pg_temp.id('cg'),pg_temp.id('a'));
INSERT INTO team_members(team_id,membro_id,organization_id) VALUES(pg_temp.id('ttl'),pg_temp.id('c1'),pg_temp.id('a'));
INSERT INTO lead_motivos_perda(id,organization_id,nome,ativo) VALUES(pg_temp.id('motivo'),pg_temp.id('a'),'Teste',true);
INSERT INTO leads(id,organization_id,nome,origem,telefone,etapa,funil,responsavel_id,atribuido_em,aceito_em,imovel_interesse,portal_temperatura)
 SELECT pg_temp.id('l'||k),pg_temp.id(org),'Teste','manual','1100000000','novo','venda',pg_temp.id(k),'2026-01-01 00:00:00.123456+00',now(),'LITERAL_TESTE','alta' FROM atores;
INSERT INTO leads(id,organization_id,nome,origem,telefone,funil,responsavel_id,aceito_em,portal_temperatura)
 SELECT pg_temp.id(o||coalesce(t,'')),pg_temp.id('a'),'Anterior',o,'1100000000','venda',pg_temp.id('c1'),now(),t
 FROM unnest('{manual,formulario,simulador,whatsapp,olx,meta,site,outro,grupo_olx,c2s,chavesnamao,cliqueimudei}'::text[]) o
 CROSS JOIN unnest(ARRAY['baixa','media','alta',null]) t;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES(pg_temp.id('vencida'),pg_temp.id('vencida'),now()-interval '1 day');
SET LOCAL session_replication_role=origin;
CREATE FUNCTION pg_temp.legado() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(
 (SELECT jsonb_agg(l ORDER BY id) FROM leads l),
 (SELECT jsonb_agg(ROW(oid,relacl,relrowsecurity) ORDER BY oid) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname NOT LIKE 'crm_venda_%'),
 (SELECT jsonb_agg(a ORDER BY attnum) FROM pg_attribute a WHERE attrelid='leads'::regclass),
 (SELECT jsonb_agg(p ORDER BY oid) FROM pg_policy p WHERE polrelid<>coalesce(to_regclass('public.crm_venda_temperaturas'),0)),
 (SELECT jsonb_agg(ROW(oid,proacl) ORDER BY oid) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname NOT LIKE 'crm_venda_%'))
$$;
CREATE TEMP TABLE anterior AS SELECT pg_temp.legado() foto;
