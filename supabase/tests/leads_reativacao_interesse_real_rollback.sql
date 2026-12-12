-- Suíte do ROLLBACK da 20270419120000 (t_ca0a10a7). Roda pelo runner do kit DEPOIS de [migration, rollback]:
-- retorno_receber volta ao corpo vigente da produção (md5 de 12/12/2026) e motivo_nao segue intacto, com os mesmos
-- atributos e permissões, as 6 novas somem, e o comportamento antigo volta ("Mais" na 1ª resposta = retomado). Total = 4.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('tca0a10a7-rb-' || _k)::uuid $$;

SELECT pg_temp.ok(md5(pg_get_functiondef('public.lead_aquecer_retorno_receber(text,jsonb)'::regprocedure)) = '5003f63df1d6988fa61215fc0d55a6d5'
                  AND md5(pg_get_functiondef('public.lead_aquecer_motivo_nao(text)'::regprocedure)) = '499e27217f8b177d171f9e63edc25b28',
                  'rollback: retorno_receber volta ao corpo vigente e motivo_nao segue intacto (md5)');
SELECT pg_temp.ok((SELECT count(*) FROM pg_proc p
                    WHERE p.oid IN ('public.lead_aquecer_retorno_receber(text,jsonb)'::regprocedure, 'public.lead_aquecer_motivo_nao(text)'::regprocedure)
                      AND p.prosecdef = (p.proname = 'lead_aquecer_retorno_receber') AND p.proconfig = ARRAY['search_path=""']
                      AND p.provolatile = CASE WHEN p.proname = 'lead_aquecer_retorno_receber' THEN 'v' ELSE 'i' END
                      AND p.proacl::text = '{postgres=X/postgres,service_role=X/postgres}') = 2,
                  'rollback: atributos e permissões iguais aos vigentes');
SELECT pg_temp.ok(to_regprocedure('public.lead_aquecer_adiamento(text)') IS NULL AND to_regprocedure('public.lead_aquecer_nao_claro(text)') IS NULL
                  AND to_regprocedure('public.lead_aquecer_sinal_claro(text)') IS NULL AND to_regprocedure('public.lead_aquecer_duvida(text)') IS NULL
                  AND to_regprocedure('public.lead_aquecer_recusa_clara(text)') IS NULL
                  AND to_regprocedure('public.lead_aquecer_motivo_reativacao(text)') IS NULL,
                  'rollback: as 6 funções novas somem');

-- Comportamento antigo de volta: "Mais" na 1ª resposta da Reativação = retomado.
SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('org');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES (A, 'ficticia-tca0a10a7-rb', 'Imobiliaria Ficticia RB', 'ativa');
  INSERT INTO auth.users (id) VALUES (pg_temp.id('DONO'));
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone)
  VALUES (pg_temp.id('DONO'), 'Pessoa Ficticia RB', 'tca0a10a7-rb@exemplo.test', true, A, '15999990013');
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (A, pg_temp.id('DONO'), true);
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (pg_temp.id('DONO'), 'admin'::public.app_role, A);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true);
  INSERT INTO public.lead_config (organization_id, reativo_dono_id, ia_corretor_passagem_id, ia_ativa, ia_canal, aquecer_ativo,
                                  aquecer_reativacao, ia_canal_numero, aquecer_retorno_token_hash)
  VALUES (A, pg_temp.id('DONO'), pg_temp.id('DONO'), true, 'teste', false, true, '15911110003', encode(extensions.digest('tokG1RollbackFicticio_0123456789abcdefghijklmno', 'sha256'), 'hex'));
  INSERT INTO public.leads (id, organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo)
  VALUES (pg_temp.id('lead'), A, 'Cliente Ficticio RB', '15980009999', 'outro', 'c2s-reativ:tca0a10a7-rb', 'novo', 'venda', true);
  INSERT INTO public.lead_conversas (id, organization_id, lead_id, canal, estado, passo, encerrada_em, resumo)
  VALUES (pg_temp.id('cv'), A, pg_temp.id('lead'), 'teste', 'parada', 'fim', now(), 'Conversa ficticia.');
  INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, enviado_em, created_at)
  VALUES (A, pg_temp.id('lead'), pg_temp.id('cv'), 'enviado', false, now() - interval '1 day', now() - interval '1 day');
END $$;
SET LOCAL session_replication_role = origin;
DO $$ BEGIN
  SET LOCAL ROLE service_role;
  PERFORM public.lead_aquecer_retorno_receber('tokG1RollbackFicticio_0123456789abcdefghijklmno',
            jsonb_build_object('id', 'rb-1', 'telefone', '5515980009999', 'texto', 'Mais'));
  RESET ROLE;
END $$;
SELECT pg_temp.ok((SELECT estado FROM public.lead_aquecer WHERE lead_id = pg_temp.id('lead')) = 'retomado',
                  'rollback: comportamento antigo volta ("Mais" = retomado)');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
