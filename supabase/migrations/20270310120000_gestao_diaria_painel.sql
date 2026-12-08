-- Gestão Diária, PR B (t_15372fcf, spec t_b020837b, decisões de Denis 07/12 e 08/12): painel por corretor do MÊS.
-- Uma linha por pessoa do escopo: ligação, V1, V2, ACM, visita com comprador (carreira_diario), captação e venda.
-- Só leitura. Nenhuma função, tabela, policy ou dado de produção é alterado; só esta função nova.
-- Permissão = a regra de produção de "Metas das equipes" (metas_equipe_escopo):
--   admin/super_admin da org -> qualquer equipe da org; _equipe_id NULL = empresa toda (inclui "Sem equipe");
--   gestor/team_leader -> só as equipes que lidera/co-lidera (ou a equipe-pai); NULL = as próprias;
--   equipe alheia ou de outra org -> 42501; corretor, financeiro, TL sem equipe -> 42501; gestor sem equipe -> vazio;
--   anon -> sem EXECUTE (42501). A permissão é checada ANTES de validar o mês (corretor nunca recebe 22023).
-- Critérios (iguais aos já usados, nada novo):
--   atividades: soma de carreira_diario.quantidade por tipo, dia dentro do mês (o tipo antigo 'visita' fica fora);
--   captação: igual a meu_diario_contagens (exclusivas aprovadas, não descartadas, de quem captou =
--             coalesce(captador_original_id, captor_id), pela data de assinatura; sem ela, a da aprovação);
--   venda: soma de "lados" de metas_equipe_realizado no mês (captou = 1, vendeu = 1), como em "Metas do mês".
-- Equipe = a vigente hoje (igual a "Metas das equipes"). _mes: do mês atual (SP) até 12 meses atrás, senão 22023.
-- Rollback: supabase/rollback/20270310120000_gestao_diaria_painel.sql (DROP da função).
CREATE OR REPLACE FUNCTION public.gestao_diaria_painel(_mes date, _equipe_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(user_id uuid, nome text, equipe_id uuid, equipe_nome text, ligacao integer, v1 integer, v2 integer,
               acm integer, visita_comprador integer, captacao integer, venda integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id();
  _m0 date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  _ini date; _fim date; _uids uuid[]; _tids uuid[]; _real jsonb;
BEGIN
  IF _me IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(_me), false) THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  -- PORTÃO DE EQUIPE: quem pode ver quem (recusa com 42501 quem não pode).
  SELECT coalesce(array_agg(e.user_id ORDER BY e.user_id), '{}'), coalesce(array_agg(e.team_id ORDER BY e.user_id), '{}')
    INTO _uids, _tids
    FROM public.metas_equipe_escopo(_equipe_id) e;
  IF _mes IS NULL OR date_trunc('month', _mes)::date > _m0
     OR date_trunc('month', _mes)::date < (_m0 - interval '12 months')::date THEN
    RAISE EXCEPTION 'Mês inválido: do mês atual até 12 meses atrás' USING ERRCODE = '22023';
  END IF;
  _ini := date_trunc('month', _mes)::date;
  _fim := (_ini + interval '1 month' - interval '1 day')::date;
  _real := public.metas_equipe_realizado(_ini, _fim, _equipe_id);
  RETURN QUERY
  WITH esc AS (
    SELECT x.u AS uid, x.t AS tid FROM unnest(_uids, _tids) AS x(u, t)),
  ati AS (
    SELECT d.user_id AS uid,
           sum(d.quantidade) FILTER (WHERE d.tipo = 'ligacao') AS q_lig,
           sum(d.quantidade) FILTER (WHERE d.tipo = 'v1') AS q_v1,
           sum(d.quantidade) FILTER (WHERE d.tipo = 'v2') AS q_v2,
           sum(d.quantidade) FILTER (WHERE d.tipo = 'acm') AS q_acm,
           sum(d.quantidade) FILTER (WHERE d.tipo = 'visita_comprador') AS q_vc
      FROM public.carreira_diario d
     WHERE d.organization_id = _org AND d.user_id = ANY (_uids)
       AND d.dia BETWEEN _ini AND _fim
     GROUP BY d.user_id),
  cap AS (
    SELECT coalesce(c.captador_original_id, c.captor_id) AS uid, count(*) AS q
      FROM public.exclusive_captures c
     WHERE c.organization_id = _org AND c.status = 'aprovada' AND c.discarded_at IS NULL
       AND coalesce(c.captador_original_id, c.captor_id) = ANY (_uids)
       AND (c.signed_on BETWEEN _ini AND _fim
            OR (c.signed_on IS NULL AND public.exclusive_aprovada_em(c.id) BETWEEN _ini AND _fim))
     GROUP BY 1),
  ven AS (
    SELECT (v ->> 'user_id')::uuid AS uid, sum(greatest(0, coalesce((v ->> 'lados')::integer, 0))) AS q
      FROM jsonb_array_elements(coalesce(_real -> 'vendas', '[]'::jsonb)) v
     GROUP BY 1)
  SELECT esc.uid, pr.nome, esc.tid, t.nome,
         coalesce(ati.q_lig, 0)::integer, coalesce(ati.q_v1, 0)::integer, coalesce(ati.q_v2, 0)::integer,
         coalesce(ati.q_acm, 0)::integer, coalesce(ati.q_vc, 0)::integer,
         coalesce(cap.q, 0)::integer, coalesce(ven.q, 0)::integer
    FROM esc
    JOIN public.profiles pr ON pr.id = esc.uid
    LEFT JOIN public.teams t ON t.id = esc.tid AND t.organization_id = _org
    LEFT JOIN ati ON ati.uid = esc.uid
    LEFT JOIN cap ON cap.uid = esc.uid
    LEFT JOIN ven ON ven.uid = esc.uid
   ORDER BY t.nome NULLS LAST, pr.nome, esc.uid;
END $function$;

REVOKE ALL ON FUNCTION public.gestao_diaria_painel(date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gestao_diaria_painel(date, uuid) TO authenticated, service_role;
