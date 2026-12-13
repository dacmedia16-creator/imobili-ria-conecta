-- Montagem da suíte acoes-divulgacao.sql (t_e807de10). Roda ANTES da migration 20270425120000 (pelo runner do kit,
-- na mesma transação desfeita). Dados 100% fictícios; nenhuma pessoa real. Não imprime nada.
-- Imobiliária A: adm (A, admin), ges (G, gestor e líder da equipe do R), cor (R, corretor responsável pelo anúncio L,
-- broker_id da coleta, sem captação), out (O, outro corretor da mesma imobiliária e equipe).
-- Imobiliária B: xb (X, admin + gestor da B). Sem login (S) = papel anon real, sem sub.
-- Linhas ANTIGAS (formato de hoje, antes da migration): A/L meta, google e outro SEM qual; B/L meta.
-- Guarda também a impressão digital do catálogo da tabela ANTES da migration (fp0) e a contagem por canal.
\set org_a 'a2000000-0000-4000-8000-0000000000a0'
\set org_b 'b2000000-0000-4000-8000-0000000000b0'
\set adm 'a2000000-0000-4000-8000-000000000001'
\set ges 'a2000000-0000-4000-8000-000000000002'
\set cor 'a2000000-0000-4000-8000-000000000003'
\set out 'a2000000-0000-4000-8000-000000000004'
\set xb 'b2000000-0000-4000-8000-000000000001'
\set t1 'a2000000-0000-4000-8000-0000000000f1'

-- Impressão digital do catálogo de listing_paid_traffic_entries (colunas vivas, constraints com validação,
-- comentários, políticas, privilégios, gatilhos e índices). ORDER BY explícito dentro do string_agg.
CREATE FUNCTION pg_temp.fp() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(d, '|' ORDER BY d), '')) FROM (
    SELECT 'col:' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
           || ':' || coalesce(pg_get_expr(ad.adbin, ad.adrelid), '') || ':' || coalesce(col_description(a.attrelid, a.attnum), '') AS d
      FROM pg_attribute a LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE a.attrelid = 'public.listing_paid_traffic_entries'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL
    SELECT 'con:' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated::text
      FROM pg_constraint WHERE conrelid = 'public.listing_paid_traffic_entries'::regclass
    UNION ALL
    SELECT 'pol:' || polname || ':' || polcmd::text || ':' || polpermissive::text || ':' || coalesce(pg_get_expr(polqual, polrelid), '')
           || ':' || coalesce(pg_get_expr(polwithcheck, polrelid), '') || ':' || polroles::text
      FROM pg_policy WHERE polrelid = 'public.listing_paid_traffic_entries'::regclass
    UNION ALL
    SELECT 'rel:' || coalesce(relacl::text, '') || ':' || relrowsecurity::text || ':' || coalesce(obj_description(oid, 'pg_class'), '')
      FROM pg_class WHERE oid = 'public.listing_paid_traffic_entries'::regclass
    UNION ALL
    SELECT 'trg:' || pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid = 'public.listing_paid_traffic_entries'::regclass
    UNION ALL
    SELECT 'idx:' || pg_get_indexdef(indexrelid) FROM pg_index WHERE indrelid = 'public.listing_paid_traffic_entries'::regclass
  ) x $$;
-- ACL REPRESENTATIVA (o preparador restaura a estrutura com --no-acl e a imagem dá tudo a anon por padrão).
-- Exatamente a da migration 20261224120000 e a do backup (entrada "ACL public TABLE listing_paid_traffic_entries":
-- service_role ALL; authenticated SELECT,INSERT,UPDATE,DELETE; anon e PUBLIC nada). A suíte confere o resultado.
REVOKE ALL ON public.listing_paid_traffic_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.listing_paid_traffic_entries TO authenticated;
GRANT ALL ON public.listing_paid_traffic_entries TO service_role;
CREATE TEMP TABLE fp_ref(etapa text PRIMARY KEY, fp text);
INSERT INTO fp_ref VALUES ('antes_migration', pg_temp.fp());

SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org_a', 'teste-acoes-a', 'Imobiliária Exemplo A', 'ativa', '00000000000191', '#112233', '#445566'),
  (:'org_b', 'teste-acoes-b', 'Imobiliária Exemplo B', 'ativa', '00000000000272', '#112233', '#445566');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (:'org_a', 'feedback_proprietario', true), (:'org_b', 'feedback_proprietario', true);
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'adm', :'ges', :'cor', :'out', :'xb']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (:'adm', 'Admin Exemplo', 'adm@exemplo.test', true, :'org_a'),
  (:'ges', 'Gestor Exemplo', 'ges@exemplo.test', true, :'org_a'),
  (:'cor', 'Corretor Exemplo', 'cor@exemplo.test', true, :'org_a'),
  (:'out', 'Outro Exemplo', 'out@exemplo.test', true, :'org_a'),
  (:'xb', 'Admin B Exemplo', 'xb@exemplo.test', true, :'org_b');
INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES
  (:'org_a', :'adm', true), (:'org_a', :'ges', true), (:'org_a', :'cor', true), (:'org_a', :'out', true),
  (:'org_b', :'xb', true);
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'adm', 'admin', :'org_a'), (:'ges', 'gestor', :'org_a'), (:'cor', 'corretor', :'org_a'),
  (:'out', 'corretor', :'org_a'), (:'xb', 'admin', :'org_b'), (:'xb', 'gestor', :'org_b');
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES (:'t1', :'ges', 'Equipe Exemplo', :'org_a');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'cor', :'t1', :'org_a'), (:'out', :'t1', :'org_a');
-- Anúncio L (código fictício): na A o responsável é o R (broker_id da coleta); na B, o X.
INSERT INTO public.portal_listing_snapshots (organization_id, portal, collected_on, listing_code, broker_id, window_kind, views, contacts) VALUES
  (:'org_a', 'zap', current_date, '999000001-1', :'cor', 'last30', 100, 2),
  (:'org_b', 'zap', current_date, '999000001-1', :'xb', 'last30', 10, 0);
-- Linhas antigas (antes da migration): o gatilho está desligado aqui, então code_key e autor vão explícitos.
INSERT INTO public.listing_paid_traffic_entries
    (id, organization_id, listing_code, code_key, canal, inicio, fim, visualizacoes, contatos, investimento, created_by) VALUES
  ('a2000000-0000-4000-8000-00000000e001', :'org_a', '999000001-1', public.portal_code_key('999000001-1'), 'meta',   '2026-11-01', '2026-11-30', 1200, 3, 150, :'cor'),
  ('a2000000-0000-4000-8000-00000000e002', :'org_a', '999000001-1', public.portal_code_key('999000001-1'), 'google', '2026-11-01', '2026-11-30', 800, 2, NULL, :'cor'),
  ('a2000000-0000-4000-8000-00000000e003', :'org_a', '999000001-1', public.portal_code_key('999000001-1'), 'outro',  '2026-11-05', '2026-11-05', 300, 1, 0, :'cor'),
  ('b2000000-0000-4000-8000-00000000e001', :'org_b', '999000001-1', public.portal_code_key('999000001-1'), 'meta',   '2026-11-01', '2026-11-30', 50, 0, NULL, :'xb');
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE antigas_antes AS
  SELECT organization_id, canal, count(*) AS n, sum(visualizacoes) AS v, sum(contatos) AS c
    FROM public.listing_paid_traffic_entries GROUP BY 1, 2;
