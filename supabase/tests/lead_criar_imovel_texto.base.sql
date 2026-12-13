-- Suíte lead_criar_imovel_texto (t_4ee24958, SPEC t_b1ce3e9a) — MONTAGEM, roda ANTES da migration. Pelo kit:
--   runner-sql.sh lead_criar_imovel_texto.sql 29 lead_criar_imovel_texto.catalogo.txt \
--     lead_criar_imovel_texto.base.sql <migration 20270423120000> <rollback> lead_criar_imovel_texto.foto_rollback.sql \
--     <migration 20270423120000>
-- Gerada a partir de lead_criar_funil.base.sql (mesmas pessoas/papéis, ids e slugs próprios). Tudo numa transação
-- DESFEITA pelo runner. Dados 100% fictícios (ids inventados, telefones 159000xxxxx).
--   A: AA admin; GA gestor; C1 corretor; TL team_leader; C2 corretor (captador do imóvel CP); FI só-financeiro;
--      GD gestor de demonstração.  B: BA admin; GB gestor; CB corretor.
--   Leads já existentes em A (X1..X3; X2 com imovel_interesse de integração) provam que nada existente muda.
-- Fotografa ANTES: lead_criar de 8 argumentos (md5/ACL/config), vizinhos, RLS, gatilhos, coluna e leads existentes.

-- Simula os privilégios padrão do Supabase (função nova nasce executável por anon): sem o REVOKE da migration, o
-- teste "anon sem EXECUTE" falha. Desfeito com a transação.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE _foto (fase text, k text, v text, PRIMARY KEY (fase, k));

CREATE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('mt.ctx', '', true);
END $c$;
-- ACL normalizada (só PUBLIC/anon/authenticated/service_role; o dono muda entre produção e o banco local).
CREATE FUNCTION pg_temp.acl(_p oid) RETURNS text LANGUAGE sql AS $c$
  SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM (
    SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || ':' || a.privilege_type AS x
      FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = _p AND (a.grantee = 0 OR a.grantee::regrole::text IN ('anon', 'authenticated', 'service_role'))) s
$c$;
-- md5 das funções vizinhas (todas as sobrecargas) e das políticas de leads/lead_eventos.
CREATE FUNCTION pg_temp.vizinhos() RETURNS text LANGUAGE sql AS $c$
  SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
    SELECT q.oid::regprocedure::text || md5(pg_get_functiondef(q.oid)) || coalesce(q.proacl::text, '') AS x FROM pg_proc q
     WHERE q.pronamespace = 'public'::regnamespace
       AND q.proname IN ('lead_inserir', 'lead_ia_iniciar', 'lead_distribuir', 'lead_notificar', 'crm_definir_funil',
                         'lead_pode_ser_responsavel', 'leads_gestor', 'lead_ctx', 'lead_c2s_aviso_texto', 'lead_atribuir',
                         'lead_mandar_banco', 'lead_portal_aviso_enfileirar', 'lead_prazo_ate_limpar')
    UNION ALL
    SELECT pl.tablename || pl.policyname || pl.cmd || pl.permissive || array_to_string(pl.roles, ',')
           || coalesce(pl.qual, '') || coalesce(pl.with_check, '')
      FROM pg_policies pl WHERE pl.schemaname = 'public' AND pl.tablename IN ('leads', 'lead_eventos')
    UNION ALL
    SELECT 'gatilho ' || t.tgname || pg_get_triggerdef(t.oid) FROM pg_trigger t
     WHERE t.tgrelid = 'public.leads'::regclass AND NOT t.tgisinternal) s
$c$;
CREATE FUNCTION pg_temp.leads_existentes() RETURNS text LANGUAGE sql AS $c$
  SELECT md5(string_agg(l::text, '|' ORDER BY l.id)) FROM public.leads l
   WHERE l.id IN (SELECT v FROM _ids WHERE k IN ('X1', 'X2', 'X3'))
$c$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE
  A uuid := 'f2a00000-0000-4000-8000-0000000000a0'; B uuid := 'f2b00000-0000-4000-8000-0000000000b0';
  AA uuid := 'f2a00000-0000-4000-8000-000000000001'; GA uuid := 'f2a00000-0000-4000-8000-000000000002';
  C1 uuid := 'f2a00000-0000-4000-8000-000000000003'; TL uuid := 'f2a00000-0000-4000-8000-000000000004';
  C2 uuid := 'f2a00000-0000-4000-8000-000000000005'; FI uuid := 'f2a00000-0000-4000-8000-000000000006';
  GD uuid := 'de30de30-0000-4000-8000-0000000000f2';
  BA uuid := 'f2b00000-0000-4000-8000-000000000001'; CB uuid := 'f2b00000-0000-4000-8000-000000000002';
  GB uuid := 'f2b00000-0000-4000-8000-000000000003';
  CP uuid := 'f2a00000-0000-4000-8000-0000000000c1';
  TODOS uuid[] := ARRAY[AA, GA, C1, TL, C2, FI, GD, BA, CB, GB];
  _k text; _id uuid;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-lead-criar-imovel-a', 'Imobiliaria Ficticia Imovel A', 'ativa'),
    (B, 'teste-lead-criar-imovel-b', 'Imobiliaria Ficticia Imovel B', 'ativa');
  INSERT INTO auth.users (id) SELECT unnest(TODOS);
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT u, 'Pessoa Ficticia ' || right(u::text, 2), 'leadimovel-' || right(u::text, 4) || '@exemplo.test', true,
         CASE WHEN u IN (BA, CB, GB) THEN B ELSE A END
    FROM unnest(TODOS) u;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN u IN (BA, CB, GB) THEN B ELSE A END, u, true FROM unnest(TODOS) u;
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (AA, 'admin', A), (GA, 'gestor', A), (C1, 'corretor', A), (TL, 'team_leader', A), (C2, 'corretor', A),
    (FI, 'financeiro', A), (GD, 'gestor', A), (BA, 'admin', B), (CB, 'corretor', B), (GB, 'gestor', B);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  PERFORM public.leads_preparar_org(B);
  UPDATE public.lead_config SET ia_ativa = false, dist_fora_horario = true WHERE organization_id IN (A, B);
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, organization_id)
  VALUES (CP, C2, C2, 'campolim', A);
  FOR _k, _id IN
    INSERT INTO public.leads (organization_id, nome, telefone, email, origem, etapa, responsavel_id, atribuido_em,
                              aceito_em, simulado, funil)
    VALUES (A, 'Dono Ficticio X1', '15900068001', NULL, 'manual', 'em_atendimento', C2, now(), now(), false, 'venda'),
           (A, 'Dono Ficticio X2', '15900068002', NULL, 'c2s', 'novo', C1, now(), NULL, false, 'captacao'),
           (A, 'Dono Ficticio X3', NULL, 'dono-x3@exemplo.test', 'manual', 'novo', NULL, NULL, NULL, false, 'locacao')
    RETURNING right(nome, 2), id
  LOOP
    INSERT INTO _ids VALUES (_k, _id);
  END LOOP;
  INSERT INTO _ids VALUES ('A', A), ('B', B), ('AA', AA), ('GA', GA), ('C1', C1), ('TL', TL), ('C2', C2), ('FI', FI),
    ('GD', GD), ('BA', BA), ('CB', CB), ('GB', GB), ('CP', CP);
END $$;
SET LOCAL session_replication_role = origin;

-- Lead de integração já existente COM imovel_interesse (a migration não pode mexer nele).
UPDATE public.leads SET imovel_interesse = 'Imovel Ficticio de integracao X2' WHERE id = (SELECT v FROM _ids WHERE k = 'X2');

-- Coluna imovel_interesse (tipo, nulidade, CHECK) — a migration não pode mexer.
CREATE FUNCTION pg_temp.coluna() RETURNS text LANGUAGE sql AS $c$
  SELECT md5(coalesce((SELECT format_type(a.atttypid, a.atttypmod) || a.attnotnull::text FROM pg_attribute a
                        WHERE a.attrelid = 'public.leads'::regclass AND a.attname = 'imovel_interesse'), 'sem coluna')
         || coalesce((SELECT string_agg(conname || pg_get_constraintdef(oid), '|' ORDER BY conname) FROM pg_constraint
                       WHERE conrelid = 'public.leads'::regclass AND pg_get_constraintdef(oid) LIKE '%imovel_interesse%'), ''))
$c$;

-- Fotografia ANTES da migration.
INSERT INTO _foto VALUES ('antes', 'coluna', pg_temp.coluna());
INSERT INTO _foto
SELECT 'antes', 'criar:args', string_agg(pg_get_function_identity_arguments(oid), ';') FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace AND proname = 'lead_criar';
INSERT INTO _foto
SELECT 'antes', x.k, x.v FROM pg_proc p, LATERAL (VALUES
  ('criar:md5', md5(pg_get_functiondef(p.oid))), ('criar:acl', pg_temp.acl(p.oid)),
  ('criar:cfg', p.proconfig::text), ('criar:secdef', p.prosecdef::text)) x(k, v)
 WHERE p.oid = 'public.lead_criar(text,text,text,text,text,uuid,uuid,text)'::regprocedure;
INSERT INTO _foto VALUES ('antes', 'vizinhos', pg_temp.vizinhos()), ('antes', 'leads', pg_temp.leads_existentes());

-- "Igual a hoje" da IA nos leads de integração: um lead_inserir direto (como o C2S/portais: autor NULL), com a IA
-- ligada, ANTES da migration. A suíte repete DEPOIS e compara as contagens.
UPDATE public.lead_config SET ia_ativa = true WHERE organization_id = (SELECT v FROM _ids WHERE k = 'A');
DO $$
DECLARE _l uuid;
BEGIN
  _l := public.lead_inserir((SELECT v FROM _ids WHERE k = 'A'), 'Cliente Ficticio Integracao', '15900068101', NULL, 'site',
                            NULL, NULL, NULL, false, NULL, NULL);
  INSERT INTO _foto VALUES ('antes', 'ia_integracao',
    (SELECT count(*) FROM public.lead_conversas WHERE lead_id = _l)::text || '/' ||
    (SELECT count(*) FROM public.lead_mensagens m JOIN public.lead_conversas c ON c.id = m.conversa_id WHERE c.lead_id = _l)::text || '/' ||
    (SELECT count(*) FROM public.lead_eventos WHERE lead_id = _l AND tipo = 'ia')::text);
END $$;
UPDATE public.lead_config SET ia_ativa = false WHERE organization_id = (SELECT v FROM _ids WHERE k = 'A');
