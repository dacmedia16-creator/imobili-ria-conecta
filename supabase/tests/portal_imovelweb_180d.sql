-- Suíte portal_imovelweb_180d (cartão t_dc641893, spec t_0bc8ce51 §7 e §12 F1). Rode SEMPRE pelo runner do kit
-- (run-portal-imovelweb-180d.sh). Ordem na transação desfeita: guarda -> migration -> povoar -> rollback ->
-- pos_rollback (regra 11) -> migration (reaplica) -> ESTA suíte (30 verificações).
-- N = 31 = 10 papéis × 1 leitura + 10 papéis × 1 escrita direta negada (42501) + 11 regras (10 aqui + 1 no pos_rollback).
-- Saída: só rótulo, ok/FALHA e contagens. Nada de linha de tabela; dados 100% fictícios.

-- ---------- Semana da suíte (2026-02-02), gravada pelo portal_ingest NOVO ----------
-- Números da spec §3 (anúncio 3009266501: 30d 55 / 180d 416 / total 1231), em anúncios fictícios.
DO $do$ BEGIN PERFORM public.portal_ingest(pg_temp.id('A'), 'imovelweb', '2026-02-02', 'last30',
  '[{"code":"639990001-1","external_id":"3009266501","views":55,"contacts":2,"impressions":600,"from":"2026-01-03","to":"2026-02-02",
     "views_180d":416,"impressions_180d":4160,"contacts_180d":9,"window_180_from":"2025-08-06","window_180_to":"2026-02-02",
     "views_total":1231,"impressions_total":12310,"contacts_total":31},
    {"code":"639990001-2","views":24,"contacts":0,"impressions":240,
     "error_180d":"HTTP 500","views_180d":999,"impressions_180d":999,"contacts_180d":999,
     "views_total":202,"impressions_total":2020,"contacts_total":5},
    {"code":"639990001-3","views":1219,"contacts":4,"impressions":9000,
     "views_total":2771,"impressions_total":27710,"contacts_total":12},
    {"code":"639990003-1","views":10,"contacts":1,"impressions":100,
     "views_180d":80,"impressions_180d":800,"contacts_180d":3,"window_180_from":"2025-08-06","window_180_to":"2026-02-02",
     "views_total":90,"impressions_total":900,"contacts_total":4}]'::jsonb, 4, now()); END $do$;
-- Outro portal na mesma semana (item SEM campos novos, como ZAP/Cliquei Mudei/Chaves na Mão mandam hoje).
DO $do$ BEGIN PERFORM public.portal_ingest(pg_temp.id('A'), 'zap', '2026-02-02', 'unknown',
  '[{"code":"639990001-9","views":33,"contacts":3,"impressions":330}]'::jsonb, 1, now()); END $do$;
-- Outra imobiliária (B), mesmo portal e semana.
DO $do$ BEGIN PERFORM public.portal_ingest(pg_temp.id('B'), 'imovelweb', '2026-02-02', 'last30',
  '[{"code":"639990002-1","views":5,"contacts":0,"impressions":50,
     "views_180d":40,"impressions_180d":400,"contacts_180d":1,"window_180_from":"2025-08-06","window_180_to":"2026-02-02",
     "views_total":60,"impressions_total":600,"contacts_total":2}]'::jsonb, 1, now()); END $do$;

-- Fotografia (superusuário) das linhas da semana: base do "efeito ausente" dos negativos. Usa a linha inteira
-- (to_jsonb, sem id/created_at), então vale com e sem a migration (o controle negativo termina com relatório).
CREATE FUNCTION pg_temp.semana() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg((to_jsonb(s) - 'id' - 'created_at')::text, ';' ORDER BY organization_id, portal, listing_code))
    FROM public.portal_listing_snapshots s WHERE collected_on = '2026-02-02'
     AND organization_id IN (pg_temp.id('A'), pg_temp.id('B')) $$;
CREATE FUNCTION pg_temp.runs() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg(concat_ws('|', organization_id, portal, status, listings_total, listings_ok, listings_error,
           message), ';' ORDER BY organization_id, portal))
    FROM public.portal_collection_runs WHERE collected_on = '2026-02-02'
     AND organization_id IN (pg_temp.id('A'), pg_temp.id('B')) $$;
CREATE TEMP TABLE foto AS SELECT pg_temp.semana() AS semana, pg_temp.runs() AS runs,
  (SELECT count(*) FROM public.portal_listing_snapshots WHERE collected_on = '2026-02-02'
     AND organization_id IN (pg_temp.id('A'), pg_temp.id('B'))) AS n;
GRANT SELECT ON foto TO authenticated, anon;

-- ---------- Matriz §7 (10 papéis) ----------
-- espera_a: o que o papel lê dos anúncios do corretor dono (org A, Imovelweb, semana da suíte):
--   '<linhas>:<soma views_180d>:<soma views_total>:<nº error_180d>:<nº window_180_from>' ou 'e=<SQLSTATE>'.
--   Vê = '3:416:4204:1:1' (3 anúncios; 180d só do -1; total 1231+202+2771; 1 erro de 180d; 1 janela).
-- espera_b: linhas do anúncio da OUTRA imobiliária (B) que o papel lê ('1' só para o admin de B).
-- conjunto/n: o CONJUNTO INTEIRO de linhas que o papel deve enxergar na tabela toda (sem filtro de anúncio, de org,
--   de portal nem de semana; devolução 1 do revisor). Fixture: org A = 9 linhas (8 do dono 639990001-*, nas 3 semanas
--   e no ZAP, + 1 do outro corretor 639990003-1); org B = 1 linha. 'A' = tudo de A; 'A:<prefixo>' = só os anúncios
--   daquele corretor em A; 'B' = tudo de B; 'nada' = nenhuma linha. O esperado é montado como superusuário a partir
--   desta regra (sem usar a RLS) e comparado por chaves E valores (linha inteira em jsonb, inclusive as colunas novas).
CREATE TEMP TABLE matriz(ord int, papel text, k text, espera_a text, espera_b text, conjunto text, n int);
INSERT INTO matriz VALUES
  (1,  'admin',                  'admin',        '3:416:4204:1:1', '0', 'A',             9),
  (2,  'gestor/TL do liderado',  'gestor',       '3:416:4204:1:1', '0', 'A:639990001-',  8),
  (3,  'gestor/TL sem vínculo',  'gestor_sv',    '0:-1:-1:0:0',    '0', 'A:639990003-',  1),
  (4,  'corretor dono',          'dono',         '3:416:4204:1:1', '0', 'A:639990001-',  8),
  (5,  'outro corretor',         'outro',        '0:-1:-1:0:0',    '0', 'A:639990003-',  1),
  (6,  'contratos',              'contratos',    '0:-1:-1:0:0',    '0', 'nada',          0),
  (7,  'corretor da locação',    'corretor_loc', '0:-1:-1:0:0',    '0', 'nada',          0),
  (8,  'vistoria',               'vistoria',     '0:-1:-1:0:0',    '0', 'nada',          0),
  (9,  'outra imobiliária',      'admin_b',      '0:-1:-1:0:0',    '1', 'B',             1),
  (10, 'sem login',              NULL,           'e=42501',        'e=42501', 'e=42501', NULL);
GRANT SELECT ON matriz TO authenticated, anon;
-- Assinatura de um conjunto de linhas: '<nº>:<md5 das linhas inteiras>:<nº com 180d/total/erro>'. Cita as colunas
-- novas pelo nome, então sem a migration vira 'e=42703' (e o esperado também: por isso o oráculo exige esperado sem 'e=').
CREATE FUNCTION pg_temp.assin(_where text) RETURNS text LANGUAGE sql AS $$
  SELECT format($q$SELECT count(*) || ':' || coalesce(md5(string_agg(to_jsonb(s)::text, ';' ORDER BY s.id)), '-') || ':' ||
      count(s.views_180d) || '/' || count(s.views_total) || '/' || count(s.error_180d) || '/' || count(s.window_180_from)
      FROM public.portal_listing_snapshots s WHERE %s$q$, _where) $$;
-- Filtro do esperado (só superusuário o executa) a partir da regra da matriz.
CREATE FUNCTION pg_temp.filtro(_c text) RETURNS text LANGUAGE sql AS $$
  SELECT CASE
    WHEN _c = 'A' THEN format('s.organization_id = %L', pg_temp.id('A'))
    WHEN _c = 'B' THEN format('s.organization_id = %L', pg_temp.id('B'))
    WHEN _c LIKE 'A:%' THEN format('s.organization_id = %L AND s.listing_code LIKE %L', pg_temp.id('A'),
                                   substr(_c, 3) || '%')
    WHEN _c = 'nada' THEN 'false' END $$;
GRANT EXECUTE ON FUNCTION pg_temp.assin(text) TO authenticated, anon;

-- Leitura: 1 por papel (10). Positivo confere os valores novos; negativo = 0 linhas (ou 42501 sem login) e, para
-- outra imobiliária, prova que a consulta funciona (vê a própria linha em B). E, no MESMO caso, o conjunto INTEIRO
-- que o papel enxerga na tabela toda (sem pré-filtro) tem de ser exatamente o da regra: «só o próprio» (dono/outro),
-- «só liderados» (gestor/gestor sem vínculo), A sem B (admin A), B sem A (admin B), nada (locação) e 42501 (sem login).
DO $$ DECLARE l record; _a text; _b text; _vis text; _esp text; BEGIN
  FOR l IN SELECT * FROM matriz ORDER BY ord LOOP
    _esp := CASE WHEN l.conjunto LIKE 'e=%' THEN l.conjunto ELSE pg_temp.v(pg_temp.assin(pg_temp.filtro(l.conjunto))) END;
    PERFORM pg_temp.as_user(pg_temp.id(l.k));
    _vis := pg_temp.v(pg_temp.assin('true'));
    _a := pg_temp.v(format($q$SELECT count(*) || ':' || coalesce(sum(views_180d), -1) || ':' ||
            coalesce(sum(views_total), -1) || ':' || count(error_180d) || ':' || count(window_180_from)
            FROM public.portal_listing_snapshots WHERE organization_id = %L AND portal = 'imovelweb'
             AND collected_on = '2026-02-02' AND listing_code LIKE '639990001-%%'$q$, pg_temp.id('A')));
    _b := pg_temp.v(format($q$SELECT count(*) FROM public.portal_listing_snapshots WHERE organization_id = %L
             AND collected_on = '2026-02-02' AND views_180d IS NOT NULL$q$, pg_temp.id('B')));
    RESET ROLE;
    PERFORM pg_temp.ok(_a = l.espera_a AND _b = l.espera_b AND _vis = _esp
                       AND (l.conjunto LIKE 'e=%' OR (_esp NOT LIKE 'e=%' AND split_part(_esp, ':', 1) = l.n::text)),
                       'ver 180d/total: ' || l.papel);
  END LOOP; END $$;

-- Escrita direta nas colunas novas: 1 por papel (10). Negada com 42501 E a semana continua idêntica (fotografada
-- logo após cada tentativa, como superusuário).
DO $$ DECLARE l record; _e text; BEGIN
  FOR l IN SELECT * FROM matriz ORDER BY ord LOOP
    PERFORM pg_temp.as_user(pg_temp.id(l.k));
    _e := pg_temp.err(format($q$UPDATE public.portal_listing_snapshots SET views_180d = 0, views_total = 0,
             error_total = NULL WHERE organization_id IN (%L, %L) AND collected_on = '2026-02-02'$q$,
             pg_temp.id('A'), pg_temp.id('B')));
    RESET ROLE;
    PERFORM pg_temp.ok(_e = '42501' AND pg_temp.semana() = (SELECT semana FROM foto),
                       'escrita direta negada: ' || l.papel);
  END LOOP; END $$;

-- ---------- 11 regras (10 aqui; a 11ª, rollback, roda no pos_rollback) ----------
-- 1. Grava 180d (números, janela e sem erro) do item completo.
SELECT pg_temp.ok(pg_temp.v($q$SELECT concat_ws('|', views_180d, impressions_180d, contacts_180d, window_180_from,
    window_180_to, coalesce(error_180d, 'sem_erro')) FROM public.portal_listing_snapshots
    WHERE organization_id = pg_temp.id('A') AND portal = 'imovelweb' AND collected_on = '2026-02-02'
      AND listing_code = '639990001-1'$q$) = '416|4160|9|2025-08-06|2026-02-02|sem_erro', 'regra: grava 180d');
-- 2. Grava total (números e sem erro) do item completo.
SELECT pg_temp.ok(pg_temp.v($q$SELECT concat_ws('|', views_total, impressions_total, contacts_total,
    coalesce(error_total, 'sem_erro')) FROM public.portal_listing_snapshots
    WHERE organization_id = pg_temp.id('A') AND portal = 'imovelweb' AND collected_on = '2026-02-02'
      AND listing_code = '639990001-1'$q$) = '1231|12310|31|sem_erro', 'regra: grava total');
-- 3. Linha antiga (gravada antes da migration) fica com as 10 colunas NULL e os 30 dias intactos.
SELECT pg_temp.ok(pg_temp.v($q$SELECT count(*) FILTER (WHERE num_nonnulls(views_180d, impressions_180d, contacts_180d,
      window_180_from, window_180_to, error_180d, views_total, impressions_total, contacts_total, error_total) = 0)
      || ':' || count(*) FROM public.portal_listing_snapshots
    WHERE organization_id = pg_temp.id('A') AND collected_on = '2026-01-05'$q$) = '2:2'
  AND (SELECT linha_antiga FROM base) = (SELECT md5(string_agg(concat_ws('|', listing_code, external_id, broker_id,
      window_kind, window_from, window_to, impressions, views, contacts, contacts_detail, error), ';' ORDER BY listing_code))
      FROM public.portal_listing_snapshots WHERE organization_id = pg_temp.id('A') AND collected_on = '2026-01-05'),
  'regra: linha antiga fica null');
-- 4. Item sem campos novos (outro portal) grava NULL nas 10 colunas e mantém os 30 dias.
SELECT pg_temp.ok(pg_temp.v($q$SELECT num_nonnulls(views_180d, impressions_180d, contacts_180d, window_180_from,
      window_180_to, error_180d, views_total, impressions_total, contacts_total, error_total) || '|' ||
      concat_ws('|', views, contacts, impressions, window_kind) FROM public.portal_listing_snapshots
    WHERE organization_id = pg_temp.id('A') AND portal = 'zap' AND collected_on = '2026-02-02'
      AND listing_code = '639990001-9'$q$) = '0|33|3|330|unknown', 'regra: item sem campos novos grava null');
-- 5. Erro só no 180d: números de 180d descartados (mesmo enviados), erro gravado; total e 30 dias intactos.
SELECT pg_temp.ok(pg_temp.v($q$SELECT concat_ws('|', num_nonnulls(views_180d, impressions_180d, contacts_180d),
      error_180d, views_total, impressions_total, contacts_total, coalesce(error_total, 'sem_erro'), views, contacts,
      impressions, coalesce(error, 'sem_erro')) FROM public.portal_listing_snapshots
    WHERE organization_id = pg_temp.id('A') AND portal = 'imovelweb' AND collected_on = '2026-02-02'
      AND listing_code = '639990001-2'$q$) = '0|HTTP 500|202|2020|5|sem_erro|24|0|240|sem_erro',
  'regra: erro só no 180d deixa total intacto');
-- 6. 30 dias nunca vira 180d: item com 30d e total, sem 180d => 180d NULL (não 1219), total 2771, 30d 1219.
SELECT pg_temp.ok(pg_temp.v($q$SELECT concat_ws('|', num_nonnulls(views_180d, impressions_180d, contacts_180d,
      window_180_from, window_180_to, error_180d), views_total, views) FROM public.portal_listing_snapshots
    WHERE organization_id = pg_temp.id('A') AND portal = 'imovelweb' AND collected_on = '2026-02-02'
      AND listing_code = '639990001-3'$q$) = '0|2771|1219'
  -- e em nenhuma linha da semana o 180d ou o total é cópia do 30d
  AND pg_temp.v($q$SELECT count(*) FROM public.portal_listing_snapshots WHERE collected_on = '2026-02-02'
      AND organization_id IN (pg_temp.id('A'), pg_temp.id('B'))
      AND (views_180d IS NOT DISTINCT FROM views OR views_total IS NOT DISTINCT FROM views)$q$) = '0',
  'regra: 30d nunca vira 180d');
-- 10. (roda antes da 7 e da 8, que tentam gravar) EXECUTE negado a authenticated e anon (portal_ingest e portal_mark_failed): privilégio ausente, chamada
--     recusada com 42501 nos dois papéis E semana/coletas intactas.
DO $$ DECLARE _e1 text; _e2 text; _e3 text; _e4 text; BEGIN
  PERFORM pg_temp.as_user(pg_temp.id('admin'));
  _e1 := pg_temp.err($q$SELECT public.portal_ingest(pg_temp.id('A'), 'imovelweb', '2026-02-02', 'last30', '[]'::jsonb, 0, now())$q$);
  _e2 := pg_temp.err($q$SELECT public.portal_mark_failed(pg_temp.id('A'), 'imovelweb', '2026-02-02', 'teste')$q$);
  RESET ROLE;
  PERFORM pg_temp.as_user(NULL);
  _e3 := pg_temp.err($q$SELECT public.portal_ingest(pg_temp.id('A'), 'imovelweb', '2026-02-02', 'last30', '[]'::jsonb, 0, now())$q$);
  _e4 := pg_temp.err($q$SELECT public.portal_mark_failed(pg_temp.id('A'), 'imovelweb', '2026-02-02', 'teste')$q$);
  RESET ROLE;
  PERFORM pg_temp.ok(_e1 = '42501' AND _e2 = '42501' AND _e3 = '42501' AND _e4 = '42501'
    AND NOT has_function_privilege('authenticated', 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.portal_mark_failed(uuid,text,date,text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.portal_mark_failed(uuid,text,date,text)', 'EXECUTE')
    AND pg_temp.semana() = (SELECT semana FROM foto) AND pg_temp.runs() = (SELECT runs FROM foto),
    'regra: EXECUTE negado a authenticated e anon');
END $$;
-- 7. CHECK rejeita número negativo (pelo portal_ingest e direto), com o nome do CHECK; semana intacta.
SELECT pg_temp.ok(
  pg_temp.errc($q$SELECT public.portal_ingest(pg_temp.id('A'), 'imovelweb', '2026-02-02', 'last30',
      '[{"code":"639990001-1","views":1,"views_180d":-1}]'::jsonb, 1, now())$q$) = '23514:portal_snap_views_180d_check'
  AND pg_temp.errc($q$UPDATE public.portal_listing_snapshots SET contacts_total = -5 WHERE organization_id = pg_temp.id('A')
      AND portal = 'imovelweb' AND collected_on = '2026-02-02' AND listing_code = '639990001-1'$q$)
      = '23514:portal_snap_contacts_total_check'
  AND pg_temp.semana() = (SELECT semana FROM foto) AND pg_temp.runs() = (SELECT runs FROM foto),
  'regra: CHECK rejeita número negativo');
-- 8. CHECK rejeita número junto com error_* (180d e total); semana intacta.
SELECT pg_temp.ok(
  pg_temp.errc($q$UPDATE public.portal_listing_snapshots SET error_180d = 'HTTP 500' WHERE organization_id = pg_temp.id('A')
      AND portal = 'imovelweb' AND collected_on = '2026-02-02' AND listing_code = '639990001-1'$q$)
      = '23514:portal_snap_error_180d_check'
  AND pg_temp.errc($q$UPDATE public.portal_listing_snapshots SET error_total = 'HTTP 500' WHERE organization_id = pg_temp.id('A')
      AND portal = 'imovelweb' AND collected_on = '2026-02-02' AND listing_code = '639990001-1'$q$)
      = '23514:portal_snap_error_total_check'
  AND pg_temp.semana() = (SELECT semana FROM foto),
  'regra: CHECK rejeita número com error_*');
-- 9. portal_ingest: mesmo OID (sem DROP), mesma assinatura/retorno, SECURITY DEFINER, proconfig, ACL, dono e 1 só
--    versão iguais ao baseline (produção na cópia); o corpo mudou. portal_mark_failed, políticas, window_kind e ACL da
--    tabela inalterados.
SELECT pg_temp.ok(
  (SELECT ingest_oid FROM base) = 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid
  AND (SELECT ingest_attrs FROM base) = (SELECT concat_ws('|', pg_get_function_identity_arguments(p.oid),
        pg_get_function_result(p.oid), p.prosecdef, p.provolatile, coalesce(p.proconfig::text, ''),
        coalesce(p.proacl::text, ''), p.proowner::regrole::text, p.prolang, p.proisstrict, p.proparallel)
        FROM pg_proc p WHERE p.oid = (SELECT ingest_oid FROM base))
  AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = (SELECT ingest_oid FROM base))
  AND (SELECT ingest_sobrecargas FROM base) = 1
  AND (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'portal_ingest') = 1
  AND (SELECT ingest_md5 FROM base) <> (SELECT md5(pg_get_functiondef((SELECT ingest_oid FROM base))))
  AND (SELECT mark_failed FROM base) = (SELECT md5(pg_get_functiondef(p.oid)) || '|' || coalesce(p.proacl::text, '') || '|' ||
        coalesce(p.proconfig::text, '') FROM pg_proc p WHERE p.oid = 'public.portal_mark_failed(uuid,text,date,text)'::regprocedure)
  AND (SELECT politicas FROM base) = (SELECT md5(string_agg(c.relname || '.' || p.polname || '|' || p.polcmd::text || '|' ||
        p.polpermissive || '|' || p.polroles::text || '|' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' ||
        coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), E'\n' ORDER BY c.relname, p.polname))
        FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
       WHERE p.polrelid IN ('public.portal_listing_snapshots'::regclass, 'public.portal_collection_runs'::regclass))
  AND (SELECT window_kind FROM base) = (SELECT pg_get_constraintdef(oid) FROM pg_constraint
        WHERE conrelid = 'public.portal_listing_snapshots'::regclass AND conname = 'portal_listing_snapshots_window_kind_check')
  AND (SELECT tab_acl FROM base) = (SELECT coalesce(relacl::text, '') FROM pg_class
        WHERE oid = 'public.portal_listing_snapshots'::regclass),
  'regra: assinatura de portal_ingest inalterada');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
