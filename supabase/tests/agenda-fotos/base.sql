-- Somente catálogo sem dados, dentro do runner ou de cópia efêmera do laboratório.
DO $$ BEGIN IF EXISTS(SELECT FROM public.organizations) OR EXISTS(SELECT FROM auth.users) THEN RAISE EXCEPTION 'laboratório ocupado'; END IF; END $$;
SET LOCAL TIME ZONE 'America/Sao_Paulo';
SET LOCAL session_replication_role=replica;
INSERT INTO organization_groups(nome) VALUES ('Sintético');
INSERT INTO organizations(id,slug,nome,status,cnpj,cor_primaria,cor_secundaria,group_id)
SELECT md5(i::text)::uuid,'org'||i,'Teste','ativa','00000000000'||i,'#112233','#445566',(SELECT id FROM organization_groups) FROM generate_series(100,101)i;
INSERT INTO organization_modules(organization_id,module,enabled) SELECT id,'vouchers_fotos',true FROM organizations;
INSERT INTO auth.users(id) SELECT md5(i::text)::uuid FROM generate_series(1,7)i;
INSERT INTO profiles(id,nome,email,ativo,organization_id)
SELECT md5(i::text)::uuid,'Pessoa'||i,i||'@example.test',true,md5(CASE WHEN i<6 THEN '100' ELSE '101' END)::uuid FROM generate_series(1,7)i;
INSERT INTO organization_members(organization_id,user_id,ativo) SELECT organization_id,id,true FROM profiles;
INSERT INTO user_roles(user_id,role,organization_id) SELECT id,
  (CASE WHEN id IN (md5('3')::uuid,md5('5')::uuid,md5('7')::uuid) THEN 'fotografo' WHEN id=md5('4')::uuid THEN 'admin' ELSE 'corretor' END)::app_role,organization_id FROM profiles;
INSERT INTO photo_settings(organization_id,fotografo_id,valor_sessao) SELECT organization_id,id,150 FROM profiles WHERE id IN (md5('3')::uuid,md5('7')::uuid);
INSERT INTO exclusive_captures(id,organization_id,captor_id,created_by,template,status,signed_on,form_data)
SELECT md5(i::text)::uuid,organization_id,id,id,'campolim','aprovada',current_date-120,'{"imovel":{"endereco":"Teste"}}'
FROM generate_series(10,39)i JOIN profiles ON id=md5(CASE WHEN i=39 THEN '6' WHEN i%2=0 THEN '1' ELSE '2' END)::uuid;
INSERT INTO photo_vouchers(id,organization_id,corretor_id,mes_ref,seq,vence_em)
SELECT md5('v'||i)::uuid,organization_id,id,date_trunc('month',current_date),1,current_date+500 FROM generate_series(1,2)i JOIN profiles ON id=md5(i::text)::uuid;
SET LOCAL session_replication_role=origin;
