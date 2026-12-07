-- t_467ba5ff: cenários do retorno do aquecimento no modo reativação (lead_aquecer_retorno_receber), dados 100% fictícios
-- na "Agência A (fictícia)". Roda 2 vezes no runner (antes e depois da migration): current_setting('t.run') separa os
-- telefones e ids de mensagem. Pré-requisito: temp _t criada pelo runner.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  DONO uuid := '10000000-0000-4000-8000-000000000001';
  RUN text := current_setting('t.run');
  TOK text := 'tokReativaInteresseFicticio_0123456789abcdefghijk';
  LL uuid[] := ARRAY[]::uuid[]; _cv uuid; _id uuid; _j jsonb; _a public.lead_aquecer; _n int; _x text;
BEGIN
  -- Leads criados com a assistente DESLIGADA (o gatilho de 1ª mensagem não roda).
  UPDATE public.lead_config SET ia_ativa = false WHERE organization_id = A;
  FOR i IN 1..9 LOOP
    INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, created_at)
    VALUES (A, 'Teste Reativa Interesse ' || i, '1590000' || RUN || lpad(i::text, 3, '0'), 'outro',
            'c2s-reativ:teste-' || RUN || '-' || i || '-t467ba5ff', 'novo', 'venda', true, now() - interval '400 days')
    RETURNING id INTO _id;
    LL := LL || _id;
    INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo, encerrada_em, resumo)
    VALUES (A, _id, 'teste', 'parada', 'fim', now(), 'Conversa aberta pelo aquecimento de lead parado.') RETURNING id INTO _cv;
    INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, enviado_em, created_at)
    VALUES (A, _id, _cv, 'enviado', false, now() - interval '1 day', now() - interval '1 day');
    INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status, created_at)
    VALUES (A, _cv, 'ia', 'Oi! Aqui é a Victoria. Você ainda está procurando imóvel?', 'nao_enviada', now() - interval '1 day');
  END LOOP;
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.lead_config (organization_id) VALUES (A) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET reativo_dono_id = DONO, ia_corretor_passagem_id = DONO, ia_ativa = true, ia_canal = 'teste',
         aquecer_ativo = false, aquecer_reativacao = true, ia_canal_numero = '15911110000',
         aquecer_retorno_token_hash = encode(extensions.digest(TOK, 'sha256'), 'hex')
   WHERE organization_id = A;

  -- 1) Caso real: "Boa tarde" e depois "Já encontrei um" -> NÃO pode ficar em interesse.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-1a', 'telefone', '55' || '1590000' || RUN || '001', 'texto', 'Boa tarde'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[1];
  INSERT INTO _t (nome, ok, info) VALUES ('"Boa tarde" sozinho nao marca interesse', _a.estado = 'enviado', _a.estado || ' ' || _j::text);
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-1b', 'telefone', '55' || '1590000' || RUN || '001', 'texto', 'Já encontrei um'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[1];
  INSERT INTO _t (nome, ok, info) VALUES ('Boa tarde + Ja encontrei um = nao (ja comprou), fora de interesse',
    _a.estado = 'nao' AND _a.motivo = 'ja_comprou'
    AND (SELECT count(*) FROM public.lead_mensagens m WHERE m.conversa_id = _a.conversa_id AND m.autor = 'cliente') = 2,
    _a.estado || '/' || coalesce(_a.motivo, '-'));
  INSERT INTO _t (nome, ok, info) SELECT 'Boa tarde nao atribuiu o lead ao responsavel padrao', responsavel_id IS NULL, coalesce(responsavel_id::text, '-')
    FROM public.leads WHERE id = LL[1];

  -- 2) Caso real: "Obrigada não mais" -> não.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-2a', 'telefone', '55' || '1590000' || RUN || '002', 'texto', 'Obrigada não mais'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[2];
  INSERT INTO _t (nome, ok, info) VALUES ('Obrigada nao mais = nao', _a.estado = 'nao', _a.estado);

  -- 3) Dado antigo: já estava em interesse (retomado) e não distribuído; depois diz "Já encontrei um" -> sai da lista.
  UPDATE public.lead_aquecer SET estado = 'retomado', respondeu_em = now() - interval '2 hours', retomado_em = now() - interval '2 hours'
   WHERE lead_id = LL[3];
  UPDATE public.lead_conversas SET estado = 'ativa', passo = 'interesse', encerrada_em = NULL WHERE lead_id = LL[3];
  INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status, created_at)
  SELECT A, conversa_id, 'cliente', 'Boa tarde', 'recebida', now() - interval '2 hours' FROM public.lead_aquecer WHERE lead_id = LL[3];
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-3a', 'telefone', '55' || '1590000' || RUN || '003', 'texto', 'Já encontrei um'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[3];
  INSERT INTO _t (nome, ok, info) VALUES ('ja em interesse + Ja encontrei um = sai da lista (nao), assistente nao responde',
    _a.estado = 'nao' AND _a.motivo = 'ja_comprou' AND NOT coalesce((_j->>'responder')::boolean, true)
    AND (SELECT estado FROM public.lead_conversas WHERE id = _a.conversa_id) <> 'ativa',
    _a.estado || '/' || coalesce(_a.motivo, '-') || ' ' || _j::text);

  -- 4) "Sim, estou procurando casa" e depois "apartamento já comprei" -> fica em interesse (o dono decide).
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-4a', 'telefone', '55' || '1590000' || RUN || '004', 'texto', 'Sim, estou procurando casa terrea'));
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-4b', 'telefone', '55' || '1590000' || RUN || '004', 'texto', 'apartamento ja comprei'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[4];
  INSERT INTO _t (nome, ok, info) VALUES ('sim claro e depois "ja comprei" (outra coisa) = continua em interesse', _a.estado = 'retomado', _a.estado);

  -- 5) Cumprimento: a assistente pergunta de novo UMA vez; depois "Sim" = interesse.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-5a', 'telefone', '55' || '1590000' || RUN || '005', 'texto', 'Oi, boa tarde!!'));
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-5b', 'telefone', '55' || '1590000' || RUN || '005', 'texto', 'Quem é?'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[5];
  SELECT count(*) INTO _n FROM public.lead_mensagens m WHERE m.conversa_id = _a.conversa_id AND m.autor = 'sistema'
     AND m.texto LIKE '%ainda está procurando imóvel?';
  INSERT INTO _t (nome, ok, info) VALUES ('cumprimento: pergunta de novo 1 vez, lead segue aguardando',
    _a.estado = 'enviado' AND _n = 1 AND _a.respondeu_em IS NOT NULL, _a.estado || ' perguntas=' || _n);
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-5c', 'telefone', '55' || '1590000' || RUN || '005', 'texto', 'Sim, ainda procuro'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[5];
  INSERT INTO _t (nome, ok, info) SELECT 'depois do cumprimento, "Sim" = interesse com o responsavel padrao',
    _a.estado = 'retomado' AND l.responsavel_id = DONO, _a.estado || '/' || coalesce(l.responsavel_id::text, '-')
    FROM public.leads l WHERE l.id = LL[5];

  -- 6) Já distribuído a corretor: "já comprei" NÃO mexe (o corretor cuida).
  UPDATE public.lead_aquecer SET estado = 'retomado', respondeu_em = now() - interval '2 hours', retomado_em = now() - interval '2 hours'
   WHERE lead_id = LL[6];
  UPDATE public.leads SET reativo_distribuido_em = now() - interval '1 hour' WHERE id = LL[6];
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-6a', 'telefone', '55' || '1590000' || RUN || '006', 'texto', 'Já encontrei um'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[6];
  INSERT INTO _t (nome, ok, info) VALUES ('ja distribuido + ja encontrei = nao mexe', _a.estado = 'retomado', _a.estado);

  -- 7) Pergunta sobre o imóvel continua indo para interesse (não é cumprimento).
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-7a', 'telefone', '55' || '1590000' || RUN || '007', 'texto', 'Qual valor'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[7];
  INSERT INTO _t (nome, ok, info) VALUES ('pergunta sobre o imovel ("Qual valor") continua interesse', _a.estado = 'retomado', _a.estado);

  -- 8) Revisão do PR #529: 1ª resposta com intenção de busca + "já comprei" no MESMO texto -> interesse (não descarta).
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-8a', 'telefone', '55' || '1590000' || RUN || '008', 'texto', 'estou procurando casa, apartamento já comprei'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[8];
  INSERT INTO _t (nome, ok, info) VALUES ('1a resposta "estou procurando casa, apartamento ja comprei" = interesse (nao descarta)',
    _a.estado = 'retomado' AND _a.motivo IS NULL, _a.estado || '/' || coalesce(_a.motivo, '-'));

  -- 9) Revisão do PR #529: já em interesse (não distribuído), manda a MESMA frase -> continua em interesse.
  UPDATE public.lead_aquecer SET estado = 'retomado', respondeu_em = now() - interval '2 hours', retomado_em = now() - interval '2 hours'
   WHERE lead_id = LL[9];
  UPDATE public.lead_conversas SET estado = 'ativa', passo = 'interesse', encerrada_em = NULL WHERE lead_id = LL[9];
  INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status, created_at)
  SELECT A, conversa_id, 'cliente', 'Boa tarde', 'recebida', now() - interval '2 hours' FROM public.lead_aquecer WHERE lead_id = LL[9];
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-9a', 'telefone', '55' || '1590000' || RUN || '009', 'texto', 'estou procurando casa, apartamento já comprei'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[9];
  INSERT INTO _t (nome, ok, info) VALUES ('ja em interesse + "estou procurando casa, apartamento ja comprei" = continua em interesse',
    _a.estado = 'retomado' AND (SELECT estado FROM public.lead_conversas WHERE id = _a.conversa_id) = 'ativa',
    _a.estado || ' ' || _j::text);
END $$;
