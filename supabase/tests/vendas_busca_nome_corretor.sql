-- Suíte da migration 20270328120000 (busca de Vendas pelo nome do corretor, t_aef944a2). Só banco descartável
-- ou homologação, numa transação desfeita (run-vendas-busca-nome-corretor.sh exige TOTAL=n/n e zero FALHA).
-- Dados sintéticos: os nomes de perfis QA são trocados por "Bvtk …" e as vendas são cópias sintéticas, tudo
-- desfeito no ROLLBACK. A saída tem só códigos e contagens (nenhum nome, telefone ou texto livre).
-- Fase 1 (bvt_fase = antes): monta o cenário e grava o resultado das RPCs ANTIGAS.
-- Fase 2 (depois, após a migration): grava o resultado das RPCs NOVAS e confere.
-- Fase 3 (rollback, após o rollback): confere md5 e a função apagada, e imprime.

\if :{?bvt_fase}
\else
  \echo 'defina bvt_fase'
  \quit
\endif

SELECT :'bvt_fase' = 'antes' AS bvt_antes, :'bvt_fase' = 'depois' AS bvt_depois, :'bvt_fase' = 'rollback' AS bvt_rb \gset

\if :bvt_antes
CREATE SCHEMA bvt;
CREATE TABLE bvt.results (n serial, label text, ok boolean);
CREATE FUNCTION bvt.check(label text, ok boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO bvt.results(label, ok) VALUES (label, coalesce(ok, false)) $$;

-- Usuários QA da homologação. Org A = Agência A (fictícia); org B = agência B.
CREATE TABLE bvt.u (k text PRIMARY KEY, id uuid, org uuid, nome text, chama boolean);
INSERT INTO bvt.u VALUES
  ('a1',  '10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'Bvtk Alfa',    true),
  ('a2',  '23232bf3-3c8f-4417-a0e7-e21963ddad7f', '00000000-0000-4000-8000-000000000001', 'Bvtk Bravo',   true),
  ('a3',  'b316b223-da46-4c2c-9952-25096d5ae5ff', '00000000-0000-4000-8000-000000000001', 'Bvtk Charlie', false), -- desligado
  ('ges', 'cab7391a-463f-4d97-b99b-ced6e4696796', '00000000-0000-4000-8000-000000000001', 'Bvtq Gestor',  true),
  ('tl',  '5745cbff-22b6-4a28-a515-dd6706504b8b', '00000000-0000-4000-8000-000000000001', 'Bvtq Lider',   true),
  ('adm', '7dd997f7-2021-43ea-af9c-e758b826fcfd', '00000000-0000-4000-8000-000000000001', 'Bvtq Admin',   true),
  ('fin', 'b5ac36b2-ed7e-4bad-8c7f-4bfbf69ad6ed', '00000000-0000-4000-8000-000000000001', 'Bvtq Fin',     true),
  ('jur', 'ba762114-6efd-4e7e-855a-15bb75a14908', '00000000-0000-4000-8000-000000000001', 'Bvtq Jur',     true),
  ('cb',  '23e65aaf-2614-463e-baec-cf562bb94244', '2a000000-0000-4000-8000-0000000000b0', 'Bvtk Bravo',   true), -- mesmo nome de a2, outra org
  ('ab',  'b3144521-7e3b-4f48-a1e0-29d90fd3f536', '2a000000-0000-4000-8000-0000000000b0', 'Bvtk Echo',    true);
DO $$ BEGIN
  IF (SELECT count(*) FROM bvt.u u JOIN public.organization_members m
        ON m.user_id = u.id AND m.organization_id = u.org AND m.ativo) <> 10 THEN
    RAISE EXCEPTION 'cenario: usuarios QA ausentes';
  END IF;
END $$;

SET LOCAL session_replication_role = replica;  -- trocas sintéticas sem gatilhos (desfeitas no ROLLBACK)
UPDATE public.profiles p SET nome = u.nome FROM bvt.u u WHERE p.id = u.id;
UPDATE public.profiles SET ativo = false WHERE id = (SELECT id FROM bvt.u WHERE k = 'a3');
INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT id, 'juridico'::public.app_role, org FROM bvt.u WHERE k = 'jur'
  AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = bvt.u.id AND r.role = 'juridico');
-- Equipes sintéticas: o gestor lidera a1 e o team leader lidera a2 (desfeitas no ROLLBACK).
DELETE FROM public.team_members WHERE membro_id IN (SELECT id FROM bvt.u WHERE k IN ('a1', 'a2'));
WITH t AS (
  INSERT INTO public.teams (lider_id, nome, organization_id)
  SELECT u.id, 'BVT ' || u.k, u.org FROM bvt.u u WHERE u.k IN ('ges', 'tl') RETURNING id, lider_id, organization_id)
INSERT INTO public.team_members (team_id, membro_id, tipo, organization_id)
  SELECT t.id, CASE WHEN t.lider_id = bvt_l.ges THEN bvt_l.a1 ELSE bvt_l.a2 END, 'corretor', t.organization_id
  FROM t, (SELECT (SELECT id FROM bvt.u WHERE k='ges') ges, (SELECT id FROM bvt.u WHERE k='a1') a1,
                  (SELECT id FROM bvt.u WHERE k='a2') a2) bvt_l;
SET LOCAL session_replication_role = origin;

-- Vendas sintéticas montadas do zero: só as colunas obrigatórias + corretores, código e valor. Nenhum campo
-- é copiado de venda existente (sem endereço, cliente ou texto livre).
CREATE TABLE bvt.v (k text PRIMARY KEY, sid uuid, valor numeric);
CREATE FUNCTION bvt.venda(_k text, _org uuid, _st text, _cid uuid, _capt uuid, _vend uuid, _valor numeric)
RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE sid uuid := gen_random_uuid(); BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.sales (id, organization_id, status, corretor_id, corretor_captador_id, corretor_vendedor_id,
                            imovel_id, valor_negociado)
  VALUES (sid, _org, _st::public.sale_status, _cid, _capt, _vend, 'BVT-' || _k, _valor);
  SET LOCAL session_replication_role = origin;
  INSERT INTO bvt.v VALUES (_k, sid, _valor);
  RETURN sid; END $$;
CREATE FUNCTION bvt.extra(_k text, _papel text, _uid uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.sale_commission_extras (sale_id, organization_id, papel, user_id, origem)
    SELECT v.sid, s.organization_id, _papel, _uid, 'imobiliaria'
    FROM bvt.v v JOIN public.sales s ON s.id = v.sid WHERE v.k = _k;
  SET LOCAL session_replication_role = origin; END $$;
CREATE FUNCTION bvt.uid(_k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM bvt.u WHERE k = _k $$;

DO $$ DECLARE oa uuid := '00000000-0000-4000-8000-000000000001'; ob uuid := '2a000000-0000-4000-8000-0000000000b0'; BEGIN
  PERFORM bvt.venda('V1',  oa, 'rascunho', bvt.uid('a1'), bvt.uid('a1'), NULL, 100000);          -- só a1
  PERFORM bvt.venda('V2',  oa, 'rascunho', bvt.uid('a1'), bvt.uid('a1'), NULL, 200000);          -- a1 + extra vendedor a2
  PERFORM bvt.extra('V2', 'corretor_vendedor', bvt.uid('a2'));
  PERFORM bvt.venda('V2B', oa, 'rascunho', bvt.uid('a1'), bvt.uid('a2'), bvt.uid('a1'), 300000); -- colega a2 captador
  PERFORM bvt.venda('V3',  oa, 'rascunho', bvt.uid('a2'), NULL, NULL, 400000);                   -- só corretor_id a2
  PERFORM bvt.venda('V4',  oa, 'rascunho', bvt.uid('a2'), bvt.uid('a2'), NULL, 500000);          -- de a2, a1 não vê
  PERFORM bvt.venda('V6',  oa, 'rascunho', bvt.uid('a1'), bvt.uid('a3'), bvt.uid('a1'), 600000); -- captador desligado
  PERFORM bvt.venda('V7',  oa, 'rascunho', bvt.uid('a2'), bvt.uid('a1'), NULL, 700000);          -- corretor_id a2 NÃO conta
  PERFORM bvt.venda('V8',  oa, 'rascunho', bvt.uid('a1'), NULL, NULL, 800000);                   -- só extra captador a2
  PERFORM bvt.extra('V8', 'corretor_captador', bvt.uid('a2'));
  PERFORM bvt.venda('V9',  oa, 'enviada_revisao', bvt.uid('a1'), bvt.uid('a1'), NULL, 900000);   -- etapa do gestor
  PERFORM bvt.venda('V10', oa, 'enviada_juridico', bvt.uid('a2'), bvt.uid('a2'), NULL, 1000000); -- etapa do jurídico
  PERFORM bvt.venda('V11', oa, 'ocorrencia_analise_financeiro', bvt.uid('a2'), bvt.uid('a2'), NULL, 1100000); -- etapa do financeiro
  PERFORM bvt.venda('V5',  ob, 'rascunho', bvt.uid('cb'), bvt.uid('cb'), NULL, 50000);           -- org B
END $$;

-- Chama a RPC como o usuário (JWT simulado + papel authenticated).
CREATE FUNCTION bvt.rpc_como(_k text, _rpc text, _q text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid := bvt.uid(_k); j jsonb; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF _rpc = 'fila' THEN j := public.list_vendas_comerciais_paginadas_fila(0, 50, _q => _q);
  ELSE j := public.list_vendas_comerciais_paginadas(0, 50, _q => _q); END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN j;
END $$;
CREATE FUNCTION bvt.d1_como(_k text, _q text) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE u uuid := bvt.uid(_k); r uuid[]; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  EXECUTE 'SELECT public.vendas_busca_corretor_ids($1)' INTO r USING _q;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN r;
END $$;
CREATE FUNCTION bvt.ids(j jsonb) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg((r->>'id')::uuid ORDER BY (r->>'id')::uuid), '{}') FROM jsonb_array_elements(j->'rows') r $$;
CREATE FUNCTION bvt.sint(j jsonb) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(v.k ORDER BY v.k), '{}') FROM bvt.v v WHERE v.sid = ANY(bvt.ids(j)) $$;

-- Buscas: neutras (resultado tem de ser idêntico antes/depois) e por nome.
CREATE TABLE bvt.q (q text, tipo text);
INSERT INTO bvt.q VALUES (NULL, 'neutra'), ('', 'neutra'), ('   ', 'neutra'), ('BVT-V1', 'neutra'),
  ('B', 'neutra'), ('BVT-', 'neutra'),
  ('Bravo', 'nome'), ('bvtk', 'nome'), ('Charlie', 'nome'), ('rav', 'nome'), ('BRAVO', 'nome'),
  ('Echo', 'nome'), ('Alfa', 'nome');
CREATE TABLE bvt.res (fase text, k text, rpc text, q text, j jsonb);
INSERT INTO bvt.res SELECT 'antes', u.k, r.rpc, q.q, bvt.rpc_como(u.k, r.rpc, q.q)
  FROM bvt.u u CROSS JOIN (VALUES ('lista'), ('fila')) r(rpc) CROSS JOIN bvt.q q WHERE u.chama;

-- Atributos das RPCs antes (comparados depois).
CREATE TABLE bvt.attr AS
  SELECT p.proname, p.prosecdef, p.proconfig, p.proacl::text AS acl, pg_get_userbyid(p.proowner) AS dono,
         p.provolatile, md5(pg_get_functiondef(p.oid)) AS md5
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('list_vendas_comerciais_paginadas', 'list_vendas_comerciais_paginadas_fila');
SELECT bvt.check('n1_antes_lista_adm_nome_0',
  (SELECT cardinality(bvt.sint(j)) = 0 FROM bvt.res WHERE fase='antes' AND k='adm' AND rpc='lista' AND q='Bravo'));
SELECT bvt.check('n1_antes_fila_a1_nome_0',
  (SELECT cardinality(bvt.sint(j)) = 0 FROM bvt.res WHERE fase='antes' AND k='a1' AND rpc='fila' AND q='Bravo'));
\endif

\if :bvt_depois
INSERT INTO bvt.res SELECT 'depois', u.k, r.rpc, q.q, bvt.rpc_como(u.k, r.rpc, q.q)
  FROM bvt.u u CROSS JOIN (VALUES ('lista'), ('fila')) r(rpc) CROSS JOIN bvt.q q WHERE u.chama;

-- Oráculo independente: vendas que o usuário já via sem busca e cujo conjunto public.sale_corretores tem
-- algum perfil da org do usuário com o nome buscado (2+ caracteres).
CREATE FUNCTION bvt.regra(_k text, _q text) RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(s.id), '{}') FROM public.sales s
  WHERE length(trim(_q)) >= 2 AND EXISTS (
    SELECT 1 FROM public.sale_corretores(s.id) c(uid)
    JOIN public.profiles p ON p.id = c.uid
    WHERE p.organization_id = (SELECT org FROM bvt.u WHERE k = _k)
      AND p.nome ILIKE '%' || trim(_q) || '%') $$;
CREATE FUNCTION bvt.r(_fase text, _k text, _rpc text, _q text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT j FROM bvt.res WHERE fase = _fase AND k = _k AND rpc = _rpc AND q IS NOT DISTINCT FROM _q $$;
CREATE FUNCTION bvt.uniao(a uuid[], b uuid[]) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}') FROM unnest(a || b) x $$;
CREATE FUNCTION bvt.inter(a uuid[], b uuid[]) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}') FROM unnest(a) x WHERE x = ANY(b) $$;
-- total_valor reconciliado com as linhas devolvidas (todas cabem em 1 página): soma sem canceladas/arquivadas.
CREATE FUNCTION bvt.valor_ok(j jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT (j->>'total_valor')::numeric = coalesce(sum(coalesce((r->>'valor_negociado')::numeric, 0))
           FILTER (WHERE r->>'status' NOT IN ('cancelada', 'arquivada')), 0)
  FROM jsonb_array_elements(j->'rows') r $$;
-- total_valor das vendas sintéticas pelos códigos (valor gravado na montagem, não lido da RPC).
CREATE FUNCTION bvt.valor_de(_ks text[]) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(valor), 0) FROM bvt.v WHERE k = ANY(_ks) $$;
-- Chama a RPC como anon (papel do PostgREST sem login) e devolve só o SQLSTATE.
CREATE FUNCTION bvt.anon_rpc(_rpc text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE st text := 'executou'; BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    EXECUTE 'SET LOCAL ROLE anon';
    IF _rpc = 'fila' THEN PERFORM public.list_vendas_comerciais_paginadas_fila(0, 50, _q => 'Bravo');
    ELSE PERFORM public.list_vendas_comerciais_paginadas(0, 50, _q => 'Bravo'); END IF;
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  RETURN st;
END $$;

DO $$ DECLARE c record; n_dif int; n_tot int; n_ok int; BEGIN
  FOR c IN SELECT u.k, r.rpc FROM bvt.u u CROSS JOIN (VALUES ('lista'), ('fila')) r(rpc) WHERE u.chama ORDER BY 1, 2 LOOP
    -- (e) buscas neutras (vazia, espaços, código, endereço, 1 caractere): jsonb idêntico ao de antes.
    SELECT count(*) FILTER (WHERE bvt.r('antes', c.k, c.rpc, q.q) IS DISTINCT FROM bvt.r('depois', c.k, c.rpc, q.q)), count(*)
      INTO n_dif, n_tot FROM bvt.q q WHERE q.tipo = 'neutra';
    PERFORM bvt.check(format('e_neutras_iguais:%s:%s:dif=%s/%s', c.k, c.rpc, n_dif, n_tot), n_dif = 0 AND n_tot = 6);
    -- (a)(b)(c)(d) por nome: depois = antes ∪ (visível sem busca ∩ regra de sale_corretores); total coerente.
    SELECT count(*) FILTER (WHERE
             bvt.ids(bvt.r('depois', c.k, c.rpc, q.q)) =
               bvt.uniao(bvt.ids(bvt.r('antes', c.k, c.rpc, q.q)),
                         bvt.inter(bvt.ids(bvt.r('antes', c.k, c.rpc, NULL)), bvt.regra(c.k, q.q)))
             AND (bvt.r('depois', c.k, c.rpc, q.q)->>'total_count')::int = jsonb_array_length(bvt.r('depois', c.k, c.rpc, q.q)->'rows')
             AND bvt.valor_ok(bvt.r('depois', c.k, c.rpc, q.q))
             AND (bvt.r('antes', c.k, c.rpc, NULL)->>'total_count')::int < 50), count(*)
      INTO n_ok, n_tot FROM bvt.q q WHERE q.tipo = 'nome';
    PERFORM bvt.check(format('oraculo_nome:%s:%s:ok=%s/%s', c.k, c.rpc, n_ok, n_tot), n_ok = n_tot AND n_tot = 7);
  END LOOP;
  -- (f) mesma regra nas duas RPCs: fila(q) = lista(q) ∩ fila sem busca.
  FOR c IN SELECT u.k FROM bvt.u u WHERE u.chama ORDER BY 1 LOOP
    SELECT count(*) FILTER (WHERE bvt.ids(bvt.r('depois', c.k, 'fila', q.q)) =
             bvt.inter(bvt.ids(bvt.r('depois', c.k, 'lista', q.q)), bvt.ids(bvt.r('depois', c.k, 'fila', NULL)))), count(*)
      INTO n_ok, n_tot FROM bvt.q q WHERE q.tipo = 'nome';
    PERFORM bvt.check(format('f_fila_igual_lista:%s:ok=%s/%s', c.k, n_ok, n_tot), n_ok = n_tot AND n_tot = 7);
  END LOOP;
END $$;

-- Casos fixos (códigos das vendas sintéticas; nenhum nome impresso).
SELECT bvt.check('a_a1_nome_colega_acha_V2_V8_extra_V2B_captador:' || array_to_string(bvt.sint(bvt.r('depois','a1','lista','Bravo')), ','),
  bvt.sint(bvt.r('depois','a1','lista','Bravo')) = ARRAY['V2','V2B','V8']);
SELECT bvt.check('b_a1_nome_colega_sem_V4_invisivel_nem_V7_corretor_id',
  NOT (bvt.sint(bvt.r('depois','a1','lista','Bravo')) && ARRAY['V4','V7'])
  AND NOT ('V4' = ANY(bvt.sint(bvt.r('antes','a1','lista',NULL)))));
SELECT bvt.check('a_a1_desligado_acha_V6', 'V6' = ANY(bvt.sint(bvt.r('depois','a1','lista','Charlie'))));
SELECT bvt.check('a_a1_proprio_nome:' || array_to_string(bvt.sint(bvt.r('depois','a1','lista','Alfa')), ','),
  bvt.sint(bvt.r('depois','a1','lista','Alfa')) @> ARRAY['V1','V2','V2B','V6','V7']
  AND NOT ('V8' = ANY(bvt.sint(bvt.r('depois','a1','lista','Alfa')))));
SELECT bvt.check('a_a1_caixa_e_parcial_iguais',
  bvt.sint(bvt.r('depois','a1','lista','BRAVO')) = bvt.sint(bvt.r('depois','a1','lista','Bravo'))
  AND bvt.sint(bvt.r('depois','a1','lista','rav')) = bvt.sint(bvt.r('depois','a1','lista','Bravo')));
SELECT bvt.check('f_a1_lista_fila_mesmo_total:' || (bvt.r('depois','a1','lista','Charlie')->>'total_count') || '=' || (bvt.r('depois','a1','fila','Charlie')->>'total_count'),
  (bvt.r('depois','a1','lista','Charlie')->>'total_count') = (bvt.r('depois','a1','fila','Charlie')->>'total_count')
  AND (bvt.r('depois','a1','fila','Charlie')->>'total_count')::int >= 1);
SELECT bvt.check('d_adm_acha_11_da_org:' || cardinality(bvt.sint(bvt.r('depois','adm','lista','bvtk'))),
  bvt.sint(bvt.r('depois','adm','lista','bvtk')) = ARRAY['V1','V10','V11','V2','V2B','V3','V4','V6','V7','V8','V9']);
-- total_valor dos resultados por nome = soma dos valores sintéticos gravados na montagem.
SELECT bvt.check('tv_a1_lista_nome_colega:' || (bvt.r('depois','a1','lista','Bravo')->>'total_valor'),
  (bvt.r('depois','a1','lista','Bravo')->>'total_valor')::numeric = bvt.valor_de(ARRAY['V2','V2B','V8']));
SELECT bvt.check('tv_adm_lista_nome_org:' || (bvt.r('depois','adm','lista','bvtk')->>'total_valor'),
  (bvt.r('depois','adm','lista','bvtk')->>'total_valor')::numeric
    = bvt.valor_de(ARRAY['V1','V10','V11','V2','V2B','V3','V4','V6','V7','V8','V9']));
SELECT bvt.check('tv_fin_fila_nome:' || (bvt.r('depois','fin','fila','Bravo')->>'total_valor'),
  (bvt.r('depois','fin','fila','Bravo')->>'total_valor')::numeric = bvt.valor_de(ARRAY['V11']));
SELECT bvt.check(format('d_%s_acha_todas_que_via:%s/%s', k,
    cardinality(bvt.sint(bvt.r('depois',k,'lista','bvtk'))), cardinality(bvt.sint(bvt.r('antes',k,'lista',NULL)))),
  bvt.sint(bvt.r('depois',k,'lista','bvtk')) = bvt.sint(bvt.r('antes',k,'lista',NULL))
  AND cardinality(bvt.sint(bvt.r('antes',k,'lista',NULL))) >= mn)
  FROM (VALUES ('ges', 5), ('tl', 5), ('fin', 10), ('jur', 1)) t(k, mn);
SELECT bvt.check('d_ges_equipe_nome_colega_fora_da_equipe:' || array_to_string(bvt.sint(bvt.r('depois','ges','lista','Bravo')), ','),
  bvt.sint(bvt.r('depois','ges','lista','Bravo')) = ARRAY['V2','V2B','V8']
  AND NOT (bvt.sint(bvt.r('depois','ges','lista','Bravo')) && ARRAY['V3','V4','V7','V10']));
SELECT bvt.check('d_ges_fila_acha_V9_da_etapa:' || array_to_string(bvt.sint(bvt.r('depois','ges','fila','Alfa')), ','),
  bvt.sint(bvt.r('depois','ges','fila','Alfa')) = ARRAY['V9']);
SELECT bvt.check('d_jur_fila_so_etapa_juridica:' || array_to_string(bvt.sint(bvt.r('depois','jur','fila','Bravo')), ','),
  bvt.sint(bvt.r('depois','jur','fila','Bravo')) = ARRAY['V10']);
-- Financeiro na fila: positivo exato na etapa dele (V11) e negativo nas outras etapas (rascunho, gestor, jurídico).
SELECT bvt.check('d_fin_fila_acha_V11_da_etapa:' || array_to_string(bvt.sint(bvt.r('depois','fin','fila','Bravo')), ','),
  bvt.sint(bvt.r('depois','fin','fila','Bravo')) = ARRAY['V11']
  AND bvt.sint(bvt.r('depois','fin','fila','bvtk')) = ARRAY['V11']);
SELECT bvt.check('d_fin_fila_nada_fora_da_etapa:' || cardinality(bvt.sint(bvt.r('depois','fin','fila','bvtk'))),
  NOT (bvt.sint(bvt.r('depois','fin','fila','bvtk')) && ARRAY['V1','V2','V2B','V3','V4','V6','V7','V8','V9','V10'])
  AND NOT (bvt.sint(bvt.r('depois','fin','fila','Alfa')) && ARRAY['V1','V2','V2B','V6','V7','V8','V9']));
-- Jurídico na fila: não recebe a venda da etapa do financeiro.
SELECT bvt.check('d_jur_fila_sem_etapa_financeiro',
  NOT ('V11' = ANY(bvt.sint(bvt.r('depois','jur','fila','Bravo')))));
-- Sem login (anon): as duas RPCs recusam com 42501 e não têm EXECUTE para anon nem PUBLIC.
SELECT bvt.check('anon_recusado:' || r || ':' || bvt.anon_rpc(r), bvt.anon_rpc(r) = '42501')
  FROM (VALUES ('lista'), ('fila')) t(r);
SELECT bvt.check('anon_sem_execute:' || p.proname,
  NOT has_function_privilege('anon', p.oid, 'EXECUTE')
  AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('list_vendas_comerciais_paginadas', 'list_vendas_comerciais_paginadas_fila');
SELECT bvt.check('c_org_a_nome_de_outra_org_0',
  cardinality(bvt.sint(bvt.r('depois','adm','lista','Echo'))) = 0 AND cardinality(bvt.d1_como('adm','Echo')) = 0
  AND cardinality(bvt.sint(bvt.r('depois','a1','lista','Echo'))) = 0);
SELECT bvt.check('c_cb_nome_igual_so_V5:' || array_to_string(bvt.sint(bvt.r('depois','cb','lista','Bravo')), ','),
  bvt.sint(bvt.r('depois','cb','lista','Bravo')) = ARRAY['V5']);
SELECT bvt.check('c_ab_nome_org_a_0', cardinality(bvt.sint(bvt.r('depois','ab','lista','Alfa'))) = 0
  AND cardinality(bvt.d1_como('ab','Alfa')) = 0);
SELECT bvt.check('c_d1_adm_sem_id_outra_org', bvt.d1_como('adm','Bravo') = ARRAY[bvt.uid('a2')]);
SELECT bvt.check('c_d1_cb_so_proprio_org', bvt.d1_como('cb','Bravo') = ARRAY[bvt.uid('cb')]);

-- Função D1: atributos, permissões e bordas.
SELECT bvt.check('d1_atributos',
  (SELECT pg_get_userbyid(proowner) = 'postgres' AND prosecdef AND provolatile = 's'
     AND proconfig = ARRAY['search_path=public'] AND prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
     AND prorettype = 'uuid[]'::regtype
   FROM pg_proc WHERE oid = 'public.vendas_busca_corretor_ids(text)'::regprocedure));
SELECT bvt.check('d1_permissoes',
  NOT has_function_privilege('anon', 'public.vendas_busca_corretor_ids(text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.vendas_busca_corretor_ids(text)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                  WHERE p.oid = 'public.vendas_busca_corretor_ids(text)'::regprocedure AND a.grantee = 0)
  AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                  WHERE p.oid = 'public.vendas_busca_corretor_ids(text)'::regprocedure
                    AND a.grantee = (SELECT oid FROM pg_roles WHERE rolname = 'mt_1b_definer')));
DO $$ DECLARE st text := 'nenhum'; BEGIN
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.vendas_busca_corretor_ids('Bravo');
    st := 'executou';
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  RESET ROLE;
  PERFORM bvt.check('d1_anon_recusado:' || st, st = '42501');
END $$;
DO $$ DECLARE r uuid[]; BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE authenticated;
  r := public.vendas_busca_corretor_ids('Bravo');
  RESET ROLE;
  PERFORM bvt.check('d1_sem_usuario_vazio:' || cardinality(r), r = '{}');
END $$;
SELECT bvt.check('d1_bordas_vazio_espacos_nulo_1letra',
  bvt.d1_como('adm', '') = '{}' AND bvt.d1_como('adm', '   ') = '{}' AND bvt.d1_como('adm', NULL) = '{}'
  AND bvt.d1_como('adm', 'B') = '{}' AND bvt.d1_como('adm', ' B ') = '{}');
SELECT bvt.check('d1_2letras_acha:' || cardinality(bvt.d1_como('adm', 'Bv')), cardinality(bvt.d1_como('adm', 'Bv')) = 8);

-- RPCs: atributos e colunas devolvidas iguais aos de antes.
SELECT bvt.check('rpc_atributos_iguais:' || p.proname,
  a.prosecdef = p.prosecdef AND NOT p.prosecdef AND a.proconfig = p.proconfig AND a.acl = p.proacl::text
  AND a.dono = pg_get_userbyid(p.proowner) AND a.provolatile = p.provolatile AND a.md5 <> md5(pg_get_functiondef(p.oid)))
  FROM pg_proc p JOIN bvt.attr a ON a.proname = p.proname WHERE p.pronamespace = 'public'::regnamespace;
SELECT bvt.check('rpc_mesmas_chaves_rows',
  (SELECT bool_and(
     (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(bvt.r('antes',k,rpc,NULL)->'rows'->0) x) =
     (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(bvt.r('depois',k,rpc,NULL)->'rows'->0) x))
   FROM (VALUES ('adm','lista'), ('a1','fila')) t(k, rpc)));

-- A função D1 roda 1 vez por consulta (não por venda): versão instrumentada com contador, trocada dentro de
-- um subbloco que termina em erro proposital (a troca é desfeita; os números ficam em variáveis locais).
DO $$ DECLARE n_l text := '-'; n_f text := '-'; t_l int := -1; t_f int := -1; BEGIN
  BEGIN
    EXECUTE $f$CREATE OR REPLACE FUNCTION public.vendas_busca_corretor_ids(_q text) RETURNS uuid[]
      LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $b$ BEGIN
        PERFORM set_config('bvt.n', (coalesce(nullif(current_setting('bvt.n', true), ''), '0')::int + 1)::text, false);
        RETURN '{}'::uuid[]; END $b$ $f$;
    PERFORM set_config('bvt.n', '0', false);
    t_l := jsonb_array_length(bvt.rpc_como('adm', 'lista', 'zzqq')->'rows');
    n_l := current_setting('bvt.n');
    PERFORM set_config('bvt.n', '0', false);
    t_f := jsonb_array_length(bvt.rpc_como('a1', 'fila', 'zzqq')->'rows');
    n_f := current_setting('bvt.n');
    RAISE EXCEPTION USING ERRCODE = 'P0998';
  EXCEPTION WHEN SQLSTATE 'P0998' THEN NULL;
  END;
  PERFORM bvt.check(format('uma_vez_lista:chamadas=%s:vendas_org=%s', n_l,
     (SELECT count(*) FROM public.sales WHERE organization_id = '00000000-0000-4000-8000-000000000001')), n_l = '1' AND t_l = 0);
  PERFORM bvt.check(format('uma_vez_fila:chamadas=%s', n_f), n_f = '1' AND t_f = 0);
  PERFORM bvt.check('uma_vez_troca_desfeita', (SELECT prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
     FROM pg_proc WHERE oid = 'public.vendas_busca_corretor_ids(text)'::regprocedure));
END $$;
\endif

\if :bvt_rb
SELECT bvt.check('g_rollback_md5_igual_antes:' || p.proname, a.md5 = md5(pg_get_functiondef(p.oid))
    AND a.acl = p.proacl::text AND a.proconfig = p.proconfig AND a.prosecdef = p.prosecdef)
  FROM pg_proc p JOIN bvt.attr a ON a.proname = p.proname WHERE p.pronamespace = 'public'::regnamespace;
SELECT bvt.check('g_rollback_md5_producao',
  (SELECT string_agg(md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('list_vendas_comerciais_paginadas', 'list_vendas_comerciais_paginadas_fila'))
  = '51041bf6a4588a0d7b2466cea9adf97c,9ef963e4d859b3f5775363484fb7ef64');
SELECT bvt.check('g_rollback_d1_apagada',
  NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'vendas_busca_corretor_ids'));
SELECT bvt.check('g_rollback_lista_volta_igual',
  bvt.ids(bvt.rpc_como('adm', 'lista', 'Bravo')) = bvt.ids(bvt.r('antes', 'adm', 'lista', 'Bravo'))
  AND bvt.ids(bvt.rpc_como('a1', 'fila', NULL)) = bvt.ids(bvt.r('antes', 'a1', 'fila', NULL)));

-- Relatório no protocolo do kit: "ok <nome>" / "FALHA <nome>" e "TOTAL=N ok=N falhas=0".
SELECT 'FALHA ' || label FROM bvt.results WHERE NOT ok ORDER BY n;
SELECT 'ok ' || label FROM bvt.results WHERE ok ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok)
FROM bvt.results;
\endif
