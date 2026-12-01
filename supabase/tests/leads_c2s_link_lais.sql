-- Suíte do link da Laís no aviso C2S (t_c7337977). Dados 100% fictícios. Imprime 1 linha "PASS|FAIL <caso>".
-- Ponta a ponta: o lead entra por lead_c2s_receber (como o webhook) e o texto sai de lead_c2s_aviso_texto (como a fila).
-- Roda contra as funções instaladas: antigas = casos do link dão FAIL; novas = tudo PASS.
INSERT INTO public.organizations (id, nome, status) VALUES ('00000000-0000-0000-0000-0000000000a1', 'RE/MAX Única Escolha', 'ativa');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES ('00000000-0000-0000-0000-0000000000a1', 'leads', true);
INSERT INTO public.lead_config (organization_id, c2s_token_hash, c2s_desde, c2s_busca_api, c2s_aviso_whats, ia_corretor_passagem_id)
VALUES ('00000000-0000-0000-0000-0000000000a1',
        encode(extensions.digest('tok_teste_lais_0000000000000000000000000000000000', 'sha256'), 'hex'),
        '2026-11-01 00:00:00+00', false, true, '00000000-0000-0000-0000-0000000000c1');

CREATE TEMP TABLE r (caso text, ok boolean);
CREATE TEMP TABLE rec (k text, res jsonb);
CREATE TEMP TABLE t (k text, txt text);

-- Mensagem da Laís como vem no C2S: o link fica depois do caractere 400 (o corte antigo o perdia).
CREATE TEMP TABLE m AS SELECT
  E'*Resumo do atendimento da Laís*\n*Cliente:* Maria Silva\n*Interesse:* Apartamento de 2 dormitórios para alugar em Sorocaba, '
  || 'perto do Campolim, até R$ 2.500, com vaga de garagem e aceita pet. Prefere visitar no sábado de manhã e pediu fotos '
  || 'da área de lazer. Perguntou também sobre o valor do condomínio e do IPTU, se o imóvel está desocupado e se o '
  || E'proprietário aceita seguro fiança.\n*Você pode ler a conversa completa através do link:* ' AS pre;

INSERT INTO rec SELECT 'com_link', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-1',
  'attributes', jsonb_build_object('created_at', '2026-11-30T17:28:00Z',
     'customer', jsonb_build_object('name', 'Maria Silva', 'phone', '5515999990000'),
     'lead_source', jsonb_build_object('name', 'Grupo Zap'),
     'product', jsonb_build_object('prop_ref', '630601382-99', 'description', 'Apartamento 2 dormitórios', 'neighbourhood', 'Campolim', 'city', 'Sorocaba',
        'price', '2100.0', 'real_estate_detail', jsonb_build_object('negotiation_name', 'Aluguel'))),
  'messages', jsonb_build_array(
     jsonb_build_object('created_at', '2026-11-30T17:27:00Z', 'sender_type', 'Customer', 'body', 'Tenho interesse neste apartamento.'),
     jsonb_build_object('created_at', '2026-11-30T17:28:00Z', 'sender_type', 'Bot',
        'body', (SELECT pre FROM m) || 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-00000000aaaa')))));

INSERT INTO rec SELECT 'sem_link', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-2',
  'attributes', jsonb_build_object('created_at', '2026-11-30T18:00:00Z',
     'customer', jsonb_build_object('name', 'João Sem Laís', 'phone', '15988887777'),
     'lead_source', jsonb_build_object('name', 'Grupo Zap')),
  'messages', jsonb_build_array(
     jsonb_build_object('created_at', '2026-11-30T18:00:00Z', 'sender_type', 'Customer', 'body', 'Quero saber o preço.')))));

-- Domínio falso, chatid fora do formato e link colado em outro texto: nada disso vira link no aviso.
INSERT INTO rec SELECT 'falso', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-3',
  'attributes', jsonb_build_object('created_at', '2026-11-30T19:00:00Z', 'customer', jsonb_build_object('name', 'Ana Golpe', 'phone', '15977776666')),
  'messages', jsonb_build_array(
     jsonb_build_object('sender_type', 'Bot', 'body', 'link: https://casa.lais.ai.golpe.com/history?chatid=1a2b3c4d-0000-4000-8000-00000000bbbb'),
     jsonb_build_object('sender_type', 'Bot', 'body', 'link: https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-00000000bbbbXYZ'),
     jsonb_build_object('sender_type', 'Bot', 'body', 'link: http://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-00000000bbbb')))));

-- Duas mensagens da Laís: vale a mais recente; texto gigante: o link e o rodapé ficam inteiros.
INSERT INTO rec SELECT 'dois_e_longo', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-4',
  'attributes', jsonb_build_object('created_at', '2026-11-30T20:00:00Z', 'customer', jsonb_build_object('name', 'Carlos Longo', 'phone', '15966665555'),
     'lead_source', jsonb_build_object('name', 'Grupo Zap')),
  'messages', jsonb_build_array(
     jsonb_build_object('sender_type', 'Bot', 'body', (SELECT pre FROM m) || 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-0000000000c1'),
     jsonb_build_object('sender_type', 'Customer', 'body', '<b>Comentários:</b> ' || repeat('Quero visitar a casa no sábado de manhã. ', 9)),
     jsonb_build_object('sender_type', 'Bot', 'body', (SELECT pre FROM m) || 'HTTPS://CASA.LAIS.AI/history?chatid=1A2B3C4D-0000-4000-8000-0000000000C2.')))));

-- Caso real (simulação com a cópia da API): a mensagem da Laís não é a última; depois dela vem outra sem link.
INSERT INTO rec SELECT 'link_nao_ultimo', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-5',
  'attributes', jsonb_build_object('created_at', '2026-11-30T21:00:00Z', 'customer', jsonb_build_object('name', 'Bia Depois', 'phone', '15955554444')),
  'messages', jsonb_build_array(
     jsonb_build_object('sender_type', 'Bot', 'body', (SELECT pre FROM m) || 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-0000000000f5'),
     jsonb_build_object('sender_type', 'Customer', 'body', 'Pode me ligar amanhã?')))));

-- Regra do PR #458 continua: corretor do C2S sem cadastro no ADM = lead não entra, nem com link da Laís.
INSERT INTO rec SELECT 'sem_cadastro', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-6',
  'attributes', jsonb_build_object('created_at', '2026-11-30T22:00:00Z', 'customer', jsonb_build_object('name', 'Eva Fora', 'phone', '15944443333'),
     'seller', jsonb_build_object('email', 'sem-cadastro@example.com', 'name', 'Corretor Sem Cadastro')),
  'messages', jsonb_build_array(
     jsonb_build_object('sender_type', 'Bot', 'body', (SELECT pre FROM m) || 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-0000000000a6')))));

-- O C2S reenvia o lead depois, agora com o link: continua "duplicado", sem novo aviso e sem mudar o lead.
INSERT INTO rec SELECT 'reenvio', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000', jsonb_build_object('data', jsonb_build_object(
  'id', 'c2s-lais-2',
  'attributes', jsonb_build_object('created_at', '2026-11-30T18:00:00Z',
     'customer', jsonb_build_object('name', 'João Sem Laís', 'phone', '15988887777')),
  'messages', jsonb_build_array(
     jsonb_build_object('sender_type', 'Bot', 'body', (SELECT pre FROM m) || 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-0000000000dd')))));

-- Hora fixa para o rodapé (o webhook grava now()).
UPDATE public.leads SET created_at = '2026-11-30 17:28:00+00' WHERE externo_id = 'c2s-lais-1';
UPDATE public.leads SET created_at = '2026-11-30 18:00:00+00' WHERE externo_id = 'c2s-lais-2';
INSERT INTO t SELECT externo_id, public.lead_c2s_aviso_texto(id, false) FROM public.leads;

INSERT INTO r SELECT 'recebimento: 5 leads ok e o reenvio é duplicado',
  (SELECT count(*) FROM rec WHERE res->>'r' = 'ok') = 5 AND (SELECT res->>'r' FROM rec WHERE k = 'reenvio') = 'duplicado';
INSERT INTO r SELECT 'com link: texto final exato', txt = E'🏠 *Novo lead para você* · RE/MAX Única Escolha\n\n'
  || E'👤 *Maria Silva*\n📞 (15) 99999-0000\n👉 wa.me/5515999990000\n\n'
  || E'🏡 *Imóvel*\nRef. 630601382-99\nApartamento 2 dormitórios · Campolim, Sorocaba\nAluguel · R$ 2.100\n\n'
  || E'💬 *Mensagem do cliente*\n"Tenho interesse neste apartamento."\n\n'
  || E'🤖 *Conversa com a Laís*\nhttps://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-00000000aaaa\n\n'
  || E'📍 Grupo Zap · 30/11 às 14:28\n✅ Já está em *Meus leads* no ADM.' FROM t WHERE k = 'c2s-lais-1';
INSERT INTO r SELECT 'sem link: texto igual ao de hoje', txt = E'🏠 *Novo lead para você* · RE/MAX Única Escolha\n\n'
  || E'👤 *João Sem Laís*\n📞 (15) 98888-7777\n👉 wa.me/5515988887777\n\n'
  || E'💬 *Mensagem do cliente*\n"Quero saber o preço."\n\n'
  || E'📍 Grupo Zap · 30/11 às 15:00\n✅ Já está em *Meus leads* no ADM.' FROM t WHERE k = 'c2s-lais-2';
INSERT INTO r SELECT 'link falso/fora do formato: sem link', txt !~ 'lais' AND txt !~ 'Laís' FROM t WHERE k = 'c2s-lais-3';
INSERT INTO r SELECT 'duas mensagens: vale a mais recente (minúsculo, sem o ponto final)',
  txt ~ E'🤖 \\*Conversa com a Laís\\*\nhttps://casa\\.lais\\.ai/history\\?chatid=1a2b3c4d-0000-4000-8000-0000000000c2\n\n📍 '
  AND txt !~ '0000000000c1' FROM t WHERE k = 'c2s-lais-4';
INSERT INTO r SELECT 'longo: até 2000 e link + rodapé inteiros', char_length(txt) <= 2000
  AND txt LIKE E'%0000000000c2\n\n📍 Grupo Zap · %\n✅ Já está em *Meus leads* no ADM.' FROM t WHERE k = 'c2s-lais-4';
INSERT INTO r SELECT 'só a URL é guardada (nunca a conversa)',
  -- to_jsonb: sem a coluna (funções atuais) a checagem vira FAIL em vez de abortar a suíte.
  coalesce((SELECT to_jsonb(l)->>'c2s_lais_url' FROM public.leads l WHERE externo_id = 'c2s-lais-1')
           = 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-00000000aaaa', false)
  AND (SELECT count(*) FROM public.leads l WHERE to_jsonb(l)->>'c2s_lais_url' IS NOT NULL) = 3
  -- o histórico (mensagem) continua como antes: a conversa da Laís não é copiada para o ADM.
  AND NOT EXISTS (SELECT 1 FROM public.leads WHERE externo_id = 'c2s-lais-1' AND mensagem ~ 'casa\.lais\.ai');
INSERT INTO r SELECT 'link não é a última mensagem: ainda entra', txt ~ E'chatid=1a2b3c4d-0000-4000-8000-0000000000f5\n\n📍 ' FROM t WHERE k = 'c2s-lais-5';
INSERT INTO r SELECT 'corretor sem cadastro (#458): não importa, sem aviso', (SELECT res->>'r' FROM rec WHERE k = 'sem_cadastro') = 'sem_corretor'
  AND NOT EXISTS (SELECT 1 FROM public.leads WHERE externo_id = 'c2s-lais-6');
INSERT INTO r SELECT 'reenvio: lead e aviso inalterados', txt !~ 'lais' FROM t WHERE k = 'c2s-lais-2';
INSERT INTO r SELECT 'idempotência: 1 aviso c2s por lead', (SELECT count(*) FROM public.lead_avisos_corretor WHERE evento = 'c2s') = 5
  AND NOT EXISTS (SELECT 1 FROM public.lead_avisos_corretor GROUP BY lead_id, evento HAVING count(*) > 1);
INSERT INTO r SELECT 'lead antigo (antes de c2s_desde) continua recusado', public.lead_c2s_receber('tok_teste_lais_0000000000000000000000000000000000',
  jsonb_build_object('data', jsonb_build_object('id', 'c2s-lais-velho', 'attributes', jsonb_build_object('created_at', '2026-10-01T00:00:00Z',
    'customer', jsonb_build_object('name', 'Velho', 'phone', '15911112222')),
    'messages', jsonb_build_array(jsonb_build_object('body', 'https://casa.lais.ai/history?chatid=1a2b3c4d-0000-4000-8000-0000000000ee')))))->>'r' = 'antigo';

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || caso FROM r ORDER BY ok, caso;
SELECT 'TOTAL ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;
