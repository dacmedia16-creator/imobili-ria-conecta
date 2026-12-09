-- Rollback de 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3). NÃO DESTRUTIVO (decisão #3443).
-- A reversão padrão do "Entrar como" de líderes é DESLIGAR A CHAVE (env ENTRAR_COMO_LIDERES no servidor) e
-- MANTER a recuperação instalada. Este arquivo NÃO remove a tabela de intenções, o reconciliador, o cron
-- 'impersonation-revogar' nem as funções de varredura/revogação: uma sessão marcada que o Auth confirme tarde
-- (commit atrasado) continua sendo revogada pelo cron depois do rollback, sem prazo. O rastro é permanente.
-- O que ele faz, num ÚNICO bloco DO (atômico; sem BEGIN/COMMIT próprios):
--   0) exige a confirmação explícita, na mesma sessão, de que a chave está DESLIGADA no servidor (o banco não
--      enxerga a env):  SELECT set_config('entrar_como.chave_lideres', 'off', false);
--      Sem ela: RAISE 'rollback_chave_ligada', nada alterado;
--   1) IMPEDE NOVAS INTENÇÕES: retira o EXECUTE de impersonation_revogar_registrar do service_role. Sem
--      intenção registrada o servidor aborta antes do generateLink/verifyOtp (nenhuma sessão Auth nova nasce).
--      Uma chamada que já tinha passado da checagem e grave a intenção segue coberta pelo reconciliador;
--   2) roda uma varredura imediata (impersonation_revogar_reconciliar(NULL)); o cron segue cobrindo o resto.
-- Não existe caminho destrutivo de remoção nesta entrega. Remover a recuperação exige cartão próprio, com prova
-- verificável de drenagem do Auth e decisão do MAX Principal (25 h após a última entrada é só requisito
-- operacional, não prova). Reaplicar a migration devolve o EXECUTE (GRANT idempotente).
-- Nada da F1/F2/F2b é tocado. Testado: supabase/tests/run-entrar-como-revogacao.sh (sem população, com
-- população e, na suíte principal, o rollback real com emissão Auth em trânsito e sessão tardia depois dele).
DO $rollback$
BEGIN
  IF to_regprocedure('public.impersonation_revogar_registrar(uuid,uuid)') IS NOT NULL THEN
    IF coalesce(current_setting('entrar_como.chave_lideres', true), '') <> 'off' THEN
      RAISE EXCEPTION 'rollback_chave_ligada'
        USING HINT = 'Desligue ENTRAR_COMO_LIDERES no servidor e confirme nesta sessao com '
                     'SELECT set_config(''entrar_como.chave_lideres'', ''off'', false); antes do rollback.';
    END IF;
    REVOKE EXECUTE ON FUNCTION public.impersonation_revogar_registrar(uuid, uuid) FROM service_role;
  END IF;
  IF to_regprocedure('public.impersonation_revogar_reconciliar(uuid)') IS NOT NULL THEN
    PERFORM public.impersonation_revogar_reconciliar(NULL);
  END IF;
END $rollback$;
