-- t_508dca89 (spec t_8ba2517e §8.2–8.3): equivalência com DADO REAL numa CÓPIA DESCARTÁVEL da produção (sem rede),
-- numa ÚNICA transação DESFEITA. Nunca rodar em produção. Saída: SÓ contagens (nenhum id, nome ou telefone).
-- Rode SÓ pelo lead_mensagens_rls_copia_ensaio.sh: ele passa :mig_corpo e :rb_corpo = migration e rollback SEM as
-- linhas "BEGIN;"/"COMMIT;" (removidas e contadas pelo roteiro), para nada encerrar esta transação antes do ROLLBACK.
-- Depois do ROLLBACK, o roteiro confere em NOVA conexão que as políticas voltaram ao fingerprint inicial.
-- Pré-requisito: public._t508_sel (papel → uid), gravada por lead_mensagens_rls_copia_escolher.sql.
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
CREATE FUNCTION pg_temp.politica() RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN strpos(pg_get_expr(p.polqual, p.polrelid), 'EXISTS') > 0 THEN 'exists' ELSE 'in' END
    FROM pg_policy p WHERE p.polrelid = 'public.lead_mensagens'::regclass AND p.polname = 'lead_mensagens_read' $$;
SELECT 'politica_antes=' || pg_temp.politica();
SELECT pg_temp.gravar('antes');
\i :mig_corpo
SELECT 'politica_depois=' || pg_temp.politica();
SELECT pg_temp.gravar('depois');
\i :rb_corpo
SELECT 'politica_rollback=' || pg_temp.politica();
SELECT pg_temp.gravar('rollback');
WITH a AS (SELECT papel, id FROM vis WHERE fase = 'antes'), d AS (SELECT papel, id FROM vis WHERE fase = 'depois'),
     b AS (SELECT papel, id FROM vis WHERE fase = 'rollback'),
dif AS ((SELECT * FROM a EXCEPT SELECT * FROM d) UNION ALL (SELECT * FROM d EXCEPT SELECT * FROM a)),
difb AS ((SELECT * FROM a EXCEPT SELECT * FROM b) UNION ALL (SELECT * FROM b EXCEPT SELECT * FROM a))
SELECT 'usuarios=' || (SELECT count(DISTINCT papel) FROM vis)
    || ' conversas_verificadas=' || (SELECT count(DISTINCT m.conversa_id) FROM vis v JOIN public.lead_mensagens m ON m.id = v.id)
    || ' mensagens_verificadas=' || (SELECT count(DISTINCT id) FROM vis)
    || ' divergencias=' || (SELECT count(*) FROM dif)
    || ' divergencias_rollback=' || (SELECT count(*) FROM difb);
SELECT papel || ' visiveis_antes=' || count(*) FILTER (WHERE fase = 'antes') || ' visiveis_depois=' || count(*) FILTER (WHERE fase = 'depois')
       || ' visiveis_rollback=' || count(*) FILTER (WHERE fase = 'rollback')
  FROM vis GROUP BY papel ORDER BY papel;
ROLLBACK;
