-- Gestão Diária, painel por corretor (t_15372fcf): casos da RPC gestao_diaria_painel. Roda DEPOIS da migration,
-- dentro do BEGIN … ROLLBACK do runner. Fixture: gestao_diaria_painel_fixture.sql. Dados fictícios.
CREATE FUNCTION pg_temp.casos() RETURNS void LANGUAGE plpgsql AS $c$
DECLARE m1 date := pg_temp.m('m1'); m0 date := pg_temp.m('m0'); r jsonb; x jsonb; tot_painel int; tot_real int;
  todos text := 'c1,c2,c3,cl1,csem,g0,g1,tl0,tl1';
BEGIN
  -- ===== Permissão por papel =====
  r := pg_temp.painel('adm', m1);
  PERFORM pg_temp.ok('admin, NULL = empresa toda (todas as equipes + sem equipe)', pg_temp.quem(r) = todos, pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  PERFORM pg_temp.ok('admin: só gente da própria org (fixture)', pg_temp.so_fixture(r) AND pg_temp.n(r) = 9, r::text);
  r := pg_temp.painel('sa', m1);
  PERFORM pg_temp.ok('super_admin, NULL = empresa toda', pg_temp.quem(r) = todos, pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  r := pg_temp.painel('adm', m1, pg_temp.fx('t1'));
  PERFORM pg_temp.ok('admin com T1: só T1', pg_temp.quem(r) = 'c1,cl1,tl1', pg_temp.quem(r));
  r := pg_temp.painel('sa', m1, pg_temp.fx('t2'));
  PERFORM pg_temp.ok('super_admin com T2: só T2', pg_temp.quem(r) = 'c2,g1', pg_temp.quem(r));
  r := pg_temp.painel('adm', m1, pg_temp.fx('t3'));
  PERFORM pg_temp.ok('admin com T3 (sem líder): só T3', pg_temp.quem(r) = 'c3', pg_temp.quem(r));
  PERFORM pg_temp.ok('admin com equipe da org B: 42501', pg_temp.erro(pg_temp.painel('adm', m1, pg_temp.fx('tb'))) = '42501');
  PERFORM pg_temp.ok('super_admin com equipe da org B: 42501', pg_temp.erro(pg_temp.painel('sa', m1, pg_temp.fx('tb'))) = '42501');

  r := pg_temp.painel('tl1', m1);
  PERFORM pg_temp.ok('TL, NULL: só a própria equipe (T1)', pg_temp.quem(r) = 'c1,cl1,tl1', pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  r := pg_temp.painel('tl1', m1, pg_temp.fx('t1'));
  PERFORM pg_temp.ok('TL com a própria equipe: ok', pg_temp.quem(r) = 'c1,cl1,tl1', pg_temp.quem(r));
  PERFORM pg_temp.ok('TL com equipe alheia (T2): 42501', pg_temp.erro(pg_temp.painel('tl1', m1, pg_temp.fx('t2'))) = '42501');
  PERFORM pg_temp.ok('TL com equipe da org B: 42501', pg_temp.erro(pg_temp.painel('tl1', m1, pg_temp.fx('tb'))) = '42501');
  r := pg_temp.painel('g1', m1);
  PERFORM pg_temp.ok('gestor, NULL: só a própria equipe (T2)', pg_temp.quem(r) = 'c2,g1', pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  PERFORM pg_temp.ok('gestor com equipe alheia (T1): 42501', pg_temp.erro(pg_temp.painel('g1', m1, pg_temp.fx('t1'))) = '42501');
  PERFORM pg_temp.ok('gestor com equipe alheia (T3): 42501', pg_temp.erro(pg_temp.painel('g1', m1, pg_temp.fx('t3'))) = '42501');
  -- Co-líder (team_leader com vínculo explícito em team_co_leaders na T1, sem ser lider_id) — devolução 1 da revisão.
  r := pg_temp.painel('cl1', m1);
  PERFORM pg_temp.ok('co-líder, NULL: só a equipe que co-lidera (T1)', pg_temp.quem(r) = 'c1,cl1,tl1', pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  r := pg_temp.painel('cl1', m1, pg_temp.fx('t1'));
  PERFORM pg_temp.ok('co-líder com a equipe que co-lidera (T1): ok', pg_temp.quem(r) = 'c1,cl1,tl1', pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  PERFORM pg_temp.ok('co-líder com equipe alheia (T2): 42501', pg_temp.erro(pg_temp.painel('cl1', m1, pg_temp.fx('t2'))) = '42501');
  PERFORM pg_temp.ok('co-líder com equipe alheia sem líder (T3): 42501', pg_temp.erro(pg_temp.painel('cl1', m1, pg_temp.fx('t3'))) = '42501');
  PERFORM pg_temp.ok('co-líder com equipe da org B: 42501', pg_temp.erro(pg_temp.painel('cl1', m1, pg_temp.fx('tb'))) = '42501');
  -- Controle: sem o vínculo em team_co_leaders, o mesmo TL (só membro da T1) não vê nada (42501).
  DELETE FROM public.team_co_leaders WHERE team_id = pg_temp.fx('t1') AND user_id = pg_temp.fx('cl1');
  PERFORM pg_temp.ok('controle: sem o vínculo de co-líder, o mesmo TL dá 42501', pg_temp.erro(pg_temp.painel('cl1', m1)) = '42501');
  INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES (pg_temp.fx('t1'), pg_temp.fx('cl1'), pg_temp.fx('org_a'));

  r := pg_temp.painel('g0', m1);
  PERFORM pg_temp.ok('gestor sem equipe: lista vazia, sem erro', pg_temp.n(r) = 0, r::text);
  PERFORM pg_temp.ok('TL sem equipe: 42501', pg_temp.erro(pg_temp.painel('tl0', m1)) = '42501');

  PERFORM pg_temp.ok('corretor: 42501', pg_temp.erro(pg_temp.painel('c1', m1)) = '42501');
  PERFORM pg_temp.ok('corretor com a própria equipe: 42501', pg_temp.erro(pg_temp.painel('c1', m1, pg_temp.fx('t1'))) = '42501');
  PERFORM pg_temp.ok('corretor com mês inválido: 42501 (nunca 22023)', pg_temp.erro(pg_temp.painel('c1', (m0 + interval '1 month')::date)) = '42501');
  PERFORM pg_temp.ok('financeiro: 42501', pg_temp.erro(pg_temp.painel('fin', m1)) = '42501');
  PERFORM pg_temp.ok('corretor inativo: 42501', pg_temp.erro(pg_temp.painel('ina', m1)) = '42501');
  PERFORM pg_temp.ok('anon: 42501 (sem EXECUTE)', pg_temp.erro(pg_temp.painel('anon', m1)) = '42501');
  r := pg_temp.painel('admb', m1);
  PERFORM pg_temp.ok('admin da outra org: só gente da org B', pg_temp.quem(r) = 'admb,corb' OR pg_temp.quem(r) = 'corb', pg_temp.quem(r) || coalesce(pg_temp.erro(r), ''));
  PERFORM pg_temp.ok('admin da outra org com equipe de A: 42501', pg_temp.erro(pg_temp.painel('admb', m1, pg_temp.fx('t1'))) = '42501');
  PERFORM pg_temp.ok('corretor da outra org: 42501', pg_temp.erro(pg_temp.painel('corb', m1)) = '42501');

  -- ===== Mês =====
  PERFORM pg_temp.ok('admin, mês futuro: 22023', pg_temp.erro(pg_temp.painel('adm', (m0 + interval '1 month')::date)) = '22023');
  PERFORM pg_temp.ok('admin, 13 meses atrás: 22023', pg_temp.erro(pg_temp.painel('adm', (m0 - interval '13 months')::date)) = '22023');
  PERFORM pg_temp.ok('admin, mês NULL: 22023', pg_temp.erro(pg_temp.painel('adm', NULL)) = '22023');
  r := pg_temp.painel('adm', (m0 - interval '12 months')::date);
  PERFORM pg_temp.ok('admin, 12 meses atrás: ok', pg_temp.n(r) = 9, coalesce(pg_temp.erro(r), ''));
  r := pg_temp.painel('tl1', (m0 - interval '12 months')::date);
  PERFORM pg_temp.ok('TL, 12 meses atrás: ok', pg_temp.n(r) = 3, coalesce(pg_temp.erro(r), ''));
  PERFORM pg_temp.ok('_mes no dia 15 = mesmo resultado do dia 1', pg_temp.painel('adm', m1 + 14) = pg_temp.painel('adm', m1));

  -- ===== Contagens do mês m1 =====
  x := pg_temp.de(pg_temp.painel('adm', m1), 'c1');
  PERFORM pg_temp.ok('c1 ligação = 5 (1º e último dia; fora do mês não entra)', (x ->> 'ligacao')::int = 5, x::text);
  PERFORM pg_temp.ok('c1 V1 = 5', (x ->> 'v1')::int = 5, x::text);
  PERFORM pg_temp.ok('c1 visita com comprador = 1 (tipo antigo "visita" fora)', (x ->> 'visita_comprador')::int = 1, x::text);
  PERFORM pg_temp.ok('c1 ACM = 0', (x ->> 'acm')::int = 0, x::text);
  PERFORM pg_temp.ok('c1 captação = 2 (própria + transferida; mês seguinte/descartada/rascunho fora)', (x ->> 'captacao')::int = 2, x::text);
  PERFORM pg_temp.ok('c1 venda = 3 lados (captou s1 + captou e vendeu s2; cancelada e mês anterior fora)', (x ->> 'venda')::int = 3, x::text);
  PERFORM pg_temp.ok('c1 equipe = T1', x ->> 'equipe_id' = pg_temp.fx('t1')::text AND x ->> 'equipe_nome' = 'GDP Equipe 1', x::text);
  x := pg_temp.de(pg_temp.painel('adm', m1), 'c2');
  PERFORM pg_temp.ok('c2 ACM = 4, venda = 1 (vendeu s1), captação = 1 (último dia do mês)',
    (x ->> 'acm')::int = 4 AND (x ->> 'venda')::int = 1 AND (x ->> 'captacao')::int = 1, x::text);
  x := pg_temp.de(pg_temp.painel('adm', m1), 'c3');
  PERFORM pg_temp.ok('c3 sem lançamento aparece com zeros',
    x IS NOT NULL AND (x ->> 'ligacao')::int + (x ->> 'v1')::int + (x ->> 'v2')::int + (x ->> 'acm')::int
      + (x ->> 'visita_comprador')::int + (x ->> 'captacao')::int + (x ->> 'venda')::int = 0, coalesce(x::text, 'ausente'));
  x := pg_temp.de(pg_temp.painel('adm', m1), 'csem');
  PERFORM pg_temp.ok('sem equipe: equipe_id NULL, ligação = 10', x ->> 'equipe_id' IS NULL AND (x ->> 'ligacao')::int = 10, coalesce(x::text, 'ausente'));
  PERFORM pg_temp.ok('admin puro não aparece no painel', pg_temp.de(pg_temp.painel('adm', m1), 'adm') IS NULL);
  x := pg_temp.de(pg_temp.painel('tl1', m1), 'c1');
  PERFORM pg_temp.ok('TL vê os mesmos números de c1 que o admin', x = pg_temp.de(pg_temp.painel('adm', m1), 'c1'), x::text);
  x := pg_temp.de(pg_temp.painel('adm', m0), 'c1');
  PERFORM pg_temp.ok('mês atual (m0): ligação de c1 = 150 (só o 1º dia de m0)', (x ->> 'ligacao')::int = 150, x::text);
  x := pg_temp.de(pg_temp.painel('adm', (m1 - interval '1 month')::date), 'c1');
  PERFORM pg_temp.ok('mês anterior a m1: ligação 100 e venda 2 (s4, 23:30 SP do último dia)',
    (x ->> 'ligacao')::int = 100 AND (x ->> 'venda')::int = 2, coalesce(x::text, coalesce(pg_temp.erro(pg_temp.painel('adm', (m1 - interval '1 month')::date)), '')));
  -- Virada de ano: 31/12 do ano anterior e 1º/01 do ano atual ficam em meses diferentes.
  x := pg_temp.de(pg_temp.painel('adm', (pg_temp.m('jan') - interval '1 month')::date), 'c1');
  PERFORM pg_temp.ok('virada de ano: dezembro do ano anterior tem V2 = 11', (x ->> 'v2')::int = 11, coalesce(x::text, 'ausente'));
  x := pg_temp.de(pg_temp.painel('adm', pg_temp.m('jan')), 'c1');
  PERFORM pg_temp.ok('virada de ano: janeiro tem V2 = 13', (x ->> 'v2')::int = 13, coalesce(x::text, 'ausente'));

  -- ===== Venda = critério de metas_equipe_realizado =====
  tot_painel := (SELECT sum((p ->> 'venda')::int) FROM jsonb_array_elements(pg_temp.painel('adm', m1)) p);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.fx('adm'), 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', pg_temp.fx('adm')::text, true);
  PERFORM set_config('mt.ctx', '', true);
  tot_real := (SELECT sum((v ->> 'lados')::int) FROM jsonb_array_elements(
                 public.metas_equipe_realizado(m1, (m0 - 1), NULL) -> 'vendas') v);
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM pg_temp.ok('venda total do painel (4) = soma de lados de metas_equipe_realizado no mesmo mês',
    tot_painel = tot_real AND tot_painel = 4, tot_painel || ' x ' || tot_real);

  -- ===== Forma =====
  PERFORM pg_temp.ok('colunas = exatamente as 11 (sem telefone/e-mail/valor)',
    (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(pg_temp.de(pg_temp.painel('adm', m1), 'c1')) k)
    = 'acm,captacao,equipe_id,equipe_nome,ligacao,nome,user_id,v1,v2,venda,visita_comprador');
  PERFORM pg_temp.ok('ordem: equipe (sem equipe por último), depois nome',
    (SELECT string_agg(f.k, ',' ORDER BY o) FROM jsonb_array_elements(pg_temp.painel('adm', m1)) WITH ORDINALITY a(x, o)
       JOIN _fx f ON f.v::text = a.x ->> 'user_id') = 'c1,cl1,tl1,c2,g1,c3,csem,g0,tl0');
END $c$;

-- Atributos e ACL (antes de executar os casos).
CREATE FUNCTION pg_temp.atributos() RETURNS void LANGUAGE plpgsql AS $c$
DECLARE p record;
BEGIN
  SELECT * INTO p FROM pg_proc WHERE oid = to_regprocedure('public.gestao_diaria_painel(date, uuid)');
  PERFORM pg_temp.ok('migration: função criada', p.oid IS NOT NULL);
  PERFORM pg_temp.ok('atributos: SECURITY DEFINER, STABLE, search_path vazio (padrão das RPCs da carreira)',
    p.prosecdef AND p.provolatile = 's' AND p.proconfig::text = '{"search_path=\"\""}', p.proconfig::text);
  PERFORM pg_temp.ok('ACL: anon e PUBLIC sem EXECUTE; authenticated e service_role com',
    NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND has_function_privilege('service_role', p.oid, 'EXECUTE')
    AND NOT coalesce(p.proacl::text LIKE '%{=X/%' OR p.proacl::text LIKE '%,=X/%', false), coalesce(p.proacl::text, 'null'));
END $c$;
