-- Suíte do aviso C2S limpo (t_18e7051f). Dados 100% fictícios. Imprime 1 linha "PASS|FAIL <caso>" por checagem.
-- Roda contra a função que estiver instalada (antiga = deve dar FAIL; nova = tudo PASS).
INSERT INTO public.organizations (id, nome) VALUES ('00000000-0000-0000-0000-0000000000a1', 'RE/MAX Única Escolha');
INSERT INTO public.lead_config (organization_id, ia_org_nome) VALUES ('00000000-0000-0000-0000-0000000000a1', NULL);

-- 1 = reprodução do print (Portal Meu Corretor: HTML cru, "R$ R$ 2100.0", e-mail + nome do corretor + tipo repetidos)
INSERT INTO public.leads (id, organization_id, nome, telefone, email, portal_transacao, anuncio_codigo, imovel_interesse, mensagem, created_at) VALUES
('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Maria Silva', '15999990000', 'maria@example.com', 'aluguel',
 '630601382-99', 'Residencial - Apartamento - Sorocaba - São Paulo · R$ R$ 2100.0 · Aluguel · https://www.remax.com.br/630601382-99',
 E'Imóvel: ref. 630601382-99 · Residencial - Apartamento - Sorocaba - São Paulo · R$ R$ 2100.0 · Aluguel · https://www.remax.com.br/630601382-99\n'
 || E'Origem no C2S: Site RE/MAX (Portal meu corretor)\n'
 || '26/11 14:28 Cliente: <b>Lead recebido via Portal Meu Corretor (UNICAESCOLHA.remax.com.br)</b> <b>Endereço de e-mail:</b> maria@example.com '
 || '<b>Comentários:</b> Tenho interesse neste imóvel. Pode me chamar no WhatsApp à tarde. <b>Tipo de Transação:</b> Alugar '
 || '<b>Tipo de imóvel:</b> Residencial - Apartamento <b>Nome do Corretor:</b> Corretor Fictício <b>Nome do escritório:</b> REMAX ÚNICA ESCOLHA II '
 || '<b>Cidade Cidade:</b> Sorocaba <b>Estado:</b> São Paulo <b>Dormitórios:</b> 2 <b>Banheiros:</b> 1',
 '2026-11-26 17:28:00+00'),
-- 2 = sem telefone (só e-mail), Chaves na Mão sem Comentários (campos <b>), entidade &amp;
('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'João Teste', NULL, 'joao@example.com', 'aluguel',
 NULL, 'João Teste | · [city3] · Jardim Novo Mundo/Sorocaba · R$ R$ 1800.0 · Aluguel',
 E'Imóvel: João Teste | · Jardim Novo Mundo/Sorocaba · R$ R$ 1800.0 · Aluguel\nOrigem no C2S: Chaves na Mão\n'
 || '27/11 09:05 Cliente: <b>Finalidade:</b> Alugar <b>Tipo:</b> Apartamento <b>Quartos:</b> 2 <b>Bairro:</b> Jardim Novo Mundo &amp; região '
 || '<b>Assunto do e-mail:</b> [INDICAÇÃO] João Teste',
 '2026-11-27 12:05:00+00'),
-- 3 = sem imóvel e sem mensagem
('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Ana Vazia', '11988887777', NULL, NULL,
 NULL, NULL, E'Imóvel: não informado no C2S\nOrigem no C2S: API', '2026-11-28 13:00:00+00'),
-- 4 = histórico longo (texto do cliente gigante) + venda
('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', 'Carlos Longo', '15988880000', NULL, 'venda',
 '630601382-10', 'Casa com 3 quartos no Campolim | Lais · Parque Campolim/sorocaba · R$ 850000 · Compra · https://www.remax.com.br/630601382-10',
 E'Imóvel: ref. 630601382-10 · Casa com 3 quartos\nOrigem no C2S: Grupo Zap\n'
 || '28/11 10:00 Cliente: <b>Comentários:</b> ' || repeat('Quero visitar a casa no sábado de manhã. ', 80) || E'\n'
 || '28/11 10:05 Corretor/C2S: Olá, sou o corretor e já vou te ligar',
 '2026-11-28 13:00:00+00'),
-- 5 = resumo de robô (*Localização:* …) sem HTML, valor brasileiro, local com cidade minúscula
('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000a1', 'Fabiola Teste', '15977776666', NULL, 'aluguel',
 NULL, 'Fabiola Teste - Grupo Zap | Lais · R$ 0 · Aluguel · http://contact2sale.com/ref/abc123',
 E'Imóvel: Fabiola Teste - Grupo Zap\nOrigem no C2S: Grupo Zap\n'
 || '29/11 08:00 Cliente: *Localização:* Jardim Novo Mundo, Sorocaba - SP *Tipo:* Aluguel *Faixa de preço:* R$ 1.500 *Resumo:* Viu um apartamento mobiliado.',
 '2026-11-29 11:00:00+00');

CREATE TEMP TABLE r (caso text, ok boolean);
CREATE TEMP TABLE t AS SELECT x.n, public.lead_c2s_aviso_texto(('00000000-0000-0000-0000-00000000000' || x.n)::uuid, x.n = '2') AS txt
  FROM unnest(ARRAY['1', '2', '3', '4', '5']) x(n);
-- Reprodução do print: texto exatamente no modelo aprovado.
INSERT INTO r SELECT 'print: modelo aprovado exato', txt = E'🏠 *Novo lead para você* · RE/MAX Única Escolha\n\n'
  || E'👤 *Maria Silva*\n📞 (15) 99999-0000\n👉 wa.me/5515999990000\n\n'
  || E'🏡 *Imóvel*\nRef. 630601382-99\nApartamento · Sorocaba/SP\nAluguel · R$ 2.100\nremax.com.br/630601382-99\n\n'
  || E'💬 *Mensagem do cliente*\n"Tenho interesse neste imóvel. Pode me chamar no WhatsApp à tarde."\n\n'
  || E'📍 Portal Meu Corretor · 26/11 às 14:28\n✅ Já está em *Meus leads* no ADM.' FROM t WHERE n = '1';
INSERT INTO r SELECT 'print: sem tag HTML', txt !~ '<[a-zA-Z/]' FROM t WHERE n = '1';
INSERT INTO r SELECT 'print: sem R$ R$ nem 2100.0', txt !~ 'R\$ R\$' AND txt !~ '2100\.0' FROM t WHERE n = '1';
INSERT INTO r SELECT 'print: sem e-mail, nome do corretor, tipo, "Lead recebido via"',
  txt !~* '(example\.com|Nome do Corretor|Tipo de Transa|Tipo de im|Lead recebido via|Residencial -)' FROM t WHERE n = '1';
-- Sem telefone: e-mail aparece; transferido troca o título; &amp; decodificado; nome do cliente não vira "imóvel".
INSERT INTO r SELECT 'sem telefone: mostra e-mail', txt ~ '📧 joao@example.com' AND txt !~ '📞' FROM t WHERE n = '2';
INSERT INTO r SELECT 'transferido: título próprio', txt LIKE E'🏠 *Lead transferido para você* · RE/MAX Única Escolha\n%' FROM t WHERE n = '2';
INSERT INTO r SELECT 'entidade &amp; decodificada', txt ~ 'Jardim Novo Mundo & região' AND txt !~ '&amp;' FROM t WHERE n = '2';
INSERT INTO r SELECT 'sem Comentários: campos úteis sem assunto', txt ~ 'Finalidade: Alugar · Tipo: Apartamento' AND txt !~ 'Assunto' FROM t WHERE n = '2';
INSERT INTO r SELECT 'nome do cliente não vira descrição do imóvel', txt LIKE E'%🏡 *Imóvel*\nJardim Novo Mundo, Sorocaba\nAluguel · R$ 1.800\n\n%' FROM t WHERE n = '2';
-- Sem imóvel e sem mensagem: linhas vazias somem, sem "não informado".
INSERT INTO r SELECT 'sem imóvel/mensagem: blocos omitidos', txt = E'🏠 *Novo lead para você* · RE/MAX Única Escolha\n\n'
  || E'👤 *Ana Vazia*\n📞 (11) 98888-7777\n👉 wa.me/5511988887777\n\n📍 API · 28/11 às 10:00\n✅ Já está em *Meus leads* no ADM.' FROM t WHERE n = '3';
-- Histórico longo: ≤ 2000, rodapé inteiro, corte só na mensagem com "…", sem fala do corretor.
INSERT INTO r SELECT 'longo: até 2000 caracteres', char_length(txt) <= 2000 FROM t WHERE n = '4';
INSERT INTO r SELECT 'longo: rodapé inteiro', txt LIKE E'%…"\n\n📍 Grupo Zap · 28/11 às 10:00\n✅ Já está em *Meus leads* no ADM.' FROM t WHERE n = '4';
INSERT INTO r SELECT 'longo: só a mensagem do cliente', txt !~ 'sou o corretor' FROM t WHERE n = '4';
INSERT INTO r SELECT 'venda: valor e local curtos', txt ~ E'Casa com 3 quartos no Campolim · Parque Campolim, Sorocaba\nVenda · R\\$ 850\\.000\n' FROM t WHERE n = '4';
-- Resumo de robô: rótulos em linhas, valor zero omitido, nome do cliente fora do imóvel.
INSERT INTO r SELECT 'resumo: rótulos em linhas próprias', txt ~ E'\\*Localização:\\* Jardim Novo Mundo, Sorocaba - SP\n\\*Tipo:\\* Aluguel' FROM t WHERE n = '5';
INSERT INTO r SELECT 'valor zero omitido e cliente fora do imóvel', txt ~ E'🏡 \\*Imóvel\\*\nAluguel\ncontact2sale.com/ref/abc123' AND txt !~ 'R\$ 0' FROM t WHERE n = '5';
-- Helpers (EXECUTE: na função antiga eles não existem e a checagem vira FAIL em vez de abortar a suíte)
DO $t$
DECLARE _ok boolean;
BEGIN
  BEGIN
    EXECUTE $q$SELECT public.lead_c2s_valor_txt('R$ R$ 2100.0') = 'R$ 2.100'
      AND public.lead_c2s_valor_txt('R$ 2.100,50') = 'R$ 2.100,50' AND public.lead_c2s_valor_txt('R$ 850000') = 'R$ 850.000'
      AND public.lead_c2s_valor_txt('1.234.567,8') = 'R$ 1.234.567,80'
      AND public.lead_c2s_valor_txt('R$ 0') IS NULL AND public.lead_c2s_valor_txt('R$ abc') IS NULL
      AND public.lead_c2s_valor_txt(NULL) IS NULL$q$ INTO _ok;
  EXCEPTION WHEN undefined_function THEN _ok := false; END;
  INSERT INTO r VALUES ('valor: formatos', coalesce(_ok, false));
  BEGIN
    EXECUTE $q$SELECT public.lead_c2s_html_txt('<b>Oi</b>&nbsp;&#39;x&#x27; &lt;a&gt; &amp;amp; &#99999999;') = 'Oi ''x'' <a> &amp;'
      AND public.lead_c2s_html_txt('<b></b>') IS NULL AND public.lead_c2s_uf('São Paulo') = 'SP'
      AND public.lead_c2s_uf('sp') = 'SP' AND public.lead_c2s_uf('Narnia') IS NULL$q$ INTO _ok;
  EXCEPTION WHEN undefined_function THEN _ok := false; END;
  INSERT INTO r VALUES ('html/UF: tags, entidades e estado', coalesce(_ok, false));
END $t$;
INSERT INTO r VALUES ('lead inexistente: NULL (fila usa o texto reservado)', public.lead_c2s_aviso_texto(gen_random_uuid(), false) IS NULL);

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || caso FROM r ORDER BY ok, caso;
SELECT 'TOTAL ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;
