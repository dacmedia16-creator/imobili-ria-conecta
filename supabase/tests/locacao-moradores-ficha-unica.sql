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

-- t_623eeb59: md5 das 3 funções (rollback = produção) e trava do ciclo em locacao_moradores_salvar.
-- md5 de produção (pg_get_functiondef, 19/12/2026): salvar 4c6494b1bfff6536240c5a08679e7578; faltando 36bf3bbf3a2b986f458941cd6e5f814f;
-- itens 2d6a211d73250eb23529771a07938815.
SELECT pg_temp.ok((SELECT md5 FROM md5_estado WHERE estado = 'rollback' AND fn = 'locacao_moradores_salvar') = '4c6494b1bfff6536240c5a08679e7578',
  'md5 rollback = produção: locacao_moradores_salvar');
SELECT pg_temp.ok((SELECT md5 FROM md5_estado WHERE estado = 'rollback' AND fn = 'locacao_contrato_faltando') = '36bf3bbf3a2b986f458941cd6e5f814f',
  'md5 rollback = produção: locacao_contrato_faltando');
SELECT pg_temp.ok((SELECT md5 FROM md5_estado WHERE estado = 'rollback' AND fn = 'locacao_morador_itens') = '2d6a211d73250eb23529771a07938815',
  'md5 rollback = produção: locacao_morador_itens');
SELECT pg_temp.ok((SELECT count(*) FROM md5_estado a JOIN md5_estado b ON a.fn = b.fn AND a.md5 = b.md5 AND a.estado = 'migration' AND b.estado = 'reaplicada') = 3
  AND (SELECT count(*) FROM md5_estado WHERE estado IN ('migration', 'reaplicada')) = 6,
  'md5 reaplicada = migration nas 3 funções');
DO $$ DECLARE _e text; BEGIN
  FOREACH _e IN ARRAY ARRAY['antes', 'migration', 'rollback', 'reaplicada'] LOOP
    PERFORM pg_temp.ok((SELECT sem_cabecalho = '42501' FROM ciclo_estado WHERE estado = _e),
      'ciclo ' || _e || ': ciclo encerrado sem cabeçalho barrado (42501)');
    PERFORM pg_temp.ok((SELECT cabecalho_vencido = '42501' FROM ciclo_estado WHERE estado = _e),
      'ciclo ' || _e || ': cabeçalho vencido barrado (42501)');
    PERFORM pg_temp.ok((SELECT cabecalho_certo = '22023' FROM ciclo_estado WHERE estado = _e),
      'ciclo ' || _e || ': cabeçalho certo passa a trava (chega à validação 22023)');
  END LOOP;
END $$;
SELECT pg_temp.ok((SELECT count(*) FROM public.locacao_moradores) = 1
  AND (SELECT jsonb_array_length(pessoas) FROM public.locacao_moradores WHERE locacao_id = '00000000-0000-4000-8000-000000000002') = 2,
  'ciclo: nenhuma tentativa barrada gravou nada (efeito ausente)');

-- Chamada direta de salvar: sem login e outra imobiliária (negativos) antes das gravações positivas.
DO $$ BEGIN PERFORM set_config('app.org', '00000000-0000-4000-8000-0000000000a1', false); END $$;
SET ROLE anon;
INSERT INTO chamadas SELECT 'anon-salvar', ARRAY[
  public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000001'', ''[]'')')];
RESET ROLE;
DO $$ BEGIN PERFORM set_config('app.org', '00000000-0000-4000-8000-0000000000b2', false); END $$;
SET ROLE authenticated;
INSERT INTO chamadas SELECT 'auth-salvar', ARRAY[
  public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000001'', ''[]'')')];
RESET ROLE;
SELECT pg_temp.ok((SELECT sqlstates[1] FROM chamadas WHERE papel = 'anon-salvar') = '42501', 'sem login: salvar moradores barrado (42501)');
SELECT pg_temp.ok((SELECT sqlstates[1] FROM chamadas WHERE papel = 'auth-salvar') = '42501'
  AND NOT EXISTS (SELECT 1 FROM public.locacao_moradores WHERE locacao_id = '00000000-0000-4000-8000-000000000001'),
  'outra imobiliária: salvar moradores barrado (42501) e nada gravado');

-- Gravações positivas (imobiliária da locação, logado).
DO $$ BEGIN PERFORM set_config('app.org', '00000000-0000-4000-8000-0000000000a1', false); END $$;
SET ROLE authenticated;
SELECT pg_temp.ok(public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000001'', ''[{"id":"00000000-0000-4000-8000-0000000000d1","nome":"Caio Ficticio","cpf":"11122233344","nascimento":"","email":"","telefone":"11999990000"}]'')') = '22023',
  'e-mail obrigatório para todos: sem e-mail é recusado (22023)');
SELECT pg_temp.ok(public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000001'', ''[{"id":"00000000-0000-4000-8000-0000000000d1","nome":"Caio Ficticio","cpf":"11122233344","nascimento":"","email":"caio@exemplo.com","telefone":""}]'')') = '22023',
  'telefone obrigatório para todos: sem telefone é recusado (22023)');
DO $$ BEGIN INSERT INTO res SELECT public.locacao_moradores_salvar('00000000-0000-4000-8000-000000000001',
  '[{"id":"00000000-0000-4000-8000-0000000000d1","nome":"Caio Ficticio","cpf":"11122233344","nascimento":"","email":"caio@exemplo.com","telefone":"11999990000"}]'); END $$;
RESET ROLE;
SELECT pg_temp.ok((SELECT j = jsonb_build_object('ok', true, 'rgs', jsonb_build_array('Cópia do RG — Caio Ficticio')) FROM res)
  AND EXISTS (SELECT 1 FROM public.locacao_moradores WHERE locacao_id = '00000000-0000-4000-8000-000000000001'),
  'salvar sem ciclo e sem cabeçalho: grava (nascimento vazio vale) e não devolve revisao_ficha');
DELETE FROM res;
DO $$ BEGIN PERFORM set_config('request.headers', '{"x-locacao-revisao":"00000000-0000-4000-8000-0000000000c2"}', false); END $$;
SET ROLE authenticated;
DO $$ BEGIN INSERT INTO res SELECT public.locacao_moradores_salvar('00000000-0000-4000-8000-000000000002',
  '[{"id":"00000000-0000-4000-8000-0000000000d2","nome":"Dora Ficticia","cpf":"55566677788","nascimento":"2015-05-05","email":"dora@exemplo.com","telefone":"11988887777"}]'); END $$;
RESET ROLE;
DO $$ BEGIN PERFORM set_config('request.headers', '', false); END $$;
SELECT pg_temp.ok((SELECT j->>'revisao_ficha' = '00000000-0000-4000-8000-0000000000c2' AND (j->>'ok')::boolean FROM res)
  AND (SELECT jsonb_array_length(pessoas) FROM public.locacao_moradores WHERE locacao_id = '00000000-0000-4000-8000-000000000002') = 1,
  'salvar em locação com ciclo e cabeçalho certo: grava e devolve revisao_ficha (sucessora)');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
