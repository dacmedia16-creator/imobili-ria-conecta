-- Rollback de 20270413120000_entrar_como_vinculo (cartão t_aa17eb0f, F2b). Volta ao estado da F2.
-- Tudo num ÚNICO bloco DO (atômico mesmo se quem aplica não abrir transação). Sem BEGIN/COMMIT próprios.
-- Revisão 2 do PR #566: a ENTRADA é fechada ANTES da varredura e só reabre depois do DROP (serialização
-- transacional contra novos binds/consumos/cancelamentos/reservas):
--   0) LOCK operational_impersonation_sessions IN EXCLUSIVE MODE e depois operational_impersonation_retorno IN
--      ACCESS EXCLUSIVE MODE — a MESMA ordem das RPCs (sessão primeiro, prova depois), sem impasse.
--      EXCLUSIVE conflita com FOR UPDATE/INSERT/UPDATE e não com SELECT simples:
--        * uma RPC já em andamento termina antes; o rollback espera e a varredura (nova foto, READ COMMITTED)
--          enxerga o que ela gravou;
--        * uma RPC que chega depois espera a trava; quando o rollback confirma, ela falha (função/tabela não
--          existem mais) e a transação dela é desfeita — nada gravado, nenhum vínculo sem prova;
--        * leituras (hook da F2, painel) seguem funcionando durante o rollback.
--   a) todo vínculo F2b ainda aberto (linha com prova cujo sid é o da linha, status pending/active) passa a
--      'ended' (ended_at preservado se já existir) — a linha de auditoria continua, só muda de estado;
--   b) a sessão Auth de TODA prova F2b (id = sid da prova E user_id = alvo da prova) é apagada: esse sid só
--      existe em prova se o SERVIDOR o emitiu para o "como" (vínculo verificável); o refresh vigente cai junto
--      (o GoTrue não aceita refresh de sessão inexistente). A volta passa a ser o login Google normal;
--   c) drenagem verificada: se ainda sobrar vínculo F2b pending/active ou sessão Auth de prova F2b, o rollback
--      aborta inteiro ('rollback_vinculo_aberto') e nada muda.
--   Nada mais é tocado: linhas legadas, sessões da plataforma, reservas sem sid (o cron da F1 as vence),
--   logins independentes do mesmo corretor e nenhuma função/gatilho da F1/F2.
-- Depois remove, ainda sob as travas, as 4 RPCs (reservar, vincular, cancelar_reserva, retorno_consumir), o
-- hash interno e a tabela operational_impersonation_retorno.
-- Testado: supabase/tests/run-entrar-como-vinculo.sh (sem e com população) e
-- supabase/tests/run-entrar-como-vinculo-concorrencia.sh (K9/K10: rollback x bind nas duas ordens).
DO $rollback$
BEGIN
  IF to_regclass('public.operational_impersonation_retorno') IS NOT NULL THEN
    LOCK TABLE public.operational_impersonation_sessions IN EXCLUSIVE MODE;
    LOCK TABLE public.operational_impersonation_retorno IN ACCESS EXCLUSIVE MODE;

    UPDATE public.operational_impersonation_sessions s
       SET status = 'ended', ended_at = coalesce(s.ended_at, now())
      FROM public.operational_impersonation_retorno t
     WHERE t.sessao_id = s.id AND t.auth_session_id = s.auth_session_id
       AND t.target_user_id = s.target_user_id AND s.status IN ('pending', 'active');

    DELETE FROM auth.sessions a
     USING public.operational_impersonation_retorno t
     WHERE a.id = t.auth_session_id AND a.user_id = t.target_user_id;

    IF EXISTS (SELECT 1
                 FROM public.operational_impersonation_retorno t
                 JOIN public.operational_impersonation_sessions s ON s.id = t.sessao_id
                WHERE s.status IN ('pending', 'active'))
       OR EXISTS (SELECT 1
                    FROM public.operational_impersonation_retorno t
                    JOIN auth.sessions a ON a.id = t.auth_session_id) THEN
      RAISE EXCEPTION 'rollback_vinculo_aberto';
    END IF;
  END IF;

  DROP FUNCTION IF EXISTS public.impersonation_retorno_consumir(uuid, bytea);
  DROP FUNCTION IF EXISTS public.impersonation_cancelar_reserva(uuid, uuid);
  DROP FUNCTION IF EXISTS public.impersonation_vincular(uuid, uuid, uuid, bytea);
  DROP FUNCTION IF EXISTS public.impersonation_reservar(uuid, uuid);
  DROP FUNCTION IF EXISTS public.impersonation_retorno_hash(bytea, uuid, uuid, uuid, uuid, timestamptz);
  DROP TABLE IF EXISTS public.operational_impersonation_retorno;
END $rollback$;
