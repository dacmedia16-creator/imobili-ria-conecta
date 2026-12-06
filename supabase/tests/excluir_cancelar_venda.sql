-- Ensaio SQL da regra de excluir/cancelar venda (migration 20260929090000). Somente Postgres local
-- descartável ou homologação. Tudo em transação + ROLLBACK; cada tentativa de escrita roda em subtransação desfeita.
-- Autossuficiente (t_c3a8a5ea): cria a própria imobiliária sintética (id/slug gerados na hora) e põe os usuários
-- *.ecv@example.test como membros dela; não depende da imobiliária legada nem de dados existentes.
\set ON_ERROR_STOP 1
BEGIN;
CREATE SCHEMA ecv_test;
CREATE TABLE ecv_test.results (n serial, label text, ok boolean);
GRANT USAGE ON SCHEMA ecv_test TO authenticated;
GRANT ALL ON ecv_test.results TO authenticated;
GRANT ALL ON SEQUENCE ecv_test.results_n_seq TO authenticated;
CREATE FUNCTION ecv_test.check(label text, ok boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO ecv_test.results(label,ok) VALUES(label,coalesce(ok,false)) $$;
CREATE FUNCTION ecv_test.as_user(u uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 PERFORM set_config('role','authenticated',true); END $$;
CREATE FUNCTION ecv_test.dry(q text) RETURNS text LANGUAGE plpgsql AS $$
 DECLARE n bigint; BEGIN
  BEGIN
   EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT;
   RAISE EXCEPTION USING ERRCODE = 'P0999', MESSAGE = n::text;
  EXCEPTION WHEN SQLSTATE 'P0999' THEN RETURN 'ok:' || SQLERRM;
   WHEN OTHERS THEN RETURN 'erro:' || SQLSTATE; END;
 END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ecv_test TO authenticated;

-- Imobiliária sintética desta rodada (multiempresa exige organization_members; t_8ef3aa3d/t_c3a8a5ea).
CREATE TABLE ecv_test.ctx (org uuid NOT NULL);
GRANT SELECT ON ecv_test.ctx TO authenticated;
INSERT INTO ecv_test.ctx VALUES (gen_random_uuid());
INSERT INTO public.organizations (id, slug, nome, status)
SELECT org, 'ecv-' || substr(md5(org::text || clock_timestamp()::text), 1, 12), 'Imobiliaria Sintetica ECV', 'ativa'
  FROM ecv_test.ctx;

-- Usuários sintéticos: cr (criador/corretor), p (participante vendedor), g (gestor da equipe de cr),
-- tl (team leader da equipe de cr), g2 (gestor de outra equipe), ad (admin), sa (super_admin),
-- f (financeiro), j (jurídico), st (staff), pa (dono da plataforma: mesmos papéis de Denis).
INSERT INTO auth.users (id,email,raw_user_meta_data,raw_app_meta_data) VALUES
 ('ec000000-0000-4000-8000-000000000001','cr.ecv@example.test','{"nome":"Criador"}','{}'),
 ('ec000000-0000-4000-8000-000000000002','p.ecv@example.test','{"nome":"Participante"}','{}'),
 ('ec000000-0000-4000-8000-000000000003','g.ecv@example.test','{"nome":"Gestor"}','{}'),
 ('ec000000-0000-4000-8000-000000000004','tl.ecv@example.test','{"nome":"Team Leader"}','{}'),
 ('ec000000-0000-4000-8000-000000000005','g2.ecv@example.test','{"nome":"Gestor 2"}','{}'),
 ('ec000000-0000-4000-8000-000000000006','ad.ecv@example.test','{"nome":"Admin"}','{}'),
 ('ec000000-0000-4000-8000-000000000007','sa.ecv@example.test','{"nome":"Super Admin"}','{}'),
 ('ec000000-0000-4000-8000-000000000008','f.ecv@example.test','{"nome":"Financeiro"}','{}'),
 ('ec000000-0000-4000-8000-000000000009','j.ecv@example.test','{"nome":"Juridico"}','{}'),
 ('ec000000-0000-4000-8000-00000000000a','st.ecv@example.test','{"nome":"Staff"}','{}'),
 ('ec000000-0000-4000-8000-00000000000b','pa.ecv@example.test','{"nome":"Plataforma"}','{}');
INSERT INTO public.organization_members (organization_id, user_id, ativo)
SELECT (SELECT org FROM ecv_test.ctx), id, true FROM auth.users WHERE email LIKE '%.ecv@example.test';
INSERT INTO public.profiles (id, nome, ativo, organization_id)
SELECT id, raw_user_meta_data->>'nome', true, (SELECT org FROM ecv_test.ctx) FROM auth.users WHERE email LIKE '%.ecv@example.test'
ON CONFLICT (id) DO UPDATE SET ativo = true, organization_id = EXCLUDED.organization_id;
INSERT INTO public.user_roles(user_id,role) VALUES
 ('ec000000-0000-4000-8000-000000000001','corretor'),
 ('ec000000-0000-4000-8000-000000000002','corretor'),
 ('ec000000-0000-4000-8000-000000000003','gestor'),
 ('ec000000-0000-4000-8000-000000000004','team_leader'),
 ('ec000000-0000-4000-8000-000000000005','gestor'),
 ('ec000000-0000-4000-8000-000000000006','admin'),
 ('ec000000-0000-4000-8000-000000000007','super_admin'),
 ('ec000000-0000-4000-8000-000000000008','financeiro'),
 ('ec000000-0000-4000-8000-000000000009','juridico'),
 ('ec000000-0000-4000-8000-00000000000a','staff'),
 ('ec000000-0000-4000-8000-00000000000b','corretor'),('ec000000-0000-4000-8000-00000000000b','gestor'),
 ('ec000000-0000-4000-8000-00000000000b','juridico'),('ec000000-0000-4000-8000-00000000000b','financeiro'),
 ('ec000000-0000-4000-8000-00000000000b','admin'),('ec000000-0000-4000-8000-00000000000b','super_admin')
ON CONFLICT DO NOTHING;
INSERT INTO public.teams(id,lider_id,nome,organization_id) SELECT t.*, c.org FROM (VALUES
 ('ec0a0000-0000-4000-8000-000000000001'::uuid,'ec000000-0000-4000-8000-000000000003'::uuid,'Equipe ECV'),
 ('ec0a0000-0000-4000-8000-000000000002'::uuid,'ec000000-0000-4000-8000-000000000005'::uuid,'Outra ECV')) t, ecv_test.ctx c;
INSERT INTO public.team_co_leaders(team_id,user_id,organization_id) SELECT
 'ec0a0000-0000-4000-8000-000000000001','ec000000-0000-4000-8000-000000000004', org FROM ecv_test.ctx;
INSERT INTO public.team_members(team_id,membro_id,tipo,organization_id) SELECT
 'ec0a0000-0000-4000-8000-000000000001','ec000000-0000-4000-8000-000000000001','corretor', org FROM ecv_test.ctx;

-- Uma venda do criador em cada etapa (exceto cancelada/arquivada), com participante vendedor.
CREATE TABLE ecv_test.vendas (st text PRIMARY KEY, id uuid);
GRANT SELECT ON ecv_test.vendas TO authenticated;
DO $$ DECLARE st text; i int := 0; sid uuid; BEGIN
  FOR st IN SELECT unnest(enum_range(NULL::public.sale_status))::text
            EXCEPT SELECT unnest(ARRAY['cancelada','arquivada']) LOOP
    i := i + 1;
    sid := ('ec05ffff-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
    -- Criador também é captador: após 20260929100000 o líder só gerencia vendas em que lidera um participante.
    INSERT INTO public.sales(id,corretor_id,corretor_captador_id,corretor_vendedor_id,imovel_id,status,organization_id)
      VALUES (sid,'ec000000-0000-4000-8000-000000000001','ec000000-0000-4000-8000-000000000001','ec000000-0000-4000-8000-000000000002',
              'ECV-' || st, st::public.sale_status, (SELECT org FROM ecv_test.ctx));
    INSERT INTO ecv_test.vendas VALUES (st, sid);
  END LOOP;
END $$;
-- Sem a migration a tabela não existe: cria só dentro desta transação (desfeita) para a suíte rodar
-- também ANTES e mostrar quais casos a regra antiga viola.
CREATE TABLE IF NOT EXISTS public.platform_admins (user_id uuid PRIMARY KEY, created_at timestamptz DEFAULT now());
INSERT INTO public.platform_admins(user_id) VALUES ('ec000000-0000-4000-8000-00000000000b');

-- cancela = caminho atual de cancelamento do perfil (NULL = não cancela por nenhum caminho):
--   'plataforma'  -> public.platform_cancel_sale (dono da plataforma; marca mt.platform_cancel_sale)
--   'imobiliaria' -> public.org_admin_cancel_sale (admin/super_admin da própria imobiliária; marca mt.org_cancel_sale)
-- Desde 20261002000002_mt_platform_context (fase 2f) o gatilho validate_sale_status_transition só aceita 'cancelada'
-- com essas marcas: change_sale_status direto é recusado para TODOS os perfis.
CREATE TABLE ecv_test.quem (k text PRIMARY KEY, u uuid, exclui_rascunho boolean, cancela text);
INSERT INTO ecv_test.quem VALUES
 ('criador',                 'ec000000-0000-4000-8000-000000000001', true,  NULL),
 ('participante nao criador','ec000000-0000-4000-8000-000000000002', false, NULL),
 ('gestor da equipe',        'ec000000-0000-4000-8000-000000000003', true,  NULL),
 ('team leader da equipe',   'ec000000-0000-4000-8000-000000000004', true,  NULL),
 ('gestor de outra equipe',  'ec000000-0000-4000-8000-000000000005', false, NULL),
 ('admin',                   'ec000000-0000-4000-8000-000000000006', true,  'imobiliaria'), -- regra mudou em 6844eed1/6548b8a3 (20261027210000_admin_todos_botoes_venda): admin da imobiliária cancela por org_admin_cancel_sale
 ('super_admin',             'ec000000-0000-4000-8000-000000000007', true,  'imobiliaria'), -- regra mudou em 6844eed1/6548b8a3 (20261027210000_admin_todos_botoes_venda): gatilho e RPC aceitam has_any_role(admin, super_admin) da própria imobiliária
 ('financeiro',              'ec000000-0000-4000-8000-000000000008', false, NULL),
 ('juridico',                'ec000000-0000-4000-8000-000000000009', false, NULL),
 ('staff',                   'ec000000-0000-4000-8000-00000000000a', false, NULL),
 ('dono da plataforma',      'ec000000-0000-4000-8000-00000000000b', true,  'plataforma'); -- regra mudou em 20261002000002_mt_platform_context: cancela só por platform_cancel_sale
GRANT SELECT ON ecv_test.quem TO authenticated;

-- Matriz perfil × etapa, excluir e cancelar.
DO $$ DECLARE q record; v record; r text; rd text; rp text; ro text; esperado text; BEGIN
  FOR q IN SELECT * FROM ecv_test.quem LOOP
    FOR v IN SELECT * FROM ecv_test.vendas LOOP
      PERFORM ecv_test.as_user(q.u);
      r := ecv_test.dry(format('DELETE FROM public.sales WHERE id = %L', v.id));
      RESET ROLE;
      esperado := CASE WHEN v.st = 'rascunho' AND q.exclui_rascunho THEN 'ok:1' ELSE 'ok:0' END;
      PERFORM ecv_test.check(format('excluir %s: %s -> %s (obtido %s)', v.st, q.k, esperado, r), r = esperado);

      -- regra mudou em 20261002000002_mt_platform_context + 6844eed1/6548b8a3 (20261027210000): cancelar só pelas RPCs.
      -- Um caso por perfil × etapa: quem cancela, cancela pelo SEU caminho e continua recusado no change_sale_status
      -- direto; quem não cancela é recusado pelos três caminhos (direto, plataforma e imobiliária).
      PERFORM ecv_test.as_user(q.u);
      rd := ecv_test.dry(format('SELECT public.change_sale_status(%L,%L,%L)', v.id, 'cancelada', 'teste ecv'));
      rp := ecv_test.dry(format('SELECT public.platform_cancel_sale(%L,%L)', v.id, 'teste ecv'));
      ro := ecv_test.dry(format('SELECT public.org_admin_cancel_sale(%L,%L)', v.id, 'teste ecv'));
      RESET ROLE;
      r := CASE q.cancela WHEN 'plataforma' THEN rp WHEN 'imobiliaria' THEN ro
             ELSE concat_ws('/', rd, rp, ro) END;
      esperado := CASE WHEN v.st <> 'rascunho' AND q.cancela IS NOT NULL THEN 'ok:1' ELSE 'erro' END;
      PERFORM ecv_test.check(format('cancelar %s: %s -> %s (obtido %s; direto %s)', v.st, q.k, esperado, r, rd),
        rd LIKE 'erro:%' AND CASE WHEN esperado = 'erro' THEN rp LIKE 'erro:%' AND ro LIKE 'erro:%' ELSE r LIKE 'ok:%' END);
    END LOOP;
  END LOOP;
END $$;

-- Cancelar sem motivo continua recusado, nas duas RPCs atuais de cancelamento.
-- regra mudou em 20261002000002_mt_platform_context + 6844eed1/6548b8a3: o motivo é exigido por platform_cancel_sale
-- (dono da plataforma) e por org_admin_cancel_sale (admin da imobiliária), ambas com 23514.
DO $$ DECLARE sid uuid := (SELECT id FROM ecv_test.vendas WHERE st='enviada_revisao'); a text; b text; c text; BEGIN
  PERFORM ecv_test.as_user('ec000000-0000-4000-8000-00000000000b');
  a := ecv_test.dry(format('SELECT public.platform_cancel_sale(%L,NULL)', sid));
  RESET ROLE;
  PERFORM ecv_test.as_user('ec000000-0000-4000-8000-000000000006');
  b := ecv_test.dry(format('SELECT public.org_admin_cancel_sale(%L,NULL)', sid));
  c := ecv_test.dry(format('SELECT public.org_admin_cancel_sale(%L,%L)', sid, '   '));
  RESET ROLE;
  PERFORM ecv_test.check(format('cancelar sem motivo: recusado (23514) (plataforma %s; imobiliaria %s; so espacos %s)', a, b, c),
    a = 'erro:23514' AND b = 'erro:23514' AND c = 'erro:23514');
END $$;
-- Auditoria: o cancelamento grava histórico (autor, motivo) e activity_logs na mesma transação.
-- regra mudou em 6844eed1/6548b8a3 (20261027210000_admin_todos_botoes_venda): o cancelamento com autor real no
-- histórico é o do admin da imobiliária por org_admin_cancel_sale (a RPC grava sale_status_history e activity_logs).
-- Se a RPC falhar, os dois casos ficam registrados como FALHA (sem abortar a suíte).
DO $$ DECLARE sid uuid := (SELECT id FROM ecv_test.vendas WHERE st='aguardando_assinatura'); BEGIN
  PERFORM ecv_test.as_user('ec000000-0000-4000-8000-000000000006');
  PERFORM public.org_admin_cancel_sale(sid, 'motivo ecv');
  RESET ROLE;
  PERFORM ecv_test.check('auditoria: sale_status_history com autor, motivo e data',
    EXISTS (SELECT 1 FROM public.sale_status_history WHERE sale_id = sid AND para = 'cancelada'
            AND autor_id = 'ec000000-0000-4000-8000-000000000006' AND motivo = 'motivo ecv' AND created_at IS NOT NULL));
  PERFORM ecv_test.check('auditoria: activity_logs status_change com motivo',
    EXISTS (SELECT 1 FROM public.activity_logs WHERE sale_id = sid AND acao = 'status_change'
            AND autor_id = 'ec000000-0000-4000-8000-000000000006' AND payload->>'motivo' = 'motivo ecv'
            AND payload->>'origem' = 'admin_imobiliaria'));
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM ecv_test.check('auditoria: sale_status_history com autor, motivo e data (erro ' || SQLSTATE || ': ' || SQLERRM || ')', false);
  PERFORM ecv_test.check('auditoria: activity_logs status_change com motivo (erro ' || SQLSTATE || ')', false);
END $$;

-- Regressões: arquivar e demais transições seguem como antes.
SELECT ecv_test.as_user('ec000000-0000-4000-8000-000000000006');
SELECT ecv_test.check('admin ainda arquiva',
  ecv_test.dry(format('SELECT public.change_sale_status(%L,%L,%L)', (SELECT id FROM ecv_test.vendas WHERE st='ocorrencia_pendente'), 'arquivada', 'x')) LIKE 'ok:%');
RESET ROLE;
SELECT ecv_test.as_user('ec000000-0000-4000-8000-000000000003');
SELECT ecv_test.check('gestor da equipe ainda arquiva na etapa dele',
  ecv_test.dry(format('SELECT public.change_sale_status(%L,%L,%L)', (SELECT id FROM ecv_test.vendas WHERE st='enviada_revisao'), 'arquivada', 'x')) LIKE 'ok:%');
-- Transições comuns: a regra de permissão (42501) não pode barrar. Outros gatilhos de consistência
-- (23514, venda sintética incompleta) são independentes desta migration e aceitos aqui.
SELECT ecv_test.check('gestor da equipe ainda aprova (enviada_revisao -> aprovada_gestor): ' || r, r NOT LIKE 'erro:42501')
  FROM (SELECT ecv_test.dry(format('SELECT public.change_sale_status(%L,%L,NULL)', (SELECT id FROM ecv_test.vendas WHERE st='enviada_revisao'), 'aprovada_gestor')) r) x;
RESET ROLE;
SELECT ecv_test.as_user('ec000000-0000-4000-8000-000000000001');
SELECT ecv_test.check('criador ainda envia rascunho para revisao: ' || r, r NOT LIKE 'erro:42501')
  FROM (SELECT ecv_test.dry(format('SELECT public.change_sale_status(%L,%L,NULL)', (SELECT id FROM ecv_test.vendas WHERE st='rascunho'), 'enviada_revisao')) r) x;
RESET ROLE;
-- A mesma transição por quem não tem papel continua barrada pela regra (42501).
SELECT ecv_test.as_user('ec000000-0000-4000-8000-00000000000a');
SELECT ecv_test.check('staff continua sem aprovar: ' || r, r LIKE 'erro:%')
  FROM (SELECT ecv_test.dry(format('SELECT public.change_sale_status(%L,%L,NULL)', (SELECT id FROM ecv_test.vendas WHERE st='enviada_revisao'), 'aprovada_gestor')) r) x;
RESET ROLE;
-- Tabela e função novas: sem acesso direto de anon/authenticated à tabela.
SELECT ecv_test.check('platform_admins sem SELECT para authenticated/anon',
  NOT has_table_privilege('authenticated','public.platform_admins','SELECT')
  AND NOT has_table_privilege('anon','public.platform_admins','SELECT'));
-- Via EXECUTE: antes da migration a função não existe e o caso só marca falha (sem abortar a suíte).
DO $$ DECLARE ok boolean; BEGIN
  IF to_regprocedure('public.is_platform_super_admin(uuid)') IS NULL THEN
    PERFORM ecv_test.check('is_platform_super_admin existe', false);
    RETURN;
  END IF;
  PERFORM ecv_test.check('is_platform_super_admin: authenticated executa, anon não',
    has_function_privilege('authenticated','public.is_platform_super_admin(uuid)','EXECUTE')
    AND NOT has_function_privilege('anon','public.is_platform_super_admin(uuid)','EXECUTE'));
  PERFORM ecv_test.as_user('ec000000-0000-4000-8000-000000000006');
  EXECUTE 'SELECT public.is_platform_super_admin()' INTO ok;
  RESET ROLE;
  PERFORM ecv_test.check('RPC is_platform_super_admin: admin comum = false', ok = false);
  PERFORM ecv_test.as_user('ec000000-0000-4000-8000-00000000000b');
  EXECUTE 'SELECT public.is_platform_super_admin()' INTO ok;
  RESET ROLE;
  PERFORM ecv_test.check('RPC is_platform_super_admin: dono da plataforma = true', ok = true);
END $$;

SELECT set_config('request.jwt.claims','',true);
SELECT 'FALHA: ' || label FROM ecv_test.results WHERE NOT ok ORDER BY n;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM ecv_test.results;
ROLLBACK;
