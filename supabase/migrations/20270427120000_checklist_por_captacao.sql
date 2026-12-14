-- F1b · t_7e6e50da. Não altera a F1 nem transfere dados do Feedback.
-- Reversão: supabase/rollback/20270427120000_checklist_por_captacao.sql (só se vazia).
BEGIN;

CREATE TABLE public.exclusive_capture_checklist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  capture_id uuid NOT NULL,
  action_id uuid NOT NULL REFERENCES public.owner_feedback_actions(id) ON DELETE CASCADE,
  done_by uuid NOT NULL REFERENCES public.profiles(id),
  done_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (capture_id, action_id), -- também indexa a busca por capture_id
  FOREIGN KEY (capture_id, organization_id) REFERENCES public.exclusive_captures(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX exclusive_capture_checklist_action_idx ON public.exclusive_capture_checklist(action_id);
CREATE INDEX exclusive_capture_checklist_author_idx ON public.exclusive_capture_checklist(done_by);
ALTER TABLE public.exclusive_capture_checklist ENABLE ROW LEVEL SECURITY;
-- Cliente só pelas duas RPCs. Nem o serviço precisa de TRUNCATE.
REVOKE ALL ON public.exclusive_capture_checklist FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exclusive_capture_checklist TO service_role;

-- Verifica origem e destino do UPDATE. FOR SHARE também espera uma aprovação concorrente.
-- Na cascata da captação o pai já não existe; na cascata da ação, o pai ainda é conferido.
CREATE FUNCTION public.exclusive_capture_checklist_trava() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _antes uuid;
  _depois uuid;
  _travado boolean;
BEGIN
  IF session_user NOT IN ('postgres','supabase_admin') THEN
    IF TG_OP <> 'INSERT' THEN _antes := OLD.capture_id; END IF;
    IF TG_OP <> 'DELETE' THEN _depois := NEW.capture_id; END IF;
    FOR _travado IN
      SELECT c.status = 'aprovada' OR c.archived_at IS NOT NULL
      FROM public.exclusive_captures c WHERE c.id IN (_antes, _depois) ORDER BY c.id FOR SHARE
    LOOP
      IF _travado THEN
        RAISE EXCEPTION 'Checklist travado: captação ativa' USING ERRCODE = '42501';
      END IF;
    END LOOP;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.exclusive_capture_checklist_trava() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER exclusive_capture_checklist_trava BEFORE INSERT OR UPDATE OR DELETE
  ON public.exclusive_capture_checklist FOR EACH ROW EXECUTE FUNCTION public.exclusive_capture_checklist_trava();

-- Não permitir que uma reclassificação no catálogo oculte uma marcação travada.
-- Desativar a ação é permitido: a leitura mantém os itens inativos já marcados.
CREATE FUNCTION public.exclusive_capture_checklist_catalogo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _travado boolean;
BEGIN
  IF session_user NOT IN ('postgres','supabase_admin')
     AND (TG_OP = 'DELETE' OR NEW.list IS DISTINCT FROM OLD.list OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
    FOR _travado IN
      SELECT c.status = 'aprovada' OR c.archived_at IS NOT NULL
      FROM public.exclusive_capture_checklist d JOIN public.exclusive_captures c ON c.id = d.capture_id
      WHERE d.action_id = OLD.id ORDER BY c.id FOR SHARE OF c
    LOOP
      IF _travado THEN
        RAISE EXCEPTION 'Checklist travado: captação ativa' USING ERRCODE = '42501';
      END IF;
    END LOOP;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.exclusive_capture_checklist_catalogo() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER exclusive_capture_checklist_catalogo BEFORE DELETE OR UPDATE OF list, organization_id
  ON public.owner_feedback_actions FOR EACH ROW EXECUTE FUNCTION public.exclusive_capture_checklist_catalogo();

CREATE FUNCTION public.captacao_checklist(_capture uuid)
RETURNS TABLE(action_id uuid, label text, sort_order int, done_at timestamptz, origem text, listing_code text, travado boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _inicio timestamptz := clock_timestamp();
  _org uuid := public.current_org_id();
  _log jsonb := jsonb_build_object('operacao','captacao_checklist','requisicao',gen_random_uuid(),'organizacao',_org);
BEGIN
  RAISE LOG '%', _log || jsonb_build_object('resultado','inicio','ms',0);
  IF public.exclusive_can_view(_capture, auth.uid()) THEN
    RETURN QUERY
    -- Mesmo resolvedor de owner_feedback_historico, sem a dependência do módulo Feedback.
    WITH chaves AS MATERIALIZED (
      SELECT DISTINCT l.code_key FROM public.exclusive_listing_links l
      WHERE l.capture_id = _capture AND l.organization_id = _org
        AND public.owner_feedback_captura(_org, l.listing_code) = _capture
    ), marcas AS (
      SELECT d.action_id, d.done_at, 'captacao'::text AS origem, NULL::text AS listing_code
      FROM public.exclusive_capture_checklist d WHERE d.capture_id = _capture AND d.organization_id = _org
      UNION ALL
      SELECT d.action_id, d.done_at, 'codigo', d.listing_code
      FROM public.owner_feedback_action_done d JOIN chaves k ON k.code_key = public.portal_code_key(d.listing_code)
      WHERE d.organization_id = _org
    ), primeira AS (
      SELECT DISTINCT ON (m.action_id) m.* FROM marcas m
      ORDER BY m.action_id, m.done_at, m.origem, m.listing_code
    )
    SELECT a.id, a.label, a.sort, p.done_at, p.origem, p.listing_code,
           c.status = 'aprovada' OR c.archived_at IS NOT NULL
    FROM public.exclusive_captures c JOIN public.owner_feedback_actions a ON a.organization_id = c.organization_id
    LEFT JOIN primeira p ON p.action_id = a.id
    WHERE c.id = _capture AND c.organization_id = _org AND c.discarded_at IS NULL
      AND a.list = 'checklist' AND (a.active OR p.action_id IS NOT NULL)
    ORDER BY a.sort, a.label, a.id;
  END IF;
  RAISE LOG '%', _log || jsonb_build_object('resultado','ok','codigo','00000','ms',extract(epoch FROM clock_timestamp()-_inicio)*1000);
EXCEPTION WHEN OTHERS THEN
  RAISE LOG '%', _log || jsonb_build_object('resultado','erro','codigo',SQLSTATE,'ms',extract(epoch FROM clock_timestamp()-_inicio)*1000);
  RAISE;
END $$;
REVOKE ALL ON FUNCTION public.captacao_checklist(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.captacao_checklist(uuid) TO authenticated;

CREATE FUNCTION public.captacao_checklist_marcar(_capture uuid, _action uuid, _feito boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _inicio timestamptz := clock_timestamp();
  _org uuid := public.current_org_id();
  _log jsonb := jsonb_build_object('operacao','captacao_checklist_marcar','requisicao',gen_random_uuid(),'organizacao',_org);
  _ator uuid := auth.uid();
  _travado boolean;
  _rotulo text;
  _mudou boolean;
BEGIN
  RAISE LOG '%', _log || jsonb_build_object('resultado','inicio','ms',0);
  -- Mesma linha da aprovação e de exclusive_listing_link. Revalidar depois de obter o lock.
  SELECT c.status = 'aprovada' OR c.archived_at IS NOT NULL INTO _travado
  FROM public.exclusive_captures c WHERE c.id = _capture AND c.organization_id = _org FOR UPDATE;
  IF NOT FOUND OR public.exclusive_can_view(_capture, _ator) IS NOT TRUE THEN
    RAISE EXCEPTION 'Ação não permitida' USING ERRCODE = '42501';
  END IF;
  IF _travado THEN
    RAISE EXCEPTION 'Checklist travado: captação ativa' USING ERRCODE = '42501';
  END IF;
  SELECT a.label INTO _rotulo FROM public.owner_feedback_actions a
  WHERE a.id = _action AND a.organization_id = _org AND a.list = 'checklist' FOR SHARE;
  IF NOT FOUND OR _feito IS NULL THEN
    RAISE EXCEPTION 'Ação inválida' USING ERRCODE = '22023';
  END IF;

  IF _feito THEN
    INSERT INTO public.exclusive_capture_checklist(organization_id, capture_id, action_id, done_by)
    VALUES (_org, _capture, _action, _ator) ON CONFLICT (capture_id, action_id) DO NOTHING;
    _mudou := FOUND;
  ELSE
    DELETE FROM public.exclusive_capture_checklist WHERE capture_id = _capture AND action_id = _action;
    _mudou := FOUND;
    -- C-4: somente a desmarcação explícita em captação editável alcança o legado.
    -- Não basta ter tido um link: a chave precisa continuar pertencendo à mesma captação.
    DELETE FROM public.owner_feedback_action_done d
    WHERE d.organization_id = _org AND d.action_id = _action AND public.portal_code_key(d.listing_code) IN (
      SELECT l.code_key FROM public.exclusive_listing_links l
      WHERE l.capture_id = _capture AND l.organization_id = _org
        AND public.owner_feedback_captura(_org, l.listing_code) = _capture
    );
    _mudou := _mudou OR FOUND;
  END IF;
  IF _mudou THEN
    INSERT INTO public.exclusive_history(organization_id, capture_id, actor_id, action, detail)
    VALUES (_org, _capture, _ator, CASE WHEN _feito THEN 'checklist_marcado' ELSE 'checklist_desmarcado' END, _rotulo);
  END IF;
  RAISE LOG '%', _log || jsonb_build_object('resultado','ok','codigo','00000','ms',extract(epoch FROM clock_timestamp()-_inicio)*1000);
EXCEPTION WHEN OTHERS THEN
  RAISE LOG '%', _log || jsonb_build_object('resultado','erro','codigo',SQLSTATE,'ms',extract(epoch FROM clock_timestamp()-_inicio)*1000);
  RAISE;
END $$;
REVOKE ALL ON FUNCTION public.captacao_checklist_marcar(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.captacao_checklist_marcar(uuid, uuid, boolean) TO authenticated;

COMMIT;
