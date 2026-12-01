-- Rollback de 20270118120000_leads_reativo_descartar (t_bc62f5dc).
-- 1) Leads descartados que ainda estão no Reativo voltam para "novo" (como estavam antes do botão), com evento.
--    A conversa da assistente continua parada (não reativa envio sozinho).
-- 2) Remove o gatilho de reabertura e a RPC de descarte.
-- 3) lead_reativo_pagina volta ao corpo da 20270116120000 (sem etapa/motivo_perda).
-- Os motivos de perda padrão criados para a imobiliária FICAM (configuração inofensiva, usada também no "perdido" do
-- lead). Para tirá-los também, rode à parte, antes deste arquivo, só se nenhum lead os usa:
--   DELETE FROM public.lead_motivos_perda m WHERE m.organization_id = '<org>'
--      AND NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.motivo_perda_id = m.id);
-- Front: revert do PR + `npx wrangler rollback` para a versão anterior.
BEGIN;

INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
SELECT l.organization_id, l.id, 'etapa', 'perdido', 'novo', 'Reativação: descarte desfeito (rollback do botão Descartar).'
  FROM public.leads l
 WHERE l.reativacao AND l.reativo_distribuido_em IS NULL AND l.etapa = 'perdido';
UPDATE public.leads SET etapa = 'novo', etapa_em = now(), motivo_perda_id = NULL, motivo_perda_obs = NULL, updated_at = now()
 WHERE reativacao AND reativo_distribuido_em IS NULL AND etapa = 'perdido';

DROP TRIGGER IF EXISTS zz_lead_reativo_reabrir ON public.lead_mensagens;
DROP FUNCTION IF EXISTS public.lead_reativo_reabrir();
DROP FUNCTION IF EXISTS public.lead_reativo_descartar(uuid, uuid, text);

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
REVOKE ALL ON FUNCTION public.lead_reativo_pagina() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_reativo_pagina() TO authenticated, service_role;

COMMIT;
