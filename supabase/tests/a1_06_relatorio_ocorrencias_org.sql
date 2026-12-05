-- A1-06: asserções depois da migration (fixture em a1_06_relatorio_ocorrencias_org_fixture.sql).
-- Cada papel da lista na org A: vê só A (positivo) e nenhum id de B (negativo).
DO $$
DECLARE
  _papel text; _j jsonb; _b uuid[] := pg_temp.ids_org('B'); _a uuid[] := pg_temp.ids_org('A');
BEGIN
  FOREACH _papel IN ARRAY ARRAY['corretor_a','gestor_a','tl_a','financeiro_a','admin_a','super_admin_a',
                                'juridico_a','lancamento_a','colider_a','visitante']
  LOOP
    _j := pg_temp.rel(pg_temp.fx(_papel));
    PERFORM pg_temp.ok('P ' || _papel || ': recebe JSON (sem erro)', NOT (_j ? 'erro'), coalesce(_j ->> 'erro', 'ok'));
    PERFORM pg_temp.ok('N ' || _papel || ': nenhum id da org B em nenhuma chave',
      NOT (pg_temp.uuids(_j) && _b), cardinality(ARRAY(SELECT unnest(pg_temp.uuids(_j)) INTERSECT SELECT unnest(_b)))::text);
    PERFORM pg_temp.ok('P ' || _papel || ': todo id devolvido é da org A',
      pg_temp.uuids(_j) <@ _a, cardinality(pg_temp.uuids(_j))::text || ' ids');
    PERFORM pg_temp.ok('P ' || _papel || ': occs = as 2 ocorrências de A',
      pg_temp.col(_j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_a1'), pg_temp.fx('occ_a2')],
      jsonb_array_length(_j -> 'occs')::text);
    PERFORM pg_temp.ok('P ' || _papel || ': sales = as 2 vendas de A',
      pg_temp.col(_j, 'sales', 'id') = ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')],
      jsonb_array_length(_j -> 'sales')::text);
    PERFORM pg_temp.ok('P ' || _papel || ': contagens participants/profiles/teams/members/coLeaders = 2/8/1/1/1',
      jsonb_array_length(_j -> 'participants') = 2 AND jsonb_array_length(_j -> 'profiles') = 8
      AND jsonb_array_length(_j -> 'teams') = 1 AND jsonb_array_length(_j -> 'members') = 1
      AND jsonb_array_length(_j -> 'coLeaders') = 1,
      format('%s/%s/%s/%s/%s', jsonb_array_length(_j -> 'participants'), jsonb_array_length(_j -> 'profiles'),
        jsonb_array_length(_j -> 'teams'), jsonb_array_length(_j -> 'members'), jsonb_array_length(_j -> 'coLeaders')));
  END LOOP;
END $$;

-- Forma do JSON (P9) e valores (P10/N16) como corretor da A.
CREATE TEMP TABLE _ja AS SELECT pg_temp.rel(pg_temp.fx('corretor_a')) AS j;
SELECT pg_temp.ok('P9 forma: exatamente as 7 chaves',
  (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j) k)
  = ARRAY['coLeaders','members','occs','participants','profiles','sales','teams']);
SELECT pg_temp.ok('P9 forma: occs com id/sale_id/valor_comissao/data_assinatura',
  (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'occs' -> 0) k)
  = ARRAY['data_assinatura','id','sale_id','valor_comissao']);
SELECT pg_temp.ok('P9 forma: sales/participants/profiles/teams/members/coLeaders com os mesmos campos',
  (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'sales' -> 0) k) = ARRAY['codigo_interno','corretor_id','id','imovel_id']
  AND (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'participants' -> 0) k) = ARRAY['nome','occurrence_id','user_id']
  AND (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'profiles' -> 0) k) = ARRAY['id','nome']
  AND (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'teams' -> 0) k) = ARRAY['id','lider_id','nome','parent_team_id']
  AND (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'members' -> 0) k) = ARRAY['membro_id','team_id']
  AND (SELECT array_agg(k ORDER BY k) FROM _ja, jsonb_object_keys(j -> 'coLeaders' -> 0) k) = ARRAY['team_id','user_id']);
SELECT pg_temp.ok('P10 occ_a1: comissão líquida 1000 - sócio A 100 = 900; assinatura pelo histórico da A (2026-10-10)',
  (SELECT (e ->> 'valor_comissao')::numeric = 900 AND e ->> 'data_assinatura' = '2026-10-10'
     FROM _ja, jsonb_array_elements(j -> 'occs') e WHERE (e ->> 'id')::uuid = pg_temp.fx('occ_a1')));
SELECT pg_temp.ok('N16 occ_a2: sócio/comissão/histórico com org B ligados à ocorrência de A são ignorados (2000; 2026-11-02)',
  (SELECT (e ->> 'valor_comissao')::numeric = 2000 AND e ->> 'data_assinatura' = '2026-11-02'
     FROM _ja, jsonb_array_elements(j -> 'occs') e WHERE (e ->> 'id')::uuid = pg_temp.fx('occ_a2')),
  (SELECT string_agg((e ->> 'valor_comissao') || '@' || (e ->> 'data_assinatura'), ',')
     FROM _ja, jsonb_array_elements(j -> 'occs') e WHERE (e ->> 'id')::uuid = pg_temp.fx('occ_a2')));
SELECT pg_temp.ok('N16 participants: comissão org B na ocorrência de A não entra',
  NOT (pg_temp.col(j, 'participants', 'user_id') @> ARRAY[pg_temp.fx('corretor_b')])) FROM _ja;
SELECT pg_temp.ok('N17 participants sem duplicata pessoa × ocorrência (corretor_a recebe por 2 papéis em a1)',
  (SELECT count(*) = count(DISTINCT (e ->> 'occurrence_id', e ->> 'user_id')) FROM _ja, jsonb_array_elements(j -> 'participants') e));
SELECT pg_temp.ok('P11 líder/co-líder da A: equipe, membro e co-líder da A',
  pg_temp.col(j, 'teams', 'id') = ARRAY[pg_temp.fx('team_a')]
  AND pg_temp.col(j, 'members', 'membro_id') = ARRAY[pg_temp.fx('corretor_a')]
  AND pg_temp.col(j, 'coLeaders', 'user_id') = ARRAY[pg_temp.fx('colider_a')]) FROM _ja;
SELECT pg_temp.ok('P12 multiunidade: visitante (perfil de origem B, membro ativo de A) aparece em profiles de A',
  pg_temp.col(j, 'profiles', 'id') @> ARRAY[pg_temp.fx('visitante')]) FROM _ja;
SELECT pg_temp.ok('N15 perfil da A com papel só em B não aparece em profiles de A',
  NOT (pg_temp.col(j, 'profiles', 'id') @> ARRAY[pg_temp.fx('papel_so_b')])) FROM _ja;
SELECT pg_temp.ok('N9 TL e gestor da A não recebem equipe/membro/co-líder de B',
  NOT (pg_temp.col(pg_temp.rel(pg_temp.fx('tl_a')), 'teams', 'id') && ARRAY[pg_temp.fx('team_b')])
  AND NOT (pg_temp.col(pg_temp.rel(pg_temp.fx('gestor_a')), 'coLeaders', 'user_id') && ARRAY[pg_temp.fx('colider_b')])
  AND NOT (pg_temp.col(pg_temp.rel(pg_temp.fx('gestor_a')), 'members', 'membro_id') && ARRAY[pg_temp.fx('corretor_b')]));

-- Papéis da org B: só B (simetria).
SELECT pg_temp.ok('N super_admin_b: só occ_b1, nenhum id de A',
  pg_temp.col(j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_b1')] AND NOT (pg_temp.uuids(j) && pg_temp.ids_org('A')),
  jsonb_array_length(j -> 'occs')::text) FROM (SELECT pg_temp.rel(pg_temp.fx('super_admin_b')) j) x;
SELECT pg_temp.ok('N corretor_b: só occ_b1, nenhum id de A',
  pg_temp.col(j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_b1')] AND NOT (pg_temp.uuids(j) && pg_temp.ids_org('A')))
  FROM (SELECT pg_temp.rel(pg_temp.fx('corretor_b')) j) x;

-- N10 (ajustado pela opção A): super_admin da A, mesmo com "sessão de contexto" para B, não está em platform_admins:
-- o contexto é ignorado e ele recebe só A.
SELECT pg_temp.ok('N10 super_admin da A (fora de platform_admins) com sessão de contexto em B: só A',
  pg_temp.col(j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_a1'), pg_temp.fx('occ_a2')] AND NOT (pg_temp.uuids(j) && pg_temp.ids_org('B')),
  coalesce(j ->> 'erro', jsonb_array_length(j -> 'occs')::text))
  FROM (SELECT pg_temp.rel(pg_temp.fx('sa_sem_pa'), pg_temp.fx('sa_sem_pa_sid')) j) x;

-- P13 modo plataforma (platform_admins), org a org.
SELECT pg_temp.ok('P13 administrador da plataforma no contexto A: só A (2 occs)',
  pg_temp.col(j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_a1'), pg_temp.fx('occ_a2')] AND NOT (pg_temp.uuids(j) && pg_temp.ids_org('B')),
  coalesce(j ->> 'erro', jsonb_array_length(j -> 'occs')::text))
  FROM (SELECT pg_temp.rel(pg_temp.fx('plat'), pg_temp.fx('plat_sid_a')) j) x;
SELECT pg_temp.ok('P13 administrador da plataforma no contexto B: só B (1 occ)',
  pg_temp.col(j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_b1')] AND NOT (pg_temp.uuids(j) && pg_temp.ids_org('A')),
  coalesce(j ->> 'erro', jsonb_array_length(j -> 'occs')::text))
  FROM (SELECT pg_temp.rel(pg_temp.fx('plat'), pg_temp.fx('plat_sid_b')) j) x;
SELECT pg_temp.ok('N administrador da plataforma sem contexto (sem org atual): 42501',
  pg_temp.rel(pg_temp.fx('plat')) ->> 'erro' = '42501', pg_temp.rel(pg_temp.fx('plat')) ->> 'erro');

-- Falha fechada (N11–N13).
SELECT pg_temp.ok('N11 usuário sem organização (papel corretor, sem vínculo ativo): 42501, não JSON vazio',
  pg_temp.rel(pg_temp.fx('sem_org')) ->> 'erro' = '42501', coalesce(pg_temp.rel(pg_temp.fx('sem_org')) ->> 'erro', 'json'));
SELECT pg_temp.ok('N12 usuário inativo: 42501',
  pg_temp.rel(pg_temp.fx('inativo_a')) ->> 'erro' = '42501', coalesce(pg_temp.rel(pg_temp.fx('inativo_a')) ->> 'erro', 'json'));
SELECT pg_temp.ok('N12 membro da A com papel só em B: 42501',
  pg_temp.rel(pg_temp.fx('papel_so_b')) ->> 'erro' = '42501', coalesce(pg_temp.rel(pg_temp.fx('papel_so_b')) ->> 'erro', 'json'));
SELECT pg_temp.ok('N13 papel fora da lista (staff): 42501',
  pg_temp.rel(pg_temp.fx('staff_a')) ->> 'erro' = '42501', coalesce(pg_temp.rel(pg_temp.fx('staff_a')) ->> 'erro', 'json'));

-- N14/N18 catálogo inalterado.
SELECT pg_temp.ok('N14 anon sem EXECUTE', NOT has_function_privilege('anon', 'public.relatorio_ocorrencias_concluidas()', 'EXECUTE'));
SELECT pg_temp.ok('N18 dono/ACL/SECURITY DEFINER/STABLE/search_path inalterados',
  pg_get_userbyid(proowner) = 'mt_1b_definer' AND prosecdef AND provolatile = 's'
  AND proconfig = ARRAY['search_path=""']
  AND proacl::text = '{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer}',
  pg_get_userbyid(proowner) || ' ' || proacl::text)
  FROM pg_proc WHERE oid = 'public.relatorio_ocorrencias_concluidas()'::regprocedure;
SELECT pg_temp.ok('D2 imprimir_ocorrencias_concluidas não foi alterada (md5 igual ao de antes)',
  md5(pg_get_functiondef('public.imprimir_ocorrencias_concluidas(uuid[])'::regprocedure)) = (SELECT h FROM _md5_imp));

-- S1 (blindagem): mesmo sem a proteção implícita, a função nova não entrega nada de B.
DO $$ DECLARE _p text; _m text; _j jsonb; BEGIN
  FOREACH _m IN ARRAY ARRAY['sem_org_isolation','sem_heranca'] LOOP
    FOREACH _p IN ARRAY ARRAY['corretor_a','gestor_a','tl_a','financeiro_a','admin_a','super_admin_a','juridico_a','lancamento_a'] LOOP
      _j := pg_temp.s1(pg_temp.fx(_p), _m);
      PERFORM pg_temp.ok('S1 ' || _m || ' ' || _p || ': nenhum id da org B', _j IS NOT NULL AND pg_temp.ids_b(_j) = 0,
        coalesce(_j ->> 'erro', pg_temp.ids_b(_j)::text || ' ids da B'));
    END LOOP;
  END LOOP;
  _j := pg_temp.s1(pg_temp.fx('corretor_a'), 'sem_org_isolation');
  PERFORM pg_temp.ok('S1 sem_org_isolation corretor_a: ainda recebe as 2 ocorrencias de A (filtro explicito)',
    pg_temp.col(_j, 'occs', 'id') = ARRAY[pg_temp.fx('occ_a1'), pg_temp.fx('occ_a2')], coalesce(_j ->> 'erro', jsonb_array_length(_j -> 'occs')::text));
END $$;
