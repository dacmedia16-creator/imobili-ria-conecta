-- Guarda do runner de entrar_como_politica (t_0d1e3876): PRIMEIRO comando da transação, antes de qualquer
-- DDL. Aborta (SQLSTATE ECP01) se o banco não for a homologação do ADM MAX (system_identifier fixo).
DO $ecp_guarda$ BEGIN
  IF (SELECT system_identifier::text FROM pg_control_system()) IS DISTINCT FROM '7678069749886157684' THEN
    RAISE EXCEPTION USING ERRCODE = 'ECP01', MESSAGE = 'alvo nao autorizado';
  END IF;
END $ecp_guarda$;
