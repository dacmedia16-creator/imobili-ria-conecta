-- Suíte do "lembrete em horas" (t_763ba6d7, migration 20270124120000). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Roda 2 vezes: ANTES da migration (as checagens do prazo de 2 h devem FALHAR) e DEPOIS (tudo passa).
-- Horários fixos (Brasília = UTC-3): sáb 21/11/2026, dom 22/11, seg 23/11. Nenhuma mensagem sai (só o banco).
DO $$
DECLARE
  ORG uuid := '00000000-0000-4000-8000-000000000001';
  SAB_1859 timestamptz := '2026-11-21 21:59:00+00';
  SAB_1900 timestamptz := '2026-11-21 22:00:00+00';
  SEG_2000 timestamptz := '2026-11-23 23:00:00+00';
  DOM_1000 timestamptz := '2026-11-22 13:00:00+00';
  SEG_0859 timestamptz := '2026-11-23 11:59:00+00';
  SEG_0900 timestamptz := '2026-11-23 12:00:00+00';
  SEG_1000 timestamptz := '2026-11-23 13:00:00+00';
  _l uuid; _r uuid; _n int; _a public.lead_aquecer; _x text;
BEGIN
  -- 1) Prazo de 2 h.
  _l := pg_temp.enviado('L1', interval '2 hours 1 minute');
  _r := pg_temp.rodar(SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('2h: 1a mensagem ha 2h01 -> lembrete sai (seg 10h)', _r = _l, coalesce(_r::text, 'nada'));
  _l := pg_temp.enviado('L2', interval '1 hour 58 minutes');
  _r := pg_temp.rodar(SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('prazo: 1a mensagem ha 1h58 -> ainda nao', _r IS NULL, coalesce(_r::text, 'nada'));

  -- 2) Borda das 19h e da noite.
  _l := pg_temp.enviado('L3', interval '2 hours 30 minutes');
  _r := pg_temp.rodar(SAB_1859);
  INSERT INTO _t (nome, ok, info) VALUES ('2h: sab 18h59 (dentro da janela) -> lembrete sai', _r = _l, coalesce(_r::text, 'nada'));
  _l := pg_temp.enviado('L4', interval '2 hours 30 minutes');
  _r := pg_temp.rodar(SAB_1900);
  INSERT INTO _t (nome, ok, info) VALUES ('borda 19h: sab 19h00 -> nada sai', _r IS NULL, coalesce(_r::text, 'nada'));
  _r := pg_temp.rodar(SEG_2000);
  INSERT INTO _t (nome, ok, info) VALUES ('noite: seg 20h -> nada sai', _r IS NULL, coalesce(_r::text, 'nada'));
  -- 3) Domingo e antes das 9h; depois sai na abertura da janela (9h do próximo dia útil).
  _r := pg_temp.rodar(DOM_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('domingo 10h -> nada sai', _r IS NULL, coalesce(_r::text, 'nada'));
  _r := pg_temp.rodar(SEG_0859);
  INSERT INTO _t (nome, ok, info) VALUES ('seg 8h59 -> nada sai', _r IS NULL, coalesce(_r::text, 'nada'));
  _r := pg_temp.rodar(SEG_0900);
  INSERT INTO _t (nome, ok, info) VALUES ('2h: seg 9h00 (abertura) -> o lembrete que caiu fora da janela sai', _r = _l, coalesce(_r::text, 'nada'));

  -- 4) Só 1 lembrete.
  _r := pg_temp.rodar(SEG_1000);
  SELECT count(*) INTO _n FROM public.lead_aquecer_envios e JOIN public.lead_aquecer a ON a.id = e.aquecer_id
   WHERE a.lead_id = _l AND e.tipo = 'lembrete';
  INSERT INTO _t (nome, ok, info) VALUES ('so 1 lembrete por lead (rodada seguinte nao repete)', _r IS NULL AND _n <= 1, _n::text);

  -- 5) Demais travas com o prazo vencido: respondeu, SAIR, equipe mexeu.
  _l := pg_temp.enviado('L5', interval '3 hours');
  UPDATE public.lead_aquecer SET respondeu_em = now() - interval '1 hour' WHERE lead_id = _l AND estado = 'enviado';
  _r := pg_temp.rodar(SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('trava: respondeu -> sem lembrete', _r IS NULL, coalesce(_r::text, 'nada'));
  _l := pg_temp.enviado('L6', interval '3 hours');
  INSERT INTO public.lead_ia_optouts (organization_id, contato) VALUES (ORG, '15900000076') ON CONFLICT DO NOTHING;
  _r := pg_temp.rodar(SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('trava: pediu SAIR -> sem lembrete', _r IS NULL OR _r <> _l, coalesce(_r::text, 'nada'));
  _l := pg_temp.enviado('L7', interval '3 hours');
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, nota, autor_id)
  VALUES (ORG, _l, 'nota', 'equipe mexeu (teste)', '7dd997f7-2021-43ea-af9c-e758b826fcfd'::uuid);
  _r := pg_temp.rodar(SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('trava: equipe mexeu no lead -> sem lembrete', _r IS NULL, coalesce(_r::text, 'nada'));

  -- 6) O lembrete conta no limite diário do chip (15 = rampa cheia; aqui limite 1 para provar).
  _l := pg_temp.enviado('L8', interval '3 hours');
  UPDATE public.lead_config SET aquecer_limite_dia = 1, aquecer_rampa_inicio = 1 WHERE organization_id = ORG;
  UPDATE public.lead_aquecer_chips SET proximo_em = NULL WHERE numero = '15999990077';
  -- A suíte roda 2 vezes na mesma transação: tira do dia 23/11 os envios da passada anterior.
  UPDATE public.lead_aquecer_envios SET created_at = created_at - interval '60 days' WHERE chip_numero = '15999990077';
  INSERT INTO public.lead_aquecer_envios (organization_id, aquecer_id, tipo, texto, modo_real, chip_numero, status, created_at)
  SELECT ORG, a.id, 'primeira', 'teste', true, '15999990077', 'enviada', SEG_1000 - interval '1 hour'
    FROM public.lead_aquecer a WHERE a.lead_id = (SELECT v FROM _ids WHERE k = 'L1') LIMIT 1;
  SELECT count(*) INTO _n FROM public.lead_aquecer_preparar_chips(ARRAY['15999990077'], SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('limite do chip: com 1 de 1 usado no dia, o lembrete NAO sai', _n = 0, _n::text);
  UPDATE public.lead_config SET aquecer_limite_dia = 2, aquecer_rampa_inicio = 2 WHERE organization_id = ORG;
  SELECT count(*) INTO _n FROM public.lead_aquecer_preparar_chips(ARRAY['15999990077'], SEG_1000) p;
  SELECT count(*) INTO _n FROM public.lead_aquecer WHERE lead_id = _l AND estado = 'lembrete';
  INSERT INTO _t (nome, ok, info) VALUES ('2h: limite do chip com vaga -> sai 1 lembrete', _n = 1, _n::text);
  -- Intervalo: logo depois do envio, o chip só volta em 5-9 min (proximo_em) -> nada sai na mesma hora.
  UPDATE public.lead_config SET aquecer_limite_dia = 15, aquecer_rampa_inicio = 15 WHERE organization_id = ORG;
  _l := pg_temp.enviado('L9', interval '3 hours');
  SELECT count(*) INTO _n FROM public.lead_aquecer_preparar_chips(ARRAY['15999990077'], SEG_1000);
  INSERT INTO _t (nome, ok, info) VALUES ('intervalo: chip acabou de enviar -> nada sai na mesma rodada', _n = 0, _n::text);
  -- Vários vencidos ao mesmo tempo: 1 por rodada por chip (nunca todos de uma vez).
  UPDATE public.lead_aquecer SET estado = 'nao', finalizado_em = now() WHERE organization_id = ORG AND estado IN ('enviando', 'enviado', 'lembrete');
  INSERT INTO public.lead_aquecer (organization_id, lead_id, estado, modo_real, chip_numero, enviado_em)
  SELECT ORG, v, 'enviado', true, '15999990077', now() - interval '5 hours' FROM _ids WHERE k IN ('L10', 'L11', 'L12');
  _r := pg_temp.rodar(SEG_1000);
  SELECT count(*) INTO _n FROM public.lead_aquecer WHERE organization_id = ORG AND estado = 'lembrete';
  INSERT INTO _t (nome, ok, info) VALUES ('2h: 3 vencidos juntos -> 1 lembrete por rodada do chip', _r IS NOT NULL AND _n = 1, _n::text);

  -- 7) Frio NÃO muda: 3 dias depois do lembrete (ou 6 dias depois de um 1º envio sem lembrete).
  UPDATE public.lead_aquecer SET estado = 'nao', finalizado_em = now() WHERE organization_id = ORG AND estado IN ('enviando', 'enviado', 'lembrete', 'frio');
  INSERT INTO public.lead_aquecer (organization_id, lead_id, estado, modo_real, chip_numero, enviado_em, lembrete_em)
  VALUES (ORG, (SELECT v FROM _ids WHERE k = 'L10'), 'lembrete', true, '15999990077', now() - interval '3 days', now() - interval '2 days 23 hours'),
         (ORG, (SELECT v FROM _ids WHERE k = 'L11'), 'lembrete', true, '15999990077', now() - interval '4 days', now() - interval '3 days 1 hour');
  PERFORM pg_temp.rodar(SEG_1000);
  SELECT string_agg(k || '=' || a.estado, ',' ORDER BY k) INTO _x FROM public.lead_aquecer a JOIN _ids i ON i.v = a.lead_id
   WHERE a.organization_id = ORG AND i.k IN ('L10', 'L11') AND a.estado IN ('lembrete', 'frio');
  INSERT INTO _t (nome, ok, info) VALUES ('frio: lembrete ha 2d23h segue aguardando; ha 3d01h vira frio', _x = 'L10=lembrete,L11=frio', _x);
END $$;
