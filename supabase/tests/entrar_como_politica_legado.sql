-- Legado representativo ANTES da migration (t_0d1e3876, revisão 1 do PR #550). Espelha produção (08/12/2026):
-- só a plataforma como ator, sessões 'active' antigas com auth.sessions viva, alvo com 2 sessões abertas,
-- 'pending' recente e 'ended'. Roda depois da montagem e antes da migration. Sem saída.
DO $$ BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
    (md5('ecp-lg1')::uuid, pg_temp.u('fin_a'), now(), now()),
    (md5('ecp-lg2')::uuid, pg_temp.u('fin_a'), now(), now()),
    (md5('ecp-lg3')::uuid, pg_temp.u('jur_a'), now(), now());
  INSERT INTO public.operational_impersonation_sessions
    (id, organization_id, actor_user_id, target_user_id, auth_session_id, status, requested_at, started_at, ended_at)
  SELECT md5('ecp-sess-' || x.k)::uuid, p.organization_id, pg_temp.u('plat_p'), p.id, x.auth, x.st,
         now() - x.idade, CASE WHEN x.st <> 'pending' THEN now() - x.idade END,
         CASE WHEN x.st = 'ended' THEN now() - x.idade + interval '5 minutes' END
    FROM (VALUES
      ('lg1', 'fin_a', md5('ecp-lg1')::uuid, 'active',  interval '40 minutes'),  -- "esquecida" de 40 min
      ('lg2', 'fin_a', md5('ecp-lg2')::uuid, 'active',  interval '2 hours'),     -- mesmo alvo: duplicata
      ('lg3', 'jur_a', md5('ecp-lg3')::uuid, 'active',  interval '3 days'),
      ('lg4', 'mix_t', NULL::uuid,           'pending', interval '2 minutes'),
      ('lg5', 'mix_t', NULL::uuid,           'ended',   interval '1 day')) AS x(k, alvo, auth, st, idade)
    JOIN public.profiles p ON p.id = pg_temp.u(x.alvo);
  IF (SELECT count(*) FROM public.operational_impersonation_sessions WHERE id IN
        (SELECT md5('ecp-sess-' || k)::uuid FROM unnest(ARRAY['lg1','lg2','lg3','lg4','lg5']) k)) <> 5 THEN
    RAISE EXCEPTION 'montagem: legado incompleto';
  END IF;
END $$;
