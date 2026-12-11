-- t_508dca89: mede o GET-equivalente (SELECT * FROM lead_mensagens WHERE conversa_id = X ORDER BY created_at)
-- como TL e gestor. 5 execuções por caso; imprime só mediana em ms, linhas visíveis e chamadas de lead_ia_pode_ver.
-- Estouro de :limite = cancelado (57014): registra "estourou" e não repete o caso. Variáveis: :rotulo, :limite.
SET track_functions = 'all';
CREATE OR REPLACE FUNCTION pg_temp.medir(_uid uuid, _conv uuid, _lim text, OUT ms text, OUT linhas bigint, OUT chamadas bigint)
LANGUAGE plpgsql AS $$
DECLARE t0 timestamptz; v numeric[] := '{}'; c0 bigint; c1 bigint; i int;
BEGIN
  FOR i IN 1..5 LOOP
    SELECT coalesce(sum(calls),0) INTO c0 FROM pg_stat_xact_user_functions WHERE funcname = 'lead_ia_pode_ver';
    BEGIN
      PERFORM set_config('mt.ctx', '', true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
      PERFORM set_config('statement_timeout', _lim, true);
      SET LOCAL ROLE authenticated;
      t0 := clock_timestamp();
      EXECUTE 'SELECT count(*) FROM (SELECT * FROM public.lead_mensagens WHERE conversa_id = $1 ORDER BY created_at) x' INTO linhas USING _conv;
      v := v || (extract(epoch FROM clock_timestamp() - t0) * 1000)::numeric;
      RESET ROLE;
      PERFORM set_config('statement_timeout', '0', true);
    EXCEPTION WHEN query_canceled THEN
      RESET ROLE;
      PERFORM set_config('statement_timeout', '0', true);
      ms := 'estourou_' || _lim; linhas := NULL; chamadas := NULL;
      RETURN;
    END;
    SELECT coalesce(sum(calls),0) INTO c1 FROM pg_stat_xact_user_functions WHERE funcname = 'lead_ia_pode_ver';
    chamadas := c1 - c0;
  END LOOP;
  SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x)::numeric, 1)::text INTO ms FROM unnest(v) x;
END $$;
BEGIN;
SELECT :'rotulo' || ' ' || p.papel || ' conversa=' || q.qual || ' mediana_ms=' || r.ms || ' linhas=' || coalesce(r.linhas::text, '-')
       || ' chamadas_pode_ver_ultima_exec=' || coalesce(r.chamadas::text, '-')
FROM (VALUES ('tl'), ('gestor')) p(papel)
CROSS JOIN (VALUES ('do_tl'), ('maior')) q(qual)
CROSS JOIN LATERAL pg_temp.medir((SELECT uid FROM public._t508_sel WHERE papel = p.papel),
   (SELECT conversa FROM public._t508_sel WHERE papel = CASE q.qual WHEN 'do_tl' THEN 'tl' ELSE 'maior' END), :'limite') r
ORDER BY 1;
ROLLBACK;
