-- População para o ensaio de rollback da F2 (t_08e59420): depois da F2 aplicada, uma sessão de gestor ativa
-- no corretor da equipe e escritas auditadas (com changed_columns) em clientes e em profiles. Fixtures
-- fictícias da montagem da F1. Sem saída.
DO $$
DECLARE c uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (md5('ecb-rb')::uuid, pg_temp.u('cor_g'), now(), now());
  PERFORM set_config('role', 'service_role', true);
  INSERT INTO public.operational_impersonation_sessions
    (organization_id, actor_user_id, target_user_id, status, started_at, auth_session_id)
  SELECT p.organization_id, pg_temp.u('ges'), p.id, 'active', now(), md5('ecb-rb')::uuid
    FROM public.profiles p WHERE p.id = pg_temp.u('cor_g');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('cor_g'), 'role', 'authenticated',
                     'session_id', md5('ecb-rb')::uuid)::text, true);
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('role', 'authenticated', true);
  INSERT INTO public.clientes (id, nome) VALUES (c, 'ECB rollback');
  UPDATE public.clientes SET profissao = 'teste' WHERE id = c;
  UPDATE public.profiles SET pagina_pessoal_url = 'https://ecb.example.test/rb' WHERE id = pg_temp.u('cor_g');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
  IF (SELECT count(*) FROM public.operational_impersonation_actions a
        JOIN public.operational_impersonation_sessions s ON s.id = a.impersonation_session_id
       WHERE s.auth_session_id = md5('ecb-rb')::uuid AND cardinality(a.changed_columns) > 0) < 3 THEN
    RAISE EXCEPTION 'atividade: auditoria incompleta';
  END IF;
END $$;
