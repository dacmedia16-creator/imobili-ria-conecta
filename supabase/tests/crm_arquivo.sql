-- F2 Venda. Kit v3; só estrutura, nenhuma linha real. Cada papel passa pela sessão do PostgREST.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.id(k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('f2crm:'||k)::uuid $$;
CREATE FUNCTION pg_temp.as_user(k text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u uuid := pg_temp.id(k); papel text := CASE WHEN k IS NULL THEN 'anon' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('mt.ctx','',true), set_config('request.jwt.claim.sub',coalesce(u::text,''),true),
          set_config('request.jwt.claims',json_build_object('sub',u,'role',papel)::text,true);
  EXECUTE format('SET LOCAL ROLE %I',papel);
END $$;
CREATE TEMP TABLE matriz(k text PRIMARY KEY, org text, papel app_role, ativo boolean, arquivo boolean);
INSERT INTO matriz VALUES
 ('dono','a','corretor',true,false),('colega','a','corretor',false,false),
 ('admin','a','admin',true,true),('principal','a','super_admin',true,true),
 ('gestor','a','gestor',true,true),('tl','a','team_leader',true,true),
 ('outra equipe','a','team_leader',false,false),('outro gestor','a','gestor',false,false),
 ('outra org','b','corretor',false,false),('admin b','b','admin',false,false),
 ('contratos','a','locacao',false,false),('vistoria','a','locacao',false,false);
GRANT SELECT ON matriz TO authenticated;
SET LOCAL session_replication_role=replica;
INSERT INTO organizations(id,slug,nome,status) SELECT pg_temp.id(k),'f2-'||k,'Teste '||k,'ativa' FROM unnest(array['a','b']) k;
INSERT INTO auth.users(id) SELECT pg_temp.id(k) FROM matriz;
INSERT INTO profiles(id,organization_id,nome,email,ativo) SELECT pg_temp.id(k),pg_temp.id(org),k,md5(k)||'@example.invalid',true FROM matriz;
INSERT INTO organization_members(organization_id,user_id,ativo) SELECT pg_temp.id(org),pg_temp.id(k),true FROM matriz;
INSERT INTO user_roles(organization_id,user_id,role) SELECT pg_temp.id(org),pg_temp.id(k),papel FROM matriz;
INSERT INTO locacao_papeis(organization_id,user_id,papel) SELECT pg_temp.id(org),pg_temp.id(k),k FROM matriz WHERE papel='locacao';
INSERT INTO organization_modules(organization_id,module,enabled) SELECT id,m,true FROM organizations CROSS JOIN unnest(array['leads','crm']) m;
INSERT INTO lead_config(organization_id,reativo_dono_id,ia_ativa,aquecer_ativo) VALUES(pg_temp.id('a'),pg_temp.id('admin'),false,false);
INSERT INTO teams(id,organization_id,lider_id,nome) SELECT pg_temp.id('time'||k),pg_temp.id('a'),pg_temp.id(k),'Equipe '||k FROM matriz WHERE papel IN ('gestor','team_leader');
UPDATE teams SET parent_team_id=pg_temp.id('timegestor') WHERE id=pg_temp.id('timetl');
INSERT INTO team_members(team_id,membro_id,organization_id) VALUES
  (pg_temp.id('timetl'),pg_temp.id('dono'),pg_temp.id('a')),
  (pg_temp.id('timeoutra equipe'),pg_temp.id('colega'),pg_temp.id('a'));
INSERT INTO lead_motivos_perda(id,organization_id,nome,ativo) SELECT pg_temp.id(k),pg_temp.id(CASE WHEN k='externo' THEN 'b' ELSE 'a' END),k,k<>'inativo' FROM unnest(array['motivo','inativo','externo']) k;
INSERT INTO leads(id,organization_id,nome,origem,telefone,etapa,funil,responsavel_id,atribuido_em,aceito_em)
VALUES(pg_temp.id('alvo'),pg_temp.id('a'),'Alvo F2','manual','15999990001','em_atendimento','venda',pg_temp.id('dono'),now(),now());
INSERT INTO lead_conversas(id,lead_id,organization_id,canal,estado,passo) VALUES(pg_temp.id('cv'),pg_temp.id('alvo'),pg_temp.id('a'),'teste','ativa','interesse');
SET LOCAL session_replication_role=origin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;
DO $$
DECLARE p record; l uuid:=pg_temp.id('alvo'); m uuid:=pg_temp.id('motivo'); u uuid:=pg_temp.id('dono');
  a uuid:=pg_temp.id('a'); x text; cod text; v boolean; c jsonb; f text;
BEGIN
  PERFORM pg_temp.as_user(NULL);
  PERFORM pg_temp.ok(pg_temp.err('SELECT id FROM leads')='42501' AND pg_temp.err(format('SELECT lead_arquivar(%L,%L)',l,m))='42501'
    AND pg_temp.err(format('SELECT lead_desarquivar(%L)',l))='42501','anon');
  RESET ROLE;
  FOR p IN SELECT * FROM matriz LOOP
    PERFORM pg_temp.as_user(p.k);
    PERFORM pg_temp.ok((EXISTS(SELECT id FROM leads WHERE id=l))=p.ativo,'ativo '||p.k);
    -- Cada autorização é exercitada separadamente, desfazendo o efeito para o próximo papel.
    BEGIN
      cod:=pg_temp.err(format('SELECT lead_arquivar(%L,%L)',l,m));
      RESET ROLE;
      SELECT arquivado_por=pg_temp.id(p.k) AND arquivado_em IS NOT NULL INTO v FROM leads WHERE id=l;
      RAISE SQLSTATE 'Z1001';
    EXCEPTION WHEN SQLSTATE 'Z1001' THEN NULL; END;
    RESET ROLE;
    PERFORM pg_temp.ok(CASE WHEN p.ativo THEN cod IS NULL AND v ELSE cod IN ('P0002','42501') AND NOT v END,'arquivar '||p.k);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['dono','gestor','admin'] LOOP
    PERFORM pg_temp.as_user(x);
    FOREACH f IN ARRAY ARRAY['lead_mudar_etapa','crm_mover'] LOOP
      BEGIN
        EXECUTE format('SELECT public.%I($1,''perdido'',_motivo_perda_id=>$2)',f) USING l,m;
        RAISE SQLSTATE 'Z1002';
      EXCEPTION WHEN SQLSTATE 'Z1002' THEN v:=false; WHEN SQLSTATE '22023' THEN v:=SQLERRM='Use Arquivar'; END;
      PERFORM pg_temp.ok(v AND EXISTS(SELECT id FROM leads WHERE id=l AND etapa='em_atendimento'),f||' '||x);
    END LOOP;
    RESET ROLE;
  END LOOP;
  PERFORM pg_temp.as_user('dono');
  FOREACH x IN ARRAY ARRAY[NULL,'externo','inativo'] LOOP
    PERFORM pg_temp.ok(pg_temp.err(format('SELECT lead_arquivar(%L,%L)',l,pg_temp.id(x)))='22023' AND EXISTS(SELECT id FROM leads WHERE id=l AND arquivado_em IS NULL),'motivo '||coalesce(x,'nulo'));
  END LOOP;
  c:=leads_painel_contagem();
  PERFORM pg_temp.ok(c->>'total'='1' AND c->>'abertos'='1' AND c->>'perdidos'='0' AND lead_ia_pode_ver(l) AND EXISTS(SELECT id FROM lead_contatos(array[l])),'antes');
  PERFORM lead_arquivar(l,m,'  teste  ');
  c:=leads_painel_contagem();
  PERFORM pg_temp.ok(c->>'total'='0' AND c->>'perdidos'='0' AND c#>>'{por_transacao,venda,total}'='0' AND leads_painel_contagem(u)->>'total'='0','contagem');
  PERFORM pg_temp.ok(NOT EXISTS(SELECT id FROM leads WHERE nome ILIKE '%Alvo%') AND NOT EXISTS(SELECT id FROM leads WHERE funil='venda'),'busca e quadro');
  BEGIN
    cod:=pg_temp.err(format('SELECT lead_arquivar(%L,%L)',l,m));
    v:=pg_temp.err(format('SELECT lead_mudar_etapa(%L,''ganho'')',l))='P0002';
    RAISE SQLSTATE 'Z1001';
  EXCEPTION WHEN SQLSTATE 'Z1001' THEN NULL; END;
  PERFORM pg_temp.ok(cod='P0002' AND v,'aba antiga');
  RESET ROLE;
  PERFORM pg_temp.ok((SELECT etapa='em_atendimento' AND arquivado_em IS NOT NULL AND arquivado_motivo_id=m AND arquivado_obs='teste' AND arquivado_por=u FROM leads WHERE id=l)
    AND (SELECT count(*)=1 FROM lead_eventos WHERE lead_id=l AND tipo='arquivado' AND para='motivo' AND autor_id=u),'T2.5 dono e evento');
  PERFORM pg_temp.ok((SELECT estado='parada' FROM lead_conversas WHERE lead_id=l) AND NOT EXISTS(SELECT FROM lead_mensagens) AND NOT EXISTS(SELECT FROM email_outbox)
    AND NOT EXISTS(SELECT FROM lead_aquecer_envios) AND NOT EXISTS(SELECT FROM lead_avisos_corretor) AND NOT EXISTS(SELECT FROM lead_aceite_whats) AND NOT EXISTS(SELECT FROM lead_portal_avisos) AND NOT EXISTS(SELECT FROM notifications),'sem envio');
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.ok(EXISTS(SELECT FROM lead_arquivados_reativacao(a) WHERE lead_id=l AND apto),'reativa');
  RESET ROLE;
  FOR p IN SELECT * FROM matriz LOOP
    PERFORM pg_temp.as_user(p.k);
    PERFORM pg_temp.ok((EXISTS(SELECT id FROM leads WHERE id=l))=p.arquivo,'lista '||p.k);
    PERFORM pg_temp.ok((EXISTS(SELECT id FROM leads WHERE id=l AND arquivado_motivo_id=m AND arquivado_obs='teste' AND arquivado_por=u AND arquivado_em IS NOT NULL))=p.arquivo,'dados '||p.k);
    PERFORM pg_temp.ok((EXISTS(SELECT FROM lead_eventos WHERE lead_id=l AND tipo='arquivado'))=p.arquivo,'evento '||p.k);
    PERFORM pg_temp.ok(CASE WHEN p.papel='locacao' THEN pg_temp.err(format('SELECT * FROM lead_contatos(ARRAY[%L::uuid])',l))='42501'
      ELSE (EXISTS(SELECT FROM lead_contatos(array[l]) WHERE id=l))=p.arquivo END AND lead_ia_pode_ver(l)=p.arquivo,'contato '||p.k);
    PERFORM pg_temp.ok(pg_temp.err(format('SELECT * FROM lead_arquivados_reativacao(%L)',a))='42501','fila '||p.k);
    BEGIN
      cod:=pg_temp.err(format('SELECT lead_desarquivar(%L)',l));
      RESET ROLE;
      SELECT arquivado_em IS NULL AND arquivado_por IS NULL INTO v FROM leads WHERE id=l;
      RAISE SQLSTATE 'Z1001';
    EXCEPTION WHEN SQLSTATE 'Z1001' THEN NULL; END;
    RESET ROLE;
    PERFORM pg_temp.ok(CASE WHEN p.arquivo THEN cod IS NULL AND v ELSE cod IN ('42501','P0002') AND NOT v END,'reabrir '||p.k);
  END LOOP;
  UPDATE lead_conversas SET estado='ativa' WHERE lead_id=l;
  PERFORM pg_temp.as_user('dono');
  PERFORM pg_temp.ok(EXISTS(SELECT id FROM leads WHERE id=l AND arquivado_em IS NULL) AND EXISTS(SELECT FROM lead_eventos WHERE lead_id=l AND tipo='desarquivado'),'resposta reabre');
  RESET ROLE;
  FOREACH f IN ARRAY ARRAY['locacao','captacao'] LOOP
    UPDATE leads SET funil=f,etapa='novo',motivo_perda_id=NULL WHERE id=l;
    PERFORM pg_temp.as_user('dono');
    PERFORM lead_arquivar(l,m);
    v:=EXISTS(SELECT id FROM leads WHERE id=l AND arquivado_em IS NOT NULL);
    RESET ROLE;
    PERFORM pg_temp.as_user('tl');
    cod:=pg_temp.err(format('SELECT lead_desarquivar(%L)',l));
    RESET ROLE;
    PERFORM pg_temp.ok(v AND cod='42501' AND EXISTS(SELECT FROM leads WHERE id=l AND arquivado_em IS NOT NULL),'arquivo '||f);
    PERFORM pg_temp.as_user('admin');
    PERFORM lead_desarquivar(l);
    RESET ROLE;
    PERFORM pg_temp.as_user('dono');
    PERFORM pg_temp.ok(crm_mover(l,'perdido',_motivo_perda_id=>m)='perdido','perda '||f);
    RESET ROLE;
    PERFORM pg_temp.ok(EXISTS(SELECT FROM leads WHERE id=l AND etapa='perdido' AND arquivado_em IS NULL AND motivo_perda_id=m),'gravou '||f);
  END LOOP;
  UPDATE leads SET funil='venda',etapa='ganho',motivo_perda_id=NULL WHERE id=l;
  PERFORM pg_temp.as_user('dono');
  PERFORM pg_temp.ok(pg_temp.err(format('SELECT lead_arquivar(%L,%L)',l,m))='22023' AND EXISTS(SELECT id FROM leads WHERE id=l AND arquivado_em IS NULL),'ganho');
  RESET ROLE;
  UPDATE leads SET etapa='novo',aceito_em=NULL WHERE id=l;
  PERFORM pg_temp.as_user('dono');
  PERFORM pg_temp.ok(pg_temp.err(format('SELECT lead_arquivar(%L,%L)',l,m))='42501' AND EXISTS(SELECT id FROM leads WHERE id=l AND arquivado_em IS NULL),'sem aceite');
  RESET ROLE;
  INSERT INTO leads(id,organization_id,nome,telefone,origem,externo_id,etapa,funil,sem_prazo,responsavel_id,aceito_em,atribuido_em)
    VALUES(pg_temp.id('lr'),a,'F2','15999990002','outro','c2s-reativ:f2','novo','venda',true,pg_temp.id('admin'),now(),now());
  INSERT INTO lead_aquecer(organization_id,lead_id,estado,modo_real,enviado_em,respondeu_em,retomado_em) VALUES(a,pg_temp.id('lr'),'retomado',false,now(),now(),now());
  PERFORM pg_temp.as_user('admin');
  PERFORM lead_reativo_descartar(pg_temp.id('lr'),m);
  RESET ROLE;
  PERFORM pg_temp.ok(EXISTS(SELECT FROM leads WHERE id=pg_temp.id('lr') AND etapa='perdido' AND motivo_perda_id=m AND arquivado_em IS NULL),'descartar');
END $$;
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
