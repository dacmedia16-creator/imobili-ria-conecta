-- t_ca0a10a7 (G1; diagnóstico t_645aa651, Denis 11/12/2026: "está vindo bastante sem interesse"; tópico 6238).
-- Reativação: só entra em "Responderam com interesse" (lead_aquecer.estado = 'retomado') quem tem sinal claro.
-- Causa (produção lida em 11/12): lead_aquecer_retorno_receber punha em 'retomado' toda 1ª resposta 'outro' que não
-- fosse cumprimento puro, e busca_ativa ganhava de recusa/adiamento na mesma frase.
--
-- O que muda (só na Reativação, lead_config.aquecer_reativacao, e só para texto):
--  1. Recusa e adiamento = "não" (estado 'nao', mesmo caminho e mesma mensagem de saída de hoje), na 1ª resposta e
--     depois de 'retomado' enquanto o lead está no Reativo (mesmas condições de hoje: não distribuído, não perdido/ganho,
--     sem venda e sem "sim" claro desde a retomada; dúvida não conta como "sim" claro). Motivo (só na Reativação,
--     via lead_aquecer_motivo_reativacao): recusa explícita = 'sem_interesse'; adiamento = 'desistiu'.
--  2. Dúvida (sem sinal claro) não é interesse: a assistente pergunta de novo 1 vez (mesmo caminho do cumprimento,
--     evento aquecer_repergunta, no máximo 1 por lead). Se a próxima resposta DESTA tentativa (depois do envio)
--     continuar ambígua, aí passa ('retomado').
-- Não muda: lead_aquecer_resposta_tipo (e por isso lead_aquecer_indicacao), lead_aquecer_motivo_nao, optout/SAIR,
-- corretor, mídia, cumprimento puro, aquecimento fora da Reativação, TS, ritmo, chips, lote, lead_config, RLS, CHECK, tela.
-- Sem backfill: nenhuma linha de lead_aquecer/leads é alterada por esta migration.
-- CREATE OR REPLACE com a MESMA assinatura; corpo de partida = pg_get_functiondef da PRODUÇÃO em 12/12/2026
-- (md5 lead_aquecer_retorno_receber 5003f63df1d6988fa61215fc0d55a6d5; lead_aquecer_motivo_nao 499e27217f8b177d171f9e63edc25b28 só conferido, não alterado);
-- SECURITY DEFINER, search_path '', volatilidade e GRANT/REVOKE iguais aos vigentes ({postgres, service_role}).
-- Desfazer: docs/sql/rollback/20270419120000_leads_reativacao_interesse_real.rollback.sql (corpos vigentes).
BEGIN;

-- Trava: só aplica sobre os corpos vigentes conferidos (se alguém mudou as funções, para e não sobrescreve).
DO $g$
BEGIN
  IF md5(pg_get_functiondef('public.lead_aquecer_retorno_receber(text,jsonb)'::regprocedure)) <> '5003f63df1d6988fa61215fc0d55a6d5'
     OR md5(pg_get_functiondef('public.lead_aquecer_motivo_nao(text)'::regprocedure)) <> '499e27217f8b177d171f9e63edc25b28' THEN
    RAISE EXCEPTION 'lead_aquecer_retorno_receber/lead_aquecer_motivo_nao diferentes do corpo vigente conferido (t_ca0a10a7)';
  END IF;
END $g$;

-- ---------------------------------------------------------------- funções novas (G1), traduzidas do protótipo
-- t_645aa651/proto.py (ADIA, RECUSA, NEUTRO, AMBIGUO, SINAL), sobre o texto de lead_ia_norm (sem acento, minúsculo).
-- Adiamento ("ano que vem", "em 2028", "decidi esperar", "deixei pra resolver depois", "fora do país"...). Recebe o texto
-- já normalizado, como lead_aquecer_recusa/lead_aquecer_busca_ativa.
CREATE OR REPLACE FUNCTION public.lead_aquecer_adiamento(_n text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce(_n, '') ~ '(ano que vem|proximo ano|ano seguinte|\yem 20[2-9][0-9]\y|decidi (esperar|aguardar)|resolvi (esperar|aguardar)|(vou|vamos) (esperar|aguardar)|deix(ar|ei|amos|o) (p|pra|para|pro) (o )?(ano que vem|proximo ano|depois|resolver|ver)|(dei|demos) (um tempo|uma pausa)|fora do pais|mais (pra|para) frente)'
$function$;

-- Recusa explícita ("não estou (mais) interessada", "não estou em busca/procurando", "não me interessa", "estamos optando
-- por outro lugar", ou só "não (obrigado)" depois de tirar cumprimento/agradecimento). Motivo: sem_interesse.
CREATE OR REPLACE FUNCTION public.lead_aquecer_recusa_clara(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT n ~ '(nao (estou|to|tou|esta|estamos) (mais )?(interessad[oa]s?|em busca|buscando|procurando)|nao me interessa|(estou|estamos|esta|to|a gente esta|agente esta) optando (por|para))'
      OR btrim(regexp_replace(regexp_replace(n,
           '\y(oi+e?|ola+|opa|hey|bom dia|boa tarde|boa noite|tudo (bem|bom)|td (bem|bom|bm)|bem|e voce|e vc|victoria|vitoria|obrigad[oa]s?|obg|valeu|vlw|pela atencao|mui?to|mto|desculp\w*|ok)\y|[^a-z ]',
           ' ', 'g'), '\s+', ' ', 'g')) ~ '^(nao|n)( obrigad[oa]s?)?$'
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n) x
$function$;

-- "Não" claro = recusa explícita ou adiamento. Ganha de "ainda procuro" (lead_aquecer_busca_ativa) na mesma mensagem.
-- SAIR continua sendo optout (não entra aqui).
CREATE OR REPLACE FUNCTION public.lead_aquecer_nao_claro(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT NOT public.lead_ia_e_optout(_t)
     AND (public.lead_aquecer_adiamento(public.lead_ia_norm(coalesce(_t, ''))) OR public.lead_aquecer_recusa_clara(_t))
$function$;

-- Motivo do "não" SÓ na Reativação: corretor e "já comprei" como hoje; recusa explícita = sem_interesse; adiamento =
-- desistiu; o resto = lead_aquecer_motivo_nao (igual a hoje). Fora da Reativação o retorno usa lead_aquecer_motivo_nao.
CREATE OR REPLACE FUNCTION public.lead_aquecer_motivo_reativacao(_t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN public.lead_aquecer_motivo_nao(_t) IN ('corretor', 'ja_comprou') THEN public.lead_aquecer_motivo_nao(_t)
    WHEN public.lead_aquecer_recusa_clara(_t) THEN 'sem_interesse'
    WHEN public.lead_aquecer_adiamento(public.lead_ia_norm(coalesce(_t, ''))) THEN 'desistiu'
    ELSE public.lead_aquecer_motivo_nao(_t) END
$function$;

-- Sinal claro de interesse: pergunta, pedido de foto/link/vídeo/endereço/valor/visita/ligação, características do
-- imóvel, "mil" ou número com 3+ dígitos.
CREATE OR REPLACE FUNCTION public.lead_aquecer_sinal_claro(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT public.lead_ia_norm(coalesce(_t, '')) ~ '(\?|foto|link|video|endereco|localiza|onde fica|aonde fica|valor|preco|quanto|condic|financ|permuta|troca|visita|\ylig(a|ar|uem|ue)\y|me (manda|mande|envia|envie|passa|passe)|\ymand[ae]\y|\yenvi[ae]\y|informac|detalhe|quarto|dormitorio|suite|banheiro|vaga|garagem|bairro|regiao|zona|centro|imovel|casa|apartamento|apto|terreno|sobrado|chacara|\ymil\y|[0-9]{3})'
$function$;

-- Dúvida: não é "não", não é cumprimento puro e não é interesse claro ("Mais", "estava vendo um AP mas não deu certo",
-- "Vai estamos procurando mais, obrigado", "parei de ver... resolvi dar um tempo"). "sim" claro continua sendo sim.
CREATE OR REPLACE FUNCTION public.lead_aquecer_duvida(_t text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT tp IN ('sim', 'outro')
     AND NOT public.lead_aquecer_nao_claro(_t)
     AND NOT (tp = 'outro' AND public.lead_aquecer_neutra(_t))
     AND (n ~ '(parei de (ver|procurar)|resolvi dar um tempo|procurando mais\W*(obrigad|$))'
          OR (tp = 'outro' AND NOT public.lead_aquecer_sinal_claro(_t)))
  FROM (SELECT public.lead_ia_norm(coalesce(_t, '')) AS n, public.lead_aquecer_resposta_tipo(_t) AS tp) x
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
  _duvida boolean := false; _mot text;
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
    -- t_ca0a10a7 (G1): recusa ("não estou interessada", "não, obrigada") e adiamento ("ano que vem", "decidi esperar")
    -- são "não", mesmo com "ainda procuro" na mesma mensagem.
    ELSIF _c.aquecer_reativacao AND _tipo = 'texto' AND _cls IN ('outro', 'sim') AND public.lead_aquecer_nao_claro(_texto) THEN
      _cls := 'nao';
    -- t_ca0a10a7 (G1): sem sinal claro de interesse é dúvida: pergunta de novo (1x). Só passa a interesse se a próxima
    -- resposta continuar ambígua (já houve uma dúvida DEPOIS do envio desta tentativa; mensagem anterior não conta).
    ELSIF _c.aquecer_reativacao AND _tipo = 'texto' AND public.lead_aquecer_duvida(_texto) THEN
      _duvida := NOT EXISTS (SELECT 1 FROM public.lead_mensagens m WHERE m.conversa_id = _cv.id AND m.autor = 'cliente'
                              AND m.created_at >= _a.enviado_em
                              AND public.lead_aquecer_duvida(m.texto));
      IF _duvida THEN _cls := 'outro'; END IF;
    END IF;
  ELSIF _c.aquecer_reativacao AND _tipo = 'texto'
        AND (public.lead_aquecer_desistencia(_texto) OR public.lead_aquecer_nao_claro(_texto)) THEN
    SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
    IF _l.reativacao AND _l.reativo_distribuido_em IS NULL AND _l.etapa NOT IN ('perdido', 'ganho') AND _l.sale_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.lead_mensagens m WHERE m.conversa_id = _cv.id AND m.autor = 'cliente'
                        AND m.created_at >= coalesce(_a.retomado_em, _a.respondeu_em, _a.enviado_em) - interval '1 minute'
                        AND public.lead_aquecer_resposta_tipo(m.texto) = 'sim' AND NOT public.lead_aquecer_nao_claro(m.texto)
                        AND NOT public.lead_aquecer_duvida(m.texto)) THEN
      _cls := 'nao';
    END IF;
  END IF;
  IF _cls IN ('optout', 'nao') THEN
    _mot := CASE WHEN _c.aquecer_reativacao AND _tipo = 'texto' THEN public.lead_aquecer_motivo_reativacao(_texto)
                 ELSE public.lead_aquecer_motivo_nao(_texto) END;
    IF _cv.estado = 'ativa' THEN
      UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', encerrada_em = now(), updated_at = now() WHERE id = _cv.id;
    END IF;
    _ctx := public.lead_ia_registrar_cliente(_cv.id, _texto, 'recebida');
    UPDATE public.lead_aquecer SET estado = _cls, motivo = CASE WHEN _cls = 'nao' THEN _mot END,
           respondeu_em = coalesce(respondeu_em, now()), finalizado_em = now(), updated_at = now()
     WHERE id = _a.id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_a.organization_id, _a.lead_id, 'ia', 'aquecer_' || _cls,
            CASE WHEN _cls = 'optout' THEN 'Aquecimento: o cliente pediu para não receber mais mensagens (SAIR).'
                 WHEN _mot = 'corretor' THEN 'Reativação: a pessoa se identificou como corretor/colega (não é comprador). Encerrado, sem convite do treinamento.'
                 WHEN _a.estado = 'retomado' THEN 'Reativação: depois de responder, o cliente disse que não procura mais imóvel ('
                      || replace(_mot, '_', ' ') || '). Saiu de "Responderam com interesse".'
                 ELSE 'Aquecimento: o cliente respondeu que não procura mais imóvel ('
                      || replace(_mot, '_', ' ') || '). Encerrado.' END);
    UPDATE public.lead_ia_retorno_eventos SET resultado = 'ok', conversa_id = _cv.id WHERE id = _ev;
    -- t_5fcada08: UMA resposta (confirmação do SAIR / agradecimento do "não") com o convite do treinamento, no máximo
    -- 1 convite por telefone. Não conta no limite diário (não é lead_aquecer_envios) e sai pelo MESMO chip.
    IF _c.aquecer_reativacao AND (_cls = 'optout' OR _a.estado IS DISTINCT FROM 'nao') THEN
      SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
      _conv := NOT public.lead_aquecer_convite_usado(_l.telefone)
               AND (_cls = 'optout' OR _mot <> 'corretor');
      _txt := public.lead_aquecer_saida_texto(_cls, _mot, _conv, public.lead_ia_org_nome(_c.organization_id));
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
     AND (public.lead_aquecer_neutra(_texto) OR _duvida) THEN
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
END $function$
;

-- Permissões iguais às das auxiliares vigentes: só postgres (dono) e service_role executam.
REVOKE ALL ON FUNCTION public.lead_aquecer_adiamento(text), public.lead_aquecer_recusa_clara(text),
  public.lead_aquecer_nao_claro(text), public.lead_aquecer_motivo_reativacao(text),
  public.lead_aquecer_sinal_claro(text), public.lead_aquecer_duvida(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_aquecer_adiamento(text), public.lead_aquecer_recusa_clara(text),
  public.lead_aquecer_nao_claro(text), public.lead_aquecer_motivo_reativacao(text),
  public.lead_aquecer_sinal_claro(text), public.lead_aquecer_duvida(text)
  TO service_role;

COMMIT;
