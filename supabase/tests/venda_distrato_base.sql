-- Dados 100% fictícios da suíte run-venda-distrato.sh (PR4a, SPEC t_9394be96 item 7, cartão t_abacb0b6).
-- Duas imobiliárias novas (A e B), ids inventados. Roda como postgres dentro da transação DESFEITA do runner.
--   A: AA admin · FI financeiro · GA gestor (equipe TA, de CA) · GX gestor de OUTRA equipe (TX, de CX) ·
--      CA e CX corretores · LO só-Locação · FO só-fotógrafo
--   B: BA admin · CB corretor
-- Vendas (todas com histórico de status; dia = dias atrás):
--   VD  A, CA, padrão, cancelada:  aguardando(30) -> contrato_assinado(20) -> cancelada(5)        => distrato
--   VC  A, CA, padrão, cancelada:  enviada_revisao(30) -> aguardando(20) -> cancelada(5)          => cancelamento
--   VO  A, CA, padrão, cancelada:  cancelada(10) e contrato_assinado(3) DEPOIS (ordem importa)    => cancelamento
--   VL  A, CA, lançamento, cancelada: ocorrencia_analise_financeiro(20) -> cancelada(5)           => distrato
--   VP  A, CA, padrão, cancelada:  ocorrencia_analise_financeiro(20) (sem contrato) -> cancelada => cancelamento
--   VS  A, CA, padrão, cancelada SEM evento 'cancelada' no histórico, com contrato_assinado(20)   => distrato
--   VA  A, CA, padrão, arquivada:  contrato_assinado(20) -> arquivada(5)                          => NULL
--   VX  A, CX, padrão, cancelada:  contrato_assinado(20) -> cancelada(5) (equipe de GX)           => distrato
--   VB  B, CB, padrão, cancelada:  contrato_assinado(20) -> cancelada(5)                          => distrato (só em B)
--   VN  A, CA, padrão, contrato_assinado (ativa, conta no snapshot)                               => NULL
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
INSERT INTO _ids VALUES
  ('A', 'a4d00000-0000-4000-8000-0000000000a0'), ('B', 'b4e00000-0000-4000-8000-0000000000b0'),
  ('AA', 'a4d00000-0000-4000-8000-000000000001'), ('FI', 'a4d00000-0000-4000-8000-000000000002'),
  ('GA', 'a4d00000-0000-4000-8000-000000000003'), ('GX', 'a4d00000-0000-4000-8000-000000000004'),
  ('CA', 'a4d00000-0000-4000-8000-000000000005'), ('CX', 'a4d00000-0000-4000-8000-000000000006'),
  ('LO', 'a4d00000-0000-4000-8000-000000000007'), ('FO', 'a4d00000-0000-4000-8000-000000000008'),
  ('BA', 'b4e00000-0000-4000-8000-000000000001'), ('CB', 'b4e00000-0000-4000-8000-000000000002'),
  ('TA', 'a4d00000-0000-4000-8000-0000000000e1'), ('TX', 'a4d00000-0000-4000-8000-0000000000e2'),
  ('VD', 'a4d00000-0000-4000-8000-0000000000d1'), ('VC', 'a4d00000-0000-4000-8000-0000000000d2'),
  ('VO', 'a4d00000-0000-4000-8000-0000000000d3'), ('VL', 'a4d00000-0000-4000-8000-0000000000d4'),
  ('VP', 'a4d00000-0000-4000-8000-0000000000d5'), ('VS', 'a4d00000-0000-4000-8000-0000000000d6'),
  ('VA', 'a4d00000-0000-4000-8000-0000000000d7'), ('VX', 'a4d00000-0000-4000-8000-0000000000d8'),
  ('VN', 'a4d00000-0000-4000-8000-0000000000d9'), ('VB', 'b4e00000-0000-4000-8000-0000000000d1');
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = _k $$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
  _p text[] := ARRAY['AA','FI','GA','GX','CA','CX','LO','FO','BA','CB'];
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-distrato-a', 'Imobiliaria Ficticia Distrato A', 'ativa'),
    (B, 'teste-distrato-b', 'Imobiliaria Ficticia Distrato B', 'ativa');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(_p) k;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'distrato-' || lower(k) || '@exemplo.test', true,
         CASE WHEN k IN ('BA','CB') THEN B ELSE A END FROM unnest(_p) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k IN ('BA','CB') THEN B ELSE A END, pg_temp.id(k), true FROM unnest(_p) k;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] IN ('BA','CB') THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','FI:financeiro','GA:gestor','GX:gestor',
      'CA:corretor','CX:corretor','LO:locacao','FO:fotografo','BA:admin','CB:corretor']) r) s;
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('GA'), 'Equipe Ficticia Distrato A', A),
    (pg_temp.id('TX'), pg_temp.id('GX'), 'Equipe Ficticia Distrato X', A);
  INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
    (pg_temp.id('CA'), pg_temp.id('TA'), A), (pg_temp.id('CX'), pg_temp.id('TX'), A);
  INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_vendedor_id, status,
      modalidade, codigo_interno, imovel_id, valor_negociado, valor_total_comissao, data_assinatura)
  SELECT pg_temp.id(x[1]), pg_temp.id(x[2]), pg_temp.id(x[3]), pg_temp.id(x[3]), pg_temp.id(x[3]),
         x[4]::public.sale_status, x[5], '99999' || lpad(n::text, 4, '0') || '-1', 'QA-DISTRATO-' || x[1],
         100000 * n, 5000 * n, (now() AT TIME ZONE 'America/Sao_Paulo')::date - 20
    FROM unnest(ARRAY['VD:A:CA:cancelada:padrao', 'VC:A:CA:cancelada:padrao', 'VO:A:CA:cancelada:padrao',
      'VL:A:CA:cancelada:lancamento', 'VP:A:CA:cancelada:padrao', 'VS:A:CA:cancelada:padrao',
      'VA:A:CA:arquivada:padrao', 'VX:A:CX:cancelada:padrao', 'VN:A:CA:contrato_assinado:padrao',
      'VB:B:CB:cancelada:padrao']) WITH ORDINALITY u(r, n), LATERAL (SELECT string_to_array(r, ':') x) s;
  INSERT INTO public.sale_status_history (sale_id, organization_id, para, created_at)
  SELECT pg_temp.id(x[1]), (SELECT organization_id FROM public.sales WHERE id = pg_temp.id(x[1])),
         x[2]::public.sale_status, now() - (x[3] || ' days')::interval
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY[
      'VD:aguardando_assinatura:30', 'VD:contrato_assinado:20', 'VD:cancelada:5',
      'VC:enviada_revisao:30', 'VC:aguardando_assinatura:20', 'VC:cancelada:5',
      'VO:cancelada:10', 'VO:contrato_assinado:3',
      'VL:ocorrencia_analise_financeiro:20', 'VL:cancelada:5',
      'VP:ocorrencia_analise_financeiro:20', 'VP:cancelada:5',
      'VS:contrato_assinado:20',
      'VA:contrato_assinado:20', 'VA:arquivada:5',
      'VX:contrato_assinado:20', 'VX:cancelada:5',
      'VN:contrato_assinado:20',
      'VB:contrato_assinado:20', 'VB:cancelada:5']) r) s;
END $$;
SET LOCAL session_replication_role = origin;

-- Chamar SQL como uma pessoa (role authenticated + claims); erro vira 'ERRO:<sqlstate>'.
CREATE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true); PERFORM set_config('mt.ctx_m', '', true); END $c$;
-- Rótulo de uma venda visto por uma pessoa: 'distrato' | 'cancelamento' | 'null' | 'ERRO:<sqlstate>'.
CREATE FUNCTION pg_temp.rot(_quem text, _venda text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text; _id uuid := pg_temp.id(_venda); -- lido ANTES do SET ROLE (authenticated não lê a temp _ids)
BEGIN
  PERFORM pg_temp.como(pg_temp.id(_quem));
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT coalesce(public.venda_tipo_encerramento($1), ''null'')' INTO _r USING _id;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := 'ERRO:' || SQLSTATE;
  END;
  RESET ROLE;
  PERFORM pg_temp.como(NULL);
  RETURN _r;
END $c$;
-- Mapa venda -> rótulo para uma pessoa, sobre uma lista de vendas.
CREATE FUNCTION pg_temp.mapa(_quem text, _vendas text[]) RETURNS text LANGUAGE sql AS $c$
  SELECT string_agg(v || '=' || pg_temp.rot(_quem, v), ' ' ORDER BY v) FROM unnest(_vendas) v $c$;
