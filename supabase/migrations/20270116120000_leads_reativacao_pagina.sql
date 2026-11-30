-- t_a740a3a1 (Denis 30/11/2026, tópico 6238; maquete aprovada: "aprovada pode construir"): página própria
-- "Reativação", só do dono do Reativo, fora do Painel de leads.
-- Só ADITIVA: 2 funções novas de leitura. Não muda policy, coluna, dado, configuração, fila nem o envio da assistente.
--  * lead_reativo_pagina(): todos os leads da reativação AINDA NÃO distribuídos, com a situação do aquecimento,
--    para os 3 grupos da página (interesse / aguardando / sem interesse ou sair). Sem telefone nem e-mail.
--  * lead_reativo_aviso_previa(_lead): o texto do WhatsApp que o corretor vai receber (mesmo montador do envio,
--    lead_reativo_aviso_texto), mostrado na confirmação antes de distribuir.
-- As duas exigem o dono (lead_reativo_e_dono), como lead_reativo_listar/placar/distribuir.
-- Rollback: docs/sql/rollback/20270116120000_leads_reativacao_pagina.rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_reativo_pagina()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT public.lead_reativo_e_dono(_org) THEN
    RAISE EXCEPTION 'Apenas o responsavel pela reativacao' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'nome', l.nome, 'anuncio_codigo', l.anuncio_codigo,
      'situacao', a.estado, 'motivo', a.motivo,
      'enviado_em', a.enviado_em, 'lembrete_em', a.lembrete_em, 'respondeu_em', a.respondeu_em,
      'resumo', CASE WHEN a.estado IN ('retomado', 'nao', 'optout') THEN public.lead_reativo_resumo(l.id) END)
      ORDER BY a.respondeu_em DESC NULLS LAST, a.enviado_em DESC NULLS LAST, l.created_at DESC, l.id)
    FROM public.leads l
    LEFT JOIN LATERAL (SELECT a0.estado, a0.motivo, a0.enviado_em, a0.lembrete_em, a0.respondeu_em
                         FROM public.lead_aquecer a0 WHERE a0.lead_id = l.id ORDER BY a0.created_at DESC LIMIT 1) a ON true
   WHERE l.organization_id = _org AND l.reativacao AND l.reativo_distribuido_em IS NULL AND NOT l.simulado), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.lead_reativo_aviso_previa(_lead uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT public.lead_reativo_e_dono(_org) THEN
    RAISE EXCEPTION 'Apenas o responsavel pela reativacao' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = _lead AND l.organization_id = _org
                    AND l.reativacao AND l.reativo_distribuido_em IS NULL) THEN
    RAISE EXCEPTION 'Lead nao esta no Reativo' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.lead_reativo_aviso_texto(_lead);
END $function$;

REVOKE ALL ON FUNCTION public.lead_reativo_pagina() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_reativo_aviso_previa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_reativo_pagina() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_reativo_aviso_previa(uuid) TO authenticated, service_role;

COMMIT;
