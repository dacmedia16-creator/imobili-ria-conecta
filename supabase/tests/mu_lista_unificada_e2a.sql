-- Suíte da E2a (t_0df6c0bd): RPC vendas_lista_unificada + papel por imobiliária em mu_orgs_visiveis + índice. Só dados fictícios
-- (@example.test), nunca imprime linha de tabela. Rodar SEMPRE pelo runner-sql.sh, arquivos NESTA ordem: mu_lista_unificada_e2a_montagem.sql,
-- migration E1a, E1b, E4a, E2a e esta suíte; total 38 (catálogo mu_lista_unificada_e2a.catalogo.txt).
-- Vendas: A1 (de P), A2/A3 (de a2), A4 (de sp), B1 (de P), B2/B3/B4 (de bcor; B2=B3 no updated_at), B5 (de Q), B6 (de sp), C1 (de ccor).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text) TO authenticated, anon;

-- Resultado completo da RPC como a pessoa; rótulos ordenados (conjunto) e na ordem devolvida.
CREATE FUNCTION pg_temp.lst(_u text, _f jsonb DEFAULT NULL, _org uuid DEFAULT NULL, _c jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u));
  v := public.vendas_lista_unificada(_c, _f, _org);
  RESET ROLE; RETURN v; END $$;
CREATE FUNCTION pg_temp.lab(_r jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(f.l ORDER BY f.l), ARRAY[]::text[]) FROM jsonb_array_elements(_r->'rows') x JOIN fx f ON f.id = (x->>'id')::uuid $$;
CREATE FUNCTION pg_temp.ord(_r jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(f.l ORDER BY x.n), ARRAY[]::text[]) FROM jsonb_array_elements(_r->'rows') WITH ORDINALITY x(v, n) JOIN fx f ON f.id = (x.v->>'id')::uuid $$;
-- Vendas da fixture que a pessoa lê DIRETO na tabela (RLS da E1b).
CREATE FUNCTION pg_temp.direto(_u text) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v text[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u));
  SELECT coalesce(array_agg(f.l ORDER BY f.l), ARRAY[]::text[]) INTO v FROM public.sales s JOIN fx f ON f.id = s.id;
  RESET ROLE; RETURN v; END $$;
CREATE FUNCTION pg_temp.orgs(_u text) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE v uuid[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u));
  v := public.mu_orgs_visiveis('vendas');
  RESET ROLE; RETURN v; END $$;
CREATE FUNCTION pg_temp.fila(_u text) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v text[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.u(_u));
  SELECT coalesce(array_agg(f.l ORDER BY f.l), ARRAY[]::text[]) INTO v
    FROM jsonb_array_elements((public.list_vendas_comerciais_paginadas_fila(0, 50))->'rows') x JOIN fx f ON f.id = (x->>'id')::uuid;
  RESET ROLE; RETURN v; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.lst(text, jsonb, uuid, jsonb), pg_temp.lab(jsonb), pg_temp.ord(jsonb), pg_temp.direto(text), pg_temp.orgs(text), pg_temp.fila(text) TO authenticated;

-- ---------- Equivalência (chave desligada): RPC = lista de hoje, por pessoa, linha a linha ----------
SELECT pg_temp.ok(
  (SELECT count(*) FROM eq_antes) = 11
  AND NOT EXISTS (SELECT 1 FROM eq_antes a WHERE pg_temp.lab(pg_temp.lst(a.k)) IS DISTINCT FROM a.l)
  AND pg_temp.lab(pg_temp.lst('P')) = ARRAY['A1'],
  'equivalência: chave desligada recebe o mesmo conjunto da lista de hoje (imobiliária da sessão)');
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM eq_antes a WHERE pg_temp.lab(pg_temp.lst(a.k, '{"so_minha_vez":true}')) IS DISTINCT FROM pg_temp.fila(a.k)),
  'equivalência: "Sua vez" desligada = fila de hoje, por pessoa');

-- ---------- Catálogo ----------
SELECT pg_temp.ok(
  (SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = 'public.vendas_lista_unificada(jsonb,jsonb,uuid)'::regprocedure)
  AND has_function_privilege('authenticated', 'public.vendas_lista_unificada(jsonb,jsonb,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.vendas_lista_unificada(jsonb,jsonb,uuid)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = 'public.vendas_lista_unificada(jsonb,jsonb,uuid)'::regprocedure AND a.grantee = 0)
  AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'sales'
                AND indexdef LIKE '%(organization_id, updated_at DESC, id)%'),
  'catálogo: SECURITY DEFINER, search_path vazio, só authenticated (anon/PUBLIC sem), índice (organization_id, updated_at DESC, id)');
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM md5_antes a JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = a.proname
               WHERE md5(p.prosrc) <> a.m)
  AND (SELECT count(*) FROM md5_antes) = 4,
  'has_role, has_any_role, mt_ctx_org e current_org_id seguem idênticas (md5 antes = depois)');

-- ---------- Liga a chave de P, Q, sp e solo (insert direto: a E2a não depende da função de ligar) ----------
INSERT INTO public.mu_lista_unificada (user_id, ligada, ligado_por) VALUES
  (pg_temp.u('P'), true, pg_temp.u('P')), (pg_temp.u('Q'), true, pg_temp.u('P')),
  (pg_temp.u('sp'), true, pg_temp.u('P')), (pg_temp.u('solo'), true, pg_temp.u('P')), (pg_temp.u('gj'), true, pg_temp.u('P')),
  (pg_temp.u('ad'), true, pg_temp.u('P')), (pg_temp.u('gm'), true, pg_temp.u('P')), (pg_temp.u('ju'), true, pg_temp.u('P')),
  (pg_temp.u('co'), true, pg_temp.u('P')), (pg_temp.u('fi'), true, pg_temp.u('P')), (pg_temp.u('ft'), true, pg_temp.u('P')),
  (pg_temp.u('lo'), true, pg_temp.u('P'));

-- ---------- Papel por imobiliária ----------
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('P')) = ARRAY['A1','B1'], 'P ligada (corretor em A e em B) vê as próprias vendas de A e de B, e só elas');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('Q')) = ARRAY['A1','A2','A3','A4','B5'],
  'Q ligada: admin em A vê tudo de A; corretor em B vê só a própria venda de B');
SELECT pg_temp.ok(NOT (pg_temp.lab(pg_temp.lst('Q')) && ARRAY['B1','B2','B3','B4','B6']),
  'Q admin em A e corretor em B NÃO vê venda alheia de B (vazamento de papel)');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('sp')) = ARRAY['A4'] AND pg_temp.lst('sp', NULL, pg_temp.o('B'))->'rows' = '[]'::jsonb,
  'sp (vínculo em B, sem papel em B) não vê nada de B, nem a própria venda B6, nem filtrando B');
SELECT pg_temp.ok(pg_temp.orgs('sp') = ARRAY[pg_temp.o('A')] AND pg_temp.orgs('P') = ARRAY[pg_temp.o('A'), pg_temp.o('B')]
  AND pg_temp.orgs('solo') = ARRAY[pg_temp.o('A')],
  'mu_orgs_visiveis: sem papel em B = só A (filtro "Imobiliária"); com papel = A e B; 1 imobiliária = só a da sessão');
SELECT pg_temp.ok(NOT ('C1' = ANY (pg_temp.lab(pg_temp.lst('P')) || pg_temp.lab(pg_temp.lst('Q')) || pg_temp.lab(pg_temp.lst('sp'))))
  AND pg_temp.lst('P', NULL, pg_temp.o('C'))->'rows' = '[]'::jsonb AND (pg_temp.lst('P', '{"contar":true}', pg_temp.o('C'))->>'total_count')::int = 0,
  'outra imobiliária C nunca, nem pedindo o filtro dela');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('P')) = pg_temp.direto('P') AND pg_temp.lab(pg_temp.lst('Q')) = pg_temp.direto('Q')
  AND pg_temp.lab(pg_temp.lst('sp')) = pg_temp.direto('sp'),
  'a RPC devolve o mesmo conjunto da leitura direta de sales pela RLS (P, Q e sp)');

-- ---------- Papel ELEVADO só em B (sessão em A, chave ligada): cada um comparado com a leitura direta de sales pela RLS da E1b ----------
-- ad = admin em B; fi = financeiro em B; gm = gestor em B (lidera lid); ju = jurídico em B; co = team_leader em B e co-líder da equipe de lc.
SELECT pg_temp.ok(
  pg_temp.lab(pg_temp.lst('ad')) = ARRAY['B1','B2','B3','B4','B5','B6','B7','BF','BFT','BL','BLC','BLO']
  AND pg_temp.lab(pg_temp.lst('ad')) = pg_temp.direto('ad')
  AND pg_temp.lab(pg_temp.lst('fi')) = pg_temp.lab(pg_temp.lst('ad')) AND pg_temp.lab(pg_temp.lst('fi')) = pg_temp.direto('fi'),
  'admin (e financeiro) só em B, sessão em A: vê TODAS as vendas de B, inclusive alheias, e nenhuma de A; igual à leitura direta');
SELECT pg_temp.ok(
  pg_temp.lab(pg_temp.lst('gm')) = ARRAY['BL'] AND pg_temp.lab(pg_temp.lst('gm')) = pg_temp.direto('gm')
  AND NOT ('B2' = ANY (pg_temp.lab(pg_temp.lst('gm')))),
  'gestor só em B: vê a venda do liderado em B (BL) e NÃO a de quem não é liderado (B2); igual à leitura direta');
SELECT pg_temp.ok(
  pg_temp.lab(pg_temp.lst('ju')) = ARRAY['B7','BF'] AND pg_temp.lab(pg_temp.lst('ju')) = pg_temp.direto('ju')
  AND NOT ('B2' = ANY (pg_temp.lab(pg_temp.lst('ju')))),
  'jurídico só em B: vê venda de B em status jurídico (B7, BF) e NÃO rascunho alheio (B2); igual à leitura direta');
SELECT pg_temp.ok(
  pg_temp.lab(pg_temp.lst('co')) = ARRAY['BLC'] AND pg_temp.lab(pg_temp.lst('co')) = pg_temp.direto('co'),
  'co-líder em B: vê a venda do líder principal (BLC, regra sales_co_leader_principal_read) e nada mais; igual à leitura direta');
SELECT pg_temp.ok(
  pg_temp.lab(pg_temp.lst('gm', '{"so_minha_vez":true}')) = ARRAY['BL']
  AND pg_temp.lab(pg_temp.lst('fi', '{"so_minha_vez":true}')) = ARRAY['BF']
  AND pg_temp.lab(pg_temp.lst('ju', '{"so_minha_vez":true}')) = ARRAY['B7']
  AND pg_temp.lab(pg_temp.lst('ad', '{"so_minha_vez":true}')) = ARRAY[]::text[],
  '"Sua vez" fora da sessão: gestor de B (BL em revisão), financeiro de B (BF em análise), jurídico de B (B7); admin sem vez');
SELECT pg_temp.ok(
  pg_temp.lst('ft')->'rows' = '[]'::jsonb AND pg_temp.direto('ft') = ARRAY[]::text[]
  AND pg_temp.lst('lo')->'rows' = '[]'::jsonb AND pg_temp.direto('lo') = ARRAY[]::text[]
  AND pg_temp.lst('ft', NULL, pg_temp.o('B'))->'rows' = '[]'::jsonb AND pg_temp.lst('lo', NULL, pg_temp.o('B'))->'rows' = '[]'::jsonb,
  'só fotógrafo / só locação com venda própria em B: RPC vazia, igual à leitura direta (restritivas zz_fotografo_fora / zz_locacao_fora)');

-- ---------- Sem login e anon ----------
DO $$ BEGIN PERFORM pg_temp.as_anon(); END $$;
SELECT pg_temp.ok(pg_temp.err('SELECT public.vendas_lista_unificada()') = '42501', 'anon: sem permissão (42501)');
RESET ROLE;
DO $$ BEGIN PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true), set_config('request.jwt.claim.sub', '', true), set_config('role', 'authenticated', true); END $$;
SELECT pg_temp.ok(pg_temp.err('SELECT public.vendas_lista_unificada()') = '42501', 'sem login (sem usuário na sessão): 42501');
RESET ROLE;

-- ---------- Contador ----------
SELECT pg_temp.ok((pg_temp.lst('Q', '{"contar":true}')->>'total_count')::int = 5 AND (pg_temp.lst('Q', '{"contar":true}')->>'total_valor')::numeric = 2400,
  'contador somado das imobiliárias (Q: 5 vendas; valor 2400 sem cancelada/arquivada)');
SELECT pg_temp.ok((pg_temp.lst('Q', '{"contar":true}', pg_temp.o('B'))->>'total_count')::int = 1 AND pg_temp.lab(pg_temp.lst('Q', NULL, pg_temp.o('B'))) = ARRAY['B5']
  AND (pg_temp.lst('Q', '{"contar":true}', pg_temp.o('A'))->>'total_count')::int = 4,
  'contador filtrado pela imobiliária (Q: B = 1, A = 4)');

-- ---------- Paginação keyset ----------
CREATE TEMP TABLE pag (n int, rot text[], mais boolean, cur jsonb);
GRANT ALL ON pag TO authenticated;
DO $$ DECLARE c jsonb := NULL; v jsonb; n int := 0; BEGIN
  LOOP
    n := n + 1; v := pg_temp.lst('Q', '{"limite":2}', NULL, c);
    INSERT INTO pag VALUES (n, pg_temp.ord(v), (v->>'tem_mais')::boolean, nullif(v->'proximo_cursor', 'null'::jsonb));
    c := nullif(v->'proximo_cursor', 'null'::jsonb); EXIT WHEN c IS NULL OR n > 10;
  END LOOP;
END $$;
SELECT pg_temp.ok((SELECT count(*) FROM pag) = 3
  AND (SELECT array_agg(x ORDER BY p.n, o) FROM pag p, unnest(p.rot) WITH ORDINALITY u(x, o)) = ARRAY['A4','B5','A1','A2','A3'],
  'keyset: 3 páginas de 2, sem repetir nem pular, na ordem updated_at DESC');
SELECT pg_temp.ok((SELECT mais AND cur IS NOT NULL FROM pag WHERE n = 1) AND (SELECT NOT mais AND cur IS NULL FROM pag WHERE n = 3),
  'keyset: tem_mais e cursor na 1ª página; sem mais e sem cursor na última');
-- gB vê B2..B5 (B1 é de P, que é só co-líder em B); B2 e B3 empatam no updated_at e o empate cai na fronteira da página (limite 2).
CREATE TEMP TABLE pag2 (n int, rot text[]);
GRANT ALL ON pag2 TO authenticated;
DO $$ DECLARE c jsonb := NULL; v jsonb; n int := 0; BEGIN
  LOOP
    n := n + 1; v := pg_temp.lst('gB', '{"limite":2}', NULL, c);
    INSERT INTO pag2 VALUES (n, pg_temp.ord(v));
    c := nullif(v->'proximo_cursor', 'null'::jsonb); EXIT WHEN c IS NULL OR n > 10;
  END LOOP;
END $$;
SELECT pg_temp.ok((SELECT count(*) FROM pag2) = 2
  AND (SELECT array_agg(x ORDER BY p.n, o) FROM pag2 p, unnest(p.rot) WITH ORDINALITY u(x, o))
      = (SELECT array_agg(f.l ORDER BY s.updated_at DESC, s.id) FROM public.sales s JOIN fx f ON f.id = s.id WHERE f.l IN ('B2','B3','B4','B5')),
  'keyset: updated_at igual (B2 = B3) na fronteira da página não repete nem pula (desempate por id)');
SELECT pg_temp.ok((pg_temp.lst('Q', '{"limite":2}', NULL, (SELECT cur FROM pag WHERE n = 1))->>'total_count') IS NULL
  AND (pg_temp.lst('Q', '{"limite":2,"contar":true}', NULL, (SELECT cur FROM pag WHERE n = 1))->>'total_count')::int = 5,
  'total só é calculado quando pedido (contar=true), em qualquer página');
SELECT pg_temp.ok((pg_temp.lst('Q', '{"contar":true,"teto_contagem":2}')->>'total_count')::int = 2
  AND (pg_temp.lst('Q', '{"contar":true,"teto_contagem":2}')->>'total_limitado')::boolean
  AND pg_temp.lst('Q', '{"contar":true,"teto_contagem":2}')->'total_valor' = 'null'::jsonb
  AND NOT (pg_temp.lst('Q', '{"contar":true}')->>'total_limitado')::boolean,
  'contagem limitada: para no teto, marca total_limitado e não soma valor ("mais de N"); abaixo do teto é exata');
SELECT pg_temp.ok(pg_temp.err($e$SELECT pg_temp.lst('Q', NULL, NULL, '{"id":"x"}')$e$) IS NOT NULL
  AND jsonb_array_length(pg_temp.lst('Q', '{"limite":0}')->'rows') = 1,
  'cursor inválido dá erro; limite fora da faixa é ajustado (mínimo 1)');

-- ---------- Filtros (os da lista de hoje) ----------
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('Q', '{"status":"rascunho"}')) = ARRAY['A1','A4','B5']
  AND pg_temp.lab(pg_temp.lst('Q', '{"statuses":["enviada_revisao","aprovada_gestor"]}')) = ARRAY['A2','A3'],
  'filtro por status e por lista de status');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('Q', '{"q":"IMV-B5"}')) = ARRAY['B5'] AND pg_temp.lab(pg_temp.lst('Q', '{"q":"Teste a2"}')) = ARRAY['A2','A3'],
  'busca por código do imóvel e por nome de corretor');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('Q', jsonb_build_object('corretor_ids', jsonb_build_array(pg_temp.u('P'))))) = ARRAY['A1'],
  'filtro por corretor (só o que a pessoa já podia ver)');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('P', jsonb_build_object('lider_id', pg_temp.u('gA')))) = ARRAY['A1']
  AND pg_temp.lab(pg_temp.lst('P', jsonb_build_object('lider_id', pg_temp.u('gB')))) = ARRAY['B1'],
  'filtro por gestor/líder: o líder de P é gA em A e gB em B (equipe da imobiliária da venda)');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('P', '{"so_minha_vez":true}')) = ARRAY['A1']
  AND pg_temp.lab(pg_temp.lst('Q', '{"so_minha_vez":true}')) = ARRAY['B5']
  AND 'B7' = ANY (pg_temp.lab(pg_temp.lst('gj'))) AND pg_temp.lab(pg_temp.lst('gj', '{"so_minha_vez":true}')) = ARRAY['A3'],
  '"Sua vez" ligada: P só A1, Q só B5; gj (jurídico em A, corretor em B) tem A3 na vez e não B7 (papel da venda, não da sessão)');
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('Q', '{"desde":"2027-03-02"}')) = ARRAY[]::text[]
  AND pg_temp.lab(pg_temp.lst('Q', '{"ate":"2027-03-01"}')) = ARRAY['A1','A2','A3','A4','B5']
  AND pg_temp.lab(pg_temp.lst('Q', '{"midia":"__sem_midia__"}')) = ARRAY['A1','A2','A3','A4','B5']
  AND pg_temp.lab(pg_temp.lst('Q', '{"midia":"Instagram"}')) = ARRAY[]::text[]
  AND pg_temp.lab(pg_temp.lst('Q', '{"pagamento":"__nao_informado__"}')) = ARRAY['A1','A2','A3','A4','B5'],
  'filtros de período, mídia e pagamento');

-- ---------- Campos da linha ----------
SELECT pg_temp.ok(
  (SELECT (x->>'organization_id')::uuid = pg_temp.o('B') AND x->>'org_sigla' = (SELECT sigla FROM public.organizations WHERE id = pg_temp.o('B'))
          AND x->>'org_sigla' IS NOT NULL AND x->>'org_nome' = 'Imobiliária Beta 2a'
     FROM jsonb_array_elements(pg_temp.lst('P')->'rows') x WHERE (x->>'id')::uuid = pg_temp.s('B1')),
  'linha traz organization_id, sigla e nome da imobiliária da venda');
SELECT pg_temp.ok(
  (SELECT x ?& ARRAY['status','valor_negociado','data_venda','desde_etapa','assinada_historico','updated_at','created_at','corretores','lideres','corretores_ids']
          AND x->>'status' = 'enviada_revisao' AND (x->>'valor_negociado')::numeric = 400
     FROM jsonb_array_elements(pg_temp.lst('P')->'rows') x WHERE (x->>'id')::uuid = pg_temp.s('B1')),
  'linha traz o que a lista de hoje mostra (status, valor, datas, "Nesta etapa", assinada, corretores, líderes)');
SELECT pg_temp.ok(
  (SELECT x->'corretores'->0->>'nome' = 'Teste P' AND x->'lideres'->0->>'nome' = 'Teste gB'
     FROM jsonb_array_elements(pg_temp.lst('P')->'rows') x WHERE (x->>'id')::uuid = pg_temp.s('B1'))
  AND (SELECT x->'corretores'->0->>'nome' = 'Teste Q' AND x->'lideres'->0->>'nome' = 'Teste gB' AND jsonb_array_length(x->'lideres') = 1
     FROM jsonb_array_elements(pg_temp.lst('Q')->'rows') x WHERE (x->>'id')::uuid = pg_temp.s('B5'))
  AND (SELECT x->'lideres'->0->>'nome' = 'Teste gA' FROM jsonb_array_elements(pg_temp.lst('P')->'rows') x WHERE (x->>'id')::uuid = pg_temp.s('A1')),
  'nomes de corretor e líder resolvidos na imobiliária da venda (mesmo com a sessão em A)');

-- ---------- Desativar o vínculo em B corta na chamada seguinte ----------
SET LOCAL session_replication_role = replica;
UPDATE public.organization_members SET ativo = false WHERE user_id = pg_temp.u('P') AND organization_id = pg_temp.o('B');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('P')) = ARRAY['A1'] AND pg_temp.lst('P', NULL, pg_temp.o('B'))->'rows' = '[]'::jsonb,
  'vínculo desativado em B: a chamada seguinte não traz mais nada de B');
SET LOCAL session_replication_role = replica;
UPDATE public.organization_members SET ativo = true WHERE user_id = pg_temp.u('P') AND organization_id = pg_temp.o('B');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok(pg_temp.lab(pg_temp.lst('P')) = ARRAY['A1','B1'], 'vínculo reativado: B volta (a regra é lida a cada chamada)');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
