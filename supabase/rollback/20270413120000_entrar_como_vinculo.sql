-- Rollback de 20270413120000_entrar_como_vinculo (cartão t_aa17eb0f, F2b). Volta ao estado da F2.
-- Saída segura com a base povoada (revisão 1 do PR #566): ANTES de apagar as provas,
--   a) todo vínculo F2b ainda aberto (linha com prova cujo sid é o da linha, status pending/active) passa a
--      'ended' (ended_at preservado se já existir) — a linha de auditoria continua, só muda de estado;
--   b) a sessão Auth DESSES vínculos (id = sid da prova E user_id = alvo da prova) é apagada: o refresh do
--      token "como" deixa de funcionar e a volta passa a ser o login Google normal.
--   Nada mais é tocado: linhas legadas, sessões da plataforma, reservas sem sid (o cron da F1 as vence),
--   provas já consumidas/expiradas, logins independentes do mesmo corretor e nenhuma função/gatilho da F1/F2.
-- Depois remove as 4 RPCs (reservar, vincular, cancelar_reserva, retorno_consumir), o hash interno e a tabela
-- operational_impersonation_retorno.
-- Testado: supabase/tests/run-entrar-como-vinculo.sh (sem e com população). Sem BEGIN/COMMIT próprios.
DO $rollback$
BEGIN
  IF to_regclass('public.operational_impersonation_retorno') IS NOT NULL THEN
    WITH abertos AS (
      UPDATE public.operational_impersonation_sessions s
         SET status = 'ended', ended_at = coalesce(s.ended_at, now())
        FROM public.operational_impersonation_retorno t
       WHERE t.sessao_id = s.id AND t.auth_session_id = s.auth_session_id
         AND t.target_user_id = s.target_user_id AND s.status IN ('pending', 'active')
      RETURNING t.auth_session_id, t.target_user_id
    )
    DELETE FROM auth.sessions a
     USING abertos v
     WHERE a.id = v.auth_session_id AND a.user_id = v.target_user_id;
  END IF;
END $rollback$;
DROP FUNCTION IF EXISTS public.impersonation_retorno_consumir(uuid, bytea);
DROP FUNCTION IF EXISTS public.impersonation_cancelar_reserva(uuid, uuid);
DROP FUNCTION IF EXISTS public.impersonation_vincular(uuid, uuid, uuid, bytea);
DROP FUNCTION IF EXISTS public.impersonation_reservar(uuid, uuid);
DROP FUNCTION IF EXISTS public.impersonation_retorno_hash(bytea, uuid, uuid, uuid, uuid, timestamptz);
DROP TABLE IF EXISTS public.operational_impersonation_retorno;
