-- Suíte do ROLLBACK da 20270415140000 (t_7ee27bc3). Roda pelo runner do kit DEPOIS de [migration, rollback]:
-- as duas funções voltam ao corpo vigente da produção (md5 de 11/12/2026), com os mesmos atributos e permissões, e
-- o comportamento antigo volta (pediu_pessoa na Reativação = só sino, 0 aviso). Total = 5.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('t7ee27bc3-rb-' || _k)::uuid $$;

SELECT pg_temp.ok(md5(pg_get_functiondef('public.lead_ia_passar(uuid,text,text)'::regprocedure)) = 'debad7fa06851bd12a3deb5295383f86',
                  'rollback: lead_ia_passar volta ao corpo vigente (md5)');
SELECT pg_temp.ok(md5(pg_get_functiondef('public.lead_reativo_aviso_texto(uuid)'::regprocedure)) = '3df908dcb1b7fab28f2ffd397edb6fae',
                  'rollback: lead_reativo_aviso_texto volta ao corpo vigente (md5)');
SELECT pg_temp.ok((SELECT count(*) FROM pg_proc p
                    WHERE p.oid IN ('public.lead_ia_passar(uuid,text,text)'::regprocedure, 'public.lead_reativo_aviso_texto(uuid)'::regprocedure)
                      AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']
                      AND p.provolatile = CASE WHEN p.proname = 'lead_ia_passar' THEN 'v' ELSE 's' END
                      AND p.proacl::text = '{postgres=X/postgres,service_role=X/postgres}') = 2,
                  'rollback: atributos e permissões iguais aos vigentes');

-- Comportamento antigo de volta: reativação + pediu_pessoa + chave ligada = só sino, 0 aviso.
SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('org'); D uuid := pg_temp.id('DONO');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES (A, 'ficticia-t7ee27bc3-rb', 'Imobiliaria Ficticia RB', 'ativa');
  INSERT INTO auth.users (id) VALUES (D);
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone)
  VALUES (D, 'Pessoa Ficticia RB', 't7ee27bc3-rb@exemplo.test', true, A, '15999990009');
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (A, D, true);
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (D, 'admin', A);
  INSERT INTO public.lead_config (organization_id, reativo_dono_id, c2s_aviso_whats, ia_ativa) VALUES (A, D, true, true);
  INSERT INTO public.leads (id, organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, responsavel_id,
                            atribuido_em, aceito_em)
  VALUES (pg_temp.id('L'), A, 'Cliente Ficticio RB', '15900000099', 'outro', 'c2s-reativ:t7ee27bc3-rb', 'novo', 'venda', true,
          D, now(), now());
  INSERT INTO public.lead_conversas (id, organization_id, lead_id, canal, estado, passo)
  VALUES (pg_temp.id('CV'), A, pg_temp.id('L'), 'teste', 'ativa', 'interesse');
END $$;
SET LOCAL session_replication_role = origin;
DO $$ BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  PERFORM public.lead_ia_passar(pg_temp.id('CV'), 'pediu_pessoa', 'Resumo ficticio.');
  RESET ROLE;
END $$;
SELECT pg_temp.ok((SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = pg_temp.id('L')) = 0,
                  'rollback: pediu_pessoa na reativação volta a gravar 0 aviso (comportamento anterior)');
SELECT pg_temp.ok((SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.id('DONO')
                    AND titulo = 'Cliente pediu para falar com o corretor') = 1,
                  'rollback: o sino continua (1 notificação)');

SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
