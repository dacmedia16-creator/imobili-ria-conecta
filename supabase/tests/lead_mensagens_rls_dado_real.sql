-- t_508dca89 (spec t_8ba2517e §8.2–8.3): equivalência com DADO REAL numa CÓPIA DESCARTÁVEL da produção (sem rede),
-- numa transação DESFEITA. Nunca rodar em produção. Saída: SÓ contagens (nenhum id, nome ou telefone).
-- Pré-requisito: tabela public._t508_sel (papel → uid/conversa), escolhida por papel por medir/escolher.sql na cópia.
-- Uso: psql -v ON_ERROR_STOP=1 -v mig=<caminho da migration no contêiner> < este arquivo
BEGIN;
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE vis(papel text, fase text, id uuid);
GRANT ALL ON vis TO authenticated;
CREATE FUNCTION pg_temp.gravar(_fase text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE l record; BEGIN
  FOR l IN SELECT papel, uid FROM public._t508_sel WHERE papel IN ('admin','gestor','tl','corretor','outra_org') LOOP
    PERFORM set_config('mt.ctx', '', true);
    PERFORM set_config('mt.ctx_m', '', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', l.uid, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', l.uid::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO vis SELECT l.papel, _fase, m.id FROM public.lead_mensagens m;
    RESET ROLE;
  END LOOP; END $$;
SELECT pg_temp.gravar('antes');
\i :mig
SELECT pg_temp.gravar('depois');
WITH a AS (SELECT papel, id FROM vis WHERE fase = 'antes'), d AS (SELECT papel, id FROM vis WHERE fase = 'depois'),
dif AS ((SELECT * FROM a EXCEPT SELECT * FROM d) UNION ALL (SELECT * FROM d EXCEPT SELECT * FROM a))
SELECT 'usuarios=' || (SELECT count(DISTINCT papel) FROM vis)
    || ' conversas_verificadas=' || (SELECT count(DISTINCT m.conversa_id) FROM vis v JOIN public.lead_mensagens m ON m.id = v.id)
    || ' mensagens_verificadas=' || (SELECT count(DISTINCT id) FROM vis)
    || ' divergencias=' || (SELECT count(*) FROM dif);
SELECT papel || ' visiveis_antes=' || count(*) FILTER (WHERE fase = 'antes') || ' visiveis_depois=' || count(*) FILTER (WHERE fase = 'depois')
  FROM vis GROUP BY papel ORDER BY papel;
ROLLBACK;
