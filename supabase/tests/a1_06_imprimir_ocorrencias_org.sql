-- A1-06 (rodada 2, t_10064faf): regressão I1–I5 da imprimir_ocorrencias_concluidas(uuid[]) — só prova, sem reescrita.
-- Roda no runner run-a1-06-relatorio-ocorrencias-org.sh DEPOIS do rollback SQL, quando o corpo da imprimir é o
-- DDL de produção verbatim (o runner confere o md5 fefb03e470833e47b7753c3a3b0bdf39 antes deste arquivo).
-- Usa a fixture sintética org A × org B (a1_06_relatorio_ocorrencias_org_fixture.sql). BEGIN … ROLLBACK no runner.

-- Comportamento real (can_view_sale): gestor/TL só imprime venda de corretor de equipe que lidera (is_lead_of).
-- Por isso: gestor_lider_a = gestor da A que lidera a equipe-mãe de team_a (usado nos positivos e nos negativos de org);
-- gestor_a (sem equipe) fica como negativo documentado. gestor_sem_org = gestor ativo sem vínculo ativo (I3).
INSERT INTO _fx (k, v, org) VALUES
  ('gestor_sem_org', 'a6000000-0000-4000-8000-00000000a010', 'A'),
  ('gestor_lider_a', 'a6000000-0000-4000-8000-00000000a011', 'A'),
  ('team_a_pai', 'a6000000-0000-4000-8000-00000000a302', 'A');
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id) VALUES (pg_temp.fx('gestor_sem_org')), (pg_temp.fx('gestor_lider_a'));
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (pg_temp.fx('gestor_sem_org'), 'Pessoa gestor_sem_org', 'gestor_sem_org@a106.test', true, pg_temp.fx('org_a')),
  (pg_temp.fx('gestor_lider_a'), 'Pessoa gestor_lider_a', 'gestor_lider_a@a106.test', true, pg_temp.fx('org_a'));
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (pg_temp.fx('org_a'), pg_temp.fx('gestor_lider_a'), true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.fx('gestor_sem_org'), 'gestor', pg_temp.fx('org_a')),
  (pg_temp.fx('gestor_lider_a'), 'gestor', pg_temp.fx('org_a'));
INSERT INTO public.teams (id, nome, organization_id, lider_id, parent_team_id)
  VALUES (pg_temp.fx('team_a_pai'), 'Equipe A106 A mae', pg_temp.fx('org_a'), pg_temp.fx('gestor_lider_a'), NULL);
UPDATE public.teams SET parent_team_id = pg_temp.fx('team_a_pai') WHERE id = pg_temp.fx('team_a');
SET LOCAL session_replication_role = origin;

-- Chamada como usuário autenticado. Erro vira {"erro": SQLSTATE}; sucesso vira o array de documentos.
CREATE FUNCTION pg_temp.imp(_uid uuid, _ids uuid[]) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  SET LOCAL ROLE authenticated;
  BEGIN _r := public.imprimir_ocorrencias_concluidas(_ids);
  EXCEPTION WHEN OTHERS THEN _r := jsonb_build_object('erro', SQLSTATE); END;
  RESET ROLE;
  RETURN _r;
END $c$;
-- sale.id de cada documento devolvido, na ordem.
CREATE FUNCTION pg_temp.imp_ids(_j jsonb) RETURNS uuid[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(_j) = 'array'
    THEN coalesce((SELECT array_agg((d #>> '{sale,id}')::uuid ORDER BY o) FROM jsonb_array_elements(_j) WITH ORDINALITY x(d, o)), '{}')
  END $$;
-- Erro esperado: objeto só com a chave erro (nenhum documento devolvido).
CREATE FUNCTION pg_temp.imp_erro(_j jsonb, _code text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(_j) = 'object' AND _j ->> 'erro' = _code
     AND (SELECT array_agg(k) FROM jsonb_object_keys(_j) k) = ARRAY['erro'] $$;
CREATE FUNCTION pg_temp.imp_info(_j jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(_j ->> 'erro', CASE WHEN jsonb_typeof(_j) = 'array' THEN jsonb_array_length(_j)::text || ' itens' END, 'nulo') $$;

-- I1 positivos: gestor e TL da A imprimem vendas concluídas da A.
SELECT pg_temp.ok('I1 gestor da A (lidera a equipe-mãe): lote [a1,a2] devolve 2 itens, na ordem pedida',
  pg_temp.imp_ids(j) = ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')], pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')]) j) x;
SELECT pg_temp.ok('I1 gestor da A (lidera a equipe-mãe): lote [a2,a1] respeita a ordem do pedido',
  pg_temp.imp_ids(j) = ARRAY[pg_temp.fx('sale_a2'), pg_temp.fx('sale_a1')], pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a2'), pg_temp.fx('sale_a1')]) j) x;
SELECT pg_temp.ok('I1 gestor da A (lidera a equipe-mãe): lote [a1] devolve 1 item, ocorrência concluída de a1',
  pg_temp.imp_ids(j) = ARRAY[pg_temp.fx('sale_a1')] AND (j -> 0 #>> '{occ,id}')::uuid = pg_temp.fx('occ_a1'),
  pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a1')]) j) x;
SELECT pg_temp.ok('I1 gestor da A (lidera a equipe-mãe): payload sem nenhum id da org B (comissão/sócio de B pendurados em a2 ignorados)',
  jsonb_typeof(j) = 'array' AND pg_temp.ids_b(j) = 0, pg_temp.imp_info(j) || ', ' || pg_temp.ids_b(j)::text || ' ids da B')
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')]) j) x;
SELECT pg_temp.ok('I1 TL da A (líder da equipe do corretor): lote [a1,a2] devolve 2 itens',
  pg_temp.imp_ids(j) = ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')], pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('tl_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')]) j) x;
SELECT pg_temp.ok('I1 TL da A: payload sem nenhum id da org B',
  jsonb_typeof(j) = 'array' AND pg_temp.ids_b(j) = 0, pg_temp.imp_info(j) || ', ' || pg_temp.ids_b(j)::text || ' ids da B')
  FROM (SELECT pg_temp.imp(pg_temp.fx('tl_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')]) j) x;
SELECT pg_temp.ok('I1 simetria: gestor da B imprime b1 (1 item), sem id da A',
  pg_temp.imp_ids(j) = ARRAY[pg_temp.fx('sale_b1')] AND NOT (pg_temp.uuids(j) && pg_temp.ids_org('A')), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('lider_b'), ARRAY[pg_temp.fx('sale_b1')]) j) x;

SELECT pg_temp.ok('I1 comportamento real: gestor da A que não lidera o corretor da venda [a1]: 42501 (can_view_sale exige liderança)',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_a'), ARRAY[pg_temp.fx('sale_a1')]) j) x;

-- I2 negativos cross-org: venda de B e lote misto A+B → 42501 no lote inteiro, nenhum documento.
SELECT pg_temp.ok('I2 gestor da A com venda da B [b1]: 42501, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_b1')]) j) x;
SELECT pg_temp.ok('I2 gestor da A com lote misto [a1,b1]: 42501 no lote inteiro, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_b1')]) j) x;
SELECT pg_temp.ok('I2 gestor da A com lote misto [b1,a1,a2] (B primeiro): 42501, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_b1'), pg_temp.fx('sale_a1'), pg_temp.fx('sale_a2')]) j) x;
SELECT pg_temp.ok('I2 TL da A com venda da B [b1]: 42501, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('tl_a'), ARRAY[pg_temp.fx('sale_b1')]) j) x;
SELECT pg_temp.ok('I2 TL da A com lote misto [a1,b1]: 42501 no lote inteiro, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('tl_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_b1')]) j) x;
SELECT pg_temp.ok('I2 simetria: gestor da B com venda da A [a1]: 42501, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('lider_b'), ARRAY[pg_temp.fx('sale_a1')]) j) x;
SELECT pg_temp.ok('I2 gestor da A com UUID inexistente: 42501, nenhum item',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY['a6000000-0000-4000-8000-00000000dead'::uuid]) j) x;

-- I3 org NULL: gestor (papel válido) sem vínculo ativo; corretor sem vínculo.
SELECT pg_temp.ok('I3 gestor sem organização (current_org_id NULL) com venda da A: 42501',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_sem_org'), ARRAY[pg_temp.fx('sale_a1')]) j) x;
SELECT pg_temp.ok('I3 usuário sem organização (sem_org) com venda da A: 42501',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('sem_org'), ARRAY[pg_temp.fx('sale_a1')]) j) x;

-- I4 papéis fora de gestor/team_leader, mesmo com venda da própria org (a1 é do próprio corretor_a).
SELECT pg_temp.ok('I4 corretor da A (dono da venda) com [a1]: 42501',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('corretor_a'), ARRAY[pg_temp.fx('sale_a1')]) j) x;
SELECT pg_temp.ok('I4 admin da A com [a1]: 42501',
  pg_temp.imp_erro(j, '42501'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('admin_a'), ARRAY[pg_temp.fx('sale_a1')]) j) x;

-- I5 validação do lote (gestor da A, papel e org válidos): 22023.
SELECT pg_temp.ok('I5 lote vazio: 22023', pg_temp.imp_erro(j, '22023'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), '{}'::uuid[]) j) x;
SELECT pg_temp.ok('I5 lote NULL: 22023', pg_temp.imp_erro(j, '22023'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), NULL::uuid[]) j) x;
SELECT pg_temp.ok('I5 lote com 51 itens (a1 + 50 uuids distintos): 22023', pg_temp.imp_erro(j, '22023'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'),
          ARRAY[pg_temp.fx('sale_a1')] || ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 50))) j) x;
SELECT pg_temp.ok('I5 lote com item duplicado [a1,a1]: 22023', pg_temp.imp_erro(j, '22023'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a1'), pg_temp.fx('sale_a1')]) j) x;
SELECT pg_temp.ok('I5 lote com item NULL [a1,NULL]: 22023', pg_temp.imp_erro(j, '22023'), pg_temp.imp_info(j))
  FROM (SELECT pg_temp.imp(pg_temp.fx('gestor_lider_a'), ARRAY[pg_temp.fx('sale_a1'), NULL]) j) x;

-- Catálogo: a imprimir continua com o corpo de produção depois de exercitada.
SELECT pg_temp.ok('I* imprimir intacta depois dos testes (md5 de producao)',
  md5(pg_get_functiondef('public.imprimir_ocorrencias_concluidas(uuid[])'::regprocedure)) = 'fefb03e470833e47b7753c3a3b0bdf39');
