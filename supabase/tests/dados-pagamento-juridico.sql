-- Suíte: jurídico vê COMPLETO, só leitura, os dados bancários da equipe (cartão t_419563a9, spec t_e86e5e32 §7/§8.1).
-- Rodar SÓ pelo runner do kit (v3), em banco descartável (cópia sem rede) — ver supabase/tests/run-dados-pagamento-juridico.sh.
-- Ordem no runner: guarda (fixtures + baseline) -> migration -> rollback -> pos_rollback (falha fechada) -> migration -> suíte.
-- TOTAL = 47 = 12 (cadastro) + 12 (cópia por venda) + 12 (RPC) + 8 (escrita) + 3 (regras).
-- Saída: só rótulo, ok/FALHA e TOTAL. Nunca linha de tabela (comparações por md5/contagem dentro do banco).
-- Controle: sem a migration (só a guarda), os casos do jurídico (cdp/sdp/rpc) falham e o runner sai com código 1.

-- Resumo da RPC para quem chama (sem devolver valores): linhas, completos próprios/alheios, mascarados alheios,
-- titular visível. Completo = dados_completos e os 4 campos sensíveis iguais à cópia; mascarado = '***'+4 últimos.
CREATE FUNCTION pg_temp.rpc(_sale uuid, _me uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  SELECT 'linhas=' || count(*)
      || ' completo_proprio=' || count(*) FILTER (WHERE f.user_id = _me AND f.completo_ok)
      || ' completo_alheio=' || count(*) FILTER (WHERE f.user_id IS DISTINCT FROM _me AND f.completo_ok)
      || ' mascarado_alheio=' || count(*) FILTER (WHERE f.user_id IS DISTINCT FROM _me AND f.masc_ok)
      || ' titular=' || count(*) FILTER (WHERE f.tit_ok)
    INTO s
    FROM (SELECT x.user_id,
                 coalesce(x.dados_completos AND x.documento = e.documento AND x.agencia = e.agencia
                          AND x.conta = e.conta AND x.pix_chave = e.pix_chave, false) AS completo_ok,
                 coalesce(NOT x.dados_completos
                          AND x.documento = public.pagamento_mascarar(e.documento)
                          AND x.agencia = public.pagamento_mascarar(e.agencia)
                          AND x.conta = public.pagamento_mascarar(e.conta)
                          AND x.pix_chave = public.pagamento_mascarar(e.pix_chave)
                          AND x.conta <> e.conta AND x.pix_chave <> e.pix_chave, false) AS masc_ok,
                 coalesce(x.titular = e.titular AND x.banco = e.banco, false) AS tit_ok
            FROM public.venda_dados_pagamento(_sale) x
            LEFT JOIN esp_a1 e ON e.user_id = x.user_id) f;
  RETURN s;
EXCEPTION WHEN others THEN RETURN 'e=' || SQLSTATE;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.rpc(uuid, uuid) TO authenticated, anon;
CREATE TEMP TABLE w(k text PRIMARY KEY, v text);
GRANT ALL ON w TO authenticated, anon;

-- ============ Cadastro bancário (corretor_dados_pagamento) — 12 ============
-- Assinatura completa (md5 dos campos sensíveis de todos da org A) e contagem visíveis.
CREATE FUNCTION pg_temp.cdp_md5_a() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg(user_id || '|' || documento || '|' || agencia || '|' || conta || '|' || pix_chave, ';' ORDER BY user_id))
    FROM public.corretor_dados_pagamento WHERE organization_id = pg_temp.id('A') $$;
-- Só o próprio: exatamente 1 linha visível, que é a do usuário, com o valor completo do cadastro.
CREATE FUNCTION pg_temp.cdp_so_proprio(_me uuid) RETURNS bool LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.corretor_dados_pagamento) = 1
     AND (SELECT count(*) FROM public.corretor_dados_pagamento WHERE user_id = _me
            AND conta LIKE 'C%' AND pix_chave LIKE 'pix-cad-%') = 1 $$;
GRANT EXECUTE ON FUNCTION pg_temp.cdp_md5_a(), pg_temp.cdp_so_proprio(uuid) TO authenticated, anon;

SELECT pg_temp.as_user(pg_temp.id('admin'));
SELECT pg_temp.ok(pg_temp.cdp_md5_a() = (SELECT cdp_a FROM esp)
  AND (SELECT count(*) FROM public.corretor_dados_pagamento) = (SELECT cdp_a_n FROM esp), 'cdp ver: admin');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('super_admin'));
SELECT pg_temp.ok(pg_temp.cdp_md5_a() = (SELECT cdp_a FROM esp)
  AND (SELECT count(*) FROM public.corretor_dados_pagamento) = (SELECT cdp_a_n FROM esp), 'cdp ver: super_admin');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('financeiro'));
SELECT pg_temp.ok(pg_temp.cdp_md5_a() = (SELECT cdp_a FROM esp)
  AND (SELECT count(*) FROM public.corretor_dados_pagamento) = (SELECT cdp_a_n FROM esp), 'cdp ver: financeiro');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico'));
SELECT pg_temp.ok(pg_temp.cdp_md5_a() = (SELECT cdp_a FROM esp)
  AND (SELECT count(*) FROM public.corretor_dados_pagamento) = (SELECT cdp_a_n FROM esp)
  AND (SELECT cdp_a_n FROM esp) = 9, 'cdp ver: juridico (completo, todos da org)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('gestor'));
SELECT pg_temp.ok(pg_temp.cdp_so_proprio(pg_temp.id('gestor')), 'cdp ver: gestor (só o próprio)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('tl'));
SELECT pg_temp.ok(pg_temp.cdp_so_proprio(pg_temp.id('tl')), 'cdp ver: team_leader (só o próprio)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('dono'));
SELECT pg_temp.ok(pg_temp.cdp_so_proprio(pg_temp.id('dono')), 'cdp ver: corretor dono (só o próprio)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('outro'));
SELECT pg_temp.ok(pg_temp.cdp_so_proprio(pg_temp.id('outro'))
  AND (SELECT count(*) FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('dono')) = 0,
  'cdp ver: outro corretor (não vê o alheio)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('admin_b'));
SELECT pg_temp.ok((SELECT count(*) FROM public.corretor_dados_pagamento WHERE organization_id = pg_temp.id('A')) = 0
  AND (SELECT count(*) FROM public.corretor_dados_pagamento) = 2, 'cdp ver: admin de OUTRA org (0)');
RESET ROLE;
SELECT pg_temp.as_user(NULL);
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.corretor_dados_pagamento') = '42501', 'cdp ver: sem login (42501)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico_b'));
SELECT pg_temp.ok((SELECT count(*) FROM public.corretor_dados_pagamento WHERE organization_id = pg_temp.id('A')) = 0
  AND (SELECT count(*) FROM public.corretor_dados_pagamento) = 2, 'cdp ver: juridico de OUTRA org (0)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('jur_inativo'));
SELECT pg_temp.ok((SELECT count(*) FROM public.corretor_dados_pagamento) = 0, 'cdp ver: juridico inativo (0)');
RESET ROLE;

-- ============ Cópia por venda (sale_dados_pagamento) — 12 ============
CREATE FUNCTION pg_temp.sdp_md5(_where text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  EXECUTE 'SELECT md5(string_agg(user_id || ''|'' || documento || ''|'' || agencia || ''|'' || conta || ''|'' || pix_chave, '';'' '
       || 'ORDER BY sale_id, user_id)) FROM public.sale_dados_pagamento WHERE ' || _where INTO s;
  RETURN s;
END $$;
-- Só as próprias: todas as linhas visíveis são do usuário, completas, e são exatamente _n.
CREATE FUNCTION pg_temp.sdp_so_proprio(_me uuid, _n int) RETURNS bool LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.sale_dados_pagamento) = _n
     AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE user_id = _me AND conta LIKE 'V%') = _n $$;
GRANT EXECUTE ON FUNCTION pg_temp.sdp_md5(text), pg_temp.sdp_so_proprio(uuid, int) TO authenticated, anon;

SELECT pg_temp.as_user(pg_temp.id('admin'));
SELECT pg_temp.ok(pg_temp.sdp_md5('true') = (SELECT sdp_a FROM esp)
  AND (SELECT count(*) FROM public.sale_dados_pagamento) = 6, 'sdp ver: admin');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('super_admin'));
SELECT pg_temp.ok(pg_temp.sdp_md5('true') = (SELECT sdp_a FROM esp)
  AND (SELECT count(*) FROM public.sale_dados_pagamento) = 6, 'sdp ver: super_admin');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('financeiro'));
SELECT pg_temp.ok(pg_temp.sdp_md5('true') = (SELECT sdp_a FROM esp)
  AND (SELECT count(*) FROM public.sale_dados_pagamento) = 6, 'sdp ver: financeiro');
RESET ROLE;
-- Jurídico INATIVO (mesma org, mesmo papel) mede primeiro a venda liberada A1: cópia e RPC. O resultado fica em w e
-- é conferido JUNTO com o positivo do jurídico ativo na MESMA venda (sdp e rpc abaixo): o inativo não vê nada.
SELECT pg_temp.as_user(pg_temp.id('jur_inativo'));
INSERT INTO w SELECT 'inativo_sdp_a1', pg_temp.v($q$SELECT count(*)::text FROM public.sale_dados_pagamento
  WHERE sale_id = pg_temp.id('A1')$q$);
INSERT INTO w SELECT 'inativo_sdp_total', pg_temp.v($q$SELECT count(*)::text FROM public.sale_dados_pagamento$q$);
INSERT INTO w SELECT 'inativo_rpc_a1', pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('jur_inativo'));
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico'));
SELECT pg_temp.ok(pg_temp.sdp_md5('true') = (SELECT sdp_a1 FROM esp)
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A1')) = 4
  AND (SELECT v FROM w WHERE k = 'inativo_sdp_a1') = '0' AND (SELECT v FROM w WHERE k = 'inativo_sdp_total') = '0',
  'sdp ver: juridico (venda liberada)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('gestor'));
SELECT pg_temp.ok(pg_temp.sdp_so_proprio(pg_temp.id('gestor'), 1), 'sdp ver: gestor');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('tl'));
SELECT pg_temp.ok(pg_temp.sdp_so_proprio(pg_temp.id('tl'), 1), 'sdp ver: team_leader');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('dono'));
SELECT pg_temp.ok(pg_temp.sdp_so_proprio(pg_temp.id('dono'), 2), 'sdp ver: corretor dono');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('outro'));
SELECT pg_temp.ok(pg_temp.sdp_so_proprio(pg_temp.id('outro'), 2), 'sdp ver: outro corretor');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('admin_b'));
SELECT pg_temp.ok((SELECT count(*) FROM public.sale_dados_pagamento) = 0, 'sdp ver: admin de OUTRA org (0)');
RESET ROLE;
SELECT pg_temp.as_user(NULL);
SELECT pg_temp.ok(pg_temp.err('SELECT 1 FROM public.sale_dados_pagamento') = '42501', 'sdp ver: sem login (42501)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico_b'));
SELECT pg_temp.ok((SELECT count(*) FROM public.sale_dados_pagamento) = 0, 'sdp ver: juridico de OUTRA org (0)');
RESET ROLE;
-- Controle positivo junto: na mesma sessão ele vê a A1 (4), mas nada da A2 (rascunho).
SELECT pg_temp.as_user(pg_temp.id('juridico'));
SELECT pg_temp.ok((SELECT count(*) FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A2')) = 0
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A1')) = 4,
  'sdp ver: juridico em venda rascunho (0)');
RESET ROLE;

-- ============ RPC venda_dados_pagamento — 12 ============
-- Venda A1: equipe de 4 (dono, outro, gestor, tl), todos com cópia na venda.
SELECT pg_temp.as_user(pg_temp.id('admin'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('admin'))
  = 'linhas=4 completo_proprio=0 completo_alheio=4 mascarado_alheio=0 titular=4', 'rpc: admin completo');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('super_admin'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('super_admin'))
  = 'linhas=4 completo_proprio=0 completo_alheio=4 mascarado_alheio=0 titular=4', 'rpc: super_admin completo');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('financeiro'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('financeiro'))
  = 'linhas=4 completo_proprio=0 completo_alheio=4 mascarado_alheio=0 titular=4', 'rpc: financeiro completo');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('juridico'))
  = 'linhas=4 completo_proprio=0 completo_alheio=4 mascarado_alheio=0 titular=4'
  AND (SELECT v FROM w WHERE k = 'inativo_rpc_a1') = 'e=42501', 'rpc: juridico completo');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('gestor'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('gestor'))
  = 'linhas=4 completo_proprio=1 completo_alheio=0 mascarado_alheio=3 titular=4', 'rpc: gestor mascarado');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('tl'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('tl'))
  = 'linhas=4 completo_proprio=1 completo_alheio=0 mascarado_alheio=3 titular=4', 'rpc: team_leader mascarado');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('outro'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('outro'))
  = 'linhas=4 completo_proprio=1 completo_alheio=0 mascarado_alheio=3 titular=4', 'rpc: corretor colega mascarado');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('dono'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('dono'))
  = 'linhas=4 completo_proprio=1 completo_alheio=0 mascarado_alheio=3 titular=4', 'rpc: corretor dono vê o próprio completo');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('admin_b'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('admin_b')) = 'e=42501', 'rpc: admin de OUTRA org (42501)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico_b'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), pg_temp.id('juridico_b')) = 'e=42501', 'rpc: juridico de OUTRA org (42501)');
RESET ROLE;
SELECT pg_temp.as_user(NULL);
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A1'), NULL) = 'e=42501', 'rpc: sem login (42501)');
RESET ROLE;
SELECT pg_temp.as_user(pg_temp.id('juridico'));
SELECT pg_temp.ok(pg_temp.rpc(pg_temp.id('A2'), pg_temp.id('juridico')) = 'e=42501', 'rpc: juridico em venda rascunho (42501)');
RESET ROLE;

-- ============ Escrita — 8 ============
-- Cada tentativa: o jurídico tenta UMA mutação, volta a superusuário e a conferência roda NA HORA, antes da próxima
-- mutação: retorno (SQLSTATE ou linhas afetadas) + estado privilegiado (chave alvo e total da tabela).
CREATE FUNCTION pg_temp.cdp_n() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.corretor_dados_pagamento $$;
CREATE FUNCTION pg_temp.sdp_n() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.sale_dados_pagamento $$;
CREATE TEMP TABLE n0 AS SELECT pg_temp.cdp_n() AS cdp, pg_temp.sdp_n() AS sdp;

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'cdp_ins', pg_temp.err($q$INSERT INTO public.corretor_dados_pagamento (organization_id, user_id, titular, conta)
  VALUES (pg_temp.id('A'), pg_temp.id('sem_cad'), 'Titular Intruso', 'INTRUSO')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'cdp_ins') = '42501'
  AND (SELECT count(*) FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('sem_cad')) = 0
  AND (SELECT count(*) FROM public.corretor_dados_pagamento WHERE conta = 'INTRUSO') = 0
  AND pg_temp.cdp_n() = (SELECT cdp FROM n0),
  'escrita: juridico insere cadastro de outra pessoa (42501, nenhuma linha nova)');

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'cdp_upd', pg_temp.linhas($q$UPDATE public.corretor_dados_pagamento SET conta = 'INTRUSO'
  WHERE user_id = pg_temp.id('dono')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'cdp_upd') = 'n=0'
  AND (SELECT conta FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('dono')) = 'C000007-1'
  AND (SELECT count(*) FROM public.corretor_dados_pagamento WHERE conta = 'INTRUSO') = 0
  AND pg_temp.cdp_n() = (SELECT cdp FROM n0),
  'escrita: juridico altera cadastro alheio (0 linhas, valor intacto)');

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'cdp_del', pg_temp.linhas($q$DELETE FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('outro')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'cdp_del') = 'n=0'
  AND (SELECT count(*) FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('outro') AND conta = 'C000008-1') = 1
  AND pg_temp.cdp_n() = (SELECT cdp FROM n0),
  'escrita: juridico apaga cadastro alheio (0 linhas, linha existe)');

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'sdp_ins', pg_temp.err($q$INSERT INTO public.sale_dados_pagamento (organization_id, sale_id, user_id, modo, conta)
  VALUES (pg_temp.id('A'), pg_temp.id('A2'), pg_temp.id('gestor'), 'conta_propria', 'INTRUSO')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'sdp_ins') = '42501'
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A2') AND user_id = pg_temp.id('gestor')) = 0
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE conta = 'INTRUSO') = 0
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE organization_id = pg_temp.id('A')) = 6
  AND pg_temp.sdp_n() = (SELECT sdp FROM n0),
  'escrita: juridico insere em sale_dados_pagamento (42501, contagem igual)');

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'sdp_upd', pg_temp.err($q$UPDATE public.sale_dados_pagamento SET conta = 'INTRUSO'
  WHERE sale_id = pg_temp.id('A1') AND user_id = pg_temp.id('dono')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'sdp_upd') = '42501'
  AND (SELECT conta FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A1') AND user_id = pg_temp.id('dono')) = 'V000007-1'
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE conta = 'INTRUSO') = 0
  AND pg_temp.sdp_n() = (SELECT sdp FROM n0),
  'escrita: juridico altera sale_dados_pagamento (42501, valor intacto)');

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'sdp_del', pg_temp.err($q$DELETE FROM public.sale_dados_pagamento
  WHERE sale_id = pg_temp.id('A1') AND user_id = pg_temp.id('outro')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'sdp_del') = '42501'
  AND (SELECT count(*) FROM public.sale_dados_pagamento WHERE sale_id = pg_temp.id('A1') AND user_id = pg_temp.id('outro')
         AND conta = 'V000008-1') = 1
  AND pg_temp.sdp_n() = (SELECT sdp FROM n0),
  'escrita: juridico apaga sale_dados_pagamento (42501, linha existe)');

SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'cdp_proprio', pg_temp.linhas($q$UPDATE public.corretor_dados_pagamento SET pix_chave = 'pix-juridico-novo@exemplo.test'
  WHERE user_id = pg_temp.id('juridico')$q$);
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'cdp_proprio') = 'n=1'
  AND (SELECT pix_chave FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('juridico')) = 'pix-juridico-novo@exemplo.test'
  AND (SELECT conta FROM public.corretor_dados_pagamento WHERE user_id = pg_temp.id('dono')) = 'C000007-1'
  AND pg_temp.cdp_n() = (SELECT cdp FROM n0),
  'escrita: juridico grava o PRÓPRIO cadastro (permitido, inalterado)');

-- Regra de 16/10 intacta: quem enxerga a venda grava o bloco de qualquer pessoa da equipe; definição idêntica.
SELECT pg_temp.as_user(pg_temp.id('juridico'));
INSERT INTO w SELECT 'salvar', coalesce(pg_temp.err($q$SELECT public.salvar_dados_pagamento_venda(pg_temp.id('A1'), pg_temp.id('tl'),
  'imobiliaria')$q$), 'passou');
RESET ROLE;
SELECT pg_temp.ok((SELECT v FROM w WHERE k = 'salvar') = 'passou'
  AND (SELECT modo = 'imobiliaria' AND preenchido_por = pg_temp.id('juridico') FROM public.sale_dados_pagamento
        WHERE sale_id = pg_temp.id('A1') AND user_id = pg_temp.id('tl'))
  AND (SELECT md5(pg_get_functiondef('public.salvar_dados_pagamento_venda(uuid,uuid,text,boolean,jsonb,boolean)'::regprocedure)))
      = (SELECT def FROM base_fn WHERE f LIKE 'salvar_dados_pagamento_venda(%'),
  'escrita: salvar_dados_pagamento_venda inalterada (jurídico segue com o comportamento de 16/10)');

-- ============ Regras — 3 ============
WITH atual AS (
  SELECT p.polrelid::regclass::text AS tab, p.polname::text AS nome,
         md5(p.polcmd::text || '|' || p.polpermissive || '|' || p.polroles::text || '|' ||
             coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) AS h
    FROM pg_policy p
   WHERE p.polrelid IN ('public.corretor_dados_pagamento'::regclass, 'public.sale_dados_pagamento'::regclass))
SELECT pg_temp.ok(
  (SELECT count(*) FROM atual) = (SELECT count(*) FROM base_pol)
  AND NOT EXISTS ((SELECT * FROM atual WHERE nome NOT IN ('cdp_ler', 'sdp_ler'))
                  EXCEPT (SELECT * FROM base_pol WHERE nome NOT IN ('cdp_ler', 'sdp_ler')))
  AND NOT EXISTS ((SELECT * FROM base_pol WHERE nome NOT IN ('cdp_ler', 'sdp_ler'))
                  EXCEPT (SELECT * FROM atual WHERE nome NOT IN ('cdp_ler', 'sdp_ler')))
  AND (SELECT count(*) FROM base_pol WHERE nome IN ('org_isolation', 'usuario_ativo', 'cdp_inserir_proprio',
       'cdp_alterar_proprio', 'cdp_apagar_proprio')) = 7,
  'regra: demais policies (org_isolation, usuario_ativo, cdp_inserir/alterar/apagar_proprio) com fingerprint igual ao anterior');
SELECT pg_temp.ok(
  (SELECT pg_get_function_identity_arguments(p.oid) = '_sale_id uuid'
      AND pg_get_function_result(p.oid) = b.res
      AND (SELECT count(*) FROM unnest(p.proargmodes) m WHERE m = 't') = 18
      AND p.prosecdef AND p.provolatile = 's' AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
      AND p.proconfig = ARRAY['search_path=""'] AND coalesce(p.proconfig::text, '') = b.cfg
     FROM pg_proc p JOIN base_fn b ON b.f = p.oid::regprocedure::text
    WHERE p.oid = 'public.venda_dados_pagamento(uuid)'::regprocedure),
  'regra: RPC com mesma assinatura, 18 colunas, SECURITY DEFINER STABLE e search_path vazio');
SELECT pg_temp.ok(
  NOT has_function_privilege('anon', 'public.venda_dados_pagamento(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.venda_dados_pagamento(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.venda_dados_pagamento(uuid)', 'EXECUTE')
  AND (SELECT coalesce(proacl::text, '') FROM pg_proc WHERE oid = 'public.venda_dados_pagamento(uuid)'::regprocedure)
      = (SELECT acl FROM base_fn WHERE f = 'venda_dados_pagamento(uuid)'),
  'regra: grants da RPC (anon sem EXECUTE; authenticated com)');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
