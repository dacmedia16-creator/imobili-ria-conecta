-- Suíte SQL da migration 20270328130000 — Metas 2027 — Corretor × Imobiliária, F1 (t_9c25788e; spec t_5dadbee1 §11 F1).
-- Rode SEMPRE pelo kit (fabrica/kit-testes/runner-sql.sh v3), numa transação desfeita, em banco descartável:
--   PSQL=... bash runner-sql.sh supabase/tests/metas_quadro.sql 54 supabase/tests/metas_quadro.catalogo.txt \
--     supabase/tests/metas_quadro_fixture.sql supabase/migrations/20270328130000_metas_corretor_x_imobiliaria.sql
-- TOTAL = 54 = 9 papéis × 3 ações (ler, histórico, ajustar) 27 + efeitos de leitura 3 + nada gravado 1 + regras 13
--   + recálculo 4 (decisão de Denis 09/12: editar transações/ticket recalcula VGV/VGC; substitui R5)
--   + revisão 1: ACL/RLS 1 + ticket zero 1 + sem meta oficial 1 + plano parcial 1
--   + revisão 2: conta igual ao VGV manual 1 + conta igual ao VGC manual 1. Concorrência (2 conexões) fica em
--   metas_quadro_concorrencia.py (TOTAL 4), porque precisa de transações reais commitadas.
-- A suíte só produz rótulo, ok/FALHA e contagens. Nunca linha de tabela, nome ou e-mail (os rótulos das pessoas vêm
-- da tabela temporária "pessoas" do fixture, nunca do banco).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa e devolve só o SQLSTATE (NULL se passou). Nunca a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Executa uma leitura (jsonb) e devolve os rótulos fictícios das pessoas que vieram, ordenados ('' = ninguém),
-- ou 'E:<SQLSTATE>'. Pessoa fora da tabela "pessoas" vira '?'.
CREATE FUNCTION pg_temp.quem(_sql text, _chave text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE j jsonb; s text;
BEGIN
  EXECUTE _sql INTO j;
  SELECT coalesce(string_agg(DISTINCT coalesce(p.rotulo, '?'), ',' ORDER BY coalesce(p.rotulo, '?')), '') INTO s
    FROM jsonb_array_elements(j -> _chave) x LEFT JOIN pessoas p ON p.uid = (x ->> 'user_id')::uuid;
  RETURN s;
EXCEPTION WHEN others THEN RETURN 'E:' || SQLSTATE;
END $$;
-- Age como um usuário (mesmo efeito do JWT no PostgREST). _role 'anon' = sem login.
CREATE FUNCTION pg_temp.as_user(_uid uuid, _role text DEFAULT 'authenticated') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', _role)::text, true),
         set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true),
         set_config('mt.ctx', '', true),
         set_config('role', _role, true) $$;
-- Fotografia das duas tabelas novas (só md5 e contagem; lida como postgres).
CREATE FUNCTION pg_temp.foto() RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.metas_quadro_ajuste)::text || '/'
      || (SELECT count(*) FROM public.metas_quadro_historico)::text || '/'
      || md5(coalesce((SELECT string_agg(a::text, '|' ORDER BY a.id) FROM public.metas_quadro_ajuste a), '')
          || coalesce((SELECT string_agg(h::text, '|' ORDER BY h.id) FROM public.metas_quadro_historico h), '')) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

-- Ajustes e histórico que "já existiam" (gravados como postgres): equipe A (c_a1), equipe B (c_b1), sem equipe
-- (c_sem) e OUTRA imobiliária (c_orgb). 4 ajustes, 8 linhas de histórico.
INSERT INTO public.metas_quadro_ajuste (organization_id, ano, user_id, captacoes, transacoes, ticket, vgv, vgc,
                                        updated_by, updated_por_papel, updated_at) VALUES
  (pg_temp.id('org_a'), 2027, pg_temp.id('c_a1'), 10, 8, 500000, 4000000, 120000, pg_temp.id('adm'), 'diretoria', now() - interval '2 days'),
  (pg_temp.id('org_a'), 2027, pg_temp.id('c_b1'), NULL, NULL, NULL, NULL, 90000, pg_temp.id('gest_b'), 'gestor', now() - interval '2 days'),
  (pg_temp.id('org_a'), 2027, pg_temp.id('c_sem'), NULL, 5, NULL, NULL, NULL, pg_temp.id('adm'), 'diretoria', now() - interval '2 days'),
  (pg_temp.id('org_b'), 2027, pg_temp.id('c_orgb'), NULL, NULL, NULL, NULL, 50000, pg_temp.id('adm_b'), 'diretoria', now() - interval '2 days');
INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, valor_antes, valor_depois, por, por_papel, em)
  SELECT pg_temp.id('org_a'), 2027, pg_temp.id('c_a1'), c, NULL, v, pg_temp.id('adm'), 'diretoria', now() - interval '2 days'
    FROM (VALUES ('captacoes', 10), ('transacoes', 8), ('ticket', 500000), ('vgv', 4000000), ('vgc', 120000)) x(c, v);
INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, valor_antes, valor_depois, por, por_papel, em) VALUES
  (pg_temp.id('org_a'), 2027, pg_temp.id('c_b1'), 'vgc', NULL, 90000, pg_temp.id('gest_b'), 'gestor', now() - interval '2 days'),
  (pg_temp.id('org_a'), 2027, pg_temp.id('c_sem'), 'transacoes', NULL, 5, pg_temp.id('adm'), 'diretoria', now() - interval '2 days'),
  (pg_temp.id('org_b'), 2027, pg_temp.id('c_orgb'), 'vgc', NULL, 50000, pg_temp.id('adm_b'), 'diretoria', now() - interval '2 days');

-- MATRIZ DE ACESSO (spec §6 / §11 F1): 9 papéis. ver = rótulos esperados (ou E:42501); ajustar = papel gravado
-- esperado ('diretoria'/'gestor'/'tl') ou '42501'. Alvos: positivos em gente SEM ajuste ainda (c_sem p/ diretoria
-- = "qualquer corretor", c_a2 da equipe A p/ gestor e TL); negativos sempre em c_a1 (equipe A, org A).
CREATE TEMP TABLE matriz(papel text, uid uuid, role text, ver text, alvo uuid, campo text, valor numeric, ajustar text);
INSERT INTO matriz VALUES
  ('diretoria',       pg_temp.id('adm'),    'authenticated', 'c_a1,c_b1,c_sem', pg_temp.id('c_sem'), 'vgc',        100000, 'diretoria'),
  ('gestor_equipe',   pg_temp.id('gest_a'), 'authenticated', 'c_a1',            pg_temp.id('c_a2'),  'captacoes',  12,     'gestor'),
  ('tl_equipe',       pg_temp.id('tl_a'),   'authenticated', 'c_a1',            pg_temp.id('c_a2'),  'transacoes', 9,      'tl'),
  ('gestor_outra',    pg_temp.id('gest_b'), 'authenticated', 'c_b1',            pg_temp.id('c_a1'),  'vgc',        1,      '42501'),
  ('tl_outra',        pg_temp.id('tl_b'),   'authenticated', 'c_b1',            pg_temp.id('c_a1'),  'vgc',        1,      '42501'),
  ('corretor',        pg_temp.id('c_a1'),   'authenticated', 'E:42501',         pg_temp.id('c_a1'),  'vgc',        999999, '42501'),
  ('locacao',         pg_temp.id('loc'),    'authenticated', 'E:42501',         pg_temp.id('c_a1'),  'vgc',        1,      '42501'),
  ('admin_outra_org', pg_temp.id('adm_b'),  'authenticated', 'c_orgb',          pg_temp.id('c_a1'),  'vgc',        1,      '42501'),
  ('anon',            NULL,      'anon',          'E:42501',         pg_temp.id('c_a1'),  'vgc',        1,      '42501');
GRANT SELECT ON matriz, pessoas TO authenticated, anon;

-- ler (9): metas_quadro_ajustes_ler devolve SÓ o escopo de cada papel; corretor/locação/anon = 42501.
DO $$ DECLARE l record; v text; BEGIN
  FOR l IN SELECT * FROM matriz LOOP
    PERFORM pg_temp.as_user(l.uid, l.role);
    v := pg_temp.quem('SELECT public.metas_quadro_ajustes_ler(2027)', 'ajustes');
    RESET ROLE;
    -- anon: além do 42501, nem tem EXECUTE (REVOKE … FROM PUBLIC, anon).
    PERFORM pg_temp.ok(v = l.ver AND (l.papel <> 'anon' OR NOT has_function_privilege('anon',
                       'public.metas_quadro_ajustes_ler(integer, uuid)', 'EXECUTE')), 'ler: ' || l.papel);
  END LOOP; END $$;

-- histórico (9): metas_quadro_historico_ler, mesmo escopo.
DO $$ DECLARE l record; v text; BEGIN
  FOR l IN SELECT * FROM matriz LOOP
    PERFORM pg_temp.as_user(l.uid, l.role);
    v := pg_temp.quem('SELECT public.metas_quadro_historico_ler(2027)', 'itens');
    RESET ROLE;
    PERFORM pg_temp.ok(v = l.ver AND (l.papel <> 'anon' OR NOT has_function_privilege('anon',
                       'public.metas_quadro_historico_ler(integer, uuid)', 'EXECUTE')), 'historico: ' || l.papel);
  END LOOP; END $$;

-- ajustar, negativos (6): 42501 E nada gravado (foto das tabelas igual antes/depois de cada chamada).
CREATE TEMP TABLE foto_seed AS SELECT pg_temp.foto() AS f;
DO $$ DECLARE l record; e text; antes text; BEGIN
  FOR l IN SELECT * FROM matriz WHERE ajustar = '42501' LOOP
    antes := pg_temp.foto();
    PERFORM pg_temp.as_user(l.uid, l.role);
    e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, %L, %s)', l.alvo, l.campo, l.valor));
    RESET ROLE;
    PERFORM pg_temp.ok(e = '42501' AND pg_temp.foto() = antes
                       AND (l.papel <> 'anon' OR NOT has_function_privilege('anon',
                            'public.metas_quadro_ajustar(uuid, integer, text, numeric)', 'EXECUTE')),
                       'ajustar: ' || l.papel);
  END LOOP; END $$;
-- nada gravado (1): depois de TODAS as negativas, as tabelas seguem exatamente como o seed (4 ajustes, 8 históricos).
SELECT pg_temp.ok((SELECT f FROM foto_seed) = pg_temp.foto() AND pg_temp.foto() LIKE '4/8/%', 'negativas_nada_gravado');

-- ajustar, positivos (3): grava o ajuste com quem e papel decidido pelo servidor + exatamente 1 linha de histórico.
DO $$ DECLARE l record; e text; h0 bigint; BEGIN
  FOR l IN SELECT * FROM matriz WHERE ajustar <> '42501' LOOP
    SELECT count(*) INTO h0 FROM public.metas_quadro_historico;
    PERFORM pg_temp.as_user(l.uid, l.role);
    e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, %L, %s)', l.alvo, l.campo, l.valor));
    RESET ROLE;
    -- Mesmo caso: valor PERSISTIDO na coluna editada + autor/papel da linha + 1 linha de histórico NULL -> valor.
    PERFORM pg_temp.ok(e IS NULL
      AND (SELECT count(*) FROM public.metas_quadro_historico) = h0 + 1
      AND EXISTS (SELECT 1 FROM public.metas_quadro_historico h
                   WHERE h.user_id = l.alvo AND h.campo = l.campo AND h.valor_antes IS NULL
                     AND h.valor_depois = l.valor AND h.por = l.uid AND h.por_papel = l.ajustar)
      AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a
                   WHERE a.user_id = l.alvo AND a.ano = 2027 AND a.updated_by = l.uid AND a.updated_por_papel = l.ajustar
                     AND (to_jsonb(a) ->> l.campo)::numeric = l.valor),
      'ajustar: ' || l.papel);
  END LOOP; END $$;

-- EFEITOS DE LEITURA (3): pedir a equipe alheia de propósito = 42501; a leitura geral não traz ninguém de fora.
DO $$ DECLARE a text; b text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  a := pg_temp.quem(format('SELECT public.metas_quadro_ajustes_ler(2027, %L::uuid)', pg_temp.id('eqb')), 'ajustes');
  b := pg_temp.quem('SELECT public.metas_quadro_ajustes_ler(2027)', 'ajustes');
  RESET ROLE;
  PERFORM pg_temp.ok(a = 'E:42501' AND position('c_b1' IN b) = 0 AND position('c_sem' IN b) = 0
                     AND b LIKE '%c_a2%', 'ler_gestor_nao_ve_outra_equipe');
END $$;
DO $$ DECLARE a text; b text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('tl_a'));
  a := pg_temp.quem(format('SELECT public.metas_quadro_ajustes_ler(2027, %L::uuid)', pg_temp.id('eqb')), 'ajustes');
  b := pg_temp.quem('SELECT public.metas_quadro_ajustes_ler(2027)', 'ajustes');
  RESET ROLE;
  PERFORM pg_temp.ok(a = 'E:42501' AND position('c_b1' IN b) = 0 AND position('c_sem' IN b) = 0
                     AND b LIKE '%c_a1%', 'ler_tl_nao_ve_outra_equipe');
END $$;
DO $$ DECLARE a text; b text; c text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm_b'));
  a := pg_temp.quem(format('SELECT public.metas_quadro_ajustes_ler(2027, %L::uuid)', pg_temp.id('eqa')), 'ajustes');
  b := pg_temp.quem('SELECT public.metas_quadro_ajustes_ler(2027)', 'ajustes');
  c := pg_temp.quem('SELECT public.metas_quadro_historico_ler(2027)', 'itens');
  RESET ROLE;
  PERFORM pg_temp.ok(a = 'E:42501' AND b = 'c_orgb' AND c = 'c_orgb', 'ler_admin_outra_nao_ve_org_a');
END $$;

-- REGRAS (13) ---------------------------------------------------------------------------------------------------------
-- Negativas de valor: diretoria (pode ajustar), alvo c_a2; erro 22023 e nada gravado.
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; e3 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgv'', -1)', pg_temp.id('c_a2')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''captacoes'', -0.5)', pg_temp.id('c_a2')));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '22023' AND e2 = '22023' AND pg_temp.foto() = f, 'valor_negativo_recusa');
END $$;
DO $$ DECLARE f text := pg_temp.foto(); e text[]; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := ARRAY[
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 1e12)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgv'', 1e14)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 1e10 + 1)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''captacoes'', 1000001)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', 1000001)', pg_temp.id('c_a2')))];
  RESET ROLE;
  PERFORM pg_temp.ok(e = ARRAY['22023', '22023', '22023', '22023', '22023'] AND pg_temp.foto() = f,
                     'valor_acima_do_teto_recusa');
END $$;
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''comissao'', 1)', pg_temp.id('c_a2')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, NULL, 1)', pg_temp.id('c_a2')));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '22023' AND e2 = '22023' AND pg_temp.foto() = f, 'campo_desconhecido_recusa');
END $$;
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; e3 text; e4 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2025, ''vgc'', 1)', pg_temp.id('c_a2')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2101, ''vgc'', 1)', pg_temp.id('c_a2')));
  e3 := pg_temp.err('SELECT public.metas_quadro_ajustes_ler(2025)');
  e4 := pg_temp.err('SELECT public.metas_quadro_historico_ler(NULL)');
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '22023' AND e2 = '22023' AND e3 = '22023' AND e4 = '22023' AND pg_temp.foto() = f,
                     'ano_invalido_recusa');
END $$;
-- Diretoria da A tentando o corretor da B (e o histórico dele): 42501 e o ajuste da B intacto.
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 1)', pg_temp.id('c_orgb')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_historico_ler(2027, %L::uuid)', pg_temp.id('c_orgb')));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '42501' AND e2 = '42501' AND pg_temp.foto() = f
    AND (SELECT vgc FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_orgb')) = 50000, 'alvo_fora_da_org_recusa');
END $$;
-- Gestor da A: corretor da equipe B e quem está sem equipe = 42501; histórico de c_b1 também.
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; e3 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 1)', pg_temp.id('c_b1')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 1)', pg_temp.id('c_sem')));
  e3 := pg_temp.err(format('SELECT public.metas_quadro_historico_ler(2027, %L::uuid)', pg_temp.id('c_b1')));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '42501' AND e2 = '42501' AND e3 = '42501' AND pg_temp.foto() = f,
                     'gestor_fora_da_equipe_recusa');
END $$;
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; e3 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('tl_a'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 1)', pg_temp.id('c_b1')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 1)', pg_temp.id('c_sem')));
  e3 := pg_temp.err(format('SELECT public.metas_quadro_historico_ler(2027, %L::uuid)', pg_temp.id('c_b1')));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '42501' AND e2 = '42501' AND e3 = '42501' AND pg_temp.foto() = f,
                     'tl_fora_da_equipe_recusa');
END $$;
-- NULL apaga o ajuste daquele campo (volta ao original) e registra antes -> NULL; os outros campos ficam.
DO $$ DECLARE e text; h0 bigint; BEGIN
  SELECT count(*) INTO h0 FROM public.metas_quadro_historico;
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgv'', NULL)', pg_temp.id('c_a1')));
  RESET ROLE;
  PERFORM pg_temp.ok(e IS NULL
    AND (SELECT count(*) FROM public.metas_quadro_historico) = h0 + 1
    AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a WHERE a.user_id = pg_temp.id('c_a1') AND a.vgv IS NULL
                  AND a.captacoes = 10 AND a.vgc = 120000)
    AND EXISTS (SELECT 1 FROM public.metas_quadro_historico h WHERE h.user_id = pg_temp.id('c_a1') AND h.campo = 'vgv'
                  AND h.valor_antes = 4000000 AND h.valor_depois IS NULL AND h.por = pg_temp.id('adm') AND h.por_papel = 'diretoria'),
    'valor_null_remove_ajuste_e_registra');
END $$;
-- Histórico guarda antes/depois/quem/papel/quando, no banco E na leitura da função (diretoria e gestor da equipe).
DO $$ DECLARE e text; j jsonb; jg jsonb; t0 timestamptz := now(); BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 650000.499)', pg_temp.id('c_a1')));
  j := public.metas_quadro_historico_ler(2027, pg_temp.id('c_a1'));
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  jg := public.metas_quadro_historico_ler(2027, pg_temp.id('c_a1'));
  RESET ROLE;
  PERFORM pg_temp.ok(e IS NULL
    AND j -> 'itens' -> 1 ->> 'campo' = 'ticket' AND j -> 'itens' -> 1 ->> 'origem' = 'manual'
    AND (j -> 'itens' -> 1 ->> 'valor_antes')::numeric = 500000
    AND (j -> 'itens' -> 1 ->> 'valor_depois')::numeric = 650000.50
    AND (j -> 'itens' -> 1 ->> 'por')::uuid = pg_temp.id('adm')
    AND j -> 'itens' -> 1 ->> 'por_papel' = 'diretoria'
    AND coalesce(j -> 'itens' -> 1 ->> 'por_nome', '') <> ''
    AND (j -> 'itens' -> 1 ->> 'em')::timestamptz >= t0
    AND jsonb_array_length(j -> 'itens') = 8      -- 5 do seed + vgv NULL + ticket + vgv recalculado
    AND jg -> 'itens' -> 1 = j -> 'itens' -> 1,   -- gestor da equipe vê o mesmo histórico de c_a1
    'historico_guarda_antes_depois_quem_papel_quando');
END $$;
-- Último ajuste: diretoria mexe, depois o gestor da equipe mexe; a leitura mostra o gestor (nome + papel + data)
-- e o histórico mostra os dois.
DO $$ DECLARE e1 text; e2 text; j jsonb; hs jsonb; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 130000)', pg_temp.id('c_a1')));
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 125000)', pg_temp.id('c_a1')));
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  SELECT x INTO j FROM jsonb_array_elements(public.metas_quadro_ajustes_ler(2027) -> 'ajustes') x
   WHERE (x ->> 'user_id')::uuid = pg_temp.id('c_a1');
  hs := public.metas_quadro_historico_ler(2027, pg_temp.id('c_a1'));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 IS NULL AND e2 IS NULL
    AND (j ->> 'updated_by')::uuid = pg_temp.id('gest_a') AND j ->> 'updated_por_papel' = 'gestor'
    AND coalesce(j ->> 'updated_by_nome', '') <> '' AND j ->> 'updated_at' IS NOT NULL
    AND (j ->> 'vgc')::numeric = 125000
    AND hs -> 'itens' -> 0 ->> 'por_papel' = 'gestor' AND hs -> 'itens' -> 1 ->> 'por_papel' = 'diretoria',
    'ultimo_ajuste_mostra_quem_e_papel');
END $$;
-- Mesmo valor (e apagar o que já está vazio) não grava histórico nem troca o "último ajuste por".
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('tl_a'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''captacoes'', 10)', pg_temp.id('c_a1')));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', NULL)', pg_temp.id('c_a2')));  -- já vazio
  RESET ROLE;
  PERFORM pg_temp.ok(e1 IS NULL AND e2 IS NULL AND pg_temp.foto() = f, 'mesmo_valor_nao_duplica_historico');
END $$;
-- Ninguém lê nem grava direto nas tabelas: nem a diretoria (authenticated), nem anon.
-- SELECT direto nas DUAS tabelas: diretoria (authenticated), corretor (authenticated) e anon = 42501.
DO $$ DECLARE e text[] := '{}'; u record; t text; BEGIN
  FOR u IN SELECT * FROM (VALUES (pg_temp.id('adm'), 'authenticated'), (pg_temp.id('c_a1'), 'authenticated'),
                                 (NULL::uuid, 'anon')) x(uid, role) LOOP
    FOREACH t IN ARRAY ARRAY['metas_quadro_ajuste', 'metas_quadro_historico'] LOOP
      PERFORM pg_temp.as_user(u.uid, u.role);
      e := e || pg_temp.err(format('SELECT 1 FROM public.%I LIMIT 1', t));
      RESET ROLE;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.ok(e = array_fill('42501'::text, ARRAY[6]), 'authenticated_sem_select_direto');
END $$;
-- INSERT/UPDATE/DELETE direto nas DUAS tabelas, por diretoria (authenticated) e anon = 42501 e nada gravado.
DO $$ DECLARE f text := pg_temp.foto(); e text[] := '{}'; u record; BEGIN
  FOR u IN SELECT * FROM (VALUES (pg_temp.id('adm'), 'authenticated'), (NULL::uuid, 'anon')) x(uid, role) LOOP
    PERFORM pg_temp.as_user(u.uid, u.role);
    e := e || pg_temp.err(format('INSERT INTO public.metas_quadro_ajuste (organization_id, ano, user_id, vgc, updated_por_papel)'
                                 ' VALUES (%L, 2027, %L, 1, ''diretoria'')', pg_temp.id('org_a'), pg_temp.id('c_a2')));
    e := e || pg_temp.err(format('INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, por_papel)'
                                 ' VALUES (%L, 2027, %L, ''vgc'', ''diretoria'')', pg_temp.id('org_a'), pg_temp.id('c_a2')));
    e := e || pg_temp.err('UPDATE public.metas_quadro_ajuste SET vgc = 1');
    e := e || pg_temp.err('UPDATE public.metas_quadro_historico SET valor_depois = 1');
    e := e || pg_temp.err('DELETE FROM public.metas_quadro_ajuste');
    e := e || pg_temp.err('DELETE FROM public.metas_quadro_historico');
    RESET ROLE;
  END LOOP;
  PERFORM pg_temp.ok(e = array_fill('42501'::text, ARRAY[12]) AND pg_temp.foto() = f, 'authenticated_sem_insert_direto');
END $$;
-- Duas camadas, cada uma provada sozinha nas DUAS tabelas:
--  (1) ACL: anon/authenticated sem NENHUM privilégio de tabela (catálogo);
--  (2) RLS ligada + policy RESTRICTIVE por organização: mesmo se alguém der GRANT por engano e abrir uma policy
--      permissiva, cada imobiliária só enxerga as próprias linhas. Ensaio feito num bloco desfeito (nada fica).
DO $$ DECLARE acl bool; pol bool; va text := ''; vb text := ''; BEGIN
  SELECT bool_and(NOT has_table_privilege(r, 'public.' || t, p)) INTO acl
    FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['metas_quadro_ajuste', 'metas_quadro_historico']) t,
         unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p;
  SELECT count(*) = 2 AND bool_and(c.relrowsecurity) INTO pol
    FROM pg_class c WHERE c.oid IN ('public.metas_quadro_ajuste'::regclass, 'public.metas_quadro_historico'::regclass);
  pol := pol AND (SELECT count(*) = 2 AND bool_and(pl.permissive = 'RESTRICTIVE' AND pl.cmd = 'ALL'
                         AND pl.roles = '{authenticated}' AND pl.qual LIKE '%organization_id = ( SELECT current_org_id()%'
                         AND pl.with_check LIKE '%organization_id = ( SELECT current_org_id()%')
                    FROM pg_policies pl WHERE pl.schemaname = 'public'
                     AND pl.tablename IN ('metas_quadro_ajuste', 'metas_quadro_historico'))
             AND NOT EXISTS (SELECT 1 FROM pg_policies pl WHERE pl.schemaname = 'public' AND pl.permissive = 'PERMISSIVE'
                              AND pl.tablename IN ('metas_quadro_ajuste', 'metas_quadro_historico'));
  BEGIN
    GRANT SELECT ON public.metas_quadro_ajuste, public.metas_quadro_historico TO authenticated;
    CREATE POLICY mq_teste_aberta ON public.metas_quadro_ajuste FOR SELECT TO authenticated USING (true);
    CREATE POLICY mq_teste_aberta ON public.metas_quadro_historico FOR SELECT TO authenticated USING (true);
    PERFORM pg_temp.as_user(pg_temp.id('adm'));
    va := (SELECT string_agg(DISTINCT o.rotulo, ',' ORDER BY o.rotulo) FROM public.metas_quadro_ajuste a
             JOIN ids o ON o.uid = a.organization_id)
       || '|' || (SELECT string_agg(DISTINCT o.rotulo, ',' ORDER BY o.rotulo) FROM public.metas_quadro_historico h
             JOIN ids o ON o.uid = h.organization_id);
    PERFORM pg_temp.as_user(pg_temp.id('adm_b'));
    vb := (SELECT string_agg(DISTINCT o.rotulo, ',' ORDER BY o.rotulo) FROM public.metas_quadro_ajuste a
             JOIN ids o ON o.uid = a.organization_id)
       || '|' || (SELECT string_agg(DISTINCT o.rotulo, ',' ORDER BY o.rotulo) FROM public.metas_quadro_historico h
             JOIN ids o ON o.uid = h.organization_id);
    RESET ROLE;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'desfaz';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  PERFORM pg_temp.ok(acl AND pol AND va = 'org_a|org_a' AND vb = 'org_b|org_b'
                     AND NOT has_table_privilege('authenticated', 'public.metas_quadro_ajuste', 'SELECT')
                     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'mq_teste_aberta'),
                     'acl_sem_grant_e_rls_restritiva_por_org');
END $$;

-- RECÁLCULO AUTOMÁTICO (4; decisão de Denis 09/12, substitui R5). Corretor c_a3 da equipe A com meta oficial
-- (transações 20, VGC 100.000, ticket 400.000). Os números esperados ficam numa ÚNICA linha JSON (RECALC_CASOS),
-- que o vitest src/lib/metas-2027/metas-quadro-recalculo.test.ts também lê e confere com regras.ts
-- (metaOficialDoPlano): a fórmula do banco tem de bater com a do Meu Plano.
CREATE TEMP TABLE recalc AS SELECT
  '{"transacoes": 30, "vgv_t": 6000000, "vgc_t": 150000, "ticket": 500000, "vgv_k": 7500000, "vgc_manual": 160000, "ticket2": 450000, "vgv_k2": 6750000, "ticket_zero": 0, "vgv_zero": 0}'::jsonb AS c; -- RECALC_CASOS
CREATE FUNCTION pg_temp.rc(_k text) RETURNS numeric LANGUAGE sql AS $$ SELECT (c ->> _k)::numeric FROM recalc $$;
GRANT SELECT ON recalc TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.rc(text) TO authenticated, anon;
CREATE FUNCTION pg_temp.aj(_campo text) RETURNS numeric LANGUAGE sql AS $$
  SELECT CASE _campo WHEN 'vgv' THEN vgv WHEN 'vgc' THEN vgc WHEN 'ticket' THEN ticket WHEN 'transacoes' THEN transacoes END
    FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a3') AND ano = 2027 $$;
-- Ajustou transações -> VGV = (transações ÷ 2) × ticket original e VGC = transações × (VGC orig ÷ transações orig).
DO $$ DECLARE e text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', %s)',
                          pg_temp.id('c_a3'), pg_temp.rc('transacoes')));
  RESET ROLE;
  PERFORM pg_temp.ok(e IS NULL AND pg_temp.aj('transacoes') = pg_temp.rc('transacoes')
    AND pg_temp.aj('vgv') = pg_temp.rc('vgv_t') AND pg_temp.aj('vgc') = pg_temp.rc('vgc_t'),
    'editar_transacoes_recalcula_vgv_vgc');
END $$;
-- Ajustou ticket -> VGV recalcula com as transações ajustadas; VGC fica.
DO $$ DECLARE e text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', %s)',
                          pg_temp.id('c_a3'), pg_temp.rc('ticket')));
  RESET ROLE;
  PERFORM pg_temp.ok(e IS NULL AND pg_temp.aj('vgv') = pg_temp.rc('vgv_k') AND pg_temp.aj('vgc') = pg_temp.rc('vgc_t'),
    'editar_ticket_recalcula_vgv');
END $$;
-- VGC digitado à mão depois do recálculo vale; um novo ticket recalcula só o VGV e não apaga o VGC manual.
DO $$ DECLARE e1 text; e2 text; v1 numeric; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('tl_a'));
  e1 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', %s)',
                           pg_temp.id('c_a3'), pg_temp.rc('vgc_manual')));
  RESET ROLE;
  v1 := pg_temp.aj('vgc');
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e2 := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', %s)',
                           pg_temp.id('c_a3'), pg_temp.rc('ticket2')));
  RESET ROLE;
  PERFORM pg_temp.ok(e1 IS NULL AND e2 IS NULL AND v1 = pg_temp.rc('vgc_manual')
    AND pg_temp.aj('vgc') = pg_temp.rc('vgc_manual') AND pg_temp.aj('vgv') = pg_temp.rc('vgv_k2'),
    'vgc_manual_depois_do_recalculo_prevalece');
END $$;
-- Histórico: o que foi digitado = 'manual'; o que a regra mudou = 'recalculado' (no banco e na leitura da função).
DO $$ DECLARE j jsonb; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  j := public.metas_quadro_historico_ler(2027, pg_temp.id('c_a3'));
  RESET ROLE;
  PERFORM pg_temp.ok(
    (SELECT string_agg(h.campo || ':' || h.origem, ',' ORDER BY h.id) FROM public.metas_quadro_historico h
      WHERE h.user_id = pg_temp.id('c_a3'))
      = 'transacoes:manual,vgv:recalculado,vgc:recalculado,ticket:manual,vgv:recalculado,vgc:manual,ticket:manual,vgv:recalculado'
    AND jsonb_array_length(j -> 'itens') = 8
    AND (SELECT count(*) FROM jsonb_array_elements(j -> 'itens') x WHERE x ->> 'origem' = 'recalculado') = 4
    AND j -> 'itens' -> 0 ->> 'campo' = 'vgv' AND j -> 'itens' -> 0 ->> 'origem' = 'recalculado',
    'historico_marca_recalculado');
END $$;
-- (revisão 1, item 2a) Ticket ZERO com 30 transações: o VGV recalculado anterior não pode ficar (era 6.750.000).
-- Conta = (30 ÷ 2) × 0 = R$ 0, origem 'recalculado'; o VGC digitado à mão continua.
DO $$ DECLARE e text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', %s)',
                          pg_temp.id('c_a3'), pg_temp.rc('ticket_zero')));
  RESET ROLE;
  PERFORM pg_temp.ok(e IS NULL AND pg_temp.aj('ticket') = 0 AND pg_temp.aj('vgv') = pg_temp.rc('vgv_zero')
    AND pg_temp.aj('vgc') = pg_temp.rc('vgc_manual')
    AND (SELECT h.valor_antes = pg_temp.rc('vgv_k2') AND h.valor_depois = pg_temp.rc('vgv_zero') AND h.origem = 'recalculado'
           FROM public.metas_quadro_historico h WHERE h.user_id = pg_temp.id('c_a3') AND h.campo = 'vgv'
          ORDER BY h.id DESC LIMIT 1),
    'ticket_zero_recalcula_vgv_sem_manter_obsoleto');
END $$;
-- (2b) SEM meta oficial (c_a2 não tem plano): ticket + transações recalculam o VGV (conta possível só com os ajustes);
-- VGC não tem base. VGC digitado à mão depois; limpar transações: VGV recalculado obsoleto volta ao original (NULL),
-- VGC manual FICA (não há base para recalculá-lo). Histórico distingue manual × recalculado.
DO $$ DECLARE e text[]; h0 bigint; BEGIN
  SELECT coalesce(max(id), 0) INTO h0 FROM public.metas_quadro_historico;
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e := ARRAY[
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 300000)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', 10)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 30000)', pg_temp.id('c_a2'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', NULL)', pg_temp.id('c_a2')))];
  RESET ROLE;
  PERFORM pg_temp.ok(e = ARRAY[NULL, NULL, NULL, NULL]::text[]
    AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a WHERE a.user_id = pg_temp.id('c_a2')
                  AND a.transacoes IS NULL AND a.ticket = 300000 AND a.vgv IS NULL AND a.vgc = 30000
                  AND NOT a.vgc_recalculado AND NOT a.vgv_recalculado)
    AND (SELECT string_agg(h.campo || ':' || coalesce(h.valor_antes::text, '-') || '>' || coalesce(h.valor_depois::text, '-')
                           || ':' || h.origem, ',' ORDER BY h.id)
           FROM public.metas_quadro_historico h WHERE h.user_id = pg_temp.id('c_a2') AND h.id > h0)
      -- c_a2 já tinha transações 9 (positivo do TL acima): o ticket já fecha a conta (9 ÷ 2 × 300.000).
      = 'ticket:->300000.00:manual,vgv:->1350000.00:recalculado,transacoes:9>10:manual,'
        'vgv:1350000.00>1500000.00:recalculado,vgc:->30000.00:manual,transacoes:10>-:manual,vgv:1500000.00>-:recalculado',
    'sem_meta_oficial_limpar_transacoes_preserva_vgc_manual');
END $$;
-- (2c) Plano PARCIAL (c_a4: mesmas respostas do c_a3, ticket 400.000 nas respostas, mas SEM meta oficial) × meta
-- oficial (c_a3), com os MESMOS ajustes (transações 30, ticket limpo). Pela R7 o original do parcial é "—": o ticket
-- das respostas NÃO vira base. c_a3 (oficial): VGV = (30 ÷ 2) × 400.000 do original. c_a4 (parcial): nada recalcula.
-- Depois, ticket 500.000 no parcial recalcula; limpar o ticket devolve o VGV derivado ao original (NULL), nunca
-- 6.000.000 vindo do plano parcial. Nada é escrito no Meu Plano (carreira_plano intacto).
DO $$ DECLARE e text[]; cp0 text; v_a3 numeric; v_a4_1 numeric; v_a4_2 numeric; BEGIN
  SELECT md5(string_agg(c::text, '|' ORDER BY c.user_id)) INTO cp0 FROM public.carreira_plano c
   WHERE c.user_id IN (pg_temp.id('c_a3'), pg_temp.id('c_a4'));
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := ARRAY[
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', NULL)', pg_temp.id('c_a3'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', %s)', pg_temp.id('c_a4'),
                       pg_temp.rc('transacoes')))];
  RESET ROLE;
  v_a3 := pg_temp.aj('vgv');
  SELECT vgv INTO v_a4_1 FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a4');
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', %s)', pg_temp.id('c_a4'),
                               pg_temp.rc('ticket')));
  RESET ROLE;
  SELECT vgv INTO v_a4_2 FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a4');
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', NULL)', pg_temp.id('c_a4')));
  RESET ROLE;
  PERFORM pg_temp.ok(e = ARRAY[NULL, NULL, NULL, NULL]::text[]
    AND v_a3 = pg_temp.rc('vgv_t') AND v_a4_1 IS NULL AND v_a4_2 = pg_temp.rc('vgv_k')
    AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a WHERE a.user_id = pg_temp.id('c_a4')
                  AND a.transacoes = pg_temp.rc('transacoes') AND a.ticket IS NULL AND a.vgv IS NULL AND a.vgc IS NULL)
    AND (SELECT md5(string_agg(c::text, '|' ORDER BY c.user_id)) FROM public.carreira_plano c
          WHERE c.user_id IN (pg_temp.id('c_a3'), pg_temp.id('c_a4'))) = cp0,
    'plano_parcial_nao_usa_ticket_das_respostas');
END $$;

-- (revisão 2, item 1) Conta que dá o MESMO valor do VGV digitado à mão não troca a origem: continua manual, sem
-- histórico novo; perder a base depois NÃO apaga o manual. Controle: um VGV realmente derivado volta ao original (NULL)
-- quando a base some. c_a4 (sem meta oficial) chega aqui com transações 30 e ticket vazio (caso anterior).
DO $$ DECLARE e text[]; h0 bigint; v_igual numeric; rec_igual boolean; v_limpo numeric; v_der numeric; BEGIN
  SELECT coalesce(max(id), 0) INTO h0 FROM public.metas_quadro_historico;
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := ARRAY[
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgv'', 6000000)', pg_temp.id('c_a4'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 400000)', pg_temp.id('c_a4')))];
  RESET ROLE;
  SELECT vgv, vgv_recalculado INTO v_igual, rec_igual FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a4');
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', NULL)', pg_temp.id('c_a4')));
  RESET ROLE;
  SELECT vgv INTO v_limpo FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a4');
  -- Controle: ticket 500.000 -> VGV derivado (30 ÷ 2) × 500.000 = 7.500.000; limpar o ticket -> volta ao original.
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', 500000)', pg_temp.id('c_a4')));
  RESET ROLE;
  SELECT vgv INTO v_der FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a4');
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''ticket'', NULL)', pg_temp.id('c_a4')));
  RESET ROLE;
  PERFORM pg_temp.ok(e = ARRAY[NULL, NULL, NULL, NULL, NULL]::text[]
    AND v_igual = 6000000 AND rec_igual = false AND v_limpo = 6000000 AND v_der = 7500000
    AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a WHERE a.user_id = pg_temp.id('c_a4')
                  AND a.vgv IS NULL AND NOT a.vgv_recalculado AND a.ticket IS NULL)
    AND (SELECT string_agg(h.campo || ':' || coalesce(h.valor_antes::text, '-') || '>' || coalesce(h.valor_depois::text, '-')
                           || ':' || h.origem, ',' ORDER BY h.id)
           FROM public.metas_quadro_historico h WHERE h.user_id = pg_temp.id('c_a4') AND h.id > h0)
      = 'vgv:->6000000.00:manual,ticket:->400000.00:manual,ticket:400000.00>-:manual,'
        'ticket:->500000.00:manual,vgv:6000000.00>7500000.00:recalculado,'
        'ticket:500000.00>-:manual,vgv:7500000.00>-:recalculado',
    'conta_igual_ao_vgv_manual_preserva_origem_e_valor');
END $$;
-- (revisão 2, item 1, VGC) Mesma regra no VGC, com base oficial (c_a3: VGC 100.000 ÷ 20 transações = 5.000 cada).
-- VGC manual 175.000; transações 35 dá a MESMA conta -> continua manual, sem histórico de VGC; limpar transações NÃO
-- apaga o manual. Controle: transações 40 -> VGC derivado 200.000; limpar transações -> volta ao original (NULL).
DO $$ DECLARE e text[]; h0 bigint; c_igual numeric; rec_igual boolean; c_limpo numeric; c_der numeric; BEGIN
  SELECT coalesce(max(id), 0) INTO h0 FROM public.metas_quadro_historico;
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e := ARRAY[
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''vgc'', 175000)', pg_temp.id('c_a3'))),
    pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', 35)', pg_temp.id('c_a3')))];
  RESET ROLE;
  SELECT vgc, vgc_recalculado INTO c_igual, rec_igual FROM public.metas_quadro_ajuste WHERE user_id = pg_temp.id('c_a3');
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', NULL)', pg_temp.id('c_a3')));
  RESET ROLE;
  c_limpo := pg_temp.aj('vgc');
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', 40)', pg_temp.id('c_a3')));
  RESET ROLE;
  c_der := pg_temp.aj('vgc');
  PERFORM pg_temp.as_user(pg_temp.id('gest_a'));
  e := e || pg_temp.err(format('SELECT public.metas_quadro_ajustar(%L::uuid, 2027, ''transacoes'', NULL)', pg_temp.id('c_a3')));
  RESET ROLE;
  PERFORM pg_temp.ok(e = ARRAY[NULL, NULL, NULL, NULL, NULL]::text[]
    AND c_igual = 175000 AND rec_igual = false AND c_limpo = 175000 AND c_der = 200000
    AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a WHERE a.user_id = pg_temp.id('c_a3')
                  AND a.vgc IS NULL AND NOT a.vgc_recalculado AND a.transacoes IS NULL)
    AND (SELECT string_agg(coalesce(h.valor_antes::text, '-') || '>' || coalesce(h.valor_depois::text, '-')
                           || ':' || h.origem, ',' ORDER BY h.id)
           FROM public.metas_quadro_historico h WHERE h.user_id = pg_temp.id('c_a3') AND h.campo = 'vgc' AND h.id > h0)
      = '160000.00>175000.00:manual,175000.00>200000.00:recalculado,200000.00>-:recalculado',
    'conta_igual_ao_vgc_manual_preserva_origem_e_valor');
END $$;

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
