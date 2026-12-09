-- População para o ensaio de rollback da 20270414120000 (t_881460a7): com F1+F2+F2b+esta migration aplicadas,
-- usa as RPCs como o servidor (service_role):
--   p1: reserva + intenção + sessão Auth MARCADA não vinculada (bind não persistiu) -> o rollback tem de revogá-la;
--   p2: reserva + intenção + sessão marcada VINCULADA (active no prazo) -> preservada (é da F1/F2b);
--   n1: login normal independente do alvo de p1 (sem marca) -> intacto.
-- Registra em ecr_pop o estado final esperado. Fixtures fictícias da montagem da F1. Sem saída.
CREATE TEMP TABLE ecr_pop (sessao_id uuid, status_final text, auth_id uuid, auth_existe boolean);
DO $$
DECLARE x jsonb; s1 uuid; s2 uuid; m1 uuid; m2 uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('role', 'service_role', true);
  x := public.impersonation_reservar(pg_temp.u('ges'), pg_temp.u('cor_g'));  s1 := (x ->> 'sessao_id')::uuid;
  x := public.impersonation_revogar_registrar(s1, pg_temp.u('ges'));        m1 := (x ->> 'marca')::uuid;
  x := public.impersonation_reservar(pg_temp.u('tl'), pg_temp.u('cor_t'));   s2 := (x ->> 'sessao_id')::uuid;
  x := public.impersonation_revogar_registrar(s2, pg_temp.u('tl'));         m2 := (x ->> 'marca')::uuid;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  IF s1 IS NULL OR s2 IS NULL OR m1 IS NULL OR m2 IS NULL THEN RAISE EXCEPTION 'populacao: reserva/intencao'; END IF;
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at, user_agent) VALUES
    (md5('ecr-pop-1')::uuid, pg_temp.u('cor_g'), now(), now(), 'entrar-como/' || m1::text),
    (md5('ecr-pop-1n')::uuid, pg_temp.u('cor_g'), now(), now(), 'Mozilla/5.0 (ensaio)'),
    (md5('ecr-pop-2')::uuid, pg_temp.u('cor_t'), now(), now(), 'entrar-como/' || m2::text);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('role', 'service_role', true);
  x := public.impersonation_vincular(s2, md5('ecr-pop-2')::uuid, pg_temp.u('cor_t'), sha256('\x02'::bytea));
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
  IF x ->> 'motivo' <> 'ok' THEN RAISE EXCEPTION 'populacao: vinculo 2'; END IF;
  INSERT INTO ecr_pop VALUES
    (s1, 'pending', md5('ecr-pop-1')::uuid, false),   -- marcada sem vínculo: revogada pelo rollback
    (s2, 'active', md5('ecr-pop-2')::uuid, true),     -- vinculada e no prazo: preservada
    (NULL, NULL, md5('ecr-pop-1n')::uuid, true);      -- login normal independente
END $$;
