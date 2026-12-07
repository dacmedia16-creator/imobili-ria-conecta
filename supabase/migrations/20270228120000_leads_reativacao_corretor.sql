-- t_7e41ecca (Denis 07/12/2026, tópico 6238): na Reativação, corretor/colega que responde ia para "Responderam com
-- interesse". Caso real: "Sou seu colega, corretor ... Se precisar de imóvel aqui me chame." (resposta_tipo = 'outro').
--  * lead_aquecer_corretor(texto): a pessoa se apresenta como corretor/colega/parceiro/imobiliária/CRECI/"se precisar de
--    imóvel me chame". Exceção: busca ativa para si no mesmo texto (segue a regra de interesse de antes).
--  * lead_aquecer_retorno_receber (só modo reativação, 1ª resposta): corretor fecha como "nao", motivo 'corretor', sem
--    opt-out, sem convite do treinamento; a assistente se despede com cordialidade (sem oferecer ajuda na busca).
--  * lead_aquecer_motivo_nao: + 'corretor'; lead_aquecer_saida_texto: + despedida do corretor; CHECK do motivo + 'corretor'.
--  * NÃO muda: adiar a compra ("vou deixar pro ano que vem") continua interesse; resposta_tipo não muda.
-- Rollback: docs/sql/rollback/20270228120000_leads_reativacao_corretor.rollback.sql
BEGIN;

ALTER TABLE public.lead_aquecer DROP CONSTRAINT IF EXISTS lead_aquecer_motivo_check;
ALTER TABLE public.lead_aquecer ADD CONSTRAINT lead_aquecer_motivo_check
  CHECK (motivo IN ('ja_comprou', 'desistiu', 'sem_interesse', 'corretor'));

-- t_7e41ecca: a pessoa se apresenta como corretor/colega/imobiliária (não é comprador). Recebe o texto CRU.
-- Exceção: busca ativa para si no mesmo texto ("sou corretor e estou procurando casa para mim") NÃO conta; busca
-- "para cliente" conta como corretor. Só 1ª pessoa: "meu corretor", "já tenho corretor", "Corretor?" não contam.
-- Revisão do PR #530: intenção explícita de compra PARA SI ("para mim", "uso próprio", "pra minha família") vale mesmo
-- que "cliente" apareça em outro trecho ("... casa para mim; meu cliente também quer apartamento" = não é corretor).
CREATE OR REPLACE FUNCTION public.lead_aquecer_corretor(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT NOT (public.lead_aquecer_busca_ativa(n)
              AND (n !~ 'client'
                OR n ~ '(^|\W)((para|pra|pro) (mim|nos|eu morar|a gente( morar)?|(o |a )?(meu|minha|nosso|nossa) (proprio uso|uso|familia|moradia|filho|filha|esposa|marido|mae|pai))|(para |pra )?(uso|moradia) propri[oa])\M'))
     AND (n ~ '(^|\W)sou (o |a |um |uma |seu |sua |tambem |tb )?(colega|corretor|corretora|parceir[oa]|agente imobiliari[oa]|consultora? imobiliari[oa])\M'
       OR n ~ '(^|\W)(sou|trabalho|atuo) (d[ao]|na|no|pela|pelo) (imobiliaria|re ?max)\M'
       OR n ~ '(^|\W)sou d[ao] (\w+ ){1,3}(imoveis|imobiliaria)\M'
       OR n ~ '(^|\W)(trabalho|trabalhamos|atuo|atuamos) (com (venda de |vendas de |locacao de )?imoveis|no (ramo|mercado) imobiliario|como corret|com corretagem)'
       OR n ~ '(^|\W)creci\M'
       OR n ~ '(^|\W)((minha|nossa) imobiliaria|tenho (uma )?imobiliaria)\M'
       -- oferta de corretor ("se precisar de imóvel aqui me chame"); "se precisar de imóvel eu te procuro" (cliente) NÃO
       OR n ~ '(^|\W)se (precisar|precisarem) de (algum |um |uma )?(imovel|imoveis)( (aqui|na regiao|nessa regiao|por aqui|por la))?[\s,.!]*(me (chame|chama|procure|procura|avise|avisa)|conte comigo|estou a disposicao)')
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
$function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_motivo_nao(_t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN public.lead_aquecer_corretor(_t) THEN 'corretor'
    WHEN n ~ 'ja (comprei|compramos|comprou|aluguei|alugamos|achei|encontrei|encontramos|fechei|fechamos|consegui|finalizei|finalizamos|adquiri|adquirimos|tenho|temos)|(acabei|acabamos) de (comprar|fechar|adquirir)|(finalizei|finalizamos) a compra|fech(ei|amos) (o )?negocio' THEN 'ja_comprou'
    WHEN n ~ '(desisti|desistimos|nao procuro mais|nao preciso mais|nao (estou|to|tou|esta|estamos) (mais )?procurando|nao (estou|to|tou|estamos) mais|(dei|demos) (um tempo|uma pausa))' THEN 'desistiu'
    ELSE 'sem_interesse' END
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
$function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_saida_texto(_cls text, _motivo text, _convite boolean, _org text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN _cls = 'nao' AND _motivo = 'corretor' THEN 'Obrigada pelo retorno e pela gentileza! Anotado aqui. Um grande abraço e bons negócios!'
    WHEN _cls = 'optout' AND _convite THEN 'Pronto, já tirei seu contato da nossa lista e você não vai mais receber mensagens nossas. ' || format('Só aproveitando: se você conhece alguém que queira trabalhar no mercado imobiliário, a %s está selecionando pessoas para o próximo treinamento. Se quiser indicar, é só responder aqui.', coalesce(nullif(btrim(_org), ''), 'imobiliária')) || ' Obrigada!'
    WHEN _cls = 'optout' THEN 'Pronto, já tirei seu contato da nossa lista e você não vai mais receber mensagens nossas. Obrigada!'
    WHEN _cls = 'nao' AND _convite THEN
      CASE WHEN _motivo = 'ja_comprou' THEN 'Que bom que deu certo, obrigada por me avisar! '
           ELSE 'Entendi, obrigada por me avisar! ' END
      || format('Só aproveitando: se você conhece alguém que queira trabalhar no mercado imobiliário, a %s está selecionando pessoas para o próximo treinamento. Se quiser indicar, é só responder aqui.', coalesce(nullif(btrim(_org), ''), 'imobiliária'))
    WHEN _cls = 'nao' AND _motivo = 'ja_comprou' THEN 'Que bom que deu certo, obrigada por me avisar!'
    WHEN _cls = 'nao' THEN 'Entendi, obrigada por me avisar!'
    ELSE NULL END
$function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_retorno_receber(_token text, _msg jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.lead_config; _k public.lead_aquecer_chips; _num text; _ok boolean; _id text; _chave text; _tipo text; _texto text; _ev bigint;
  _a public.lead_aquecer; _cv public.lead_conversas; _cls text; _ctx jsonb; _n integer;
  _l public.leads; _conv boolean; _st text; _mid uuid; _txt text; _ia text; _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _token IS NULL OR _token !~ '^[A-Za-z0-9_-]{40,64}$' THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT * INTO _k FROM public.lead_aquecer_chips WHERE retorno_token_hash = encode(extensions.digest(_token, 'sha256'), 'hex');
  IF _k.id IS NOT NULL THEN
    SELECT * INTO _c FROM public.lead_config WHERE organization_id = _k.organization_id FOR UPDATE;
    _num := _k.numero;
  ELSE
    -- Link antigo da imobiliária (sem chip cadastrado na tabela nova: modo teste).
    SELECT * INTO _c FROM public.lead_config
     WHERE aquecer_retorno_token_hash = encode(extensions.digest(_token, 'sha256'), 'hex') FOR UPDATE;
    _num := _c.aquecer_chip_numero;
  END IF;
  IF _c.organization_id IS NULL THEN RETURN jsonb_build_object('r', 'token'); END IF;
  SELECT (m.enabled AND o.status = 'ativa') INTO _ok FROM public.organization_modules m
    JOIN public.organizations o ON o.id = m.organization_id
   WHERE m.organization_id = _c.organization_id AND m.module = 'leads';
  IF NOT coalesce(_ok, false) OR NOT _c.ia_ativa THEN RETURN jsonb_build_object('r', 'desligada'); END IF;
  IF _msg IS NULL OR jsonb_typeof(_msg) <> 'object' THEN RETURN jsonb_build_object('r', 'invalido'); END IF;
  IF coalesce(_msg->>'grupo', '') = 'true' OR coalesce(_msg->>'status', '') = 'true' OR coalesce(_msg->>'proprio', '') = 'true' THEN
    RETURN jsonb_build_object('r', 'ignorado');
  END IF;
  _id := btrim(coalesce(_msg->>'id', ''));
  IF char_length(_id) NOT BETWEEN 1 AND 200 THEN RETURN jsonb_build_object('r', 'invalido'); END IF;
  _chave := (public.lead_ia_contatos(_msg->>'telefone', NULL))[1];
  IF _chave IS NULL OR _chave !~ '^[0-9]{10,11}$' OR _chave = _c.ia_canal_numero OR _chave = _c.aquecer_chip_numero
     OR EXISTS (SELECT 1 FROM public.lead_aquecer_chips k2 WHERE k2.numero = _chave) THEN
    RETURN jsonb_build_object('r', 'ignorado');
  END IF;
  _tipo := CASE WHEN _msg->>'tipo' = 'midia' THEN 'midia' ELSE 'texto' END;
  _texto := left(btrim(coalesce(_msg->>'texto', '')), 1000);
  IF _tipo = 'texto' AND _texto = '' THEN RETURN jsonb_build_object('r', 'ignorado'); END IF;
  -- Dedup: o chip 1 mantém a chave antiga (ids já registrados continuam valendo); os demais usam o número do chip.
  INSERT INTO public.lead_ia_retorno_eventos (organization_id, externo_hash, resultado)
  VALUES (_c.organization_id, encode(extensions.digest(_c.organization_id::text || ':aquecer:'
            || CASE WHEN _num IS NULL OR _num = _c.aquecer_chip_numero THEN '' ELSE _num || ':' END || _id, 'sha256'), 'hex'), 'recebido')
  ON CONFLICT (organization_id, externo_hash) DO NOTHING RETURNING id INTO _ev;
  IF _ev IS NULL THEN RETURN jsonb_build_object('r', 'duplicado'); END IF;
  SELECT a.* INTO _a FROM public.lead_aquecer a JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
   WHERE a.organization_id = _c.organization_id AND NOT l.simulado AND a.enviado_em IS NOT NULL
     AND (NOT a.modo_real OR a.chip_numero = _num)
     AND _chave = ANY (public.lead_ia_contatos(l.telefone, NULL))
     AND (a.estado IN ('enviado', 'lembrete', 'retomado')
          OR (a.estado IN ('nao', 'frio') AND a.finalizado_em > now() - interval '30 days')
          -- t_5fcada08: quem recebeu o convite do treinamento pode responder com uma indicação (30 dias).
          OR (_c.aquecer_reativacao AND a.estado = 'optout' AND a.convite_em > now() - interval '30 days'))
   ORDER BY a.created_at DESC LIMIT 1
   FOR UPDATE OF a;
  IF _a.id IS NULL THEN
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'desconhecido' WHERE id = _ev;
    RETURN jsonb_build_object('r', 'desconhecido');
  END IF;
  PERFORM 1 FROM public.leads WHERE id = _a.lead_id FOR UPDATE;
  SELECT * INTO _cv FROM public.lead_conversas WHERE id = _a.conversa_id FOR UPDATE;
  IF _cv.id IS NULL THEN
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'desconhecido' WHERE id = _ev;
    RETURN jsonb_build_object('r', 'desconhecido');
  END IF;
  _texto := CASE WHEN _tipo = 'midia' AND _texto = '' THEN '[áudio ou arquivo recebido]' ELSE _texto END;
  _ia := coalesce(nullif(btrim(_c.ia_nome), ''), 'Victoria');
  -- t_5fcada08: resposta ao convite do treinamento (depois do SAIR ou do "não"). A assistente NÃO responde e NÃO chama
  -- o indicado: só registra e leva o lead ao responsável padrão com o rótulo. SAIR aqui = saída sem repetir o convite.
  -- Exceção: quem disse "não" e agora diz que ainda procura imóvel (sem falar de indicação) segue o fluxo normal (retoma).
  IF _c.aquecer_reativacao AND _a.convite_em IS NOT NULL AND _a.estado IN ('nao', 'optout')
     AND NOT (_a.estado = 'nao' AND _tipo = 'texto' AND public.lead_aquecer_resposta_tipo(_texto) = 'sim'
              AND public.lead_ia_norm(_texto) !~ '(conhec|indic|trein|trabalh|curso|vaga|amig|parent|filh|irm|prim[oa]|sobrinh|espos|marid|namorad|vizinh|colega)') THEN
    SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
    _ctx := public.lead_ia_registrar_cliente(_cv.id, _texto, 'recebida');
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'ok', conversa_id = _cv.id WHERE id = _ev;
    IF _tipo = 'texto' AND public.lead_ia_e_optout(_texto) THEN
      IF _a.estado = 'nao' THEN
        _txt := public.lead_aquecer_saida_texto('optout', NULL, false, public.lead_ia_org_nome(_c.organization_id));
        INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
        VALUES (_a.organization_id, _cv.id, 'sistema', _txt,
                CASE WHEN _a.modo_real AND _c.aquecer_ativo THEN 'pendente' ELSE 'nao_enviada' END) RETURNING id INTO _mid;
        UPDATE public.lead_aquecer SET estado = 'optout', saida_msg_id = _mid, finalizado_em = now(), updated_at = now() WHERE id = _a.id;
        INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
        VALUES (_a.organization_id, _a.lead_id, 'ia', 'aquecer_optout', 'Aquecimento: o cliente pediu para não receber mais mensagens (SAIR). Confirmação enviada, sem repetir o convite.');
        PERFORM public.lead_aquecer_freio(_c.organization_id, CASE WHEN _a.modo_real THEN _a.chip_numero END);
      END IF;
    ELSIF _a.indicacao_em IS NULL AND (_tipo = 'midia' OR public.lead_aquecer_indicacao(_texto)) THEN
      UPDATE public.lead_aquecer SET indicacao_em = now(), updated_at = now() WHERE id = _a.id;
      IF (_l.responsavel_id IS NULL OR _l.responsavel_id = _c.ia_corretor_passagem_id)
         AND public.lead_pode_ser_responsavel(_c.ia_corretor_passagem_id, _c.organization_id) THEN
        UPDATE public.leads SET responsavel_id = _c.ia_corretor_passagem_id, atribuido_em = coalesce(atribuido_em, now()),
               aceito_em = coalesce(aceito_em, now()), sem_prazo = true, no_banco_desde = NULL,
               tentativas_aceite = greatest(tentativas_aceite, 1),
               proximo_contato_em = _hoje, proximo_contato_motivo = 'Indicação treinamento/recrutamento', updated_at = now()
         WHERE id = _l.id;
      ELSE
        UPDATE public.leads SET proximo_contato_em = _hoje, proximo_contato_motivo = 'Indicação treinamento/recrutamento', updated_at = now()
         WHERE id = _l.id;
      END IF;
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
      VALUES (_a.organization_id, _a.lead_id, 'ia', 'indicacao_treinamento',
              left('Indicação treinamento/recrutamento (a ' || _ia || ' não chamou o indicado). O cliente respondeu: ' || _texto, 2000));
      PERFORM public.lead_notificar(coalesce(CASE WHEN _l.responsavel_id IS NULL OR _l.responsavel_id = _c.ia_corretor_passagem_id
                                                  THEN _c.ia_corretor_passagem_id END, _l.responsavel_id),
        _c.organization_id, 'Indicação treinamento/recrutamento',
        left('Lead "' || coalesce(_l.nome, '') || '" respondeu ao convite do treinamento. Veja em Meus leads.', 500));
    END IF;
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id);
  END IF;
  -- t_467ba5ff: classificação da resposta.
  --  * Ainda sem interesse marcado: classifica como antes (sim/nao/optout/outro).
  --  * Já em "Responderam com interesse" (retomado) e ainda no Reativo: se o cliente disser que já comprou/encontrou ou
  --    não procura mais, vira "nao" e sai da lista (mesmo caminho da 1ª resposta "não"). Não vale se ele já tinha dito
  --    um "sim" claro nesta retomada (ex.: "procuro casa" e depois "apartamento já comprei"): aí fica com o dono.
  _cls := NULL;
  -- O cliente escreveu de novo: a pergunta repetida que ainda não saiu (chip pausado, fila) não sai mais.
  IF _a.saida_msg_id IS NOT NULL AND _a.estado <> 'retomado' THEN
    UPDATE public.lead_mensagens SET status = 'nao_enviada'
     WHERE id = _a.saida_msg_id AND status = 'pendente' AND autor = 'sistema'
       AND texto LIKE '%Só para eu entender: você ainda está procurando imóvel?';
  END IF;
  IF _a.estado <> 'retomado' THEN
    _cls := CASE WHEN _tipo = 'midia' THEN 'outro' ELSE public.lead_aquecer_resposta_tipo(_texto) END;
    -- t_7e41ecca: corretor/colega/imobiliária não é comprador: "nao" (motivo corretor), sem convite.
    IF _c.aquecer_reativacao AND _tipo = 'texto' AND _cls IN ('outro', 'sim') AND public.lead_aquecer_corretor(_texto) THEN
      _cls := 'nao';
    END IF;
  ELSIF _c.aquecer_reativacao AND _tipo = 'texto' AND public.lead_aquecer_desistencia(_texto) THEN
    SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
    IF _l.reativacao AND _l.reativo_distribuido_em IS NULL AND _l.etapa NOT IN ('perdido', 'ganho') AND _l.sale_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.lead_mensagens m WHERE m.conversa_id = _cv.id AND m.autor = 'cliente'
                        AND m.created_at >= coalesce(_a.retomado_em, _a.respondeu_em, _a.enviado_em) - interval '1 minute'
                        AND public.lead_aquecer_resposta_tipo(m.texto) = 'sim') THEN
      _cls := 'nao';
    END IF;
  END IF;
  IF _cls IN ('optout', 'nao') THEN
    IF _cv.estado = 'ativa' THEN
      UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', encerrada_em = now(), updated_at = now() WHERE id = _cv.id;
    END IF;
    _ctx := public.lead_ia_registrar_cliente(_cv.id, _texto, 'recebida');
    UPDATE public.lead_aquecer SET estado = _cls, motivo = CASE WHEN _cls = 'nao' THEN public.lead_aquecer_motivo_nao(_texto) END,
           respondeu_em = coalesce(respondeu_em, now()), finalizado_em = now(), updated_at = now()
     WHERE id = _a.id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_a.organization_id, _a.lead_id, 'ia', 'aquecer_' || _cls,
            CASE WHEN _cls = 'optout' THEN 'Aquecimento: o cliente pediu para não receber mais mensagens (SAIR).'
                 WHEN public.lead_aquecer_motivo_nao(_texto) = 'corretor' THEN 'Reativação: a pessoa se identificou como corretor/colega (não é comprador). Encerrado, sem convite do treinamento.'
                 WHEN _a.estado = 'retomado' THEN 'Reativação: depois de responder, o cliente disse que não procura mais imóvel ('
                      || replace(public.lead_aquecer_motivo_nao(_texto), '_', ' ') || '). Saiu de "Responderam com interesse".'
                 ELSE 'Aquecimento: o cliente respondeu que não procura mais imóvel ('
                      || replace(public.lead_aquecer_motivo_nao(_texto), '_', ' ') || '). Encerrado.' END);
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'ok', conversa_id = _cv.id WHERE id = _ev;
    -- t_5fcada08: UMA resposta (confirmação do SAIR / agradecimento do "não") com o convite do treinamento, no máximo
    -- 1 convite por telefone. Não conta no limite diário (não é lead_aquecer_envios) e sai pelo MESMO chip.
    IF _c.aquecer_reativacao AND (_cls = 'optout' OR _a.estado IS DISTINCT FROM 'nao') THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      _conv := NOT public.lead_aquecer_convite_usado(_l.telefone)
               AND (_cls = 'optout' OR public.lead_aquecer_motivo_nao(_texto) <> 'corretor');
      _txt := public.lead_aquecer_saida_texto(_cls, public.lead_aquecer_motivo_nao(_texto), _conv, public.lead_ia_org_nome(_c.organization_id));
      IF _txt IS NOT NULL THEN
        INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
        VALUES (_a.organization_id, _cv.id, 'sistema', _txt,
                CASE WHEN _a.modo_real AND _c.aquecer_ativo THEN 'pendente' ELSE 'nao_enviada' END) RETURNING id INTO _mid;
        UPDATE public.lead_aquecer SET saida_msg_id = _mid, convite_em = CASE WHEN _conv THEN now() END, updated_at = now()
         WHERE id = _a.id;
      END IF;
    END IF;
    IF _cls = 'optout' THEN
      PERFORM public.lead_aquecer_freio(_c.organization_id, CASE WHEN _a.modo_real THEN _a.chip_numero END);
    END IF;
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id);
  END IF;
  -- t_467ba5ff: na reativação, cumprimento/"quem é?"/"ok"/resposta automática de empresa NÃO é interesse. Registra a
  -- mensagem, o lead segue em "Aguardando" e a assistente pergunta de novo, UMA vez, se ainda procura imóvel (mesmo
  -- caminho da resposta única de saída: mesmo chip, sem contar no limite diário). Quem estava em "nao" fica em "nao".
  -- Áudio/arquivo e pergunta sobre o imóvel ("qual valor?", "aceita permuta?") seguem como antes (vão para o dono).
  IF _a.estado <> 'retomado' AND _c.aquecer_reativacao AND _tipo = 'texto' AND _cls = 'outro'
     AND public.lead_aquecer_neutra(_texto) THEN
    _ctx := public.lead_ia_registrar_cliente(_cv.id, _texto, 'recebida');
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'ok', conversa_id = _cv.id WHERE id = _ev;
    IF _ctx->>'estado' = 'optout' OR _a.estado = 'nao' THEN
      RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id);
    END IF;
    UPDATE public.lead_aquecer SET respondeu_em = coalesce(respondeu_em, now()), updated_at = now() WHERE id = _a.id;
    IF NOT EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = _a.lead_id AND e.tipo = 'ia'
                    AND e.para = 'aquecer_repergunta' AND e.created_at >= _a.created_at) THEN
      _txt := format('Oi! Aqui é a %s, da %s. Só para eu entender: você ainda está procurando imóvel?',
                     _ia, coalesce(nullif(btrim(public.lead_ia_org_nome(_c.organization_id)), ''), 'imobiliária'));
      INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
      VALUES (_a.organization_id, _cv.id, 'sistema', _txt,
              CASE WHEN _a.modo_real AND _c.aquecer_ativo THEN 'pendente' ELSE 'nao_enviada' END) RETURNING id INTO _mid;
      UPDATE public.lead_aquecer SET saida_msg_id = _mid, updated_at = now() WHERE id = _a.id;
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
      VALUES (_a.organization_id, _a.lead_id, 'ia', 'aquecer_repergunta',
              'Reativação: o cliente respondeu só com cumprimento/sem dizer se procura imóvel. A ' || _ia
              || ' perguntou de novo; ainda não conta como interesse.');
    ELSE
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
      VALUES (_a.organization_id, _a.lead_id, 'ia', 'aquecer_neutra',
              'Reativação: o cliente respondeu de novo sem dizer se procura imóvel. Segue em "Aguardando".');
    END IF;
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id);
  END IF;
  IF _a.estado <> 'retomado' THEN
    UPDATE public.lead_conversas
       SET estado = 'ativa', passo = 'interesse', motivo_fim = NULL, encerrada_em = NULL,
           canal = CASE WHEN _a.modo_real THEN 'ziontalk' ELSE canal END,
           primeira_enviada_em = coalesce(primeira_enviada_em, _a.enviado_em, now()),
           dados = dados || jsonb_build_object('aquecer', true), updated_at = now()
     WHERE id = _cv.id;
    UPDATE public.lead_aquecer SET estado = 'retomado', motivo = NULL, respondeu_em = coalesce(respondeu_em, now()),
           retomado_em = now(), finalizado_em = NULL, updated_at = now()
     WHERE id = _a.id;
    -- t_5fcada08: interesse em imóvel no modo reativação: o lead vai já para o responsável padrão (aceito, sem prazo de
    -- aceite, nunca para o banco), com o resumo; sem WhatsApp a corretor (c2s_aviso_whats/ia_aviso_corretor_whats).
    IF _c.aquecer_reativacao THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      IF _l.responsavel_id IS NULL AND public.lead_pode_ser_responsavel(_c.ia_corretor_passagem_id, _c.organization_id) THEN
        UPDATE public.leads SET responsavel_id = _c.ia_corretor_passagem_id, atribuido_em = now(), aceito_em = now(),
               sem_prazo = true, no_banco_desde = NULL, tentativas_aceite = tentativas_aceite + 1, updated_at = now()
         WHERE id = _l.id;
        INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
        VALUES (_a.organization_id, _l.id, 'atribuido', _c.ia_corretor_passagem_id::text,
                'Reativação C2S: o cliente respondeu com interesse; lead no painel do responsável padrão, sem prazo de aceite e sem aviso ao corretor.');
        INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
        VALUES (_a.organization_id, _l.id, 'nota', 'resumo_reativacao',
                left('Resumo da reativação: lead de venda arquivado na C2S' || coalesce(' (imóvel ' || nullif(btrim(_l.anuncio_codigo), '') || ')', '')
                     || '. A ' || _ia || ' perguntou em ' || to_char(_a.enviado_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM')
                     || ' se o cliente ainda procura imóvel. Resposta: "' || public.lead_ia_mascarar(_texto) || '". A ' || _ia
                     || ' continua a conversa por aqui; veja a conversa completa abaixo.', 2000));
        PERFORM public.lead_notificar(_c.ia_corretor_passagem_id, _c.organization_id, 'Lead reativado com interesse',
          left('Lead "' || coalesce(_l.nome, '') || '" respondeu à reativação com interesse. Já está em Meus leads, com o resumo.', 500));
      END IF;
    END IF;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_a.organization_id, _a.lead_id, 'ia', 'aquecer_retomado',
            'Aquecimento: o cliente respondeu e voltou a procurar imóvel. A '
            || coalesce(nullif(btrim(_c.ia_nome), ''), 'IA') || ' retomou a conversa.');
  END IF;
  _ctx := public.lead_ia_registrar_cliente(_cv.id, _texto, 'recebida');
  UPDATE public.lead_ia_retorno_eventos SET resultado = 'ok', conversa_id = _cv.id WHERE id = _ev;
  IF _ctx->>'estado' = 'optout' THEN
    UPDATE public.lead_aquecer SET estado = 'optout', finalizado_em = now(), updated_at = now() WHERE id = _a.id;
    IF _c.aquecer_reativacao THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      _conv := NOT public.lead_aquecer_convite_usado(_l.telefone);
      _txt := public.lead_aquecer_saida_texto('optout', NULL, _conv, public.lead_ia_org_nome(_c.organization_id));
      _st := CASE WHEN _a.modo_real AND _c.aquecer_ativo THEN 'pendente' ELSE 'nao_enviada' END;
      SELECT id INTO _mid FROM public.lead_mensagens WHERE conversa_id = _cv.id AND autor = 'sistema' AND created_at = now()
         AND texto LIKE 'Pronto, você não vai mais receber mensagens nossas%' ORDER BY id LIMIT 1;
      IF _mid IS NOT NULL THEN
        UPDATE public.lead_mensagens SET texto = _txt, status = _st WHERE id = _mid;
      ELSE
        INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
        VALUES (_a.organization_id, _cv.id, 'sistema', _txt, _st) RETURNING id INTO _mid;
      END IF;
      UPDATE public.lead_aquecer SET saida_msg_id = _mid, convite_em = CASE WHEN _conv THEN now() END WHERE id = _a.id;
    END IF;
    PERFORM public.lead_aquecer_freio(_c.organization_id, CASE WHEN _a.modo_real THEN _a.chip_numero END);
  END IF;
  IF _ctx->>'estado' IS DISTINCT FROM 'ativa' THEN
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id);
  END IF;
  -- Aquecimento desligado, imobiliária pausada ou ESTE chip pausado: registra, mas a assistente não responde pelo chip.
  IF NOT _c.aquecer_ativo OR _c.aquecer_pausado_em IS NOT NULL OR _k.pausado_em IS NOT NULL THEN
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id, 'pausado', true);
  END IF;
  PERFORM public.lead_ia_encaminhar_cedo(_cv.id);
  SELECT count(*) INTO _n FROM public.lead_mensagens WHERE conversa_id = _cv.id AND autor = 'ia'
     AND created_at >= coalesce(_a.retomado_em, now());
  IF _n >= _c.ia_resp_max_conversa THEN
    PERFORM public.lead_ia_passar(_cv.id, 'limite', 'Conversa longa: a IA parou e o atendimento segue com você.');
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id);
  END IF;
  IF (SELECT count(*) FROM public.lead_ia_retorno_eventos WHERE organization_id = _c.organization_id
        AND resultado = 'responder' AND created_at > now() - interval '1 minute') >= _c.ia_resp_max_minuto THEN
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'limite_minuto' WHERE id = _ev;
    RETURN jsonb_build_object('r', 'ok', 'responder', false, 'lead_id', _a.lead_id, 'limite', true);
  END IF;
  UPDATE public.lead_ia_retorno_eventos SET resultado = 'responder' WHERE id = _ev;
  RETURN jsonb_build_object('r', 'ok', 'responder', true, 'lead_id', _a.lead_id, 'tipo', _tipo,
    'organization_id', _c.organization_id, 'ia_modelo_provedor', _c.ia_modelo_provedor, 'ia_modelo', _c.ia_modelo,
    'ctx', _ctx);
END $function$;

REVOKE ALL ON FUNCTION public.lead_aquecer_corretor(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_aquecer_corretor(text) TO service_role;

COMMIT;
