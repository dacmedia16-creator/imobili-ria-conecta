-- Suíte de COMPORTAMENTO do PR4b (SPEC t_9394be96 item 6, seção 7.2 e matriz 9; cartão t_0d0024f6). Roda DEPOIS
-- da migration, dentro da transação DESFEITA de run-visitas-resumo.sh, sobre os dados de visitas_resumo_base.sql.
-- Período: novembro/2026. Esperado (ver o cabeçalho da base):
--   imobiliária A inteira: comprovadas F1,F2,F3,F4,F6 = 5 (completas F1,F3,F6 = 3; parciais F2,F4 = 2);
--                          declaradas v1 = 2 (CA) + 1 (CX) = 3; v2 = 1 (CA) + 2 (CT) = 3; visita_comprador = 3.
--   equipe TA (GA: CA):    comprovadas F1,F2,F6 = 3 (2 completas, 1 parcial); declaradas v1 2, v2 1, comprador 3.
--   equipe TT (TL: CT):    comprovadas F4 = 1 (0, 1);                         declaradas v2 2.
--   equipe TX (GX: CX):    comprovadas F3 = 1 (1, 0);                         declaradas v1 1.

-- 1) Contrato (ADR 5): chaves exatas, sem total geral
DO $$
DECLARE _j jsonb; _uid uuid := pg_temp.id('AA');
BEGIN
  PERFORM pg_temp.como(_uid);
  SET LOCAL ROLE authenticated;
  _j := public.visitas_resumo_periodo('2026-11-01', '2026-11-30');
  RESET ROLE;
  PERFORM pg_temp.como(NULL);
  INSERT INTO _t (nome, ok, info) VALUES
    ('contrato: chaves de 1o nivel = {comprovadas, declaradas} (sem total_geral)',
     (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_j) k) = ARRAY['comprovadas', 'declaradas'],
     (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(_j) k)),
    ('contrato: comprovadas = {completas, parciais, total_fichas}',
     (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_j -> 'comprovadas') k) = ARRAY['completas', 'parciais', 'total_fichas'],
     (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(_j -> 'comprovadas') k)),
    ('contrato: declaradas = {v1, v2, visita_comprador} (tipo antigo visita fora)',
     (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_j -> 'declaradas') k) = ARRAY['v1', 'v2', 'visita_comprador'],
     (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(_j -> 'declaradas') k)),
    ('contrato: nenhuma chave total_geral/total em nenhum nivel do JSON',
     _j::text !~ '"total_geral"' AND NOT (_j ? 'total') AND NOT ((_j -> 'declaradas') ? 'total'), _j::text);
END $$;

-- 2) Positivos da matriz (SPEC 9.1, linha "Bloco Visitas")
SELECT pg_temp.confere('positivo: admin A ve a imobiliaria (5 fichas: 3 completas, 2 parciais; v1 3, v2 3, comprador 3)',
  'AA', pg_temp.esp(5, 3, 2, 3, 3, 3));
SELECT pg_temp.confere('positivo: super_admin A ve a imobiliaria', 'SA', pg_temp.esp(5, 3, 2, 3, 3, 3));
SELECT pg_temp.confere('positivo: financeiro A ve a imobiliaria', 'FI', pg_temp.esp(5, 3, 2, 3, 3, 3));
SELECT pg_temp.confere('positivo: gestor GA ve SO a propria equipe (sem CX, sem CT)', 'GA', pg_temp.esp(3, 2, 1, 2, 1, 3));
SELECT pg_temp.confere('positivo: team leader TL ve SO a propria equipe', 'TL', pg_temp.esp(1, 0, 1, 0, 2, 0));
SELECT pg_temp.confere('positivo: gestor de OUTRA equipe (GX) ve so a dele, nao a de GA', 'GX', pg_temp.esp(1, 1, 0, 1, 0, 0));
SELECT pg_temp.confere('positivo: gestor SEM equipe ve zero (nao a imobiliaria)', 'GS', pg_temp.esp(0, 0, 0, 0, 0, 0));

-- 3) Negativos da matriz (SPEC 9.3 PR4b): erro 42501
SELECT pg_temp.confere('negativo: corretor CA recebe erro', 'CA', 'ERRO:42501');
SELECT pg_temp.confere('negativo: corretor CT recebe erro', 'CT', 'ERRO:42501');
SELECT pg_temp.confere('negativo: so-Locacao recebe erro', 'LO', 'ERRO:42501');
SELECT pg_temp.confere('negativo: so-fotografo recebe erro', 'FO', 'ERRO:42501');
DO $$
DECLARE _r text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    SET LOCAL ROLE anon;
    EXECUTE 'SELECT public.visitas_resumo_periodo(''2026-11-01''::date, ''2026-11-30''::date)::text' INTO _r;
    _r := 'executou';
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('negativo: anon recebe erro (sem EXECUTE)', _r = '42501', _r);
END $$;
DO $$
DECLARE _r text;
BEGIN
  PERFORM pg_temp.como(NULL);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT public.visitas_resumo_periodo(''2026-11-01''::date, ''2026-11-30''::date)::text' INTO _r;
    _r := 'executou';
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('negativo: authenticated sem login (sem sub) recebe erro', _r = '42501', _r);
END $$;
DO $$
DECLARE _r text; _uid uuid := pg_temp.id('AA');
BEGIN
  PERFORM pg_temp.como(_uid);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT public.visitas_resumo_periodo(''2026-11-30''::date, ''2026-11-01''::date)::text' INTO _r;
    _r := 'executou';
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM pg_temp.como(NULL);
  INSERT INTO _t (nome, ok, info) VALUES ('negativo: periodo invertido recebe erro 22023', _r = '22023', _r);
END $$;

-- 4) Duas organizações (SPEC 7.2): B ainda vazia; depois entram dados em B; A continua IDÊNTICA
SELECT pg_temp.confere('2 orgs: admin B antes dos dados de B ve zero (nada de A)', 'BA', pg_temp.esp(0, 0, 0, 0, 0, 0));
CREATE TEMP TABLE _a_antes AS SELECT pg_temp.res('AA') AS r, pg_temp.res('GA') AS g;
SET LOCAL session_replication_role = replica;
INSERT INTO public.visita_visitas (organization_id, visita_ficha_id, versao, ligacao, broker_id, data_visita, situacao, capture_id)
SELECT pg_temp.id('B'), md5('visitas-' || f)::uuid, 1, 'captacao', pg_temp.id('CB'),
       ('2026-11-10 12:00'::timestamp AT TIME ZONE 'America/Sao_Paulo'), 'completo', pg_temp.id('KB')
  FROM unnest(ARRAY['G1', 'G2']) f;
-- Ficha de B ligada a uma captação de A e com o corretor de A (dado cruzado): continua fora de A.
INSERT INTO public.visita_visitas (organization_id, visita_ficha_id, versao, ligacao, broker_id, data_visita, situacao, capture_id)
VALUES (pg_temp.id('B'), md5('visitas-G3')::uuid, 1, 'captacao', pg_temp.id('CA'),
        ('2026-11-10 12:00'::timestamp AT TIME ZONE 'America/Sao_Paulo'), 'completo', pg_temp.id('KA'));
INSERT INTO public.carreira_diario (organization_id, user_id, dia, tipo, quantidade) VALUES
  (pg_temp.id('B'), pg_temp.id('CB'), '2026-11-10', 'v1', 7),
  (pg_temp.id('B'), pg_temp.id('CA'), '2026-11-10', 'v2', 9);
SET LOCAL session_replication_role = origin;
INSERT INTO _t (nome, ok, info)
SELECT '2 orgs: admin A IDENTICO depois de entrar dados em B (inclusive ficha/diario de B com pessoa de A)',
  r = pg_temp.res('AA'), r FROM _a_antes;
INSERT INTO _t (nome, ok, info)
SELECT '2 orgs: gestor GA IDENTICO depois de entrar dados em B', g = pg_temp.res('GA'), g FROM _a_antes;
SELECT pg_temp.confere('2 orgs: admin B ve so B (G1, G2 e nao G3 ligada a captacao de A; diario gravado em B: v1 7, v2 9)', 'BA', pg_temp.esp(2, 2, 0, 7, 9, 0));
SELECT pg_temp.confere('2 orgs: corretor B recebe erro', 'CB', 'ERRO:42501');

-- 5) RLS DESLIGADA nas tabelas lidas: a função é DEFINER, o filtro tem de estar nela (resultado de A igual)
ALTER TABLE public.visita_visitas DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.carreira_diario DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.exclusive_captures DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members DISABLE ROW LEVEL SECURITY;
INSERT INTO _t (nome, ok, info)
SELECT 'RLS desligada: admin A continua sem B', r = pg_temp.res('AA'), r FROM _a_antes;
INSERT INTO _t (nome, ok, info)
SELECT 'RLS desligada: gestor GA continua so com a propria equipe', g = pg_temp.res('GA'), g FROM _a_antes;
SELECT pg_temp.confere('RLS desligada: admin B continua so com B', 'BA', pg_temp.esp(2, 2, 0, 7, 9, 0));
SELECT pg_temp.confere('RLS desligada: corretor A continua recebendo erro', 'CA', 'ERRO:42501');
ALTER TABLE public.visita_visitas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carreira_diario ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exclusive_captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

-- 6) Só leitura: nenhuma linha mudou
INSERT INTO _t (nome, ok, info)
SELECT 'so leitura: fichas e diario das orgs de teste continuam com as mesmas contagens',
  (SELECT count(*) FROM public.visita_visitas WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'))) = 11
  AND (SELECT count(*) FROM public.carreira_diario WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B'))) = 10,
  (SELECT count(*) FROM public.visita_visitas WHERE organization_id IN (pg_temp.id('A'), pg_temp.id('B')))::text || ' fichas';
