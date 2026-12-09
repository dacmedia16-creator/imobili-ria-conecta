-- Confirmação explícita de ENTRAR_COMO_LIDERES desligada, exigida pelo rollback da 20270414120000
-- (decisão #3433). Em produção quem aplica o rollback roda esta mesma linha, na mesma sessão, ANTES dele.
SELECT FROM set_config('entrar_como.chave_lideres', 'off', false);
