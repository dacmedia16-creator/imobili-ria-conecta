-- t_9e3e573d (SPEC t_10b53014 §3 D-1..D-4, §6 F1; aprovada por Denis 13/12): o "Checklist do corretor" fica
-- somente leitura quando a captação ligada ao código está ATIVA.
--   * Ativa (D-1) = exclusive_captures.status = 'aprovada' AND discarded_at IS NULL (arquivada aprovada também trava).
--     rascunho / devolvida / enviada / em_assinatura seguem editáveis.
--   * Ligação captação <-> código (D-2), SEM coluna nova: public.owner_feedback_captura(org, código) (link 'ativo' ou
--     código antigo 'encerrado' "Trocado por …") OU link 'aguardando_gestor' da captação com a mesma code_key.
--   * Trava por gatilho (D-3): BEFORE INSERT OR UPDATE OR DELETE em owner_feedback_action_done. Só ações do catálogo
--     com list = 'checklist'; Plano de Marketing nunca é afetado. Vale para todos os papéis, inclusive admin e
--     service_role. Única exceção: session_user IN ('postgres','supabase_admin') (manutenção direta no banco; NÃO
--     usa GUC). Efeito colateral documentado (D-3): apagar do catálogo uma ação de checklist com marcação em captação
--     ativa falha — usar active = false. Como na cascata o pai já sumiu, essa conferência fica num 2º gatilho, no
--     catálogo (owner_feedback_actions_trava), que roda ANTES de a ação perder a classificação.
--   * Erro: SQLSTATE 42501, mensagem fixa 'Checklist travado: captação ativa' (a tela troca por texto próprio).
--   * Nenhum dado é apagado ou migrado (P4) e nenhuma função existente é recriada. Só cria 3 funções e 2 gatilhos.
-- Rollback: supabase/rollback/20270424120000_checklist_trava_captacao_ativa.sql
BEGIN;

-- Captação ATIVA ligada a este código nesta imobiliária? (uso interno do gatilho; sem EXECUTE para clientes)
-- owner_feedback_captura fica numa subconsulta escalar: é calculada uma vez por chamada, não por captação.
CREATE OR REPLACE FUNCTION public.owner_feedback_checklist_travado(_org uuid, _code text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.exclusive_captures c
     WHERE c.organization_id = _org
       AND c.status = 'aprovada'
       AND c.discarded_at IS NULL
       AND (c.id = (SELECT public.owner_feedback_captura(_org, _code))
            OR EXISTS (SELECT 1 FROM public.exclusive_listing_links l
                        WHERE l.organization_id = _org
                          AND l.capture_id = c.id
                          AND l.status = 'aguardando_gestor'
                          AND l.code_key = public.portal_code_key(_code))))
$$;
REVOKE ALL ON FUNCTION public.owner_feedback_checklist_travado(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.owner_feedback_done_trava() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  -- Manutenção direta no banco (migration/suporte). Nunca por configuração de sessão.
  IF session_user IN ('postgres', 'supabase_admin') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  -- Linha que sai (UPDATE/DELETE) e linha que entra (INSERT/UPDATE): as duas precisam estar livres.
  IF TG_OP IN ('UPDATE', 'DELETE')
     AND EXISTS (SELECT 1 FROM public.owner_feedback_actions a WHERE a.id = OLD.action_id AND a.list = 'checklist')
     AND public.owner_feedback_checklist_travado(OLD.organization_id, OLD.listing_code) THEN
    RAISE EXCEPTION 'Checklist travado: captação ativa' USING ERRCODE = '42501';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE')
     AND EXISTS (SELECT 1 FROM public.owner_feedback_actions a WHERE a.id = NEW.action_id AND a.list = 'checklist')
     AND public.owner_feedback_checklist_travado(NEW.organization_id, NEW.listing_code) THEN
    RAISE EXCEPTION 'Checklist travado: captação ativa' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.owner_feedback_done_trava() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS owner_feedback_done_trava ON public.owner_feedback_action_done;
CREATE TRIGGER owner_feedback_done_trava BEFORE INSERT OR UPDATE OR DELETE
  ON public.owner_feedback_action_done FOR EACH ROW EXECUTE FUNCTION public.owner_feedback_done_trava();

-- Catálogo (devolução 1 do revisor): no ON DELETE CASCADE o gatilho acima roda com a ação JÁ apagada, então não
-- consegue saber que era de checklist e a marcação de captação ativa sumiria. Por isso a ação de checklist é
-- conferida ANTES, no próprio catálogo: apagar a ação ou tirar dela a classificação (list deixa de ser 'checklist'
-- ou troca de imobiliária) falha com o mesmo erro se houver marcação dela em código travado. Desativar
-- (active = false), renomear e mexer em ação de marketing seguem livres. Mesma exceção de manutenção.
CREATE OR REPLACE FUNCTION public.owner_feedback_actions_trava() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF session_user IN ('postgres', 'supabase_admin') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF OLD.list = 'checklist'
     AND (TG_OP = 'DELETE' OR NEW.list IS DISTINCT FROM OLD.list OR NEW.organization_id IS DISTINCT FROM OLD.organization_id)
     AND EXISTS (SELECT 1 FROM public.owner_feedback_action_done d
                  WHERE d.action_id = OLD.id
                    AND public.owner_feedback_checklist_travado(d.organization_id, d.listing_code)) THEN
    RAISE EXCEPTION 'Checklist travado: captação ativa' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.owner_feedback_actions_trava() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS owner_feedback_actions_trava ON public.owner_feedback_actions;
CREATE TRIGGER owner_feedback_actions_trava BEFORE DELETE OR UPDATE OF list, organization_id
  ON public.owner_feedback_actions FOR EACH ROW EXECUTE FUNCTION public.owner_feedback_actions_trava();

COMMIT;
