-- t_7e41ecca: corretor/colega que responde à Reativação NÃO vira interesse. Dados 100% fictícios na "Agência A (fictícia)".
-- Roda 2 vezes no runner (antes e depois da migration): current_setting('t.run') separa telefones e ids de mensagem.
-- Pré-requisito: temp _t criada pelo runner.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  DONO uuid := '10000000-0000-4000-8000-000000000001';
  RUN text := current_setting('t.run');
  TOK text := 'tokReativaCorretorFicticio_0123456789abcdefghijklm';
  LL uuid[] := ARRAY[]::uuid[]; _cv uuid; _id uuid; _j jsonb; _a public.lead_aquecer; _n int; _txt text;
  REAL text := 'Bom dia Victoria. Obrigado por sua mensagem.  Sou seu colega, corretor, admirador da sua empresa Única Escolha. '
            || 'Trabalho Cidade Um e região de Cidade Dois. Se precisar de imóvel aqui me chame.  Devo ter pego um imóvel seu em '
            || 'pesquisa,  não lembro qual foi este imóvel. Grande abraço.';
BEGIN
  UPDATE public.lead_config SET ia_ativa = false WHERE organization_id = A;
  FOR i IN 1..5 LOOP
    INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, created_at)
    VALUES (A, 'Teste Reativa Corretor ' || i, '1580000' || RUN || lpad(i::text, 3, '0'), 'outro',
            'c2s-reativ:teste-' || RUN || '-' || i || '-t7e41ecca', 'novo', 'venda', true, now() - interval '400 days')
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

  -- 1) Caso real (07/12): colega corretor -> "nao" motivo corretor, sem interesse, sem convite, despedida cordial.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-c1', 'telefone', '55' || '1580000' || RUN || '001', 'texto', REAL));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[1];
  SELECT m.texto INTO _txt FROM public.lead_mensagens m WHERE m.id = _a.saida_msg_id;
  INSERT INTO _t (nome, ok, info) SELECT 'Corretor colega (frase real) = nao/corretor, fora de interesse',
    _a.estado = 'nao' AND _a.motivo IS NOT DISTINCT FROM 'corretor' AND l.responsavel_id IS NULL,
    _a.estado || '/' || coalesce(_a.motivo, '-') || ' resp=' || coalesce(l.responsavel_id::text, '-')
    FROM public.leads l WHERE l.id = LL[1];
  INSERT INTO _t (nome, ok, info) VALUES ('Corretor: despedida cordial, sem convite do treinamento e sem oferecer busca',
    _txt IS NOT NULL AND _txt NOT ILIKE '%treinamento%' AND _txt NOT ILIKE '%procurando%' AND _txt ILIKE '%abraço%'
    AND _a.convite_em IS NULL AND NOT coalesce((_j->>'responder')::boolean, true),
    coalesce(_txt, '-'));
  INSERT INTO _t (nome, ok, info) SELECT 'Corretor: nao e opt-out (lead_aquecer.estado <> optout)', _a.estado <> 'optout', _a.estado;

  -- 2) Regra de Denis (NÃO mudar): adiar a compra continua interesse.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-c2', 'telefone', '55' || '1580000' || RUN || '002', 'texto', 'Vou deixar pro ano que vem, obrigado'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[2];
  INSERT INTO _t (nome, ok, info) VALUES ('"Vou deixar pro ano que vem, obrigado" continua interesse', _a.estado = 'retomado', _a.estado);

  -- 3) Exceção: corretor que procura imóvel PARA SI segue a regra de interesse.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-c3', 'telefone', '55' || '1580000' || RUN || '003', 'texto', 'Sou corretor, mas estou procurando casa para mim'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[3];
  INSERT INTO _t (nome, ok, info) VALUES ('corretor que procura casa para si = interesse', _a.estado = 'retomado', _a.estado);

  -- 4) "Sim, sou corretor da imobiliária X" (sem busca para si) = nao/corretor.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-c4', 'telefone', '55' || '1580000' || RUN || '004', 'texto', 'Sim, sou da imobiliária Casa Boa, CRECI 12345'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[4];
  INSERT INTO _t (nome, ok, info) VALUES ('"Sim, sou da imobiliaria X, CRECI" = nao/corretor',
    _a.estado = 'nao' AND _a.motivo IS NOT DISTINCT FROM 'corretor', _a.estado || '/' || coalesce(_a.motivo, '-'));

  -- 5) Revisão do PR #530: busca PARA SI com "cliente" em outro trecho = interesse (retomado), não corretor.
  _j := public.lead_aquecer_retorno_receber(TOK, jsonb_build_object('id', RUN || '-c5', 'telefone', '55' || '1580000' || RUN || '005',
          'texto', 'Sou corretor, trabalho com imóveis e estou procurando casa para mim; meu cliente também quer apartamento'));
  SELECT * INTO _a FROM public.lead_aquecer WHERE lead_id = LL[5];
  INSERT INTO _t (nome, ok, info) VALUES ('corretor que procura casa para si e cita cliente = interesse (retomado)',
    _a.estado = 'retomado', _a.estado || '/' || coalesce(_a.motivo, '-'));
END $$;
