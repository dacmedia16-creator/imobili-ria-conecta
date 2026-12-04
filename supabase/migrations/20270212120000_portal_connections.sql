BEGIN;
-- Estado operacional: nenhum cookie, senha, token ou telefone é armazenado aqui.
CREATE TABLE public.portal_connections (
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  portal text NOT NULL CHECK (portal IN ('zap','imovelweb','cliqueimudei','chavesnamao')),
  status text NOT NULL CHECK (status IN ('unknown','connected','disconnected')),
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  last_read_at timestamptz,
  listings_count integer CHECK (listings_count >= 0),
  expires_at timestamptz,
  disconnected_at timestamptz,
  PRIMARY KEY (organization_id, portal)
);
CREATE TABLE public.portal_connection_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  portal text NOT NULL CHECK (portal IN ('zap','imovelweb','cliqueimudei','chavesnamao')),
  incident_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (organization_id, portal, incident_at)
);
CREATE TABLE public.portal_connection_alert_attempts (
  alert_id uuid NOT NULL REFERENCES public.portal_connection_alerts(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  status text NOT NULL CHECK (status IN ('claimed','accepted','rejected','unknown','skipped')),
  attempted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (alert_id,user_id)
);
ALTER TABLE public.portal_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_connection_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_connection_alert_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_connections, public.portal_connection_alerts, public.portal_connection_alert_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.portal_connections TO authenticated;
CREATE POLICY portal_connections_admin_read ON public.portal_connections FOR SELECT TO authenticated
  USING (organization_id = (SELECT public.current_org_id())
    AND (SELECT public.has_any_role((SELECT auth.uid()), ARRAY['admin','super_admin']::public.app_role[]))
    AND (SELECT public.owner_feedback_enabled()));
-- alertas internos e tentativas ficam invisíveis inclusive para usuários autenticados; apenas servidor/service_role.

CREATE FUNCTION public.portal_connection_report(_org uuid, _portal text, _status text,
  _checked_at timestamptz DEFAULT now(), _expires_at timestamptz DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _org IS NULL OR _portal IS NULL OR _status IS NULL OR _portal NOT IN ('zap','imovelweb','cliqueimudei','chavesnamao')
    OR _status NOT IN ('connected','disconnected') OR _checked_at IS NULL
    OR _checked_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'portal_connection_report: entrada inválida';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = _org) THEN
    RAISE EXCEPTION 'portal_connection_report: imobiliária inexistente';
  END IF;
  INSERT INTO public.portal_connections (organization_id,portal,status,last_checked_at,expires_at,disconnected_at)
  VALUES (_org,_portal,_status,_checked_at,CASE WHEN _status = 'connected' THEN _expires_at END,
          CASE WHEN _status = 'disconnected' THEN clock_timestamp() END)
  ON CONFLICT (organization_id,portal) DO UPDATE SET
    status=EXCLUDED.status,last_checked_at=EXCLUDED.last_checked_at,
    expires_at=CASE WHEN EXCLUDED.status='connected' THEN
      coalesce(EXCLUDED.expires_at,CASE WHEN public.portal_connections.expires_at > EXCLUDED.last_checked_at
        THEN public.portal_connections.expires_at END) ELSE NULL END,
    disconnected_at=CASE WHEN EXCLUDED.status='disconnected'
      THEN CASE WHEN public.portal_connections.status='disconnected'
        THEN public.portal_connections.disconnected_at ELSE clock_timestamp() END ELSE NULL END
  WHERE public.portal_connections.last_checked_at <= EXCLUDED.last_checked_at;
END $$;
REVOKE ALL ON FUNCTION public.portal_connection_report(uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_connection_report(uuid,text,text,timestamptz,timestamptz) TO service_role;

CREATE FUNCTION public.portal_connection_queue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'disconnected' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'disconnected') THEN
    INSERT INTO public.portal_connection_alerts (organization_id, portal, incident_at)
    VALUES (NEW.organization_id,NEW.portal,NEW.disconnected_at)
    ON CONFLICT (organization_id,portal,incident_at) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.portal_connection_queue() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER portal_connection_queue AFTER INSERT OR UPDATE ON public.portal_connections
  FOR EACH ROW EXECUTE FUNCTION public.portal_connection_queue();

-- Coleta existente atualiza a última leitura; falha de rede/proxy NÃO é sinônimo de login caído.
CREATE FUNCTION public.portal_connection_from_run() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- O status é acessório: qualquer erro aqui vira aviso e NUNCA impede a coleta de ser gravada.
  BEGIN
    IF NEW.portal NOT IN ('zap','imovelweb','cliqueimudei','chavesnamao') OR NEW.finished_at IS NULL THEN
      RETURN NEW;
    END IF;
    IF NEW.status IN ('ok','partial') AND NEW.listings_ok > 0 THEN
      PERFORM public.portal_connection_report(NEW.organization_id, NEW.portal, 'connected', NEW.finished_at, NULL);
      UPDATE public.portal_connections SET last_read_at=NEW.finished_at, listings_count=NEW.listings_ok
        WHERE organization_id=NEW.organization_id AND portal=NEW.portal
          AND (last_read_at IS NULL OR last_read_at <= NEW.finished_at);
    ELSIF NEW.status='failed' AND coalesce(NEW.message,'')
      ~* '(sessão.*caiu|login expirado|sessão não encontrada|sem sessão|sessão recusada|HTTP 401)' THEN
      PERFORM public.portal_connection_report(NEW.organization_id, NEW.portal, 'disconnected', NEW.finished_at, NULL);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'portal_connection_from_run ignorado: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.portal_connection_from_run() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER portal_connection_from_run AFTER INSERT OR UPDATE ON public.portal_collection_runs
  FOR EACH ROW EXECUTE FUNCTION public.portal_connection_from_run();

-- Histórico de leituras real, sem inventar que uma sessão antiga continua ativa.
INSERT INTO public.portal_connections (organization_id,portal,status,last_read_at,listings_count,last_checked_at)
SELECT DISTINCT ON (organization_id,portal) organization_id,portal,'unknown',finished_at,listings_ok,finished_at
FROM public.portal_collection_runs WHERE status IN ('ok','partial') AND listings_ok > 0
ORDER BY organization_id,portal,finished_at DESC
ON CONFLICT (organization_id,portal) DO NOTHING;
COMMIT;
