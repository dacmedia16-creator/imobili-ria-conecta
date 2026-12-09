-- Rollback de 20270413120000_entrar_como_vinculo (cartão t_aa17eb0f, F2b). Volta ao estado da F2:
--   - remove as 4 RPCs (reservar, vincular, cancelar_reserva, retorno_consumir), o hash interno e a tabela
--     operational_impersonation_retorno (as provas de retorno ainda não usadas se perdem: a volta passa a ser o
--     login Google normal, como antes da F2b);
--   - NÃO mexe em nenhuma função, gatilho, índice ou linha da F1/F2: as sessões criadas/vinculadas pelas RPCs
--     ficam como estão (são linhas normais da F1; o cron da F1 as vence).
-- Testado: supabase/tests/run-entrar-como-vinculo.sh (sem e com população). Sem BEGIN/COMMIT próprios.
DROP FUNCTION IF EXISTS public.impersonation_retorno_consumir(uuid, bytea);
DROP FUNCTION IF EXISTS public.impersonation_cancelar_reserva(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.impersonation_vincular(uuid, uuid, uuid, bytea);
DROP FUNCTION IF EXISTS public.impersonation_reservar(uuid, uuid);
DROP FUNCTION IF EXISTS public.impersonation_retorno_hash(bytea, uuid, uuid, uuid, uuid);
DROP TABLE IF EXISTS public.operational_impersonation_retorno;
