-- Reverte 20270214120000 (t_57203a51): volta a trava do piloto (só a Única) e a lista antiga de motivos.
-- Tickets já gravados com 'limite_diario_proxy' ou 'limite_execucao_proxy' viram 'portal_indisponivel' para a CHECK antiga aceitar.
CREATE OR REPLACE FUNCTION public.portal_login_issue(_portal text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := public.current_org_id(); _user uuid := auth.uid(); _raw text;
BEGIN
  IF _user IS NULL OR _portal NOT IN ('zap','imovelweb','cliqueimudei','chavesnamao')
    OR _org IS NULL OR NOT public.portal_module_enabled(_org)
    OR NOT public.has_any_role(_user, ARRAY['admin','super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501';
  END IF;
  -- Pilotagem: apenas a imobiliária histórica, até autorização de expansão.
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = _org AND legacy_default) THEN
    RAISE EXCEPTION 'Piloto disponível somente para a Única Escolha' USING ERRCODE = '42501';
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

UPDATE public.portal_login_tickets SET failure_reason = 'portal_indisponivel' WHERE failure_reason IN ('limite_diario_proxy','limite_execucao_proxy');
ALTER TABLE public.portal_login_tickets DROP CONSTRAINT portal_login_tickets_failure_reason_check;
ALTER TABLE public.portal_login_tickets ADD CONSTRAINT portal_login_tickets_failure_reason_check
  CHECK (failure_reason IN ('cdp_bloqueado','sessao_nao_encontrada','portal_recusou',
    'dados_incompletos','anuncios_duplicados','total_invalido','gravacao_recusada','coletor_sem_resposta',
    'prazo_login','prazo_leitura','janela_nao_abriu','fora_do_piloto','portal_indisponivel','janela_ocupada',
    'limite_de_janelas','erro_inesperado'));
