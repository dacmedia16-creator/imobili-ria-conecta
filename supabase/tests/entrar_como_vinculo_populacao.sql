-- População para o ensaio de rollback da F2b (t_aa17eb0f): com F1+F2+F2b aplicadas, usa as RPCs novas como o
-- servidor (service_role): 1 vínculo ativo com prova pendente, 1 vínculo com prova consumida (ended),
-- 1 reserva cancelada (failed) e 1 reserva pending sem sid. Fixtures fictícias da montagem da F1. Sem saída.
DO $$
DECLARE x jsonb; s1 uuid; s2 uuid; s3 uuid; s4 uuid;
BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
    (md5('ecv-pop-1')::uuid, pg_temp.u('cor_g'), now(), now()),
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
  x := public.impersonation_cancelar_reserva(s3, pg_temp.u('tl2'), md5('ecv-pop-3')::uuid);
  IF x ->> 'motivo' <> 'ok' THEN RAISE EXCEPTION 'populacao: cancelar 3'; END IF;
  x := public.impersonation_reservar(pg_temp.u('tl2'), pg_temp.u('cor_o'));  s4 := (x ->> 'sessao_id')::uuid;
  IF s4 IS NULL THEN RAISE EXCEPTION 'populacao: reserva 4'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('mt.ctx', '', true);
  IF (SELECT count(*) FROM public.operational_impersonation_retorno) <> 2 THEN
    RAISE EXCEPTION 'populacao: provas';
  END IF;
  UPDATE ecv_pop_n SET n = 4, estados = ARRAY['active', 'ended', 'failed', 'pending'];
END $$;
