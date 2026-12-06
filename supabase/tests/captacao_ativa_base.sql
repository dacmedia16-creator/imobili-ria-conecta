-- Dados 100% fictícios da suíte run-captacao-ativa.sh (PR2b, t_c20f3723). Duas imobiliárias novas (A e B), ids
-- inventados. Roda como postgres dentro da transação DESFEITA do runner (gatilhos desligados só na carga).
-- Pré-requisito: a tabela _fx (fixtures de src/lib/captacao-ativa.fixtures.json, as MESMAS do vitest).
--   A: AA admin · GA gestor (não lidera CA) · CA corretor (captador das 24 fixtures) · OA outro corretor · LA só-Locação
--   B: BA admin · CB corretor (B recebe as MESMAS 24 fixtures só durante o teste de isolamento)
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE _hoje AS SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d;
INSERT INTO _ids VALUES
  ('A', 'a2b00000-0000-4000-8000-0000000000a0'), ('B', 'b2b00000-0000-4000-8000-0000000000b0'),
  ('AA', 'a2b00000-0000-4000-8000-000000000001'), ('GA', 'a2b00000-0000-4000-8000-000000000002'),
  ('CA', 'a2b00000-0000-4000-8000-000000000003'), ('LA', 'a2b00000-0000-4000-8000-000000000004'),
  ('OA', 'a2b00000-0000-4000-8000-000000000005'),
  ('BA', 'b2b00000-0000-4000-8000-000000000001'), ('CB', 'b2b00000-0000-4000-8000-000000000002');
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = _k $$;
-- id fictício e estável da captação de uma fixture numa org ('A' ou 'B')
CREATE FUNCTION pg_temp.cap(_org text, _nome text) RETURNS uuid LANGUAGE sql AS $$
  SELECT md5('pr2b-captacao-' || _org || '-' || _nome)::uuid $$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-captacao-ativa-a', 'Imobiliaria Ficticia Captacao A', 'ativa'),
    (B, 'teste-captacao-ativa-b', 'Imobiliaria Ficticia Captacao B', 'ativa');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(ARRAY['AA','GA','CA','OA','LA','BA','CB']) k;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'captacao-' || lower(k) || '@exemplo.test', true,
         CASE WHEN k IN ('BA','CB') THEN B ELSE A END
    FROM unnest(ARRAY['AA','GA','CA','OA','LA','BA','CB']) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('BA','CB') THEN B ELSE A END, pg_temp.id(k), true
    FROM unnest(ARRAY['AA','GA','CA','OA','LA','BA','CB']) k;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] IN ('BA','CB') THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','GA:gestor','CA:corretor','OA:corretor','LA:locacao',
      'BA:admin','CB:corretor']) r) s;
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
    (A, 'captacao_exclusiva', true), (B, 'captacao_exclusiva', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
END $$;
SET LOCAL session_replication_role = origin;

-- Carrega as 24 fixtures numa org (captações do corretor da org + vendas ligadas). Gatilhos desligados.
CREATE FUNCTION pg_temp.carga(_org text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE o uuid := pg_temp.id(_org); cor uuid := pg_temp.id(CASE WHEN _org = 'A' THEN 'CA' ELSE 'CB' END);
        h date := (SELECT d FROM _hoje); f record; s text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR f IN SELECT * FROM _fx ORDER BY n LOOP
    INSERT INTO public.exclusive_captures (id, organization_id, captor_id, created_by, template, status, form_data,
      signed_on, archived_at, discarded_at, finalizada_at, broker_name)
    VALUES (pg_temp.cap(_org, f.nome), o, cor, cor, 'campolim', f.status,
      jsonb_build_object('imovel', jsonb_build_object('endereco', 'Rua Ficticia Pr2b ' || f.n || ', ' || (100 + f.n),
                                                      'bairro', 'Bairro Ficticio', 'municipio', 'Cidade Ficticia'),
                         'condicoes', CASE WHEN f.prazo IS NULL THEN '{}'::jsonb
                                           ELSE jsonb_build_object('prazo_dias_numero', f.prazo) END),
      CASE WHEN f.signed IS NULL THEN NULL ELSE h + f.signed END,
      CASE WHEN f.arquivada OR f.finalizada THEN now() END, CASE WHEN f.descartada THEN now() END,
      CASE WHEN f.finalizada THEN now() END, 'Corretor Ficticio');
    FOREACH s IN ARRAY f.vendas LOOP
      INSERT INTO public.sales (organization_id, corretor_id, status, exclusive_capture_id)
      VALUES (o, cor, s::public.sale_status, pg_temp.cap(_org, f.nome));
    END LOOP;
  END LOOP;
  SET LOCAL session_replication_role = origin;
END $c$;
-- Apaga as captações e vendas de uma org (para o teste de isolamento repetir igual nas duas fases).
CREATE FUNCTION pg_temp.apaga(_org text) RETURNS void LANGUAGE plpgsql AS $c$
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.sales WHERE organization_id = pg_temp.id(_org);
  DELETE FROM public.exclusive_captures WHERE organization_id = pg_temp.id(_org);
  SET LOCAL session_replication_role = origin;
END $c$;
SELECT pg_temp.carga('A');

-- Helpers: chamar SQL como uma pessoa (role authenticated + claims) e devolver jsonb; erro vira {"erro": SQLSTATE}.
CREATE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true); END $c$;
CREATE FUNCTION pg_temp.rpc(_k text, _sql text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  PERFORM pg_temp.como(pg_temp.id(_k)); SET LOCAL ROLE authenticated;
  BEGIN EXECUTE _sql INTO _r; EXCEPTION WHEN OTHERS THEN _r := jsonb_build_object('erro', SQLSTATE); END;
  RESET ROLE; RETURN _r; END $c$;
CREATE FUNCTION pg_temp.rpc_anon(_sql text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb; BEGIN
  PERFORM pg_temp.como(NULL); SET LOCAL ROLE anon;
  BEGIN EXECUTE _sql INTO _r; EXCEPTION WHEN OTHERS THEN _r := jsonb_build_object('erro', SQLSTATE); END;
  RESET ROLE; RETURN _r; END $c$;

-- Os 5 pontos, vistos por um admin (_k) da própria org:
--  estoque = metas_imobiliaria_estoque().exclusivas_ativas (Metas, só admin)
--  mapa    = linhas de mapa_captacoes_v2()
--  visita  = candidatas a ligar visita NOVA (visita_captacoes_lista(org), chamada pelo serviço da Visita Prova)
--  cartao  = cartão "Ativas (valendo)": o que o navegador lê (exclusive_captures pela RLS + exclusive_situacao_venda_lista)
--            passado pela regra do espelho TS (captacaoVisivel + captacaoAtiva, mesmos testes de captacao-ativa.ts)
--  vigor   = "Em vigor" + "Vence em até 30 dias" do painel (applyFilters tira só arquivadas; depois captacaoAtiva)
CREATE FUNCTION pg_temp.pontos(_k text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE o uuid := (SELECT p.organization_id FROM public.profiles p WHERE p.id = pg_temp.id(_k)); _v jsonb;
        _browser text := $q$
  SELECT to_jsonb(count(*)) FROM public.exclusive_captures c
   WHERE %s AND c.status = 'aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL AND c.finalizada_at IS NULL
     AND c.id NOT IN (SELECT l.capture_id FROM public.exclusive_situacao_venda_lista() l WHERE l.situacao = 'vendida')
     AND NOT (c.signed_on IS NOT NULL AND coalesce(c.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^[0-9]{1,4}$'
              AND c.signed_on + (c.form_data->'condicoes'->>'prazo_dias_numero')::int < %L::date)$q$;
BEGIN
  SELECT jsonb_array_length(public.visita_captacoes_lista(o)) INTO _v;
  RETURN jsonb_build_object(
    'estoque', pg_temp.rpc(_k, 'SELECT public.metas_imobiliaria_estoque()->''exclusivas_ativas'''),
    'mapa', pg_temp.rpc(_k, 'SELECT to_jsonb(count(DISTINCT id)) FROM public.mapa_captacoes_v2()'),
    'visita', _v,
    'cartao', pg_temp.rpc(_k, format(_browser, 'true', (SELECT d FROM _hoje))),
    'vigor', pg_temp.rpc(_k, format(_browser, 'c.archived_at IS NULL', (SELECT d FROM _hoje))));
END $c$;
-- Os 3 pontos que o PR muda no banco (estoque, mapa, visita) são iguais a _n?
CREATE FUNCTION pg_temp.tres(_p jsonb, _n int) RETURNS boolean LANGUAGE sql AS $c$
  SELECT (_p->>'estoque') = _n::text AND (_p->>'mapa') = _n::text AND (_p->>'visita') = _n::text $c$;
CREATE FUNCTION pg_temp.cinco(_p jsonb, _n int) RETURNS boolean LANGUAGE sql AS $c$
  SELECT pg_temp.tres(_p, _n) AND (_p->>'cartao') = _n::text AND (_p->>'vigor') = _n::text $c$;
-- Marca/desmarca a venda assinada de uma captação de A (gatilhos desligados) e muda o signed_on (vencida).
CREATE FUNCTION pg_temp.venda(_cap uuid, _status text) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.sales WHERE exclusive_capture_id = _cap AND codigo_interno = '999999977-1';
  IF _status IS NOT NULL THEN
    INSERT INTO public.sales (organization_id, corretor_id, status, exclusive_capture_id, codigo_interno)
    SELECT c.organization_id, c.captor_id, _status::public.sale_status, c.id, '999999977-1'
      FROM public.exclusive_captures c WHERE c.id = _cap;
  END IF;
  SET LOCAL session_replication_role = origin; END $c$;
CREATE FUNCTION pg_temp.assina(_cap uuid, _signed date) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE public.exclusive_captures SET signed_on = _signed WHERE id = _cap;
  SET LOCAL session_replication_role = origin; END $c$;

INSERT INTO _t (nome, ok, info) SELECT 'controle: 24 fixtures carregadas em A (as mesmas do vitest)', count(*) = 24, count(*)::text
  FROM public.exclusive_captures WHERE organization_id = pg_temp.id('A');
INSERT INTO _t (nome, ok, info) SELECT 'controle: 11 fixtures esperadas ativas', count(*) FILTER (WHERE ativa) = 11,
  count(*) FILTER (WHERE ativa)::text FROM _fx;
