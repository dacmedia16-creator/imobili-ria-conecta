-- Dados fictícios do "lembrete em horas" (t_763ba6d7). Org "Agência A (fictícia)", chip fictício 15999990077.
-- Telefones 1590000071..79 e 1590000090..92 (fictícios). Pré-requisitos do runner: _t, _ids.
-- Cada cenário tem o próprio lead. Os leads entram com a assistente desligada (o gatilho não abre conversa).
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  _l uuid; i int;
BEGIN
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  PERFORM public.leads_preparar_org(A);
  UPDATE public.lead_config SET ia_ativa = false, aquecer_ativo = false WHERE organization_id = A;
  FOR i IN 1..12 LOOP
    INSERT INTO public.leads (organization_id, nome, telefone, origem, etapa, funil, created_at, ultima_interacao_em)
    VALUES (A, 'Teste Lembrete Horas ' || i, '159000000' || (70 + i)::text, 'manual', 'em_atendimento', 'venda',
            now() - interval '400 days', now() - interval '400 days')
    RETURNING id INTO _l;
    INSERT INTO _ids VALUES ('L' || i, _l);
    -- Já aquecido há pouco (encerrado): nunca é escolhido para uma 1ª mensagem nova durante a suíte.
    INSERT INTO public.lead_aquecer (organization_id, lead_id, estado, modo_real, chip_numero, finalizado_em)
    VALUES (A, _l, 'nao', true, '15999990077', now());
  END LOOP;
  -- Assistente + aquecimento ligados, sem lista (modo todos), limite folgado, 1º envio só para lead parado 365+ dias
  -- (nenhum lead fictício é novo candidato além dos nossos, e os nossos já estão "enviados").
  UPDATE public.lead_config
     SET ia_ativa = true, aquecer_ativo = true, aquecer_pausado_em = NULL, aquecer_pausa_motivo = NULL,
         ia_envio_modo = 'lista', ia_envio_allowlist = ARRAY(SELECT '159000000' || (70 + g)::text FROM generate_series(1, 12) g),
         ia_domingo = false, aquecer_dias = 365, aquecer_limite_dia = 15,
         aquecer_rampa_inicio = 15, aquecer_rampa_passo = 0, aquecer_intervalo_min_s = 300, aquecer_intervalo_max_s = 540,
         aquecer_reativacao = false, aquecer_proximo_em = NULL, aquecer_lembrete_dias = 3
   WHERE organization_id = A;
  PERFORM public.lead_aquecer_chip_adicionar(A, '15999990077');
  UPDATE public.lead_aquecer_chips SET pausado_em = NULL, proximo_em = NULL WHERE organization_id = A;
END $$;

-- Roda 1 vez a rodada do chip fictício no horário _agora (o prazo do lembrete conta pelo relógio real, now()).
-- Antes, devolve o chip ao estado "livre" (sem intervalo pendente) e tira os envios de teste do dia.
-- Devolve o lead do lembrete que saiu (ou NULL).
CREATE OR REPLACE FUNCTION pg_temp.rodar(_agora timestamptz) RETURNS uuid LANGUAGE plpgsql AS $r$
DECLARE _lead uuid; _env uuid;
BEGIN
  UPDATE public.lead_aquecer_chips SET proximo_em = NULL WHERE numero = '15999990077';
  UPDATE public.lead_aquecer_envios SET created_at = created_at - interval '30 days'
   WHERE chip_numero = '15999990077' AND created_at > now() - interval '1 day';
  SELECT p.envio_id INTO _env FROM public.lead_aquecer_preparar_chips(ARRAY['15999990077'], _agora) p LIMIT 1;
  -- Comando separado: o envio gravado pela rodada só fica visível no comando seguinte.
  SELECT a.lead_id INTO _lead FROM public.lead_aquecer_envios e JOIN public.lead_aquecer a ON a.id = e.aquecer_id
   WHERE e.id = _env AND e.tipo = 'lembrete';
  RETURN _lead;
END $r$;

-- Põe UM lead em "1ª mensagem enviada há _ha", pelo chip fictício. Os outros abertos viram "nao" (fora do jogo).
CREATE OR REPLACE FUNCTION pg_temp.enviado(_k text, _ha interval) RETURNS uuid LANGUAGE plpgsql AS $e$
DECLARE _lead uuid := (SELECT v FROM _ids WHERE k = _k); _a uuid;
BEGIN
  UPDATE public.lead_aquecer SET estado = 'nao', finalizado_em = now()
   WHERE organization_id = '00000000-0000-4000-8000-000000000001' AND estado IN ('enviando', 'enviado', 'lembrete');
  INSERT INTO public.lead_aquecer (organization_id, lead_id, estado, modo_real, chip_numero, enviado_em, created_at)
  VALUES ('00000000-0000-4000-8000-000000000001', _lead, 'enviado', true, '15999990077', now() - _ha, now() - _ha)
  RETURNING id INTO _a;
  RETURN _lead;
END $e$;
