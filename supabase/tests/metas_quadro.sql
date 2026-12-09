-- Suíte SQL da migration 20270401120000 — Metas 2027 — Corretor × Imobiliária, F1 (t_9c25788e; spec t_5dadbee1 §11 F1).
-- Rode SEMPRE pelo kit (fabrica/kit-testes/runner-sql.sh v3), numa transação desfeita, em banco descartável:
--   PSQL=... bash runner-sql.sh supabase/tests/metas_quadro.sql 48 supabase/tests/metas_quadro.catalogo.txt \
--     supabase/tests/metas_quadro_fixture.sql supabase/migrations/20270401120000_metas_corretor_x_imobiliaria.sql
-- TOTAL = 48 = 9 papéis × 3 ações (ler, histórico, ajustar) 27 + efeitos de leitura 3 + nada gravado 1 + regras 13
--   + recálculo 4 (decisão de Denis 09/12: editar transações/ticket recalcula VGV/VGC; substitui R5).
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
    PERFORM pg_temp.ok(e IS NULL
      AND (SELECT count(*) FROM public.metas_quadro_historico) = h0 + 1
      AND EXISTS (SELECT 1 FROM public.metas_quadro_historico h
                   WHERE h.user_id = l.alvo AND h.campo = l.campo AND h.valor_antes IS NULL
                     AND h.valor_depois = l.valor AND h.por = l.uid AND h.por_papel = l.ajustar)
      AND EXISTS (SELECT 1 FROM public.metas_quadro_ajuste a
                   WHERE a.user_id = l.alvo AND a.ano = 2027 AND a.updated_by = l.uid AND a.updated_por_papel = l.ajustar),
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
DO $$ DECLARE e1 text; e2 text; e3 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err('SELECT 1 FROM public.metas_quadro_ajuste LIMIT 1');
  e2 := pg_temp.err('SELECT 1 FROM public.metas_quadro_historico LIMIT 1');
  PERFORM pg_temp.as_user(NULL, 'anon');
  e3 := pg_temp.err('SELECT 1 FROM public.metas_quadro_ajuste LIMIT 1');
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '42501' AND e2 = '42501' AND e3 = '42501', 'authenticated_sem_select_direto');
END $$;
DO $$ DECLARE f text := pg_temp.foto(); e1 text; e2 text; e3 text; e4 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('adm'));
  e1 := pg_temp.err(format('INSERT INTO public.metas_quadro_ajuste (organization_id, ano, user_id, vgc, updated_por_papel)'
                           ' VALUES (%L, 2027, %L, 1, ''diretoria'')', pg_temp.id('org_a'), pg_temp.id('c_a2')));
  e2 := pg_temp.err(format('INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, por_papel)'
                           ' VALUES (%L, 2027, %L, ''vgc'', ''diretoria'')', pg_temp.id('org_a'), pg_temp.id('c_a2')));
  e3 := pg_temp.err('UPDATE public.metas_quadro_ajuste SET vgc = 1');
  e4 := pg_temp.err('DELETE FROM public.metas_quadro_historico');
  RESET ROLE;
  PERFORM pg_temp.ok(e1 = '42501' AND e2 = '42501' AND e3 = '42501' AND e4 = '42501' AND pg_temp.foto() = f,
                     'authenticated_sem_insert_direto');
END $$;

-- RECÁLCULO AUTOMÁTICO (4; decisão de Denis 09/12, substitui R5). Corretor c_a3 da equipe A com meta oficial
-- (transações 20, VGC 100.000, ticket 400.000). Os números esperados ficam numa ÚNICA linha JSON (RECALC_CASOS),
-- que o vitest src/lib/metas-2027/metas-quadro-recalculo.test.ts também lê e confere com regras.ts
-- (metaOficialDoPlano): a fórmula do banco tem de bater com a do Meu Plano.
CREATE TEMP TABLE recalc AS SELECT
  '{"transacoes": 30, "vgv_t": 6000000, "vgc_t": 150000, "ticket": 500000, "vgv_k": 7500000, "vgc_manual": 160000, "ticket2": 450000, "vgv_k2": 6750000}'::jsonb AS c; -- RECALC_CASOS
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

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
