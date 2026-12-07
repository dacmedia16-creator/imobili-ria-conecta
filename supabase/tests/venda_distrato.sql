-- Suíte de COMPORTAMENTO do PR4a (SPEC t_9394be96 item 7, seção 7.2 e matriz 9; cartão t_abacb0b6). Roda DEPOIS da
-- migration, dentro da transação DESFEITA de run-venda-distrato.sh, sobre os dados de venda_distrato_base.sql.
-- Rótulo esperado por pessoa (matriz 9.1, linha "Rótulo Distrato"): admin/financeiro veem a imobiliária; gestor/TL
-- só a equipe que lidera; corretor só as próprias; outra equipe, só-Locação, só-fotógrafo e outra org não veem.
CREATE TEMP TABLE _vendas AS SELECT ARRAY['VA','VB','VC','VD','VL','VN','VO','VP','VS','VX'] AS v;
-- Rótulos "da verdade" (quem vê a venda): VD/VL/VS/VX/VB distrato; VC/VO/VP cancelamento; VA (arquivada)/VN null.
CREATE FUNCTION pg_temp.esperado(_vendas_vistas text[]) RETURNS text LANGUAGE sql AS $c$
  SELECT string_agg(v || '=' || CASE WHEN v = ANY (_vendas_vistas) THEN
           CASE WHEN v IN ('VD','VL','VS','VX','VB') THEN 'distrato'
                WHEN v IN ('VC','VO','VP') THEN 'cancelamento' ELSE 'null' END
         ELSE 'null' END, ' ' ORDER BY v)
    FROM unnest((SELECT v FROM _vendas)) v $c$;
CREATE FUNCTION pg_temp.confere(_nome text, _quem text, _vistas text[]) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO _t (nome, ok, info)
  SELECT _nome, m = e, CASE WHEN m = e THEN m ELSE 'obtido ' || m || ' | esperado ' || e END
    FROM (SELECT pg_temp.mapa(_quem, (SELECT v FROM _vendas)) m, pg_temp.esperado(_vistas) e) x $c$;

-- 1) Rótulos esperados nas canceladas (admin da A vê a imobiliária toda)
SELECT pg_temp.confere('rotulos: admin A -> distrato (assinada antes), cancelamento (sem assinatura / assinatura DEPOIS / '
  || 'analise sem contrato na padrao), lancamento no financeiro = distrato, sem evento cancelada + assinada = distrato, '
  || 'arquivada e ativa = null', 'AA', ARRAY['VA','VC','VD','VL','VN','VO','VP','VS','VX']);
INSERT INTO _t (nome, ok, info)
SELECT 'rotulos: status continua cancelada (nenhum dado alterado)',
  count(*) FILTER (WHERE status = 'cancelada') = 8 AND count(*) FILTER (WHERE status = 'arquivada') = 1, count(*)::text
  FROM public.sales WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'));

-- 2) Matriz de acesso (SPEC 9.1 / 9.3 PR4a)
SELECT pg_temp.confere('matriz: financeiro A ve a imobiliaria', 'FI', ARRAY['VA','VC','VD','VL','VN','VO','VP','VS','VX']);
SELECT pg_temp.confere('matriz: gestor da equipe (GA) ve so as vendas da equipe; nao ve a de outra equipe (VX)', 'GA',
  ARRAY['VA','VC','VD','VL','VN','VO','VP','VS']);
SELECT pg_temp.confere('matriz: gestor de OUTRA equipe (GX) nao ve as vendas de CA; ve so a da propria equipe', 'GX', ARRAY['VX']);
SELECT pg_temp.confere('matriz: corretor dono (CA) ve as proprias; NAO rotula venda de terceiro (VX)', 'CA',
  ARRAY['VA','VC','VD','VL','VN','VO','VP','VS']);
SELECT pg_temp.confere('matriz: outro corretor (CX) nao rotula as vendas de CA', 'CX', ARRAY['VX']);
SELECT pg_temp.confere('matriz: so-Locacao nao ve nenhuma', 'LO', ARRAY[]::text[]);
SELECT pg_temp.confere('matriz: so-fotografo nao ve nenhuma', 'FO', ARRAY[]::text[]);
DO $$
DECLARE _r text; _id uuid := pg_temp.id('VD');
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    SET LOCAL ROLE anon;
    EXECUTE 'SELECT public.venda_tipo_encerramento($1)' INTO _r USING _id;
    _r := 'executou';
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('matriz: anon nao executa (sem EXECUTE)', _r = '42501', _r);
END $$;

-- 3) 2 organizações (SPEC 7.2): B não aparece para A, A não aparece para B; também com a RLS DESLIGADA (o filtro de
--    organização está na função, não só na RLS).
CREATE TEMP TABLE _a1 AS SELECT pg_temp.mapa('AA', (SELECT v FROM _vendas)) AS m;
SELECT pg_temp.confere('2 orgs: admin da B nao rotula nada da A; ve so a propria (VB)', 'BA', ARRAY['VB']);
SELECT pg_temp.confere('2 orgs: corretor da B ve so a propria', 'CB', ARRAY['VB']);
-- Mais dados em B (outra venda cancelada depois de assinada): o resultado de A tem de ficar idêntico.
SET LOCAL session_replication_role = replica;
INSERT INTO public.sales (id, organization_id, corretor_id, status, modalidade, codigo_interno, imovel_id, valor_negociado,
    valor_total_comissao)
VALUES ('b4e00000-0000-4000-8000-0000000000d2', pg_temp.id('B'), pg_temp.id('CB'), 'cancelada', 'padrao', '999990099-1',
  'QA-DISTRATO-VB2', 1, 1);
INSERT INTO public.sale_status_history (sale_id, organization_id, para, created_at) VALUES
  ('b4e00000-0000-4000-8000-0000000000d2', pg_temp.id('B'), 'contrato_assinado', now() - interval '9 days'),
  ('b4e00000-0000-4000-8000-0000000000d2', pg_temp.id('B'), 'cancelada', now() - interval '2 days');
-- Histórico "contaminado" com o id de uma venda de A mas organização B: não pode virar distrato em A (VC).
INSERT INTO public.sale_status_history (sale_id, organization_id, para, created_at) VALUES
  (pg_temp.id('VC'), pg_temp.id('B'), 'contrato_assinado', now() - interval '25 days');
SET LOCAL session_replication_role = origin;
INSERT INTO _t (nome, ok, info) SELECT '2 orgs: dados novos em B nao mudam o resultado de A',
  pg_temp.mapa('AA', (SELECT v FROM _vendas)) = m, m FROM _a1;
DO $$
BEGIN
  ALTER TABLE public.sales DISABLE ROW LEVEL SECURITY;
  ALTER TABLE public.sale_status_history DISABLE ROW LEVEL SECURITY;
END $$;
SELECT pg_temp.confere('2 orgs + RLS desligada: admin da B continua sem ver a A', 'BA', ARRAY['VB']);
SELECT pg_temp.confere('2 orgs + RLS desligada: corretor da B continua sem ver a A', 'CB', ARRAY['VB']);
INSERT INTO _t (nome, ok, info) SELECT '2 orgs + RLS desligada: admin da A nao ve a B e o historico de B nao rotula VC',
  pg_temp.mapa('AA', (SELECT v FROM _vendas)) = m, pg_temp.mapa('AA', (SELECT v FROM _vendas)) FROM _a1;
DO $$
BEGIN
  ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.sale_status_history ENABLE ROW LEVEL SECURITY;
END $$;
INSERT INTO _t (nome, ok, info) SELECT '2 orgs: RLS religada nas 2 tabelas',
  bool_and(relrowsecurity), string_agg(relname || ':' || relrowsecurity, ',')
  FROM pg_class WHERE oid IN ('public.sales'::regclass, 'public.sale_status_history'::regclass);

-- 4) Movimentação do período (Início): distratos ⊂ encerradas; a soma não muda (o total vem da RPC inalterada).
DO $$
DECLARE _ini timestamptz := now() - interval '40 days'; _fim timestamptz := now() + interval '1 day';
  _enc_antes int := (SELECT encerradas FROM _mov_antes); _enc int; _dis int; _ok boolean;
BEGIN
  PERFORM pg_temp.como(pg_temp.id('AA'));
  SET LOCAL ROLE authenticated;
  _enc := (public.dashboard_movimentacao_periodo(_ini, _fim) ->> 'encerradas_quantidade')::int;
  -- Mesma conta do front (contarDistratosPeriodo): histórico 'cancelada' no período + rótulo distrato.
  SELECT count(*) INTO _dis FROM (SELECT DISTINCT h.sale_id FROM public.sale_status_history h
     WHERE h.para = 'cancelada' AND h.created_at >= _ini AND h.created_at < _fim) x
   WHERE public.venda_tipo_encerramento(x.sale_id) = 'distrato';
  RESET ROLE;
  PERFORM pg_temp.como(NULL);
  _ok := _enc = _enc_antes AND _dis = 3 AND _enc = 6 AND (_enc - _dis) + _dis = _enc_antes;
  INSERT INTO _t (nome, ok, info) VALUES ('movimentacao: encerradas igual antes/depois (6); 3 distratos + 3 canceladas = 6',
    _ok, format('encerradas antes %s depois %s; distratos %s; canceladas %s', _enc_antes, _enc, _dis, _enc - _dis));
END $$;
