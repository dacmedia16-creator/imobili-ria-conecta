-- Só no esquema descartável vazio, ANTES da migration, dentro do runner-sql.sh.
DO $$ BEGIN
  IF current_setting('max.banco_descartavel', true) IS DISTINCT FROM 't_2c85c0b1'
     OR EXISTS (SELECT FROM public.organizations) OR EXISTS (SELECT FROM public.exclusive_captures)
     OR to_regprocedure('public.exclusive_documentos_faltantes(uuid)') IS NOT NULL
  THEN RAISE EXCEPTION 'Base de teste inválida'; END IF;
END $$;

CREATE FUNCTION pg_temp.id(text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('f2-ficticio-' || $1)::uuid $$;
CREATE FUNCTION pg_temp.hoje() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date $$;
CREATE TEMP TABLE atores(k text PRIMARY KEY, papel public.app_role, org text, ve boolean);
INSERT INTO atores VALUES
  ('dono','corretor','A',true), ('gestor','gestor','A',true), ('tl','team_leader','A',true),
  ('admin','admin','A',true), ('outro','corretor','A',false), ('externo','corretor','B',false),
  ('vistoria','locacao','A',false), ('contratos','locacao','A',false), ('gestora','locacao','A',false);

-- Só a carga sintética dispensa gatilhos. As chamadas usam as funções e políticas reais.
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations(id,slug,nome,status,cor_primaria,cor_secundaria)
  SELECT pg_temp.id(k), 'teste-f2-'||lower(k), 'Fictícia '||k, 'ativa', '#112233','#445566'
  FROM unnest(ARRAY['A','B']) k;
INSERT INTO auth.users(id) SELECT pg_temp.id(k) FROM atores;
INSERT INTO public.profiles(id,nome,email,ativo,organization_id)
  SELECT pg_temp.id(k),'Teste '||k,k||'@example.test',true,pg_temp.id(org) FROM atores;
INSERT INTO public.organization_members(organization_id,user_id,ativo)
  SELECT pg_temp.id(org),pg_temp.id(k),true FROM atores;
INSERT INTO public.user_roles(user_id,role,organization_id)
  SELECT pg_temp.id(k),papel,pg_temp.id(org) FROM atores;
INSERT INTO public.locacao_papeis(organization_id,user_id,papel)
  VALUES (pg_temp.id('A'),pg_temp.id('gestora'),'gestora'),(pg_temp.id('A'),pg_temp.id('contratos'),'contratos'),
         (pg_temp.id('A'),pg_temp.id('vistoria'),'vistoria');
INSERT INTO public.teams(id,lider_id,nome,organization_id)
  VALUES (pg_temp.id('equipe'),pg_temp.id('gestor'),'Equipe F2',pg_temp.id('A'));
INSERT INTO public.team_co_leaders(team_id,user_id,organization_id)
  VALUES (pg_temp.id('equipe'),pg_temp.id('tl'),pg_temp.id('A'));
INSERT INTO public.team_members(team_id,membro_id,organization_id)
  VALUES (pg_temp.id('equipe'),pg_temp.id('dono'),pg_temp.id('A'));
INSERT INTO public.organization_modules(organization_id,module,enabled) VALUES
  (pg_temp.id('A'),'captacao_exclusiva',true),(pg_temp.id('B'),'captacao_exclusiva',true),
  (pg_temp.id('A'),'feedback_proprietario',true);
INSERT INTO public.owner_feedback_actions(id,organization_id,list,category,label,active)
  VALUES (pg_temp.id('acao'),pg_temp.id('A'),'marketing','Teste','Divulgação',true);
INSERT INTO public.exclusive_units(id,organization_id,nome,creci,razao_social,endereco,cidade,estado,cnpj,nome_comercial)
  VALUES (pg_temp.id('unidade'),pg_temp.id('A'),'Teste','J-0001','Teste','Rua Teste','Cidade','SP','00000000000191','Teste');
INSERT INTO public.exclusive_captures(id,captor_id,created_by,template,unit_id,status,manual,organization_id,signed_on)
  VALUES (pg_temp.id('antiga'),pg_temp.id('dono'),pg_temp.id('dono'),'remax-padrao',pg_temp.id('unidade'),
          'aprovada',true,pg_temp.id('A'),pg_temp.hoje()-30);
INSERT INTO public.exclusive_history(capture_id,action,actor_id,organization_id)
  VALUES (pg_temp.id('antiga'),'aprovar',pg_temp.id('dono'),pg_temp.id('A'));
INSERT INTO public.exclusive_documents(capture_id,kind,owner_index,storage_path,file_name,uploaded_by,organization_id)
  VALUES (pg_temp.id('antiga'),'assinado',0,'teste/antiga.pdf','antiga.pdf',pg_temp.id('dono'),pg_temp.id('A'));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE antes AS SELECT
  (SELECT jsonb_agg(c ORDER BY id) FROM public.exclusive_captures c) caps,
  (SELECT jsonb_agg(d ORDER BY id) FROM public.exclusive_documents d) docs,
  (SELECT jsonb_agg(h ORDER BY id) FROM public.exclusive_history h) hist;
CREATE TEMP TABLE definicoes AS
  SELECT oid, md5(pg_get_functiondef(oid)) AS corpo, to_jsonb(p)-'prosrc' AS atributos
    FROM pg_proc p WHERE pronamespace='public'::regnamespace
    AND proname IN ('exclusive_transition','exclusive_auto_enviar_gestor','exclusive_aprovar_auto');
SET LOCAL ROLE postgres;
