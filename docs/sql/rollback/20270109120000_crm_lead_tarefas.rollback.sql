-- Rollback de 20270109120000_crm_lead_tarefas (t_e2f9a8f3).
-- Remove SÓ o que a migration criou (tabela lead_tarefas e suas RPCs) e devolve lead_opcoes à versão
-- anterior (20261025120000, md5 em produção 975a125f2a7f90bcfac76aec14f34436). Atenção: as tarefas
-- cadastradas depois da publicação somem junto com a tabela (dado novo desta entrega; nada antigo é tocado).
BEGIN;

DROP FUNCTION IF EXISTS public.lead_tarefas_resumo(uuid[]);
DROP FUNCTION IF EXISTS public.lead_tarefa_excluir(uuid);
DROP FUNCTION IF EXISTS public.lead_tarefa_concluir(uuid, boolean);
DROP FUNCTION IF EXISTS public.lead_tarefa_criar(uuid, text, date, uuid);
DROP FUNCTION IF EXISTS public.lead_tarefa_pega(uuid, uuid);
DROP TABLE IF EXISTS public.lead_tarefas;

CREATE OR REPLACE FUNCTION public.lead_opcoes()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  -- Corretor recebe só os nomes de quem já aparece nos leads que ele vê (para a linha do tempo);
  -- gestor/admin/TL recebem a lista de quem pode ser responsável. Nunca telefone/e-mail.
  RETURN jsonb_build_object(
    'responsaveis', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome) ORDER BY p.nome)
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

DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270109120000';

COMMIT;
