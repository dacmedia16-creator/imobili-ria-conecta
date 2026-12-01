-- t_bc62f5dc (Denis 01/12/2026, tópico 6238, "sim"): botão "Descartar" na lista "Responderam com interesse" da página
-- Reativação. Só ADITIVA para o que já existe: não muda policy, chip, freio, limite, aviso de venda nem envio da assistente.
--  * lead_reativo_descartar(_lead, _motivo, _obs): só o dono do Reativo (o mesmo que distribui). O lead vai para a etapa
--    "perdido" com um motivo da lista de perda da imobiliária (a mesma do "perdido" do lead), a conversa da assistente
--    é parada (ela não responde mais sozinha) e fica o evento na linha do tempo. O lead continua no Reativo (não vai para
--    corretor nem para o banco) e aparece em "Sem interesse / pediram para sair" como "Descartado".
--    Por que RPC própria: lead_mudar_etapa usa lead_pega, que recusa lead ainda no Reativo (t_75223afe).
--  * Cliente descartado que escreve de novo (gatilho zz_lead_reativo_reabrir em lead_mensagens): a mensagem já fica
--    gravada na conversa; o lead volta para "novo" (lista "Responderam com interesse") e o dono recebe um aviso no sino.
--    Vale sem limite de dias (cobre os 30 dias da janela de resposta e depois). Texto de SAIR não reabre (segue a regra
--    atual de SAIR). A assistente NÃO volta a responder sozinha: o dono decide (distribuir ou descartar de novo).
--  * lead_reativo_pagina: devolve também etapa e nome do motivo de perda (a tela agrupa pela etapa).
--  * Motivos de perda: a imobiliária com reativação configurada e SEM nenhum motivo recebe os 7 padrão
--    (leads_preparar_org, idempotente). Na Única hoje há 0 motivos; sem isso não daria para descartar.
-- Rollback: docs/sql/rollback/20270118120000_leads_reativo_descartar.rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_reativo_descartar(_lead uuid, _motivo_perda_id uuid, _obs text DEFAULT NULL)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _l public.leads; _mot text; _o text := nullif(btrim(coalesce(_obs, '')), '');
BEGIN
  IF NOT public.lead_reativo_e_dono(_org) THEN
    RAISE EXCEPTION 'Apenas o responsavel pela reativacao descarta estes leads' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _l FROM public.leads WHERE id = _lead AND organization_id = _org FOR UPDATE;
  IF _l.id IS NULL OR NOT _l.reativacao OR _l.reativo_distribuido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Lead nao esta no Reativo' USING ERRCODE = 'P0002';
  END IF;
  IF _l.etapa = 'perdido' THEN RETURN 'perdido'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lead_aquecer a WHERE a.lead_id = _l.id AND a.estado = 'retomado') THEN
    RAISE EXCEPTION 'So lead que respondeu com interesse pode ser descartado aqui' USING ERRCODE = '22023';
  END IF;
  SELECT m.nome INTO _mot FROM public.lead_motivos_perda m WHERE m.id = _motivo_perda_id AND m.organization_id = _org AND m.ativo;
  IF _mot IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo da perda' USING ERRCODE = '22023';
  END IF;
  IF char_length(_o) > 1000 THEN
    RAISE EXCEPTION 'Observacao muito longa' USING ERRCODE = '22023';
  END IF;
  UPDATE public.leads SET etapa = 'perdido', etapa_em = now(), motivo_perda_id = _motivo_perda_id, motivo_perda_obs = _o,
         proximo_contato_em = NULL, proximo_contato_motivo = NULL, updated_at = now()
   WHERE id = _l.id;
  -- A assistente para de responder (a conversa e o histórico continuam no lead).
  UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', motivo_fim = 'parada_manual',
         encerrada_em = coalesce(encerrada_em, now()), updated_at = now()
   WHERE lead_id = _l.id AND estado = 'ativa';
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota, autor_id)
  VALUES (_org, _l.id, 'etapa', _l.etapa, 'perdido',
          left('Reativação: descartado na lista "Responderam com interesse". Motivo: ' || _mot || coalesce(' — ' || _o, '') || '.', 2000), _me);
  RETURN 'perdido';
END $function$;

-- Cliente descartado escreveu de novo: volta para "Responderam com interesse" e o dono é avisado no sino.
CREATE OR REPLACE FUNCTION public.lead_reativo_reabrir()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.leads; _dono uuid;
BEGIN
  SELECT l.* INTO _l FROM public.lead_conversas cv JOIN public.leads l ON l.id = cv.lead_id
   WHERE cv.id = NEW.conversa_id;
  IF _l.id IS NULL OR NOT _l.reativacao OR _l.reativo_distribuido_em IS NOT NULL OR _l.etapa <> 'perdido'
     OR NOT EXISTS (SELECT 1 FROM public.lead_aquecer a WHERE a.lead_id = _l.id AND a.estado = 'retomado')
     OR public.lead_ia_e_optout(NEW.texto) THEN
    RETURN NULL;
  END IF;
  UPDATE public.leads SET etapa = 'novo', etapa_em = now(), motivo_perda_id = NULL, motivo_perda_obs = NULL, updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
  VALUES (_l.organization_id, _l.id, 'etapa', 'perdido', 'novo',
          'Reativação: o cliente descartado escreveu de novo. Voltou para "Responderam com interesse"; a assistente não respondeu.');
  SELECT c.reativo_dono_id INTO _dono FROM public.lead_config c WHERE c.organization_id = _l.organization_id;
  PERFORM public.lead_notificar(_dono, _l.organization_id, 'Cliente descartado escreveu de novo',
    left('Lead "' || coalesce(_l.nome, '') || '" voltou para "Responderam com interesse" na Reativação. Veja a conversa.', 500));
  RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS zz_lead_reativo_reabrir ON public.lead_mensagens;
CREATE TRIGGER zz_lead_reativo_reabrir AFTER INSERT ON public.lead_mensagens
  FOR EACH ROW WHEN (NEW.autor = 'cliente') EXECUTE FUNCTION public.lead_reativo_reabrir();

-- Página: + etapa e motivo de perda (descartado). Resto igual ao da 20270116120000.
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
      'etapa', l.etapa, 'motivo_perda', CASE WHEN l.etapa = 'perdido' THEN m.nome END,
      'resumo', CASE WHEN a.estado IN ('retomado', 'nao', 'optout') OR l.etapa = 'perdido' THEN public.lead_reativo_resumo(l.id) END)
      ORDER BY a.respondeu_em DESC NULLS LAST, a.enviado_em DESC NULLS LAST, l.created_at DESC, l.id)
    FROM public.leads l
    LEFT JOIN LATERAL (SELECT a0.estado, a0.motivo, a0.enviado_em, a0.lembrete_em, a0.respondeu_em
                         FROM public.lead_aquecer a0 WHERE a0.lead_id = l.id ORDER BY a0.created_at DESC LIMIT 1) a ON true
    LEFT JOIN public.lead_motivos_perda m ON m.id = l.motivo_perda_id AND m.organization_id = l.organization_id
   WHERE l.organization_id = _org AND l.reativacao AND l.reativo_distribuido_em IS NULL AND NOT l.simulado), '[]'::jsonb);
END $function$;

REVOKE ALL ON FUNCTION public.lead_reativo_descartar(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_reativo_reabrir() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_reativo_pagina() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_reativo_descartar(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_reativo_pagina() TO authenticated, service_role;

-- Motivos de perda padrão só onde a reativação está configurada e não há nenhum motivo (Única hoje: 0).
SELECT public.leads_preparar_org(c.organization_id)
  FROM public.lead_config c JOIN public.organizations o ON o.id = c.organization_id AND o.status = 'ativa'
 WHERE c.reativo_dono_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.lead_motivos_perda m WHERE m.organization_id = c.organization_id);

COMMIT;
