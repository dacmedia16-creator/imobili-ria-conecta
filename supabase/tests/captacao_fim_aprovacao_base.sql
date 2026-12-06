-- Dados 100% fictícios da suíte run-captacao-fim-aprovacao.sh (PR3b, SPEC t_9394be96 item 3, cartão t_07a05e76).
-- Duas imobiliárias novas (A e B), ids inventados. Roda como postgres dentro da transação DESFEITA do runner.
--   A: AA admin · GA gestor (equipe de CA) · GX gestor de OUTRA equipe (lidera CX) · CA e CX corretores
--   B: BA admin · CB corretor
-- Captações-alvo da MIGRAÇÃO (carregadas aqui, antes da migration; datas relativas a hoje em São Paulo):
--   P1 em_assinatura, gerado (h-4) + assinado (h-3), sem signed_on        -> aprovada, signed_on = h-3 (dia do anexo)
--   P2 enviada MANUAL, assinado, data do contrato no cadastro = h-40        -> aprovada, signed_on = h-40
--   P3 em_assinatura, assinado válido, signed_on = h-7 já gravado           -> aprovada, signed_on = h-7 (mantém)
--   P4 em_assinatura, assinado ANTES do gerado (inválido)                   -> fica
--   P5 enviada sem assinado                                                 -> fica
--   D1 devolvida com assinado + histórico "Aprovada antes (assinada em h-50)" -> aprovada, signed_on = h-50
--   D2 devolvida sem assinado                                               -> fica devolvida (corretor ajusta)
--   D3 devolvida com assinado e SEM data recuperável                        -> fica devolvida (lista do admin)
--   W1 aprovada sem signed_on, 'aprovar' no histórico em h-20               -> signed_on = h-20 + histórico
--   W2 aprovada sem signed_on, sem nenhuma data                             -> fica nula (lista do admin)
--   Q1 em_assinatura com assinado válido mas ARQUIVADA                      -> fica
--   B: PB1 em_assinatura com assinado válido (alvo: vira aprovada com histórico da própria B), RB rascunho,
--      AB aprovada com data, EB enviada sem assinado, WB2 aprovada sem data -> as 4 últimas ficam idênticas.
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
  ('UA', 'a3b00000-0000-4000-8000-0000000000e1'), ('UB', 'b3c00000-0000-4000-8000-0000000000e1');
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

-- Alvos da migração (A)
SELECT pg_temp.nova('P1', 'A', 'CA', 'em_assinatura', false, NULL);
SELECT pg_temp.doc('P1', 'gerado', pg_temp.h(4)), pg_temp.doc('P1', 'assinado', pg_temp.h(3));
SELECT pg_temp.nova('P2', 'A', 'CA', 'enviada', true, NULL, jsonb_build_object('data_assinatura', pg_temp.h(40)::text));
SELECT pg_temp.doc('P2', 'assinado', pg_temp.h(39));
SELECT pg_temp.nova('P3', 'A', 'CA', 'em_assinatura', false, pg_temp.h(7));
SELECT pg_temp.doc('P3', 'gerado', pg_temp.h(9)), pg_temp.doc('P3', 'assinado', pg_temp.h(7));
SELECT pg_temp.nova('P4', 'A', 'CA', 'em_assinatura', false, NULL);
SELECT pg_temp.doc('P4', 'assinado', pg_temp.h(6)), pg_temp.doc('P4', 'gerado', pg_temp.h(5));
SELECT pg_temp.nova('P5', 'A', 'CA', 'enviada', false, NULL);
SELECT pg_temp.nova('D1', 'A', 'CA', 'devolvida', false, NULL);
SELECT pg_temp.doc('D1', 'assinado', pg_temp.h(49));
SELECT pg_temp.hist('D1', 'aprovacao_desfeita', 'Aprovada antes (assinada em ' || to_char(pg_temp.h(50), 'DD/MM/YYYY')
  || '); contrato assinado mantido como histórico', pg_temp.h(30));
SELECT pg_temp.nova('D2', 'A', 'CA', 'devolvida', false, NULL);
SELECT pg_temp.nova('D3', 'A', 'CA', 'devolvida', false, NULL);
SELECT pg_temp.doc('D3', 'assinado', pg_temp.h(12));
SELECT pg_temp.nova('W1', 'A', 'CA', 'aprovada', false, NULL);
SELECT pg_temp.hist('W1', 'aprovar', 'aprovada antes do PR3a', pg_temp.h(20));
SELECT pg_temp.nova('W2', 'A', 'CA', 'aprovada', false, NULL);
-- P6: assinado válido mas signed_on já gravado no FUTURO (dado inválido) -> não aprova, nada muda.
SELECT pg_temp.nova('P6', 'A', 'CA', 'em_assinatura', false, pg_temp.h(-5));
SELECT pg_temp.doc('P6', 'gerado', pg_temp.h(4)), pg_temp.doc('P6', 'assinado', pg_temp.h(3));
SELECT pg_temp.nova('Q1', 'A', 'CA', 'em_assinatura', false, NULL, '{}'::jsonb, true);
SELECT pg_temp.doc('Q1', 'gerado', pg_temp.h(4)), pg_temp.doc('Q1', 'assinado', pg_temp.h(3));
-- B
SELECT pg_temp.nova('PB1', 'B', 'CB', 'em_assinatura', false, NULL);
SELECT pg_temp.doc('PB1', 'gerado', pg_temp.h(4)), pg_temp.doc('PB1', 'assinado', pg_temp.h(2));
SELECT pg_temp.nova('RB', 'B', 'CB', 'rascunho', false, NULL);
SELECT pg_temp.nova('AB', 'B', 'CB', 'aprovada', false, pg_temp.h(10));
SELECT pg_temp.nova('EB', 'B', 'CB', 'enviada', false, NULL);
SELECT pg_temp.nova('WB2', 'B', 'CB', 'aprovada', false, NULL);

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
INSERT INTO _t (nome, ok, info) SELECT 'controle: 17 captacoes ficticias carregadas (12 em A, 5 em B)',
  count(*) = 17 AND count(*) FILTER (WHERE organization_id = pg_temp.id('A')) = 12, count(*)::text
  FROM public.exclusive_captures WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
