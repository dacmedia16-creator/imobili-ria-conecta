-- Dados 100% fictícios da suíte run-captacao-mes-assinatura.sh (PR3a, t_c9d3794a). Duas imobiliárias novas (A e B),
-- ids inventados. Roda como postgres dentro da transação DESFEITA do runner (gatilhos desligados só na carga).
--   A: AA admin · CA corretor (captador das 6 fixtures) · LA só-Locação
--   B: BA admin · CB corretor (B recebe as MESMAS 6 fixtures só durante o teste de isolamento)
-- Datas relativas a hoje (São Paulo): M = 1º dia do mês corrente; P = 1º dia do mês anterior.
--   X: assinada no último dia do mês anterior (M-1), aprovada no dia M  -> o caso da SPEC (30/09 x 02/10)
--   Z: assinada há 95 dias (fora da janela de 90 do farol), aprovada hoje
--   V: assinada e aprovada no mesmo dia (há 10 dias)              -> controle: igual antes e depois
--   W: aprovada SEM signed_on (aprovada há 5 dias)                -> reserva (data do 'aprovar')
--   R: assinada há 20 dias, sem evento 'aprovar' no histórico     -> controle: igual antes e depois
--   D: descartada (assinada M-1, aprovada M)                      -> não conta em lugar nenhum
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE _hoje AS SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d;
CREATE TEMP TABLE _m AS SELECT date_trunc('month', d)::date AS m, (date_trunc('month', d) - interval '1 month')::date AS p FROM _hoje;
CREATE TEMP TABLE _photo (fase text, mes date, n int);
INSERT INTO _ids VALUES
  ('A', 'a3a00000-0000-4000-8000-0000000000a0'), ('B', 'b3b00000-0000-4000-8000-0000000000b0'),
  ('AA', 'a3a00000-0000-4000-8000-000000000001'), ('CA', 'a3a00000-0000-4000-8000-000000000003'),
  ('LA', 'a3a00000-0000-4000-8000-000000000004'),
  ('BA', 'b3b00000-0000-4000-8000-000000000001'), ('CB', 'b3b00000-0000-4000-8000-000000000002');
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.cap(_org text, _nome text) RETURNS uuid LANGUAGE sql AS $$
  SELECT md5('pr3a-captacao-' || _org || '-' || _nome)::uuid $$;
-- meio-dia de São Paulo de um dia (timestamptz)
CREATE FUNCTION pg_temp.sp(_d date) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT (_d::timestamp + time '12:00') AT TIME ZONE 'America/Sao_Paulo' $$;

-- Fixtures: nome, signed_on, data do evento 'aprovar' (NULL = sem evento), descartada
CREATE TEMP TABLE _fx AS
SELECT x.* FROM _hoje h, _m m, LATERAL (VALUES
  ('X', m.m - 1, m.m, false),
  ('Z', h.d - 95, h.d, false),
  ('V', h.d - 10, h.d - 10, false),
  ('W', NULL::date, h.d - 5, false),
  ('R', h.d - 20, NULL::date, false),
  ('D', m.m - 1, m.m, true)) AS x(nome, signed_on, aprov, descartada);
-- Regra NOVA, escrita aqui sem a função (oráculo independente): data que conta = coalesce(signed_on, dia do 'aprovar').
CREATE TEMP VIEW _fx_nova AS
SELECT f.*, coalesce(f.signed_on, f.aprov) AS conta_em FROM _fx f WHERE NOT f.descartada;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-captacao-mes-a', 'Imobiliaria Ficticia Mes A', 'ativa'),
    (B, 'teste-captacao-mes-b', 'Imobiliaria Ficticia Mes B', 'ativa');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(ARRAY['AA','CA','LA','BA','CB']) k;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'captacao-mes-' || lower(k) || '@exemplo.test', true,
         CASE WHEN k IN ('BA','CB') THEN B ELSE A END
    FROM unnest(ARRAY['AA','CA','LA','BA','CB']) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('BA','CB') THEN B ELSE A END, pg_temp.id(k), true
    FROM unnest(ARRAY['AA','CA','LA','BA','CB']) k;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] IN ('BA','CB') THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','CA:corretor','LA:locacao',
      'BA:admin','CB:corretor']) r) s;
  INSERT INTO public.organization_modules (organization_id, module, enabled)
  SELECT o, md, true FROM unnest(ARRAY[A, B]) o, unnest(ARRAY['captacao_exclusiva', 'inteligencia_gestao']) md
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
END $$;
SET LOCAL session_replication_role = origin;

-- Carrega as 6 fixtures numa org (captações do corretor da org + evento 'aprovar' no histórico). Gatilhos desligados.
CREATE FUNCTION pg_temp.carga(_org text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE o uuid := pg_temp.id(_org); cor uuid := pg_temp.id(CASE WHEN _org = 'A' THEN 'CA' ELSE 'CB' END);
        adm uuid := pg_temp.id(CASE WHEN _org = 'A' THEN 'AA' ELSE 'BA' END); f record;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR f IN SELECT * FROM _fx LOOP
    INSERT INTO public.exclusive_captures (id, organization_id, captor_id, created_by, template, status, form_data,
      signed_on, discarded_at, broker_name)
    VALUES (pg_temp.cap(_org, f.nome), o, cor, cor, 'campolim', 'aprovada',
      jsonb_build_object('imovel', jsonb_build_object('endereco', 'Rua Ficticia Pr3a ' || f.nome, 'bairro', 'Bairro Ficticio',
                                                      'municipio', 'Cidade Ficticia')),
      f.signed_on, CASE WHEN f.descartada THEN now() END, 'Corretor Ficticio');
    IF f.aprov IS NOT NULL THEN
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail, created_at, organization_id)
      VALUES (pg_temp.cap(_org, f.nome), adm, 'aprovar', 'teste pr3a', pg_temp.sp(f.aprov), o);
    END IF;
  END LOOP;
  SET LOCAL session_replication_role = origin;
END $c$;
CREATE FUNCTION pg_temp.apaga(_org text) RETURNS void LANGUAGE plpgsql AS $c$
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.exclusive_history WHERE organization_id = pg_temp.id(_org);
  DELETE FROM public.exclusive_captures WHERE organization_id = pg_temp.id(_org);
  SET LOCAL session_replication_role = origin;
END $c$;
-- Muda o status de uma captação de A (gatilhos desligados): usado para tirar W do conjunto por um instante.
CREATE FUNCTION pg_temp.status(_cap uuid, _st text) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE public.exclusive_captures SET status = _st WHERE id = _cap;
  SET LOCAL session_replication_role = origin; END $c$;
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

-- As 3 telas, como cada uma lê:
--   meu_realizado(ini, fim).captacoes           (corretor _k, a própria produção)
--   metas_equipe_realizado(ini, fim).captacoes   (admin _k, lista {capture_id, user_id, aprovada_em})
--   gestao_farol_dados(ano, corretor)            (admin _k: funil90.captacoes e a lista captacoes[].signed_on)
CREATE FUNCTION pg_temp.meu(_k text, _ini date, _fim date) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT pg_temp.rpc(_k, format('SELECT to_jsonb(captacoes) FROM public.meu_realizado(%L::date, %L::date)', _ini, _fim)) $c$;
CREATE FUNCTION pg_temp.metas(_k text, _ini date, _fim date) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT pg_temp.rpc(_k, format('SELECT public.metas_equipe_realizado(%L::date, %L::date)->''captacoes''', _ini, _fim)) $c$;
CREATE FUNCTION pg_temp.farol(_k text, _corretor text) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT pg_temp.rpc(_k, format('SELECT public.gestao_farol_dados(%s, %L::uuid)->''pessoas''->0',
    extract(year FROM (SELECT d FROM _hoje))::int, pg_temp.id(_corretor))) $c$;
-- Data (aprovada_em) com que metas_equipe_realizado lista uma captação no período; NULL = não listada.
CREATE FUNCTION pg_temp.metas_data(_lista jsonb, _cap uuid) RETURNS text LANGUAGE sql AS $c$
  SELECT e->>'aprovada_em' FROM jsonb_array_elements(coalesce(_lista, '[]'::jsonb)) e WHERE (e->>'capture_id')::uuid = _cap $c$;

INSERT INTO _t (nome, ok, info) SELECT 'controle: 6 fixtures carregadas em A', count(*) = 6, count(*)::text
  FROM public.exclusive_captures WHERE organization_id = pg_temp.id('A');
INSERT INTO _t (nome, ok, info) SELECT 'controle: X assinada no mes anterior e aprovada no mes corrente',
  to_char(signed_on, 'YYYY-MM') <> to_char(aprov, 'YYYY-MM'), signed_on::text || ' / ' || aprov::text FROM _fx WHERE nome = 'X';
