-- Suíte checklist-trava (cartão t_9e3e573d, SPEC t_10b53014 §6 "F1 — critério de pronto"). TOTAL ESPERADO = 29.
-- Rode SEMPRE pelo runner do kit (supabase/tests/run-checklist-trava.sh), depois da guarda (fixtures fictícias),
-- migration, rollback, pos_rollback e migration reaplicada, numa única transação DESFEITA. Nunca em produção.
--
-- Conta (spec §6): 4 papéis (corretor, gestor, admin, service_role) × 3 ações (inserir, apagar, atualizar) em captação
-- ATIVA = 12 negativos + 3 papéis (corretor, gestor, admin) × 2 ações (inserir, apagar) em RASCUNHO = 6 positivos
-- + inserir pelo corretor em enviada (1) e em em_assinatura (1) + marketing em ativa: inserir e apagar (2)
-- + código antigo trocado bloqueia (1) + link aguardando_gestor bloqueia (1) + código sem captação permite (1)
-- + captação descartada permite (1) + mesma chave em outra imobiliária não é afetada (1) + anon recusado (1)
-- + manutenção postgres permitida (1) = 12+6+2+2+1+1+1+1+1+1+1 = 29.
--
-- Como cada caso roda: pg_temp.caso(quem, sql) troca a SESSÃO de verdade (SET SESSION AUTHORIZATION), porque a trava
-- olha session_user: o runner entra como supabase_admin, que é exceção de manutenção. Pessoas logadas e anon entram
-- como "authenticator" (o mesmo usuário do PostgREST) com SET ROLE authenticated/anon/service_role e o JWT na sessão;
-- "postgres" entra como postgres. Devolve 'trava' (SQLSTATE 42501 com a mensagem fixa da trava), 'e=<SQLSTATE>' (outro
-- erro) ou 'n=<linhas afetadas>', mais '|igual' ou '|mudou' (impressão digital das marcações das 2 imobiliárias de
-- teste, lida como superusuário antes e depois). Nada de linha de tabela é impresso: só rótulo, ok/FALHA e contagem.
--
-- UPDATE por papel logado (corretor/gestor/admin): a tabela NÃO tem policy de UPDATE (spec §2), então a RLS já filtra
-- a linha antes do gatilho e o comando afeta 0 linhas sem erro. Para essas 3 células o oráculo é 'n=0|igual' (negado e
-- marcação intacta). A trava no UPDATE é provada por service_role (sem RLS), que recebe 42501 (spec §6, linha "Teste
-- de UPDATE").

CREATE FUNCTION pg_temp.fp() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(d.id || '|' || d.organization_id || '|' || d.listing_code || '|' || d.action_id || '|' ||
                                 coalesce(d.done_by::text, '-') || '|' || d.done_at, ';' ORDER BY d.id), ''))
    FROM public.owner_feedback_action_done d WHERE d.organization_id IN (pg_temp.id('A'), pg_temp.id('B')) $$;

CREATE FUNCTION pg_temp.caso(_quem text, _sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _antes text := pg_temp.fp(); _res text; _n bigint; _uid uuid := pg_temp.id(_quem);
BEGIN
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  IF _quem = 'postgres' THEN
    SET LOCAL SESSION AUTHORIZATION postgres;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
  ELSE
    SET LOCAL SESSION AUTHORIZATION authenticator;
    IF _quem = 'service' THEN
      PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      PERFORM set_config('role', 'service_role', true);
    ELSIF _quem = 'anon' THEN
      PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      PERFORM set_config('role', 'anon', true);
    ELSE
      IF _uid IS NULL THEN RAISE EXCEPTION 'caso: pessoa desconhecida' USING ERRCODE = 'P0001'; END IF;
      PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
      PERFORM set_config('role', 'authenticated', true);
    END IF;
  END IF;
  BEGIN
    EXECUTE _sql;
    GET DIAGNOSTICS _n = ROW_COUNT;
    _res := 'n=' || _n;
  EXCEPTION WHEN others THEN
    _res := CASE WHEN SQLSTATE = '42501' AND SQLERRM = 'Checklist travado: captação ativa' THEN 'trava'
                 ELSE 'e=' || SQLSTATE END;
  END;
  RESET ROLE;
  RESET SESSION AUTHORIZATION;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  RETURN _res || CASE WHEN pg_temp.fp() = _antes THEN '|igual' ELSE '|mudou' END;
END $$;

-- Comandos montados (só ids/códigos fictícios). Logado: organization_id e done_by pelos DEFAULTs (current_org_id/auth.uid).
CREATE FUNCTION pg_temp.ins(_c text, _a text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.owner_feedback_action_done (listing_code, action_id) VALUES (%L, %L)',
                pg_temp.c(_c), pg_temp.id(_a)) $$;
CREATE FUNCTION pg_temp.del(_c text, _a text) RETURNS text LANGUAGE sql AS $$
  SELECT format('DELETE FROM public.owner_feedback_action_done WHERE organization_id = %L AND listing_code = %L AND action_id = %L',
                pg_temp.id('A'), pg_temp.c(_c), pg_temp.id(_a)) $$;
CREATE FUNCTION pg_temp.upd(_c text, _a text) RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE public.owner_feedback_action_done SET done_at = done_at - interval ''1 day'' WHERE organization_id = %L AND listing_code = %L AND action_id = %L',
                pg_temp.id('A'), pg_temp.c(_c), pg_temp.id(_a)) $$;
-- service_role não tem auth.uid()/current_org_id(): informa organização e autor.
CREATE FUNCTION pg_temp.ins_sr(_c text, _a text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.owner_feedback_action_done (organization_id, listing_code, action_id, done_by) VALUES (%L, %L, %L, %L)',
                pg_temp.id('A'), pg_temp.c(_c), pg_temp.id(_a), pg_temp.id('corretor')) $$;

-- ========== 1. Captação ATIVA (aprovada): 4 papéis × 3 ações = 12 negativos ==========
-- Cada um: SQLSTATE 42501 da trava E marcações inalteradas (UPDATE logado: 0 linhas pela falta de policy, ver topo).
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('ATV', 'k2')) = 'trava|igual', 'ativa: corretor inserir negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.del('ATV', 'k1')) = 'trava|igual', 'ativa: corretor apagar negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.upd('ATV', 'k1')) = 'n=0|igual', 'ativa: corretor atualizar negado (sem policy, marcação igual)');
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.ins('ATV', 'k2')) = 'trava|igual', 'ativa: gestor inserir negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.del('ATV', 'k1')) = 'trava|igual', 'ativa: gestor apagar negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.upd('ATV', 'k1')) = 'n=0|igual', 'ativa: gestor atualizar negado (sem policy, marcação igual)');
SELECT pg_temp.ok(pg_temp.caso('admin', pg_temp.ins('ATV', 'k2')) = 'trava|igual', 'ativa: admin inserir negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('admin', pg_temp.del('ATV', 'k1')) = 'trava|igual', 'ativa: admin apagar negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('admin', pg_temp.upd('ATV', 'k1')) = 'n=0|igual', 'ativa: admin atualizar negado (sem policy, marcação igual)');
SELECT pg_temp.ok(pg_temp.caso('service', pg_temp.ins_sr('ATV', 'k2')) = 'trava|igual', 'ativa: service_role inserir negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('service', pg_temp.del('ATV', 'k1')) = 'trava|igual', 'ativa: service_role apagar negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('service', pg_temp.upd('ATV', 'k1')) = 'trava|igual', 'ativa: service_role atualizar negado (42501, marcação igual)');

-- ========== 2. Captação em RASCUNHO: 3 papéis × 2 ações = 6 positivos ==========
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('RAS', 'k4')) = 'n=1|mudou', 'rascunho: corretor inserir permitido');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.del('RAS', 'k1')) = 'n=1|mudou', 'rascunho: corretor apagar permitido');
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.ins('RAS', 'k5')) = 'n=1|mudou', 'rascunho: gestor inserir permitido');
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.del('RAS', 'k2')) = 'n=1|mudou', 'rascunho: gestor apagar permitido');
SELECT pg_temp.ok(pg_temp.caso('admin', pg_temp.ins('RAS', 'k6')) = 'n=1|mudou', 'rascunho: admin inserir permitido');
SELECT pg_temp.ok(pg_temp.caso('admin', pg_temp.del('RAS', 'k3')) = 'n=1|mudou', 'rascunho: admin apagar permitido');

-- ========== 3. Enviada e em_assinatura seguem editáveis (2) ==========
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('ENV', 'k1')) = 'n=1|mudou', 'enviada: corretor inserir permitido');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('ASS', 'k1')) = 'n=1|mudou', 'em_assinatura: corretor inserir permitido');

-- ========== 4. Plano de Marketing nunca travado, mesmo em captação ativa (2) ==========
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('ATV', 'm2')) = 'n=1|mudou', 'ativa: marketing inserir pelo corretor permitido');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.del('ATV', 'm1')) = 'n=1|mudou', 'ativa: marketing apagar pelo corretor permitido');

-- ========== 5. Ligação captação <-> código (D-2) e casos de borda (4) ==========
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('OLD', 'k1')) = 'trava|igual', 'codigo antigo trocado de captacao ativa bloqueia');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('AGU', 'k1')) = 'trava|igual', 'link aguardando_gestor de captacao ativa bloqueia');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('SEM', 'k1')) = 'n=1|mudou', 'codigo sem captacao permite');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('DSC', 'k1')) = 'n=1|mudou', 'captacao aprovada descartada permite');

-- ========== 6. Outra imobiliária, sem login e manutenção (3) ==========
-- B: mesmo código/chave do ATV da A, sem captação na B -> marca normalmente.
SELECT pg_temp.ok(pg_temp.caso('admin_b', format('INSERT INTO public.owner_feedback_action_done (listing_code, action_id) VALUES (%L, %L)',
                  pg_temp.c('ATV'), pg_temp.id('kb1'))) = 'n=1|mudou', 'outra imobiliaria: mesma chave nao e afetada');
-- Sem login: recusado pela permissão da tabela (não pela trava) e nada muda.
SELECT pg_temp.ok(pg_temp.caso('anon', pg_temp.ins_sr('SEM', 'k2')) = 'e=42501|igual', 'sem login (anon) recusado, contagem igual');
-- Manutenção direta (session_user postgres): passa pela trava na captação ativa.
SELECT pg_temp.ok(pg_temp.caso('postgres', pg_temp.del('ATV', 'k3')) = 'n=1|mudou', 'manutencao postgres permitida em captacao ativa');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
