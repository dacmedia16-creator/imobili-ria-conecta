-- A1-06 (t_755ad74c / spec t_9307a9e8 / programador t_43350e16): BLINDAGEM do relatório de ocorrências
-- concluídas: filtro EXPLÍCITO pela imobiliária atual de quem chama (public.current_org_id()).
-- Contexto (prova em produção, 05/12/2026, BEGIN…ROLLBACK): hoje NÃO há vazamento, porque o dono
-- mt_1b_definer herda authenticated (INHERIT TRUE) e a RLS RESTRICTIVE org_isolation filtra por org.
-- Essa proteção é implícita (S1): se a herança ou a org_isolation forem removidas, o corpo antigo vaza.
-- Com o filtro na função, o relatório continua restrito mesmo sem a org_isolation.
--
-- Base: corpo VIGENTE em produção (pg_get_functiondef em 05/12/2026), não os arquivos antigos do repo
-- (a função foi reescrita dinamicamente em 20261002000002). Só a relatorio_ocorrencias_concluidas() muda:
-- a imprimir_ocorrencias_concluidas(uuid[]) já filtra por organização em produção (spec D2) e fica intacta.
--
-- Regras (decisões de Denis em 05/12/2026, opção A):
--  * Os 8 papéis da lista (corretor, gestor, team_leader, financeiro, admin, super_admin, juridico,
--    lancamento) veem só a própria imobiliária. super_admin ("Administrador principal" da imobiliária)
--    também fica restrito.
--  * Administrador da plataforma (platform_admins) vê qualquer imobiliária pelo modo plataforma
--    (mt.ctx_pc), uma de cada vez: current_org_id() devolve a org do contexto validado. Sem visão global.
--  * Sem organização atual (current_org_id() NULL): erro 42501 (falha fechada), mesma mensagem.
--  * Lista de papéis, formato do JSON, ordenação, STABLE SECURITY DEFINER, search_path '' e dono/ACL
--    inalterados. CREATE OR REPLACE (sem DROP) preserva dono (mt_1b_definer) e GRANTs (authenticated).
--  * Policy mt_1b_definer_access intocada (spec D1): o filtro na função é a proteção.
--  * Pessoas (spec D5): perfil da org OU membro ativo da org (multiunidade); papel só conta se for da org.
-- Reversão: docs/sql/rollback/20261205200000_a1_06_relatorio_ocorrencias_org_scope.rollback.sql

CREATE OR REPLACE FUNCTION public.relatorio_ocorrencias_concluidas()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller_id uuid := auth.uid();
  caller_org uuid := public.current_org_id();
  resultado jsonb;
BEGIN
  -- Ativo: is_active_user (dona postgres, sem RLS) em vez de ler profiles aqui. Lendo profiles sob a RLS
  -- herdada de authenticated, o administrador da plataforma em contexto de OUTRA imobiliária não enxerga o
  -- próprio perfil (org de origem) e recebia 42501; no modo normal a regra é a mesma (perfil ativo + vínculo).
  IF caller_id IS NULL OR caller_org IS NULL
    OR NOT coalesce(public.is_active_user(caller_id), false)
    OR NOT public.has_any_role(caller_id, ARRAY['corretor','gestor','team_leader','financeiro','admin','super_admin','juridico','lancamento']::public.app_role[])
  THEN
    RAISE EXCEPTION 'Acesso não autorizado ao relatório de ocorrências concluídas'
      USING ERRCODE = '42501';
  END IF;

  WITH concluidas AS MATERIALIZED (
    SELECT
      o.id,
      o.sale_id,
      CASE WHEN o.valor_comissao IS NULL THEN NULL
        ELSE GREATEST(o.valor_comissao - COALESCE(px.valor, 0), 0)
      END AS valor_comissao,
      COALESCE(
        CASE WHEN s.modalidade::text = 'lancamento' THEN s.data_assinatura END,
        (SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date
           FROM public.sale_status_history h
          WHERE h.sale_id = o.sale_id AND h.para::text = 'contrato_assinado'
            AND h.organization_id = caller_org),
        o.data_assinatura
      ) AS data_assinatura
    FROM public.occurrences o
    JOIN public.sales s ON s.id = o.sale_id AND s.organization_id = caller_org
    LEFT JOIN LATERAL (
      SELECT
        COALESCE((SELECT sum(COALESCE(op.valor, 0)) FROM public.occurrence_partners op
                   WHERE op.occurrence_id = o.id AND op.organization_id = caller_org), 0)
        + COALESCE((SELECT sum(COALESCE(oc.valor, 0)) FROM public.occurrence_commissions oc
                     WHERE oc.occurrence_id = o.id AND oc.sem_cadastro_confirmado
                       AND oc.organization_id = caller_org), 0) AS valor
    ) px ON true
    WHERE o.status = 'concluida'
      AND o.organization_id = caller_org
      AND s.status::text NOT IN ('cancelada', 'arquivada')
  ), participantes AS MATERIALIZED (
    -- Uma ocorrência pode citar corretores diferentes do responsável pela venda.
    -- DISTINCT por ocorrência/pessoa evita duplicar o mesmo filtro quando a pessoa
    -- recebe por mais de um papel ou lado da operação.
    SELECT oc.occurrence_id, oc.user_id, max(oc.nome) AS nome
    FROM public.occurrence_commissions oc
    WHERE oc.user_id IS NOT NULL
      AND oc.organization_id = caller_org
      AND EXISTS (SELECT 1 FROM concluidas o WHERE o.id = oc.occurrence_id)
    GROUP BY oc.occurrence_id, oc.user_id
  ), vendas AS MATERIALIZED (
    SELECT s.id, s.codigo_interno, s.imovel_id, s.corretor_id
    FROM public.sales s
    WHERE s.organization_id = caller_org
      AND EXISTS (SELECT 1 FROM concluidas o WHERE o.sale_id = s.id)
  ), pessoas AS (
    SELECT p.id, p.nome
    FROM public.profiles p
    WHERE (
      p.organization_id = caller_org
      -- membro ativo da org atual (multiunidade). mt_in_ctx_org é dona postgres: lê organization_members
      -- sem a RLS herdada (que só mostra o próprio vínculo) e usa o cache por requisição.
      OR coalesce(public.mt_in_ctx_org(p.id), false)
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = p.id
          AND ur.organization_id = caller_org
          AND ur.role = ANY (ARRAY[
            'corretor', 'gestor', 'team_leader', 'lancamento'
          ]::public.app_role[])
      )
      OR EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.membro_id = p.id AND tm.organization_id = caller_org)
      OR EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = p.id AND t.organization_id = caller_org)
      OR EXISTS (SELECT 1 FROM public.team_co_leaders cl WHERE cl.user_id = p.id AND cl.organization_id = caller_org)
      OR EXISTS (SELECT 1 FROM vendas s WHERE s.corretor_id = p.id)
      OR EXISTS (SELECT 1 FROM participantes pc WHERE pc.user_id = p.id)
    )
  ), equipes AS (
    SELECT t.id, t.nome, t.parent_team_id, t.lider_id FROM public.teams t
    WHERE t.organization_id = caller_org
  ), membros AS (
    SELECT DISTINCT tm.membro_id, tm.team_id FROM public.team_members tm
    WHERE tm.organization_id = caller_org
  ), auxiliares AS (
    SELECT DISTINCT cl.user_id, cl.team_id FROM public.team_co_leaders cl
    WHERE cl.organization_id = caller_org
  )
  SELECT pg_catalog.jsonb_build_object(
    'occs', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o) ORDER BY o.id) FROM concluidas o), '[]'::jsonb),
    'sales', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) ORDER BY s.id) FROM vendas s), '[]'::jsonb),
    'participants', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(pc) ORDER BY pc.occurrence_id, pc.user_id) FROM participantes pc), '[]'::jsonb),
    'profiles', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) ORDER BY p.id) FROM pessoas p), '[]'::jsonb),
    'teams', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY t.id) FROM equipes t), '[]'::jsonb),
    'members', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(tm) ORDER BY tm.membro_id, tm.team_id) FROM membros tm), '[]'::jsonb),
    'coLeaders', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(cl) ORDER BY cl.user_id, cl.team_id) FROM auxiliares cl), '[]'::jsonb)
  ) INTO resultado;

  RETURN resultado;
END;
$function$;

-- Defesa: CREATE OR REPLACE já preserva dono e ACL; reafirma que anon/PUBLIC não executam.
REVOKE ALL ON FUNCTION public.relatorio_ocorrencias_concluidas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relatorio_ocorrencias_concluidas() TO authenticated;
