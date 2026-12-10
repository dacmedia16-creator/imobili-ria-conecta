-- Remove a fixture F6 (f6f60000-*) da HOMOLOGAÇÃO, com as F1–F3 ainda aplicadas (sessões encerradas antes,
-- para o gatilho de auth.users deixar apagar). Idempotente.
DO $g$ BEGIN
  IF (SELECT system_identifier::text FROM pg_control_system()) IS DISTINCT FROM '7678069749886157684' THEN
    RAISE EXCEPTION USING ERRCODE = 'ECP01', MESSAGE = 'alvo nao autorizado';
  END IF;
END $g$;
DO $l$
DECLARE ids uuid[] := ARRAY['f6f60000-0000-4000-8000-000000000001', 'f6f60000-0000-4000-8000-000000000002']::uuid[];
BEGIN
  UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = coalesce(ended_at, now())
   WHERE (actor_user_id = ANY (ids) OR target_user_id = ANY (ids)) AND status IN ('pending', 'active');
  IF to_regclass('public.operational_impersonation_retorno') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.operational_impersonation_retorno WHERE sessao_id IN (SELECT id FROM public.operational_impersonation_sessions WHERE actor_user_id = ANY ($1) OR target_user_id = ANY ($1))' USING ids;
  END IF;
  IF to_regclass('public.operational_impersonation_revogacao') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.operational_impersonation_revogacao WHERE sessao_id IN (SELECT id FROM public.operational_impersonation_sessions WHERE actor_user_id = ANY ($1) OR target_user_id = ANY ($1))' USING ids;
  END IF;
  DELETE FROM public.operational_impersonation_actions WHERE actor_user_id = ANY (ids) OR target_user_id = ANY (ids);
  DELETE FROM public.operational_impersonation_sessions WHERE actor_user_id = ANY (ids) OR target_user_id = ANY (ids);
  DELETE FROM public.team_members WHERE membro_id = ANY (ids);
  DELETE FROM public.team_membership_history WHERE membro_id = ANY (ids);
  DELETE FROM public.teams WHERE id = 'f6f60000-0000-4000-8000-0000000000a1';
  DELETE FROM public.activity_logs WHERE payload->>'target_user' = ANY (ids::text[]) OR autor_id = ANY (ids);
  DELETE FROM public.user_roles WHERE user_id = ANY (ids);
  DELETE FROM public.organization_members WHERE user_id = ANY (ids);
  DELETE FROM public.profiles WHERE id = ANY (ids);
  DELETE FROM auth.sessions WHERE user_id = ANY (ids);
  DELETE FROM auth.users WHERE id = ANY (ids);
END $l$;
SELECT 'limpar: restantes=' || ((SELECT count(*) FROM auth.users WHERE id::text LIKE 'f6f60000-%')
  + (SELECT count(*) FROM public.profiles WHERE id::text LIKE 'f6f60000-%')
  + (SELECT count(*) FROM public.teams WHERE id::text LIKE 'f6f60000-%'));
