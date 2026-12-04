-- "Conecte seus portais" para TODAS as imobiliárias (t_57203a51; Denis 04/12, tópico 6238: "Pode liberar para todas").
-- O que muda:
--  1. portal_login_issue deixa de exigir organizations.legacy_default (piloto da Única). Continua exigindo:
--     admin/super_admin ATIVO na unidade atual, módulo Feedback ligado na org e org = current_org_id() (o ticket
--     sempre nasce na org de quem pediu; nunca recebe org por parâmetro). Trava por org+portal e revogação da
--     janela anterior ficam iguais.
--  2. failure_reason ganha 2 códigos fixos do proxy do Chaves na Mão: 'limite_diario_proxy' (teto do dia; zera
--     amanhã) e 'limite_execucao_proxy' (teto por execução; zera só na próxima leitura automática).
-- Não muda: tetos do proxy, 1 janela por imobiliária, 3 no servidor, ticket de 10 min de uso único, nada de senha.
-- Rollback: supabase/rollback/20270214120000_portal_login_todas_imobiliarias.sql

CREATE OR REPLACE FUNCTION public.portal_login_issue(_portal text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := public.current_org_id(); _user uuid := auth.uid(); _raw text;
BEGIN
  IF _user IS NULL OR _portal NOT IN ('zap','imovelweb','cliqueimudei','chavesnamao')
    OR _org IS NULL OR NOT public.portal_module_enabled(_org)
    OR NOT public.has_any_role(_user, ARRAY['admin','super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_org::text || ':' || _portal, 0));
  UPDATE public.portal_login_tickets SET status = 'revoked', completed_at = now()
    WHERE organization_id = _org AND portal = _portal AND status IN ('issued','claimed');
  _raw := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.portal_login_tickets (organization_id, admin_id, portal, token_hash)
  VALUES (_org, _user, _portal, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(_raw,'UTF8')), 'hex'));
  RETURN _raw;
END $$;
REVOKE ALL ON FUNCTION public.portal_login_issue(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_login_issue(text) TO authenticated;

ALTER TABLE public.portal_login_tickets DROP CONSTRAINT portal_login_tickets_failure_reason_check;
ALTER TABLE public.portal_login_tickets ADD CONSTRAINT portal_login_tickets_failure_reason_check
  CHECK (failure_reason IN ('cdp_bloqueado','sessao_nao_encontrada','portal_recusou',
    'dados_incompletos','anuncios_duplicados','total_invalido','gravacao_recusada','coletor_sem_resposta',
    'prazo_login','prazo_leitura','janela_nao_abriu','fora_do_piloto','portal_indisponivel','janela_ocupada',
    'limite_de_janelas','erro_inesperado','limite_diario_proxy','limite_execucao_proxy'));
