-- Janela efêmera de login em portal: só administradores; nenhum segredo de portal é armazenado.
-- A credencial da janela é aleatória, uso único e só existe como SHA-256 no banco.
CREATE TABLE public.portal_login_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES auth.users(id),
  portal text NOT NULL CHECK (portal IN ('zap','imovelweb','cliqueimudei','chavesnamao')),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','claimed','collecting','done','failed','revoked')),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  issued_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  completed_at timestamptz,
  listings_updated integer CHECK (listings_updated >= 0)
);
CREATE INDEX portal_login_org_idx ON public.portal_login_tickets (organization_id, issued_at DESC);
ALTER TABLE public.portal_login_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_login_tickets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.portal_login_tickets TO authenticated, service_role;
CREATE POLICY portal_login_admin_read ON public.portal_login_tickets FOR SELECT TO authenticated
  USING (organization_id = (SELECT public.current_org_id())
    AND public.has_any_role((SELECT auth.uid()), ARRAY['admin','super_admin']::public.app_role[]));

CREATE FUNCTION public.portal_login_issue(_portal text) RETURNS text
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

-- A janela só é liberada quando o mesmo admin apresenta JWT válido E o ticket de uso único.
CREATE FUNCTION public.portal_login_claim(_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _ticket public.portal_login_tickets%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR _token IS NULL OR _token !~ '^[0-9a-f]{64}$'
    OR NOT public.has_any_role(auth.uid(), ARRAY['admin','super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501';
  END IF;
  UPDATE public.portal_login_tickets SET status = 'claimed', claimed_at = now()
    WHERE token_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(_token,'UTF8')), 'hex')
      AND admin_id = auth.uid() AND organization_id = public.current_org_id()
      AND status = 'issued' AND expires_at > now()
    RETURNING * INTO _ticket;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link expirado ou já usado' USING ERRCODE = '42501'; END IF;
  RETURN pg_catalog.jsonb_build_object('id',_ticket.id,'organization_id',_ticket.organization_id,
    'portal',_ticket.portal,'expires_at',_ticket.expires_at);
END $$;

CREATE FUNCTION public.portal_login_revoke(_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_any_role(auth.uid(), ARRAY['admin','super_admin']::public.app_role[])
    THEN RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501'; END IF;
  UPDATE public.portal_login_tickets SET status = 'revoked', completed_at = now()
    WHERE id = _id AND organization_id = public.current_org_id() AND status IN ('issued','claimed','collecting');
  GET DIAGNOSTICS _count = ROW_COUNT;
  RETURN _count > 0;
END $$;

-- Conclusão somente pelo serviço confiável. O app não recebe acesso a esta função.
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

-- Confere estado e grava snapshot na mesma transação: revogar compete pelo lock da linha.
CREATE FUNCTION public.portal_login_ingest(_id uuid, _window text, _items jsonb, _total integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _ticket public.portal_login_tickets%ROWTYPE; _result jsonb;
BEGIN
  IF auth.role() <> 'service_role' OR _window NOT IN ('last30','unknown','cumulative')
    OR pg_catalog.jsonb_typeof(_items) <> 'array' OR pg_catalog.jsonb_array_length(_items) NOT BETWEEN 1 AND 5000
    OR _total IS NULL OR _total < 1 OR _total > 50000 THEN
    RAISE EXCEPTION 'Coleta inválida' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _ticket FROM public.portal_login_tickets WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _ticket.status <> 'collecting' THEN
    RAISE EXCEPTION 'Janela não autorizada ou revogada' USING ERRCODE = '42501';
  END IF;
  _result := public.portal_ingest(_ticket.organization_id, _ticket.portal,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date, _window, _items, _total, _ticket.claimed_at);
  IF (_result->>'ok')::integer < 1 OR (_result->>'error')::integer <> 0 THEN
    RAISE EXCEPTION 'Coleta incompleta; snapshots anteriores preservados' USING ERRCODE = '22023';
  END IF;
  UPDATE public.portal_login_tickets SET status='done', completed_at=now(), listings_updated=(_result->>'ok')::integer
    WHERE id=_id;
  RETURN _result;
END $$;

REVOKE ALL ON FUNCTION public.portal_login_issue(text), public.portal_login_claim(text),
  public.portal_login_revoke(uuid), public.portal_login_finish(uuid,text,integer),
  public.portal_login_ingest(uuid,text,jsonb,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_login_issue(text), public.portal_login_claim(text),
  public.portal_login_revoke(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_login_finish(uuid,text,integer),
  public.portal_login_ingest(uuid,text,jsonb,integer) TO service_role;
