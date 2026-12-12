-- Montagem da suíte nota_imovel_dados (Nota do imóvel F3, cartão t_1bac7401). Roda como superusuário DEPOIS da
-- migration da F2 (20270420120000) e ANTES da F3, dentro da transação DESFEITA do runner-sql.sh. Dados 100% fictícios.
-- 1) Guarda: banco gravável, F2 aplicada, F3 ausente, sem dados de teste fora da transação.
-- 2) Papéis (SPEC §9): imobiliária A: AA admin · SA super_admin · GL gestor líder do captor · TL team leader colíder
--    · GX gestor de outra equipe · CA corretor captor · CX outro corretor · FA financeiro · GY/CY equipe Y.
--    Imobiliária B: BA admin.
-- 3) Captações de A (captor CA, salvo KY): K1 (alvo, com leads/visitas/propostas/plano/respostas), K2 (portais
--    unknown+last30, nada vencido), K3 (só last30), KP (plano de 600 itens), KY (outra equipe, captor CY);
--    fora da nota: KN aprovada SEM signed_on (legado), KR rascunho com signed_on, KA arquivada, KF finalizada,
--    KD descartada. B: KB, ligada ao MESMO code_key de K2 (prova de que outra org não vaza).
-- 4) Fotografa contagem+md5 das tabelas que a função lê e o catálogo do schema public (antes da F3).
-- Não imprime nada.
DO $g$
BEGIN
  IF current_setting('transaction_read_only') = 'on' THEN RAISE EXCEPTION 'guarda: banco somente leitura'; END IF;
  IF to_regclass('public.nota_imovel_respostas') IS NULL THEN RAISE EXCEPTION 'guarda: falta a migration da F2'; END IF;
  IF to_regprocedure('public.nota_imovel_dados(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'guarda: a migration da F3 já está aplicada neste banco';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organizations WHERE slug IN ('teste-nota-dados-a', 'teste-nota-dados-b')) THEN
    RAISE EXCEPTION 'guarda: dados de teste já existem fora da transação';
  END IF;
END $g$;

CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('t1bac7401-' || _k)::uuid $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(text) TO PUBLIC;
-- Dia de São Paulo da transação (o mesmo now() que a função vê).
CREATE FUNCTION pg_temp.hoje() RETURNS date LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date $$;
-- Instante "dia hoje-_d, hora _h" no fuso de São Paulo.
CREATE FUNCTION pg_temp.sp(_d int, _h text) RETURNS timestamptz LANGUAGE sql STABLE AS
  $$ SELECT ((pg_temp.hoje() - _d) + _h::time) AT TIME ZONE 'America/Sao_Paulo' $$;

-- Impressão digital do catálogo do schema public (mesma da F2).
CREATE FUNCTION pg_temp.catalogo() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat_ws(E'\n',
    (SELECT string_agg(c.relname || '|' || c.relkind::text || '|' || c.relrowsecurity || '|' || coalesce(c.relacl::text, ''),
                       ',' ORDER BY c.relname)
       FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace),
    (SELECT string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod), ','
                       ORDER BY c.relname, a.attnum)
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped),
    (SELECT string_agg(p.oid::regprocedure::text || '|' || md5(p.prosrc) || '|' || p.prosecdef || '|'
                       || coalesce(p.proconfig::text, '') || '|' || coalesce(p.proacl::text, ''), ','
                       ORDER BY p.oid::regprocedure::text)
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace),
    (SELECT string_agg(p.polrelid::regclass::text || '|' || p.polname || '|' || p.polcmd::text || '|'
                       || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|'
                       || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), ','
                       ORDER BY p.polrelid::regclass::text, p.polname)
       FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = 'public'::regnamespace),
    (SELECT string_agg(k.conrelid::regclass::text || '|' || k.conname || '|' || pg_get_constraintdef(k.oid), ','
                       ORDER BY k.conrelid::regclass::text, k.conname)
       FROM pg_constraint k WHERE k.connamespace = 'public'::regnamespace),
    (SELECT string_agg(t.tgrelid::regclass::text || '|' || t.tgname, ',' ORDER BY t.tgrelid::regclass::text, t.tgname)
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal))) $$;
-- Contagem + md5 de TODAS as tabelas que a função lê.
CREATE FUNCTION pg_temp.dados() RETURNS text LANGUAGE plpgsql AS $$
DECLARE _t text; _v text; _out text := '';
BEGIN
  FOREACH _t IN ARRAY ARRAY['exclusive_captures','exclusive_plan_done','owner_feedback_actions','leads',
      'visita_visitas','propostas_compra','exclusive_listing_links','portal_listing_snapshots','nota_imovel_respostas',
      'exclusive_history','profiles','user_roles','teams','team_members','team_co_leaders'] LOOP
    EXECUTE format('SELECT count(*) || '':'' || coalesce(md5(string_agg(x::text, '','' ORDER BY x::text)), ''-'') FROM public.%I x', _t)
      INTO _v;
    _out := _out || _t || '=' || _v || ';';
  END LOOP;
  RETURN md5(_out);
END $$;

SET LOCAL session_replication_role = replica;
-- KN: captação aprovada SEM signed_on (existe em produção como legado; a restrição é NOT VALID). Para criar a linha,
-- a restrição sai e volta IGUAL (NOT VALID), antes da foto do catálogo.
ALTER TABLE public.exclusive_captures DROP CONSTRAINT exclusive_captures_aprovada_signed_on_check;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B'); H date := pg_temp.hoje();
  _f jsonb;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-nota-dados-a', 'Imobiliaria Ficticia Dados A', 'ativa'),
    (B, 'teste-nota-dados-b', 'Imobiliaria Ficticia Dados B', 'ativa');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k)
    FROM unnest(ARRAY['AA','SA','GL','TL','GX','TN','CA','CX','FA','GY','CY','LO','LC','LV','LG','BA']) k;
  INSERT INTO public.profiles (id, nome, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, true, CASE WHEN k = 'BA' THEN B ELSE A END
    FROM unnest(ARRAY['AA','SA','GL','TL','GX','TN','CA','CX','FA','GY','CY','LO','LC','LV','LG','BA']) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k = 'BA' THEN B ELSE A END, pg_temp.id(k), true
    FROM unnest(ARRAY['AA','SA','GL','TL','GX','TN','CA','CX','FA','GY','CY','LO','LC','LV','LG','BA']) k;
  -- TN: team leader NÃO líder do captor (colíder da equipe X). LO: corretor da Locação (papel 'locacao').
  -- LC/LV/LG: papéis exclusivos da Locação (locacao_papeis contratos, vistoria, gestora), todos na imobiliária A.
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] = 'BA' THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','SA:super_admin','GL:gestor',
      'TL:team_leader','GX:gestor','TN:team_leader','CA:corretor','CX:corretor','FA:financeiro','GY:gestor',
      'CY:corretor','LO:locacao','LC:locacao','LV:locacao','LG:locacao','BA:admin']) r) s;
  INSERT INTO public.locacao_papeis (organization_id, user_id, papel) VALUES
    (A, pg_temp.id('LC'), 'contratos'), (A, pg_temp.id('LV'), 'vistoria'), (A, pg_temp.id('LG'), 'gestora');
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('GL'), 'Equipe Ficticia A', A),
    (pg_temp.id('TX'), pg_temp.id('GX'), 'Equipe Ficticia X', A),
    (pg_temp.id('TY'), pg_temp.id('GY'), 'Equipe Ficticia Y', A);
  INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('TL'), A), (pg_temp.id('TX'), pg_temp.id('TN'), A);
  INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
    (pg_temp.id('CA'), pg_temp.id('TA'), A), (pg_temp.id('CX'), pg_temp.id('TX'), A),
    (pg_temp.id('CY'), pg_temp.id('TY'), A);
  INSERT INTO public.organization_modules (organization_id, module, enabled)
  SELECT o, 'captacao_exclusiva', true FROM unnest(ARRAY[A, B]) o
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;

  -- Ações do plano (imobiliária A). X1 está FORA do dossiê de K1 (feita, mas não é do plano atual); CK é checklist.
  INSERT INTO public.owner_feedback_actions (id, organization_id, list, category, label, weight, sort)
  SELECT pg_temp.id(x[1]), A, x[2], 'Categoria Ficticia', 'Acao Ficticia ' || x[1], x[3], row_number() OVER ()
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY[
      'V1:marketing:vital', 'V2:marketing:vital', 'V3:marketing:vital', 'I1:marketing:importante',
      'C1:marketing:complementar', 'X1:marketing:vital', 'CK:checklist:vital',
      'P1:marketing:vital', 'P2:marketing:vital', 'P3:marketing:importante', 'P4:marketing:importante',
      'P5:marketing:complementar', 'P6:marketing:complementar']) r) s;

  -- K1 (assinada há 94 dias, prazo 180). Plano: V1 (semana 0, prazo +7, FEITA), V3 (semana 0, prazo +7, atrasada),
  -- I1 (semana 0, prazo +14, atrasada), C1 semanas 1 (prazo +6, FEITA) e 20 (prazo +139 = futuro, feita ANTES do
  -- prazo → fora), V2 semana 14 (prazo +97 = futuro, não feita → fora), CK checklist (fora).
  _f := jsonb_build_object(
    'imovel', jsonb_build_object('tipo_imovel', 'Casa', 'bairro', 'Bairro Ficticio'),
    'condicoes', jsonb_build_object('prazo_dias_numero', '180'),
    'dossie', jsonb_build_object(pg_temp.id('V1'), true, pg_temp.id('V2'), true, pg_temp.id('V3'), true,
                                 pg_temp.id('I1'), true, pg_temp.id('C1'), true, pg_temp.id('CK'), true),
    'plano_semanas', jsonb_build_object(pg_temp.id('C1'), jsonb_build_array(1, 20), pg_temp.id('V2'), jsonb_build_array(14)));
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, organization_id, signed_on)
  VALUES (pg_temp.id('K1'), pg_temp.id('CA'), pg_temp.id('CA'), 'campolim', 'aprovada', _f, A, H - 94);
  -- K2 (há 10 dias, prazo vazio): só I1 no plano (prazo +14 = futuro) → nada vencido.
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, organization_id, signed_on)
  VALUES (pg_temp.id('K2'), pg_temp.id('CA'), pg_temp.id('CA'), 'campolim', 'aprovada',
          jsonb_build_object('imovel', jsonb_build_object('tipo_imovel', 'Apartamento'),
                             'condicoes', jsonb_build_object('prazo_dias_numero', ''),
                             'dossie', jsonb_build_object(pg_temp.id('I1'), true)), A, H - 10);
  -- K3 (há 200 dias), KY (outra equipe), KB (imobiliária B).
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, organization_id, signed_on)
  VALUES (pg_temp.id('K3'), pg_temp.id('CA'), pg_temp.id('CA'), 'campolim', 'aprovada', '{}'::jsonb, A, H - 200),
         (pg_temp.id('KY'), pg_temp.id('CY'), pg_temp.id('CY'), 'campolim', 'aprovada', '{}'::jsonb, A, H - 30),
         (pg_temp.id('KB'), pg_temp.id('BA'), pg_temp.id('BA'), 'campolim', 'aprovada', '{}'::jsonb, B, H - 30);
  -- KP: plano anômalo — 6 ações × semanas 1..100 = 600 itens, todos vencidos (assinada há 800 dias).
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, organization_id, signed_on)
  SELECT pg_temp.id('KP'), pg_temp.id('CA'), pg_temp.id('CA'), 'campolim', 'aprovada',
         jsonb_build_object('dossie', jsonb_object_agg(pg_temp.id(p), true),
                            'plano_semanas', jsonb_object_agg(pg_temp.id(p), (SELECT jsonb_agg(g) FROM generate_series(1, 100) g))),
         A, H - 800
    FROM unnest(ARRAY['P1','P2','P3','P4','P5','P6']) p;
  -- Fora da nota: KN aprovada sem signed_on; KR rascunho com signed_on; KA arquivada; KF finalizada; KD descartada.
  -- Todas com o MESMO plano/leads/visitas de K1 não fariam diferença: elas não podem nem aparecer.
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, organization_id,
      signed_on, archived_at, archived_by, discarded_at, discarded_by, finalizada_at, finalizada_by, finalizada_motivo)
  SELECT pg_temp.id(x[1]), pg_temp.id('CA'), pg_temp.id('CA'), 'campolim', x[2], _f, A,
         CASE WHEN x[1] = 'KN' THEN NULL ELSE H - 50 END,
         CASE WHEN x[3] IN ('arq', 'fin') THEN now() END, CASE WHEN x[3] IN ('arq', 'fin') THEN pg_temp.id('CA') END,
         CASE WHEN x[3] = 'desc' THEN now() END, CASE WHEN x[3] = 'desc' THEN pg_temp.id('CA') END,
         CASE WHEN x[3] = 'fin' THEN now() END, CASE WHEN x[3] = 'fin' THEN pg_temp.id('CA') END,
         CASE WHEN x[3] = 'fin' THEN 'fim_exclusividade' END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY[
      'KN:aprovada:-', 'KR:rascunho:-', 'KA:aprovada:arq', 'KF:aprovada:fin', 'KD:aprovada:desc']) r) s;

  -- Plano feito.
  INSERT INTO public.exclusive_plan_done (id, organization_id, capture_id, action_id, done_on, done_by, semana)
  SELECT pg_temp.id('PD-K1-' || x[1] || '-' || x[2]), A, pg_temp.id('K1'), pg_temp.id(x[1]), H - x[3]::int,
         pg_temp.id('CA'), x[2]::smallint
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['V1:0:80', 'C1:1:90', 'C1:20:5', 'X1:0:60']) r) s;
  INSERT INTO public.exclusive_plan_done (id, organization_id, capture_id, action_id, done_on, done_by, semana)
  SELECT pg_temp.id('PD-KP-' || g), A, pg_temp.id('KP'), pg_temp.id('P1'), H - 700, pg_temp.id('CA'), g::smallint
    FROM generate_series(1, 50) g;

  -- Leads ligados (só contagem sai). K1: 29 dias (dentro), 31 dias (fora) e 23h30 do 30º dia em SP (fora em SP,
  -- dentro se a conta usasse o dia UTC). KY: 1 lead (outra captação).
  INSERT INTO public.leads (id, organization_id, nome, email, origem, capture_id, created_at)
  SELECT pg_temp.id('L-' || x[1]), A, 'Lead Ficticio', 'ficticio@exemplo.invalid', 'manual', pg_temp.id(x[2]),
         pg_temp.sp(x[3]::int, x[4])
    FROM (SELECT string_to_array(r, '|') x FROM unnest(ARRAY[
      'K1a|K1|29|12:00', 'K1b|K1|31|12:00', 'K1c|K1|30|23:30', 'KYa|KY|2|12:00']) r) s;

  -- Visitas. K1: completo há 5 dias e finalizado_parcial há 20 (contam); completo há 31 dias, completo às 23h30 do
  -- 30º dia SP e 'cancelada' há 3 dias (não contam). K2: 1 completa (outra captação).
  INSERT INTO public.visita_visitas (organization_id, visita_ficha_id, versao, ligacao, data_visita, situacao, capture_id)
  SELECT A, pg_temp.id('VV-' || x[1]), 1, 'captacao', pg_temp.sp(x[3]::int, x[4]), x[5], pg_temp.id(x[2])
    FROM (SELECT string_to_array(r, '|') x FROM unnest(ARRAY[
      'a|K1|5|12:00|completo', 'b|K1|20|12:00|finalizado_parcial', 'c|K1|31|12:00|completo',
      'd|K1|30|23:30|completo', 'e|K1|3|12:00|cancelada', 'f|K2|2|12:00|completo']) r) s;

  -- Propostas. K1: aguardando_assinaturas há 3 dias (conta); rascunho há 2 (não); aceita há 40 (fora da janela).
  INSERT INTO public.propostas_compra (id, organization_id, capture_id, situacao, criado_em)
  SELECT pg_temp.id('PR-' || x[1]), A, pg_temp.id('K1'), x[2], pg_temp.sp(x[3]::int, '12:00')
    FROM (SELECT string_to_array(r, '|') x FROM unnest(ARRAY[
      'a|aguardando_assinaturas|3', 'b|rascunho|2', 'c|aceita|40']) r) s;

  -- Anúncios ligados e coletas dos portais. KB (imobiliária B) usa o MESMO código de K2.
  INSERT INTO public.exclusive_listing_links (id, organization_id, capture_id, listing_code, status, linked_by)
  VALUES (pg_temp.id('LK1'), A, pg_temp.id('K1'), '900000001-1', 'ativo', pg_temp.id('CA')),
         (pg_temp.id('LK2'), A, pg_temp.id('K2'), '900000002-1', 'ativo', pg_temp.id('CA')),
         (pg_temp.id('LK3'), A, pg_temp.id('K3'), '900000003-1', 'aguardando_gestor', pg_temp.id('CA')),
         (pg_temp.id('LKB'), B, pg_temp.id('KB'), '900000002-1', 'ativo', pg_temp.id('BA'));
  INSERT INTO public.portal_listing_snapshots (organization_id, portal, collected_on, listing_code, window_kind, contacts, error)
  SELECT CASE WHEN x[1] = 'B' THEN B ELSE A END, x[2], H - x[3]::int, x[4], x[5], nullif(x[6], '')::int, nullif(x[7], '')
    FROM (SELECT string_to_array(r, '|') x FROM unnest(ARRAY[
      -- K1: tem lead → os 7 contatos do portal NÃO entram.
      'A|zap|1|900000001-1|last30|7|',
      -- K2: zap mais recente = 3 (unknown; a coleta de hoje deu erro e é ignorada; a de 10 dias é antiga) + imovelweb 2.
      'A|zap|10|900000002-1|unknown|9|', 'A|zap|1|900000002-1|unknown|3|', 'A|zap|0|900000002-1|unknown||falha',
      'A|imovelweb|1|900000002-1|last30|2|',
      -- K3: só imovelweb last30 → confirmado.
      'A|imovelweb|1|900000003-1|last30|4|',
      -- B, mesmo código de K2, coleta MAIS recente e last30: se vazasse, K2 viraria 102 e confirmado.
      'B|zap|0|900000002-1|last30|100|']) r) s;

  -- Respostas da F2 (K1 respondida; K2 sem resposta).
  INSERT INTO public.nota_imovel_respostas (capture_id, organization_id, t3_posicao_preco, t3_em, t5_posicionamento, t5_em,
      respondido_por)
  VALUES (pg_temp.id('K1'), A, 2, pg_temp.sp(7, '10:00'), 4, pg_temp.sp(6, '09:30'), pg_temp.id('CA'));
END $$;
ALTER TABLE public.exclusive_captures ADD CONSTRAINT exclusive_captures_aprovada_signed_on_check
  CHECK (((status <> 'aprovada'::text) OR (signed_on IS NOT NULL))) NOT VALID;
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE _foto (k text PRIMARY KEY, v text);
GRANT ALL ON _foto TO PUBLIC;
INSERT INTO _foto VALUES ('catalogo_antes', pg_temp.catalogo()), ('dados_antes', pg_temp.dados());
