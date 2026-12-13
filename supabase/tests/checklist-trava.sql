-- Suíte checklist-trava (cartão t_9e3e573d, SPEC t_10b53014 §6 "F1 — critério de pronto"). TOTAL ESPERADO = 29.
-- Rode SEMPRE pelo runner do kit (supabase/tests/run-checklist-trava.sh), depois da guarda (fixtures fictícias),
-- migration, rollback, pos_rollback e migration reaplicada, numa única transação DESFEITA. Nunca em produção.
--
-- Conta (spec §6): 4 papéis (corretor, gestor, admin, service_role) × 3 ações (inserir, apagar, atualizar) em captação
-- ATIVA = 12 negativos + 3 papéis (corretor, gestor, admin) × 2 ações (inserir, apagar) em RASCUNHO = 6 positivos
-- + inserir pelo corretor em enviada (1) e em em_assinatura (1) + marketing em ativa: inserir e apagar (2)
-- + código antigo trocado bloqueia (1) + link aguardando_gestor bloqueia (1) + código sem captação permite (1)
-- + captação descartada permite (1) + outra imobiliária (1) + anon (1) + manutenção postgres permitida (1)
-- = 12+6+2+2+1+1+1+1+1+1+1 = 29 rótulos.
--
-- Devolução 1 (revisor): a matriz §4 inteira entra como SUBCASOS dentro desses 29 rótulos (o total não muda):
--   * leitura de verdade por papel (SELECT como a pessoa, pela RLS): corretor/gestor/admin veem tudo do código
--     (oráculo independente: contagem lida como superusuário, > 0); outro corretor, outra imobiliária e anon não veem;
--   * escrita/remoção do outro corretor, da outra imobiliária contra a A e do anon, em ativa e em não ativa;
--   * exclusão/reclassificação pelo CATÁLOGO (cascata, D-3): 42501 + mensagem, ação e marcações preservadas; controles
--     livres: desativar (active=false), apagar ação de marketing e ação de checklist sem captação ativa.
-- Cada subcaso é um comando separado (ordem garantida) que grava (rótulo, ok) em s; o rótulo só passa se TODOS os
-- subcasos passaram E a quantidade de subcasos for exatamente a declarada (subcaso que some = FALHA).
--
-- Como cada caso roda: pg_temp.caso(quem, sql) troca a SESSÃO de verdade (SET SESSION AUTHORIZATION), porque a trava
-- olha session_user: o runner entra como supabase_admin, que é exceção de manutenção. Pessoas logadas e anon entram
-- como "authenticator" (o mesmo usuário do PostgREST) com SET ROLE authenticated/anon/service_role e o JWT na sessão;
-- "postgres" entra como postgres. Escrita devolve 'trava' (SQLSTATE 42501 com a mensagem fixa da trava), 'e=<SQLSTATE>'
-- (outro erro) ou 'n=<linhas afetadas>', mais '|igual'/'|mudou' (impressão digital das marcações das 2 imobiliárias
-- de teste, lida como superusuário antes e depois). Leitura (sql começando por SELECT) devolve 'v=<contagem vista>'.
-- Nada de linha de tabela é impresso: só rótulo, ok/FALHA e contagem.
--
-- UPDATE por papel logado: a tabela NÃO tem policy de UPDATE (spec §2), então a RLS filtra a linha antes do gatilho e o
-- comando afeta 0 linhas sem erro ('n=0|igual'). A trava no UPDATE sem RLS é provada por service_role (BYPASSRLS),
-- que recebe 42501 (spec §6, linha "Teste de UPDATE").

CREATE FUNCTION pg_temp.fp() RETURNS text LANGUAGE sql AS $$
  SELECT count(*) || ':' || md5(coalesce(string_agg(to_jsonb(d)::text, ';' ORDER BY d.id), ''))
    FROM public.owner_feedback_action_done d WHERE d.organization_id IN (pg_temp.id('A'), pg_temp.id('B')) $$;
-- Catálogo das 2 imobiliárias de teste (sem updated_at, que o gatilho existente mexe).
CREATE FUNCTION pg_temp.cat() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(a.id || '|' || a.organization_id || '|' || a.list || '|' || a.active, ';' ORDER BY a.id), ''))
    FROM public.owner_feedback_actions a WHERE a.organization_id IN (pg_temp.id('A'), pg_temp.id('B')) $$;
-- Oráculo independente da leitura: quantas marcações o código tem (lido como superusuário, sem RLS).
CREATE FUNCTION pg_temp.total(_org text, _c text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.owner_feedback_action_done d
   WHERE d.organization_id = pg_temp.id(_org) AND d.listing_code = pg_temp.c(_c) $$;

-- _desfaz = true: a escrita é medida e DESFEITA num subbloco (usado nas tentativas negativas pelo catálogo, para que,
-- sem a trava, a cascata não apague a ação k1 de verdade e derrube rótulos seguintes; cada controle falha só na célula).
CREATE FUNCTION pg_temp.caso(_quem text, _sql text, _desfaz bool DEFAULT false) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _antes text := pg_temp.fp(); _res text; _n bigint; _uid uuid := pg_temp.id(_quem);
        _ler bool := _sql LIKE 'SELECT %'; _medido bool := false;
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
    IF _ler THEN
      EXECUTE _sql INTO _n;
      _res := 'v=' || _n;
    ELSE
      EXECUTE _sql;
      GET DIAGNOSTICS _n = ROW_COUNT;
      _res := 'n=' || _n;
      IF _desfaz THEN
        RESET ROLE;
        RESET SESSION AUTHORIZATION;
        _res := _res || CASE WHEN pg_temp.fp() = _antes THEN '|igual' ELSE '|mudou' END;
        _medido := true;
        RAISE EXCEPTION 'desfaz' USING ERRCODE = 'P0099';
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    IF NOT (_medido AND SQLSTATE = 'P0099') THEN
      _res := CASE WHEN SQLSTATE = '42501' AND SQLERRM = 'Checklist travado: captação ativa' THEN 'trava'
                   ELSE 'e=' || SQLSTATE END;
    END IF;
  END;
  IF _medido THEN
    RESET ROLE;
    RESET SESSION AUTHORIZATION;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN _res;
  END IF;
  RESET ROLE;
  RESET SESSION AUTHORIZATION;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  IF _ler AND _res LIKE 'v=%' THEN RETURN _res; END IF;
  RETURN _res || CASE WHEN pg_temp.fp() = _antes THEN '|igual' ELSE '|mudou' END;
END $$;

-- Subcasos: s(rótulo, ok). pg_temp.sub grava 1 subcaso; pg_temp.fecha(rótulo, qtd) vira 1 linha do relatório.
CREATE TEMP TABLE s(rot text, ok bool);
CREATE FUNCTION pg_temp.sub(_rot text, _ok bool) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO s VALUES (_rot, coalesce(_ok, false)) $$;          -- NULL conta como FALHA
CREATE FUNCTION pg_temp.fecha(_rot text, _qtd int) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.ok((SELECT count(*) = _qtd AND bool_and(ok) FROM s WHERE rot = _rot), _rot) $$;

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
-- Insere informando organização (da A) e autor: service_role (sem auth.uid/current_org_id), anon e a outra imobiliária
-- tentando gravar na A.
CREATE FUNCTION pg_temp.ins_a(_c text, _a text, _autor text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.owner_feedback_action_done (organization_id, listing_code, action_id, done_by) VALUES (%L, %L, %L, %L)',
                pg_temp.id('A'), pg_temp.c(_c), pg_temp.id(_a), pg_temp.id(_autor)) $$;
CREATE FUNCTION pg_temp.ins_sr(_c text, _a text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ins_a(_c, _a, 'corretor') $$;
-- Leitura como a pessoa: marcações do código na imobiliária indicada.
CREATE FUNCTION pg_temp.ver(_org text, _c text) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT count(*) FROM public.owner_feedback_action_done WHERE organization_id = %L AND listing_code = %L',
                pg_temp.id(_org), pg_temp.c(_c)) $$;
-- Catálogo: apagar a ação / trocar a lista / trocar a imobiliária / ativar-desativar.
CREATE FUNCTION pg_temp.cat_del(_a text) RETURNS text LANGUAGE sql AS $$
  SELECT format('DELETE FROM public.owner_feedback_actions WHERE id = %L', pg_temp.id(_a)) $$;
CREATE FUNCTION pg_temp.cat_set(_a text, _set text) RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE public.owner_feedback_actions SET %s WHERE id = %L', _set, pg_temp.id(_a)) $$;

-- Pré-condição dos oráculos de leitura: os códigos lidos têm marcações (senão "não vê" seria trivial).
DO $$ BEGIN
  IF pg_temp.total('A', 'ATV') <> 4 OR pg_temp.total('A', 'RAS') <> 4 OR pg_temp.total('A', 'ENV') <> 1
     OR pg_temp.total('B', 'ATV') <> 0 THEN
    RAISE EXCEPTION 'suite: fixture de marcações diferente do esperado' USING ERRCODE = 'P0001';
  END IF;
END $$;
CREATE TEMP TABLE cat0 AS SELECT pg_temp.cat() AS h;

-- Mesmo contrato para os dois papéis de liderança e os dois de administração.
-- Cada escrita positiva é desfeita para que o próximo papel encontre exatamente a mesma marcação.
DO $$
DECLARE quem text; rot text;
BEGIN
  FOREACH quem IN ARRAY ARRAY['tl','principal','service','postgres'] LOOP
    rot := CASE quem WHEN 'tl' THEN 'ativa: gestor inserir negado (42501, contagem igual)'
                     WHEN 'principal' THEN 'ativa: admin inserir negado (42501, contagem igual)'
                     WHEN 'service' THEN 'ativa: service_role inserir negado (42501, contagem igual)'
                     ELSE 'manutencao postgres permitida em captacao ativa' END;
    PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.ver('A','ATV')) = 'v=4');
    PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.ver('A','RAS')) = 'v=4');
    PERFORM pg_temp.sub(rot, pg_temp.caso(quem, CASE WHEN quem IN ('tl','principal') THEN pg_temp.ins('RAS','k4')
                                ELSE pg_temp.ins_sr('RAS','k4') END, true) = 'n=1|mudou');
    PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.del('RAS','k1'), true) = 'n=1|mudou');
    IF quem IN ('tl','principal') THEN
      PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.ins('ATV','k2'), true) = 'trava|igual');
      PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.del('ATV','k1'), true) = 'trava|igual');
      PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.upd('ATV','k1')) = 'n=0|igual');
    ELSIF quem = 'postgres' THEN
      PERFORM pg_temp.sub(rot, pg_temp.caso(quem, pg_temp.ins_sr('ATV','k2'), true) = 'n=1|mudou');
    END IF;
  END LOOP;
END $$;

-- ========== 1. Captação ATIVA (aprovada): 4 papéis × 3 ações = 12 negativos ==========
-- Cada um: SQLSTATE 42501 da trava E marcações inalteradas (UPDATE logado: 0 linhas pela falta de policy, ver topo).
-- L1: leitura autorizada do corretor + inserir negado; outro corretor não vê e não insere.
SELECT pg_temp.sub('ativa: corretor inserir negado (42501, contagem igual)', pg_temp.caso('corretor', pg_temp.ver('A', 'ATV')) = 'v=' || pg_temp.total('A', 'ATV'));
SELECT pg_temp.sub('ativa: corretor inserir negado (42501, contagem igual)', pg_temp.caso('corretor', pg_temp.ins('ATV', 'k2')) = 'trava|igual');
SELECT pg_temp.sub('ativa: corretor inserir negado (42501, contagem igual)', pg_temp.caso('outro', pg_temp.ver('A', 'ATV')) = 'v=0');
SELECT pg_temp.sub('ativa: corretor inserir negado (42501, contagem igual)', pg_temp.caso('outro', pg_temp.ins('ATV', 'k2')) = 'trava|igual');
SELECT pg_temp.fecha('ativa: corretor inserir negado (42501, contagem igual)', 4);
-- L2: apagar negado; outro corretor também não apaga (a RLS esconde a linha: 0 linhas).
SELECT pg_temp.sub('ativa: corretor apagar negado (42501, contagem igual)', pg_temp.caso('corretor', pg_temp.del('ATV', 'k1')) = 'trava|igual');
SELECT pg_temp.sub('ativa: corretor apagar negado (42501, contagem igual)', pg_temp.caso('outro', pg_temp.del('ATV', 'k1')) = 'n=0|igual');
SELECT pg_temp.fecha('ativa: corretor apagar negado (42501, contagem igual)', 2);
-- L3: atualizar (sem policy de UPDATE), corretor e outro corretor.
SELECT pg_temp.sub('ativa: corretor atualizar negado (sem policy, marcação igual)', pg_temp.caso('corretor', pg_temp.upd('ATV', 'k1')) = 'n=0|igual');
SELECT pg_temp.sub('ativa: corretor atualizar negado (sem policy, marcação igual)', pg_temp.caso('outro', pg_temp.upd('ATV', 'k1')) = 'n=0|igual');
SELECT pg_temp.fecha('ativa: corretor atualizar negado (sem policy, marcação igual)', 2);
-- L4-L6: gestor (líder do corretor) vê tudo do código, mas não altera.
SELECT pg_temp.sub('ativa: gestor inserir negado (42501, contagem igual)', pg_temp.caso('gestor', pg_temp.ver('A', 'ATV')) = 'v=' || pg_temp.total('A', 'ATV'));
SELECT pg_temp.sub('ativa: gestor inserir negado (42501, contagem igual)', pg_temp.caso('gestor', pg_temp.ins('ATV', 'k2')) = 'trava|igual');
SELECT pg_temp.fecha('ativa: gestor inserir negado (42501, contagem igual)', 9);
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.del('ATV', 'k1')) = 'trava|igual', 'ativa: gestor apagar negado (42501, contagem igual)');
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.upd('ATV', 'k1')) = 'n=0|igual', 'ativa: gestor atualizar negado (sem policy, marcação igual)');
-- L7: admin vê tudo do código, mas não insere.
SELECT pg_temp.sub('ativa: admin inserir negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.ver('A', 'ATV')) = 'v=' || pg_temp.total('A', 'ATV'));
SELECT pg_temp.sub('ativa: admin inserir negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.ins('ATV', 'k2')) = 'trava|igual');
SELECT pg_temp.fecha('ativa: admin inserir negado (42501, contagem igual)', 9);
-- L8: admin apagar negado — direto E pelo catálogo (cascata, D-3). Apagar a ação k1 (checklist com marcação em ATV) ou
-- tirar dela a classificação de checklist = 42501 + mensagem, com ação e marcações preservadas. Controle livre:
-- desativar (active=false) e reativar a mesma ação (o caminho documentado), marcações intactas.
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.del('ATV', 'k1')) = 'trava|igual');
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.cat_del('k1'), true) = 'trava|igual');
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.cat() = (SELECT h FROM cat0));
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.cat_set('k1', 'list = ''marketing'''), true) = 'trava|igual');
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.cat() = (SELECT h FROM cat0));
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.cat_set('k1', 'active = false')) = 'n=1|igual');
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.caso('admin', pg_temp.cat_set('k1', 'active = true')) = 'n=1|igual');
SELECT pg_temp.sub('ativa: admin apagar negado (42501, contagem igual)', pg_temp.cat() = (SELECT h FROM cat0) AND pg_temp.total('A', 'ATV') = 4);
SELECT pg_temp.fecha('ativa: admin apagar negado (42501, contagem igual)', 8);
SELECT pg_temp.ok(pg_temp.caso('admin', pg_temp.upd('ATV', 'k1')) = 'n=0|igual', 'ativa: admin atualizar negado (sem policy, marcação igual)');
-- L10-L12: service_role (BYPASSRLS = trava sem RLS).
SELECT pg_temp.sub('ativa: service_role inserir negado (42501, contagem igual)', pg_temp.caso('service', pg_temp.ins_sr('ATV', 'k2')) = 'trava|igual');
SELECT pg_temp.fecha('ativa: service_role inserir negado (42501, contagem igual)', 5);
-- L11: direto e pelo catálogo (apagar a ação; mudá-la de imobiliária), ação e marcações preservadas.
SELECT pg_temp.sub('ativa: service_role apagar negado (42501, contagem igual)', pg_temp.caso('service', pg_temp.del('ATV', 'k1')) = 'trava|igual');
SELECT pg_temp.sub('ativa: service_role apagar negado (42501, contagem igual)', pg_temp.caso('service', pg_temp.cat_del('k1'), true) = 'trava|igual');
SELECT pg_temp.sub('ativa: service_role apagar negado (42501, contagem igual)', pg_temp.caso('service', pg_temp.cat_set('k1', format('organization_id = %L', pg_temp.id('B'))), true) = 'trava|igual');
SELECT pg_temp.sub('ativa: service_role apagar negado (42501, contagem igual)', pg_temp.cat() = (SELECT h FROM cat0) AND pg_temp.total('A', 'ATV') = 4);
SELECT pg_temp.fecha('ativa: service_role apagar negado (42501, contagem igual)', 4);
SELECT pg_temp.ok(pg_temp.caso('service', pg_temp.upd('ATV', 'k1')) = 'trava|igual', 'ativa: service_role atualizar negado (42501, marcação igual)');

-- ========== 2. Captação em RASCUNHO: 3 papéis × 2 ações = 6 positivos ==========
-- L13: corretor vê e insere; outro corretor não vê e não insere (RLS: 42501 de política, não a trava).
SELECT pg_temp.sub('rascunho: corretor inserir permitido', pg_temp.caso('corretor', pg_temp.ver('A', 'RAS')) = 'v=' || pg_temp.total('A', 'RAS'));
SELECT pg_temp.sub('rascunho: corretor inserir permitido', pg_temp.caso('corretor', pg_temp.ins('RAS', 'k4')) = 'n=1|mudou');
SELECT pg_temp.sub('rascunho: corretor inserir permitido', pg_temp.caso('outro', pg_temp.ver('A', 'RAS')) = 'v=0');
SELECT pg_temp.sub('rascunho: corretor inserir permitido', pg_temp.caso('outro', pg_temp.ins('RAS', 'k5')) = 'e=42501|igual');
SELECT pg_temp.fecha('rascunho: corretor inserir permitido', 4);
-- L14: corretor apaga; outro corretor não apaga (0 linhas, marcação intacta).
SELECT pg_temp.sub('rascunho: corretor apagar permitido', pg_temp.caso('corretor', pg_temp.del('RAS', 'k1')) = 'n=1|mudou');
SELECT pg_temp.sub('rascunho: corretor apagar permitido', pg_temp.caso('outro', pg_temp.del('RAS', 'k2')) = 'n=0|igual');
SELECT pg_temp.fecha('rascunho: corretor apagar permitido', 2);
SELECT pg_temp.sub('rascunho: gestor inserir permitido', pg_temp.caso('gestor', pg_temp.ver('A', 'RAS')) = 'v=' || pg_temp.total('A', 'RAS'));
SELECT pg_temp.sub('rascunho: gestor inserir permitido', pg_temp.caso('gestor', pg_temp.ins('RAS', 'k5')) = 'n=1|mudou');
SELECT pg_temp.fecha('rascunho: gestor inserir permitido', 2);
SELECT pg_temp.ok(pg_temp.caso('gestor', pg_temp.del('RAS', 'k2')) = 'n=1|mudou', 'rascunho: gestor apagar permitido');
SELECT pg_temp.sub('rascunho: admin inserir permitido', pg_temp.caso('admin', pg_temp.ver('A', 'RAS')) = 'v=' || pg_temp.total('A', 'RAS'));
SELECT pg_temp.sub('rascunho: admin inserir permitido', pg_temp.caso('admin', pg_temp.ins('RAS', 'k6')) = 'n=1|mudou');
SELECT pg_temp.fecha('rascunho: admin inserir permitido', 2);
-- L18: admin apaga direto e pelo catálogo uma ação de checklist cuja marcação está só em captação NÃO ativa (kc/RAS).
SELECT pg_temp.sub('rascunho: admin apagar permitido', pg_temp.caso('admin', pg_temp.del('RAS', 'k3')) = 'n=1|mudou');
SELECT pg_temp.sub('rascunho: admin apagar permitido', pg_temp.caso('admin', pg_temp.cat_del('kc')) = 'n=1|mudou');
SELECT pg_temp.sub('rascunho: admin apagar permitido', NOT EXISTS (SELECT 1 FROM public.owner_feedback_actions WHERE id = pg_temp.id('kc')));
SELECT pg_temp.fecha('rascunho: admin apagar permitido', 3);

-- ========== 3. Enviada e em_assinatura seguem editáveis (2) ==========
-- L19: em enviada, os 3 papéis que veem leem o código (marcação ENV/k2 da fixture) e o corretor insere.
SELECT pg_temp.sub('enviada: corretor inserir permitido', pg_temp.caso('corretor', pg_temp.ver('A', 'ENV')) = 'v=1');
SELECT pg_temp.sub('enviada: corretor inserir permitido', pg_temp.caso('gestor', pg_temp.ver('A', 'ENV')) = 'v=1');
SELECT pg_temp.sub('enviada: corretor inserir permitido', pg_temp.caso('admin', pg_temp.ver('A', 'ENV')) = 'v=1');
SELECT pg_temp.sub('enviada: corretor inserir permitido', pg_temp.caso('corretor', pg_temp.ins('ENV', 'k1')) = 'n=1|mudou');
SELECT pg_temp.fecha('enviada: corretor inserir permitido', 4);
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('ASS', 'k1')) = 'n=1|mudou', 'em_assinatura: corretor inserir permitido');

-- ========== 4. Plano de Marketing nunca travado, mesmo em captação ativa (2) ==========
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('ATV', 'm2')) = 'n=1|mudou', 'ativa: marketing inserir pelo corretor permitido');
-- L22: corretor apaga marcação de marketing; e o admin apaga do catálogo a ação de marketing mc com marcação em ATV.
SELECT pg_temp.sub('ativa: marketing apagar pelo corretor permitido', pg_temp.caso('corretor', pg_temp.del('ATV', 'm1')) = 'n=1|mudou');
SELECT pg_temp.sub('ativa: marketing apagar pelo corretor permitido', pg_temp.caso('admin', pg_temp.cat_del('mc')) = 'n=1|mudou');
SELECT pg_temp.fecha('ativa: marketing apagar pelo corretor permitido', 2);

-- ========== 5. Ligação captação <-> código (D-2) e casos de borda (4) ==========
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('OLD', 'k1')) = 'trava|igual', 'codigo antigo trocado de captacao ativa bloqueia');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('AGU', 'k1')) = 'trava|igual', 'link aguardando_gestor de captacao ativa bloqueia');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('SEM', 'k1')) = 'n=1|mudou', 'codigo sem captacao permite');
SELECT pg_temp.ok(pg_temp.caso('corretor', pg_temp.ins('DSC', 'k1')) = 'n=1|mudou', 'captacao aprovada descartada permite');

-- ========== 6. Outra imobiliária, sem login e manutenção (3) ==========
-- L27 (admin da B): ISOLAMENTO contra a A — não vê as marcações da A, não insere na A (não ativa: política 42501; ativa:
-- a trava chega antes), não apaga nem atualiza na A (0 linhas). Separado disso, o controle VÁLIDO na própria B: mesmo
-- código/chave do ATV, sem captação na B, marca normalmente e passa a ver só a própria marcação (1), nunca as 4 da A.
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.ver('A', 'ATV')) = 'v=0' AND pg_temp.total('A', 'ATV') > 0);
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.ver('A', 'RAS')) = 'v=0' AND pg_temp.total('A', 'RAS') > 0);
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.ins_a('RAS', 'k1', 'admin_b')) = 'e=42501|igual');
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.ins_a('ATV', 'k2', 'admin_b')) = 'trava|igual');
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.del('RAS', 'k4')) = 'n=0|igual');
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.del('ATV', 'k1')) = 'n=0|igual');
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.upd('ATV', 'k1')) = 'n=0|igual');
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', format('INSERT INTO public.owner_feedback_action_done (listing_code, action_id) VALUES (%L, %L)',
                   pg_temp.c('ATV'), pg_temp.id('kb1'))) = 'n=1|mudou');
SELECT pg_temp.sub('outra imobiliaria: mesma chave nao e afetada', pg_temp.caso('admin_b', pg_temp.ver('B', 'ATV')) = 'v=1' AND pg_temp.total('B', 'ATV') = 1);
SELECT pg_temp.fecha('outra imobiliaria: mesma chave nao e afetada', 9);
-- L28 sem login: recusado pela permissão da tabela (não pela trava) para ler, inserir e apagar, em ativa e não ativa.
SELECT pg_temp.sub('sem login (anon) recusado, contagem igual', pg_temp.caso('anon', pg_temp.ver('A', 'ATV')) = 'e=42501|igual');
SELECT pg_temp.sub('sem login (anon) recusado, contagem igual', pg_temp.caso('anon', pg_temp.ver('A', 'RAS')) = 'e=42501|igual');
SELECT pg_temp.sub('sem login (anon) recusado, contagem igual', pg_temp.caso('anon', pg_temp.ins_sr('RAS', 'k1')) = 'e=42501|igual');
SELECT pg_temp.sub('sem login (anon) recusado, contagem igual', pg_temp.caso('anon', pg_temp.ins_sr('ATV', 'k2')) = 'e=42501|igual');
SELECT pg_temp.sub('sem login (anon) recusado, contagem igual', pg_temp.caso('anon', pg_temp.del('RAS', 'k4')) = 'e=42501|igual');
SELECT pg_temp.sub('sem login (anon) recusado, contagem igual', pg_temp.caso('anon', pg_temp.del('ATV', 'k1')) = 'e=42501|igual');
SELECT pg_temp.fecha('sem login (anon) recusado, contagem igual', 6);
-- Manutenção direta (session_user postgres): passa pela trava na captação ativa.
SELECT pg_temp.sub('manutencao postgres permitida em captacao ativa', pg_temp.caso('postgres', pg_temp.del('ATV', 'k3')) = 'n=1|mudou');
SELECT pg_temp.fecha('manutencao postgres permitida em captacao ativa', 6);

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
