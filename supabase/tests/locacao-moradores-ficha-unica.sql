-- Suíte t_b6bfb842 (kit v3). Roda SÓ pelo runner-sql.sh, depois de: setup, rollback (= produção), acl-base, migration,
-- sonda-migration, rollback, sonda-rollback, migration, sonda-reaplicada. Só dados fictícios; só rótulo/ok/contagem.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;

DO $$ DECLARE _e text; BEGIN
  FOREACH _e IN ARRAY ARRAY['antes', 'migration', 'rollback', 'reaplicada'] LOOP
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM acl_estado WHERE estado = _e AND anon_exec)
      AND (SELECT count(*) FROM acl_estado WHERE estado = _e) = 2, 'acl ' || _e || ': anon sem execução em faltando e itens');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM acl_estado WHERE estado = _e AND auth_exec)
      AND (SELECT count(*) FROM acl_estado WHERE estado = _e) = 2, 'acl ' || _e || ': authenticated sem execução em faltando e itens');
  END LOOP;
END $$;
SELECT pg_temp.ok((SELECT NOT anon_exec AND auth_exec AND existe FROM acl_mora WHERE estado = 'migration'),
  'acl migration: definir resposta só para authenticated (anon sem execução)');
SELECT pg_temp.ok((SELECT NOT anon_exec AND auth_exec AND existe FROM acl_mora WHERE estado = 'reaplicada'),
  'acl reaplicada: definir resposta só para authenticated (anon sem execução)');

CREATE TEMP TABLE chamadas(papel text, sqlstates text[]);
GRANT ALL ON chamadas TO PUBLIC;
SET ROLE anon;
INSERT INTO chamadas SELECT 'anon', ARRAY[
  public.kit_err('SELECT public.locacao_contrato_faltando((SELECT l FROM public.locacoes l LIMIT 1))'),
  public.kit_err('SELECT public.locacao_morador_itens((SELECT l FROM public.locacoes l LIMIT 1))'),
  public.kit_err('SELECT public.locacao_locatario_mora_definir(''00000000-0000-4000-8000-000000000001'', false)')];
RESET ROLE;
DO $$ BEGIN PERFORM set_config('app.org', '00000000-0000-4000-8000-0000000000b2', false); END $$;
SET ROLE authenticated;
INSERT INTO chamadas SELECT 'auth', ARRAY[
  public.kit_err('SELECT public.locacao_contrato_faltando((SELECT l FROM public.locacoes l LIMIT 1))'),
  public.kit_err('SELECT public.locacao_morador_itens((SELECT l FROM public.locacoes l LIMIT 1))'),
  public.kit_err('SELECT public.locacao_locatario_mora_definir(''00000000-0000-4000-8000-000000000001'', false)')];
RESET ROLE;
SELECT pg_temp.ok((SELECT sqlstates[1:2] FROM chamadas WHERE papel = 'anon') = ARRAY['42501', '42501'],
  'sem login: chamada direta a faltando e itens barrada (42501)');
SELECT pg_temp.ok((SELECT sqlstates[1:2] FROM chamadas WHERE papel = 'auth') = ARRAY['42501', '42501'],
  'outra imobiliária (logado): chamada direta a faltando e itens barrada (42501)');
SELECT pg_temp.ok((SELECT sqlstates[3] FROM chamadas WHERE papel = 'anon') = '42501', 'sem login: definir resposta barrada (42501)');
SELECT pg_temp.ok((SELECT sqlstates[3] FROM chamadas WHERE papel = 'auth') = '42501', 'outra imobiliária: definir resposta barrada (42501)');
SELECT pg_temp.ok(NOT (SELECT locatario_nao_mora FROM public.locacoes WHERE id = '00000000-0000-4000-8000-000000000001'),
  'outra imobiliária: a resposta não mudou (efeito ausente)');
DO $$ BEGIN PERFORM set_config('app.org', '00000000-0000-4000-8000-0000000000a1', false); END $$;
SET ROLE authenticated;
DO $$ BEGIN PERFORM public.locacao_locatario_mora_definir('00000000-0000-4000-8000-000000000001', false); END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT locatario_nao_mora FROM public.locacoes WHERE id = '00000000-0000-4000-8000-000000000001'),
  'mesma imobiliária: responder Não grava');
SET ROLE authenticated;
DO $$ BEGIN PERFORM public.locacao_locatario_mora_definir('00000000-0000-4000-8000-000000000001', true); END $$;
RESET ROLE;
SELECT pg_temp.ok(NOT (SELECT locatario_nao_mora FROM public.locacoes WHERE id = '00000000-0000-4000-8000-000000000001'),
  'mesma imobiliária: responder Sim volta ao padrão');

SELECT pg_temp.ok(NOT (SELECT locatario_nao_mora FROM public.locacoes WHERE id = '00000000-0000-4000-8000-000000000002'),
  'locação antiga sem resposta salva = Sim (padrão)');
SELECT pg_temp.ok(public.locacao_contrato_faltando(l) = ARRAY['prazo (meses)', 'dia de vencimento'],
  'Sim sem moradores: não cobra moradores (só prazo e vencimento)') FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000001';
SELECT pg_temp.ok(public.locacao_contrato_faltando(l) = ARRAY[]::text[],
  'Sim com tudo preenchido: nada falta') FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000002';
UPDATE public.locacoes SET locatario_nao_mora = true WHERE id IN ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
SELECT pg_temp.ok('informe quem vai morar no imóvel' = ANY (public.locacao_contrato_faltando(l)),
  'Não sem morador: falta "informe quem vai morar no imóvel"') FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000001';
SELECT pg_temp.ok(public.locacao_contrato_faltando(l) = ARRAY[]::text[],
  'Não com morador informado: libera') FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000002';
SELECT pg_temp.ok(public.locacao_morador_itens(l) = ARRAY['Cópia do RG — Ana Ficticia', 'Cópia do RG — Bia Ficticia'],
  'documento com foto exigido de todos: adulto e menor') FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000002';
SELECT pg_temp.ok(public.locacao_morador_itens(l) = ARRAY[]::text[],
  'sem moradores: nenhum documento exigido') FROM public.locacoes l WHERE id = '00000000-0000-4000-8000-000000000001';

SELECT pg_temp.ok((SELECT NOT coluna FROM rb), 'rollback: coluna removida');
SELECT pg_temp.ok((SELECT cobra_moradores FROM rb), 'rollback: faltando volta a cobrar moradores');
SELECT pg_temp.ok((SELECT itens = 1 FROM rb), 'rollback: documento volta a ser só do adulto');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'locacoes' AND column_name = 'locatario_nao_mora'),
  'reaplicada: coluna volta');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
