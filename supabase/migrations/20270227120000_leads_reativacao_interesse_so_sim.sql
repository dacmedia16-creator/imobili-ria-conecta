-- t_467ba5ff (Denis 07/12/2026, tópico 6238, "sim sim"): na Reativação, só entra em "Responderam com interesse" quem
-- ainda procura imóvel. Casos reais: "Boa tarde" -> "Já encontrei um" e "Obrigada não mais" foram parar em interesse.
--  1) Classificação (lead_aquecer_resposta_tipo): passa a reconhecer como "não" recusas que viravam "outro" — agradecimento
--     + "não" em qualquer ordem ("Obrigada não mais", "não mais, obrigada", "não obrigado"), "não mais", "não preciso",
--     "já tenho", "já finalizei a compra", "no momento não", "por enquanto não", "dei um tempo", "não pretendo comprar",
--     "não estamos mais à procura". Vale para todas as imobiliárias com aquecimento (é a mesma função de antes).
--  2) Retorno do aquecimento (lead_aquecer_retorno_receber), SÓ no modo reativação (aquecer_reativacao):
--     a) Cumprimento, "quem é?", "ok", "obrigada" ou resposta automática de empresa NÃO marca interesse: a mensagem fica
--        registrada, o lead segue em "Aguardando" e a assistente pergunta de novo, UMA vez, se ainda procura imóvel
--        (mesmo caminho da resposta única do SAIR/"não": mesmo chip, fora do limite diário). Áudio/arquivo segue como antes.
--     b) Já em "Responderam com interesse" e ainda no Reativo (não distribuído, não descartado, sem venda), se o cliente
--        disser "já comprei/encontrei/finalizei", "não procuro mais", "desisti": vira "não" (motivo já comprou/desistiu),
--        sai da lista e a assistente para. Não vale se ele já tinha dito "sim"/"estou procurando" nesta retomada.
--     O resto do fluxo (SAIR, convite do treinamento, indicação, responsável padrão, limites) não muda.
-- Rollback: docs/sql/rollback/20270227120000_leads_reativacao_interesse_so_sim.rollback.sql
BEGIN;

-- 1) Classificação da resposta: mesmas regras de antes + recusas que viravam "outro" (e com isso "interesse").
--    Casos reais de 07/12: "Obrigada não mais", "No momento não", "Oiê, por enquanto não", "não estamos mais a procura",
--    "Desculpe, já finalizei a compra", "por ora, dei um tempo nas buscas", "Para o momento não pretendo adquirir".
--    Cuidado com falso "não": "não preciso de financiamento", "já tenho a entrada", "por enquanto não achei" seguem
--    como antes (as frases curtas só valem como a mensagem inteira ou com complemento de imóvel/agradecimento).
-- Recebe o texto JÁ normalizado (lead_ia_norm). Separada para o "já comprei depois do interesse" usar a mesma regra.
CREATE OR REPLACE FUNCTION public.lead_aquecer_recusa(_n text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT n ~ '(^|\W)ja (finalizei|finalizamos|adquiri|adquirimos|negociei|negociamos|tenho (a |o )?(minha |meu |nossa |nosso )?(casa|imovel|apartamento|apto|ap|sobrado|terreno)\M)'
      OR n ~ '(acabei|acabamos) de (comprar|fechar|adquirir)|(finalizei|finalizamos) a compra|fech(ei|amos) (o )?negocio'
      OR n ~ 'nao (estou|to|tou|esta|estamos) mais (a |na )?(procura|busca)'
      OR n ~ 'nao (estou|to|tou|estamos) mais[\s,.!]*((mui?to|mto|mt)\s*)?(obrigad[oa]s?|obg|valeu|vlw|desculp\w*|$)'
      OR n ~ '(dei|demos) (um tempo|uma pausa)'
      OR n ~ 'nao (pretendo|penso em|vou) (mais )?(comprar|adquirir|mudar)'
      OR n ~ '(momento|enquanto|por ora|por hora|agora)[\s,]*nao[\s,.!]*($|obrigad|obg|valeu|vlw|pretendo|desculp)'
      OR n ~ '(^|\W)nao (no momento|por enquanto|agora|por ora)[\s,.!]*($|obrigad|obg|valeu|vlw|desculp)'
      -- agradecimento + "não" em qualquer ordem ("Obrigada não mais", "obrigado, não", "não mais, obrigada", "não obrigado")
      OR n ~ '(obrigad[oa]s?|obg|valeu|vlw|agradeco)[\s,.!]*(mas |porem )?nao( mais)?[\s,.!]*($|obrigad|obg|valeu|vlw|desculp)'
      OR n ~ '^\W*nao( mais)?[\s,.!]*(mui?to |mto |mt )?(obrigad[oa]s?|obg|valeu|vlw|agradeco)'
      -- frases curtas que só são recusa como mensagem inteira (com saudação/agradecimento em volta)
      OR btrim(regexp_replace(n, '\m(oi+e?|ola+|bom dia|boa tarde|boa noite|obrigad[oa]s?|obg|valeu|vlw|agradeco|desculp\w*|mui?to|mto|mt)\M|[^a-z ]', ' ', 'g'))
         ~ '^(nao mais|nao preciso|ja tenho|ja temos|nao (preciso|quero) mais nao|nao obrigad[oa])$'
  FROM (SELECT coalesce(_n, '') AS n) x
$function$;

-- Intenção de busca explícita e NÃO negada ("estou procurando casa", "ainda procuro", "quero comprar") ganha de um
-- "já comprei" na mesma mensagem (ex.: "estou procurando casa, apartamento já comprei" = ainda quer comprar).
-- "não estou (mais) procurando", "não procuro mais", "não quero comprar" não contam: o trecho negado sai antes.
-- Recebe o texto JÁ normalizado (lead_ia_norm).
CREATE OR REPLACE FUNCTION public.lead_aquecer_busca_ativa(_n text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT m ~ '(^|\W)(ainda (estou |to |tou |estamos )?(procurando|buscando|procuro|busco)|(estou|to|tou|estamos) (procurando|buscando|a procura|na procura)|(ainda )?(quero|queremos|pretendo|pretendemos) comprar|(procuro|busco|procuramos|buscamos) (uma |um )?(casa|apartamento|apto|ap|imovel|terreno|sobrado|chacara))\M'
  FROM (SELECT regexp_replace(coalesce(_n, ''), '\mnao( \w+){1,3}', ' ', 'g') AS m) x
$function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_resposta_tipo(_t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN public.lead_ia_e_optout(_t) THEN 'optout'
    -- Revisão do PR #529: intenção de busca explícita ganha de "já comprei" no mesmo texto (falso "não" perde cliente).
    WHEN public.lead_aquecer_busca_ativa(n) THEN 'sim'
    WHEN n ~ '(ja (comprei|compramos|comprou|aluguei|alugamos|achei|encontrei|encontramos|fechei|fechamos|consegui|resolvi|resolvemos)|nao (estou|to|tou|esta|estamos) (mais )?procurando|nao procuro mais|nao (estou|to) mais (procurando|buscando)|desisti|desistimos|nao (tenho|temos) mais interesse|sem interesse|nao preciso mais|nao quero mais|nao tenho interesse)' THEN 'nao'
    -- t_467ba5ff: recusas que antes viravam "outro".
    WHEN public.lead_aquecer_recusa(n) THEN 'nao'
    WHEN n ~ '(^|\W)(sim|ainda (estou|to|tou|procuro|busco|quero|tenho)|ainda nao (comprei|compramos|achei|encontrei|encontramos)|estou procurando|to procurando|tou procurando|procurando sim|quero sim|tenho interesse|claro|com certeza|pode ser|quero ver|bora)(\W|$)' THEN 'sim'
    WHEN n ~ '^\s*(nao|n|nop|nope|negativo)[\s,.!]*(obrigad[oa]|valeu|vlw|obg)?[\s.!]*$' THEN 'nao'
    ELSE 'outro' END
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
$function$;

-- "Já comprei / encontrei / não procuro mais" — recusa FORTE, que vale também no meio da conversa (depois do interesse).
-- Não usa o "não" curto ("não", "no momento não"), que no meio da conversa costuma responder a outra pergunta.
CREATE OR REPLACE FUNCTION public.lead_aquecer_desistencia(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT NOT public.lead_ia_e_optout(_t)
     AND NOT public.lead_aquecer_busca_ativa(n)
     AND (n ~ '(^|\W)ja (comprei|compramos|achei|encontrei|encontramos|fechei|fechamos|finalizei|finalizamos|adquiri|adquirimos|resolvi|resolvemos|consegui)\M'
       OR n ~ '(acabei|acabamos) de (comprar|fechar|adquirir)|(finalizei|finalizamos) a compra|fech(ei|amos) (o )?negocio'
       OR n ~ 'nao procuro mais|nao (estou|to|tou|esta|estamos) mais (procurando|buscando|a procura|na procura|a busca)|desisti|desistimos'
       OR n ~ 'nao (tenho|temos) mais interesse|nao preciso mais( de)? (imovel|casa|apartamento|apto)')
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
$function$;

-- Resposta que não diz se procura imóvel: cumprimento, "quem é?", "ok", "obrigada", e resposta automática de empresa.
CREATE OR REPLACE FUNCTION public.lead_aquecer_neutra(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT n ~ '(bem[- ]?vind[oa]|como (posso|podemos) (te |lhe )?ajudar|agradece (o |seu |pelo )?contato|horario de atendimento|mensagem automatica|retornaremos|em breve (retorn|respond))'
      OR btrim(regexp_replace(n,
           '\m(oi+e?|ola+|opa|oie|hey|bom dia|boa tarde|boa noite|tudo (bem|bom|otimo|certo|joia|tranquilo|ok)|td (bem|bom|otimo|joia)|'
           || '(e |com )?(voce|vc|contigo|ce)|(estou|to|tou|tudo|vou) bem|bem|e ai|como vai|quem (e|eh|fala|esta falando|ta falando|seria|e voce|e vc)|'
           || 'de onde|qual (o )?(seu )?nome|ok+|okay|blz|beleza|obrigad[oa]s?|obg|valeu|vlw|certo|entendi|ta|pois nao|prezad[oa]|'
           || 'victoria|vitoria|nicole|sim e voce|pode falar|diga|fala|hum+|hm+|kk+|rs+|ah|a|o|e|sou eu|gratidao|amem|show|top|joia|legal|otimo|'
           || 'desculp\w*|demorei|so vi agora|vi agora)\M|[^a-z ]', ' ', 'g')) = ''
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
$function$;

-- Motivo do "não": + finalizei/adquiri/já tenho = já comprou; "dei um tempo" = desistiu.
CREATE OR REPLACE FUNCTION public.lead_aquecer_motivo_nao(_t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN n ~ 'ja (comprei|compramos|comprou|aluguei|alugamos|achei|encontrei|encontramos|fechei|fechamos|consegui|finalizei|finalizamos|adquiri|adquirimos|tenho|temos)|(acabei|acabamos) de (comprar|fechar|adquirir)|(finalizei|finalizamos) a compra|fech(ei|amos) (o )?negocio' THEN 'ja_comprou'
    WHEN n ~ '(desisti|desistimos|nao procuro mais|nao preciso mais|nao (estou|to|tou|esta|estamos) (mais )?procurando|nao (estou|to|tou|estamos) mais|(dei|demos) (um tempo|uma pausa))' THEN 'desistiu'
    ELSE 'sem_interesse' END
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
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
                 WHEN _a.estado = 'retomado' THEN 'Reativação: depois de responder, o cliente disse que não procura mais imóvel ('
                      || replace(public.lead_aquecer_motivo_nao(_texto), '_', ' ') || '). Saiu de "Responderam com interesse".'
                 ELSE 'Aquecimento: o cliente respondeu que não procura mais imóvel ('
                      || replace(public.lead_aquecer_motivo_nao(_texto), '_', ' ') || '). Encerrado.' END);
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'ok', conversa_id = _cv.id WHERE id = _ev;
    -- t_5fcada08: UMA resposta (confirmação do SAIR / agradecimento do "não") com o convite do treinamento, no máximo
    -- 1 convite por telefone. Não conta no limite diário (não é lead_aquecer_envios) e sai pelo MESMO chip.
    IF _c.aquecer_reativacao AND (_cls = 'optout' OR _a.estado IS DISTINCT FROM 'nao') THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      _conv := NOT public.lead_aquecer_convite_usado(_l.telefone);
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

REVOKE ALL ON FUNCTION public.lead_aquecer_recusa(text), public.lead_aquecer_desistencia(text), public.lead_aquecer_neutra(text),
  public.lead_aquecer_busca_ativa(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_aquecer_busca_ativa(text), public.lead_aquecer_recusa(text), public.lead_aquecer_desistencia(text), public.lead_aquecer_neutra(text)
  TO service_role;

COMMIT;
