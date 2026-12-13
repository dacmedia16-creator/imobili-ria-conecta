-- Ensaio com dado real da trava do checklist (cartão t_9e3e573d, SPEC t_10b53014 §6 F1). SÓ contagens.
-- Entra DEPOIS do CORPO da migration (sem BEGIN;/COMMIT;), dentro de BEGIN … ROLLBACK aberto por quem chama
-- (checklist_trava_copia_ensaio.sh na cópia descartável do backup). Nunca imprime linha, nome, telefone, código ou id:
-- só "dado_real <chave>=<número|sim|nao|n=..|e=..>".
-- Cada tentativa roda num subbloco desfeito (pg_temp.tenta), como service_role numa sessão "authenticator" (a sessão
-- do PostgREST; não é exceção de manutenção). Exige superusuário (SET SESSION AUTHORIZATION) — só na cópia.
-- Código livre aqui pode não ter vínculo. O roteiro separado exige rascunho vinculado e login não isento.
CREATE FUNCTION pg_temp.tenta(_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _n bigint := -1;
BEGIN
  BEGIN
    SET LOCAL SESSION AUTHORIZATION authenticator;
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    PERFORM set_config('role', 'service_role', true);
    EXECUTE _sql;
    GET DIAGNOSTICS _n = ROW_COUNT;
    RAISE EXCEPTION 'desfaz' USING ERRCODE = 'P0099';
  EXCEPTION WHEN others THEN
    RESET ROLE; RESET SESSION AUTHORIZATION;
    PERFORM set_config('request.jwt.claims', '', true);
    IF SQLSTATE = 'P0099' THEN RETURN 'n=' || _n; END IF;
    RETURN 'e=' || SQLSTATE;
  END;
END $$;

CREATE TEMP TABLE m AS
  SELECT d.id, d.organization_id AS org, d.listing_code AS code, d.action_id, a.list,
         public.owner_feedback_checklist_travado(d.organization_id, d.listing_code) AS travado
    FROM public.owner_feedback_action_done d JOIN public.owner_feedback_actions a ON a.id = d.action_id;
CREATE TEMP TABLE antes AS SELECT count(*) AS n,
  md5(coalesce(string_agg(id::text || action_id::text || done_at::text, ',' ORDER BY id), '')) AS h
  FROM public.owner_feedback_action_done;

-- Alvos (escolhidos aqui, nunca exibidos): 1 marcação de checklist travada e 1 livre; e, para cada código, uma ação
-- de checklist ATIVA da mesma imobiliária ainda não marcada nesse código (para a tentativa de inserir).
-- Prefere um código que ainda tenha ação livre (senão a inserção fica "pulado").
CREATE TEMP TABLE cand AS
  SELECT m.*, (SELECT a.id FROM public.owner_feedback_actions a
                WHERE a.organization_id = m.org AND a.list = 'checklist' AND a.active
                  AND NOT EXISTS (SELECT 1 FROM public.owner_feedback_action_done d
                                   WHERE d.organization_id = m.org AND d.listing_code = m.code AND d.action_id = a.id)
                ORDER BY a.id LIMIT 1) AS acao_livre
    FROM m WHERE m.list = 'checklist';
CREATE TEMP TABLE alvo AS
  SELECT k.tipo, x.id, x.org, x.code, x.acao_livre
    FROM (VALUES ('travado', true), ('livre', false)) k(tipo, trav)
    CROSS JOIN LATERAL (SELECT * FROM cand WHERE cand.travado = k.trav
                         ORDER BY cand.acao_livre IS NULL, cand.id LIMIT 1) x;

SELECT 'dado_real marcas_total=' || (SELECT n FROM antes);
SELECT 'dado_real marcas_checklist=' || count(*) FILTER (WHERE list = 'checklist')
    || ' marcas_checklist_travadas=' || count(*) FILTER (WHERE list = 'checklist' AND travado)
    || ' marcas_marketing_em_codigo_travado=' || count(*) FILTER (WHERE list = 'marketing' AND travado) FROM m;
SELECT 'dado_real codigos_com_checklist=' || count(DISTINCT (org, code)) FILTER (WHERE list = 'checklist')
    || ' codigos_travados=' || count(DISTINCT (org, code)) FILTER (WHERE list = 'checklist' AND travado) FROM m;
SELECT 'dado_real alvo_' || tipo || '=' || CASE WHEN acao_livre IS NULL THEN 'sem_acao_livre' ELSE 'sim' END
  FROM alvo ORDER BY tipo;

-- Tentativas (service_role): apagar e inserir no código travado (esperado e=42501) e no livre (esperado n=1).
SELECT 'dado_real ' || tipo || '_apagar=' ||
       pg_temp.tenta(format('DELETE FROM public.owner_feedback_action_done WHERE id = %L', id))
  FROM alvo ORDER BY tipo;
SELECT 'dado_real ' || tipo || '_inserir=' ||
       CASE WHEN acao_livre IS NULL THEN 'pulado' ELSE
         pg_temp.tenta(format('INSERT INTO public.owner_feedback_action_done (organization_id, listing_code, action_id, done_by) VALUES (%L, %L, %L, NULL)',
                              org, code, acao_livre)) END
  FROM alvo ORDER BY tipo;

SELECT 'dado_real marcas_iguais_na_transacao=' ||
       CASE WHEN (SELECT count(*) FROM public.owner_feedback_action_done) = (SELECT n FROM antes)
             AND (SELECT md5(coalesce(string_agg(id::text || action_id::text || done_at::text, ',' ORDER BY id), ''))
                    FROM public.owner_feedback_action_done) = (SELECT h FROM antes) THEN 'sim' ELSE 'nao' END;
