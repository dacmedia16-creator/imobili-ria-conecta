-- t_508dca89: mede a CONSULTA DO APP (src/lib/leads-db.ts lerConversaIa: select id,autor,texto,status,created_at
-- from lead_mensagens where conversa_id = X order by created_at asc limit 200) como TL e como gestor.
-- Devolução 2: a consulta roda PROJETADA de fato. As linhas chegam com os 5 campos ao laço PL/pgSQL, cada uma é lida
-- inteira (rec::text, inclusive o texto) e o conteúdo é descartado sem imprimir; a contagem sai do próprio laço.
-- Antes, um count(*) por fora deixava o planejador eliminar id/autor/texto/status (EXPLAIN VERBOSE mostrava NULL).
-- Prova da projeção pelo plano: EXPLAIN (VERBOSE) da mesma consulta, como o papel, e contagem dos 5 campos na saída
-- (Output) do nó de topo -> "projecao_campos=5", exigido pelo lead_mensagens_rls_copia_ensaio.sh.
-- 5 execuções por célula; imprime SÓ a mediana em ms, as linhas devolvidas e as chamadas de lead_ia_pode_ver.
-- Células: do_tl (conversa do membro do TL), maior (maior da org, mantida mesmo quando a RLS nega: linhas=0 é
-- esperado para quem não a vê) e maior_vis (maior conversa VISÍVEL para o papel: caso positivo, tem de ter linhas>0;
-- quem confere é o lead_mensagens_rls_copia_ensaio.sh).
-- Estouro de :limite = cancelado (57014): registra "estourou" e não repete a célula. Variáveis: :rotulo, :limite.
SET track_functions = 'all';
CREATE OR REPLACE FUNCTION pg_temp.consulta_app() RETURNS text LANGUAGE sql IMMUTABLE AS $q$
  SELECT 'SELECT id, autor, texto, status, created_at FROM public.lead_mensagens'
      || ' WHERE conversa_id = $1 ORDER BY created_at ASC LIMIT 200'
$q$;
CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid, _lim text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('statement_timeout', _lim, true);
END $$;
-- Quantos dos 5 campos do app aparecem na saída (Output) do nó de topo do plano, planejado como o papel.
CREATE OR REPLACE FUNCTION pg_temp.projecao(_uid uuid, _conv uuid) RETURNS int LANGUAGE plpgsql AS $$
DECLARE p json; saida text; n int := 0; campo text;
BEGIN
  PERFORM pg_temp.como(_uid, '60s');
  SET LOCAL ROLE authenticated;
  EXECUTE 'EXPLAIN (VERBOSE, FORMAT JSON) '
       || replace(pg_temp.consulta_app(), '$1', quote_literal(_conv::text) || '::uuid') INTO p;
  RESET ROLE;
  PERFORM set_config('statement_timeout', '0', true);
  saida := (p -> 0 -> 'Plan' -> 'Output')::text;
  FOREACH campo IN ARRAY ARRAY['id', 'autor', 'texto', 'status', 'created_at'] LOOP
    IF saida ~ ('"lead_mensagens\.' || campo || '"') THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.medir(_uid uuid, _conv uuid, _lim text, OUT ms text, OUT linhas bigint, OUT chamadas bigint)
LANGUAGE plpgsql AS $$
DECLARE t0 timestamptz; v numeric[] := '{}'; c0 bigint; c1 bigint; i int; rec record; lidos bigint;
BEGIN
  FOR i IN 1..5 LOOP
    SELECT coalesce(sum(calls),0) INTO c0 FROM pg_stat_xact_user_functions WHERE funcname = 'lead_ia_pode_ver';
    BEGIN
      PERFORM pg_temp.como(_uid, _lim);
      SET LOCAL ROLE authenticated;
      linhas := 0; lidos := 0;
      t0 := clock_timestamp();
      FOR rec IN EXECUTE pg_temp.consulta_app() USING _conv LOOP
        linhas := linhas + 1;
        lidos := lidos + octet_length(rec::text);  -- lê a linha inteira (5 campos); conteúdo descartado, nunca impresso
      END LOOP;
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
WITH cel AS (
  SELECT p.papel, q.qual,
         (SELECT uid FROM public._t508_sel WHERE papel = p.papel) AS uid,
         (SELECT conversa FROM public._t508_sel
           WHERE papel = CASE q.qual WHEN 'do_tl' THEN 'tl' WHEN 'maior' THEN 'maior' ELSE 'maior_vis_' || p.papel END) AS conv
  FROM (VALUES ('tl'), ('gestor')) p(papel)
  CROSS JOIN (VALUES ('do_tl'), ('maior'), ('maior_vis')) q(qual)
)
SELECT :'rotulo' || ' ' || c.papel || ' conversa=' || c.qual || ' projecao_campos=' || pg_temp.projecao(c.uid, c.conv)
       || ' mediana_ms=' || r.ms || ' linhas=' || coalesce(r.linhas::text, '-')
       || ' chamadas_pode_ver_ultima_exec=' || coalesce(r.chamadas::text, '-')
FROM cel c
CROSS JOIN LATERAL pg_temp.medir(c.uid, c.conv, :'limite') r
ORDER BY 1;
ROLLBACK;
