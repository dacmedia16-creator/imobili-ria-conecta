-- Suíte do "✅ Feito" do CRM (t_32c9eb41, SPEC t_cdb7bcae §12 S1–S10). Roda DEPOIS da migration
-- 20270305120000, dentro da transação do runner (run-crm-contato-feito.sh), que termina em ROLLBACK.
-- Base: cópia isolada (sem rede) do public de produção, ou homologação atualizada. Leads 100% fictícios
-- (e-mail @exemplo.invalid), criados aqui; usuários escolhidos POR PAPEL só pelo id (nenhum nome é lido/impresso).
-- Pré-requisito: temp _t (n, nome, ok, info) criada pelo runner.
CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('mt.ctx', '', true);
END $$;

-- Pessoa ativa, de UMA organização só (o contexto da org resolve sem escolha) e com exatamente estes papéis.
CREATE OR REPLACE FUNCTION pg_temp.pessoa(_org uuid, _papeis text[], _pular uuid[] DEFAULT '{}') RETURNS uuid
LANGUAGE sql AS $$
  SELECT r.user_id FROM public.user_roles r
    JOIN public.profiles p ON p.id = r.user_id AND p.ativo
   WHERE r.organization_id = _org AND NOT (r.user_id = ANY (_pular))
     AND (SELECT count(*) FROM public.organization_members m JOIN public.organizations o ON o.id = m.organization_id
           WHERE m.user_id = r.user_id AND m.ativo AND o.status = 'ativa') = 1
     AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = r.user_id AND m.organization_id = _org AND m.ativo)
   GROUP BY r.user_id
  HAVING array_agg(DISTINCT r.role::text ORDER BY r.role::text) = (SELECT array_agg(x ORDER BY x) FROM unnest(_papeis) x)
   ORDER BY r.user_id LIMIT 1
$$;

CREATE TEMP TABLE _f (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
GRANT ALL ON _f TO PUBLIC;

DO $$
DECLARE
  U uuid := '00000000-0000-4000-8000-000000000001';
  CA uuid; CB uuid; ADM uuid; LOC uuid; FIN uuid; LID uuid; LIDM uuid; _r record;
  hoje date := public.crm_hoje();
BEGIN
  CA  := pg_temp.pessoa(U, ARRAY['corretor']);
  CB  := pg_temp.pessoa(U, ARRAY['corretor'], ARRAY[CA]);
  ADM := pg_temp.pessoa(U, ARRAY['admin']);
  LOC := pg_temp.pessoa(U, ARRAY['locacao', 'staff']);   -- gestora de locação (na Única: locacao+staff)
  FIN := pg_temp.pessoa(U, ARRAY['staff']);              -- papel sem módulo Leads (staff puro)
  -- Gestor (não admin) ou team leader com um liderado corretor puro: "gestor/TL em lead de liderado".
  FOR _r IN SELECT DISTINCT r.user_id FROM public.user_roles r
             WHERE r.organization_id = U AND r.role::text IN ('gestor', 'team_leader')
               AND NOT public.has_role(r.user_id, 'admin'::public.app_role)
               AND NOT public.has_role(r.user_id, 'super_admin'::public.app_role)
             ORDER BY r.user_id LOOP
    PERFORM pg_temp.como(_r.user_id);
    -- Liderado = corretor puro (só papel corretor, 1 org), diferente de A e B.
    SELECT v INTO LIDM FROM public.leads_responsaveis_visiveis() v
     WHERE v <> _r.user_id AND v NOT IN (CA, CB)
       AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = v AND x.role::text <> 'corretor')
       AND (SELECT count(*) FROM public.organization_members m WHERE m.user_id = v AND m.ativo) = 1
     ORDER BY v LIMIT 1;
    IF LIDM IS NOT NULL THEN LID := _r.user_id; EXIT; END IF;
  END LOOP;
  INSERT INTO _f VALUES ('CA', CA), ('CB', CB), ('ADM', ADM), ('LOC', LOC), ('FIN', FIN), ('LID', LID), ('LIDM', LIDM);
END $$;

INSERT INTO _t (nome, ok, info)
SELECT 'fixture: achou corretor A, corretor B, admin, locacao+staff, staff, lider+liderado',
  count(*) FILTER (WHERE id IS NOT NULL) = 7, string_agg(k || '=' || (id IS NOT NULL)::text, ' ' ORDER BY k) FROM _f;

-- Leads fictícios (sem IA: mesmo GUC que lead_criar usa para lead manual).
DO $$
DECLARE
  U uuid := '00000000-0000-4000-8000-000000000001';
  CA uuid := (SELECT id FROM _f WHERE k = 'CA'); LIDM uuid := (SELECT id FROM _f WHERE k = 'LIDM');
  hoje date := public.crm_hoje(); _mp uuid; _id uuid; _r record;
BEGIN
  PERFORM set_config('app.lead_sem_ia', 'on', true);
  SELECT id INTO _mp FROM public.lead_motivos_perda WHERE organization_id = U ORDER BY ordem LIMIT 1;
  FOR _r IN SELECT * FROM (VALUES
      ('LA',   CA,   'em_atendimento', true,  hoje - 2),   -- responsável aceito, próximo vencido
      ('LA2',  CA,   'em_atendimento', true,  hoje + 1),   -- para os negativos de validação
      ('LA3',  CA,   'proposta',       true,  hoje),       -- para _visto_em
      ('LNA',  CA,   'novo',           false, hoje),       -- aguardando aceite
      ('LG',   CA,   'ganho',          true,  NULL::date),
      ('LP',   CA,   'perdido',        true,  NULL::date),
      ('L0',   NULL, 'novo',           false, NULL::date), -- sem responsável
      ('LM',   LIDM, 'em_atendimento', true,  hoje - 1)    -- do liderado
    ) v(k, resp, etapa, aceito, prox) LOOP
    INSERT INTO public.leads (organization_id, nome, email, origem, etapa, responsavel_id, atribuido_em, aceito_em,
                              proximo_contato_em, proximo_contato_motivo, ultima_interacao_em, motivo_perda_id)
    VALUES (U, 'Teste Feito ' || _r.k, 'feito.teste@exemplo.invalid', 'manual', _r.etapa, _r.resp,
            CASE WHEN _r.resp IS NOT NULL THEN now() - interval '5 days' END,
            CASE WHEN _r.aceito THEN now() - interval '5 days' END,
            _r.prox, CASE WHEN _r.prox IS NOT NULL THEN 'ligar' END, now() - interval '3 days',
            CASE WHEN _r.etapa = 'perdido' THEN _mp END)
    RETURNING id INTO _id;
    INSERT INTO _f VALUES (_r.k, _id);
  END LOOP;
END $$;

-- Foto de antes (para os negativos provarem "nada gravado" e S9 provar lead_tarefas intacta).
CREATE TEMP TABLE _antes ON COMMIT DROP AS
SELECT l.id, l.proximo_contato_em, l.proximo_contato_motivo, l.ultima_interacao_em, l.updated_at, l.etapa
  FROM public.leads l WHERE l.id IN (SELECT id FROM _f);
CREATE TEMP TABLE _tarefas_antes ON COMMIT DROP AS
SELECT count(*) AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM public.lead_tarefas t;

-- Chama crm_contato_feito como _uid (papel authenticated) e devolve 'OK <data>' ou o SQLSTATE + mensagem.
CREATE OR REPLACE FUNCTION pg_temp.feito(_uid uuid, _lead uuid, _res text, _obs text, _em date, _mot text,
                                         _visto date DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _d date;
BEGIN
  PERFORM pg_temp.como(_uid);
  BEGIN
    SET LOCAL ROLE authenticated;
    _d := public.crm_contato_feito(_lead, _res, _obs, _em, _mot, _visto);
    RESET ROLE;
    RETURN 'OK ' || _d;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.f(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM _f WHERE k = _k $$;
CREATE OR REPLACE FUNCTION pg_temp.nev(_lead uuid) RETURNS int LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.lead_eventos WHERE lead_id = _lead $$;
CREATE OR REPLACE FUNCTION pg_temp.intacto(_lead uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.leads l JOIN _antes a ON a.id = l.id WHERE l.id = _lead
     AND l.proximo_contato_em IS NOT DISTINCT FROM a.proximo_contato_em
     AND l.proximo_contato_motivo IS NOT DISTINCT FROM a.proximo_contato_motivo
     AND l.ultima_interacao_em IS NOT DISTINCT FROM a.ultima_interacao_em
     AND l.updated_at IS NOT DISTINCT FROM a.updated_at)
     AND pg_temp.nev(_lead) = 0 $$;

-- S1 positivo: responsável aceito, próximo vencido.
DO $$
DECLARE _x text; _l public.leads; hoje date := public.crm_hoje(); CA uuid := pg_temp.f('CA'); LA uuid := pg_temp.f('LA');
BEGIN
  _x := pg_temp.feito(CA, LA, 'falei', '  pediu para voltar na sexta  ', hoje + 7, '  ligar de novo ');
  SELECT * INTO _l FROM public.leads WHERE id = LA;
  INSERT INTO _t (nome, ok, info) VALUES ('S1 responsavel aceito: devolve a nova data', _x = 'OK ' || (hoje + 7), _x);
  INSERT INTO _t (nome, ok, info) VALUES ('S1 lead com proximo novo (data e motivo aparado)',
    _l.proximo_contato_em = hoje + 7 AND _l.proximo_contato_motivo = 'ligar de novo', _l.proximo_contato_motivo);
  INSERT INTO _t (nome, ok, info) SELECT 'S1 ultima_interacao_em andou (responsavel)',
    _l.ultima_interacao_em > a.ultima_interacao_em AND _l.ultima_interacao_em = now() AND _l.updated_at = now(), 'ok' FROM _antes a WHERE a.id = LA;
  INSERT INTO _t (nome, ok, info) SELECT 'S1 1 evento contato_feito (para=resultado, nota=obs aparada, autor=ele)',
    count(*) = 1 AND bool_and(para = 'falei' AND nota = 'pediu para voltar na sexta' AND autor_id = CA), count(*)::text
    FROM public.lead_eventos WHERE lead_id = LA AND tipo = 'contato_feito';
  INSERT INTO _t (nome, ok, info) SELECT 'S1 1 evento proximo_contato com a nova data',
    count(*) = 1 AND bool_and(para = to_char(hoje + 7, 'YYYY-MM-DD') AND nota = 'ligar de novo' AND autor_id = CA), count(*)::text
    FROM public.lead_eventos WHERE lead_id = LA AND tipo = 'proximo_contato';
  INSERT INTO _t (nome, ok, info) VALUES ('S1 saiu de atrasado (estadoProximo: data >= hoje)',
    _l.proximo_contato_em >= hoje, _l.proximo_contato_em::text);
  INSERT INTO _t (nome, ok, info) VALUES ('S1 total de eventos do lead = 2', pg_temp.nev(LA) = 2, pg_temp.nev(LA)::text);
  -- Observação vazia vira NULL.
  _x := pg_temp.feito(CA, pg_temp.f('LA3'), 'mensagem', '   ', hoje + 3, 'retorno');
  INSERT INTO _t (nome, ok, info) SELECT 'S1 obs em branco grava nota NULL', _x LIKE 'OK %' AND count(*) = 1 AND bool_and(nota IS NULL),
    _x FROM public.lead_eventos WHERE lead_id = pg_temp.f('LA3') AND tipo = 'contato_feito';
END $$;

-- S2 positivo: admin (gestor da imobiliária) e gestor/TL em lead de liderado gravam, sem mexer em ultima_interacao_em.
DO $$
DECLARE _x text; _l public.leads; hoje date := public.crm_hoje(); LM uuid := pg_temp.f('LM'); ADM uuid := pg_temp.f('ADM');
BEGIN
  _x := pg_temp.feito(pg_temp.f('LID'), LM, 'nao_atendeu', NULL, hoje + 2, 'tentar de novo');
  SELECT * INTO _l FROM public.leads WHERE id = LM;
  INSERT INTO _t (nome, ok, info) SELECT 'S2 lider em lead de liderado: grava, NAO mexe em ultima_interacao_em',
    _x LIKE 'OK %' AND _l.proximo_contato_em = hoje + 2 AND _l.ultima_interacao_em = a.ultima_interacao_em
    AND pg_temp.nev(LM) = 2, _x FROM _antes a WHERE a.id = LM;
  _x := pg_temp.feito(ADM, LM, 'mensagem', 'obs do gestor', hoje + 4, 'cobrar resposta');
  SELECT * INTO _l FROM public.leads WHERE id = LM;
  INSERT INTO _t (nome, ok, info) SELECT 'S2 admin em lead de outro: grava, NAO mexe em ultima_interacao_em',
    _x LIKE 'OK %' AND _l.proximo_contato_em = hoje + 4 AND _l.ultima_interacao_em = a.ultima_interacao_em
    AND pg_temp.nev(LM) = 4, _x FROM _antes a WHERE a.id = LM;
  -- Admin em lead sem responsável: gestor pode (vê pela regra de admin).
  _x := pg_temp.feito(ADM, pg_temp.f('L0'), 'falei', NULL, hoje + 1, 'primeiro contato');
  INSERT INTO _t (nome, ok, info) VALUES ('S2 admin em lead sem responsavel: grava', _x LIKE 'OK %' AND pg_temp.nev(pg_temp.f('L0')) = 2, _x);
END $$;

-- S3 negativo: responsável que não aceitou.
DO $$
DECLARE _x text; hoje date := public.crm_hoje();
BEGIN
  _x := pg_temp.feito(pg_temp.f('CA'), pg_temp.f('LNA'), 'falei', NULL, hoje + 1, 'x');
  INSERT INTO _t (nome, ok, info) VALUES ('S3 sem aceite: 42501 Aceite o lead antes de atender, nada gravado',
    _x = '42501 Aceite o lead antes de atender' AND pg_temp.intacto(pg_temp.f('LNA')), _x);
END $$;

-- S4 negativo: outro corretor, locação, financeiro, anon.
DO $$
DECLARE _x text; hoje date := public.crm_hoje(); LA2 uuid := pg_temp.f('LA2');
BEGIN
  _x := pg_temp.feito(pg_temp.f('CB'), LA2, 'falei', NULL, hoje + 1, 'x');
  INSERT INTO _t (nome, ok, info) VALUES ('S4 outro corretor: P0002 Lead nao encontrado, nada gravado',
    _x = 'P0002 Lead nao encontrado' AND pg_temp.intacto(LA2), _x);
  _x := pg_temp.feito(pg_temp.f('LOC'), LA2, 'falei', NULL, hoje + 1, 'x');
  INSERT INTO _t (nome, ok, info) VALUES ('S4 gestora de locacao (locacao+staff): P0002 Lead nao encontrado, nada gravado',
    _x = 'P0002 Lead nao encontrado' AND pg_temp.intacto(LA2), _x);
  _x := pg_temp.feito(pg_temp.f('FIN'), LA2, 'falei', NULL, hoje + 1, 'x');
  INSERT INTO _t (nome, ok, info) VALUES ('S4 papel staff (sem Leads): P0002 Lead nao encontrado, nada gravado',
    _x = 'P0002 Lead nao encontrado' AND pg_temp.intacto(LA2), _x);
  INSERT INTO _t (nome, ok, info) VALUES ('S4 anon sem EXECUTE; authenticated e service_role com EXECUTE; PUBLIC sem',
    NOT has_function_privilege('anon', 'public.crm_contato_feito(uuid,text,text,date,text,date)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.crm_contato_feito(uuid,text,text,date,text,date)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.crm_contato_feito(uuid,text,text,date,text,date)', 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                     WHERE p.oid = 'public.crm_contato_feito(uuid,text,text,date,text,date)'::regprocedure AND a.grantee = 0),
    (SELECT proacl::text FROM pg_proc WHERE oid = 'public.crm_contato_feito(uuid,text,text,date,text,date)'::regprocedure));
  -- anon chamando de verdade: permissão negada.
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.crm_contato_feito(LA2, 'falei', NULL, hoje + 1, 'x', NULL);
    RESET ROLE;
    _x := 'executou';
  EXCEPTION WHEN OTHERS THEN RESET ROLE; _x := SQLSTATE;
  END;
  INSERT INTO _t (nome, ok, info) VALUES ('S4 anon chamando: 42501 permission denied', _x = '42501', _x);
END $$;

-- S5 negativo: lead ganho/perdido (responsável e admin) e lead sem responsável para corretor.
DO $$
DECLARE _x text; hoje date := public.crm_hoje(); _k text; _u text;
BEGIN
  FOREACH _k IN ARRAY ARRAY['LG', 'LP'] LOOP
    FOREACH _u IN ARRAY ARRAY['CA', 'ADM'] LOOP
      _x := pg_temp.feito(pg_temp.f(_u), pg_temp.f(_k), 'falei', NULL, hoje + 1, 'x');
      INSERT INTO _t (nome, ok, info) VALUES ('S5 ' || _k || ' por ' || _u || ': 42501 Lead encerrado, nada gravado',
        _x = '42501 Lead encerrado' AND pg_temp.intacto(pg_temp.f(_k)), _x);
    END LOOP;
  END LOOP;
  -- Corretor (não gestor) em lead sem responsável: barrado já no lead_pega (não vê o lead). O ramo 'Lead sem responsavel'
  -- de crm_proximo_contato (copiado literal) só é alcançável por quem passa no lead_pega sem ser gestor: hoje ninguém.
  _x := pg_temp.feito(pg_temp.f('CA'), pg_temp.f('L0'), 'falei', NULL, hoje + 1, 'x');
  INSERT INTO _t (nome, ok, info) VALUES ('S5 corretor em lead sem responsavel: barrado (P0002), nada novo gravado',
    _x = 'P0002 Lead nao encontrado' AND pg_temp.nev(pg_temp.f('L0')) = 2, _x);
END $$;

-- S6 negativo: validações -> 22023 e nada gravado (atômico).
DO $$
DECLARE _x text; hoje date := public.crm_hoje(); CA uuid := pg_temp.f('CA'); LA2 uuid := pg_temp.f('LA2'); _r record;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
      ('resultado invalido', 'ligou', NULL, hoje + 1, 'x'),
      ('resultado nulo', NULL, NULL, hoje + 1, 'x'),
      ('obs 501 caracteres', 'falei', repeat('a', 501), hoje + 1, 'x'),
      ('data ontem', 'falei', NULL, hoje - 1, 'x'),
      ('data > +366', 'falei', NULL, hoje + 367, 'x'),
      ('data nula', 'falei', NULL, NULL::date, 'x'),
      ('motivo vazio', 'falei', NULL, hoje + 1, '   '),
      ('motivo 201', 'falei', NULL, hoje + 1, repeat('m', 201))
    ) v(caso, res, obs, em, mot) LOOP
    _x := pg_temp.feito(CA, LA2, _r.res, _r.obs, _r.em, _r.mot);
    INSERT INTO _t (nome, ok, info) VALUES ('S6 ' || _r.caso || ': 22023 e nada gravado',
      _x LIKE '22023 %' AND pg_temp.intacto(LA2), _x);
  END LOOP;
  -- Limites aceitos: obs 500, data hoje, data +366, motivo 200.
  _x := pg_temp.feito(CA, LA2, 'falei', repeat('a', 500), hoje + 366, repeat('m', 200));
  INSERT INTO _t (nome, ok, info) VALUES ('S6 limites (obs 500, +366, motivo 200) aceitos', _x = 'OK ' || (hoje + 366), _x);
  _x := pg_temp.feito(CA, LA2, 'nao_atendeu', NULL, hoje, 'hoje mesmo');
  INSERT INTO _t (nome, ok, info) VALUES ('S6 data = hoje aceita', _x = 'OK ' || hoje, _x);
END $$;

-- S7 _visto_em: diferente do atual -> 22023 e nada gravado; igual -> ok.
DO $$
DECLARE _x text; hoje date := public.crm_hoje(); CA uuid := pg_temp.f('CA'); LA3 uuid := pg_temp.f('LA3'); _n int; _p date;
BEGIN
  SELECT proximo_contato_em INTO _p FROM public.leads WHERE id = LA3;   -- hoje + 3 (gravado em S1)
  _n := pg_temp.nev(LA3);
  _x := pg_temp.feito(CA, LA3, 'falei', NULL, hoje + 9, 'aba antiga', hoje);
  INSERT INTO _t (nome, ok, info) SELECT 'S7 _visto_em diferente: 22023 Proximo contato ja foi alterado, nada gravado',
    _x = '22023 Proximo contato ja foi alterado' AND pg_temp.nev(LA3) = _n AND l.proximo_contato_em = _p, _x
    FROM public.leads l WHERE l.id = LA3;
  _x := pg_temp.feito(CA, LA3, 'falei', NULL, hoje + 9, 'aba certa', _p);
  INSERT INTO _t (nome, ok, info) SELECT 'S7 _visto_em igual: grava', _x = 'OK ' || (hoje + 9)
    AND pg_temp.nev(LA3) = _n + 2 AND l.proximo_contato_em = hoje + 9, _x FROM public.leads l WHERE l.id = LA3;
  -- Clique duplo com a mesma data vista: o 2º encontra a data nova e não grava.
  _x := pg_temp.feito(CA, LA3, 'falei', NULL, hoje + 9, 'aba certa', _p);
  INSERT INTO _t (nome, ok, info) VALUES ('S7 segundo clique com a data antiga: recusado, nada gravado',
    _x = '22023 Proximo contato ja foi alterado' AND pg_temp.nev(LA3) = _n + 2, _x);
END $$;

-- S8 leitura (RLS lead_eventos_read): quem vê o evento contato_feito do lead LA (do corretor A).
DO $$
DECLARE _n int; _r record;
BEGIN
  FOR _r IN SELECT * FROM (VALUES ('corretor A (dono)', 'CA', 1), ('corretor B', 'CB', 0), ('admin', 'ADM', 1),
                                  ('staff', 'FIN', 0), ('locacao+staff', 'LOC', 0)) v(quem, k, esperado) LOOP
    PERFORM pg_temp.como(pg_temp.f(_r.k));
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO _n FROM public.lead_eventos WHERE lead_id = pg_temp.f('LA') AND tipo = 'contato_feito';
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('S8 ' || _r.quem || ' ve ' || _r.esperado || ' evento contato_feito do lead de A',
      _n = _r.esperado, _n::text);
  END LOOP;
  -- Ninguém vê evento sem ver o lead.
  PERFORM pg_temp.como(pg_temp.f('CB'));
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.lead_eventos e WHERE e.tipo = 'contato_feito' AND e.lead_id NOT IN (SELECT id FROM public.leads);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('S8 corretor B: 0 eventos contato_feito de lead que nao ve', _n = 0, _n::text);
  -- Escrita direta na tabela segue proibida para o navegador.
  PERFORM pg_temp.como(pg_temp.f('CA'));
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
    VALUES ('00000000-0000-4000-8000-000000000001', pg_temp.f('LA'), 'contato_feito', 'falei', pg_temp.f('CA'));
    RESET ROLE;
    _n := 1;
  EXCEPTION WHEN OTHERS THEN RESET ROLE; _n := 0;
  END;
  INSERT INTO _t (nome, ok, info) VALUES ('S8 corretor nao insere contato_feito direto na tabela', _n = 0, _n::text);
END $$;

-- S9: crm_proximo_contato e crm_mover iguais à produção (md5 lido em 07/12/2026); lead_tarefas intacta.
INSERT INTO _t (nome, ok, info) SELECT 'S9 crm_proximo_contato = producao (md5)',
  md5(pg_get_functiondef('public.crm_proximo_contato(uuid,date,text)'::regprocedure)) = 'fe948123163fa67476f9f231d824bad8',
  md5(pg_get_functiondef('public.crm_proximo_contato(uuid,date,text)'::regprocedure));
INSERT INTO _t (nome, ok, info) SELECT 'S9 crm_mover = producao (md5)',
  md5(pg_get_functiondef('public.crm_mover(uuid,text,date,text,uuid,text)'::regprocedure)) = '5a9fd85926f2d9db789fbde6860c18ff',
  md5(pg_get_functiondef('public.crm_mover(uuid,text,date,text,uuid,text)'::regprocedure));
INSERT INTO _t (nome, ok, info) SELECT 'S9 lead_tarefas intacta (contagem e conteudo)',
  a.n = (SELECT count(*) FROM public.lead_tarefas)
  AND a.h = (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) FROM public.lead_tarefas t), a.n::text
  FROM _tarefas_antes a;
-- Editar (crm_proximo_contato) continua NÃO gravando contato_feito.
DO $$
DECLARE hoje date := public.crm_hoje(); _n int;
BEGIN
  PERFORM pg_temp.como(pg_temp.f('CA'));
  SET LOCAL ROLE authenticated;
  PERFORM public.crm_proximo_contato(pg_temp.f('LA2'), hoje + 5, 'so editar');
  RESET ROLE;
  SELECT count(*) INTO _n FROM public.lead_eventos WHERE lead_id = pg_temp.f('LA2') AND tipo = 'contato_feito';
  INSERT INTO _t (nome, ok, info) VALUES ('S9 Editar (crm_proximo_contato) nao grava contato_feito',
    _n = 2 AND (SELECT proximo_contato_motivo FROM public.leads WHERE id = pg_temp.f('LA2')) = 'so editar', _n::text);
END $$;

-- S10: CHECK = 15 tipos de produção + contato_feito; atributos da função = padrão de crm_proximo_contato.
INSERT INTO _t (nome, ok, info)
SELECT 'S10 CHECK contem os 15 tipos antigos + contato_feito (16, nenhum a mais)',
  (SELECT array_agg(m[1] ORDER BY m[1]) FROM regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m)
  = (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY['criado', 'etapa', 'atribuido', 'nota', 'vinculo', 'aceite',
      'devolvido_banco', 'redistribuido', 'ligacao', 'ia', 'proximo_contato', 'convertido', 'funil', 'arquivado',
      'desarquivado', 'contato_feito']) x),
  pg_get_constraintdef(c.oid)
  FROM pg_constraint c WHERE c.conname = 'lead_eventos_tipo_check' AND c.conrelid = 'public.lead_eventos'::regclass;
INSERT INTO _t (nome, ok, info)
SELECT 'S10 crm_contato_feito: proconfig, prosecdef, volatilidade, linguagem e dono = crm_proximo_contato',
  n.proconfig = o.proconfig AND n.prosecdef = o.prosecdef AND n.prosecdef AND n.provolatile = o.provolatile
  AND n.prolang = o.prolang AND n.proowner = o.proowner AND n.prorettype = 'date'::regtype,
  array_to_string(n.proconfig, ',') || ' secdef=' || n.prosecdef
  FROM pg_proc n, pg_proc o
 WHERE n.oid = 'public.crm_contato_feito(uuid,text,text,date,text,date)'::regprocedure
   AND o.oid = 'public.crm_proximo_contato(uuid,date,text)'::regprocedure;
INSERT INTO _t (nome, ok, info)
SELECT 'S10 _visto_em tem DEFAULT NULL (pode ser omitido)', pronargdefaults = 1, pronargdefaults::text
  FROM pg_proc WHERE oid = 'public.crm_contato_feito(uuid,text,text,date,text,date)'::regprocedure;
