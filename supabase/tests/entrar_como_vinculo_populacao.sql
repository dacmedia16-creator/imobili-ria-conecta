-- População para o ensaio de rollback da F2b (t_aa17eb0f): com F1+F2+F2b aplicadas, usa as RPCs novas como o
-- servidor (service_role): 1 vínculo ATIVO com prova pendente (o rollback tem de encerrá-lo e revogar a sessão
-- Auth dele), 1 vínculo com prova consumida (ended), 1 reserva cancelada (failed; a sessão emitida fica para o
-- logout do servidor) e 1 reserva pending sem sid. Mais um login normal independente do mesmo corretor do
-- vínculo ativo, que o rollback NÃO pode tocar. Registra em ecv_pop o estado final esperado de cada linha e
-- de cada sessão Auth. Fixtures fictícias da montagem da F1. Sem saída.
DO $$
DECLARE x jsonb; s1 uuid; s2 uuid; s3 uuid; s4 uuid;
BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
    (md5('ecv-pop-1')::uuid, pg_temp.u('cor_g'), now(), now()),
    (md5('ecv-pop-1n')::uuid, pg_temp.u('cor_g'), now(), now()),   -- login normal independente do mesmo alvo
    (md5('ecv-pop-2')::uuid, pg_temp.u('cor_t'), now(), now()),
    (md5('ecv-pop-3')::uuid, pg_temp.u('sub_g'), now(), now());
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('role', 'service_role', true);
  x := public.impersonation_reservar(pg_temp.u('ges'), pg_temp.u('cor_g'));  s1 := (x ->> 'sessao_id')::uuid;
  x := public.impersonation_vincular(s1, md5('ecv-pop-1')::uuid, pg_temp.u('cor_g'), sha256('\x01'::bytea));
  IF x ->> 'motivo' <> 'ok' THEN RAISE EXCEPTION 'populacao: vinculo 1'; END IF;
  x := public.impersonation_reservar(pg_temp.u('tl'), pg_temp.u('cor_t'));   s2 := (x ->> 'sessao_id')::uuid;
  x := public.impersonation_vincular(s2, md5('ecv-pop-2')::uuid, pg_temp.u('cor_t'), sha256('\x02'::bytea));
  IF x ->> 'motivo' <> 'ok' THEN RAISE EXCEPTION 'populacao: vinculo 2'; END IF;
  x := public.impersonation_retorno_consumir(s2, sha256('\x02'::bytea));
  IF x ->> 'motivo' <> 'ok' THEN RAISE EXCEPTION 'populacao: retorno 2'; END IF;
  x := public.impersonation_reservar(pg_temp.u('tl2'), pg_temp.u('sub_g'));  s3 := (x ->> 'sessao_id')::uuid;
  x := public.impersonation_cancelar_reserva(s3, pg_temp.u('tl2'));
  IF x ->> 'motivo' <> 'ok' THEN RAISE EXCEPTION 'populacao: cancelar 3'; END IF;
  x := public.impersonation_reservar(pg_temp.u('tl2'), pg_temp.u('cor_o'));  s4 := (x ->> 'sessao_id')::uuid;
  IF s4 IS NULL THEN RAISE EXCEPTION 'populacao: reserva 4'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
  IF (SELECT count(*) FROM public.operational_impersonation_retorno) <> 2 THEN
    RAISE EXCEPTION 'populacao: provas';
  END IF;
  IF (SELECT status FROM public.operational_impersonation_sessions WHERE id = s1) <> 'active' THEN
    RAISE EXCEPTION 'populacao: vinculo 1 ativo';
  END IF;
  -- Estado final esperado DEPOIS do rollback (linha e status; sessão Auth e se ela deve continuar existindo).
  INSERT INTO ecv_pop (sessao_id, status_final, auth_id, auth_existe) VALUES
    (s1, 'ended', md5('ecv-pop-1')::uuid, false),    -- vínculo ativo: encerrado e revogado pelo rollback
    (s2, 'ended', md5('ecv-pop-2')::uuid, false),    -- já devolvido antes (consumo apagou a sessão)
    (s3, 'failed', md5('ecv-pop-3')::uuid, true),    -- reserva cancelada: a sessão emitida não é do banco
    (s4, 'pending', NULL, NULL),                     -- reserva sem sid: o cron da F1 vence
    (NULL, NULL, md5('ecv-pop-1n')::uuid, true);     -- login normal independente do alvo do vínculo ativo
END $$;
