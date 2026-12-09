-- Rollback de 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3 revisão 4). Volta ao estado da F2b.
-- Tudo num ÚNICO bloco DO (atômico mesmo se quem aplica não abrir transação). Sem BEGIN/COMMIT próprios.
--   0) LOCK operational_impersonation_sessions IN EXCLUSIVE MODE e depois operational_impersonation_revogacao
--      IN ACCESS EXCLUSIVE MODE (mesma ordem das funções: sessão, depois intenção), sem impasse;
--   1) antes de remover a intenção (o único rastro de sessões não vinculadas), revoga no Auth TODA sessão com
--      a marca de uma intenção ainda aberta, EXCETO a sessão legitimamente vinculada a linha 'active' no
--      prazo (governada pela F1/F2b). Login independente do corretor não tem a marca: fica intacto;
--   2) drenagem verificada: se sobrar sessão marcada não vinculada, aborta inteiro ('rollback_revogacao_aberta');
--   3) remove o cron 'impersonation-revogar', as 2 funções e a tabela.
-- Nada da F1/F2/F2b é tocado. Testado: supabase/tests/run-entrar-como-revogacao.sh (sem e com população).
DO $rollback$
BEGIN
  IF to_regclass('public.operational_impersonation_revogacao') IS NOT NULL THEN
    LOCK TABLE public.operational_impersonation_sessions IN EXCLUSIVE MODE;
    LOCK TABLE public.operational_impersonation_revogacao IN ACCESS EXCLUSIVE MODE;

    DELETE FROM auth.sessions a
     USING public.operational_impersonation_revogacao v
      JOIN public.operational_impersonation_sessions s ON s.id = v.sessao_id
     WHERE v.concluido_em IS NULL
       AND a.user_id = v.target_user_id
       AND a.user_agent = 'entrar-como/' || v.marca::text
       AND NOT (s.status = 'active' AND s.expires_at > now() AND a.id = s.auth_session_id);

    IF EXISTS (SELECT 1
                 FROM public.operational_impersonation_revogacao v
                 JOIN public.operational_impersonation_sessions s ON s.id = v.sessao_id
                 JOIN auth.sessions a ON a.user_id = v.target_user_id
                                     AND a.user_agent = 'entrar-como/' || v.marca::text
                WHERE v.concluido_em IS NULL
                  AND NOT (s.status = 'active' AND s.expires_at > now() AND a.id = s.auth_session_id)) THEN
      RAISE EXCEPTION 'rollback_revogacao_aberta';
    END IF;
  END IF;

  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-revogar';
  END IF;
  DROP FUNCTION IF EXISTS public.impersonation_revogar_reconciliar(uuid);
  DROP FUNCTION IF EXISTS public.impersonation_revogar_registrar(uuid, uuid);
  DROP TABLE IF EXISTS public.operational_impersonation_revogacao;
END $rollback$;
