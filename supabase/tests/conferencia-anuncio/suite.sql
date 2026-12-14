-- Kit da fábrica: somente estrutura restaurada vazia, sob o runner-sql.sh (BEGIN/ROLLBACK).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa um comando e devolve só o SQLSTATE do erro (ou NULL se passou). Nunca devolve a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Conta linhas visíveis de uma consulta (para "vê / não vê" sem imprimir dados).
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
-- Age como um usuário logado (mesmo efeito do JWT no PostgREST).
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('role', 'authenticated', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text) TO authenticated;


-- Não executar em base povoada. Só a criação das fixtures desliga gatilhos.
DO $$ BEGIN
 IF EXISTS (SELECT FROM public.organizations) OR EXISTS (SELECT FROM public.exclusive_captures)
 OR EXISTS (SELECT FROM public.exclusive_history) OR EXISTS (SELECT FROM public.exclusive_listing_links)
 THEN RAISE EXCEPTION 'requer estrutura vazia'; END IF;
END $$;
CREATE FUNCTION pg_temp.id(text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('f1-anuncio-'||$1)::uuid $$;
CREATE TEMP TABLE pessoas(k text PRIMARY KEY, col text, papel public.app_role, loc text);
INSERT INTO pessoas(k,col,papel) VALUES
 ('a','A','admin'),('s','S','super_admin'),('c','C','corretor'),('o','O','corretor'),
 ('g','G','gestor'),('t','T','team_leader'),('fg','F','gestor'),('ft','F','team_leader'),
 ('b','B','admin'),('bg','B','gestor'),('staff','L','staff'),('jur','L','juridico'),
 ('fin','L','financeiro'),('fot','L','fotografo'),('lanc','L','lancamento'),('loc','L','locacao'),
 ('dono','L','locacao'),('inativo','C','corretor'),('misto','C','corretor');
INSERT INTO pessoas VALUES ('lc','L','locacao','contratos'),('lg','L','locacao','gestora'),
 ('lv','L','locacao','vistoria'),('lf','L','locacao','financeiro');
SET LOCAL session_replication_role=replica;
INSERT INTO public.organizations(id,slug,nome,status) SELECT pg_temp.id(x),'loja-'||x,'Teste '||x,'ativa' FROM unnest(ARRAY['oa','ob']) x;
INSERT INTO public.organization_modules(organization_id,module,enabled) SELECT id,'captacao_exclusiva',true FROM public.organizations;
INSERT INTO auth.users(id) SELECT pg_temp.id(k) FROM pessoas;
INSERT INTO public.profiles(id,organization_id,nome,email,ativo,remax_id)
 SELECT pg_temp.id(k),pg_temp.id(CASE WHEN col='B' THEN 'ob' ELSE 'oa' END),'Teste '||k,k||'@ficticio.invalid',k<>'inativo',
 CASE k WHEN 'c' THEN '630000000' WHEN 'g' THEN '630000001' WHEN 't' THEN '630000002' WHEN 'misto' THEN '630000003' WHEN 'inativo' THEN '630000004' WHEN 'o' THEN '630000005' END FROM pessoas;
INSERT INTO public.organization_members(organization_id,user_id,ativo) SELECT organization_id,id,true FROM public.profiles;
INSERT INTO public.user_roles(user_id,role,organization_id) SELECT id,papel,organization_id FROM pessoas JOIN public.profiles ON id=pg_temp.id(k);
INSERT INTO public.user_roles(user_id,role,organization_id) VALUES(pg_temp.id('misto'),'staff',pg_temp.id('oa'));
INSERT INTO public.locacao_papeis(organization_id,user_id,papel) SELECT pg_temp.id('oa'),pg_temp.id(k),loc FROM pessoas WHERE loc IS NOT NULL;
INSERT INTO public.locacoes(organization_id,corretor_id) VALUES(pg_temp.id('oa'),pg_temp.id('dono'));
INSERT INTO public.teams(id,lider_id,nome,organization_id) VALUES(pg_temp.id('eq'),pg_temp.id('g'),'Equipe',pg_temp.id('oa'));
INSERT INTO public.team_co_leaders(team_id,user_id,organization_id) VALUES(pg_temp.id('eq'),pg_temp.id('t'),pg_temp.id('oa'));
INSERT INTO public.team_members(team_id,membro_id,organization_id) VALUES(pg_temp.id('eq'),pg_temp.id('c'),pg_temp.id('oa'));
INSERT INTO public.exclusive_units(id,organization_id,nome,creci,razao_social,endereco,cidade,estado,cnpj,nome_comercial)
 VALUES(pg_temp.id('loja'),pg_temp.id('oa'),'Loja Azul','ABC','Teste','Rua da Loja','Cidade B','SP','00000000000000','Teste');
INSERT INTO public.exclusive_captures(id,organization_id,unit_id,template,status,captor_id,created_by,manual,form_data,signed_on,archived_at,discarded_at)
 SELECT pg_temp.id('cap'||k),organization_id,CASE WHEN col<>'B' THEN pg_temp.id('loja') END,'campolim','aprovada',id,id,true,
 '{"imovel":{"tipo_imovel":"Casa","endereco":"Rua das Nuvens, 42","bairro":"Central","municipio":"Azul"},"proprietario_1":{"nome_completo":"Pessoa Um"},"proprietario_2":{"nome_completo":"Pessoa Dois"},"ficha":{"quartos":"2"}}',current_date,NULL,NULL
 FROM pessoas JOIN public.profiles ON id=pg_temp.id(k) WHERE k IN ('c','g','t','o','b','bg','misto','inativo');
INSERT INTO public.exclusive_documents(organization_id,capture_id,kind,storage_path,file_name,uploaded_by)
 SELECT organization_id,id,'assinado',id::text||'/ok.pdf','ok.pdf',captor_id FROM public.exclusive_captures;
INSERT INTO public.exclusive_history(organization_id,capture_id,actor_id,action) SELECT organization_id,id,captor_id,'aprovar' FROM public.exclusive_captures;
INSERT INTO public.remax_site_runs(id,organization_id,status,finished_at) VALUES(pg_temp.id('run'),pg_temp.id('oa'),'ok',now());
INSERT INTO public.remax_site_listings(organization_id,code,agent_id,office_id,last_run,last_seen,first_seen,rua,numero,bairro,cidade,tipo,area,quartos,url,status_uid)
 SELECT organization_id,remax_id||'-007',remax_id,1,pg_temp.id('run'),now(),now(),'Rua das Nuvens','42','Central','Azul','casa',90,2,
 'https://www.remax.com.br/pt-br/imoveis/casa/'||remax_id||'-007',160 FROM public.profiles WHERE remax_id IS NOT NULL;
INSERT INTO public.portal_listing_snapshots(organization_id,portal,collected_on,listing_code,window_kind,views,contacts)
 SELECT organization_id,'zap',current_date,agent_id||'XX0007','last30',16,0 FROM public.remax_site_listings;
SET LOCAL session_replication_role=origin;
DO $$ BEGIN
 IF (SELECT count(*) FROM pessoas p JOIN public.user_roles u ON u.user_id=pg_temp.id(k) AND role=papel
 AND organization_id=pg_temp.id(CASE WHEN col='B' THEN 'ob' ELSE 'oa' END))<>23
 OR (SELECT count(*) FROM public.user_roles)<>24 OR (SELECT count(*) FROM public.locacao_papeis)<>4
 OR (SELECT count(*) FROM public.exclusive_history)<>8 THEN RAISE EXCEPTION 'fixture';END IF;
END $$;

-- Fotografia privilegiada antes e depois de CADA tentativa; nunca publicar linhas.
CREATE FUNCTION pg_temp.foto() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array((SELECT jsonb_agg(l ORDER BY id) FROM public.exclusive_listing_links l),
                          (SELECT jsonb_agg(h ORDER BY id) FROM public.exclusive_history h)) $$;
CREATE FUNCTION pg_temp.caso(n int, ator text, dono text, ve bool, gestor bool, modo text) RETURNS bool LANGUAGE plpgsql AS $$
DECLARE
 cap uuid:=pg_temp.id('cap'||dono); uid uuid:=pg_temp.id(ator); org uuid:=pg_temp.id('oa'); lid uuid:=pg_temp.id('link');
 pref text; codigo text; proprio text; externo text:='639999999-7'; pendente bool:=n IN (7,8) OR modo='pendente';
 estado text; acao text; ctx jsonb; site jsonb; chk jsonb; res text; anterior jsonb; erro text;
 liberado bool:=ve AND (n NOT IN (7,8,10) OR gestor) AND n<>12; ok bool:=true; comando text;
BEGIN
 -- Cada subcaso tem seu próprio savepoint, inclusive os positivos.
 BEGIN
 SET LOCAL session_replication_role=replica;
 SELECT remax_id INTO pref FROM public.profiles WHERE id=pg_temp.id(dono);
 proprio:=pref||'XX0007';codigo:=CASE WHEN pendente OR n IN (6,10) THEN externo ELSE proprio END;
 IF modo='desligado' THEN UPDATE public.organization_modules SET enabled=false WHERE organization_id=org; END IF;
 IF n=2 OR modo='arquivada' THEN UPDATE public.exclusive_captures SET archived_at=now() WHERE id=cap; END IF;
 IF modo='rascunho' THEN UPDATE public.exclusive_captures SET status='rascunho' WHERE id=cap; END IF;
 IF modo='descartada' THEN UPDATE public.exclusive_captures SET discarded_at=now() WHERE id=cap; END IF;
 IF n IN (4,7,8,9,10,11) OR modo='conflito' THEN
 INSERT INTO public.exclusive_listing_links(id,organization_id,capture_id,listing_code,status,outro_id,linked_by,origem)
 VALUES(lid,org,CASE WHEN modo='conflito' THEN pg_temp.id('capo') ELSE cap END,codigo,
 CASE WHEN pendente THEN 'aguardando_gestor' ELSE 'ativo' END,pendente OR n=10,pg_temp.id(dono),CASE WHEN n=11 THEN 'automatica' ELSE 'manual' END);
 END IF;
 SET LOCAL session_replication_role=origin;
 anterior:=pg_temp.foto();
 IF ator='anon' THEN SET LOCAL role=anon; PERFORM set_config('request.jwt.claims','{}',true);PERFORM set_config('request.jwt.claim.sub','',true);
 ELSE PERFORM pg_temp.as_user(uid); END IF;
 IF ator='anon' THEN
 ok:=current_user='anon' AND auth.uid() IS NULL AND pg_temp.err('SELECT * FROM public.exclusive_captures')='42501';
 ELSE
 ok:=current_user='authenticated' AND auth.uid()=uid AND CASE WHEN ator='inativo' THEN public.current_org_id() IS NULL ELSE public.current_org_id()=pg_temp.id(CASE WHEN ator IN ('b','bg') THEN 'ob' ELSE 'oa' END) END
 AND (SELECT count(*) FROM public.exclusive_captures WHERE id=cap)=ve::int;
 IF ator IN ('b','bg','o') THEN
 ok:=ok AND EXISTS(SELECT FROM public.exclusive_captures WHERE id=pg_temp.id('cap'||ator));END IF;
 END IF;
 IF ve THEN
 ctx:=public.exclusive_listing_context(cap);
 ok:=ok AND ctx->>'prefix'=pref AND (ctx->>'is_manager')::bool=gestor AND (ctx->>'can_link')::bool=(n NOT IN(2,12));
 ELSE
 ok:=ok AND pg_temp.err(format('select public.exclusive_listing_context(%L)',cap))='42501';
 END IF;
 IF n=1 AND ve THEN
 ok:=ok AND EXISTS(SELECT FROM public.exclusive_captures c JOIN public.exclusive_units u ON u.id=c.unit_id WHERE c.id=cap AND u.nome='Loja Azul' AND c.status='aprovada' AND c.manual AND c.archived_at IS NULL AND c.created_on_sp IS NOT NULL AND c.signed_on=current_date AND c.form_data @> '{"imovel":{"tipo_imovel":"Casa","endereco":"Rua das Nuvens, 42","bairro":"Central","municipio":"Azul"},"proprietario_1":{"nome_completo":"Pessoa Um"}}');
 ELSIF n=2 THEN
 IF ator='anon' THEN ok:=ok AND pg_temp.err('select * from public.exclusive_documents')='42501' AND pg_temp.err(format('select * from public.exclusive_history_view(%L)',cap))='42501';
 ELSE ok:=ok AND (SELECT count(*) FROM public.exclusive_captures WHERE id=cap AND archived_at IS NOT NULL AND form_data#>>'{ficha,quartos}'='2' AND form_data#>>'{imovel,endereco}'='Rua das Nuvens, 42' AND form_data#>>'{proprietario_1,nome_completo}'='Pessoa Um' AND form_data#>>'{proprietario_2,nome_completo}'='Pessoa Dois')=ve::int
 AND (SELECT count(*) FROM public.exclusive_documents WHERE capture_id=cap AND kind='assinado')=ve::int AND (SELECT count(*) FROM public.exclusive_history_view(cap) WHERE action='aprovar')=ve::int;END IF;
 ELSIF n IN (3,5,6,7) THEN
 IF ve THEN
 chk:=public.exclusive_listing_check(cap,codigo);
 ok:=ok AND chk->>'valid'='true' AND chk->>'code'=public.portal_code_key(codigo) AND (chk->>'own_prefix')::bool=(codigo=proprio) AND (chk->'conflict'<>'null'::jsonb)=(modo='conflito');
 IF n=3 AND modo<>'conflito' THEN
 site:=public.exclusive_site_suggestions(cap);
 ok:=ok AND ctx->>'latest_collection'=current_date::text AND ctx->>'next_monday' IS NOT NULL AND ctx->'suggestions'=jsonb_build_array(jsonb_build_object('code',proprio,'views',16,'portals',jsonb_build_array('zap')))
 AND chk->'seen' @> jsonb_build_object('listing_code',proprio,'views',16,'contacts',0,'portals',jsonb_build_array('zap')) AND site->>'prefix'=pref AND site->>'coleta' IS NOT NULL AND jsonb_array_length(site->'items')=1
 AND site#>>'{items,0,code}'=pref||'-007' AND site#>>'{items,0,confianca}' IN ('alta','media') AND site#>'{items,0,motivos}' @> '["mesma rua","mesmo número"]' AND site#>>'{items,0,url}'='https://www.remax.com.br/pt-br/imoveis/casa/'||pref||'-007'
 AND site#>'{items,0}' @> '{"rua":"Rua das Nuvens","numero":"42","bairro":"Central","cidade":"Azul","tipo":"casa","area":90,"quartos":2}';END IF;
 ELSE ok:=ok AND pg_temp.err(format('select public.exclusive_listing_check(%L,%L)',cap,codigo))='42501' AND pg_temp.err(format('select public.exclusive_site_suggestions(%L)',cap))='42501';END IF;
 ELSIF n=4 AND ve THEN
 ok:=ok AND ctx#>>'{link,id}'=lid::text AND ctx#>>'{link,listing_code}'=codigo AND ctx#>>'{link,origem}'='manual' AND ctx#>>'{link,linked_at}' IS NOT NULL AND ctx#>>'{link,status}'=CASE WHEN pendente THEN 'aguardando_gestor' ELSE 'ativo' END AND (pendente OR ctx#>>'{link,seen,views}'='16');
 END IF;
 RESET ROLE;ok:=ok AND anterior=pg_temp.foto();
 IF n>=5 THEN
 IF ator='anon' THEN SET LOCAL role=anon; ELSE PERFORM pg_temp.as_user(uid); END IF;
 CASE WHEN n IN (5,6,12) THEN comando:=format('select public.exclusive_listing_link(%L,%L)',cap,codigo);estado:=CASE WHEN n=6 AND NOT gestor THEN 'aguardando_gestor' ELSE 'ativo' END;acao:='anuncio_ligado';
 WHEN n IN(7,8) THEN comando:=format('select public.exclusive_listing_decide(%L,%L,%L)',lid,n=7,CASE WHEN n=8 THEN 'teste' END);estado:=CASE WHEN n=7 THEN 'ativo' ELSE 'recusado' END;acao:=CASE WHEN n=7 THEN 'anuncio_confirmado' ELSE 'anuncio_recusado' END;
 WHEN n IN(9,10) THEN comando:=format('select public.exclusive_listing_unlink(%L,''teste'')',cap);estado:='encerrado';acao:='anuncio_desligado';
 WHEN n=11 THEN comando:=format('select public.exclusive_listing_auto_desfazer(%L)',cap);estado:='encerrado';acao:='anuncio_auto_desfeito';END CASE;
 BEGIN EXECUTE comando INTO res;
 EXCEPTION WHEN OTHERS THEN erro:=SQLSTATE;IF erro='P0001' AND SQLERRM<>'Só captação aprovada pode ser ligada ao anúncio' THEN erro:='outro'; END IF;END;
 RESET ROLE;
 IF liberado THEN
 ok:=ok AND erro IS NULL AND (n NOT IN(5,6) OR res=estado) AND (SELECT count(*) FROM public.exclusive_listing_links)=1 AND EXISTS(SELECT FROM public.exclusive_listing_links WHERE capture_id=cap AND listing_code=codigo AND status=estado AND outro_id=(codigo=externo) AND (n<7 OR id=lid) AND (n<>8 OR note='teste')) AND (SELECT count(*) FROM public.exclusive_history)=9 AND EXISTS(SELECT FROM public.exclusive_history WHERE capture_id=cap AND actor_id=uid AND action=acao);
 ELSE ok:=ok AND erro=CASE WHEN n=12 AND ve THEN 'P0001' ELSE '42501' END AND anterior=pg_temp.foto();END IF;
 END IF;
 RAISE EXCEPTION USING ERRCODE='Z1234';
 EXCEPTION WHEN SQLSTATE 'Z1234' THEN NULL;END;
 RETURN coalesce(ok,false);
END $$;
DO $$ DECLARE p record; n int; c text; modo text; ok bool; passou bool;
BEGIN
 FOR n IN 1..12 LOOP
 FOREACH c IN ARRAY string_to_array('ASCOGTFLBX',NULL) LOOP
 ok:=true;
 FOR p IN SELECT k FROM pessoas WHERE col=c UNION ALL SELECT 'anon' WHERE c='X' LOOP
 FOREACH modo IN ARRAY CASE n WHEN 12 THEN ARRAY['arquivada','rascunho','descartada'] WHEN 3 THEN ARRAY['livre','conflito'] WHEN 4 THEN ARRAY['ativo','pendente'] WHEN 9 THEN ARRAY['ativo','pendente'] ELSE ARRAY['normal'] END LOOP
 passou:=pg_temp.caso(n,p.k,CASE WHEN p.k IN ('misto','inativo') THEN p.k ELSE 'c' END,c IN ('A','S','C','G','T') AND p.k<>'inativo' AND modo<>'descartada',c IN ('A','S','G','T'),modo);
 ok:=ok AND passou;
 IF c IN ('G','T') THEN passou:=pg_temp.caso(n,p.k,p.k,modo<>'descartada',true,modo);ok:=ok AND passou;END IF;
 IF p.k='c' THEN passou:=pg_temp.caso(n,'c','o',false,false,modo);ok:=ok AND passou;END IF;
 END LOOP;
 IF p.k='a' THEN passou:=pg_temp.caso(n,'a','c',false,false,'desligado');ok:=ok AND passou;END IF;
 END LOOP;
 PERFORM pg_temp.ok(ok,'M'||lpad(n::text,2,'0')||'-'||c);
 END LOOP; END LOOP;
END $$;

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
