-- Suíte do Chaves na Mão (t_11a77c19, PR2a da SPEC t_96df44f9, seções 10 e 14). Roda DEPOIS da migration
-- 20270221120000, dentro da transação desfeita do runner (depois de test_origens.sql). Dados fictícios; nenhum envio.
-- Payload no formato da doc oficial: https://chavesnamao.github.io/lead-documentation/api/imoveis.html
CREATE OR REPLACE FUNCTION pg_temp.cnm(_tok text, _ext text, _tel text, _extra jsonb DEFAULT '{}') RETURNS text
LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM pg_temp.sem_login();
  RETURN public.lead_chavesnamao_receber(_tok, jsonb_build_object('id', _ext, 'name', 'Cliente Ficticio ' || _ext,
           'email', lower(_ext) || '@exemplo.test', 'phone', _tel, 'message', 'Mensagem ficticia',
           'createdAt', '2026-12-06 10:00:00', 'sendAt', '2026-12-06 10:00:05', 'segment', 'REALTY',
           'proposeTypeName', 'Formulário WhatsApp',
           'ad', jsonb_build_object('id', 'AD-' || _ext, 'title', 'Apartamento ficticio', 'reference', 'REF-' || _ext,
                                    'realtyType', 'Apartamento', 'purpose', 'Venda', 'url', 'https://exemplo.test/' || _ext,
                                    'value', 100000),
           'client', jsonb_build_object('name', 'Imobiliaria Ficticia', 'tradeName', null, 'document', '00.000.000/0001-00'))
           || _extra)->>'r';
END $c$;

DO $$
DECLARE
  A uuid := 'a2c00000-0000-4000-8000-0000000000a0'; B uuid := 'b2c00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a2c00000-0000-4000-8000-000000000001'; GA uuid := 'a2c00000-0000-4000-8000-000000000002';
  TL uuid := 'a2c00000-0000-4000-8000-000000000003'; C1 uuid := 'a2c00000-0000-4000-8000-000000000004';
  C2 uuid := 'a2c00000-0000-4000-8000-000000000005'; C3 uuid := 'a2c00000-0000-4000-8000-000000000006';
  BA uuid := 'b2c00000-0000-4000-8000-000000000001'; CB uuid := 'b2c00000-0000-4000-8000-000000000002';
  ZA text := 'zapA_' || repeat('a', 40); CA text := 'c2sA_' || repeat('c', 40);
  _u uuid; _r text; _j jsonb; _tok text; _tok2 text; _tokb text; _n int; _l uuid; _resp uuid; _outro uuid; _x record;
BEGIN
  -- Estado de partida: test_origens.sql deixou ZAP e C2S de A desligados; religa com os tokens da suíte.
  UPDATE public.lead_config SET grupo_olx_token_hash = encode(extensions.digest(ZA, 'sha256'), 'hex'), grupo_olx_token_em = now(),
         c2s_token_hash = encode(extensions.digest(CA, 'sha256'), 'hex'), c2s_desde = now() - interval '1 day',
         portal_aviso_whats = false, rodizio_ultimo_id = NULL, leads_juntar_horas = 24
   WHERE organization_id = A;

  -- (a) Negativos de papel: gerar/desligar o link do Chaves -> 42501, sem efeito.
  FOREACH _u IN ARRAY ARRAY[C1, GA, TL] LOOP
    _r := pg_temp.chamar(_u, 'SELECT public.lead_origem_token(''chavesnamao'', ''gerar'')');
    PERFORM pg_temp.ok('chaves: papel ' || right(_u::text, 2) || ' barrado ao gerar link', _r = 'ERRO:42501', _r);
    _r := pg_temp.chamar(_u, 'SELECT public.lead_origem_token(''chavesnamao'', ''desligar'')');
    PERFORM pg_temp.ok('chaves: papel ' || right(_u::text, 2) || ' barrado ao desligar', _r = 'ERRO:42501', _r);
  END LOOP;
  _r := pg_temp.chamar(NULL, 'SELECT public.lead_origem_token(''chavesnamao'', ''gerar'')', 'anon');
  PERFORM pg_temp.ok('chaves: anon barrado ao gerar link', _r = 'ERRO:42501', _r);
  PERFORM pg_temp.ok('chaves: recusas não criaram link',
    NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE origem = 'chavesnamao' AND token_hash IS NOT NULL AND organization_id IN (A, B)));
  -- Recepção e dedupe só pelo servidor (service_role): o app não chama direto.
  _r := pg_temp.chamar(C1, 'SELECT (public.lead_chavesnamao_receber(''' || repeat('x', 43) || ''', ''{}''::jsonb))::text');
  PERFORM pg_temp.ok('chaves: authenticated não chama a recepção', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(NULL, 'SELECT (public.lead_chavesnamao_receber(''' || repeat('x', 43) || ''', ''{}''::jsonb))::text', 'anon');
  PERFORM pg_temp.ok('chaves: anon não chama a recepção', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(AA, 'SELECT public.lead_portal_juntar(''' || A || ''', ''15900010001'', ''x'', ''chavesnamao'', NULL, NULL, NULL)::text');
  PERFORM pg_temp.ok('lead_portal_juntar: admin (authenticated) não chama', _r = 'ERRO:42501', _r);

  -- (c) Token: gerar (admin), hash só em lead_origens, painel sem token/hash.
  PERFORM pg_temp.ok('chaves: antes de gerar, qualquer token = 401', pg_temp.cnm('qualquer_' || repeat('q', 40), 'N0', '15900010000') = 'token');
  _tok := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''chavesnamao'', ''gerar'')');
  PERFORM pg_temp.ok('chaves: admin gera token base64url de 43', _tok ~ '^[A-Za-z0-9_-]{43}$', length(_tok)::text);
  PERFORM pg_temp.ok('chaves: banco guarda só o hash (lead_origens)',
    (SELECT token_hash = encode(extensions.digest(_tok, 'sha256'), 'hex') AND token_em IS NOT NULL
       FROM public.lead_origens WHERE organization_id = A AND origem = 'chavesnamao'));
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origens_painel()::text');
  PERFORM pg_temp.ok('chaves: painel mostra ligado, sem token nem hash',
    strpos(_r, _tok) = 0 AND _r !~ '[0-9a-f]{64}'
    AND (SELECT (o->>'ligado')::boolean FROM jsonb_array_elements(_r::jsonb->'origens') o WHERE o->>'origem' = 'chavesnamao'), _r);
  _r := pg_temp.chamar(BA, 'SELECT public.lead_origens_painel()::text');
  PERFORM pg_temp.ok('chaves cross-org: admin B vê o Chaves dele desligado',
    NOT (SELECT (o->>'ligado')::boolean FROM jsonb_array_elements(_r::jsonb->'origens') o WHERE o->>'origem' = 'chavesnamao'), _r);
  PERFORM pg_temp.ok('chaves: token do Chaves não vale no Grupo ZAP', pg_temp.zap(_tok, 'XZ1', '15900010099') = 'token');
  PERFORM pg_temp.ok('chaves: token do Grupo ZAP não vale no Chaves', pg_temp.cnm(ZA, 'XC1', '15900010098') = 'token');
  PERFORM pg_temp.ok('chaves: token mal formado = token', pg_temp.cnm('curto', 'XC2', '15900010097') = 'token');

  -- Recebimento: campos da doc (seção 3.2).
  PERFORM pg_temp.ok('chaves ok (N1, Venda)', pg_temp.cnm(_tok, 'N1', '15900010001') = 'ok');
  SELECT * INTO _x FROM public.leads WHERE organization_id = A AND externo_id = 'N1';
  PERFORM pg_temp.ok('chaves: origem chavesnamao e id externo', _x.origem = 'chavesnamao' AND _x.externo_id = 'N1');
  PERFORM pg_temp.ok('chaves: ad.reference -> anuncio_codigo; ad.id -> anuncio_portal_id',
    _x.anuncio_codigo = 'REF-N1' AND _x.anuncio_portal_id = 'AD-N1', _x.anuncio_codigo || '/' || _x.anuncio_portal_id);
  PERFORM pg_temp.ok('chaves: Venda -> venda, Funil de Venda', _x.portal_transacao = 'venda' AND _x.funil = 'venda');
  PERFORM pg_temp.ok('chaves: proposeTypeName -> portal_tipo', _x.portal_tipo = 'FORMULARIO_WHATSAPP', coalesce(_x.portal_tipo, '-'));
  PERFORM pg_temp.ok('chaves: telefone, e-mail e mensagem', _x.telefone = '15900010001' AND _x.email = 'n1@exemplo.test'
    AND _x.mensagem = 'Mensagem ficticia');
  PERFORM pg_temp.ok('chaves: distribuído pelo rodízio a um corretor da org', _x.responsavel_id IN (C1, C2, C3),
    coalesce(right(_x.responsavel_id::text, 2), '-'));
  PERFORM pg_temp.ok('chaves: evento criado com a origem', EXISTS (SELECT 1 FROM public.lead_eventos
    WHERE lead_id = _x.id AND tipo = 'criado' AND para = 'chavesnamao'));
  _r := pg_temp.cnm(_tok, 'N2', '15900010002', '{"ad": {"id": "AD-N2", "purpose": "Locação", "reference": null}}');
  PERFORM pg_temp.ok('chaves: Locação -> aluguel, Funil de Locação', _r = 'ok'
    AND (SELECT portal_transacao = 'aluguel' AND funil = 'locacao' AND anuncio_codigo IS NULL AND anuncio_portal_id = 'AD-N2'
           FROM public.leads WHERE organization_id = A AND externo_id = 'N2'), _r);
  _r := pg_temp.cnm(_tok, 'N3', '15900010003', '{"ad": {"id": "AD-N3", "purpose": "Venda/Locação"}}');
  PERFORM pg_temp.ok('chaves: Venda/Locação -> sem transação, Funil de Venda', _r = 'ok'
    AND (SELECT portal_transacao IS NULL AND funil = 'venda' FROM public.leads WHERE organization_id = A AND externo_id = 'N3'), _r);
  _r := pg_temp.cnm(_tok, 'N4', '+55 (15) 90001-0004');
  PERFORM pg_temp.ok('chaves: telefone com 55 vira DDD+número', _r = 'ok'
    AND (SELECT telefone FROM public.leads WHERE organization_id = A AND externo_id = 'N4') = '15900010004', _r);
  PERFORM pg_temp.ok('chaves: id numérico aceito', pg_temp.cnm(_tok, '777', '15900010005', '{"id": 777}') = 'ok');
  _r := pg_temp.cnm(_tok, 'N6', '15900010006', '{"message": null}');
  PERFORM pg_temp.ok('chaves: sem mensagem (null) entra', _r = 'ok'
    AND (SELECT mensagem IS NULL FROM public.leads WHERE organization_id = A AND externo_id = 'N6'), _r);

  -- (g) Resultados que viram 200 / 400.
  PERFORM pg_temp.ok('chaves: reenvio do mesmo id = duplicado', pg_temp.cnm(_tok, 'N1', '15900010001') = 'duplicado');
  SELECT count(*) INTO _n FROM public.leads WHERE organization_id = A AND externo_id = 'N1';
  PERFORM pg_temp.ok('chaves: duplicado não cria lead', _n = 1, _n::text);
  SELECT count(*) INTO _n FROM public.leads WHERE organization_id = A;
  PERFORM pg_temp.ok('chaves: veículo (VEHICLE) = ignorado', pg_temp.cnm(_tok, 'V1', '15900010011', '{"segment": "VEHICLE"}') = 'ignorado');
  PERFORM pg_temp.ok('chaves: segmento desconhecido = invalido (não some em silêncio)',
    pg_temp.cnm(_tok, 'V2', '15900010012', '{"segment": "IMOVEIS"}') = 'invalido');
  PERFORM pg_temp.ok('chaves: ignorado/segmento desconhecido não criam lead', (SELECT count(*) FROM public.leads WHERE organization_id = A) = _n);
  PERFORM pg_temp.ok('chaves: sem segment = imóvel (ok)', pg_temp.cnm(_tok, 'V3', '15900010013', '{"segment": null}') = 'ok');
  PERFORM pg_temp.ok('chaves: sem telefone nem e-mail = sem_contato',
    pg_temp.cnm(_tok, 'N7', '', '{"email": "nao-e-email"}') = 'sem_contato');
  PERFORM pg_temp.ok('chaves: só e-mail entra', pg_temp.cnm(_tok, 'N8', '') = 'ok');
  PERFORM pg_temp.ok('chaves: sem id = invalido', pg_temp.cnm(_tok, 'N9', '15900010009', '{"id": null}') = 'invalido');
  PERFORM pg_temp.ok('chaves: corpo que não é objeto = invalido', (public.lead_chavesnamao_receber(_tok, '[1]'::jsonb)->>'r') = 'invalido');
  SELECT jsonb_build_object('total', total, 'res', ultimo_resultado, 'erro', ultimo_erro)
    INTO _j FROM public.lead_origens WHERE organization_id = A AND origem = 'chavesnamao';
  PERFORM pg_temp.ok('contador Chaves: 8 leads, último = invalido, erro só o código',
    _j = '{"total": 8, "res": "invalido", "erro": "invalido"}'::jsonb, _j::text);
  PERFORM pg_temp.ok('recebimentos do Chaves marcados chavesnamao (limite por origem; corpo inválido também conta)',
    (SELECT count(*) FILTER (WHERE resultado = 'invalido') = 3 FROM public.lead_portal_recebimentos WHERE organization_id = A AND origem = 'chavesnamao'));

  -- Módulo desligado -> modulo (404).
  UPDATE public.organization_modules SET enabled = false WHERE organization_id = A AND module = 'leads';
  PERFORM pg_temp.ok('chaves: módulo leads desligado = modulo', pg_temp.cnm(_tok, 'M1', '15900010021') = 'modulo');
  UPDATE public.organization_modules SET enabled = true WHERE organization_id = A AND module = 'leads';

  -- Limite de 600/h é POR ORIGEM: 600 recebimentos do Chaves travam o Chaves, não o Grupo ZAP.
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem)
  SELECT A, 'ok', 'chavesnamao' FROM generate_series(1, 600);
  PERFORM pg_temp.ok('chaves: 600/h = limite', pg_temp.cnm(_tok, 'L1', '15900010031') = 'limite');
  PERFORM pg_temp.ok('limite do Chaves não trava o Grupo ZAP', pg_temp.zap(ZA, 'LZ1', '15900010032') = 'ok');
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = A AND origem = 'chavesnamao';

  -- (d) Aviso "portal" igual ao PR1: 1 aviso para o responsável; duplicado/juntado não reavisam; chave falsa = 0.
  PERFORM pg_temp.ok('chaves: chave desligada = 0 avisos portal de lead do Chaves',
    NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor av JOIN public.leads ld ON ld.id = av.lead_id
                 WHERE av.evento = 'portal' AND ld.origem = 'chavesnamao'));
  UPDATE public.lead_config SET portal_aviso_whats = true, rodizio_ultimo_id = NULL WHERE organization_id = A;
  PERFORM pg_temp.ok('chaves ok com aviso ligado (P1)', pg_temp.cnm(_tok, 'P1', '15900010041') = 'ok');
  SELECT id, responsavel_id INTO _l, _resp FROM public.leads WHERE organization_id = A AND externo_id = 'P1';
  PERFORM pg_temp.ok('chaves P1: 1 aviso portal ao responsavel_id, pendente',
    (SELECT count(*) = 1 AND bool_and(user_id = _resp AND status = 'pendente') FROM public.lead_avisos_corretor
      WHERE lead_id = _l AND evento = 'portal'));
  PERFORM pg_temp.ok('chaves P1: nenhum aviso para outra pessoa', NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor
      WHERE lead_id = _l AND user_id IS DISTINCT FROM _resp));
  PERFORM pg_temp.ok('chaves P1: reenvio = duplicado', pg_temp.cnm(_tok, 'P1', '15900010041') = 'duplicado');
  PERFORM pg_temp.ok('chaves P1: mesmo telefone, outro id = juntado', pg_temp.cnm(_tok, 'P2', '15900010041') = 'juntado');
  PERFORM pg_temp.ok('chaves P1: ainda 1 aviso depois de duplicado + juntado',
    (SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = _l) = 1);
  IF (SELECT regexp_replace(coalesce(telefone, ''), '[^0-9]', '', 'g') FROM public.profiles WHERE id = _resp) <> '' THEN
    SELECT string_agg((x.texto LIKE '%Chaves na Mão%')::text || '|' || (x.texto LIKE '%REF-P1%')::text, ';')
      INTO _r FROM public.lead_avisos_corretor_reservar(_l) x;
    PERFORM pg_temp.ok('chaves P1: reserva monta o texto com o portal e a ref.', _r = 'true|true', coalesce(_r, '(nulo)'));
  ELSE
    PERFORM count(*) FROM public.lead_avisos_corretor_reservar(_l);
    PERFORM pg_temp.ok('chaves P1: reserva monta o texto com o portal e a ref.',
      (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'sem_telefone', 'sem_telefone');
  END IF;

  -- (e) Dedupe cross-origem (D4) via lead_portal_juntar.
  --  ZAP primeiro, Chaves depois (mesmo telefone, dentro de 24 h) -> juntado; lead continua grupo_olx; nota com o portal.
  PERFORM pg_temp.ok('dedupe: ZAP ok (DZ1)', pg_temp.zap(ZA, 'DZ1', '15900010051') = 'ok');
  SELECT id INTO _l FROM public.leads WHERE organization_id = A AND externo_id = 'DZ1';
  SELECT count(*) INTO _n FROM public.lead_avisos_corretor WHERE organization_id = A AND evento = 'portal';
  PERFORM pg_temp.ok('dedupe: Chaves com o telefone do lead ZAP (24 h) = juntado', pg_temp.cnm(_tok, 'DC1', '15900010051') = 'juntado');
  PERFORM pg_temp.ok('dedupe: nenhum lead novo do Chaves', NOT EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND externo_id = 'DC1'));
  PERFORM pg_temp.ok('dedupe: origem do lead continua a da 1ª entrada (grupo_olx)', (SELECT origem FROM public.leads WHERE id = _l) = 'grupo_olx');
  PERFORM pg_temp.ok('dedupe: aviso juntado guarda a origem secundária',
    (SELECT origem = 'chavesnamao' AND lead_id = _l AND anuncio_codigo = 'REF-DC1' FROM public.lead_portal_avisos
      WHERE organization_id = A AND externo_id = 'DC1'));
  PERFORM pg_temp.ok('dedupe: nota "aviso juntado" cita o Chaves na Mão e o anúncio',
    EXISTS (SELECT 1 FROM public.lead_eventos WHERE lead_id = _l AND tipo = 'nota' AND para = 'aviso juntado'
             AND nota LIKE 'Novo aviso do portal Chaves na Mão (FORMULARIO_WHATSAPP) no anúncio REF-DC1 juntado a este lead.%'));
  PERFORM pg_temp.ok('dedupe: juntado não gera aviso novo ao corretor',
    (SELECT count(*) FROM public.lead_avisos_corretor WHERE organization_id = A AND evento = 'portal') = _n);
  PERFORM pg_temp.ok('dedupe: reenvio do juntado do Chaves = duplicado', pg_temp.cnm(_tok, 'DC1', '15900010051') = 'duplicado');
  --  Chaves primeiro, ZAP depois -> juntado (nota do ZAP sem nome de portal, igual a antes).
  PERFORM pg_temp.ok('dedupe: Chaves ok (DC2)', pg_temp.cnm(_tok, 'DC2', '15900010052') = 'ok');
  PERFORM pg_temp.ok('dedupe: ZAP com o telefone do lead do Chaves = juntado', pg_temp.zap(ZA, 'DZ2', '15900010052') = 'juntado');
  PERFORM pg_temp.ok('dedupe: aviso juntado do ZAP marcado grupo_olx',
    (SELECT origem FROM public.lead_portal_avisos WHERE organization_id = A AND externo_id = 'DZ2') = 'grupo_olx');
  --  Mesmo id externo em portais diferentes não é duplicado (único por origem).
  _r := pg_temp.cnm(_tok, 'DZ2', '15900010052');
  PERFORM pg_temp.ok('dedupe: id DZ2 (aviso juntado do ZAP) juntado também pelo Chaves (único por origem)',
    _r = 'juntado' AND (SELECT count(*) FROM public.lead_portal_avisos WHERE organization_id = A AND externo_id = 'DZ2') = 2, _r);
  --  Fora da janela (25 h) -> lead novo.
  UPDATE public.leads SET created_at = now() - interval '25 hours' WHERE organization_id = A AND externo_id = 'DZ1';
  _r := pg_temp.cnm(_tok, 'DC3', '15900010051');
  PERFORM pg_temp.ok('dedupe: fora da janela (25 h) = lead novo do Chaves', _r = 'ok'
    AND (SELECT origem FROM public.leads WHERE organization_id = A AND externo_id = 'DC3') = 'chavesnamao', _r);
  --  Janela configurável da imobiliária (leads_juntar_horas): 2 h -> lead de 3 h atrás não junta; 0 = desligado.
  UPDATE public.lead_config SET leads_juntar_horas = 2 WHERE organization_id = A;
  PERFORM pg_temp.ok('dedupe: ZAP ok (DZ4)', pg_temp.zap(ZA, 'DZ4', '15900010054') = 'ok');
  UPDATE public.leads SET created_at = now() - interval '3 hours' WHERE organization_id = A AND externo_id = 'DZ4';
  PERFORM pg_temp.ok('dedupe: janela de 2 h, lead de 3 h = lead novo', pg_temp.cnm(_tok, 'DC4', '15900010054') = 'ok');
  UPDATE public.lead_config SET leads_juntar_horas = 0 WHERE organization_id = A;
  PERFORM pg_temp.ok('dedupe: janela 0 (desligada) = lead novo mesmo recente', pg_temp.cnm(_tok, 'DC5', '15900010054') = 'ok');
  UPDATE public.lead_config SET leads_juntar_horas = 24 WHERE organization_id = A;
  --  Lead fechado (perdido, com motivo da org) não recebe junção.
  UPDATE public.leads SET etapa = 'perdido', motivo_perda_id = (SELECT id FROM public.lead_motivos_perda WHERE organization_id = A LIMIT 1)
   WHERE organization_id = A AND externo_id IN ('DC4', 'DC5', 'DZ4');
  PERFORM pg_temp.ok('dedupe: lead perdido não junta = lead novo', pg_temp.cnm(_tok, 'DC6', '15900010054') = 'ok');
  --  Outra imobiliária com o mesmo telefone não junta (B não tem o Chaves ligado: gera, recebe, cria lead próprio).
  _tokb := pg_temp.chamar(BA, 'SELECT public.lead_origem_token(''chavesnamao'', ''gerar'')');
  PERFORM pg_temp.ok('cross-org: admin B gera o link do Chaves dele', _tokb ~ '^[A-Za-z0-9_-]{43}$' AND _tokb <> _tok);
  _r := pg_temp.cnm(_tokb, 'DC1', '15900010052');
  PERFORM pg_temp.ok('cross-org: mesmo telefone em B = lead novo em B', _r = 'ok'
    AND (SELECT organization_id FROM public.leads WHERE externo_id = 'DC1' AND origem = 'chavesnamao') = B, _r);
  PERFORM pg_temp.ok('cross-org: token de B cria lead só em B', NOT EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND externo_id = 'DC1'));
  --  C2S: o lead do portal junta ao lead aberto do C2S; o C2S NÃO passa por lead_portal_juntar (decisão fechada).
  PERFORM pg_temp.ok('dedupe C2S: c2s ok (DK1)', pg_temp.c2s(CA, 'DK1', '5515900010061', 'origens-a20004@exemplo.test') = 'ok');
  PERFORM pg_temp.ok('dedupe C2S: Chaves com o telefone do lead C2S aberto = juntado', pg_temp.cnm(_tok, 'DC7', '15900010061') = 'juntado');
  PERFORM pg_temp.ok('dedupe C2S: Chaves ok (DC8)', pg_temp.cnm(_tok, 'DC8', '15900010062') = 'ok');
  PERFORM pg_temp.ok('dedupe C2S: C2S depois do Chaves NÃO junta (fluxo do C2S intacto)',
    pg_temp.c2s(CA, 'DK2', '5515900010062', 'origens-a20004@exemplo.test') = 'ok');

  -- Matriz (seção 7): lead do Chaves -> responsável vê; outro corretor e admin de outra org não veem; nota idem.
  SELECT id, responsavel_id INTO _l, _resp FROM public.leads WHERE organization_id = A AND externo_id = 'DC2';
  _outro := CASE WHEN _resp = C1 THEN C2 ELSE C1 END;
  _r := pg_temp.chamar(_resp, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('matriz: corretor da vez vê o lead do Chaves', _r = '1', _r);
  _r := pg_temp.chamar(_outro, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('matriz: outro corretor não vê o lead do Chaves', _r = '0', _r);
  _r := pg_temp.chamar(BA, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('matriz: admin de outra org não vê o lead do Chaves', _r = '0', _r);
  _r := pg_temp.chamar(AA, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('matriz: admin da org vê o lead do Chaves', _r = '1', _r);
  _r := pg_temp.chamar(_outro, 'SELECT count(*)::text FROM public.lead_eventos WHERE lead_id = ''' || _l || ''' AND para = ''aviso juntado''');
  PERFORM pg_temp.ok('matriz: outro corretor não vê a nota "aviso juntado"', _r = '0', _r);
  _r := pg_temp.chamar(_resp, 'SELECT count(*)::text FROM public.lead_eventos WHERE lead_id = ''' || _l || ''' AND para = ''aviso juntado''');
  PERFORM pg_temp.ok('matriz: corretor da vez vê as 2 notas "aviso juntado"', _r = '2', _r);
  _r := pg_temp.chamar(_resp, 'SELECT count(*)::text FROM public.lead_portal_avisos');
  PERFORM pg_temp.ok('matriz: avisos juntados sem leitura direta pelo app', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(_resp, 'SELECT count(*)::text FROM public.lead_avisos_corretor');
  PERFORM pg_temp.ok('matriz: fila de avisos sem leitura pelo corretor', _r ~ '^(ERRO:42501|0)$', _r);

  -- Token: gerar de novo invalida o anterior; desligar -> 401.
  _tok2 := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''chavesnamao'', ''gerar'')');
  PERFORM pg_temp.ok('chaves: gerar de novo invalida o anterior', _tok2 <> _tok AND pg_temp.cnm(_tok, 'CT1', '15900010071') = 'token');
  PERFORM pg_temp.ok('chaves: token novo recebe', pg_temp.cnm(_tok2, 'CT2', '15900010072') = 'ok');
  _r := pg_temp.chamar(AA, 'SELECT coalesce(public.lead_origem_token(''chavesnamao'', ''desligar''), ''nulo'')');
  PERFORM pg_temp.ok('chaves: desligar apaga o hash', _r = 'nulo'
    AND (SELECT token_hash IS NULL AND token_em IS NULL FROM public.lead_origens WHERE organization_id = A AND origem = 'chavesnamao'));
  PERFORM pg_temp.ok('chaves: depois de desligar = 401', pg_temp.cnm(_tok2, 'CT3', '15900010073') = 'token');
  PERFORM pg_temp.ok('chaves: desligar A não desliga B', pg_temp.cnm(_tokb, 'CT4', '15900010074') = 'ok');
  PERFORM pg_temp.ok('chaves: desligar mantém os contadores', (SELECT total > 0 FROM public.lead_origens WHERE organization_id = A AND origem = 'chavesnamao'));

  -- D6: só 'chavesnamao' entra; Imovelweb e Cliquei Mudei continuam fora (PR2b/PR2c).
  BEGIN
    PERFORM public.lead_inserir(A, 'X', '15900010081', NULL, 'imovelweb', NULL, NULL, NULL, false, NULL, 'I1');
    _r := 'aceitou';
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE; END;
  PERFORM pg_temp.ok('D6: lead_inserir ainda recusa imovelweb (22023)', _r = '22023', _r);
  PERFORM pg_temp.ok('D6: CHECK de origem com chavesnamao e sem imovelweb/cliqueimudei',
    (SELECT pg_get_constraintdef(oid) LIKE '%''chavesnamao''%' AND pg_get_constraintdef(oid) NOT LIKE '%imovelweb%'
       FROM pg_constraint WHERE conname = 'leads_origem_check'));
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''imovelweb'', ''gerar'')');
  PERFORM pg_temp.ok('Imovelweb continua aguardando o portal (22023)', _r = 'ERRO:22023', _r);
  PERFORM pg_temp.ok('atributos: lead_inserir igual à produção (search_path vazio, SECURITY DEFINER)',
    (SELECT proconfig::text = '{"search_path=\"\""}' AND prosecdef FROM pg_proc
      WHERE oid = 'public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure));
  PERFORM pg_temp.ok('lead_origens sem texto livre depois do Chaves',
    NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE ultimo_resultado !~ '^[a-z_]+$' OR ultimo_erro !~ '^[a-z_]+$'));

  UPDATE public.lead_config SET portal_aviso_whats = false WHERE organization_id = A;
END $$;
