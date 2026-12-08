-- Dados 100% fictícios da suíte run-captacao-assinado-papel.sh (B1, cartão t_2f8dfddf). Gerado de
-- captacao_fim_aprovacao_base.sql (mesmas pessoas e helpers) SEM as captações-alvo da migração do PR3b: a produção já
-- tem a restrição exclusive_captures_aprovada_signed_on_check. Roda como postgres dentro da transação DESFEITA.
--   A: AA admin · GA gestor (equipe de CA) · GX gestor de OUTRA equipe (lidera CX) · CA e CX corretores
--   B: BA admin · CB corretor
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE _hoje AS SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d;
INSERT INTO _ids VALUES
  ('A', 'a3b00000-0000-4000-8000-0000000000a0'), ('B', 'b3c00000-0000-4000-8000-0000000000b0'),
  ('AA', 'a3b00000-0000-4000-8000-000000000001'), ('GA', 'a3b00000-0000-4000-8000-000000000002'),
  ('GX', 'a3b00000-0000-4000-8000-000000000003'), ('CA', 'a3b00000-0000-4000-8000-000000000004'),
  ('CX', 'a3b00000-0000-4000-8000-000000000005'),
  ('BA', 'b3c00000-0000-4000-8000-000000000001'), ('CB', 'b3c00000-0000-4000-8000-000000000002'),
  ('TA', 'a3b00000-0000-4000-8000-0000000000f1'), ('TX', 'a3b00000-0000-4000-8000-0000000000f2'),
  ('UA', 'a3b00000-0000-4000-8000-0000000000e1'), ('UB', 'b3c00000-0000-4000-8000-0000000000e1'),
  -- Rodada 2: co-líder da equipe de CA (TA), para o destino do aviso do papel.
  ('CL', 'a3b00000-0000-4000-8000-000000000006');
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.cap(_nome text) RETURNS uuid LANGUAGE sql AS $$ SELECT md5('pr3b-captacao-' || _nome)::uuid $$;
CREATE FUNCTION pg_temp.h(_n int) RETURNS date LANGUAGE sql AS $$ SELECT d - _n FROM _hoje $$;
-- meio-dia de São Paulo de um dia (timestamptz)
CREATE FUNCTION pg_temp.sp(_d date) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT (_d::timestamp + time '12:00') AT TIME ZONE 'America/Sao_Paulo' $$;
CREATE FUNCTION pg_temp.org_de(_cap uuid) RETURNS uuid LANGUAGE sql AS $$
  SELECT organization_id FROM public.exclusive_captures WHERE id = _cap $$;
-- Caminho de PDF no formato do webhook/anexo (org/captação/<36>.pdf) + objeto no Storage com mimetype PDF.
CREATE FUNCTION pg_temp.pdf(_cap uuid, _n int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.org_de(_cap) || '/' || _cap || '/' || lpad(_n::text, 8, '0') || '-0000-4000-8000-000000000000.pdf' $$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
    (A, 'teste-fim-aprovacao-a', 'Imobiliaria Ficticia Pr3b A', 'ativa', NULL, '#112233', '#445566'),
    (B, 'teste-fim-aprovacao-b', 'Imobiliaria Ficticia Pr3b B', 'ativa', NULL, '#112233', '#445566');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(ARRAY['AA','GA','GX','CA','CX','BA','CB']) k;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'fim-aprovacao-' || lower(k) || '@exemplo.test', true,
         CASE WHEN k IN ('BA','CB') THEN B ELSE A END
    FROM unnest(ARRAY['AA','GA','GX','CA','CX','BA','CB']) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('BA','CB') THEN B ELSE A END, pg_temp.id(k), true
    FROM unnest(ARRAY['AA','GA','GX','CA','CX','BA','CB']) k;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] IN ('BA','CB') THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','GA:gestor','GX:gestor','CA:corretor',
      'CX:corretor','BA:admin','CB:corretor']) r) s;
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('GA'), 'Equipe Ficticia A', A),
    (pg_temp.id('TX'), pg_temp.id('GX'), 'Equipe Ficticia X', A);
  INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
    (pg_temp.id('CA'), pg_temp.id('TA'), A), (pg_temp.id('CX'), pg_temp.id('TX'), A);
  -- Rodada 2: CL = team_leader co-líder da equipe TA (avisado quando a captação de CA é aprovada no papel).
  INSERT INTO auth.users (id) VALUES (pg_temp.id('CL'));
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
    VALUES (pg_temp.id('CL'), 'Pessoa Ficticia CL', 'fim-aprovacao-cl@exemplo.test', true, A);
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (A, pg_temp.id('CL'), true);
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (pg_temp.id('CL'), 'team_leader', A);
  INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES (pg_temp.id('TA'), pg_temp.id('CL'), A);
  -- Fotos ligadas só na A (para contar vouchers da migração); B sem fotos. Sem Plano de Marketing obrigatório.
  INSERT INTO public.organization_modules (organization_id, module, enabled)
  SELECT o, md, true FROM unnest(ARRAY[A, B]) o, unnest(ARRAY['captacao_exclusiva']) md
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'vouchers_fotos', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.clicksign_org_settings (organization_id, enabled, sale_enabled, test_mode, access_token_secret_id)
  VALUES (A, true, false, false, gen_random_uuid()), (B, true, false, false, gen_random_uuid());
  INSERT INTO public.exclusive_units (id, organization_id, nome, creci, razao_social, endereco, cidade, estado, cnpj, nome_comercial)
  VALUES (pg_temp.id('UA'), A, 'Unidade Ficticia A', 'J-0001', 'Ficticia A Ltda', 'Rua Ficticia, 1', 'Cidade Ficticia', 'SP', '00000000000191', 'Ficticia A'),
         (pg_temp.id('UB'), B, 'Unidade Ficticia B', 'J-0002', 'Ficticia B Ltda', 'Rua Ficticia, 2', 'Cidade Ficticia', 'SP', '00000000000191', 'Ficticia B');
END $$;
SET LOCAL session_replication_role = origin;

-- Carga sem gatilhos: captação, documento e histórico com datas escolhidas.
CREATE FUNCTION pg_temp.nova(_nome text, _org text, _captor text, _status text, _manual boolean, _signed date,
    _form jsonb DEFAULT '{}'::jsonb, _arquivada boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql AS $c$
DECLARE _id uuid := pg_temp.cap(_nome);
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, unit_id, status, form_data, broker_name,
      broker_cpf, broker_creci, organization_id, manual, signed_on, archived_at, created_at, created_on_sp, updated_at)
  VALUES (_id, pg_temp.id(_captor), pg_temp.id(_captor), 'remax-padrao', pg_temp.id('U' || _org), _status,
    jsonb_build_object('imovel', jsonb_build_object('endereco', 'Rua Ficticia Pr3b ' || _nome, 'bairro', 'Bairro Ficticio'))
      || _form,
    'Corretor Ficticio', '11144477735', 'CRECI 1', pg_temp.id(_org), _manual, _signed,
    CASE WHEN _arquivada THEN now() END, pg_temp.sp(pg_temp.h(90)), pg_temp.h(90), pg_temp.sp(pg_temp.h(1)));
  SET LOCAL session_replication_role = origin;
  RETURN _id;
END $c$;
CREATE FUNCTION pg_temp.doc(_nome text, _kind text, _dia date) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _id uuid := pg_temp.cap(_nome);
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.exclusive_documents (id, capture_id, kind, owner_index, storage_path, file_name, uploaded_by,
      created_at, organization_id)
  SELECT gen_random_uuid(), _id, _kind, 0, pg_temp.org_de(_id) || '/' || _id || '/' || _kind || '.pdf', _kind || '.pdf',
    c.captor_id, pg_temp.sp(_dia), c.organization_id FROM public.exclusive_captures c WHERE c.id = _id;
  SET LOCAL session_replication_role = origin;
END $c$;
CREATE FUNCTION pg_temp.hist(_nome text, _acao text, _detalhe text, _dia date) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _id uuid := pg_temp.cap(_nome);
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail, created_at, organization_id)
  SELECT _id, c.captor_id, _acao, _detalhe, pg_temp.sp(_dia), c.organization_id
    FROM public.exclusive_captures c WHERE c.id = _id;
  SET LOCAL session_replication_role = origin;
END $c$;

-- Foto (md5) das captações de B que NÃO são alvo: têm de ficar idênticas depois da migração.
CREATE FUNCTION pg_temp.foto_b() RETURNS text LANGUAGE sql AS $c$
  SELECT md5(string_agg(c.id || c.status || coalesce(c.signed_on::text, '-') || c.updated_at::text, ',' ORDER BY c.id))
    FROM public.exclusive_captures c WHERE c.id IN (pg_temp.cap('RB'), pg_temp.cap('AB'), pg_temp.cap('EB'), pg_temp.cap('WB2')) $c$;
-- Erro de um comando como postgres (NULL = deu certo).
CREATE FUNCTION pg_temp.erro_sql(_sql text) RETURNS text LANGUAGE plpgsql AS $c$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLERRM; END $c$;
-- Fotografia do "antes" da migração (chamada pelo runner logo antes da migration, depois da fase "antes").
CREATE FUNCTION pg_temp.fotografa() RETURNS void LANGUAGE plpgsql AS $c$
BEGIN
  DROP TABLE IF EXISTS _foto_b, _antes, _vouch_antes;
  CREATE TEMP TABLE _foto_b AS SELECT pg_temp.foto_b() AS h;
  CREATE TEMP TABLE _antes AS SELECT
    (SELECT count(*) FROM public.exclusive_captures WHERE organization_id = pg_temp.id('A') AND status = 'aprovada') AS aprov_a,
    (SELECT count(*) FROM public.notifications) AS notif,
    (SELECT count(*) FROM public.clicksign_whatsapp_fila) AS fila,
    (SELECT count(*) FROM public.photo_vouchers WHERE organization_id = pg_temp.id('B')) AS vouch_b;
  CREATE TEMP TABLE _vouch_antes AS SELECT id FROM public.photo_vouchers;
END $c$;

-- Helpers: chamar SQL como uma pessoa (role authenticated + claims). Devolve NULL se deu certo ou a mensagem do erro.
CREATE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true); END $c$;
CREATE FUNCTION pg_temp.faz(_k text, _sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  PERFORM pg_temp.como(pg_temp.id(_k));
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE _sql;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := coalesce(nullif(SQLERRM, ''), SQLSTATE);
  END;
  RESET ROLE;
  PERFORM pg_temp.como(NULL);
  RETURN _r;
END $c$;
-- O webhook da Clicksign: document_closed -> clicksign_attach_signed(envelope, caminho, nome) como service_role.
CREATE FUNCTION pg_temp.webhook(_cap uuid) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text; _env uuid := (SELECT id FROM public.clicksign_envelopes WHERE capture_id = _cap);
  _p text := pg_temp.pdf(_cap, 1);
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    SET LOCAL ROLE service_role;
    _r := public.clicksign_attach_signed(_env, _p, 'contrato-assinado-clicksign.pdf');
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := 'ERRO: ' || SQLERRM;
  END;
  RESET ROLE;
  RETURN _r;
END $c$;
CREATE FUNCTION pg_temp.st(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT status || '|' || coalesce(signed_on::text, '-') FROM public.exclusive_captures WHERE id = pg_temp.cap(_nome) $c$;
CREATE FUNCTION pg_temp.nh(_nome text, _acao text) RETURNS bigint LANGUAGE sql AS $c$
  SELECT count(*) FROM public.exclusive_history WHERE capture_id = pg_temp.cap(_nome) AND action = _acao $c$;
CREATE FUNCTION pg_temp.nd(_nome text, _kind text) RETURNS bigint LANGUAGE sql AS $c$
  SELECT count(*) FROM public.exclusive_documents WHERE capture_id = pg_temp.cap(_nome) AND kind = _kind $c$;
GRANT SELECT ON _ids, _hoje TO authenticated, service_role;
-- Rodada 2: a reserva do envelope como a edge clicksign-send faz (INSERT 'sending' como service_role). NULL = aceita.
CREATE FUNCTION pg_temp.reserva(_cap uuid) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    SET LOCAL ROLE service_role;
    INSERT INTO public.clicksign_envelopes (organization_id, capture_id, source_document_id, status, is_test, signers, created_by)
    SELECT c.organization_id, c.id, d.id, 'sending', false, '[]'::jsonb, pg_temp.id('GA')
      FROM public.exclusive_captures c JOIN public.exclusive_documents d ON d.capture_id = c.id AND d.kind = 'gerado'
     WHERE c.id = _cap;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE || ' ' || SQLERRM;
  END;
  RESET ROLE;
  RETURN _r;
END $c$;
-- Fila do aviso do papel por captação: 'pessoa:evento' ordenado, ou o erro (fase antes: a coluna nem existe).
CREATE FUNCTION pg_temp.fila(_nome text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  EXECUTE 'SELECT coalesce(string_agg(k.k || '':'' || f.evento, '','' ORDER BY k.k), ''-'')
    FROM public.clicksign_whatsapp_fila f JOIN _ids k ON k.v = f.user_id WHERE f.capture_id = $1' INTO _r USING pg_temp.cap(_nome);
  RETURN _r;
EXCEPTION WHEN OTHERS THEN RETURN 'erro';
END $c$;
CREATE FUNCTION pg_temp.sino(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT coalesce(string_agg(k.k, ',' ORDER BY k.k), '-') FROM public.notifications n JOIN _ids k ON k.v = n.user_id
   WHERE n.exclusive_capture_id = pg_temp.cap(_nome) AND n.tipo = 'captacao_aprovada_papel' $c$;
INSERT INTO _t (nome, ok, info) SELECT 'controle: base ficticia sem captacoes (2 organizacoes, 8 pessoas)',
  count(*) = 0, count(*)::text
  FROM public.exclusive_captures WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
