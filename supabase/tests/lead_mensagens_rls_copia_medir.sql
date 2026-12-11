-- t_508dca89: mede a CONSULTA DO APP (src/lib/leads-db.ts lerConversaIa: select id,autor,texto,status,created_at
-- from lead_mensagens where conversa_id = X order by created_at asc limit 200) como TL e como gestor.
-- 5 execuções por célula; imprime SÓ a mediana em ms, as linhas devolvidas e as chamadas de lead_ia_pode_ver.
-- Células: do_tl (conversa do membro do TL), maior (maior da org, mantida mesmo quando a RLS nega: linhas=0 é
-- esperado para quem não a vê) e maior_vis (maior conversa VISÍVEL para o papel: caso positivo, tem de ter linhas>0;
-- quem confere é o lead_mensagens_rls_copia_ensaio.sh).
-- Estouro de :limite = cancelado (57014): registra "estourou" e não repete a célula. Variáveis: :rotulo, :limite.
SET track_functions = 'all';
CREATE OR REPLACE FUNCTION pg_temp.medir(_uid uuid, _conv uuid, _lim text, OUT ms text, OUT linhas bigint, OUT chamadas bigint)
LANGUAGE plpgsql AS $$
DECLARE t0 timestamptz; v numeric[] := '{}'; c0 bigint; c1 bigint; i int;
BEGIN
  FOR i IN 1..5 LOOP
    SELECT coalesce(sum(calls),0) INTO c0 FROM pg_stat_xact_user_functions WHERE funcname = 'lead_ia_pode_ver';
    BEGIN
      PERFORM set_config('mt.ctx', '', true);
      PERFORM set_config('mt.ctx_m', '', true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
      PERFORM set_config('statement_timeout', _lim, true);
      SET LOCAL ROLE authenticated;
      t0 := clock_timestamp();
      EXECUTE 'SELECT count(*) FROM (SELECT id, autor, texto, status, created_at FROM public.lead_mensagens'
           || ' WHERE conversa_id = $1 ORDER BY created_at ASC LIMIT 200) x' INTO linhas USING _conv;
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
CROSS JOIN (VALUES ('do_tl'), ('maior'), ('maior_vis')) q(qual)
CROSS JOIN LATERAL pg_temp.medir((SELECT uid FROM public._t508_sel WHERE papel = p.papel),
   (SELECT conversa FROM public._t508_sel
     WHERE papel = CASE q.qual WHEN 'do_tl' THEN 'tl' WHEN 'maior' THEN 'maior' ELSE 'maior_vis_' || p.papel END),
   :'limite') r
ORDER BY 1;
ROLLBACK;
