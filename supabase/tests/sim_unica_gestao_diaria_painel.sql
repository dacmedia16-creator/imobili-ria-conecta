-- Painel por corretor (t_15372fcf): ensaio com DADO REAL da Única (00000000-0000-4000-8000-000000000001), numa
-- CÓPIA isolada (container sem rede restaurado de backup) ou homologação. BEGIN … ROLLBACK. Imprime SÓ contagens
-- (nenhum nome, telefone ou id). Escolhe 1 admin puro, 1 team leader/gestor com equipe e 1 corretor puro reais.
-- Uso: (cat migration sem BEGIN/COMMIT; cat este arquivo) | psql -At -v ON_ERROR_STOP=1
CREATE TEMP TABLE _r (k text PRIMARY KEY, v text);
CREATE TEMP TABLE _p (papel text PRIMARY KEY, uid uuid);
DO $$
DECLARE _org uuid := '00000000-0000-4000-8000-000000000001';
BEGIN
  INSERT INTO _p SELECT 'admin', ur.user_id FROM public.user_roles ur
    JOIN public.organization_members m ON m.user_id = ur.user_id AND m.organization_id = _org AND m.ativo
    JOIN public.profiles p ON p.id = ur.user_id AND p.ativo
   WHERE ur.organization_id = _org AND ur.role = 'admin'
     AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = ur.user_id AND x.organization_id = _org
                       AND x.role IN ('corretor', 'gestor', 'team_leader'))
   ORDER BY ur.user_id LIMIT 1;
  INSERT INTO _p SELECT 'lider', ur.user_id FROM public.user_roles ur
    JOIN public.organization_members m ON m.user_id = ur.user_id AND m.organization_id = _org AND m.ativo
    JOIN public.profiles p ON p.id = ur.user_id AND p.ativo
   WHERE ur.organization_id = _org AND ur.role IN ('team_leader', 'gestor')
     AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = ur.user_id AND x.organization_id = _org
                       AND x.role IN ('admin', 'super_admin'))
     AND EXISTS (SELECT 1 FROM public.teams t JOIN public.team_members tm ON tm.team_id = t.id
                  WHERE t.organization_id = _org AND t.lider_id = ur.user_id)
   ORDER BY ur.user_id LIMIT 1;
  INSERT INTO _p SELECT 'corretor', ur.user_id FROM public.user_roles ur
    JOIN public.organization_members m ON m.user_id = ur.user_id AND m.organization_id = _org AND m.ativo
    JOIN public.profiles p ON p.id = ur.user_id AND p.ativo
   WHERE ur.organization_id = _org AND ur.role = 'corretor'
     AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = ur.user_id AND x.organization_id = _org
                       AND x.role <> 'corretor')
   ORDER BY ur.user_id LIMIT 1;
END $$;

-- Roda o painel como _papel no mês _mes; guarda linhas, equipes, corretores e totais (ou o SQLSTATE).
CREATE FUNCTION pg_temp.rodar(_papel text, _mes date, _rot text) RETURNS void LANGUAGE plpgsql AS $c$
DECLARE _u uuid := (SELECT uid FROM _p WHERE papel = _papel); _j jsonb;
BEGIN
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _u, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _u::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    SELECT coalesce(jsonb_agg(to_jsonb(p)), '[]') INTO _j FROM public.gestao_diaria_painel(_mes, NULL) p;
    RESET ROLE;
    INSERT INTO _r VALUES
      (_rot || '.linhas', jsonb_array_length(_j)::text),
      (_rot || '.equipes', (SELECT count(DISTINCT x ->> 'equipe_id') FROM jsonb_array_elements(_j) x)::text),
      (_rot || '.sem_equipe', (SELECT count(*) FROM jsonb_array_elements(_j) x WHERE x ->> 'equipe_id' IS NULL)::text),
      (_rot || '.atividades', (SELECT coalesce(sum((x->>'ligacao')::int + (x->>'v1')::int + (x->>'v2')::int + (x->>'acm')::int + (x->>'visita_comprador')::int), 0) FROM jsonb_array_elements(_j) x)::text),
      (_rot || '.captacao', (SELECT coalesce(sum((x->>'captacao')::int), 0) FROM jsonb_array_elements(_j) x)::text),
      (_rot || '.venda', (SELECT coalesce(sum((x->>'venda')::int), 0) FROM jsonb_array_elements(_j) x)::text);
    CREATE TEMP TABLE IF NOT EXISTS _vis (rot text, uid uuid);
    INSERT INTO _vis SELECT _rot, (x ->> 'user_id')::uuid FROM jsonb_array_elements(_j) x;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    INSERT INTO _r VALUES (_rot || '.erro', SQLSTATE);
  END;
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
END $c$;

DO $$
DECLARE _m0 date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date; _mes date; _rot text;
BEGIN
  INSERT INTO _r SELECT 'escolhidos', string_agg(papel, ',' ORDER BY papel) FROM _p;
  FOREACH _rot IN ARRAY ARRAY['m0', 'm1'] LOOP
    _mes := CASE _rot WHEN 'm0' THEN _m0 ELSE (_m0 - interval '1 month')::date END;
    PERFORM pg_temp.rodar('admin', _mes, 'admin.' || _rot);
    PERFORM pg_temp.rodar('lider', _mes, 'lider.' || _rot);
    PERFORM pg_temp.rodar('corretor', _mes, 'corretor.' || _rot);
  END LOOP;
END $$;

-- Soma DIRETA das tabelas no mês, para as pessoas que o admin vê (empresa toda) — independente da RPC.
CREATE TEMP TABLE IF NOT EXISTS _vis (rot text, uid uuid);
DO $$
DECLARE _org uuid := '00000000-0000-4000-8000-000000000001';
  _m0 date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date; _ini date; _fim date; _rot text;
BEGIN
  FOREACH _rot IN ARRAY ARRAY['m0', 'm1'] LOOP
    _ini := CASE _rot WHEN 'm0' THEN _m0 ELSE (_m0 - interval '1 month')::date END;
    _fim := (_ini + interval '1 month' - interval '1 day')::date;
    INSERT INTO _r VALUES
      ('direto.' || _rot || '.atividades', (SELECT coalesce(sum(d.quantidade), 0) FROM public.carreira_diario d
         WHERE d.organization_id = _org AND d.dia BETWEEN _ini AND _fim
           AND d.tipo IN ('ligacao', 'v1', 'v2', 'acm', 'visita_comprador')
           AND d.user_id IN (SELECT uid FROM _vis WHERE rot = 'admin.' || _rot))::text),
      ('direto.' || _rot || '.atividades_org_inteira', (SELECT coalesce(sum(d.quantidade), 0) FROM public.carreira_diario d
         WHERE d.organization_id = _org AND d.dia BETWEEN _ini AND _fim
           AND d.tipo IN ('ligacao', 'v1', 'v2', 'acm', 'visita_comprador'))::text),
      ('direto.' || _rot || '.captacao', (SELECT count(*) FROM public.exclusive_captures c
         WHERE c.organization_id = _org AND c.status = 'aprovada' AND c.discarded_at IS NULL
           AND coalesce(c.captador_original_id, c.captor_id) IN (SELECT uid FROM _vis WHERE rot = 'admin.' || _rot)
           AND coalesce(c.signed_on, public.exclusive_aprovada_em(c.id)) BETWEEN _ini AND _fim)::text),
      ('direto.' || _rot || '.venda_lados', (SELECT coalesce(sum(
           (s.corretor_captador_id IS NOT DISTINCT FROM v.uid)::int + (s.corretor_vendedor_id IS NOT DISTINCT FROM v.uid)::int), 0)
         FROM (SELECT DISTINCT o.sale_id, oc.user_id AS uid FROM public.vendas_comerciais_canonicas() k
                 JOIN public.sales s2 ON s2.id = k.sale_id
                 JOIN public.occurrences o ON o.sale_id = k.sale_id
                 JOIN public.occurrence_commissions oc ON oc.occurrence_id = o.id
                WHERE s2.organization_id = _org AND k.data_fechamento BETWEEN _ini AND _fim
                  AND coalesce(oc.sem_cadastro_confirmado, false) = false
                  AND oc.user_id IN (SELECT uid FROM _vis WHERE rot = 'admin.' || _rot)) v
         JOIN public.sales s ON s.id = v.sale_id)::text),
      ('direto.equipes_org', (SELECT count(*) FROM public.teams WHERE organization_id = _org)::text)
    ON CONFLICT (k) DO NOTHING;
  END LOOP;
  INSERT INTO _r VALUES ('lider.m1.contido_no_admin', (NOT EXISTS (SELECT uid FROM _vis WHERE rot = 'lider.m1'
    EXCEPT SELECT uid FROM _vis WHERE rot = 'admin.m1'))::text);
  INSERT INTO _r VALUES ('lider.m1.equipe_unica_do_lider', (SELECT count(DISTINCT t.id) FROM public.teams t
    WHERE t.organization_id = _org AND public.equipe_vigente(t.lider_id, now()) IS NOT NULL
      AND t.lider_id = (SELECT uid FROM _p WHERE papel = 'lider'))::text);
END $$;
SELECT k || '=' || v FROM _r ORDER BY k;
