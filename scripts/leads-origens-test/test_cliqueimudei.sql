-- Suíte da Cliquei Mudei / Leads4Sales (t_9da5244f, SPEC t_44f532fc seção 10, S3–S19). Roda DEPOIS da migration
-- 20270303120000, dentro da transação desfeita do runner (depois de test_chavesnamao.sql). Dados fictícios
-- (telefones 1590003xxxx, e-mails @exemplo.test); nenhum envio. Payload no formato do manual (seção 2 da SPEC).
CREATE OR REPLACE FUNCTION pg_temp.cm(_tok text, _ext text, _tel text, _extra jsonb DEFAULT '{}') RETURNS text
LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM pg_temp.sem_login();
  RETURN public.lead_cliqueimudei_receber(_tok, jsonb_build_object('leadOrigin', 'Leads4Sales',
           'timestamp', '2026-12-08T14:30:00.000Z', 'originLeadId', _ext, 'originListingId', 'CM-' || _ext,
           'clientListingId', 'IMOB-' || _ext, 'name', '  Cliente   Ficticio ' || _ext,
           'email', 'Cliente.' || _ext || '@Exemplo.test', 'ddd', left(_tel, 2), 'phone', substr(_tel, 3),
           'phoneNumber', _tel, 'message', 'Tenho interesse neste imovel ficticio') || _extra)->>'r';
END $c$;

DO $$
DECLARE
  A uuid := 'a2c00000-0000-4000-8000-0000000000a0'; B uuid := 'b2c00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a2c00000-0000-4000-8000-000000000001'; GA uuid := 'a2c00000-0000-4000-8000-000000000002';
  TL uuid := 'a2c00000-0000-4000-8000-000000000003'; C1 uuid := 'a2c00000-0000-4000-8000-000000000004';
  C2 uuid := 'a2c00000-0000-4000-8000-000000000005'; C3 uuid := 'a2c00000-0000-4000-8000-000000000006';
  CT uuid := 'a2c00000-0000-4000-8000-000000000007';
  BA uuid := 'b2c00000-0000-4000-8000-000000000001';
  ZA text := 'zapA_' || repeat('a', 40); CA text := 'c2sA_' || repeat('c', 40); NA text := 'cnmA_' || repeat('n', 40);
  CAPA uuid := 'c1a00000-0000-4000-8000-0000000000a1'; CAPB uuid := 'c1b00000-0000-4000-8000-0000000000b1';
  _u uuid; _r text; _j jsonb; _tok text; _tok2 text; _tokb text; _n int; _l uuid; _resp uuid; _outro uuid; _x record;
BEGIN
  -- Fixture extra: pessoa de Contratos (só papel da Locação, sem papel de leads) em A; captação em A e em B.
  SET LOCAL session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES (CT, 'origens-a20007@exemplo.test');
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone)
  VALUES (CT, 'Pessoa Ficticia 07', 'origens-a20007@exemplo.test', true, A, '15999900007');
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (A, CT, true);
  INSERT INTO public.locacao_papeis (organization_id, user_id, papel) VALUES (A, CT, 'contratos');
  INSERT INTO public.exclusive_captures (id, organization_id, captor_id, created_by, template, status, broker_name)
  VALUES (CAPA, A, C2, C2, 'campolim', 'aprovada', 'Corretor Ficticio'),
         (CAPB, B, BA, BA, 'campolim', 'aprovada', 'Corretor Ficticio');
  SET LOCAL session_replication_role = origin;
  -- Estado de partida: ZAP/C2S de A com os tokens da suíte; Chaves de A com token conhecido; aviso desligado.
  UPDATE public.lead_config SET grupo_olx_token_hash = encode(extensions.digest(ZA, 'sha256'), 'hex'), grupo_olx_token_em = now(),
         c2s_token_hash = encode(extensions.digest(CA, 'sha256'), 'hex'), c2s_desde = now() - interval '1 day',
         portal_aviso_whats = false, rodizio_ultimo_id = NULL, leads_juntar_horas = 24
   WHERE organization_id = A;
  UPDATE public.lead_origens SET token_hash = encode(extensions.digest(NA, 'sha256'), 'hex'), token_em = now()
   WHERE organization_id = A AND origem = 'chavesnamao';

  -- S15 matriz negativa: gerar/desligar o link por gestor, TL, corretor e contratos -> 42501; anon idem.
  FOREACH _u IN ARRAY ARRAY[GA, TL, C1, CT] LOOP
    _r := pg_temp.chamar(_u, 'SELECT public.lead_origem_token(''cliqueimudei'', ''gerar'')');
    PERFORM pg_temp.ok('S15 cm: papel ' || right(_u::text, 2) || ' barrado ao gerar link', _r = 'ERRO:42501', _r);
    _r := pg_temp.chamar(_u, 'SELECT public.lead_origem_token(''cliqueimudei'', ''desligar'')');
    PERFORM pg_temp.ok('S15 cm: papel ' || right(_u::text, 2) || ' barrado ao desligar', _r = 'ERRO:42501', _r);
  END LOOP;
  _r := pg_temp.chamar(NULL, 'SELECT public.lead_origem_token(''cliqueimudei'', ''gerar'')', 'anon');
  PERFORM pg_temp.ok('S15 cm: anon barrado ao gerar link', _r ~ '^ERRO:42501$', _r);
  PERFORM pg_temp.ok('S15 cm: recusas não criaram link',
    NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE origem = 'cliqueimudei' AND token_hash IS NOT NULL AND organization_id IN (A, B)));
  -- Recepção e dedupe só pelo servidor (service_role): admin, gestor, corretor e anon não executam.
  FOREACH _u IN ARRAY ARRAY[AA, GA, C1] LOOP
    _r := pg_temp.chamar(_u, 'SELECT (public.lead_cliqueimudei_receber(''' || repeat('x', 43) || ''', ''{}''::jsonb))::text');
    PERFORM pg_temp.ok('S15 cm: authenticated ' || right(_u::text, 2) || ' não executa lead_cliqueimudei_receber', _r = 'ERRO:42501', _r);
    _r := pg_temp.chamar(_u, 'SELECT public.lead_portal_juntar(''' || A || ''', ''15900030001'', ''x'', ''cliqueimudei'', NULL, NULL, NULL)::text');
    PERFORM pg_temp.ok('S15 cm: authenticated ' || right(_u::text, 2) || ' não executa lead_portal_juntar', _r = 'ERRO:42501', _r);
  END LOOP;
  _r := pg_temp.chamar(NULL, 'SELECT (public.lead_cliqueimudei_receber(''' || repeat('x', 43) || ''', ''{}''::jsonb))::text', 'anon');
  PERFORM pg_temp.ok('S15 cm: anon não executa lead_cliqueimudei_receber', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(NULL, 'SELECT public.lead_portal_juntar(''' || A || ''', ''15900030001'', ''x'', ''cliqueimudei'', NULL, NULL, NULL)::text', 'anon');
  PERFORM pg_temp.ok('S15 cm: anon não executa lead_portal_juntar', _r = 'ERRO:42501', _r);

  -- S12/S15 positivo: admin gera (base64url de 43), só o hash fica; antes de gerar qualquer token = 401.
  PERFORM pg_temp.ok('S12 cm: antes de gerar, qualquer token = token', pg_temp.cm('qualquer_' || repeat('q', 40), 'T0', '15900030000') = 'token');
  _tok := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''cliqueimudei'', ''gerar'')');
  PERFORM pg_temp.ok('S15 cm: admin gera token base64url de 43 (>= 40)', _tok ~ '^[A-Za-z0-9_-]{43}$', length(_tok)::text);
  PERFORM pg_temp.ok('S15 cm: banco guarda só o hash (lead_origens)',
    (SELECT token_hash = encode(extensions.digest(_tok, 'sha256'), 'hex') AND token_em IS NOT NULL
       FROM public.lead_origens WHERE organization_id = A AND origem = 'cliqueimudei'));
  PERFORM pg_temp.ok('S15 cm: token em claro não fica em nenhuma coluna de lead_origens',
    NOT EXISTS (SELECT 1 FROM public.lead_origens o WHERE strpos(o::text, _tok) > 0));

  -- S3 positivo: payload da seção 2 -> ok, campos, evento, distribuição, contador.
  PERFORM pg_temp.ok('S3 cm: payload do manual = ok', public.lead_cliqueimudei_receber(_tok, '{"leadOrigin":"Leads4Sales","timestamp":"2026-12-08T14:30:00.000Z","originLeadId":"L4S-100234","originListingId":"CM-778899","clientListingId":"IMOB-2026-045","name":"Cliente Ficticio Silva","email":"Cliente.Ficticio@Exemplo.TEST","ddd":"15","phone":"988776655","phoneNumber":"15988776655","message":"Tenho interesse neste imovel ficticio"}'::jsonb)->>'r' = 'ok');
  SELECT * INTO _x FROM public.leads WHERE organization_id = A AND origem = 'cliqueimudei' AND externo_id = 'L4S-100234';
  PERFORM pg_temp.ok('S3 cm: 1 lead origem cliqueimudei, externo_id L4S-100234',
    (SELECT count(*) FROM public.leads WHERE organization_id = A AND externo_id = 'L4S-100234') = 1 AND _x.origem = 'cliqueimudei');
  PERFORM pg_temp.ok('S3 cm: clientListingId -> anuncio_codigo; originListingId -> anuncio_portal_id',
    _x.anuncio_codigo = 'IMOB-2026-045' AND _x.anuncio_portal_id = 'CM-778899', coalesce(_x.anuncio_codigo, '-') || '/' || coalesce(_x.anuncio_portal_id, '-'));
  PERFORM pg_temp.ok('S3 cm: telefone 15988776655, e-mail minúsculo, nome e mensagem',
    _x.telefone = '15988776655' AND _x.email = 'cliente.ficticio@exemplo.test' AND _x.nome = 'Cliente Ficticio Silva'
    AND _x.mensagem = 'Tenho interesse neste imovel ficticio');
  PERFORM pg_temp.ok('S3 cm: tipo/temperatura/transação nulos; Funil de Venda',
    _x.portal_tipo IS NULL AND _x.portal_temperatura IS NULL AND _x.portal_transacao IS NULL AND _x.funil = 'venda', coalesce(_x.funil, '-'));
  PERFORM pg_temp.ok('S3 cm: 1 evento criado com a origem', (SELECT count(*) FROM public.lead_eventos
    WHERE lead_id = _x.id AND tipo = 'criado' AND para = 'cliqueimudei') = 1);
  PERFORM pg_temp.ok('S3 cm: distribuído pelo rodízio a um corretor da org', _x.responsavel_id IN (C1, C2, C3),
    coalesce(right(_x.responsavel_id::text, 2), '-'));
  SELECT jsonb_build_object('total', total, 'res', ultimo_resultado) INTO _j FROM public.lead_origens WHERE organization_id = A AND origem = 'cliqueimudei';
  PERFORM pg_temp.ok('S3 cm: contador ok = 1', _j = '{"total": 1, "res": "ok"}'::jsonb, _j::text);
  PERFORM pg_temp.ok('S14 cm: aviso desligado = nenhum aviso portal', NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE lead_id = _x.id));

  -- S4/S5: mesmo payload de novo (e com as chaves em outra ordem) -> duplicado, 1 lead. Aqui é SEQUENCIAL (mesma
  -- transação); a concorrência real (2 sessões simultâneas) é o S5c em concorrencia.sh, rodado pelo run.sh.
  PERFORM pg_temp.ok('S4 cm: mesmo payload de novo = duplicado', public.lead_cliqueimudei_receber(_tok, '{"originLeadId":"L4S-100234","name":"Cliente Ficticio Silva","ddd":"15","phone":"988776655"}'::jsonb)->>'r' = 'duplicado');
  PERFORM pg_temp.ok('S5 cm: reenvio com ordem invertida = duplicado', public.lead_cliqueimudei_receber(_tok, '{"phone":"988776655","ddd":"15","originLeadId":"L4S-100234"}'::jsonb)->>'r' = 'duplicado');
  PERFORM pg_temp.ok('S4/S5 cm: continua 1 lead', (SELECT count(*) FROM public.leads WHERE organization_id = A AND externo_id = 'L4S-100234') = 1);

  -- S6 sem clientListingId -> ok (D1), sem captação, rodízio.
  _r := pg_temp.cm(_tok, 'S6', '15900030006', '{"clientListingId": null}');
  SELECT * INTO _x FROM public.leads WHERE organization_id = A AND externo_id = 'S6' AND origem = 'cliqueimudei';
  PERFORM pg_temp.ok('S6 cm: sem clientListingId = ok (D1), sem captação, rodízio', _r = 'ok' AND _x.capture_id IS NULL
    AND _x.anuncio_codigo IS NULL AND _x.anuncio_portal_id = 'CM-S6' AND _x.responsavel_id IN (C1, C2, C3), _r);
  _r := pg_temp.cm(_tok, 'S6b', '15900030016', '{"clientListingId": "NAO-EXISTE-99"}');
  PERFORM pg_temp.ok('S6 cm: clientListingId sem imóvel correspondente = ok sem captação', _r = 'ok'
    AND (SELECT capture_id IS NULL FROM public.leads WHERE organization_id = A AND externo_id = 'S6b'), _r);

  -- S7 vínculo com a captação (código curto = 8 primeiros hex do id); outra org não vincula.
  _r := pg_temp.cm(_tok, 'S7', '15900030007', '{"clientListingId": "C1A00000"}');
  SELECT * INTO _x FROM public.leads WHERE organization_id = A AND externo_id = 'S7';
  PERFORM pg_temp.ok('S7 cm: clientListingId da captação da org -> capture_id e captador', _r = 'ok'
    AND _x.capture_id = CAPA AND _x.captador_id = C2, _r || ' ' || coalesce(_x.capture_id::text, '-'));
  PERFORM pg_temp.ok('S7 cm: evento vinculo gravado', EXISTS (SELECT 1 FROM public.lead_eventos WHERE lead_id = _x.id AND tipo = 'vinculo'));
  _r := pg_temp.cm(_tok, 'S7b', '15900030017', '{"clientListingId": null, "originListingId": "C1A00000"}');
  PERFORM pg_temp.ok('S7 cm: sem clientListingId, vincula pelo originListingId', _r = 'ok'
    AND (SELECT capture_id FROM public.leads WHERE organization_id = A AND externo_id = 'S7b') = CAPA, _r);
  _r := pg_temp.cm(_tok, 'S7c', '15900030027', '{"clientListingId": "C1B00000"}');
  PERFORM pg_temp.ok('S7 cm negativo cross-org: captação de B não vincula lead de A', _r = 'ok'
    AND (SELECT capture_id IS NULL AND captador_id IS NULL FROM public.leads WHERE organization_id = A AND externo_id = 'S7c'), _r);

  -- S8 contatos.
  _r := pg_temp.cm(_tok, 'S8a', '15900030081', '{"ddd": "", "phone": ""}');
  PERFORM pg_temp.ok('S8 cm: só phoneNumber', _r = 'ok' AND (SELECT telefone FROM public.leads WHERE organization_id = A AND externo_id = 'S8a') = '15900030081', _r);
  _r := pg_temp.cm(_tok, 'S8b', '15900030082', '{"ddd": "", "phone": "+55 (15) 90003-0082", "phoneNumber": null}');
  PERFORM pg_temp.ok('S8 cm: telefone com 55 vira DDD+número', _r = 'ok' AND (SELECT telefone FROM public.leads WHERE organization_id = A AND externo_id = 'S8b') = '15900030082', _r);
  _r := pg_temp.cm(_tok, 'S8c', '15900030083', '{"ddd": "", "phone": "", "phoneNumber": "5515900030083"}');
  PERFORM pg_temp.ok('S8 cm: phoneNumber com 55 vira DDD+número', _r = 'ok' AND (SELECT telefone FROM public.leads WHERE organization_id = A AND externo_id = 'S8c') = '15900030083', _r);
  _r := pg_temp.cm(_tok, 'S8d', '', '{"ddd": null, "phone": null, "phoneNumber": null}');
  PERFORM pg_temp.ok('S8 cm: só e-mail entra', _r = 'ok' AND (SELECT telefone IS NULL AND email = 'cliente.s8d@exemplo.test' FROM public.leads WHERE organization_id = A AND externo_id = 'S8d'), _r);
  PERFORM pg_temp.ok('S8 cm: nenhum contato = sem_contato', pg_temp.cm(_tok, 'S8e', '', '{"email": "nao-e-email", "phoneNumber": "12"}') = 'sem_contato');
  PERFORM pg_temp.ok('S8 cm: sem_contato não cria lead', NOT EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND externo_id = 'S8e'));
  _r := pg_temp.cm(_tok, 'S8f', '15900030086', jsonb_build_object('name', repeat('N', 300), 'message', '<script>alert(1)</script>' || repeat('m', 5000)));
  PERFORM pg_temp.ok('S8 cm: textos enormes cortados; <script> guardado como texto', _r = 'ok'
    AND (SELECT char_length(nome) = 120 AND char_length(mensagem) <= 4000 AND mensagem LIKE '<script>%' FROM public.leads WHERE organization_id = A AND externo_id = 'S8f'), _r);
  _r := pg_temp.cm(_tok, 'S8g', '15900030087', '{"name": "   ", "leadOrigin": "OutraPlataforma"}');
  PERFORM pg_temp.ok('S8 cm: nome vazio = "Lead Cliquei Mudei"; leadOrigin diferente aceito', _r = 'ok'
    AND (SELECT nome FROM public.leads WHERE organization_id = A AND externo_id = 'S8g') = 'Lead Cliquei Mudei', _r);

  -- S9 originLeadId.
  PERFORM pg_temp.ok('S9 cm: sem originLeadId = invalido', pg_temp.cm(_tok, 'S9', '15900030091', '{"originLeadId": null}') = 'invalido');
  PERFORM pg_temp.ok('S9 cm: originLeadId vazio = invalido', pg_temp.cm(_tok, 'S9', '15900030091', '{"originLeadId": "  "}') = 'invalido');
  PERFORM pg_temp.ok('S9 cm: originLeadId objeto = invalido', pg_temp.cm(_tok, 'S9', '15900030091', '{"originLeadId": {"a": 1}}') = 'invalido');
  PERFORM pg_temp.ok('S9 cm: corpo que não é objeto = invalido', (public.lead_cliqueimudei_receber(_tok, '[1]'::jsonb)->>'r') = 'invalido');
  _r := pg_temp.cm(_tok, '100777', '15900030092', '{"originLeadId": 100777}');
  PERFORM pg_temp.ok('S9 cm: originLeadId numérico aceito', _r = 'ok'
    AND EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND origem = 'cliqueimudei' AND externo_id = '100777'),
    _r || ' ' || coalesce((SELECT string_agg(externo_id, ',') FROM public.leads WHERE organization_id = A AND origem = 'cliqueimudei' AND externo_id LIKE '%777%'), '-'));
  PERFORM pg_temp.ok('S9 cm: invalido não cria lead', NOT EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND externo_id = 'S9'));

  -- S11 mesmo id em origem diferente não é duplicado.
  PERFORM pg_temp.ok('S11 cm: ZAP ok (X11)', pg_temp.zap(ZA, 'X11', '15900030111') = 'ok');
  PERFORM pg_temp.ok('S11 cm: mesmo id X11 na Cliquei Mudei (outro telefone) = ok, não duplicado', pg_temp.cm(_tok, 'X11', '15900030112') = 'ok');
  PERFORM pg_temp.ok('S11 cm: 2 leads X11 (grupo_olx e cliqueimudei)',
    (SELECT string_agg(origem, ',' ORDER BY origem) FROM public.leads WHERE organization_id = A AND externo_id = 'X11') = 'cliqueimudei,grupo_olx');

  -- S10 dedupe entre portais via lead_portal_juntar (ZAP e Chaves abertos < 24 h).
  PERFORM pg_temp.ok('S10 cm: ZAP ok (DZ31)', pg_temp.zap(ZA, 'DZ31', '15900030101') = 'ok');
  SELECT id INTO _l FROM public.leads WHERE organization_id = A AND externo_id = 'DZ31';
  SELECT count(*) INTO _n FROM public.leads WHERE organization_id = A;
  PERFORM pg_temp.ok('S10 cm: mesmo telefone do lead ZAP aberto = juntado', pg_temp.cm(_tok, 'DM31', '15900030101') = 'juntado');
  PERFORM pg_temp.ok('S10 cm: juntado não cria lead', (SELECT count(*) FROM public.leads WHERE organization_id = A) = _n);
  PERFORM pg_temp.ok('S10 cm: aviso juntado com origem cliqueimudei e o código do anúncio',
    (SELECT origem = 'cliqueimudei' AND lead_id = _l AND anuncio_codigo = 'IMOB-DM31' FROM public.lead_portal_avisos
      WHERE organization_id = A AND externo_id = 'DM31'));
  PERFORM pg_temp.ok('S10 cm: nota "aviso juntado" cita a Cliquei Mudei',
    EXISTS (SELECT 1 FROM public.lead_eventos WHERE lead_id = _l AND tipo = 'nota' AND para = 'aviso juntado'
             AND nota LIKE 'Novo aviso do portal Cliquei Mudei no anúncio IMOB-DM31 juntado a este lead.%'));
  PERFORM pg_temp.ok('S10 cm: reenvio do juntado = duplicado', pg_temp.cm(_tok, 'DM31', '15900030101') = 'duplicado');
  PERFORM pg_temp.ok('S10 cm: Chaves ok (DN32)', pg_temp.cnm(NA, 'DN32', '15900030102') = 'ok');
  PERFORM pg_temp.ok('S10 cm: mesmo telefone do lead do Chaves aberto = juntado', pg_temp.cm(_tok, 'DM32', '15900030102') = 'juntado');
  PERFORM pg_temp.ok('S10 cm: lead do Chaves continua chavesnamao', (SELECT origem FROM public.leads WHERE organization_id = A AND externo_id = 'DN32') = 'chavesnamao');
  PERFORM pg_temp.ok('S10 cm: C2S ok (DK33)', pg_temp.c2s(CA, 'DK33', '5515900030103', 'origens-a20004@exemplo.test') = 'ok');
  PERFORM pg_temp.ok('S10 cm: mesmo telefone do lead C2S aberto = juntado', pg_temp.cm(_tok, 'DM33', '15900030103') = 'juntado');
  --  lead ganho / perdido / simulado / > 24 h -> lead novo.
  UPDATE public.leads SET etapa = 'perdido', motivo_perda_id = (SELECT id FROM public.lead_motivos_perda WHERE organization_id = A LIMIT 1)
   WHERE organization_id = A AND externo_id = 'DZ31';
  PERFORM pg_temp.ok('S10 cm: lead perdido não junta = lead novo', pg_temp.cm(_tok, 'DM34', '15900030101') = 'ok');
  UPDATE public.leads SET etapa = 'ganho' WHERE organization_id = A AND externo_id = 'DM34';
  PERFORM pg_temp.ok('S10 cm: lead ganho não junta = lead novo', pg_temp.cm(_tok, 'DM35', '15900030101') = 'ok');
  UPDATE public.leads SET created_at = now() - interval '25 hours' WHERE organization_id = A AND externo_id = 'DM35';
  PERFORM pg_temp.ok('S10 cm: lead de 25 h não junta = lead novo', pg_temp.cm(_tok, 'DM36', '15900030101') = 'ok');
  UPDATE public.leads SET simulado = true WHERE organization_id = A AND externo_id = 'DM36';
  PERFORM pg_temp.ok('S10 cm: lead simulado não junta = lead novo', pg_temp.cm(_tok, 'DM37', '15900030101') = 'ok');

  -- S13 limite por origem: 600 do ZAP não bloqueiam a Cliquei Mudei; 600 da Cliquei Mudei = limite.
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) SELECT A, 'ok', 'grupo_olx' FROM generate_series(1, 600);
  PERFORM pg_temp.ok('S13 cm: 600 do ZAP não bloqueiam a Cliquei Mudei', pg_temp.cm(_tok, 'L1', '15900030131') = 'ok');
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = A AND origem = 'grupo_olx';
  INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) SELECT A, 'ok', 'cliqueimudei' FROM generate_series(1, 600);
  PERFORM pg_temp.ok('S13 cm: 600/h da Cliquei Mudei = limite', pg_temp.cm(_tok, 'L2', '15900030132') = 'limite');
  PERFORM pg_temp.ok('S13 cm: limite não cria lead', NOT EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND externo_id = 'L2'));
  PERFORM pg_temp.ok('S13 cm: limite da Cliquei Mudei não trava o Grupo ZAP', pg_temp.zap(ZA, 'L3', '15900030133') = 'ok');
  DELETE FROM public.lead_portal_recebimentos WHERE organization_id = A AND origem = 'cliqueimudei' AND resultado = 'ok';

  -- S12 módulo desligado / imobiliária inativa -> modulo.
  UPDATE public.organization_modules SET enabled = false WHERE organization_id = A AND module = 'leads';
  PERFORM pg_temp.ok('S12 cm: módulo leads desligado = modulo', pg_temp.cm(_tok, 'M1', '15900030121') = 'modulo');
  UPDATE public.organization_modules SET enabled = true WHERE organization_id = A AND module = 'leads';
  UPDATE public.organizations SET status = 'suspensa' WHERE id = A;
  PERFORM pg_temp.ok('S12 cm: imobiliária inativa (suspensa) = modulo', pg_temp.cm(_tok, 'M2', '15900030122') = 'modulo');
  UPDATE public.organizations SET status = 'ativa' WHERE id = A;
  PERFORM pg_temp.ok('S12 cm: modulo não cria lead', NOT EXISTS (SELECT 1 FROM public.leads WHERE organization_id = A AND externo_id IN ('M1', 'M2')));

  -- S14 aviso WhatsApp 'portal': ligado = 1 aviso ao corretor da vez; reenvio/juntado não reavisam.
  UPDATE public.lead_config SET portal_aviso_whats = true WHERE organization_id = A;
  PERFORM pg_temp.ok('S14 cm: ok com aviso ligado (P1)', pg_temp.cm(_tok, 'P1', '15900030141') = 'ok');
  SELECT id, responsavel_id INTO _l, _resp FROM public.leads WHERE organization_id = A AND externo_id = 'P1' AND origem = 'cliqueimudei';
  PERFORM pg_temp.ok('S14 cm: 1 aviso portal ao responsável, pendente',
    (SELECT count(*) = 1 AND bool_and(user_id = _resp AND status = 'pendente') FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal'));
  PERFORM pg_temp.ok('S14 cm: nenhum aviso para outra pessoa', NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE lead_id = _l AND user_id IS DISTINCT FROM _resp));
  PERFORM pg_temp.ok('S14 cm: reenvio = duplicado', pg_temp.cm(_tok, 'P1', '15900030141') = 'duplicado');
  PERFORM pg_temp.ok('S14 cm: mesmo telefone, outro id = juntado', pg_temp.cm(_tok, 'P2', '15900030141') = 'juntado');
  PERFORM pg_temp.ok('S14 cm: ainda 1 aviso depois de duplicado + juntado', (SELECT count(*) FROM public.lead_avisos_corretor WHERE lead_id = _l) = 1);
  IF (SELECT regexp_replace(coalesce(telefone, ''), '[^0-9]', '', 'g') FROM public.profiles WHERE id = _resp) <> '' THEN
    SELECT string_agg((x.texto LIKE '%Cliquei Mudei%')::text || '|' || (x.texto LIKE '%IMOB-P1%')::text, ';')
      INTO _r FROM public.lead_avisos_corretor_reservar(_l) x;
    PERFORM pg_temp.ok('S14 cm: reserva monta o texto com o portal e o anúncio', _r = 'true|true', coalesce(_r, '(nulo)'));
  ELSE
    PERFORM count(*) FROM public.lead_avisos_corretor_reservar(_l);
    PERFORM pg_temp.ok('S14 cm: reserva monta o texto com o portal e o anúncio',
      (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'sem_telefone', 'sem_telefone');
  END IF;
  UPDATE public.lead_config SET portal_aviso_whats = false WHERE organization_id = A;

  -- S16 painel: admin vê cliqueimudei ligado e contadores; gestor/corretor -> 42501.
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origens_painel()::text');
  PERFORM pg_temp.ok('S16 cm: painel do admin mostra cliqueimudei ligado com contador, sem token nem hash',
    strpos(_r, _tok) = 0 AND _r !~ '[0-9a-f]{64}'
    AND (SELECT (o->>'ligado')::boolean AND (o->>'total')::int > 0 FROM jsonb_array_elements(_r::jsonb->'origens') o WHERE o->>'origem' = 'cliqueimudei'), left(_r, 200));
  FOREACH _u IN ARRAY ARRAY[GA, TL, C1, CT] LOOP
    _r := pg_temp.chamar(_u, 'SELECT public.lead_origens_painel()::text');
    PERFORM pg_temp.ok('S16 cm: painel por ' || right(_u::text, 2) || ' = 42501 (sem contagem)', _r = 'ERRO:42501', left(_r, 80));
  END LOOP;
  _r := pg_temp.chamar(BA, 'SELECT public.lead_origens_painel()::text');
  PERFORM pg_temp.ok('S16 cm cross-org: admin B vê a Cliquei Mudei dele desligada e zerada',
    (SELECT NOT (o->>'ligado')::boolean AND coalesce((o->>'total')::int, 0) = 0 FROM jsonb_array_elements(_r::jsonb->'origens') o WHERE o->>'origem' = 'cliqueimudei'), left(_r, 200));

  -- S17 RLS do lead (positivo e negativo com SET ROLE).
  SELECT id, responsavel_id INTO _l, _resp FROM public.leads WHERE organization_id = A AND externo_id = 'L4S-100234';
  _outro := CASE WHEN _resp = C1 THEN C2 ELSE C1 END;
  _r := pg_temp.chamar(_resp, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('S17 cm: corretor da vez vê o lead da Cliquei Mudei', _r = '1', _r);
  _r := pg_temp.chamar(_outro, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('S17 cm: outro corretor não vê o lead da Cliquei Mudei', _r = '0', _r);
  _r := pg_temp.chamar(CT, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('S17 cm: Contratos (sem módulo de leads) não vê o lead', _r ~ '^(0|ERRO:42501)$', _r);
  _r := pg_temp.chamar(BA, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('S17 cm: admin de outra org não vê o lead', _r = '0', _r);
  _r := pg_temp.chamar(AA, 'SELECT count(*)::text FROM public.leads WHERE id = ''' || _l || '''');
  PERFORM pg_temp.ok('S17 cm: admin da org vê o lead', _r = '1', _r);
  _r := pg_temp.chamar(_resp, 'SELECT count(*)::text FROM public.lead_portal_recebimentos');
  PERFORM pg_temp.ok('S17 cm: recebimentos técnicos sem leitura pelo app', _r ~ '^(ERRO:42501|0)$', _r);
  _r := pg_temp.chamar(AA, 'SELECT count(*)::text FROM public.lead_origens WHERE token_hash IS NOT NULL');
  PERFORM pg_temp.ok('S17 cm: hash do token sem leitura pelo admin', _r ~ '^(ERRO:42501|0)$', _r);

  -- S18 cadastro manual com origem cliqueimudei -> 22023 (lead_criar e lead_inserir com autor).
  _r := pg_temp.chamar(AA, 'SELECT public.lead_criar(''Cliente Ficticio Manual'', ''15900030181'', NULL, ''cliqueimudei'')::text');
  PERFORM pg_temp.ok('S18 cm: lead_criar (cadastro manual) com cliqueimudei = 22023', _r = 'ERRO:22023', _r);
  BEGIN
    PERFORM public.lead_inserir(A, 'X', '15900030182', NULL, 'cliqueimudei', NULL, NULL, AA, false, NULL, 'MAN1');
    _r := 'aceitou';
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE; END;
  PERFORM pg_temp.ok('S18 cm: lead_inserir com autor (manual) e cliqueimudei = 22023', _r = '22023', _r);
  PERFORM pg_temp.ok('S18 cm: nenhum lead manual cliqueimudei', NOT EXISTS (SELECT 1 FROM public.leads WHERE origem = 'cliqueimudei' AND created_by IS NOT NULL));
  _r := pg_temp.chamar(AA, 'SELECT public.lead_criar(''Cliente Ficticio Manual'', ''15900030183'', NULL, ''manual'')::text');
  PERFORM pg_temp.ok('S18 cm: cadastro manual com origem manual continua (positivo)', _r ~ '^[0-9a-f-]{36}$', _r);
  BEGIN
    PERFORM public.lead_inserir(A, 'X', '15900030184', NULL, 'imovelweb', NULL, NULL, NULL, false, NULL, 'IW1');
    _r := 'aceitou';
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE; END;
  PERFORM pg_temp.ok('S18 cm: Imovelweb continua fora (22023)', _r = '22023', _r);
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''imovelweb'', ''gerar'')');
  PERFORM pg_temp.ok('S18 cm: Imovelweb continua aguardando o portal (22023)', _r = 'ERRO:22023', _r);

  -- S12 token: outra org, Chaves, trocado, desligado.
  _tokb := pg_temp.chamar(BA, 'SELECT public.lead_origem_token(''cliqueimudei'', ''gerar'')');
  PERFORM pg_temp.ok('S12 cm: admin B gera o link dele', _tokb ~ '^[A-Za-z0-9_-]{43}$' AND _tokb <> _tok);
  _r := pg_temp.cm(_tokb, 'L4S-100234', '15988776655');
  PERFORM pg_temp.ok('S12 cm cross-org: token de B cria lead só em B (mesmo id e telefone de A)', _r = 'ok'
    AND (SELECT count(*) FROM public.leads WHERE origem = 'cliqueimudei' AND externo_id = 'L4S-100234' AND organization_id = B) = 1
    AND (SELECT count(*) FROM public.leads WHERE origem = 'cliqueimudei' AND externo_id = 'L4S-100234' AND organization_id = A) = 1, _r);
  PERFORM pg_temp.ok('S12 cm: token do Chaves não vale na Cliquei Mudei', pg_temp.cm(NA, 'TK1', '15900030151') = 'token');
  PERFORM pg_temp.ok('S12 cm: token da Cliquei Mudei não vale no Chaves', pg_temp.cnm(_tok, 'TK2', '15900030152') = 'token');
  PERFORM pg_temp.ok('S12 cm: token da Cliquei Mudei não vale no Grupo ZAP', pg_temp.zap(_tok, 'TK3', '15900030153') = 'token');
  PERFORM pg_temp.ok('S12 cm: token errado = token', pg_temp.cm('errado_' || repeat('e', 40), 'TK4', '15900030154') = 'token');
  PERFORM pg_temp.ok('S12 cm: token mal formado = token', pg_temp.cm('curto', 'TK5', '15900030155') = 'token');
  _tok2 := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''cliqueimudei'', ''gerar'')');
  PERFORM pg_temp.ok('S12/S15 cm: gerar de novo invalida o anterior', _tok2 <> _tok AND pg_temp.cm(_tok, 'TK6', '15900030156') = 'token');
  PERFORM pg_temp.ok('S12 cm: token novo recebe', pg_temp.cm(_tok2, 'TK7', '15900030157') = 'ok');
  _r := pg_temp.chamar(AA, 'SELECT coalesce(public.lead_origem_token(''cliqueimudei'', ''desligar''), ''nulo'')');
  PERFORM pg_temp.ok('S12/S15 cm: desligar apaga o hash', _r = 'nulo'
    AND (SELECT token_hash IS NULL AND token_em IS NULL FROM public.lead_origens WHERE organization_id = A AND origem = 'cliqueimudei'));
  PERFORM pg_temp.ok('S12 cm: link desligado = token', pg_temp.cm(_tok2, 'TK8', '15900030158') = 'token');
  PERFORM pg_temp.ok('S12 cm: desligar A não desliga B', pg_temp.cm(_tokb, 'TK9', '15900030159') = 'ok');
  PERFORM pg_temp.ok('S12 cm: desligar mantém os contadores', (SELECT total > 0 FROM public.lead_origens WHERE organization_id = A AND origem = 'cliqueimudei'));
  PERFORM pg_temp.ok('S12 cm: lead_origens sem texto livre',
    NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE ultimo_resultado !~ '^[a-z_]+$' OR ultimo_erro !~ '^[a-z_]+$'));

  -- S19 atributos e diferença mínima de corpo.
  PERFORM pg_temp.ok('S19 cm: lead_inserir, lead_origem_token e receptor com search_path vazio, SECURITY DEFINER, voláteis',
    (SELECT bool_and(proconfig::text = '{"search_path=\"\""}' AND prosecdef AND provolatile = 'v') FROM pg_proc
      WHERE oid IN ('public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure,
                    'public.lead_origem_token(text,text)'::regprocedure, 'public.lead_cliqueimudei_receber(text,jsonb)'::regprocedure)));
  PERFORM pg_temp.ok('S19 cm: lead_inserir só difere pela lista + a recusa manual (md5 volta ao pós-PR2a)',
    md5(replace(regexp_replace(pg_get_functiondef('public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure),
          E'  -- t_9da5244f[^\\n]*\\n  -- usu[^\\n]*\\n  IF _origem = ''cliqueimudei'' AND _autor IS NOT NULL THEN\\n    RAISE[^\\n]*\\n  END IF;\\n', ''),
        ', ''cliqueimudei'')', ')')) = '0564de47603e4b0b8b6d19cea7b6b88d');
  PERFORM pg_temp.ok('S19 cm: lead_origem_token só difere pelo ramo novo (md5 volta ao pós-PR2a)',
    md5(regexp_replace(pg_get_functiondef('public.lead_origem_token(text,text)'::regprocedure),
          E'  ELSIF _origem = ''cliqueimudei'' THEN\\n.*?RETURN _tok;\\n', '')) = '2097262e59783c1459203f52d5d3d78e');
  PERFORM pg_temp.ok('S19 cm: grants do receptor = só service_role (sem PUBLIC, anon, authenticated)',
    (SELECT NOT has_function_privilege('authenticated', oid, 'EXECUTE') AND NOT has_function_privilege('anon', oid, 'EXECUTE')
          AND has_function_privilege('service_role', oid, 'EXECUTE') AND proacl::text NOT LIKE '%{=X%' AND proacl::text NOT LIKE '%,=X%'
       FROM pg_proc WHERE oid = 'public.lead_cliqueimudei_receber(text,jsonb)'::regprocedure),
    (SELECT proacl::text FROM pg_proc WHERE oid = 'public.lead_cliqueimudei_receber(text,jsonb)'::regprocedure));
END $$;
