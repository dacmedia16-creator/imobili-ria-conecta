-- MAX Tecnologia, pré-aplicação. Usar conexão autorizada já existente, não isenta, com
-- permissão para SET ROLE postgres e service_role. Não criar login nem conceder privilégios.
-- psql -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -f supabase/tests/checklist_trava_roteiro_producao.sql
-- Só aceitar rc 0, os três 42501, os dois n=1 e contagens iguais. Conferir em outra conexão
-- a contagem de marcações e a ausência dos dois gatilhos. Falta de alvo ou permissão = parar.
-- O rascunho pode não ter anúncio: nesse caso usa um vínculo sintético exclusivo da transação,
-- desfeito junto com a marcação. Nunca altera o status de uma captação nem apaga vínculo real.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
SET LOCAL client_min_messages = warning;
DO $$ BEGIN
  IF session_user IN ('postgres','supabase_admin') OR (SELECT rolsuper FROM pg_roles WHERE rolname=session_user) THEN
    RAISE EXCEPTION 'sessão isenta';
  END IF;
END $$;
SET LOCAL ROLE postgres;
-- >>> CORPO DA MIGRATION 20270424120000 >>>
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

-- <<< FIM DO CORPO DA MIGRATION <<<

-- O papel corrente pode mudar; o login real NÃO muda. Sem SQL dinâmico com valores reais.
CREATE TEMP TABLE resultado(n_antes bigint, n_depois bigint, inseriu int, apagou int, vinculo_temporario int);
DO $$
DECLARE
  ativa record; livre record; nova uuid; inseriu int; apagou int; temporario int := 0;
  n0 bigint; n1 bigint; h0 text; h1 text; links0 bigint;
BEGIN
  IF (SELECT count(*) FROM pg_trigger WHERE (tgrelid, tgname) IN
         (('public.owner_feedback_action_done'::regclass,'owner_feedback_done_trava'),
          ('public.owner_feedback_actions'::regclass,'owner_feedback_actions_trava')) AND tgenabled='O') <> 2
     OR (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
         AND proname IN ('owner_feedback_checklist_travado','owner_feedback_done_trava','owner_feedback_actions_trava')
         AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE')) <> 3 THEN
    RAISE EXCEPTION 'instalação inválida';
  END IF;
  SELECT count(*), md5(string_agg(to_jsonb(d)::text, ',' ORDER BY id)) INTO n0,h0 FROM public.owner_feedback_action_done d;
  SELECT count(*) INTO links0 FROM public.exclusive_listing_links;
  -- Oráculo independente da função nova: aprovada com marcação e outra ação disponível.
  SELECT d.id,d.organization_id,d.listing_code,a.id AS acao INTO STRICT ativa
    FROM public.owner_feedback_action_done d
    JOIN public.owner_feedback_actions k ON k.id=d.action_id AND k.organization_id=d.organization_id AND k.list='checklist'
    JOIN public.exclusive_captures c ON c.organization_id=d.organization_id
     AND c.id=public.owner_feedback_captura(d.organization_id,d.listing_code)
    JOIN public.owner_feedback_actions a ON a.organization_id=d.organization_id AND a.list='checklist' AND a.active
   WHERE c.status='aprovada' AND c.discarded_at IS NULL
     AND NOT EXISTS (SELECT FROM public.owner_feedback_action_done x WHERE x.organization_id=d.organization_id
                      AND x.listing_code=d.listing_code AND x.action_id=a.id)
   LIMIT 1;
  BEGIN
    -- Só o rascunho é controle positivo. Código sem captação não serve.
    SELECT c.id,c.organization_id,c.captor_id,l.listing_code,a.id AS acao INTO STRICT livre
      FROM public.exclusive_captures c
      JOIN public.owner_feedback_actions a ON a.organization_id=c.organization_id AND a.list='checklist' AND a.active
      LEFT JOIN public.exclusive_listing_links l ON l.capture_id=c.id AND l.organization_id=c.organization_id
       AND l.status IN ('ativo','aguardando_gestor')
     WHERE c.status='rascunho' AND c.discarded_at IS NULL AND c.captor_id IS NOT NULL
       AND (l.status IS NULL OR l.status='ativo')
       AND NOT EXISTS (SELECT FROM public.owner_feedback_action_done d WHERE d.organization_id=c.organization_id
                        AND d.listing_code=l.listing_code AND d.action_id=a.id)
     ORDER BY l.listing_code IS NULL LIMIT 1 FOR SHARE OF c;
    IF livre.listing_code IS NULL THEN
      livre.listing_code := 'ensaio-' || gen_random_uuid()::text;
      INSERT INTO public.exclusive_listing_links(organization_id,capture_id,listing_code,status,linked_by)
        VALUES(livre.organization_id,livre.id,livre.listing_code,'ativo',livre.captor_id);
      temporario := 1;
    END IF;
    IF public.owner_feedback_captura(livre.organization_id,livre.listing_code) IS DISTINCT FROM livre.id THEN
      RAISE EXCEPTION 'vínculo ausente';
    END IF;
    -- Papel que instalou a trava, sem filtro da RLS e com login não isento (§6).
    BEGIN
      UPDATE public.owner_feedback_action_done SET done_at=done_at WHERE id=ativa.id;
      RAISE EXCEPTION 'atualização não bloqueada';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'Checklist travado: captação ativa' THEN RAISE EXCEPTION 'erro diferente da trava'; END IF;
    END;
    SET LOCAL ROLE service_role;
    IF current_user <> 'service_role' OR session_user IN ('postgres','supabase_admin') THEN
      RAISE EXCEPTION 'sessão incorreta';
    END IF;
    BEGIN
      INSERT INTO public.owner_feedback_action_done(organization_id,listing_code,action_id,done_by)
        VALUES(ativa.organization_id,ativa.listing_code,ativa.acao,NULL);
      RAISE EXCEPTION 'inserção não bloqueada';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'Checklist travado: captação ativa' THEN RAISE EXCEPTION 'erro diferente da trava'; END IF;
    END;
    BEGIN
      DELETE FROM public.owner_feedback_action_done WHERE id=ativa.id;
      RAISE EXCEPTION 'remoção não bloqueada';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'Checklist travado: captação ativa' THEN RAISE EXCEPTION 'erro diferente da trava'; END IF;
    END;
    INSERT INTO public.owner_feedback_action_done(organization_id,listing_code,action_id,done_by)
      VALUES(livre.organization_id,livre.listing_code,livre.acao,NULL) RETURNING id INTO nova;
    GET DIAGNOSTICS inseriu = ROW_COUNT;
    DELETE FROM public.owner_feedback_action_done WHERE id=nova;
    GET DIAGNOSTICS apagou = ROW_COUNT;
    IF inseriu <> 1 OR apagou <> 1 THEN RAISE EXCEPTION 'contagem inesperada'; END IF;
    RAISE EXCEPTION 'desfazer a prova' USING ERRCODE='P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    IF SQLERRM <> 'desfazer a prova' OR inseriu IS DISTINCT FROM 1 OR apagou IS DISTINCT FROM 1 THEN RAISE; END IF;
  END;
  SELECT count(*), md5(string_agg(to_jsonb(d)::text, ',' ORDER BY id)) INTO n1,h1 FROM public.owner_feedback_action_done d;
  IF n0 <> n1 OR h0 IS DISTINCT FROM h1 OR links0 <> (SELECT count(*) FROM public.exclusive_listing_links) THEN
    RAISE EXCEPTION 'integridade';
  END IF;
  INSERT INTO resultado VALUES(n0,n1,inseriu,apagou,temporario);
END $$;
SELECT 'roteiro ativa_inserir=42501 ativa_apagar=42501 ativa_atualizar=42501 rascunho_inserir=' || inseriu || ' rascunho_apagar=' || apagou
    || ' antes=' || n_antes || ' depois=' || n_depois || ' vinculo_temporario=' || vinculo_temporario FROM resultado;
ROLLBACK;
