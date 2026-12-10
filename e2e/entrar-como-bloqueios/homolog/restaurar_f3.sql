-- HOMOLOGAÇÃO, só depois do ensaio F6 (t_76fcf7ef): o rollback da F3 é não destrutivo por desenho (#3443) e
-- deixa a recuperação instalada. Aqui, com tudo drenado (0 sessões de "entrar como", 0 intenções), devolve a
-- homologação ao estado de ANTES do ensaio (md5 do estado.sql). Nunca usar em produção (guarda abaixo).
BEGIN;
DO $g$ BEGIN
  IF (SELECT system_identifier::text FROM pg_control_system()) IS DISTINCT FROM '7678069749886157684' THEN
    RAISE EXCEPTION USING ERRCODE = 'ECP01', MESSAGE = 'alvo nao autorizado';
  END IF;
  IF (SELECT count(*) FROM public.operational_impersonation_sessions) <> 0
     OR (SELECT count(*) FROM public.operational_impersonation_revogacao) <> 0 THEN
    RAISE EXCEPTION 'nao_drenado';
  END IF;
END $g$;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-revogar';
DROP FUNCTION public.impersonation_revogar_reconciliar(uuid);
DROP FUNCTION public.impersonation_revogar_registrar(uuid, uuid);
DROP TABLE public.operational_impersonation_revogacao;
COMMIT;
