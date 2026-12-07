-- Dados 100% fictícios da suíte run-visitas-resumo.sh (PR4b, SPEC t_9394be96 item 6, cartão t_0d0024f6).
-- Duas imobiliárias novas (A e B), ids inventados. Roda como postgres dentro da transação DESFEITA do runner.
--   A: AA admin · SA super_admin · FI financeiro · GA gestor (equipe TA: CA) · TL team_leader (equipe TT: CT) ·
--      GX gestor de OUTRA equipe (TX: CX) · GS gestor SEM equipe · CA, CT e CX corretores · LO só-Locação ·
--      FO só-fotógrafo
--   B: BA admin · CB corretor
-- Período da suíte: 01/11/2026 a 30/11/2026 (dia em America/Sao_Paulo).
-- Comprovadas (visita_visitas), A:
--   F1 CA, captação KA, completo,            10/11 12h SP                => conta
--   F2 CA, KA, finalizado_parcial,           15/11 12h SP                => conta
--   F3 CX, KX, completo,                     20/11 12h SP                => conta (equipe de GX)
--   F4 CT, KT, finalizado_parcial,           05/11 12h SP                => conta (equipe do TL)
--   F5 CA, SEM captação (endereço/código),   12/11                       => fora (não ligada a captação)
--   F6 CA, KA, completo, 30/11 23h SP (= 01/12 02h UTC)                   => conta (corte pelo dia em SP)
--   F7 CA, KA, completo, 31/10 23h SP (= 01/11 02h UTC)                   => fora (fora do período em SP)
--   F8 CA, captação KB (de B) gravada em A,  12/11                       => fora (captação de outra org)
-- Comprovadas, B (inseridas DEPOIS da 1ª leitura, ver visitas_resumo.sql): G1/G2 CB, KB, completo, 10/11.
-- Declaradas (carreira_diario), A: CA v1×2, v2×1, visita_comprador×3, visita(antiga)×5, ligacao×4 em 10/11;
--   CA v1×1 em 01/12 (fora); CX v1×1 em 11/11; CT v2×2 em 12/11. B: CB v1×7 em 10/11 (depois da 1ª leitura).
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
INSERT INTO _ids VALUES
  ('A', 'a6b00000-0000-4000-8000-0000000000a0'), ('B', 'b6c00000-0000-4000-8000-0000000000b0'),
  ('AA', 'a6b00000-0000-4000-8000-000000000001'), ('SA', 'a6b00000-0000-4000-8000-000000000002'),
  ('FI', 'a6b00000-0000-4000-8000-000000000003'), ('GA', 'a6b00000-0000-4000-8000-000000000004'),
  ('TL', 'a6b00000-0000-4000-8000-000000000005'), ('GX', 'a6b00000-0000-4000-8000-000000000006'),
  ('GS', 'a6b00000-0000-4000-8000-000000000007'), ('CA', 'a6b00000-0000-4000-8000-000000000008'),
  ('CT', 'a6b00000-0000-4000-8000-000000000009'), ('CX', 'a6b00000-0000-4000-8000-00000000000a'),
  ('LO', 'a6b00000-0000-4000-8000-00000000000b'), ('FO', 'a6b00000-0000-4000-8000-00000000000c'),
  ('BA', 'b6c00000-0000-4000-8000-000000000001'), ('CB', 'b6c00000-0000-4000-8000-000000000002'),
  ('TA', 'a6b00000-0000-4000-8000-0000000000e1'), ('TT', 'a6b00000-0000-4000-8000-0000000000e2'),
  ('TX', 'a6b00000-0000-4000-8000-0000000000e3'),
  ('KA', 'a6b00000-0000-4000-8000-0000000000c1'), ('KT', 'a6b00000-0000-4000-8000-0000000000c2'),
  ('KX', 'a6b00000-0000-4000-8000-0000000000c3'), ('KB', 'b6c00000-0000-4000-8000-0000000000c1');
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = _k $$;

-- A homologação não tem visita_visitas (vem do sync do Visita em produção). Cria com a definição de PRODUÇÃO
-- (colunas, chave e checagens lidas em 07/12/2026), RLS LIGADA e SEM política, como em produção: só uma função
-- SECURITY DEFINER lê. Some no ROLLBACK do runner.
CREATE TABLE IF NOT EXISTS public.visita_visitas (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  visita_ficha_id uuid NOT NULL,
  versao bigint NOT NULL CHECK (versao >= 1),
  code text CHECK (code ~ '^[0-9]{9}-[0-9]{1,6}$'),
  code_key text,
  ligacao text NOT NULL CHECK (ligacao IN ('lista', 'endereco', 'captacao', 'captacao_endereco')),
  broker_id uuid,
  data_visita timestamptz NOT NULL,
  situacao text NOT NULL CHECK (char_length(situacao) <= 40),
  nota_localizacao smallint, nota_tamanho smallint, nota_planta smallint, nota_acabamento smallint,
  nota_conservacao smallint, nota_areas_comuns smallint, nota_preco smallint, nota_corretor smallint,
  respondida_em timestamptz,
  comentario text CHECK (char_length(comentario) <= 500),
  recebido_em timestamptz NOT NULL DEFAULT now(),
  capture_id uuid,
  CONSTRAINT visita_visitas_pkey PRIMARY KEY (organization_id, visita_ficha_id),
  CONSTRAINT visita_visitas_ligada CHECK (capture_id IS NOT NULL OR (code IS NOT NULL AND code_key IS NOT NULL))
);
ALTER TABLE public.visita_visitas ENABLE ROW LEVEL SECURITY;
INSERT INTO _t (nome, ok, info)
SELECT 'controle: visita_visitas com RLS ligada e SEM politica (como em producao)',
  c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid), 'ok'
  FROM pg_class c WHERE c.oid = 'public.visita_visitas'::regclass;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
  _p text[] := ARRAY['AA','SA','FI','GA','TL','GX','GS','CA','CT','CX','LO','FO','BA','CB'];
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-visitas-a', 'Imobiliaria Ficticia Visitas A', 'ativa'),
    (B, 'teste-visitas-b', 'Imobiliaria Ficticia Visitas B', 'ativa');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(_p) k;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'visitas-' || lower(k) || '@exemplo.test', true,
         CASE WHEN k IN ('BA','CB') THEN B ELSE A END FROM unnest(_p) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('BA','CB') THEN B ELSE A END, pg_temp.id(k), true FROM unnest(_p) k;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] IN ('BA','CB') THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','SA:super_admin','FI:financeiro',
      'GA:gestor','TL:team_leader','GX:gestor','GS:gestor','CA:corretor','CT:corretor','CX:corretor',
      'LO:locacao','FO:fotografo','BA:admin','CB:corretor']) r) s;
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('GA'), 'Equipe Ficticia Visitas A', A),
    (pg_temp.id('TT'), pg_temp.id('TL'), 'Equipe Ficticia Visitas TL', A),
    (pg_temp.id('TX'), pg_temp.id('GX'), 'Equipe Ficticia Visitas X', A);
  INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
    (pg_temp.id('CA'), pg_temp.id('TA'), A), (pg_temp.id('CT'), pg_temp.id('TT'), A),
    (pg_temp.id('CX'), pg_temp.id('TX'), A);
  INSERT INTO public.exclusive_captures (id, organization_id, captor_id, created_by, template)
  SELECT pg_temp.id(x[1]), pg_temp.id(x[2]), pg_temp.id(x[3]), pg_temp.id(x[3]), 'campolim'
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['KA:A:CA','KT:A:CT','KX:A:CX','KB:B:CB']) r) s;
  -- Comprovadas da A (horário em SP convertido para timestamptz).
  INSERT INTO public.visita_visitas (organization_id, visita_ficha_id, versao, code, code_key, ligacao, broker_id,
      data_visita, situacao, capture_id)
  SELECT A, md5('visitas-' || x[1])::uuid, 1,
         CASE WHEN x[3] = '' THEN '123456789-1' END, CASE WHEN x[3] = '' THEN 'rua ficticia|1' END,
         CASE WHEN x[3] = '' THEN 'endereco' ELSE 'captacao' END,
         pg_temp.id(x[2]), (x[5]::timestamp AT TIME ZONE 'America/Sao_Paulo'), x[4], pg_temp.id(nullif(x[3], ''))
    FROM (SELECT string_to_array(r, '|') x FROM unnest(ARRAY[
      'F1|CA|KA|completo|2026-11-10 12:00', 'F2|CA|KA|finalizado_parcial|2026-11-15 12:00',
      'F3|CX|KX|completo|2026-11-20 12:00', 'F4|CT|KT|finalizado_parcial|2026-11-05 12:00',
      'F5|CA||completo|2026-11-12 12:00', 'F6|CA|KA|completo|2026-11-30 23:00',
      'F7|CA|KA|completo|2026-10-31 23:00', 'F8|CA|KB|completo|2026-11-12 12:00']) r) s;
  -- Declaradas da A.
  INSERT INTO public.carreira_diario (organization_id, user_id, dia, tipo, quantidade)
  SELECT A, pg_temp.id(x[1]), x[2]::date, x[3], x[4]::int
    FROM (SELECT string_to_array(r, '|') x FROM unnest(ARRAY[
      'CA|2026-11-10|v1|2', 'CA|2026-11-10|v2|1', 'CA|2026-11-10|visita_comprador|3', 'CA|2026-11-10|visita|5',
      'CA|2026-11-10|ligacao|4', 'CA|2026-12-01|v1|1', 'CX|2026-11-11|v1|1', 'CT|2026-11-12|v2|2']) r) s;
END $$;
SET LOCAL session_replication_role = origin;

-- Chamar SQL como uma pessoa (role authenticated + claims).
CREATE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true); END $c$;
-- Resumo de novembro/2026 visto por uma pessoa: o JSON (texto, chaves ordenadas pelo jsonb) ou 'ERRO:<sqlstate>'.
CREATE FUNCTION pg_temp.res(_quem text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text; _uid uuid := pg_temp.id(_quem); -- lido ANTES do SET ROLE (authenticated não lê a temp _ids)
BEGIN
  PERFORM pg_temp.como(_uid);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT public.visitas_resumo_periodo(''2026-11-01''::date, ''2026-11-30''::date)::text' INTO _r;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := 'ERRO:' || SQLSTATE;
  END;
  RESET ROLE;
  PERFORM pg_temp.como(NULL);
  RETURN _r;
END $c$;
-- JSON esperado (mesma forma do contrato ADR 5).
CREATE FUNCTION pg_temp.esp(_tot int, _comp int, _parc int, _v1 int, _v2 int, _vc int) RETURNS text
LANGUAGE sql AS $c$
  SELECT jsonb_build_object(
    'comprovadas', jsonb_build_object('total_fichas', _tot, 'completas', _comp, 'parciais', _parc),
    'declaradas', jsonb_build_object('v1', _v1, 'v2', _v2, 'visita_comprador', _vc))::text $c$;
CREATE FUNCTION pg_temp.confere(_nome text, _quem text, _esperado text) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO _t (nome, ok, info)
  SELECT _nome, r = _esperado, CASE WHEN r = _esperado THEN r ELSE 'obtido ' || r || ' | esperado ' || _esperado END
    FROM (SELECT pg_temp.res(_quem) r) x $c$;
