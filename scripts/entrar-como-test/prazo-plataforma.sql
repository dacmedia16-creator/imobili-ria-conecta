-- Ensaio SQL (t_954c72ae): usa só as 2 funções da migration + gatilho, em schema mínimo descartável.
-- Uso: scripts/entrar-como-test/rodar.sh [antes|depois]   (antes = funções da F1; depois = migration nova)
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY);
CREATE TABLE public.operational_impersonation_sessions(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, actor_user_id uuid NOT NULL,
  target_user_id uuid NOT NULL, auth_session_id uuid, status text NOT NULL DEFAULT 'pending',
  requested_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, ended_at timestamptz,
  expires_at timestamptz, legado boolean NOT NULL DEFAULT false,
  CONSTRAINT v CHECK (expires_at IS NULL OR expires_at <= requested_at + interval '30 minutes'));
CREATE UNIQUE INDEX um_alvo ON public.operational_impersonation_sessions(target_user_id)
  WHERE status IN ('pending','active') AND NOT legado;
\i :funcoes
CREATE TRIGGER trg_02 BEFORE INSERT OR UPDATE OF status, actor_user_id, target_user_id, expires_at, legado
  ON public.operational_impersonation_sessions FOR EACH ROW EXECUTE FUNCTION public.impersonation_sessao_validade();

INSERT INTO public.platform_admins VALUES ('a0000000-0000-0000-0000-000000000001');
-- Linhas antigas SEM prazo (como a b667bff5 de produção), criadas com o gatilho desligado.
ALTER TABLE public.operational_impersonation_sessions DISABLE TRIGGER trg_02;
INSERT INTO public.operational_impersonation_sessions(id,actor_user_id,target_user_id,status,requested_at,expires_at,legado) VALUES
 ('b0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','active', now()-interval '3 days', NULL, false),
 ('b0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000002','active', now()-interval '9 days', NULL, true),
 ('b0000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000009','c0000000-0000-0000-0000-000000000003','active', now()-interval '5 minutes', NULL, true);
ALTER TABLE public.operational_impersonation_sessions ENABLE TRIGGER trg_02;

\echo '== T1 cron expira sem-prazo antigas (esperado: ids 1 e 2 expired, id 3 (5 min) segue active)'
SELECT public.impersonation_expirar() AS expiradas;
SELECT right(id::text,1) AS id, status FROM public.operational_impersonation_sessions ORDER BY id;
\echo '== T2 admin da plataforma recebe prazo (esperado: prazo_ok = t)'
INSERT INTO public.operational_impersonation_sessions(id,actor_user_id,target_user_id) VALUES
 ('b0000000-0000-0000-0000-000000000010','a0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000010');
SELECT expires_at IS NOT NULL AND expires_at = requested_at + interval '30 minutes' AS prazo_ok
  FROM public.operational_impersonation_sessions WHERE id='b0000000-0000-0000-0000-000000000010';
\echo '== T3 segunda entrada do mesmo ator (esperado: 2ª funciona, 1ª ended)'
INSERT INTO public.operational_impersonation_sessions(id,actor_user_id,target_user_id) VALUES
 ('b0000000-0000-0000-0000-000000000011','a0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000011');
SELECT right(id::text,2) AS id, status FROM public.operational_impersonation_sessions WHERE id IN ('b0000000-0000-0000-0000-000000000010','b0000000-0000-0000-0000-000000000011') ORDER BY id;
