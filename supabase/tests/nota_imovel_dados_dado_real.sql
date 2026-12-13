-- Nota do imóvel F3 (t_1bac7401): ensaio com DADO REAL da Única numa CÓPIA descartável do backup, numa ÚNICA
-- transação DESFEITA. Nunca produção. Chamado por nota_imovel_dados_copia_ensaio.sh com:
--   -v f2=<corpo da migration F2> -v f3=<corpo da migration F3>   (corpos SEM BEGIN;/COMMIT;)
-- Saída: SÓ linhas "chave=valor" com contagens, tempos e veredito; a lista de números por captação (sem nome,
-- telefone, e-mail ou texto) vai para o arquivo /tmp/nota_dados.json DENTRO do contêiner, para o cálculo da faixa
-- pelo módulo F1. Nenhum id de pessoa é impresso.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
BEGIN;
-- Fotografia (contagem + md5) de TODAS as tabelas que a função lê, antes de tudo.
CREATE FUNCTION pg_temp.dados() RETURNS text LANGUAGE plpgsql AS $$
DECLARE _t text; _v text; _out text := '';
BEGIN
  FOREACH _t IN ARRAY ARRAY['exclusive_captures','exclusive_plan_done','owner_feedback_actions','leads',
      'visita_visitas','propostas_compra','exclusive_listing_links','portal_listing_snapshots','exclusive_history',
      'profiles','user_roles','teams','team_members','team_co_leaders','organization_members','organizations'] LOOP
    EXECUTE format('SELECT count(*) || '':'' || coalesce(md5(string_agg(x::text, '','' ORDER BY x::text)), ''-'') FROM public.%I x', _t)
      INTO _v;
    _out := _out || _t || '=' || _v || ';';
  END LOOP;
  RETURN md5(_out);
END $$;
CREATE TEMP TABLE _f (k text PRIMARY KEY, v text);
INSERT INTO _f VALUES ('antes', pg_temp.dados());

\i :f2
\i :f3

-- Imobiliária Única (slug unica-escolha) e as pessoas da chamada (escolhidas por regra, sem imprimir quem são).
CREATE TEMP TABLE _org AS SELECT id FROM public.organizations WHERE slug = 'unica-escolha';
SELECT 'orgs_unica=' || count(*) FROM _org;
CREATE TEMP TABLE _elig AS
  SELECT c.id, c.captor_id FROM public.exclusive_captures c JOIN _org o ON o.id = c.organization_id
   WHERE c.status = 'aprovada' AND c.signed_on IS NOT NULL AND c.archived_at IS NULL AND c.discarded_at IS NULL
     AND c.finalizada_at IS NULL;
SELECT 'captacoes_elegiveis_unica=' || count(*) FROM _elig;
-- Admin: o 1º (por id) com papel admin na Única, ativo.
CREATE TEMP TABLE _adm AS
  SELECT ur.user_id AS id FROM public.user_roles ur JOIN _org o ON o.id = ur.organization_id
    JOIN public.profiles p ON p.id = ur.user_id AND p.ativo
   WHERE ur.role = 'admin' ORDER BY ur.user_id LIMIT 1;
-- Corretor: o captor com mais captações elegíveis (empate: menor id), que tenha papel corretor.
CREATE TEMP TABLE _cor AS
  SELECT e.captor_id AS id FROM _elig e
   WHERE EXISTS (SELECT 1 FROM public.user_roles ur JOIN _org o ON o.id = ur.organization_id
                  WHERE ur.user_id = e.captor_id AND ur.role = 'corretor')
   GROUP BY e.captor_id ORDER BY count(*) DESC, e.captor_id LIMIT 1;
SELECT 'admin_escolhido=' || count(*) || ' corretor_escolhido=' || (SELECT count(*) FROM _cor) FROM _adm;

CREATE FUNCTION pg_temp.como(_u uuid) RETURNS void LANGUAGE plpgsql AS $c$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _u, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _u::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $c$;
CREATE FUNCTION pg_temp.volta() RETURNS void LANGUAGE plpgsql AS $c$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $c$;
CREATE TEMP TABLE _r (quem text, ms numeric, linha jsonb);
CREATE TEMP TABLE _t (quem text, ms numeric, n int);
GRANT ALL ON _r, _t TO PUBLIC;

-- 1) Admin: lista inteira, 3 vezes (tempo de cada uma; a 1ª é fria).
DO $d$ DECLARE _i int; _t0 timestamptz; _n int;
BEGIN
  FOR _i IN 1..3 LOOP
    PERFORM pg_temp.como((SELECT id FROM _adm));
    _t0 := clock_timestamp();
    IF _i = 1 THEN
      INSERT INTO _r SELECT 'admin', 0, to_jsonb(x) FROM public.nota_imovel_dados() x;
      GET DIAGNOSTICS _n = ROW_COUNT;
    ELSE
      SELECT count(*) INTO _n FROM public.nota_imovel_dados();
    END IF;
    INSERT INTO _t VALUES ('admin', extract(epoch FROM clock_timestamp() - _t0) * 1000, _n);
    PERFORM pg_temp.volta();
  END LOOP;
END $d$;
SELECT 'admin_linhas=' || (SELECT count(*) FROM _r WHERE quem = 'admin')
    || ' admin_tempos_ms=' || (SELECT string_agg(round(ms)::text, ',' ORDER BY ctid) FROM _t WHERE quem = 'admin')
    || ' admin_linhas_por_chamada=' || (SELECT string_agg(n::text, ',' ORDER BY ctid) FROM _t WHERE quem = 'admin');
-- Conferência: a lista do admin = exatamente as elegíveis da Única (com módulo ligado e o admin ativo).
SELECT 'admin_lista_igual_elegiveis=' || (
  (SELECT array_agg((linha->>'capture_id')::uuid ORDER BY (linha->>'capture_id')::uuid) FROM _r WHERE quem = 'admin')
  IS NOT DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM _elig))::text;

-- 2) Corretor: lista inteira; tem de ser exatamente as captações dele, com as MESMAS linhas que o admin recebeu.
DO $d$ DECLARE _t0 timestamptz; _n int;
BEGIN
  PERFORM pg_temp.como((SELECT id FROM _cor));
  _t0 := clock_timestamp();
  INSERT INTO _r SELECT 'corretor', 0, to_jsonb(x) FROM public.nota_imovel_dados() x;
  GET DIAGNOSTICS _n = ROW_COUNT;
  INSERT INTO _t VALUES ('corretor', extract(epoch FROM clock_timestamp() - _t0) * 1000, _n);
  PERFORM pg_temp.volta();
END $d$;
SELECT 'corretor_linhas=' || (SELECT count(*) FROM _r WHERE quem = 'corretor')
    || ' corretor_tempo_ms=' || (SELECT round(ms) FROM _t WHERE quem = 'corretor')
    || ' corretor_so_as_proprias=' || (
         (SELECT array_agg((linha->>'capture_id')::uuid ORDER BY (linha->>'capture_id')::uuid) FROM _r WHERE quem = 'corretor')
         IS NOT DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM _elig WHERE captor_id = (SELECT id FROM _cor)))::text
    || ' corretor_linhas_iguais_admin=' || (NOT EXISTS (
         SELECT linha FROM _r WHERE quem = 'corretor'
         EXCEPT SELECT linha FROM _r WHERE quem = 'admin'))::text;

-- 3) Captação b8435530 (plano anômalo): tamanho do plano, resposta da função e ORÁCULO independente
--    (exclusive_plan_view da produção, item a item, agregado aqui: no plano atual e prazo < hoje SP).
CREATE TEMP TABLE _b AS SELECT id FROM public.exclusive_captures WHERE id::text LIKE 'b8435530%';
GRANT SELECT ON _b, _adm, _cor, _org TO PUBLIC;
SELECT 'b8435530_encontrada=' || count(*) FROM _b;
CREATE TEMP TABLE _pv (action_id uuid, weight text, in_plan boolean, prazo date, done_on date);
GRANT ALL ON _pv TO PUBLIC;
DO $d$ DECLARE _t0 timestamptz;
BEGIN
  PERFORM pg_temp.como((SELECT id FROM _adm));
  INSERT INTO _pv SELECT v.action_id, v.weight, v.in_plan, v.prazo, v.done_on FROM public.exclusive_plan_view((SELECT id FROM _b)) v;
  _t0 := clock_timestamp();
  INSERT INTO _r SELECT 'b_sozinha', 0, to_jsonb(x) FROM public.nota_imovel_dados((SELECT id FROM _b)) x;
  INSERT INTO _t VALUES ('b_sozinha', extract(epoch FROM clock_timestamp() - _t0) * 1000, 1);
  PERFORM pg_temp.volta();
END $d$;
CREATE TEMP TABLE _or AS SELECT
  count(*) FILTER (WHERE in_plan) AS itens_plano,
  count(*) FILTER (WHERE in_plan AND prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS av,
  count(*) FILTER (WHERE in_plan AND prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date AND done_on IS NOT NULL) AS af,
  coalesce(sum(CASE weight WHEN 'vital' THEN 3 WHEN 'importante' THEN 2 ELSE 1 END)
    FILTER (WHERE in_plan AND prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date), 0) AS pv,
  coalesce(sum(CASE weight WHEN 'vital' THEN 3 WHEN 'importante' THEN 2 ELSE 1 END)
    FILTER (WHERE in_plan AND prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date AND done_on IS NOT NULL), 0) AS pf,
  count(*) FILTER (WHERE in_plan AND prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date AND done_on IS NULL AND weight = 'vital') AS ea
  FROM _pv;
SELECT 'b8435530 itens_view=' || (SELECT count(*) FROM _pv) || ' itens_plano=' || o.itens_plano
    || ' vencidas=' || o.av || ' feitas_vencidas=' || o.af || ' pontos_vencidos=' || o.pv || ' pontos_feitos=' || o.pf
    || ' essenciais_atrasadas=' || o.ea
    || ' funcao_igual_oraculo=' || coalesce((
         (b.linha->>'plano_acoes_vencidas')::int = o.av AND (b.linha->>'plano_acoes_feitas_vencidas')::int = o.af
         AND (b.linha->>'plano_pontos_vencidos')::int = o.pv AND (b.linha->>'plano_pontos_feitos_vencidos')::int = o.pf
         AND (b.linha->>'plano_essenciais_atrasadas')::int = o.ea)::text, 'sem_linha')
    || ' igual_na_lista_inteira=' || coalesce((b.linha = (SELECT linha FROM _r WHERE quem = 'admin'
                                                AND linha->>'capture_id' = b.linha->>'capture_id'))::text, 'sem_linha')
    || ' tempo_sozinha_ms=' || (SELECT round(ms) FROM _t WHERE quem = 'b_sozinha')
  FROM _or o LEFT JOIN (SELECT linha FROM _r WHERE quem = 'b_sozinha') b ON true;

-- 4) O mesmo oráculo do plano para TODAS as captações da lista do admin.
DO $d$ DECLARE _c uuid;
BEGIN
  CREATE TEMP TABLE _pva (cid uuid, weight text, in_plan boolean, prazo date, done_on date);
  GRANT ALL ON _pva TO PUBLIC;
  PERFORM pg_temp.como((SELECT id FROM _adm));
  FOR _c IN SELECT (linha->>'capture_id')::uuid FROM _r WHERE quem = 'admin' LOOP
    INSERT INTO _pva SELECT _c, v.weight, v.in_plan, v.prazo, v.done_on FROM public.exclusive_plan_view(_c) v;
  END LOOP;
  PERFORM pg_temp.volta();
END $d$;
WITH o AS (
  SELECT r.linha, (r.linha->>'capture_id')::uuid AS cid,
    (SELECT count(*) FROM _pva p WHERE p.cid = (r.linha->>'capture_id')::uuid AND p.in_plan
        AND p.prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS av,
    (SELECT coalesce(sum(CASE p.weight WHEN 'vital' THEN 3 WHEN 'importante' THEN 2 ELSE 1 END), 0) FROM _pva p
      WHERE p.cid = (r.linha->>'capture_id')::uuid AND p.in_plan AND p.prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS pv,
    (SELECT coalesce(sum(CASE p.weight WHEN 'vital' THEN 3 WHEN 'importante' THEN 2 ELSE 1 END), 0) FROM _pva p
      WHERE p.cid = (r.linha->>'capture_id')::uuid AND p.in_plan AND p.prazo < (now() AT TIME ZONE 'America/Sao_Paulo')::date
        AND p.done_on IS NOT NULL) AS pf
    FROM _r r WHERE r.quem = 'admin')
SELECT 'plano_oraculo_conferidas=' || count(*) || ' iguais=' || count(*) FILTER (WHERE
    (linha->>'plano_acoes_vencidas')::int = av AND (linha->>'plano_pontos_vencidos')::int = pv
    AND (linha->>'plano_pontos_feitos_vencidos')::int = pf) FROM o;

-- 5) Exemplos A, B e C da maquete (pelo código do anúncio ligado; só os números do T1/T2/T4).
CREATE TEMP TABLE _abc AS
  SELECT x.rot, l.capture_id FROM (VALUES ('A', '630601081-37'), ('B', '630601010-3'), ('C', '630601229-16')) x(rot, cod)
    JOIN public.exclusive_listing_links l ON l.code_key = public.portal_code_key(x.cod)
     AND l.organization_id IN (SELECT id FROM _org) AND l.status IN ('ativo', 'aguardando_gestor');
SELECT 'exemplo_' || a.rot || ' na_lista=' || (r.linha IS NOT NULL)::text
    || ' dias=' || coalesce(r.linha->>'dias_gestao', '-') || ' leads30=' || coalesce(r.linha->>'leads30', '-')
    || ' contatos_portal30=' || coalesce(r.linha->>'contatos_portal30', '-')
    || ' confirmado=' || coalesce(r.linha->>'contatos_portal_confirmado', '-')
    || ' visitas30=' || coalesce(r.linha->>'visitas30', '-') || ' propostas30=' || coalesce(r.linha->>'propostas30', '-')
    || ' plano=' || coalesce(r.linha->>'plano_acoes_feitas_vencidas', '-') || '/' || coalesce(r.linha->>'plano_acoes_vencidas', '-')
    || ' pontos=' || coalesce(r.linha->>'plano_pontos_feitos_vencidos', '-') || '/' || coalesce(r.linha->>'plano_pontos_vencidos', '-')
    || ' essenciais_atrasadas=' || coalesce(r.linha->>'plano_essenciais_atrasadas', '-')
  FROM _abc a LEFT JOIN _r r ON r.quem = 'admin' AND (r.linha->>'capture_id')::uuid = a.capture_id ORDER BY a.rot;

-- 6) Números por captação (só agregados; sem texto livre: imovel fica de fora) para o cálculo da faixa no módulo F1.
--    Exemplos marcados por rótulo, para a reconciliação A/B/C.
COPY (SELECT coalesce(jsonb_agg((r.linha - 'imovel') || jsonb_build_object('exemplo', a.rot) ORDER BY r.linha->>'capture_id'), '[]'::jsonb)
        FROM _r r LEFT JOIN _abc a ON a.capture_id = (r.linha->>'capture_id')::uuid WHERE r.quem = 'admin')
  TO '/tmp/nota_dados.json';

-- 7) Zero escrita: md5 igual e nenhuma linha inserida/alterada/apagada nas tabelas lidas nesta transação.
SELECT 'dados_md5_igual_antes=' || ((SELECT v FROM _f WHERE k = 'antes') = pg_temp.dados())::text
    || ' escritas_tabelas_lidas=' || coalesce((SELECT sum(n_tup_ins + n_tup_upd + n_tup_del) FROM pg_stat_xact_user_tables
         WHERE schemaname = 'public' AND relname IN ('exclusive_captures','exclusive_plan_done','owner_feedback_actions',
           'leads','visita_visitas','propostas_compra','exclusive_listing_links','portal_listing_snapshots',
           'nota_imovel_respostas','exclusive_history','profiles','user_roles','teams','team_members','team_co_leaders')), 0);
SELECT 'antes_md5=' || left(v, 12) FROM _f WHERE k = 'antes';
ROLLBACK;
