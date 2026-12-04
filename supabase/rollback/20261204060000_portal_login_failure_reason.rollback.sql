-- Reverte só o motivo da falha (t_a7246c97): volta portal_login_finish de 3 argumentos e remove a coluna.
DROP FUNCTION IF EXISTS public.portal_login_finish(uuid, text, integer, text);
CREATE FUNCTION public.portal_login_finish(_id uuid, _status text, _updated integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() <> 'service_role' OR _status NOT IN ('collecting','failed')
    OR _updated IS NOT NULL THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501';
  END IF;
  -- 'collecting' só a partir de 'claimed' e dentro da validade; 'failed' encerra janela aberta ou leitura em curso.
  UPDATE public.portal_login_tickets
    SET status = _status, completed_at = CASE WHEN _status = 'failed' THEN now() ELSE NULL END
    WHERE id = _id AND CASE WHEN _status = 'collecting' THEN status = 'claimed' AND expires_at > now()
                            ELSE status IN ('claimed','collecting') END;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket expirado, revogado ou fora de ordem' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.portal_login_finish(uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_login_finish(uuid,text,integer) TO service_role;
ALTER TABLE public.portal_login_tickets DROP COLUMN IF EXISTS failure_reason;
