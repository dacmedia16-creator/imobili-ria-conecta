-- F6 caso 8 (t_76fcf7ef): fixture SINTÉTICA na HOMOLOGAÇÃO. Gestor f6h-ges lidera a equipe com o corretor f6h-cor.
-- Ids fixos f6f60000-*, e-mails @example.test, sem dado real. Desfeita por limpar.sql.
DO $g$ BEGIN
  IF (SELECT system_identifier::text FROM pg_control_system()) IS DISTINCT FROM '7678069749886157684' THEN
    RAISE EXCEPTION USING ERRCODE = 'ECP01', MESSAGE = 'alvo nao autorizado';
  END IF;
END $g$;
DO $f$
DECLARE
  a uuid := '00000000-0000-4000-8000-000000000001';
  ges uuid := 'f6f60000-0000-4000-8000-000000000001';
  cor uuid := 'f6f60000-0000-4000-8000-000000000002';
  k record;
BEGIN
  FOR k IN SELECT * FROM (VALUES (ges, 'f6h-ges@example.test', 'Teste F6 gestor'),
                                 (cor, 'f6h-cor@example.test', 'Teste F6 corretor')) v(id, email, nome) LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
      email_confirmed_at, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new,
      email_change, email_change_token_current, email_change_confirm_status, phone_change, phone_change_token,
      reauthentication_token)
    VALUES (k.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', k.email,
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'organization_id', a),
      jsonb_build_object('nome', k.nome), now(), now(), now(), '', '', '', '', '', 0, '', '', '');
  END LOOP;
  DELETE FROM public.user_roles WHERE user_id = ges;
  INSERT INTO public.user_roles (organization_id, user_id, role) VALUES (a, ges, 'gestor');
  INSERT INTO public.teams (id, organization_id, lider_id, nome)
    VALUES ('f6f60000-0000-4000-8000-0000000000a1', a, ges, 'F6 equipe sintetica');
  INSERT INTO public.team_members (organization_id, team_id, membro_id)
    VALUES (a, 'f6f60000-0000-4000-8000-0000000000a1', cor);
END $f$;
SELECT 'fixture: pode_entrar=' || public.impersonation_pode_entrar('f6f60000-0000-4000-8000-000000000001',
  'f6f60000-0000-4000-8000-000000000002')::text
  || ' perfis=' || (SELECT count(*) FROM public.profiles WHERE id::text LIKE 'f6f60000-%')
  || ' papeis=' || (SELECT string_agg(role::text, ',' ORDER BY role::text) FROM public.user_roles WHERE user_id::text LIKE 'f6f60000-%');
