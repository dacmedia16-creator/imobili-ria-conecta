-- Item 7 da B1 (t_2f8dfddf): simulação com DADOS REAIS numa CÓPIA da produção, dentro de BEGIN…ROLLBACK (nada fica).
-- Alvo: captações normais em_assinatura, sem envelope Clicksign ativo, sem assinado válido, que entraram em assinatura
-- desde 06/12/2026 (publicação do PR3b). Para cada uma, tenta anexar como o CAPTADOR e, em outra rodada, como um GESTOR
-- que gere a captação: ANTES (funções de produção) e DEPOIS (migration). Guarda SÓ códigos (SQLSTATE) e contagens:
-- nenhuma mensagem, nome, telefone ou id sai daqui. Montado por run-captacao-assinado-papel-simulacao.sh.
CREATE TEMP TABLE _sim_alvo AS
SELECT c.id, c.organization_id, c.captor_id,
  (SELECT u.user_id FROM public.user_roles u
    WHERE u.organization_id = c.organization_id AND u.role IN ('gestor', 'team_leader') AND u.user_id <> c.captor_id
      AND public.is_lead_of(u.user_id, c.captor_id) ORDER BY u.user_id LIMIT 1) AS lider_id
FROM public.exclusive_captures c
WHERE NOT c.manual AND c.status = 'em_assinatura' AND c.archived_at IS NULL AND c.discarded_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.clicksign_envelopes e WHERE e.capture_id = c.id AND e.status IN ('sending', 'running'))
  AND NOT EXISTS (SELECT 1 FROM public.exclusive_documents g JOIN public.exclusive_documents a
      ON a.capture_id = g.capture_id AND a.kind = 'assinado' AND a.created_at >= g.created_at
      WHERE g.capture_id = c.id AND g.kind = 'gerado')
  AND (SELECT max(h.created_at) FROM public.exclusive_history h WHERE h.capture_id = c.id AND h.action = 'assinatura')
      >= timestamptz '2026-12-06 00:00:00-03';
-- erro = SQLSTATE da recusa (NULL = deu certo); montagem = erro do próprio ensaio (derruba o runner).
CREATE TEMP TABLE _sim (fase text, quem text, id uuid, erro text, montagem boolean, status_depois text, aprovar int, fila int);
GRANT SELECT ON _sim_alvo TO authenticated;
-- Faz a tentativa como _uid (role authenticated + claims + org), num SAVEPOINT desfeito; registra só código/estado.
CREATE FUNCTION pg_temp.tenta(_fase text, _quem text, _id uuid, _uid uuid, _org uuid) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _p text := _org || '/' || _id || '/' || gen_random_uuid() || '.pdf'; _e text; _m boolean := false; _st text;
  _ap int; _fi int;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'org_id', _org)::text, true);
    PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
      INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('exclusive-captures', _p, '{"mimetype":"application/pdf"}'::jsonb);
      EXECUTE 'SELECT public.exclusive_anexar_assinado_papel($1, $2, $3, $4)'
        USING _id, _p, 'contrato-assinado-papel.pdf', ((now() AT TIME ZONE 'America/Sao_Paulo')::date - 1);
    EXCEPTION WHEN others THEN _e := SQLSTATE;
    END;
    RESET ROLE;
    SELECT status INTO _st FROM public.exclusive_captures WHERE id = _id;
    SELECT count(*) INTO _ap FROM public.exclusive_history WHERE capture_id = _id AND action = 'aprovar'
      AND detail = 'Aprovada automaticamente: contrato assinado em papel anexado';
    BEGIN
      EXECUTE 'SELECT count(*) FROM public.clicksign_whatsapp_fila WHERE capture_id = $1 AND evento = ''aprovada_papel'''
        INTO _fi USING _id;
    EXCEPTION WHEN undefined_column THEN _fi := 0; -- fase antes: a fila ainda não tem a coluna
    END;
    RAISE EXCEPTION 'desfaz_tentativa';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'desfaz_tentativa' THEN _m := true; _e := coalesce(_e, SQLSTATE); END IF;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO _sim VALUES (_fase, _quem, _id, _e, _m, _st, _ap, _fi);
END $c$;
CREATE FUNCTION pg_temp.roda(_fase text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM _sim_alvo LOOP
    PERFORM pg_temp.tenta(_fase, 'captador', r.id, r.captor_id, r.organization_id);
    IF r.lider_id IS NOT NULL THEN PERFORM pg_temp.tenta(_fase, 'gestor', r.id, r.lider_id, r.organization_id); END IF;
  END LOOP;
END $c$;
SELECT pg_temp.roda('antes');
