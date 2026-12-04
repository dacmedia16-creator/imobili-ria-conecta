-- Motivo da falha da janela "Conecte seus portais" gravado no ticket (t_a7246c97).
-- Só códigos fixos (nada de texto do portal, cookie, token ou senha). Aditiva: não muda tickets existentes.
ALTER TABLE public.portal_login_tickets
  ADD COLUMN failure_reason text CHECK (failure_reason IN ('cdp_bloqueado','sessao_nao_encontrada','portal_recusou',
    'dados_incompletos','anuncios_duplicados','total_invalido','gravacao_recusada','coletor_sem_resposta',
    'prazo_login','prazo_leitura','janela_nao_abriu','fora_do_piloto','portal_indisponivel','janela_ocupada',
    'limite_de_janelas','erro_inesperado'));

-- Nova assinatura com _reason opcional. A antiga (3 argumentos) sai para o PostgREST não ficar ambíguo.
DROP FUNCTION public.portal_login_finish(uuid, text, integer);
CREATE FUNCTION public.portal_login_finish(_id uuid, _status text, _updated integer, _reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() <> 'service_role' OR _status NOT IN ('collecting','failed')
    OR _updated IS NOT NULL OR (_reason IS NOT NULL AND _status <> 'failed') THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501';
  END IF;
  -- 'collecting' só a partir de 'claimed' e dentro da validade; 'failed' encerra janela aberta ou leitura em curso.
  -- Motivo fora da lista é recusado pela CHECK da coluna.
  UPDATE public.portal_login_tickets
    SET status = _status, completed_at = CASE WHEN _status = 'failed' THEN now() ELSE NULL END,
        failure_reason = CASE WHEN _status = 'failed' THEN _reason ELSE NULL END
    WHERE id = _id AND CASE WHEN _status = 'collecting' THEN status = 'claimed' AND expires_at > now()
                            ELSE status IN ('claimed','collecting') END;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket expirado, revogado ou fora de ordem' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.portal_login_finish(uuid,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_login_finish(uuid,text,integer,text) TO service_role;
