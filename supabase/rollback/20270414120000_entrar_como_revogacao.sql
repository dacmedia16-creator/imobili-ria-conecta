-- Rollback de 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3). Volta ao estado da F2b.
-- Tudo num ÚNICO bloco DO (atômico mesmo se quem aplica não abrir transação). Sem BEGIN/COMMIT próprios.
-- Decisão #3433 (MAX Principal): a recuperação NÃO depende de prazo. Não existe rollback "rápido" que tire a
-- recuperação com emissão possivelmente em andamento. Antes de remover qualquer coisa:
--   0) a chave ENTRAR_COMO_LIDERES tem de estar DESLIGADA no servidor. O banco não enxerga a env do servidor,
--      então quem aplica CONFIRMA explicitamente, na mesma sessão, ANTES deste arquivo:
--          SELECT set_config('entrar_como.chave_lideres', 'off', false);
--      Sem essa confirmação: RAISE 'rollback_chave_ligada', nada removido.
--   1) LOCK operational_impersonation_sessions IN EXCLUSIVE MODE e depois operational_impersonation_revogacao
--      IN ACCESS EXCLUSIVE MODE (mesma ordem das funções: sessão, depois intenção). Um registrar concorrente
--      espera; depois do DROP ele falha e o servidor aborta antes de qualquer verifyOtp;
--   2) se existir intenção registrada há MENOS de 25 h (aberta ou concluída): RAISE
--      'rollback_revogacao_recente', nada removido. Aguarde 25 h desde a última entrada de líder, com a chave
--      OFF, e rode de novo;
--   3) VARREDURA FINAL SÍNCRONA: apaga em auth.sessions TODAS as sessões com a marca de QUALQUER intenção
--      (abertas e concluídas) do respectivo alvo e RELÊ: se sobrar alguma, RAISE 'rollback_sessao_marcada_viva'
--      (tudo desfeito, nada removido);
--   4) só então remove o cron 'impersonation-revogar', as 2 funções e a tabela.
-- Nada da F1/F2/F2b é tocado. Testado: supabase/tests/run-entrar-como-revogacao.sh (sem população, com
-- população, e as recusas — chave não confirmada, intenção recente, emissão em trânsito — na suíte principal).
DO $rollback$
BEGIN
  IF to_regclass('public.operational_impersonation_revogacao') IS NOT NULL THEN
    IF coalesce(current_setting('entrar_como.chave_lideres', true), '') <> 'off' THEN
      RAISE EXCEPTION 'rollback_chave_ligada'
        USING HINT = 'Desligue ENTRAR_COMO_LIDERES no servidor e confirme nesta sessao com '
                     'SELECT set_config(''entrar_como.chave_lideres'', ''off'', false); antes do rollback.';
    END IF;
    LOCK TABLE public.operational_impersonation_sessions IN EXCLUSIVE MODE;
    LOCK TABLE public.operational_impersonation_revogacao IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.operational_impersonation_revogacao
                WHERE registrado_em > now() - interval '25 hours') THEN
      RAISE EXCEPTION 'rollback_revogacao_recente'
        USING HINT = 'Ha intencao de revogacao registrada ha menos de 25 h (emissao Auth ainda possivel). '
                     'Mantenha ENTRAR_COMO_LIDERES desligada e rode de novo 25 h depois da ultima entrada.';
    END IF;
    DELETE FROM auth.sessions a
     USING public.operational_impersonation_revogacao v
     WHERE a.user_id = v.target_user_id AND a.user_agent = 'entrar-como/' || v.marca::text;
    IF EXISTS (SELECT 1 FROM auth.sessions a
                 JOIN public.operational_impersonation_revogacao v
                   ON a.user_id = v.target_user_id AND a.user_agent = 'entrar-como/' || v.marca::text) THEN
      RAISE EXCEPTION 'rollback_sessao_marcada_viva'
        USING HINT = 'A varredura final nao confirmou 0 sessoes marcadas. Nada foi removido; rode de novo.';
    END IF;
  END IF;

  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'impersonation-revogar';
  END IF;
  DROP FUNCTION IF EXISTS public.impersonation_revogar_reconciliar(uuid);
  DROP FUNCTION IF EXISTS public.impersonation_revogar_registrar(uuid, uuid);
  DROP TABLE IF EXISTS public.operational_impersonation_revogacao;
END $rollback$;
