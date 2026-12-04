-- Roteiro manual da SPEC §8.2 (itens 1–8 e 7b) executado como JORNADA INTEGRADA, papel a papel, com as MESMAS RPCs
-- que a tela chama (t_4110c949). Roda depois da suíte (usa as pessoas/funções pg_temp dela), dentro da mesma
-- transação revertida do run-locacao-troca-garantia.sh: homologação ou clone, nunca produção. Locação fictícia "R1";
-- nenhum nome/telefone sai no log. A parte visual de cada passo está nos testes de tela (locacao-troca-tela.test.ts e
-- locacao-troca-minuta-etiqueta.test.ts).
RESET ROLE;
INSERT INTO ids SELECT 'R1', gen_random_uuid();
INSERT INTO public.locacoes (id, organization_id, corretor_id, etapa, garantia, imovel_tipo, tipo, aluguel, endereco, minuta,
  assinatura, situacao)
VALUES (pg_temp.id('R1'), pg_temp.id('orgA'), pg_temp.id('c'), 'minuta', 'seguro_fianca', 'casa', 'residencial', 2500,
  'Rua Ficticia do Roteiro, 1', '{"estado":"com_corretor","versao_enviada":1}', '{}', 'ativa');
INSERT INTO public.locacao_montagem (locacao_id, organization_id, campos)
VALUES (pg_temp.id('R1'), pg_temp.id('orgA'), '{"d_seg_seguradora":"porto","d_seg_apolice":"AP-R1","d_prop_nome":"Locador Ficticio"}');
SELECT pg_temp.completa('R1');
SELECT pg_temp.put('R1_v1', to_jsonb(pg_temp.minuta('R1', 1)));
SELECT pg_temp.put('R1_apo', to_jsonb(pg_temp.apolice('R1')));
CREATE FUNCTION pg_temp.eventos(_k text, _like text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.locacao_eventos WHERE locacao_id = pg_temp.id(_k) AND descricao LIKE _like $$;
CREATE FUNCTION pg_temp.links(_k text, _parte text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.locacao_links WHERE locacao_id = pg_temp.id(_k) AND parte = _parte $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;

SET LOCAL ROLE authenticated;
-- 1) Contratos abre a locação em Minuta, seguro-fiança (Porto), v1 enviada ao corretor.
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('R_ler1', public.locacao_trocas_ler(pg_temp.id('R1')));
SELECT pg_temp.ok(pg_temp.j('R_ler1')->'atual'->>'rotulo' = 'Seguro-fiança (Porto)'
  AND (public.locacao_detalhe(pg_temp.id('R1'))->'minuta'->>'versao_enviada') = '1',
  'roteiro 1: contratos abre R1 (Minuta, Seguro-fiança (Porto), v1 enviada)');
-- 2) Trocar → Fiador: o resumo (prévia) mostra docs do fiador faltando, volta à Documentação, v1 vira histórico.
SELECT pg_temp.put('R_prev', public.locacao_trocar_garantia_previa(pg_temp.id('R1'), '{"garantia":"fiador"}'));
SELECT pg_temp.ok(pg_temp.j('R_prev')->'faltam' ? 'RG/CNH do fiador' AND pg_temp.j('R_prev')->>'etapa_depois' = 'documentacao'
  AND (pg_temp.j('R_prev')->>'devolvida')::boolean AND pg_temp.j('R_prev')->'minutas' = '[1]'::jsonb
  AND pg_temp.trocas('R1') = 0, 'roteiro 2: resumo — faltam docs do fiador, volta à Documentação devolvida, v1 histórico; nada gravado');
-- 3) Confirmar: evento no histórico, apólice no grupo arquivado, nenhum arquivo some, link do fiador NÃO é gerado.
SELECT pg_temp.put('R_antes', to_jsonb(pg_temp.linhas('R1')));
SELECT pg_temp.put('R_t1', public.locacao_trocar_garantia(pg_temp.id('R1'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia","entendi":true}'));
SELECT pg_temp.ok(pg_temp.eventos('R1', 'Garantia/modelo trocado: Seguro-fiança (Porto) → Fiador%') = 1,
  'roteiro 3: evento da troca no histórico');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_trocas_ler(pg_temp.id('R1'))->'anexos_arquivados') = 1,
  'roteiro 3: apólice no grupo "Garantia anterior (arquivado)"');
SELECT pg_temp.ok(pg_temp.linhas('R1') = pg_temp.j('R_antes')#>>'{}' AND pg_temp.links('R1', 'fiador') = 0,
  'roteiro 3: nenhum arquivo sumiu; link do fiador não foi gerado sozinho');
SELECT pg_temp.ok((SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(public.locacao_detalhe(pg_temp.id('R1'))->'minutas') e
  WHERE (e->>'versao')::int = 1) = 'Seguro-fiança (Porto)', 'roteiro 3: v1 etiquetada "gerada com a garantia anterior (Seguro-fiança (Porto))"');
-- 4) Corretor: vê o aviso (pendente: trava desligada), envia os docs do fiador; Montagem passa a ser de fiador.
SELECT pg_temp.as_user('c');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('R1') AND evento = 'devolvida'
  AND destinatario_id = pg_temp.id('c') AND status = 'pendente') = 1
  AND (SELECT count(*) FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('R1')) = 1,
  'roteiro 4: 1 aviso "devolvida" pendente só para o corretor (fila; trava desligada = nada sai)');
SELECT pg_temp.anexa('R1', i) FROM unnest(public.locacao_docs_faltando(pg_temp.loc('R1'))) i;
SELECT pg_temp.ok(cardinality(public.locacao_docs_faltando(pg_temp.loc('R1'))) = 0, 'roteiro 4: docs do fiador enviados; nada falta');
SELECT pg_temp.etapa('R1', 'minuta'); -- Conferência aprovada (fora do escopo desta jornada)
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok(public.locacao_trocas_ler(pg_temp.id('R1'))->'atual'->>'modelo' = 'fiador'
  AND NOT (pg_temp.campos('R1') ? 'd_seg_seguradora') AND NOT (pg_temp.campos('R1') ? 'd_seg_apolice'),
  'roteiro 4: Montagem com modelo de fiador, sem seguradora nem nº de apólice');
-- 5) Trocar de volta para seguro-fiança (Porto): docs arquivados reativam/arquivam; link do fiador invalidado.
RESET ROLE;
SELECT pg_temp.put('R_link', to_jsonb(pg_temp.link('R1', 'fiador')));
SELECT pg_temp.put('R_antes5', to_jsonb(pg_temp.linhas('R1')));
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('R_t2', public.locacao_trocar_garantia(pg_temp.id('R1'),
  '{"garantia":"seguro_fianca","seguradora":"porto","motivo":"voltou para o seguro","entendi":true}'));
RESET ROLE;
SELECT pg_temp.ok(public.locacao_tem_apolice(pg_temp.id('R1')) AND pg_temp.campos('R1')->>'d_seg_apolice' = 'AP-R1'
  AND (SELECT expira_em <= now() FROM public.locacao_links WHERE id = (pg_temp.j('R_link')#>>'{}')::uuid)
  AND pg_temp.linhas('R1') = pg_temp.j('R_antes5')#>>'{}',
  'roteiro 5: apólice Porto reativada, nº volta, link do fiador invalidado, nada apagado');
-- 6) Só o modelo: Porto → Pottencial e residencial → comercial; v2 gerada depois.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('R_t3', public.locacao_trocar_garantia(pg_temp.id('R1'),
  '{"garantia":"seguro_fianca","seguradora":"pottencial","tipo":"comercial","motivo":"seguradora recusou","entendi":true}'));
RESET ROLE;
SELECT pg_temp.ok((pg_temp.loc('R1')).tipo = 'comercial' AND pg_temp.campos('R1')->>'d_seg_seguradora' = 'pottencial'
  AND NOT public.locacao_tem_apolice(pg_temp.id('R1')) AND ((pg_temp.loc('R1')).minuta->>'troca_versao_minima')::int = 2,
  'roteiro 6: Pottencial + comercial; apólice Porto não vale (pendente); exige v2');
SELECT pg_temp.minuta('R1', 2);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('R_det6', public.locacao_detalhe(pg_temp.id('R1')));
SELECT pg_temp.ok((SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(pg_temp.j('R_det6')->'minutas') e
  WHERE (e->>'versao')::int = 1) IS NOT NULL AND (SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(pg_temp.j('R_det6')->'minutas') e
  WHERE (e->>'versao')::int = 2) IS NULL AND (pg_temp.j('R_det6')->>'apolice_pendente')::boolean,
  'roteiro 6: v1 etiquetada, v2 (nova) sem etiqueta; apólice pendente na tela');
-- 7) Corretor e gestora não trocam; pós-assinatura recusa.
SELECT pg_temp.as_user('c');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia_previa(%L, %L)', pg_temp.id('R1'),
  '{"garantia":"fiador"}')) LIKE '42501%', 'roteiro 7: corretor recusado (42501)');
SELECT pg_temp.as_user('ges');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia_previa(%L, %L)', pg_temp.id('R1'),
  '{"garantia":"fiador"}')) LIKE '42501%', 'roteiro 7: gestora recusada (42501)');
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia_previa(%L, %L)', pg_temp.id('LP'),
  '{"garantia":"caucao"}')) LIKE '22023%', 'roteiro 7: pós-assinatura recusada (22023)');
-- 7b) Corretor pede Seguro-fiança → Fiador; clique repetido não duplica; Larissa atende pelo pedido.
SELECT pg_temp.as_user('c');
SELECT pg_temp.put('R_p', public.locacao_troca_pedir(pg_temp.id('R1'), '{"garantia":"fiador","motivo":"inquilino mudou de ideia"}'));
SELECT pg_temp.ok(pg_temp.eventos('R1', 'Corretor pediu troca de garantia%') = 1, 'roteiro 7b: evento do pedido no histórico');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.avisos('R1', 'troca_pedida') BETWEEN 1 AND 3
  AND (SELECT bool_and(status = 'pendente') FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('R1') AND evento = 'troca_pedida')
  AND NOT pg_temp.id('c') = ANY (pg_temp.dest('R1', 'troca_pedida')),
  'roteiro 7b: troca_pedida pendente para contratos (' || pg_temp.avisos('R1', 'troca_pedida') || '), nunca o corretor');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('c');
SELECT pg_temp.put('R_n', to_jsonb(pg_temp.avisos('R1', 'troca_pedida')));
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('R1'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia"}')) LIKE '22023%Já existe um pedido aberto%'
  AND pg_temp.avisos('R1', 'troca_pedida') = (pg_temp.j('R_n')#>>'{}')::bigint, 'roteiro 7b: clicar de novo — nenhuma linha nova');
SELECT pg_temp.as_user('con2');
SELECT pg_temp.ok(public.locacao_trocas_ler(pg_temp.id('R1'))->'pedido_aberto'->>'rotulo' = 'Seguro-fiança → Fiador',
  'roteiro 7b: faixa do pedido para a Larissa');
SELECT pg_temp.put('R_t4', public.locacao_trocar_garantia(pg_temp.id('R1'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia","entendi":true}', (pg_temp.j('R_p')->>'id')::uuid));
SELECT pg_temp.ok((pg_temp.pedido('R1')).estado = 'atendido', 'roteiro 7b: pedido atendido');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('R1') AND evento = 'devolvida'
  AND chave = pg_temp.id('R1') || ':devolvida:troca:' || (pg_temp.j('R_t4')->>'troca_id')) =
  CASE WHEN (pg_temp.j('R_t4')->>'devolvida')::boolean THEN 1 ELSE 0 END,
  'roteiro 7b: aviso devolvida ao corretor só se faltar documento (' || (pg_temp.j('R_t4')->>'devolvida') || ')');
-- 8) Assinatura com envio registrado: bloqueado com a mensagem.
UPDATE public.locacoes SET etapa = 'assinatura', assinatura = '{"enviado_em":"2026-12-03"}' WHERE id = pg_temp.id('R1');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('R1'),
  '{"garantia":"caucao","cau_tipo":"dinheiro","motivo":"mudou de novo","entendi":true}')) LIKE '22023%Envio para assinatura já registrado%',
  'roteiro 8: assinatura com envio registrado — bloqueado com a mensagem');
RESET ROLE;
