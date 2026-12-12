-- Suíte da Nota do imóvel F3 (SPEC t_cdf9952f §6-F3 e §13-F3; cartão t_1bac7401; migration 20270421120000).
-- Roda SEMPRE pelo runner do kit (fabrica/kit-testes/runner-sql.sh, COMO ESTÁ), numa transação DESFEITA, em banco
-- descartável (nunca produção). Lista do runner, nesta ordem:
--   <migration F2>  nota_imovel_dados_montagem.sql  <migration F3>  <rollback F3>  nota_imovel_dados_foto_rollback.sql
--   <migration F3>
-- (ver supabase/tests/run-nota-imovel-dados.sh). Dados 100% fictícios (montagem).
-- TOTAL = 27 = 5 positivos + 6 negativos (4 grupos de papéis × lista e por ID + anônimo × 2 provas) + 16 regras.
-- Grupos "não vê": gestor/TL não líderes; outro corretor e corretor da locação; financeiro e papéis da locação
-- (contratos, vistoria, gestora); admin de outra imobiliária.
-- Saída: só rótulo e ok/FALHA (nenhuma linha de tabela; erros comparados aqui dentro só pelo SQLSTATE).

CREATE TEMP TABLE r (n serial, ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r (ok, msg) VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA

-- Executa _sql como a pessoa _k (JWT igual ao do PostgREST), como anônimo ('anon') ou como 'authenticated' sem
-- sub ('semsub'); devolve só o SQLSTATE do erro (NULL = passou). Volta para o superusuário no fim.
CREATE FUNCTION pg_temp.como(_k text, _sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _st text;
BEGIN
  IF _k = 'anon' THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'anon', true);
  ELSIF _k = 'semsub' THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('role', 'authenticated', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.id(_k), 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', pg_temp.id(_k)::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN others THEN _st := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN _st;
END $c$;

-- Nome fictício de cada captação (para comparar conjuntos sem imprimir ids).
CREATE TEMP TABLE _chave (nome text PRIMARY KEY, id uuid UNIQUE);
INSERT INTO _chave SELECT k, pg_temp.id(k)
  FROM unnest(ARRAY['K1','K2','K3','KP','KY','KN','KR','KA','KF','KD','KB']) k;
GRANT SELECT ON _chave TO PUBLIC;
-- Resultado de cada chamada: quem chamou, qual chamada, a linha inteira em jsonb.
CREATE TEMP TABLE _res (quem text, chamada text, cap text, linha jsonb);
GRANT ALL ON _res TO PUBLIC;
CREATE TEMP TABLE _erro (quem text, chamada text, st text);
-- Chama a função como _k e guarda as linhas. _cap NULL = lista inteira.
CREATE FUNCTION pg_temp.chamar(_k text, _chamada text, _cap text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _e text;
BEGIN
  _e := pg_temp.como(_k, format(
    'INSERT INTO _res SELECT %L, %L, coalesce(c.nome, ''?''), to_jsonb(x) FROM public.nota_imovel_dados(%s) x '
    || 'LEFT JOIN _chave c ON c.id = x.capture_id', _k, _chamada,
    CASE WHEN _cap IS NULL THEN '' ELSE quote_literal(pg_temp.id(_cap)) || '::uuid' END));
  INSERT INTO _erro VALUES (_k, _chamada, _e);
END $c$;
-- Conjunto de captações (por nome) de uma chamada; '' = nenhuma.
CREATE FUNCTION pg_temp.conj(_k text, _chamada text) RETURNS text LANGUAGE sql AS $c$
  SELECT coalesce(string_agg(cap, ',' ORDER BY cap), '') FROM _res WHERE quem = _k AND chamada = _chamada $c$;
CREATE FUNCTION pg_temp.sem_erro(_k text, _chamada text) RETURNS boolean LANGUAGE sql AS $c$
  SELECT EXISTS (SELECT 1 FROM _erro WHERE quem = _k AND chamada = _chamada AND st IS NULL) $c$;
-- Linha de uma captação na lista de _k.
CREATE FUNCTION pg_temp.lin(_k text, _cap text) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT linha FROM _res WHERE quem = _k AND chamada = 'lista' AND cap = _cap $c$;

-- Linha esperada de K1 (montagem): assinada há 94 dias, prazo 180; 1 lead; portal não entra; 2 visitas; 1 proposta;
-- plano: 4 vencidas (V1 feita 3, V3 3, I1 2, C1/s1 feita 1) = 9 pontos, 4 feitos, 2 feitas, 1 essencial atrasada;
-- respostas T3=2 e T5=4.
CREATE TEMP TABLE _k1 AS SELECT jsonb_build_object(
  'capture_id', pg_temp.id('K1'), 'status', 'aprovada', 'imovel', 'Casa — Bairro Ficticio',
  'signed_on', pg_temp.hoje() - 94, 'dias_gestao', 94, 'prazo_contrato_dias', 180,
  'leads30', 1, 'contatos_portal30', 0, 'contatos_portal_confirmado', false, 'visitas30', 2, 'propostas30', 1,
  'plano_pontos_feitos_vencidos', 4, 'plano_pontos_vencidos', 9, 'plano_acoes_vencidas', 4,
  'plano_acoes_feitas_vencidas', 2, 'plano_essenciais_atrasadas', 1,
  't3_posicao_preco', 2, 't3_em', pg_temp.sp(7, '10:00'), 't5_posicionamento', 4, 't5_em', pg_temp.sp(6, '09:30')) AS e;

-- Todas as chamadas (1 por pessoa para a lista inteira; e algumas por captação).
SELECT pg_temp.chamar(k, 'lista')
  FROM unnest(ARRAY['CA','AA','SA','GL','TL','GX','TN','CX','LO','FA','LC','LV','LG','BA','GY','anon','semsub']) k;
SELECT pg_temp.chamar('AA', 'cap:' || k, k) FROM unnest(ARRAY['K1','KN','KR','KA','KF','KD','KB']) k;
-- Por ID: cada pessoa da matriz "não vê" pede K1 diretamente.
SELECT pg_temp.chamar(k, 'cap:K1', 'K1') FROM unnest(ARRAY['GX','TN','CX','LO','FA','LC','LV','LG','BA']) k;

-- ============ 5 positivos: devolve a captação da fixture com os campos esperados ============
CREATE TEMP TABLE _pos (k text, papel text, espera text, ord int);
INSERT INTO _pos VALUES
  ('CA', 'captor (dono)', 'K1,K2,K3,KP', 1), ('AA', 'admin', 'K1,K2,K3,KP,KY', 2),
  ('SA', 'super_admin', 'K1,K2,K3,KP,KY', 3), ('GL', 'gestor líder do captor', 'K1,K2,K3,KP', 4),
  ('TL', 'team leader líder do captor', 'K1,K2,K3,KP', 5);
SELECT pg_temp.ok(pg_temp.sem_erro(p.k, 'lista') AND pg_temp.conj(p.k, 'lista') = p.espera
    AND pg_temp.lin(p.k, 'K1') = (SELECT e FROM _k1),
  'ver: ' || p.papel || ' recebe K1 com os campos esperados (e só as captações que pode ver)')
  FROM _pos p ORDER BY p.ord;

-- ============ 6 negativos ============
-- Cada rótulo agrupa várias pessoas (grupo g). Para TODAS: lista sem erro e = conjunto esperado, K1 ausente da lista
-- E pedido por ID de K1 sem erro e vazio. Erro de consulta (SQLSTATE) reprova: nunca conta como "não vê".
CREATE TEMP TABLE _neg (g int, k text, espera text);
INSERT INTO _neg VALUES (1, 'GX', ''), (1, 'TN', ''), (2, 'CX', ''), (2, 'LO', ''),
  (3, 'FA', ''), (3, 'LC', ''), (3, 'LV', ''), (3, 'LG', ''), (4, 'BA', 'KB');
CREATE TEMP TABLE _negr (g int, papel text);
INSERT INTO _negr VALUES (1, 'gestor e team leader não líderes'), (2, 'outro corretor e corretor da locação'),
  (3, 'financeiro e papéis da locação (contratos, vistoria, gestora)'), (4, 'admin de outra imobiliária');
SELECT pg_temp.ok(
    (SELECT count(*) FROM _neg n WHERE n.g = gr.g) > 0
    AND (SELECT bool_and(pg_temp.sem_erro(n.k, 'lista') AND pg_temp.conj(n.k, 'lista') = n.espera
           AND pg_temp.lin(n.k, 'K1') IS NULL
           AND pg_temp.sem_erro(n.k, 'cap:K1') AND pg_temp.conj(n.k, 'cap:K1') = ''
           AND NOT EXISTS (SELECT 1 FROM _res WHERE quem = n.k AND (linha->>'capture_id')::uuid = pg_temp.id('K1')))
           FROM _neg n WHERE n.g = gr.g),
  'negar: ' || gr.papel || ' — 0 linhas da imobiliária A e K1 ausente (lista e por ID)')
  FROM _negr gr ORDER BY gr.g;
SELECT pg_temp.ok((SELECT st FROM _erro WHERE quem = 'anon' AND chamada = 'lista') = '42501'
    AND (SELECT st FROM _erro WHERE quem = 'semsub' AND chamada = 'lista') = '42501',
  'negar: anônimo (sem login) — erro 42501 (e authenticated sem usuário também)');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM _res WHERE quem IN ('anon', 'semsub')),
  'negar: anônimo (sem login) — nenhuma linha');

-- ============ 16 regras ============
SELECT pg_temp.ok((pg_temp.lin('AA', 'K1')->>'leads30')::int = 1
    AND (SELECT count(*) FROM public.leads WHERE capture_id = pg_temp.id('K1')) = 3,
  'regra: lead de 31 dias (e das 23h30 do 30º dia em São Paulo) fica fora; o de 29 dias entra');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K1')->>'visitas30')::int = 2 AND (pg_temp.lin('AA', 'K2')->>'visitas30')::int = 1
    AND (SELECT count(*) FROM public.visita_visitas WHERE capture_id = pg_temp.id('K1')) = 5,
  'regra: visita de outra captação, de 31 dias ou que não aconteceu (cancelada) não conta; completo e parcial contam');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K1')->>'propostas30')::int = 1
    AND (SELECT count(*) FROM public.propostas_compra WHERE capture_id = pg_temp.id('K1')) = 3,
  'regra: proposta em rascunho não conta (nem a de 40 dias)');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K1')->>'contatos_portal30')::int = 0
    AND (pg_temp.lin('AA', 'K1')->>'contatos_portal_confirmado')::boolean = false
    AND (pg_temp.lin('AA', 'K2')->>'leads30')::int = 0 AND (pg_temp.lin('AA', 'K2')->>'contatos_portal30')::int = 5,
  'regra: contato de portal só entra quando leads30 = 0');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K2')->>'contatos_portal_confirmado')::boolean = false
    AND (pg_temp.lin('AA', 'K3')->>'contatos_portal_confirmado')::boolean = true
    AND (pg_temp.lin('AA', 'K3')->>'contatos_portal30')::int = 4
    AND (pg_temp.lin('AA', 'KP')->>'contatos_portal_confirmado')::boolean = false,
  'regra: contatos_portal_confirmado falso com portal unknown (ou sem anúncio) e verdadeiro só com last30');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K1')->>'plano_pontos_vencidos')::int = 9
    AND (pg_temp.lin('AA', 'K1')->>'plano_pontos_feitos_vencidos')::int = 4
    AND (pg_temp.lin('AA', 'K1')->>'plano_acoes_vencidas')::int = 4
    AND (pg_temp.lin('AA', 'K1')->>'plano_acoes_feitas_vencidas')::int = 2
    AND (pg_temp.lin('AA', 'K1')->>'plano_essenciais_atrasadas')::int = 1,
  'regra: T4 soma pesos 3/2/1 só das vencidas do plano atual; feita antes do prazo fica fora');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K2')->>'plano_pontos_vencidos')::int = 0
    AND (pg_temp.lin('AA', 'K2')->>'plano_pontos_feitos_vencidos')::int = 0
    AND (pg_temp.lin('AA', 'K2')->>'plano_acoes_vencidas')::int = 0
    AND (pg_temp.lin('AA', 'K2')->>'plano_essenciais_atrasadas')::int = 0,
  'regra: nenhuma ação vencida → plano_pontos_vencidos = 0');
-- Oráculo independente do tamanho do plano anômalo (mesma expansão de semanas do plano).
SELECT pg_temp.ok(
    (SELECT count(*) FROM public.exclusive_captures c
       JOIN public.owner_feedback_actions a ON a.organization_id = c.organization_id AND a.list = 'marketing'
        AND (c.form_data->'dossie') ? a.id::text
       CROSS JOIN LATERAL public.exclusive_plan_semanas(c.form_data, a.id) s
      WHERE c.id = pg_temp.id('KP')) = 600
    AND (pg_temp.lin('AA', 'KP')->>'plano_acoes_vencidas')::int = 600
    AND (pg_temp.lin('AA', 'KP')->>'plano_pontos_vencidos')::int = 1200
    AND (pg_temp.lin('AA', 'KP')->>'plano_acoes_feitas_vencidas')::int = 50
    AND (pg_temp.lin('AA', 'KP')->>'plano_pontos_feitos_vencidos')::int = 150
    AND (pg_temp.lin('AA', 'KP')->>'plano_essenciais_atrasadas')::int = 150,
  'regra: plano com 600 itens (≥ 557) devolve a contagem exata e termina');
SELECT pg_temp.ok(pg_temp.conj('AA', 'cap:KN') = '' AND pg_temp.conj('AA', 'cap:KR') = ''
    AND pg_temp.sem_erro('AA', 'cap:KN') AND pg_temp.sem_erro('AA', 'cap:KR')
    AND (SELECT status FROM public.exclusive_captures WHERE id = pg_temp.id('KN')) = 'aprovada'
    AND (SELECT signed_on FROM public.exclusive_captures WHERE id = pg_temp.id('KR')) IS NOT NULL,
  'regra: sem signed_on ou não aprovada → fora (nem pedindo a captação)');
SELECT pg_temp.ok(pg_temp.conj('AA', 'cap:KA') = '' AND pg_temp.conj('AA', 'cap:KF') = ''
    AND pg_temp.conj('AA', 'cap:KD') = ''
    AND pg_temp.sem_erro('AA', 'cap:KA') AND pg_temp.sem_erro('AA', 'cap:KF') AND pg_temp.sem_erro('AA', 'cap:KD'),
  'regra: arquivada, descartada ou finalizada → fora (nem pedindo a captação)');
SELECT pg_temp.ok((SELECT count(*) FROM _res WHERE quem = 'AA' AND chamada = 'lista') = 5
    AND (SELECT count(DISTINCT cap) FROM _res WHERE quem = 'AA' AND chamada = 'lista') = 5
    AND pg_temp.conj('AA', 'cap:K1') = 'K1'
    AND (SELECT linha FROM _res WHERE quem = 'AA' AND chamada = 'cap:K1') = pg_temp.lin('AA', 'K1')
    AND pg_temp.conj('AA', 'cap:KB') = ''
    AND (SELECT provolatile = 's' AND proretset FROM pg_proc WHERE oid = 'public.nota_imovel_dados(uuid)'::regprocedure),
  'regra: 1 chamada devolve todas as captações visíveis, 1 linha cada (anti-N+1); com _capture, só ela');
SELECT pg_temp.ok((pg_temp.lin('CA', 'K1')->>'t3_posicao_preco')::int = 2
    AND (pg_temp.lin('CA', 'K1')->>'t5_posicionamento')::int = 4
    AND (pg_temp.lin('CA', 'K1')->'t3_em') = to_jsonb(pg_temp.sp(7, '10:00'))
    AND (pg_temp.lin('CA', 'K1')->'t5_em') = to_jsonb(pg_temp.sp(6, '09:30'))
    AND pg_temp.lin('CA', 'K2')->'t3_posicao_preco' = 'null'::jsonb
    AND pg_temp.lin('CA', 'K2')->'t5_posicionamento' = 'null'::jsonb,
  'regra: respostas de T3/T5 (com as datas) vêm junto; sem resposta = nulo');
SELECT pg_temp.ok(
    (SELECT string_agg(n || ' ' || format_type(t, NULL), ', ' ORDER BY o)
       FROM pg_proc p, unnest(p.proargnames, p.proallargtypes::oid[], p.proargmodes::text[]) WITH ORDINALITY u(n, t, m, o)
      WHERE p.oid = 'public.nota_imovel_dados(uuid)'::regprocedure AND m = 't')
    = 'capture_id uuid, status text, imovel text, signed_on date, dias_gestao integer, prazo_contrato_dias integer, '
      || 'leads30 integer, contatos_portal30 integer, contatos_portal_confirmado boolean, visitas30 integer, '
      || 'propostas30 integer, plano_pontos_feitos_vencidos integer, plano_pontos_vencidos integer, '
      || 'plano_acoes_vencidas integer, plano_acoes_feitas_vencidas integer, plano_essenciais_atrasadas integer, '
      || 't3_posicao_preco smallint, t3_em timestamp with time zone, t5_posicionamento smallint, '
      || 't5_em timestamp with time zone'
    AND NOT EXISTS (SELECT 1 FROM _res, jsonb_object_keys(linha) k
                     WHERE k ~* '(nome|telefone|email|e_mail|mensagem|cpf|visitante|comentario)')
    AND (SELECT count(*) FROM (SELECT DISTINCT jsonb_object_keys(linha) FROM _res) s) = 20,
  'regra: colunas da saída = lista exata da spec (20), sem nome, telefone, e-mail nem mensagem');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.nota_imovel_dados(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.nota_imovel_dados(uuid)', 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                     WHERE p.oid = 'public.nota_imovel_dados(uuid)'::regprocedure AND a.grantee = 0)
    AND (SELECT prosecdef AND proconfig = ARRAY['search_path=""'] AND provolatile = 's' FROM pg_proc
          WHERE oid = 'public.nota_imovel_dados(uuid)'::regprocedure),
  'regra: anon sem EXECUTE (PUBLIC também não); STABLE SECURITY DEFINER com search_path vazio');
SELECT pg_temp.ok((pg_temp.lin('AA', 'K2')->>'contatos_portal30')::int = 5
    AND (pg_temp.lin('BA', 'KB')->>'contatos_portal30')::int = 100
    AND (pg_temp.lin('BA', 'KB')->>'contatos_portal_confirmado')::boolean = true
    AND (SELECT count(*) FROM public.exclusive_listing_links l1 JOIN public.exclusive_listing_links l2
           ON l1.code_key = l2.code_key AND l1.organization_id <> l2.organization_id
          WHERE l1.capture_id = pg_temp.id('K2') AND l2.capture_id = pg_temp.id('KB')) = 1,
  'regra: outra imobiliária com o mesmo code_key não vaza contatos (nos dois sentidos)');
SELECT pg_temp.ok((SELECT v FROM _foto WHERE k = 'dados_antes') = pg_temp.dados()
    AND (SELECT v FROM _foto WHERE k = 'catalogo_pos_rollback') = (SELECT v FROM _foto WHERE k = 'catalogo_antes')
    AND (SELECT v FROM _foto WHERE k = 'funcao_pos_rollback') = 'true'
    AND (SELECT v FROM _foto WHERE k = 'catalogo_antes') <> pg_temp.catalogo(),
  'regra: não altera dados existentes (md5 das tabelas lidas) e rollback devolve o catálogo');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
