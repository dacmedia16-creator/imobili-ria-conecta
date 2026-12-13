-- Só a montagem desliga os gatilhos. Nenhum link, anúncio, marcação ou pessoa real.
CREATE FUNCTION pg_temp.id(text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('t_7e6e50da:' || $1)::uuid $$;
CREATE TEMP TABLE pessoas(k text PRIMARY KEY, org text, papel public.app_role);
INSERT INTO pessoas VALUES ('dono','A','corretor'), ('outro','A','corretor'), ('gestor','A','gestor'),
  ('tl','A','team_leader'), ('admin','A','admin'), ('principal','A','super_admin'),
  ('adminB','B','admin'), ('donoB','B','corretor');
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations(id,slug,nome,status)
  SELECT pg_temp.id(k),'teste-f1b-'||lower(k),'Teste F1b '||k,'ativa' FROM unnest(ARRAY['A','B']) k;
INSERT INTO public.organization_modules(organization_id,module,enabled)
  SELECT pg_temp.id(k),'captacao_exclusiva',true FROM unnest(ARRAY['A','B']) k;
INSERT INTO auth.users(id) SELECT pg_temp.id(k) FROM pessoas;
INSERT INTO public.profiles(id,nome,email,ativo,organization_id)
  SELECT pg_temp.id(k),'Teste F1b '||k,'f1b-'||k||'@exemplo.test',true,pg_temp.id(org) FROM pessoas;
INSERT INTO public.organization_members(organization_id,user_id,ativo)
  SELECT pg_temp.id(org),pg_temp.id(k),true FROM pessoas;
INSERT INTO public.user_roles(user_id,role,organization_id)
  SELECT pg_temp.id(k),papel,pg_temp.id(org) FROM pessoas;
INSERT INTO public.teams(id,lider_id,nome,organization_id)
  VALUES (pg_temp.id('e'),pg_temp.id('gestor'),'Teste F1b',pg_temp.id('A'));
INSERT INTO public.team_co_leaders(team_id,user_id,organization_id)
  VALUES (pg_temp.id('e'),pg_temp.id('tl'),pg_temp.id('A'));
INSERT INTO public.team_members(membro_id,team_id,organization_id)
  VALUES (pg_temp.id('dono'),pg_temp.id('e'),pg_temp.id('A'));
INSERT INTO public.exclusive_captures(id,captor_id,created_by,template,status,organization_id,manual)
  SELECT pg_temp.id(k),pg_temp.id(ator),pg_temp.id(ator),'campolim',st,pg_temp.id(org),k='manual'
  FROM (VALUES ('normal','rascunho','A','dono'),('manual','rascunho','A','dono'),('livre','rascunho','A','dono'),
    ('devolvida','devolvida','A','dono'),('enviada','enviada','A','dono'),('em_assinatura','em_assinatura','A','dono'),
    ('outra','rascunho','B','donoB'),('vazia','rascunho','A','dono'),('cascata','rascunho','A','dono')) v(k,st,org,ator);
INSERT INTO public.owner_feedback_actions(id,organization_id,list,category,label,weight,sort,active)
  SELECT pg_temp.id(k),pg_temp.id(org),lista,'Teste','Item '||k,'vital',n,n<>6
  FROM (VALUES ('k1','A','checklist',1), ('k2','A','checklist',2), ('k3','A','checklist',3),
    ('k4','A','checklist',4), ('k5','A','checklist',5), ('k6','A','checklist',6),
    ('m','A','marketing',7), ('kb','B','checklist',1)) v(k,org,lista,n);
SET LOCAL session_replication_role = origin;
DO $$ BEGIN
  IF (SELECT count(*) FROM pessoas p JOIN public.user_roles u ON u.user_id=pg_temp.id(p.k)
       AND u.organization_id=pg_temp.id(p.org) AND u.role=p.papel) <> 8
     OR (SELECT count(*) FROM public.user_roles WHERE user_id IN (SELECT pg_temp.id(k) FROM pessoas)) <> 8
     OR EXISTS (SELECT FROM public.exclusive_listing_links WHERE organization_id IN (pg_temp.id('A'),pg_temp.id('B'))) THEN
    RAISE EXCEPTION 'montagem incorreta';
  END IF;
END $$;
