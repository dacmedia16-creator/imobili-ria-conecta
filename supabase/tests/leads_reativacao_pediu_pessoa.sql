-- Suíte do cartão t_7ee27bc3 (migration 20270415140000): na Reativação, o cliente que pede corretor ('pediu_pessoa')
-- gera WhatsApp real ao responsável (lead_avisos_corretor, evento 'reativacao'), e o texto do aviso ganha a linha 🙋.
-- Roda SEMPRE pelo runner do kit (fabrica/kit-testes/runner-sql.sh), numa transação DESFEITA. Dados 100% fictícios.
-- Sem a migration (controle), os rótulos (a), (f), (g) falham: ver run-leads-reativacao-pediu-pessoa.sh.
-- Total = 26 (ver o catálogo leads_reativacao_pediu_pessoa.catalogo.txt):
--   (a) 4 · (b) 2 · (c) 2 · (d) 4 · (e) 2 · (f) 3 · (g) 4 · acesso 5 (anon, dono A, admin B, texto, permissões).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('t7ee27bc3-' || _k)::uuid $$;
-- Passa a conversa como um papel (service_role = caminho real do Worker) e devolve só o SQLSTATE (NULL = passou).
CREATE FUNCTION pg_temp.passar(_papel text, _uid uuid, _cv uuid, _motivo text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN _uid IS NULL THEN json_build_object('role', _papel)
                     ELSE json_build_object('sub', _uid, 'role', _papel) END::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  PERFORM set_config('mt.ctx', '', true);
  EXECUTE format('SET LOCAL ROLE %I', _papel);
  PERFORM public.lead_ia_passar(_cv, _motivo, 'Cliente ficticio: resumo de teste.');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN NULL;
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END $$;
CREATE FUNCTION pg_temp.avisos(_lead uuid, _evento text) RETURNS bigint LANGUAGE sql AS
  $$ SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = _lead AND evento = _evento $$;
CREATE FUNCTION pg_temp.avisos_todos(_lead uuid) RETURNS bigint LANGUAGE sql AS
  $$ SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = _lead $$;
CREATE FUNCTION pg_temp.estado(_cv uuid) RETURNS text LANGUAGE sql AS
  $$ SELECT estado || '/' || coalesce(motivo_fim, '-') FROM public.lead_conversas WHERE id = _cv $$;
-- Leitura em função (volátil = foto nova a cada chamada): no MESMO comando que chama pg_temp.passar, uma subconsulta
-- direta ainda veria a foto do início do comando.
CREATE FUNCTION pg_temp.resp(_lead uuid) RETURNS uuid LANGUAGE sql AS
  $$ SELECT responsavel_id FROM public.leads WHERE id = _lead $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;

-- ---------------------------------------------------------------- montagem (gatilhos desligados só aqui)
SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('org-A'); B uuid := pg_temp.id('org-B'); k text; _cv uuid;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'ficticia-t7ee27bc3-a', 'Imobiliaria Ficticia A', 'ativa'),
    (B, 'ficticia-t7ee27bc3-b', 'Imobiliaria Ficticia B', 'ativa');
  -- DONO = responsável da reativação em A (como o reativo_dono_id em produção); CN = corretor novo de A;
  -- PASS = corretor da passagem da IA em A; DB = responsável da reativação em B (outra imobiliária).
  INSERT INTO auth.users (id) SELECT pg_temp.id(u) FROM unnest(ARRAY['DONO','CN','PASS','DB']) u;
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone)
  SELECT pg_temp.id(x[1]), 'Pessoa Ficticia ' || x[1], 't7ee27bc3-' || lower(x[1]) || '@exemplo.test', true,
         CASE WHEN x[1] = 'DB' THEN B ELSE A END, x[2]
    FROM (SELECT string_to_array(s, ':') x FROM unnest(ARRAY['DONO:15999990001','CN:15999990002','PASS:15999990003',
                                                             'DB:15999990004']) s) q;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN u = 'DB' THEN B ELSE A END, pg_temp.id(u), true FROM unnest(ARRAY['DONO','CN','PASS','DB']) u;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] = 'DB' THEN B ELSE A END
    FROM (SELECT string_to_array(s, ':') x FROM unnest(ARRAY['DONO:admin','CN:corretor','PASS:corretor','DB:admin']) s) q;
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true);
  -- A: chave do WhatsApp da Reativação/C2S LIGADA (como na Única) e IA com corretor da passagem (para o controle do
  -- lead comum sem responsável). B: chave DESLIGADA.
  INSERT INTO public.lead_config (organization_id, reativo_dono_id, c2s_aviso_whats, ia_ativa, ia_corretor_passagem_id,
                                  ia_aviso_corretor_whats)
  VALUES (A, pg_temp.id('DONO'), true, true, pg_temp.id('PASS'), true),
         (B, pg_temp.id('DB'), false, true, NULL, false);
  -- Leads: R* = da Reativação (origem 'outro' + externo_id 'c2s-reativ:%'), já com o responsável padrão (DONO/DB).
  --   RA  (a)/(f): pediu_pessoa em A;           RB  (b): pediu_pessoa em B (chave desligada);
  --   RS  (c): simulado;                         RQ  (e): 'qualificado' em A;  RG (g): pediu_pessoa para o texto;
  --   NC  (d): lead comum COM responsável;       NS  (d): lead comum SEM responsável (passagem da IA, como antes);
  --   RX  acesso: conversa que ninguém sem permissão consegue passar.
  FOR k IN SELECT unnest(ARRAY['RA','RB','RS','RQ','RG','NC','NS','RX']) LOOP
    INSERT INTO public.leads (id, organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, simulado,
                              responsavel_id, atribuido_em, aceito_em, imovel_interesse)
    VALUES (pg_temp.id(k), CASE WHEN k = 'RB' THEN B ELSE A END, 'Cliente Ficticio ' || k, '1590000' || lpad((ascii(k) % 10000)::text, 4, '0'),
            CASE WHEN k LIKE 'R%' THEN 'outro' ELSE 'manual' END,
            CASE WHEN k LIKE 'R%' THEN 'c2s-reativ:t7ee27bc3-' || k END, 'novo', 'venda', true, k = 'RS',
            CASE k WHEN 'RB' THEN pg_temp.id('DB') WHEN 'NS' THEN NULL WHEN 'NC' THEN pg_temp.id('CN') ELSE pg_temp.id('DONO') END,
            CASE WHEN k <> 'NS' THEN now() - interval '2 days' END, CASE WHEN k <> 'NS' THEN now() - interval '2 days' END,
            'Apartamento 2 quartos · Jardim Ficticio/sorocaba · R$ 180000 · Compra');
    INSERT INTO public.lead_conversas (id, organization_id, lead_id, canal, estado, passo, resumo)
    VALUES (pg_temp.id('cv-' || k), CASE WHEN k = 'RB' THEN B ELSE A END, pg_temp.id(k), 'teste', 'ativa', 'interesse',
            'Cliente ficticio quer falar com corretor.');
    IF k LIKE 'R%' THEN
      INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, enviado_em, respondeu_em, retomado_em)
      VALUES (CASE WHEN k = 'RB' THEN B ELSE A END, pg_temp.id(k), pg_temp.id('cv-' || k), 'retomado', false,
              now() - interval '2 days', now() - interval '1 day', now() - interval '1 day');
    END IF;
  END LOOP;
END $$;
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------- acesso (antes de qualquer passagem)
-- Só o service_role (Worker) passa a conversa. Negativa = 42501 E nada mudou (conversa ativa, 0 aviso).
SELECT pg_temp.ok(pg_temp.passar('anon', NULL, pg_temp.id('cv-RX'), 'pediu_pessoa') = '42501'
                  AND pg_temp.estado(pg_temp.id('cv-RX')) = 'ativa/-' AND pg_temp.avisos_todos(pg_temp.id('RX')) = 0,
                  'acesso: sem login (anon) não passa a conversa: 42501 e nada muda');
SELECT pg_temp.ok(pg_temp.passar('authenticated', pg_temp.id('DONO'), pg_temp.id('cv-RX'), 'pediu_pessoa') = '42501'
                  AND pg_temp.estado(pg_temp.id('cv-RX')) = 'ativa/-' AND pg_temp.avisos_todos(pg_temp.id('RX')) = 0,
                  'acesso: logado (dono da reativação de A) não passa a conversa: 42501 e nada muda');
SELECT pg_temp.ok(pg_temp.passar('authenticated', pg_temp.id('DB'), pg_temp.id('cv-RX'), 'pediu_pessoa') = '42501'
                  AND pg_temp.estado(pg_temp.id('cv-RX')) = 'ativa/-' AND pg_temp.avisos_todos(pg_temp.id('RX')) = 0,
                  'acesso: admin de OUTRA imobiliária não passa a conversa: 42501 e nada muda');
DO $$ DECLARE _s text; BEGIN
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_reativo_aviso_texto(pg_temp.id('RX'));
    RESET ROLE;
  EXCEPTION WHEN others THEN _s := SQLSTATE; END;
  PERFORM pg_temp.ok(_s = '42501', 'acesso: logado não lê o texto do aviso (lead_reativo_aviso_texto): 42501');
END $$;
SELECT pg_temp.ok(
  (SELECT proacl::text FROM pg_proc WHERE oid = 'public.lead_ia_passar(uuid,text,text)'::regprocedure)
    = '{postgres=X/postgres,service_role=X/postgres}'
  AND (SELECT proacl::text FROM pg_proc WHERE oid = 'public.lead_reativo_aviso_texto(uuid)'::regprocedure)
    = '{postgres=X/postgres,service_role=X/postgres}',
  'acesso: permissões iguais às vigentes (só postgres e service_role executam)');

-- ---------------------------------------------------------------- (a) reativação + pediu_pessoa + chave ligada
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-RA'), 'pediu_pessoa') IS NULL
                  AND pg_temp.estado(pg_temp.id('cv-RA')) = 'passada/pediu_pessoa',
                  '(a) passagem do pediu_pessoa roda sem erro e encerra a conversa');
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = pg_temp.id('RA') AND evento = 'reativacao'
                    AND status = 'pendente' AND user_id = pg_temp.id('DONO') AND organization_id = pg_temp.id('org-A')) = 1,
                  '(a) 1 aviso reativacao pendente para o responsável atual');
SELECT pg_temp.ok(pg_temp.avisos_todos(pg_temp.id('RA')) = 1,
                  '(a) só esse aviso: nenhum passagem/pronto a mais');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.id('DONO') AND tipo = 'lead'
                    AND titulo = 'Cliente pediu para falar com o corretor') = 1,
                  '(a) o sino continua: 1 notificação ao responsável');
-- Guarda o id do aviso de (a): em (f) tem de ser o MESMO aviso que passa ao corretor novo (não um aviso novo).
CREATE TEMP TABLE fa AS SELECT id FROM public.lead_avisos_corretor WHERE lead_id = pg_temp.id('RA') AND evento = 'reativacao';

-- ---------------------------------------------------------------- (b) chave c2s_aviso_whats desligada (B)
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-RB'), 'pediu_pessoa') IS NULL
                  AND pg_temp.estado(pg_temp.id('cv-RB')) = 'passada/pediu_pessoa',
                  '(b) chave desligada: passagem roda sem erro');
SELECT pg_temp.ok(pg_temp.avisos_todos(pg_temp.id('RB')) = 0
                  AND (SELECT count(*) FROM public.lead_avisos_corretor WHERE organization_id = pg_temp.id('org-B')) = 0,
                  '(b) chave desligada: 0 aviso');

-- ---------------------------------------------------------------- (c) lead simulado
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-RS'), 'pediu_pessoa') IS NULL
                  AND pg_temp.estado(pg_temp.id('cv-RS')) = 'passada/pediu_pessoa',
                  '(c) simulado: passagem roda sem erro');
SELECT pg_temp.ok(pg_temp.avisos_todos(pg_temp.id('RS')) = 0, '(c) simulado: 0 aviso');

-- ---------------------------------------------------------------- (d) lead fora da Reativação: igual a antes
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-NC'), 'pediu_pessoa') IS NULL
                  AND pg_temp.estado(pg_temp.id('cv-NC')) = 'passada/pediu_pessoa',
                  '(d) lead comum com responsável: passagem roda sem erro');
SELECT pg_temp.ok(pg_temp.avisos_todos(pg_temp.id('NC')) = 0
                  AND (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.id('CN')
                        AND titulo = 'Cliente pediu para falar com o corretor') = 1,
                  '(d) lead comum com responsável: 0 aviso e só o sino, como antes');
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-NS'), 'pediu_pessoa') IS NULL
                  AND pg_temp.resp(pg_temp.id('NS')) = pg_temp.id('PASS'),
                  '(d) lead comum sem responsável: vai ao corretor da passagem, como antes');
SELECT pg_temp.ok(pg_temp.avisos(pg_temp.id('NS'), 'passagem') = 1 AND pg_temp.avisos(pg_temp.id('NS'), 'reativacao') = 0
                  AND pg_temp.avisos_todos(pg_temp.id('NS')) = 1,
                  '(d) lead comum sem responsável: 1 aviso passagem e 0 reativacao, como antes');

-- ---------------------------------------------------------------- (e) 'qualificado' na Reativação: fora desta fatia
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-RQ'), 'qualificado') IS NULL
                  AND pg_temp.estado(pg_temp.id('cv-RQ')) = 'passada/qualificado',
                  '(e) qualificado na reativação: passagem roda sem erro');
SELECT pg_temp.ok(pg_temp.avisos_todos(pg_temp.id('RQ')) = 0, '(e) qualificado na reativação: 0 aviso (só o sino)');

-- ---------------------------------------------------------------- (f) distribuição depois do aviso
-- O dono distribui RA ao corretor CN pelo caminho real (lead_reativo_distribuir, como logado).
DO $$ DECLARE _s text; BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('DONO'), 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', pg_temp.id('DONO')::text, true);
    PERFORM set_config('mt.ctx', '', true);
    SET LOCAL ROLE authenticated;
    PERFORM public.lead_reativo_distribuir(pg_temp.id('RA'), pg_temp.id('CN'));
    RESET ROLE;
  EXCEPTION WHEN others THEN _s := SQLSTATE; END;
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM pg_temp.ok(_s IS NULL AND (SELECT responsavel_id FROM public.leads WHERE id = pg_temp.id('RA')) = pg_temp.id('CN'),
                     '(f) distribuição depois do aviso roda sem erro');
END $$;
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = pg_temp.id('RA') AND evento = 'reativacao'
                    AND user_id = pg_temp.id('CN') AND status = 'pendente' AND id = (SELECT id FROM fa)) = 1,
                  '(f) o aviso passa ao corretor novo, pendente');
SELECT pg_temp.ok(pg_temp.avisos_todos(pg_temp.id('RA')) = 1
                  AND (SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = pg_temp.id('RA')
                        AND user_id = pg_temp.id('DONO')) = 0,
                  '(f) continua 1 aviso só, nenhum para o responsável antigo');

-- ---------------------------------------------------------------- (g) reservar devolve o aviso com a linha 🙋
SELECT pg_temp.ok(pg_temp.passar('service_role', NULL, pg_temp.id('cv-RG'), 'pediu_pessoa') IS NULL
                  AND pg_temp.avisos(pg_temp.id('RG'), 'reativacao') = 1,
                  '(g) pediu_pessoa gravou o aviso a reservar');
CREATE TEMP TABLE g AS SELECT * FROM public.lead_avisos_corretor_reservar(pg_temp.id('RG'));
SELECT pg_temp.ok((SELECT count(*) FROM g) = 1
                  AND (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = pg_temp.id('RG') AND evento = 'reativacao') = 'enviando'
                  AND (SELECT telefone FROM g) = '15999990001',
                  '(g) reservar devolve 1 aviso, ao telefone do responsável, e marca enviando');
SELECT pg_temp.ok((SELECT split_part(texto, E'\n', 2) = '🙋 *Cliente pediu para falar com um corretor*'
                          AND split_part(texto, E'\n', 3) = '🔁 *Reativação*'
                          AND split_part(texto, E'\n', 1) LIKE '🏠 *Novo lead para você*%'
                          AND (char_length(texto) - char_length(replace(texto, '🙋', ''))) = 1 FROM g),
                  '(g) texto: linha 🙋 logo abaixo do título, uma vez, antes da etiqueta Reativação');
SELECT pg_temp.ok(position('🙋' IN public.lead_reativo_aviso_texto(pg_temp.id('RQ'))) = 0
                  AND split_part(public.lead_reativo_aviso_texto(pg_temp.id('RQ')), E'\n', 2) = '🔁 *Reativação*',
                  '(g) conversa que não terminou em pediu_pessoa: texto sem a linha 🙋, igual a antes');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
