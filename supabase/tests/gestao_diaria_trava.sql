-- Gestão Diária, trava D2 (t_3fb22707, Denis 07/12, opção 2). Casos por papel, chamados pelo runner em cada fase:
--   pg_temp.casos_antes()  -> corpo de PRODUÇÃO: reproduz a brecha (admin/super_admin puros lançam);
--   pg_temp.casos_depois() -> com a migration: matriz completa;
--   pg_temp.casos_rollback() -> corpo de produção de volta (a brecha volta = comportamento de produção).
-- Ins(_quem) = INSERT de 1 ligação hoje, como o +1 da tela (sem user_id/organization_id: o banco preenche).
-- eq: compara o resultado de UMA execução (o texto do resultado vai para o log sem executar de novo).
CREATE FUNCTION pg_temp.eq(_nome text, _res text, _esp text) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.ok(_nome, _res = _esp, _res) $$;
CREATE FUNCTION pg_temp.ins(_quem text, _extra text DEFAULT '') RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.como(_quem, 'INSERT INTO public.carreira_diario (tipo, quantidade' || _extra) $$;
-- Forma curta do INSERT padrão.
CREATE FUNCTION pg_temp.mais1(_quem text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.ins(_quem, ') VALUES (''ligacao'', 1)') $$;

CREATE FUNCTION pg_temp.casos_antes() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.eq('ANTES (brecha) admin puro consegue lançar no corpo de produção', pg_temp.mais1('adm_a'), 'ok:1');
  PERFORM pg_temp.eq('ANTES (brecha) super_admin puro consegue lançar no corpo de produção', pg_temp.mais1('sa_a'), 'ok:1');
  PERFORM pg_temp.ok('ANTES corretor lança', pg_temp.mais1('cor_a') = 'ok:1');
END $$;

CREATE FUNCTION pg_temp.casos_depois() RETURNS void LANGUAGE plpgsql AS $$
DECLARE _id uuid; _r text; _antes bigint;
BEGIN
  -- Negativos (opção 2): admin/super_admin SEM corretor/gestor/TL na org do registro.
  PERFORM pg_temp.eq('admin puro recusado 42501', pg_temp.mais1('adm_a'), 'erro:42501');
  PERFORM pg_temp.eq('super_admin puro recusado 42501', pg_temp.mais1('sa_a'), 'erro:42501');
  PERFORM pg_temp.eq('admin em A com corretor só na org B recusado 42501 (papel conta na org do registro)',
    pg_temp.mais1('admcruz'), 'erro:42501');
  PERFORM pg_temp.eq('financeiro em A que é admin só na org B lança em A (admin de outra org não conta)',
    pg_temp.mais1('finadm'), 'ok:1');
  PERFORM pg_temp.ok('admin puro recusado também com dia de ontem e outro tipo',
    pg_temp.ins('adm_a', ', dia) VALUES (''acm'', 2, (now() AT TIME ZONE ''America/Sao_Paulo'')::date - 1)') = 'erro:42501');
  -- Positivos.
  PERFORM pg_temp.eq('corretor lança', pg_temp.mais1('cor_a'), 'ok:1');
  PERFORM pg_temp.eq('team leader lança', pg_temp.mais1('tl_a'), 'ok:1');
  PERFORM pg_temp.eq('gestor lança', pg_temp.mais1('ges_a'), 'ok:1');
  PERFORM pg_temp.eq('admin + corretor (mesma org) continua lançando', pg_temp.mais1('admcor_a'), 'ok:1');
  PERFORM pg_temp.eq('super_admin + gestor (mesma org) continua lançando', pg_temp.mais1('sages_a'), 'ok:1');
  PERFORM pg_temp.eq('corretor em A que é admin só na org B lança em A', pg_temp.mais1('cruz'), 'ok:1');
  PERFORM pg_temp.ok('registro do +1 fica em nome do próprio, na org A, hoje',
    (SELECT count(*) = 1 FROM public.carreira_diario WHERE user_id = pg_temp.fx('tl_a')
       AND organization_id = pg_temp.fx('org_a') AND dia = (now() AT TIME ZONE 'America/Sao_Paulo')::date));
  -- Outra org e anon.
  PERFORM pg_temp.eq('corretor da org B lança na própria org', pg_temp.mais1('cor_b'), 'ok:1');
  _r := pg_temp.ins('cor_b', ', organization_id) VALUES (''ligacao'', 1, ''' || pg_temp.fx('org_a') || ''')');
  PERFORM pg_temp.ok('corretor da org B NÃO lança na org A (42501)', _r = 'erro:42501', _r);
  PERFORM pg_temp.eq('anon NÃO lança (42501)', pg_temp.mais1('anon'), 'erro:42501');
  _r := pg_temp.ins('cor_a', ', user_id) VALUES (''ligacao'', 1, ''' || pg_temp.fx('tl_a') || ''')');
  PERFORM pg_temp.ok('corretor NÃO lança em nome de outro (42501)', _r = 'erro:42501', _r);
  -- Desfazer: apaga o próprio; registro alheio = 0 linhas.
  _id := pg_temp.linha('cor_a', 'org_a');
  PERFORM pg_temp.ok('admin puro NÃO apaga registro do corretor (0 linhas)',
    pg_temp.como('adm_a', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) = 'ok:0');
  PERFORM pg_temp.ok('super_admin puro NÃO apaga registro do corretor (0 linhas)',
    pg_temp.como('sa_a', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) = 'ok:0');
  PERFORM pg_temp.ok('team leader NÃO apaga registro alheio (0 linhas)',
    pg_temp.como('tl_a', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) = 'ok:0');
  PERFORM pg_temp.ok('corretor da org B NÃO apaga registro da org A (0 linhas)',
    pg_temp.como('cor_b', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) = 'ok:0');
  PERFORM pg_temp.ok('anon NÃO apaga (42501 ou 0 linhas)',
    pg_temp.como('anon', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) IN ('erro:42501', 'ok:0'));
  PERFORM pg_temp.ok('registro do corretor continua lá depois das tentativas alheias',
    EXISTS (SELECT 1 FROM public.carreira_diario WHERE id = _id));
  PERFORM pg_temp.ok('corretor desfaz o próprio (1 linha)',
    pg_temp.como('cor_a', format('DELETE FROM public.carreira_diario WHERE id = %L AND user_id = %L', _id, pg_temp.fx('cor_a'))) = 'ok:1');
  _id := pg_temp.linha('tl_a', 'org_a');
  PERFORM pg_temp.ok('team leader desfaz o próprio (1 linha)',
    pg_temp.como('tl_a', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) = 'ok:1');
  _id := pg_temp.linha('ges_a', 'org_a');
  PERFORM pg_temp.ok('gestor desfaz o próprio (1 linha)',
    pg_temp.como('ges_a', format('DELETE FROM public.carreira_diario WHERE id = %L', _id)) = 'ok:1');
  -- meu_diario_contagens continua respondendo para admin (zeros), sem erro.
  _r := pg_temp.como('adm_a', 'SELECT * FROM public.meu_diario_contagens()');
  PERFORM pg_temp.ok('meu_diario_contagens por admin responde sem erro', _r LIKE 'ok:%', _r);
  -- Corpo de produção preservado.
  PERFORM pg_temp.eq('usuário inativo continua recusado (42501)', pg_temp.mais1('ina_a'), 'erro:42501');
  PERFORM pg_temp.ok('dia futuro continua 22023',
    pg_temp.ins('cor_a', ', dia) VALUES (''ligacao'', 1, (now() AT TIME ZONE ''America/Sao_Paulo'')::date + 1)') = 'erro:22023');
  PERFORM pg_temp.ok('dia -32 continua 22023',
    pg_temp.ins('cor_a', ', dia) VALUES (''ligacao'', 1, (now() AT TIME ZONE ''America/Sao_Paulo'')::date - 32)') = 'erro:22023');
  PERFORM pg_temp.ok('dia -31 continua aceito',
    pg_temp.ins('cor_a', ', dia) VALUES (''ligacao'', 1, (now() AT TIME ZONE ''America/Sao_Paulo'')::date - 31)') = 'ok:1');
  PERFORM pg_temp.ok('visita com Meu Plano ligado continua 22023',
    pg_temp.ins('cor_b', ') VALUES (''visita'', 1)') = 'erro:22023');
  PERFORM pg_temp.ok('v1 com Meu Plano desligado continua 22023',
    pg_temp.ins('cor_a', ') VALUES (''v1'', 1)') = 'erro:22023');
  _antes := (SELECT count(*) FROM public.carreira_diario);
  _r := pg_temp.como('srv', format('INSERT INTO public.carreira_diario (organization_id, user_id, tipo) VALUES (%L, %L, ''ligacao'')',
    pg_temp.fx('org_a'), pg_temp.fx('adm_a')));
  PERFORM pg_temp.ok('sem usuário (serviço/importação, auth.uid() NULL) passa como hoje', _r = 'ok:1', _r);
END $$;

CREATE FUNCTION pg_temp.casos_rollback() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.ok('ROLLBACK admin puro volta a lançar (= produção)', pg_temp.mais1('adm_a') = 'ok:1');
  PERFORM pg_temp.ok('ROLLBACK corretor continua lançando', pg_temp.mais1('cor_a') = 'ok:1');
  PERFORM pg_temp.ok('ROLLBACK usuário inativo continua 42501', pg_temp.mais1('ina_a') = 'erro:42501');
END $$;
