-- PR4b da SPEC t_9394be96 (item 6 / seção 6, ADR 5), cartão t_0d0024f6. Aprovado por Denis em 05/12/2026
-- ("Aprovado tudo"; pergunta 10 confirmada).
-- Visitas COMPROVADAS (Visita Prova) × DECLARADAS (diário): duas fontes lado a lado, NUNCA somadas.
--   visitas_resumo_periodo(_de, _ate) devolve exatamente
--     {comprovadas:{total_fichas, completas, parciais}, declaradas:{v1, v2, visita_comprador}}
--   SEM campo de total geral (o contrato não deixa ninguém somar por engano).
--   Comprovadas: public.visita_visitas da imobiliária atual, dia de data_visita em America/Sao_Paulo dentro do
--     período, SÓ fichas ligadas a captação (capture_id de uma captação da MESMA imobiliária);
--     completas = situacao 'completo'; parciais = situacao 'finalizado_parcial'; total_fichas = todas as fichas.
--   Declaradas: public.carreira_diario da imobiliária atual, coluna "dia" dentro do período, soma de quantidade
--     por tipo v1, v2 e visita_comprador (o tipo antigo 'visita' fica de fora, como na meta).
-- Quem pode (matriz SPEC 9.1): admin, super_admin e financeiro = imobiliária; gestor e team_leader = só a equipe
--   que lideram (líder, colíder ou líder da equipe-mãe: leads_team_or_parent), contando membros e o próprio líder;
--   a pessoa da visita é broker_id (comprovada) e user_id (declarada). Corretor, só-Locação, só-fotógrafo, anon e
--   quem não tem imobiliária atual recebem erro 42501.
-- SECURITY DEFINER (lê visita_visitas, que não tem política de leitura): o filtro de organização e de equipe está
--   NA FUNÇÃO, não na RLS. Demais atributos iguais aos de resumo_desempenho_periodo em produção: STABLE,
--   search_path 'public', dono postgres, EXECUTE para authenticated, service_role e mt_1b_definer (sem anon).
-- Só leitura: não toca tabela, dado nem vendas_comerciais_*.
-- Rollback: docs/sql/rollback/20270301120000_visitas_resumo_periodo.rollback.sql (DROP FUNCTION; o bloco da tela
-- mostra o aviso de erro amigável — fail-closed).
BEGIN;

CREATE FUNCTION public.visitas_resumo_periodo(_de date, _ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _me uuid := auth.uid();
  _org uuid := public.current_org_id();
  _toda_org boolean;
  _pessoas uuid[];
  _comprovadas jsonb;
  _declaradas jsonb;
BEGIN
  IF _me IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(_me), false) THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  -- Papel explícito NA imobiliária atual (has_any_role já limita à unidade atual; o EXISTS repete a regra).
  _toda_org := coalesce(public.has_any_role(_me, ARRAY['admin', 'super_admin', 'financeiro']::public.app_role[]), false)
    AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _me AND r.organization_id = _org
                  AND r.role IN ('admin', 'super_admin', 'financeiro'));
  IF NOT _toda_org THEN
    IF NOT (coalesce(public.has_any_role(_me, ARRAY['gestor', 'team_leader']::public.app_role[]), false)
            AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _me AND r.organization_id = _org
                          AND r.role IN ('gestor', 'team_leader'))) THEN
      RAISE EXCEPTION 'Só administrador, financeiro, gestor ou Team Leader vê o resumo de visitas'
        USING ERRCODE = '42501';
    END IF;
    -- Equipe(s) que lidera nesta imobiliária: membros + líderes. Sem equipe = tudo zero (não erro).
    SELECT coalesce(array_agg(DISTINCT x.pessoa) FILTER (WHERE x.pessoa IS NOT NULL), '{}'::uuid[]) INTO _pessoas
      FROM public.teams t
      CROSS JOIN LATERAL (
        SELECT m.membro_id AS pessoa FROM public.team_members m
         WHERE m.team_id = t.id AND m.organization_id = _org
        UNION ALL SELECT t.lider_id
      ) x
     WHERE t.organization_id = _org
       AND coalesce(public.leads_team_or_parent(t.id, _me), false); -- FILTRO_EQUIPE
  END IF;
  IF _de IS NULL OR _ate IS NULL OR _ate < _de THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
           'total_fichas', count(*),
           'completas', count(*) FILTER (WHERE v.situacao = 'completo'),
           'parciais', count(*) FILTER (WHERE v.situacao = 'finalizado_parcial'))
    INTO _comprovadas
    FROM public.visita_visitas v
   WHERE v.organization_id = _org -- FILTRO_ORG
     AND v.capture_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.exclusive_captures c
                  WHERE c.id = v.capture_id AND c.organization_id = v.organization_id) -- FILTRO_ORG_CAPTACAO
     AND (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _de AND _ate
     AND (_toda_org OR v.broker_id = ANY (_pessoas)); -- FILTRO_EQUIPE_COMPROVADAS

  SELECT jsonb_build_object(
           'v1', coalesce(sum(d.quantidade) FILTER (WHERE d.tipo = 'v1'), 0),
           'v2', coalesce(sum(d.quantidade) FILTER (WHERE d.tipo = 'v2'), 0),
           'visita_comprador', coalesce(sum(d.quantidade) FILTER (WHERE d.tipo = 'visita_comprador'), 0))
    INTO _declaradas
    FROM public.carreira_diario d
   WHERE d.organization_id = _org -- FILTRO_ORG
     AND d.tipo IN ('v1', 'v2', 'visita_comprador')
     AND d.dia BETWEEN _de AND _ate
     AND (_toda_org OR d.user_id = ANY (_pessoas)); -- FILTRO_EQUIPE_DECLARADAS

  RETURN jsonb_build_object('comprovadas', _comprovadas, 'declaradas', _declaradas);
END
$function$;

COMMENT ON FUNCTION public.visitas_resumo_periodo(date, date) IS
  'PR4b (SPEC t_9394be96 item 6, ADR 5): visitas comprovadas (Visita Prova, ligadas a captação) e declaradas '
  '(diário: v1, v2, visita_comprador) do período, lado a lado e sem total geral. Admin/financeiro = imobiliária; '
  'gestor/TL = equipe que lidera; demais papéis recebem erro. Só leitura.';

REVOKE ALL ON FUNCTION public.visitas_resumo_periodo(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visitas_resumo_periodo(date, date) TO authenticated, service_role, mt_1b_definer;

COMMIT;
