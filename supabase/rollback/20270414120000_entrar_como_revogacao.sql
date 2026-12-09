-- Rollback de 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3). Volta ao estado da F2b.
-- Tudo num ÚNICO bloco DO (atômico mesmo se quem aplica não abrir transação). Sem BEGIN/COMMIT próprios.
-- Decisão #3424: a intenção é o único rastro de uma sessão Auth que ainda pode nascer de uma emissão em
-- trânsito. Por isso o rollback NUNCA remove a recuperação enquanto houver intenção não concluída — e o
-- reconciliador só conclui depois da janela do OTP (otp_vence_em + 2 min) e de reler auth.sessions vazia.
--   0) LOCK operational_impersonation_sessions IN EXCLUSIVE MODE e depois operational_impersonation_revogacao
--      IN ACCESS EXCLUSIVE MODE (mesma ordem das funções: sessão, depois intenção). Um registrar concorrente
--      espera; depois do DROP ele falha e o servidor aborta antes de qualquer verifyOtp;
--   1) se existir QUALQUER intenção com concluido_em nulo: RAISE 'rollback_revogacao_aberta', nada removido.
--      O que fazer: manter ENTRAR_COMO_LIDERES desligada, aguardar o cron 'impersonation-revogar' concluir
--      as intenções (até 24 h + 3 min depois da última entrada) e rodar de novo;
--   2) remove o cron 'impersonation-revogar', as 2 funções e a tabela.
-- Nada da F1/F2/F2b é tocado. Testado: supabase/tests/run-entrar-como-revogacao.sh (sem população, com
-- população já concluída, e recusa com intenção aberta/emissão em trânsito na suíte principal).
DO $rollback$
BEGIN
  IF to_regclass('public.operational_impersonation_revogacao') IS NOT NULL THEN
    LOCK TABLE public.operational_impersonation_sessions IN EXCLUSIVE MODE;
    LOCK TABLE public.operational_impersonation_revogacao IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.operational_impersonation_revogacao WHERE concluido_em IS NULL) THEN
      RAISE EXCEPTION 'rollback_revogacao_aberta'
        USING HINT = 'Ha intencao de revogacao nao concluida (janela do OTP aberta ou sessao marcada viva). '
                     'Mantenha ENTRAR_COMO_LIDERES desligada, aguarde o cron impersonation-revogar e rode de novo.';
    END IF;
  END IF;

  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-revogar';
  END IF;
  DROP FUNCTION IF EXISTS public.impersonation_revogar_reconciliar(uuid);
  DROP FUNCTION IF EXISTS public.impersonation_revogar_registrar(uuid, uuid);
  DROP TABLE IF EXISTS public.operational_impersonation_revogacao;
END $rollback$;
