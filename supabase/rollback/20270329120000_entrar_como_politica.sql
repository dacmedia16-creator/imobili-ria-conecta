-- Rollback de 20270329120000_entrar_como_politica (cartão t_0d1e3876). Volta ao estado de produção lido em
-- 08/12/2026 (gatilho do ator "só plataforma", md5 adbb97ed68c487824107b3b45fc66de4; status sem 'expired';
-- sem expires_at). Testado: supabase/tests/run-entrar-como-politica.sh (aplica, desfaz, estado igual).
-- Dados: sessões 'expired' viram 'ended' (o status antigo não tem 'expired'; ended_at já está preenchido).
-- Sessões do Auth apagadas pela expiração NÃO voltam (eram sessões vencidas de "entrar como").
-- Sem BEGIN/COMMIT próprios.

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-expirar';
  END IF;
END $cron$;

DROP FUNCTION IF EXISTS public.impersonation_auditoria_ler();
DROP INDEX IF EXISTS public.operational_impersonation_um_alvo_idx;

DROP TRIGGER IF EXISTS trg_02_impersonation_validade ON public.operational_impersonation_sessions;
DROP FUNCTION IF EXISTS public.impersonation_sessao_validade();
DROP FUNCTION IF EXISTS public.impersonation_expirar();

-- Gatilho do ator: definição de produção (20261022010000), literal.
CREATE OR REPLACE FUNCTION public.impersonation_actor_plataforma()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id THEN
    RETURN NEW;
  END IF;
  IF NEW.actor_user_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = NEW.actor_user_id) THEN
    RAISE EXCEPTION 'impersonacao_so_plataforma' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.impersonation_actor_plataforma() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_impersonation_actor_plataforma ON public.operational_impersonation_sessions;
CREATE TRIGGER trg_01_impersonation_actor_plataforma
  BEFORE INSERT OR UPDATE OF actor_user_id ON public.operational_impersonation_sessions
  FOR EACH ROW EXECUTE FUNCTION public.impersonation_actor_plataforma();

DROP FUNCTION IF EXISTS public.impersonation_pode_entrar(uuid, uuid);

ALTER TABLE public.operational_impersonation_sessions
  DROP CONSTRAINT IF EXISTS operational_impersonation_sessions_validade_check;
ALTER TABLE public.operational_impersonation_sessions DROP COLUMN IF EXISTS expires_at;
ALTER TABLE public.operational_impersonation_sessions DROP COLUMN IF EXISTS legado;

UPDATE public.operational_impersonation_sessions
   SET status = 'ended', ended_at = coalesce(ended_at, now())
 WHERE status = 'expired';
ALTER TABLE public.operational_impersonation_sessions
  DROP CONSTRAINT IF EXISTS operational_impersonation_sessions_status_check;
ALTER TABLE public.operational_impersonation_sessions
  ADD CONSTRAINT operational_impersonation_sessions_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'active'::text, 'ended'::text, 'failed'::text]));
