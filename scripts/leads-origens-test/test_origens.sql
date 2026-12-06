-- Suíte leads-origens (t_badc5082, SPEC t_96df44f9 seção 14). Roda DEPOIS da migration 20270219120000, dentro da
-- transação desfeita do runner. Pré-requisitos: helpers.sql e base.sql. Dados fictícios; nenhum envio.
DO $$
DECLARE
  A uuid := 'a2c00000-0000-4000-8000-0000000000a0'; B uuid := 'b2c00000-0000-4000-8000-0000000000b0';
  AA uuid := 'a2c00000-0000-4000-8000-000000000001'; GA uuid := 'a2c00000-0000-4000-8000-000000000002';
  TL uuid := 'a2c00000-0000-4000-8000-000000000003'; C1 uuid := 'a2c00000-0000-4000-8000-000000000004';
  C2 uuid := 'a2c00000-0000-4000-8000-000000000005'; C3 uuid := 'a2c00000-0000-4000-8000-000000000006';
  BA uuid := 'b2c00000-0000-4000-8000-000000000001'; CB uuid := 'b2c00000-0000-4000-8000-000000000002';
  ZA text := 'zapA_' || repeat('a', 40); ZB text := 'zapB_' || repeat('b', 40); CA text := 'c2sA_' || repeat('c', 40);
  _u uuid; _f text; _r text; _j jsonb; _tok text; _tok2 text; _n int; _l uuid; _resp uuid; _resp2 uuid; _st text;
  _fs text[] := ARRAY['SELECT public.lead_origens_painel()::text', 'SELECT public.lead_origem_token(''grupo_olx'', ''gerar'')',
                      'SELECT public.lead_origem_token(''c2s'', ''desligar'')', 'SELECT public.lead_portal_aviso_configurar(true)::text',
                      'SELECT public.lead_portal_prontidao()::text'];
BEGIN
  -- (a) Negativos de papel: corretor, gestor, team leader e anon -> 42501 em TODAS as funções novas, sem efeito.
  FOREACH _u IN ARRAY ARRAY[C1, GA, TL] LOOP
    FOREACH _f IN ARRAY _fs LOOP
      _r := pg_temp.chamar(_u, _f);
      PERFORM pg_temp.ok('papel ' || right(_u::text, 2) || ' barrado: ' || left(_f, 60), _r = 'ERRO:42501', _r);
    END LOOP;
  END LOOP;
  FOREACH _f IN ARRAY _fs LOOP
    _r := pg_temp.chamar(NULL, _f, 'anon');
    PERFORM pg_temp.ok('anon barrado: ' || left(_f, 60), _r = 'ERRO:42501', _r);
  END LOOP;
  PERFORM pg_temp.ok('nada mudou depois das recusas (tokens e chave do aviso de A iguais)',
    (SELECT grupo_olx_token_hash = encode(extensions.digest(ZA, 'sha256'), 'hex') AND c2s_token_hash IS NOT NULL
            AND NOT portal_aviso_whats FROM public.lead_config WHERE organization_id = A));
  -- D3: gestor não gera mais o link do Grupo ZAP pela função antiga.
  _r := pg_temp.chamar(GA, 'SELECT public.lead_grupo_olx_token(''gerar'')');
  PERFORM pg_temp.ok('D3: gestor barrado em lead_grupo_olx_token', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(C1, 'SELECT public.lead_grupo_olx_token(''desligar'')');
  PERFORM pg_temp.ok('D3: corretor barrado em lead_grupo_olx_token', _r = 'ERRO:42501', _r);
  -- Tabela e colunas: sem acesso direto do app.
  _r := pg_temp.chamar(AA, 'SELECT count(*)::text FROM public.lead_origens');
  PERFORM pg_temp.ok('admin: SELECT direto em lead_origens negado', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(C1, 'SELECT count(*)::text FROM public.lead_origens');
  PERFORM pg_temp.ok('corretor: SELECT direto em lead_origens negado', _r = 'ERRO:42501', _r);
  _r := pg_temp.chamar(NULL, 'SELECT count(*)::text FROM public.lead_origens', 'anon');
  PERFORM pg_temp.ok('anon: SELECT direto em lead_origens negado', _r = 'ERRO:42501', _r);
  PERFORM pg_temp.ok('token_hash sem GRANT para authenticated/anon',
    NOT has_column_privilege('authenticated', 'public.lead_origens', 'token_hash', 'SELECT')
    AND NOT has_column_privilege('anon', 'public.lead_origens', 'token_hash', 'SELECT'));
  PERFORM pg_temp.ok('RLS ligada em lead_origens', (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.lead_origens'::regclass));
  PERFORM pg_temp.ok('portal_aviso_whats sem GRANT de leitura para authenticated',
    NOT has_column_privilege('authenticated', 'public.lead_config', 'portal_aviso_whats', 'SELECT'));
  PERFORM pg_temp.ok('contador e texto do aviso só para service_role',
    NOT has_function_privilege('authenticated', 'public.lead_origem_contar(uuid,text,text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.lead_portal_aviso_texto(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.lead_origem_contar(uuid,text,text)', 'EXECUTE'));

  -- (b) Positivos do admin, só da própria imobiliária (cross-org).
  _j := pg_temp.chamar(AA, 'SELECT public.lead_origens_painel()::text')::jsonb;
  PERFORM pg_temp.ok('admin A: painel com 5 origens na ordem do cartão',
    (SELECT array_agg(o->>'origem' ORDER BY i) FROM jsonb_array_elements(_j->'origens') WITH ORDINALITY x(o, i))
      = ARRAY['grupo_olx', 'chavesnamao', 'imovelweb', 'cliqueimudei', 'c2s'], _j::text);
  PERFORM pg_temp.ok('admin A: ZAP e C2S ligados; os 3 novos desligados',
    (SELECT string_agg(o->>'origem' || '=' || (o->>'ligado'), ',') FROM jsonb_array_elements(_j->'origens') o)
      = 'grupo_olx=true,chavesnamao=false,imovelweb=false,cliqueimudei=false,c2s=true');
  PERFORM pg_temp.ok('admin A: painel nunca traz token nem hash', _j::text !~* ('token|hash|' || ZA), _j::text);
  PERFORM pg_temp.ok('admin A: aviso nasce desligado e janela 24 h', (_j->>'aviso_whats') = 'false' AND (_j->>'juntar_horas') = '24');
  _j := pg_temp.chamar(BA, 'SELECT public.lead_origens_painel()::text')::jsonb;
  PERFORM pg_temp.ok('cross-org: admin B vê só a org B (C2S de A não aparece ligado)',
    (SELECT string_agg(o->>'origem' || '=' || (o->>'ligado'), ',') FROM jsonb_array_elements(_j->'origens') o)
      = 'grupo_olx=true,chavesnamao=false,imovelweb=false,cliqueimudei=false,c2s=false', _j::text);
  _j := pg_temp.chamar(AA, 'SELECT public.lead_portal_prontidao()::text')::jsonb;
  PERFORM pg_temp.ok('prontidão A: só números (6 aptos, 1 sem celular)', _j = '{"aptos": 6, "sem_celular": 1}'::jsonb, _j::text);
  _j := pg_temp.chamar(BA, 'SELECT public.lead_portal_prontidao()::text')::jsonb;
  PERFORM pg_temp.ok('prontidão B (cross-org): 2 aptos, 0 sem celular', _j = '{"aptos": 2, "sem_celular": 0}'::jsonb, _j::text);

  -- (6) Contadores: ok / duplicado / token inválido / juntado / sem contato.
  PERFORM pg_temp.ok('zap ok', pg_temp.zap(ZA, 'Z1', '15900003001') = 'ok');
  PERFORM pg_temp.ok('zap duplicado', pg_temp.zap(ZA, 'Z1', '15900003001') = 'duplicado');
  PERFORM pg_temp.ok('zap token inválido = token', pg_temp.zap('zapX_' || repeat('x', 40), 'Z9', '15900003009') = 'token');
  SELECT jsonb_build_object('total', total, 'res', ultimo_resultado, 'erro', ultimo_erro, 'em', ultimo_em IS NOT NULL)
    INTO _j FROM public.lead_origens WHERE organization_id = A AND origem = 'grupo_olx';
  PERFORM pg_temp.ok('contador ZAP A: total 1, último = duplicado, sem erro, último lead preenchido',
    _j = '{"total": 1, "res": "duplicado", "erro": null, "em": true}'::jsonb, _j::text);
  PERFORM pg_temp.ok('zap sem contato', pg_temp.zap(ZA, 'Z2', '1', '{"phone": "", "ddd": ""}') = 'sem_contato');
  PERFORM pg_temp.ok('zap juntado (mesmo telefone, outro evento)', pg_temp.zap(ZA, 'Z3', '15900003001') = 'juntado');
  SELECT jsonb_build_object('total', total, 'res', ultimo_resultado, 'erro', ultimo_erro, 'erro_em', ultimo_erro_em IS NOT NULL)
    INTO _j FROM public.lead_origens WHERE organization_id = A AND origem = 'grupo_olx';
  PERFORM pg_temp.ok('contador ZAP A: juntado soma (total 2), último erro = só o código sem_contato',
    _j = '{"total": 2, "res": "juntado", "erro": "sem_contato", "erro_em": true}'::jsonb, _j::text);
  PERFORM pg_temp.ok('contadores sem texto livre (só códigos [a-z_])',
    NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE organization_id IN (A, B)
                 AND (ultimo_resultado !~ '^[a-z_]+$' OR ultimo_erro !~ '^[a-z_]+$')));
  PERFORM pg_temp.ok('contador não guarda telefone/nome (nenhuma coluna de texto livre)',
    NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_origens'
                 AND column_name ~ 'nome|telefone|email|mensagem|corpo'));
  PERFORM pg_temp.ok('token inválido não conta para nenhuma org (B intacta)',
    NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE organization_id = B));
  PERFORM pg_temp.ok('limite 600/h é por origem: recebimentos do ZAP marcados grupo_olx',
    (SELECT bool_and(origem = 'grupo_olx') FROM public.lead_portal_recebimentos WHERE organization_id = A));
  PERFORM pg_temp.ok('aviso juntado marcado com a origem', (SELECT origem FROM public.lead_portal_avisos WHERE organization_id = A AND externo_id = 'Z3') = 'grupo_olx');
  PERFORM pg_temp.ok('c2s ok (só contador)', pg_temp.c2s(CA, 'K1', '5515900004001', 'origens-a20004@exemplo.test') = 'ok');
  PERFORM pg_temp.ok('c2s sem corretor', pg_temp.c2s(CA, 'K2', '5515900004002', 'ninguem@exemplo.test') = 'sem_corretor');
  SELECT jsonb_build_object('total', total, 'res', ultimo_resultado, 'erro', ultimo_erro)
    INTO _j FROM public.lead_origens WHERE organization_id = A AND origem = 'c2s';
  PERFORM pg_temp.ok('contador C2S A: total 1, último erro sem_corretor', _j = '{"total": 1, "res": "sem_corretor", "erro": "sem_corretor"}'::jsonb, _j::text);
  _j := pg_temp.chamar(AA, 'SELECT public.lead_origens_painel()::text')::jsonb;
  PERFORM pg_temp.ok('painel do admin mostra os contadores',
    (SELECT (o->>'total')::int FROM jsonb_array_elements(_j->'origens') o WHERE o->>'origem' = 'grupo_olx') = 2
    AND (SELECT o->>'ultimo_erro' FROM jsonb_array_elements(_j->'origens') o WHERE o->>'origem' = 'c2s') = 'sem_corretor');

  -- (d) Aviso "portal": chave falsa = 0 avisos.
  PERFORM pg_temp.ok('chave desligada: 0 avisos portal na org A',
    NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE organization_id = A AND evento = 'portal'));
  _r := pg_temp.chamar(AA, 'SELECT public.lead_portal_aviso_configurar(true)::text');
  PERFORM pg_temp.ok('admin liga o aviso', _r = 'true', _r);
  PERFORM pg_temp.ok('ligar o aviso de A não liga o de B', NOT (SELECT portal_aviso_whats FROM public.lead_config WHERE organization_id = B));
  PERFORM pg_temp.ok('zap ok com aviso ligado', pg_temp.zap(ZA, 'Z4', '15900003004') = 'ok');
  SELECT id, responsavel_id INTO _l, _resp FROM public.leads WHERE organization_id = A AND externo_id = 'Z4';
  PERFORM pg_temp.ok('lead Z4 distribuído pelo rodízio a um corretor', _resp IN (C1, C2, C3), coalesce(right(_resp::text, 2), '-'));
  SELECT count(*) INTO _n FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal';
  PERFORM pg_temp.ok('1 aviso portal para o lead', _n = 1, _n::text);
  PERFORM pg_temp.ok('destinatário = responsavel_id, status pendente',
    (SELECT user_id = _resp AND status = 'pendente' FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal'));
  PERFORM pg_temp.ok('nenhum aviso para admin/gestor/outro corretor',
    NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE lead_id = _l AND user_id <> _resp));
  PERFORM pg_temp.ok('reenvio do mesmo id = duplicado', pg_temp.zap(ZA, 'Z4', '15900003004') = 'duplicado');
  PERFORM pg_temp.ok('mesmo telefone por outro evento = juntado', pg_temp.zap(ZA, 'Z5', '15900003004') = 'juntado');
  SELECT count(*) INTO _n FROM public.lead_avisos_corretor WHERE organization_id = A AND evento = 'portal';
  PERFORM pg_temp.ok('ainda 1 aviso depois de duplicado + juntado', _n = 1, _n::text);
  -- Reserva: sai só para o responsável, texto montado no envio, telefone do corretor.
  SELECT string_agg(x.telefone || '|' || (x.texto LIKE '%Novo lead de portal para você%')::text
                    || '|' || (x.texto LIKE '%Grupo ZAP%')::text || '|' || (x.texto LIKE '%REF-Z4%')::text
                    || '|' || (x.texto LIKE '%Aceite em *Meus leads*%1 h%')::text, ';')
    INTO _r FROM public.lead_avisos_corretor_reservar(_l) x;
  PERFORM pg_temp.ok('reserva: 1 mensagem ao celular do responsável com portal, ref. e prazo',
    _r = (SELECT regexp_replace(telefone, '[^0-9]', '', 'g') FROM public.profiles WHERE id = _resp) || '|true|true|true|true', _r);
  PERFORM pg_temp.ok('reserva marcou enviando', (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'enviando');
  -- "enviando" nunca é mexido por troca de responsável.
  UPDATE public.leads SET responsavel_id = CASE WHEN _resp = C1 THEN C2 ELSE C1 END WHERE id = _l;
  PERFORM pg_temp.ok('troca durante o envio não mexe no aviso (enviando, mesmo user)',
    (SELECT user_id = _resp AND status = 'enviando' FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal'));
  UPDATE public.leads SET responsavel_id = _resp WHERE id = _l;
  PERFORM public.lead_avisos_corretor_resultado((SELECT id FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal'), true);
  -- (4) Aceite vencido: lead_distribuir excluindo o atual -> próximo corretor; aviso passa a ele, pendente.
  -- Rodízio recomeça do menor id (C1, depois C2): o próximo nunca é o C3 (sem celular), que tem teste próprio abaixo.
  UPDATE public.lead_config SET rodizio_ultimo_id = NULL WHERE organization_id = A;
  _resp2 := public.lead_distribuir(_l, _resp, 'aceite vencido', NULL);
  PERFORM pg_temp.ok('aceite vencido: próximo é corretor com celular', _resp2 IN (C1, C2), coalesce(right(_resp2::text, 2), '-'));
  PERFORM pg_temp.ok('aceite vencido: lead foi a outro corretor', _resp2 IS NOT NULL AND _resp2 <> _resp, coalesce(right(_resp2::text, 2), '-'));
  PERFORM pg_temp.ok('aviso atualizado para o NOVO corretor e pendente',
    (SELECT user_id = _resp2 AND status = 'pendente' AND enviado_em IS NULL FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal'));
  PERFORM pg_temp.ok('o corretor anterior não tem aviso pendente',
    NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE lead_id = _l AND user_id = _resp AND status = 'pendente'));
  -- Mesmo corretor reatribuído: sem reenvio.
  PERFORM public.lead_avisos_corretor_resultado((SELECT id FROM public.lead_avisos_corretor x
     WHERE x.lead_id = _l AND x.evento = 'portal' AND x.id IN (SELECT aviso_id FROM public.lead_avisos_corretor_reservar(_l))), true);
  PERFORM pg_temp.ok('novo corretor recebeu (enviada)', (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'enviada');
  UPDATE public.leads SET responsavel_id = _resp2, updated_at = now() WHERE id = _l;
  PERFORM pg_temp.ok('mesmo corretor reatribuído: sem reenvio (continua enviada)',
    (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'enviada');
  -- Corretor que pega o lead para si (auth.uid = novo responsável) não é avisado de si mesmo.
  PERFORM pg_temp.como(C3);
  UPDATE public.leads SET responsavel_id = C3 WHERE id = _l AND _resp2 <> C3;
  PERFORM pg_temp.sem_login();
  PERFORM pg_temp.ok('quem pega o lead para si não recebe aviso de si mesmo',
    (SELECT user_id <> C3 OR _resp2 = C3 FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal'));
  -- Corretor sem celular: aviso vira sem_telefone (sino continua).
  UPDATE public.lead_config SET rodizio_ultimo_id = C2 WHERE organization_id = A;  -- próximo = C3 (sem celular)
  PERFORM pg_temp.ok('zap ok para C3', pg_temp.zap(ZA, 'Z6', '15900003006') = 'ok');
  SELECT id INTO _l FROM public.leads WHERE organization_id = A AND externo_id = 'Z6';
  PERFORM pg_temp.ok('lead Z6 com C3', (SELECT responsavel_id FROM public.leads WHERE id = _l) = C3);
  PERFORM count(*) FROM public.lead_avisos_corretor_reservar(_l);
  PERFORM pg_temp.ok('C3 sem celular: aviso sem_telefone', (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'sem_telefone');
  -- Chave desligada depois: o pendente não sai.
  PERFORM pg_temp.ok('zap ok (Z7)', pg_temp.zap(ZA, 'Z7', '15900003007') = 'ok');
  SELECT id INTO _l FROM public.leads WHERE organization_id = A AND externo_id = 'Z7';
  _r := pg_temp.chamar(AA, 'SELECT public.lead_portal_aviso_configurar(false)::text');
  SELECT count(*) INTO _n FROM public.lead_avisos_corretor_reservar(_l);
  PERFORM pg_temp.ok('chave desligada: reserva não entrega o pendente', _n = 0 AND
    (SELECT status FROM public.lead_avisos_corretor WHERE lead_id = _l AND evento = 'portal') = 'pendente', _n::text);
  PERFORM pg_temp.ok('C2S não gera aviso portal (fluxo próprio)',
    NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor av JOIN public.leads ld ON ld.id = av.lead_id
                 WHERE av.evento = 'portal' AND ld.origem = 'c2s'));
  -- Lead simulado (simulador do ADM) não gera aviso, mesmo com a chave ligada.
  UPDATE public.lead_config SET portal_aviso_whats = true WHERE organization_id = A;
  _l := public.lead_inserir(A, 'Cliente Ficticio Simulado', '15900003010', NULL, 'grupo_olx', NULL, NULL, NULL, true, NULL, 'S1');
  _resp := public.lead_distribuir(_l, NULL, 'simulado', NULL);
  PERFORM pg_temp.ok('lead simulado distribuído e sem aviso portal',
    _resp IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE lead_id = _l), coalesce(right(_resp::text, 2), '-'));
  -- Lead manual (não é de portal) também não.
  _l := public.lead_inserir(A, 'Cliente Ficticio Manual', '15900003011', NULL, 'manual', NULL, NULL, NULL, false, NULL, NULL);
  _resp := public.lead_distribuir(_l, NULL, 'manual', NULL);
  PERFORM pg_temp.ok('lead manual sem aviso portal', NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor WHERE lead_id = _l));
  UPDATE public.lead_config SET portal_aviso_whats = false WHERE organization_id = A;

  -- (e) Dedupe cross-origem: lead do portal com o telefone de um lead C2S aberto -> juntado; fora da janela -> novo.
  PERFORM pg_temp.ok('c2s ok (K3)', pg_temp.c2s(CA, 'K3', '5515900005001', 'origens-a20005@exemplo.test') = 'ok');
  PERFORM pg_temp.ok('ZAP com telefone do lead C2S aberto (24 h) = juntado', pg_temp.zap(ZA, 'Z8', '15900005001') = 'juntado');
  UPDATE public.leads SET created_at = now() - interval '25 hours' WHERE organization_id = A AND externo_id = 'K3';
  PERFORM pg_temp.ok('fora da janela (25 h) = lead novo', pg_temp.zap(ZA, 'Z9', '15900005001') = 'ok');

  -- (c) Token: gerar/validar/desligar pelo painel (admin). Token em claro só na resposta de gerar.
  _tok := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''grupo_olx'', ''gerar'')');
  PERFORM pg_temp.ok('admin gera link do ZAP: token base64url de 43', _tok ~ '^[A-Za-z0-9_-]{43}$', length(_tok)::text);
  PERFORM pg_temp.ok('token antigo do ZAP parou (401)', pg_temp.zap(ZA, 'T1', '15900006001') = 'token');
  PERFORM pg_temp.ok('token novo do ZAP recebe', pg_temp.zap(_tok, 'T2', '15900006002') = 'ok');
  PERFORM pg_temp.ok('banco guarda só o hash do token novo',
    (SELECT grupo_olx_token_hash = encode(extensions.digest(_tok, 'sha256'), 'hex') FROM public.lead_config WHERE organization_id = A));
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origens_painel()::text');
  PERFORM pg_temp.ok('leitura posterior não devolve token nem hash', strpos(_r, _tok) = 0 AND _r !~ '[0-9a-f]{64}');
  _tok2 := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''grupo_olx'', ''gerar'')');
  PERFORM pg_temp.ok('gerar de novo invalida o anterior', _tok2 <> _tok AND pg_temp.zap(_tok, 'T3', '15900006003') = 'token');
  _r := pg_temp.chamar(AA, 'SELECT coalesce(public.lead_origem_token(''grupo_olx'', ''desligar''), ''nulo'')');
  PERFORM pg_temp.ok('desligar apaga o hash', _r = 'nulo' AND (SELECT grupo_olx_token_hash IS NULL AND grupo_olx_token_em IS NULL
                                                             FROM public.lead_config WHERE organization_id = A));
  PERFORM pg_temp.ok('depois de desligar: 401', pg_temp.zap(_tok2, 'T4', '15900006004') = 'token');
  _tok := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''c2s'', ''gerar'')');
  PERFORM pg_temp.ok('admin gera link do C2S', _tok ~ '^[A-Za-z0-9_-]{43}$');
  PERFORM pg_temp.ok('C2S: c2s_desde = agora (só leads novos)',
    (SELECT c2s_desde > now() - interval '1 minute' FROM public.lead_config WHERE organization_id = A));
  PERFORM pg_temp.ok('C2S: lead criado antes do link = antigo', pg_temp.c2s(_tok, 'K9', '5515900007001', 'origens-a20004@exemplo.test', now() - interval '1 hour') = 'antigo');
  PERFORM pg_temp.ok('C2S: token antigo = 401', pg_temp.c2s(CA, 'K10', '5515900007002', 'origens-a20004@exemplo.test') = 'token');
  _r := pg_temp.chamar(AA, 'SELECT coalesce(public.lead_origem_token(''c2s'', ''desligar''), ''nulo'')');
  PERFORM pg_temp.ok('C2S desligado: hash apagado e aviso C2S desligado',
    (SELECT c2s_token_hash IS NULL AND c2s_desde IS NULL AND NOT c2s_aviso_whats FROM public.lead_config WHERE organization_id = A));
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''chavesnamao'', ''gerar'')');
  PERFORM pg_temp.ok('Chaves na Mão ainda indisponível (22023)', _r = 'ERRO:22023', _r);
  _r := pg_temp.chamar(AA, 'SELECT public.lead_origem_token(''grupo_olx'', ''apagar'')');
  PERFORM pg_temp.ok('ação inválida (22023)', _r = 'ERRO:22023', _r);
  _r := pg_temp.chamar(BA, 'SELECT public.lead_origem_token(''c2s'', ''gerar'')');
  PERFORM pg_temp.ok('admin B gera C2S só na org B (A continua desligada)',
    _r ~ '^[A-Za-z0-9_-]{43}$' AND (SELECT c2s_token_hash IS NULL FROM public.lead_config WHERE organization_id = A)
    AND (SELECT c2s_token_hash IS NOT NULL FROM public.lead_config WHERE organization_id = B));
END $$;
