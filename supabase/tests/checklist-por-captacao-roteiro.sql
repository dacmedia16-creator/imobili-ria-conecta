-- MAX Tecnologia: montar o arquivo único ANTES de chamar psql (comando no PR).
-- Pré-aplicação, login já autorizado a assumir postgres e service_role, nunca sessão isenta.
-- Sem alterar status, vínculo, histórico ou cadastro. Após a montagem, DML como service_role.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL client_min_messages = warning;
DO $$ BEGIN
  IF session_user IN ('postgres','supabase_admin') OR (SELECT rolsuper FROM pg_roles WHERE rolname=session_user)
     OR to_regclass('public.exclusive_capture_checklist') IS NOT NULL THEN
    RAISE EXCEPTION 'Sessão isenta ou migration já aplicada';
  END IF;
END $$;
SET LOCAL ROLE postgres;
CREATE TEMP TABLE antes AS SELECT count(*) n, md5(string_agg(to_jsonb(d)::text,';' ORDER BY id)) fp
  FROM public.owner_feedback_action_done d;
SELECT 'antes='||n FROM antes;
-- INSERIR_DDL_F1B
-- Somente na tabela recém-criada, invisível a outras sessões: simular a linha que já
-- existiria antes de uma aprovação. Não desligar gatilho nem mudar o estado da captação.
INSERT INTO public.exclusive_capture_checklist(organization_id,capture_id,action_id,done_by)
  SELECT c.organization_id,c.id,a.id,c.captor_id FROM public.exclusive_captures c
  JOIN public.owner_feedback_actions a ON a.organization_id=c.organization_id
  WHERE c.status='aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL AND c.captor_id IS NOT NULL
    AND a.list='checklist' AND a.active ORDER BY c.id,a.id LIMIT 1 FOR SHARE OF c,a;
-- INSERIR_TRAVAS_E_RPCS_F1B
DO $$ BEGIN
  IF to_regclass('public.exclusive_capture_checklist') IS NULL THEN RAISE EXCEPTION 'Falta o corpo da migration'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  _r record; _a record; _id uuid; _n int; _bloqueios int := 0;
BEGIN
  -- Mesma imobiliária e ação. Rascunho salvo sem código e aprovada, ambos sem descarte.
  SELECT c.id, c.organization_id, c.captor_id, a.id AS action_id INTO STRICT _r
  FROM public.exclusive_captures c JOIN public.owner_feedback_actions a ON a.organization_id=c.organization_id
  WHERE c.status='rascunho' AND c.archived_at IS NULL AND c.discarded_at IS NULL AND c.captor_id IS NOT NULL
    AND NOT EXISTS (SELECT FROM public.exclusive_listing_links l WHERE l.capture_id=c.id)
    AND a.list='checklist' AND a.active
    AND EXISTS (SELECT FROM public.exclusive_captures x WHERE x.organization_id=c.organization_id
                AND x.status='aprovada' AND x.discarded_at IS NULL AND x.archived_at IS NULL)
  ORDER BY c.id,a.id LIMIT 1 FOR SHARE OF c,a;
  SELECT id INTO STRICT _a FROM public.exclusive_captures WHERE organization_id=_r.organization_id
    AND status='aprovada' AND archived_at IS NULL AND discarded_at IS NULL ORDER BY id LIMIT 1 FOR SHARE;
  INSERT INTO public.exclusive_capture_checklist(organization_id,capture_id,action_id,done_by)
  VALUES (_r.organization_id,_r.id,_r.action_id,_r.captor_id) RETURNING id INTO STRICT _id;
  BEGIN
    INSERT INTO public.exclusive_capture_checklist(organization_id,capture_id,action_id,done_by)
    VALUES (_r.organization_id,_a.id,_r.action_id,_r.captor_id);
    RAISE EXCEPTION 'Inserção deveria falhar';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'Checklist travado: captação ativa' THEN RAISE; END IF;
    _bloqueios := _bloqueios+1;
  END;
  BEGIN
    UPDATE public.exclusive_capture_checklist SET capture_id=_a.id WHERE id=_id;
    RAISE EXCEPTION 'Atualização deveria falhar';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'Checklist travado: captação ativa' THEN RAISE; END IF;
    _bloqueios := _bloqueios+1;
  END;
  DELETE FROM public.exclusive_capture_checklist WHERE id=_id AND capture_id=_r.id;
  GET DIAGNOSTICS _n=ROW_COUNT;
  IF _n<>1 OR _bloqueios<>2 THEN RAISE EXCEPTION 'Contagem inesperada'; END IF;
END $$;
DO $$ DECLARE _alvo uuid; BEGIN
  SELECT id INTO STRICT _alvo FROM public.exclusive_capture_checklist;
  BEGIN
    DELETE FROM public.exclusive_capture_checklist WHERE id=_alvo;
    RAISE EXCEPTION 'Exclusão deveria falhar';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'Checklist travado: captação ativa' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.exclusive_capture_checklist)<>1 THEN RAISE EXCEPTION 'Contagem inesperada'; END IF;
END $$;
SET LOCAL ROLE postgres;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM antes WHERE (n,fp)=(SELECT count(*),md5(string_agg(to_jsonb(d)::text,';' ORDER BY id))
      FROM public.owner_feedback_action_done d)) THEN RAISE EXCEPTION 'Legado divergente'; END IF;
END $$;
SELECT 'rascunho_inseridas=1 rascunho_apagadas=1 aprovada_bloqueios=3';
SELECT 'depois='||count(*) FROM public.owner_feedback_action_done;
ROLLBACK;
