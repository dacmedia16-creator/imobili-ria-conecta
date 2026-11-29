-- t_e2f9a8f3 (Denis 29/11, "pode fazer a 1ª entrega"): tarefas manuais nos leads do CRM.
--   * Tabela NOVA lead_tarefas (título, prazo, responsável, concluída). Nada existente é apagado ou alterado nos dados.
--   * Visibilidade = a do lead, igual a lead_eventos: lead_id IN (SELECT id FROM leads) — a subconsulta passa
--     pela RLS de leads (corretor: os próprios; TL/gestor: os da equipe; admin: todos) — + as mesmas
--     restritivas de lead_eventos (org_isolation, zz_mt_modulo_leads, zz_fotografo_fora, zz_locacao_fora).
--     Ninguém passa a ver mais leads do que já vê.
--   * Escrita só pelas RPCs abaixo (como lead_eventos): authenticated tem só SELECT na tabela.
--   * lead_tarefas_resumo: contagem de TODO o quadro numa consulta só (SECURITY INVOKER: a RLS decide).
--   * lead_opcoes passa a devolver também profiles.avatar_url (mesmas pessoas de antes, só a foto a mais).
-- Fora desta entrega: checklist padrão por etapa (2ª) e aviso no sino (3ª).
-- Rollback: docs/sql/rollback/20270109120000_crm_lead_tarefas.rollback.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.lead_tarefas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  titulo text NOT NULL CHECK (char_length(btrim(titulo)) BETWEEN 1 AND 200),
  prazo date,
  responsavel_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  concluida boolean NOT NULL DEFAULT false,
  concluida_em timestamptz,
  concluida_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  criado_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_tarefas_lead_org_fk FOREIGN KEY (lead_id, organization_id)
    REFERENCES public.leads(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS lead_tarefas_lead_idx ON public.lead_tarefas (lead_id, concluida, prazo);
CREATE INDEX IF NOT EXISTS lead_tarefas_org_idx ON public.lead_tarefas (organization_id, created_at);
CREATE INDEX IF NOT EXISTS lead_tarefas_resp_idx ON public.lead_tarefas (responsavel_id) WHERE responsavel_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lead_tarefas_criado_idx ON public.lead_tarefas (criado_por) WHERE criado_por IS NOT NULL;
CREATE INDEX IF NOT EXISTS lead_tarefas_concl_idx ON public.lead_tarefas (concluida_por) WHERE concluida_por IS NOT NULL;

ALTER TABLE public.lead_tarefas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_tarefas FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lead_tarefas TO authenticated;
GRANT ALL ON public.lead_tarefas TO service_role;

-- Mesmas restritivas de lead_eventos.
CREATE POLICY org_isolation ON public.lead_tarefas AS RESTRICTIVE FOR ALL TO authenticated
  USING (organization_id = (SELECT public.current_org_id()));
CREATE POLICY zz_mt_modulo_leads ON public.lead_tarefas AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.leads_enabled()));
CREATE POLICY zz_fotografo_fora ON public.lead_tarefas AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public.eh_so_fotografo((SELECT auth.uid()))))
  WITH CHECK (NOT (SELECT public.eh_so_fotografo((SELECT auth.uid()))));
CREATE POLICY zz_locacao_fora ON public.lead_tarefas AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public.eh_so_locacao((SELECT auth.uid()))))
  WITH CHECK (NOT (SELECT public.eh_so_locacao((SELECT auth.uid()))));
-- Segue a visibilidade do lead (subconsulta passa pela RLS de leads), como lead_eventos_read.
CREATE POLICY lead_tarefas_read ON public.lead_tarefas FOR SELECT TO authenticated
  USING (lead_id IN (SELECT l.id FROM public.leads l));

-- Criar tarefa: quem vê o lead (lead_pega). O responsável do lead precisa ter aceitado (como na anotação).
-- Responsável da tarefa: quem cria (padrão) ou o responsável do lead (líder/gestor/admin criando para o corretor).
CREATE OR REPLACE FUNCTION public.lead_tarefa_criar(_lead uuid, _titulo text, _prazo date DEFAULT NULL,
  _responsavel_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _l public.leads; _id uuid;
  _t text := btrim(coalesce(_titulo, '')); _resp uuid := coalesce(_responsavel_id, auth.uid());
BEGIN
  _l := public.lead_pega(_lead, _org);
  IF char_length(_t) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Tarefa sem titulo ou longa demais' USING ERRCODE = '22023';
  END IF;
  IF _prazo IS NOT NULL AND _prazo NOT BETWEEN DATE '2000-01-01' AND DATE '2100-12-31' THEN
    RAISE EXCEPTION 'Prazo invalido' USING ERRCODE = '22023';
  END IF;
  IF _resp IS DISTINCT FROM _me AND _resp IS DISTINCT FROM _l.responsavel_id THEN
    RAISE EXCEPTION 'Responsavel da tarefa invalido' USING ERRCODE = '22023';
  END IF;
  PERFORM public.lead_checar_atendimento(_l, _me); -- responsável sem aceite: recusa
  IF (SELECT count(*) FROM public.lead_tarefas WHERE lead_id = _l.id) >= 100 THEN
    RAISE EXCEPTION 'Limite de 100 tarefas por lead' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_tarefas (organization_id, lead_id, titulo, prazo, responsavel_id, criado_por)
  VALUES (_org, _l.id, _t, _prazo, _resp, _me) RETURNING id INTO _id;
  RETURN _id;
END $$;

-- Tarefa visível e "própria" (quem criou ou o responsável), travada para atualização.
CREATE OR REPLACE FUNCTION public.lead_tarefa_pega(_id uuid, _org uuid) RETURNS public.lead_tarefas
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _t public.lead_tarefas; _me uuid := auth.uid(); _lead uuid; _l public.leads;
BEGIN
  -- Mesma resposta para tarefa inexistente e lead fora da visão (não revela se o id existe).
  SELECT lead_id INTO _lead FROM public.lead_tarefas WHERE id = _id AND organization_id = _org;
  IF _lead IS NULL THEN
    RAISE EXCEPTION 'Lead nao encontrado' USING ERRCODE = 'P0002';
  END IF;
  -- Trava o lead ANTES da tarefa (mesma ordem do ON DELETE CASCADE do lead: evita deadlock).
  _l := public.lead_pega(_lead, _org); -- lead fora da visão: 'Lead nao encontrado'
  SELECT * INTO _t FROM public.lead_tarefas WHERE id = _id AND organization_id = _org FOR UPDATE;
  IF _t.id IS NULL THEN
    RAISE EXCEPTION 'Lead nao encontrado' USING ERRCODE = 'P0002';
  END IF;
  -- Tarefa órfã (perfil de quem criou e do responsável removidos, ou gravada pelo servidor): fica com o
  -- responsável atual do lead, para não ficar presa para sempre.
  IF NOT (_t.criado_por IS NOT DISTINCT FROM _me OR _t.responsavel_id IS NOT DISTINCT FROM _me
          OR (_t.criado_por IS NULL AND _t.responsavel_id IS NULL AND _l.responsavel_id IS NOT DISTINCT FROM _me)) THEN
    RAISE EXCEPTION 'Apenas quem criou ou o responsavel mexe nesta tarefa' USING ERRCODE = '42501';
  END IF;
  PERFORM public.lead_checar_atendimento(_l, _me); -- responsável sem aceite: recusa (como criar)
  RETURN _t;
END $$;

CREATE OR REPLACE FUNCTION public.lead_tarefa_concluir(_id uuid, _concluida boolean DEFAULT true)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _t public.lead_tarefas;
  _c boolean := coalesce(_concluida, true);
BEGIN
  _t := public.lead_tarefa_pega(_id, _org);
  UPDATE public.lead_tarefas
     SET concluida = _c,
         concluida_em = CASE WHEN _c THEN now() END,
         concluida_por = CASE WHEN _c THEN _me END,
         updated_at = now()
   WHERE id = _t.id;
  RETURN _c;
END $$;

CREATE OR REPLACE FUNCTION public.lead_tarefa_excluir(_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.lead_ctx(); _t public.lead_tarefas;
BEGIN
  _t := public.lead_tarefa_pega(_id, _org);
  DELETE FROM public.lead_tarefas WHERE id = _t.id;
  RETURN true;
END $$;

-- Resumo do quadro inteiro numa consulta só: total, concluídas e o prazo pendente mais próximo por lead.
-- SECURITY INVOKER de propósito: a RLS de lead_tarefas (= visibilidade do lead) filtra as linhas.
CREATE OR REPLACE FUNCTION public.lead_tarefas_resumo(_ids uuid[])
RETURNS TABLE(lead_id uuid, total integer, concluidas integer, proximo_prazo date)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO '' AS $$
#variable_conflict use_column
BEGIN
  IF _ids IS NULL OR cardinality(_ids) > 1000 THEN
    RAISE EXCEPTION 'Lista de leads invalida' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT t.lead_id, count(*)::integer, (count(*) FILTER (WHERE t.concluida))::integer,
         min(t.prazo) FILTER (WHERE NOT t.concluida)
    FROM public.lead_tarefas t
   WHERE t.lead_id = ANY (_ids)
   GROUP BY t.lead_id;
END $$;

REVOKE ALL ON FUNCTION public.lead_tarefa_pega(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_tarefa_criar(uuid, text, date, uuid), public.lead_tarefa_concluir(uuid, boolean),
  public.lead_tarefa_excluir(uuid), public.lead_tarefas_resumo(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_tarefa_criar(uuid, text, date, uuid), public.lead_tarefa_concluir(uuid, boolean),
  public.lead_tarefa_excluir(uuid), public.lead_tarefas_resumo(uuid[]) TO authenticated, service_role;

-- lead_opcoes: igual à versão no ar (20261025120000), só acrescenta 'avatar_url' em cada responsável.
CREATE OR REPLACE FUNCTION public.lead_opcoes()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  -- Corretor recebe só os nomes de quem já aparece nos leads que ele vê (para a linha do tempo);
  -- gestor/admin/TL recebem a lista de quem pode ser responsável. Nunca telefone/e-mail.
  -- t_e2f9a8f3: + foto (avatar_url) das MESMAS pessoas, para o quadro do CRM.
  RETURN jsonb_build_object(
    'responsaveis', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'avatar_url', p.avatar_url) ORDER BY p.nome)
       FROM public.profiles p
       WHERE p.organization_id = _org AND p.ativo IS TRUE
         AND EXISTS (SELECT 1 FROM public.organization_members m
                      WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo)
         AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org
                      AND r.role::text IN ('corretor', 'team_leader', 'gestor', 'admin', 'super_admin'))
         AND (public.leads_gestor() OR public.has_role(auth.uid(), 'team_leader'::public.app_role)
              OR p.id = auth.uid()
              OR p.id IN (SELECT e.autor_id FROM public.lead_eventos e
                           JOIN public.leads l ON l.id = e.lead_id
                          WHERE l.organization_id = _org
                            AND l.responsavel_id IN (SELECT public.leads_responsaveis_visiveis())))), '[]'::jsonb),
    'capturas', CASE WHEN public.leads_gestor() THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
         'id', c.id, 'captador_id', c.captor_id, 'captador', coalesce(nullif(c.broker_name, ''), p.nome),
         'tipo', c.form_data->'imovel'->>'tipo_imovel', 'bairro', c.form_data->'imovel'->>'bairro') ORDER BY c.created_at DESC)
       FROM public.exclusive_captures c LEFT JOIN public.profiles p ON p.id = c.captor_id
       WHERE c.organization_id = _org AND c.discarded_at IS NULL AND c.archived_at IS NULL
         AND c.id IN (SELECT c2.id FROM public.exclusive_captures c2 WHERE c2.organization_id = _org
                        AND c2.discarded_at IS NULL AND c2.archived_at IS NULL
                      ORDER BY c2.created_at DESC LIMIT 500)), '[]'::jsonb)
      ELSE '[]'::jsonb END);
END $$;

COMMIT;
