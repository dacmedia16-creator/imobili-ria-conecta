-- Benchmark antes/depois da busca de Vendas pelo nome do corretor (migration 20270328120000, t_aef944a2).
-- Rode SÓ pelo run-bench-vendas-busca-nome-corretor.sh (transação única desfeita; homologação ou banco
-- descartável). SPEC t_69cabf30 §11: maior org (725 vendas sintéticas), 2 RPCs (11 repetições + aquecimento), admin e gestor com/sem filtro
-- Equipe, corretor; busca nula, por código, por endereço e por nome com 3 letras. Aceite: nome < 2 s; nula,
-- código e endereço sem piora acima de 10% (mediana).
-- Para tirar o ruído de deriva, a versão ANTIGA vira cópia (bvb_antes_*) e cada repetição chama antiga e nova
-- intercaladas, alternando a ordem. Imprime só tempos (ms), totais e códigos. Dados 100% sintéticos, montados
-- do zero (nenhum campo copiado de venda existente); nomes dos perfis trocados por "Bvb NomeNx" e desfeitos
-- no ROLLBACK.

\if :{?bvb_fase}
\else
  \echo 'defina bvb_fase'
  \quit
\endif
SELECT :'bvb_fase' = 'prep' AS bvb_prep, :'bvb_fase' = 'medir' AS bvb_medir \gset

\if :bvb_prep
SET LOCAL statement_timeout = '20min';
CREATE SCHEMA bvb;
CREATE TABLE bvb.results (n serial, label text, ok boolean);
CREATE FUNCTION bvb.check(label text, ok boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO bvb.results(label, ok) VALUES (label, coalesce(ok, false)) $$;
CREATE TABLE bvb.u AS
  SELECT m.user_id AS id, row_number() OVER (ORDER BY m.user_id) AS rn
  FROM public.organization_members m
  WHERE m.organization_id = '00000000-0000-4000-8000-000000000001' AND m.ativo;
SELECT bvb.check('prep_membros_org_a_ge_8', (SELECT count(*) >= 8 FROM bvb.u));

SET LOCAL session_replication_role = replica;
UPDATE public.profiles p SET nome = 'Bvb Nome' || u.rn || 'x' FROM bvb.u u WHERE p.id = u.id;
-- Equipe sintética do gestor QA: metade dos corretores (rn par).
DELETE FROM public.team_members WHERE membro_id IN (SELECT id FROM bvb.u WHERE rn % 2 = 0);
WITH t AS (
  INSERT INTO public.teams (lider_id, nome, organization_id)
  VALUES ('cab7391a-463f-4d97-b99b-ced6e4696796', 'BVB equipe', '00000000-0000-4000-8000-000000000001')
  RETURNING id)
INSERT INTO public.team_members (team_id, membro_id, tipo, organization_id)
  SELECT t.id, u.id, 'corretor', '00000000-0000-4000-8000-000000000001' FROM t, bvb.u u
  WHERE u.rn % 2 = 0 AND u.id <> 'cab7391a-463f-4d97-b99b-ced6e4696796';
DO $$ DECLARE i int; n int := (SELECT count(*) FROM bvb.u); sid uuid; BEGIN
  FOR i IN 1..725 LOOP
    sid := gen_random_uuid();
    INSERT INTO public.sales (id, organization_id, status, corretor_id, corretor_captador_id, corretor_vendedor_id,
                              imovel_id, imovel_bairro, valor_negociado, created_at)
    VALUES (sid, '00000000-0000-4000-8000-000000000001',
      (ARRAY['rascunho','enviada_revisao','contrato_assinado','enviada_juridico','ocorrencia_analise_financeiro'])[1 + i % 5]::public.sale_status,
      (SELECT id FROM bvb.u WHERE rn = 1 + i % n),
      CASE WHEN i % 3 = 0 THEN NULL ELSE (SELECT id FROM bvb.u WHERE rn = 1 + (i * 7) % n) END,
      CASE WHEN i % 2 = 0 THEN NULL ELSE (SELECT id FROM bvb.u WHERE rn = 1 + (i * 5) % n) END,
      'BVB-' || i, 'Bvbairro ' || (i % 20), 100000 + i, now() - (i || ' days')::interval);
    IF i % 18 = 0 THEN
      INSERT INTO public.sale_commission_extras (sale_id, organization_id, papel, user_id, origem)
      VALUES (sid, '00000000-0000-4000-8000-000000000001', 'corretor_vendedor',
              (SELECT id FROM bvb.u WHERE rn = 1 + (i * 3) % n), 'imobiliaria');
    END IF;
  END LOOP; END $$;
SET LOCAL session_replication_role = origin;
ANALYZE public.sales;
ANALYZE public.sale_commission_extras;
SELECT bvb.check('prep_725_vendas_sinteticas',
  (SELECT count(*) = 725 FROM public.sales WHERE imovel_id LIKE 'BVB-%'));

-- Cópia da versão ANTIGA (corpo de produção, instalado pelo rollback antes desta fase) com outro nome.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname IN ('list_vendas_comerciais_paginadas', 'list_vendas_comerciais_paginadas_fila') LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), 'public.' || r.proname || '(',
                    'public.bvb_antes_' || CASE WHEN r.proname LIKE '%_fila' THEN 'fila' ELSE 'lista' END || '(');
  END LOOP; END $$;
GRANT EXECUTE ON FUNCTION public.bvb_antes_lista, public.bvb_antes_fila TO authenticated;
GRANT USAGE ON SCHEMA bvb TO authenticated;
\endif

\if :bvb_medir
CREATE TABLE bvb.t (quem text, rpc text, equipe text, q text, versao text, ms numeric, total int, valor numeric);
GRANT ALL ON bvb.t TO authenticated;
CREATE FUNCTION bvb.chamar(_versao text, _rpc text, _q text, _ids uuid[]) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF _versao = 'antes' AND _rpc = 'lista' THEN RETURN public.bvb_antes_lista(0, 10, _q => _q, _corretor_ids => _ids);
  ELSIF _versao = 'antes' THEN RETURN public.bvb_antes_fila(0, 10, _q => _q, _corretor_ids => _ids);
  ELSIF _rpc = 'lista' THEN RETURN public.list_vendas_comerciais_paginadas(0, 10, _q => _q, _corretor_ids => _ids);
  ELSE RETURN public.list_vendas_comerciais_paginadas_fila(0, 10, _q => _q, _corretor_ids => _ids); END IF;
END $$;
CREATE FUNCTION bvb.medir(_quem text, _uid uuid, _equipe boolean, _reps int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rpc text; q text; k int; v text; t0 timestamptz; j jsonb; ids uuid[];
  qs text[] := ARRAY['__nulo__', 'BVB-7', 'Bvbairro 7', 'Bvb', 'e7x'];
BEGIN
  ids := CASE WHEN _equipe THEN (SELECT array_agg(id) FROM bvb.u WHERE rn % 2 = 0) END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  FOREACH rpc IN ARRAY ARRAY['lista', 'fila'] LOOP
    FOREACH q IN ARRAY qs LOOP
      FOR k IN 0.._reps LOOP  -- k = 0 é aquecimento (descartado)
        FOREACH v IN ARRAY CASE WHEN k % 2 = 0 THEN ARRAY['antes', 'depois'] ELSE ARRAY['depois', 'antes'] END LOOP
          EXECUTE 'SET LOCAL ROLE authenticated';
          t0 := clock_timestamp();
          j := bvb.chamar(v, rpc, nullif(q, '__nulo__'), ids);
          IF k > 0 THEN
            INSERT INTO bvb.t VALUES (_quem, rpc, CASE WHEN _equipe THEN 'com_equipe' ELSE 'sem_equipe' END,
              CASE q WHEN '__nulo__' THEN 'nula' WHEN 'BVB-7' THEN 'codigo' WHEN 'Bvbairro 7' THEN 'endereco'
                     WHEN 'Bvb' THEN 'nome3_todos' ELSE 'nome3_um' END,
              v, extract(epoch FROM clock_timestamp() - t0) * 1000, (j->>'total_count')::int, (j->>'total_valor')::numeric);
          END IF;
          EXECUTE 'RESET ROLE';
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
SELECT bvb.medir('admin', '7dd997f7-2021-43ea-af9c-e758b826fcfd', false, 11);
SELECT bvb.medir('admin', '7dd997f7-2021-43ea-af9c-e758b826fcfd', true, 11);
SELECT bvb.medir('gestor', 'cab7391a-463f-4d97-b99b-ced6e4696796', false, 11);
SELECT bvb.medir('gestor', 'cab7391a-463f-4d97-b99b-ced6e4696796', true, 11);
SELECT bvb.medir('corretor', (SELECT id FROM bvb.u WHERE rn = 2), false, 11);

CREATE TABLE bvb.m AS
  SELECT quem, rpc, equipe, q,
    round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) FILTER (WHERE versao = 'antes')::numeric, 1) AS antes,
    round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) FILTER (WHERE versao = 'depois')::numeric, 1) AS depois,
    max(total) FILTER (WHERE versao = 'antes') AS t_antes, max(total) FILTER (WHERE versao = 'depois') AS t_depois,
    count(DISTINCT total) FILTER (WHERE versao = 'depois') AS n_tot_depois,
    count(*) FILTER (WHERE versao = 'antes') AS n_antes, count(*) FILTER (WHERE versao = 'depois') AS n_depois
  FROM bvb.t GROUP BY 1, 2, 3, 4;
-- Tabela de tempos (só números e códigos).
SELECT format('bench %s %s %s %s antes_ms=%s depois_ms=%s var=%s%% total=%s/%s', rpc, quem, equipe, q, antes, depois,
  round((depois - antes) / nullif(antes, 0) * 100), t_antes, t_depois)
FROM bvb.m ORDER BY rpc, quem, equipe, q;
-- Aceite §11.
SELECT bvb.check(format('aceite_nome_menor_2s:%s:%s:%s:%s:%sms', rpc, quem, equipe, q, depois), depois < 2000)
FROM bvb.m WHERE q LIKE 'nome3%' ORDER BY rpc, quem, equipe, q;
SELECT bvb.check(format('aceite_controle_sem_piora_10pct:%s:%s:%s:%s', rpc, quem, equipe, q), depois <= antes * 1.10)
FROM bvb.m WHERE q IN ('nula', 'codigo', 'endereco') ORDER BY rpc, quem, equipe, q;
-- Controles: mesmo total antes/depois; a busca por nome acha algo (nunca menos que antes).
SELECT bvb.check(format('controle_total_igual:%s:%s:%s:%s', rpc, quem, equipe, q), t_antes = t_depois AND n_tot_depois = 1)
FROM bvb.m WHERE q IN ('nula', 'codigo', 'endereco') ORDER BY rpc, quem, equipe, q;
SELECT bvb.check('medidas_completas', (SELECT count(*) = 50 AND bool_and(n_antes = 11 AND n_depois = 11) FROM bvb.m));
SELECT bvb.check('nome3_todos_admin_lista_acha_mais', (SELECT t_depois > t_antes FROM bvb.m
  WHERE rpc = 'lista' AND quem = 'admin' AND equipe = 'sem_equipe' AND q = 'nome3_todos'));

SELECT 'FALHA ' || label FROM bvb.results WHERE NOT ok ORDER BY n;
SELECT 'ok ' || label FROM bvb.results WHERE ok ORDER BY n;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok)
FROM bvb.results;
\endif
