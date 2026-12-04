-- Suíte da migration 20270210120000 (troca de garantia/modelo + pedido do corretor + avisos de quem age na vez;
-- t_4110c949). Roda DENTRO de transação revertida (run-locacao-troca-garantia.sh), em homologação ou clone, nunca
-- produção. Pessoas: escolhidas por papel/vínculo dentro da transação (nenhum nome/telefone sai no log). Locações,
-- documentos, anexos, links e minutas: fictícios, criados aqui e desfeitos no fim. Nada é enviado: só se confere a fila.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE ids(k text PRIMARY KEY, v uuid);
CREATE TEMP TABLE js(k text PRIMARY KEY, v jsonb);
GRANT ALL ON r, ids, js TO authenticated, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_k text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT v FROM ids WHERE k = _k), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (SELECT v FROM ids WHERE k = _k)::text, true), set_config('mt.ctx', '', true) $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.j(_k text) RETURNS jsonb LANGUAGE sql AS $$ SELECT v FROM js WHERE k = _k $$;
CREATE FUNCTION pg_temp.put(_k text, _v jsonb) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO js VALUES (_k, _v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v; SELECT _v $$;
CREATE FUNCTION pg_temp.loc(_k text) RETURNS public.locacoes LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT l FROM public.locacoes l WHERE l.id = (SELECT v FROM ids WHERE k = _k) $$;
CREATE FUNCTION pg_temp.avisos(_k text, _ev text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.locacao_avisos WHERE locacao_id = (SELECT v FROM ids WHERE k = _k) AND evento = _ev $$;
CREATE FUNCTION pg_temp.dest(_k text, _ev text) RETURNS uuid[] LANGUAGE sql SECURITY DEFINER AS $$
  SELECT coalesce(array_agg(destinatario_id ORDER BY destinatario_id), '{}') FROM public.locacao_avisos
   WHERE locacao_id = (SELECT v FROM ids WHERE k = _k) AND evento = _ev $$;
-- Contagem de linhas por tabela (prova de que nada é apagado).
CREATE FUNCTION pg_temp.linhas(_k text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT (SELECT count(*) FROM public.locacao_documentos WHERE locacao_id = pg_temp.id(_k)) || '/'
      || (SELECT count(*) FROM public.locacao_anexos WHERE locacao_id = pg_temp.id(_k)) || '/'
      || (SELECT count(*) FROM public.locacao_links WHERE locacao_id = pg_temp.id(_k)) || '/'
      || (SELECT count(*) FROM public.locacao_minutas WHERE locacao_id = pg_temp.id(_k)) $$;
-- Anexa (sem Storage) um arquivo para cada item da lista atual da locação.
CREATE FUNCTION pg_temp.completa(_k text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_documentos (organization_id, locacao_id, item, storage_path, nome_arquivo)
  SELECT l.organization_id, l.id, i, l.organization_id || '/' || l.id || '/' || gen_random_uuid() || '.pdf', 'x.pdf'
    FROM public.locacoes l, unnest(public.locacao_checklist_l(l)) i WHERE l.id = pg_temp.id(_k) $$;
CREATE FUNCTION pg_temp.anexa(_k text, _item text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_documentos (organization_id, locacao_id, item, storage_path, nome_arquivo)
  VALUES (pg_temp.id('orgA'), pg_temp.id(_k), _item, pg_temp.id('orgA') || '/' || pg_temp.id(_k) || '/' || gen_random_uuid() || '.pdf', 'x.pdf')
  RETURNING id $$;
CREATE FUNCTION pg_temp.minuta(_k text, _v int) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_minutas (organization_id, locacao_id, versao, origem, storage_path, nome_arquivo)
  VALUES (pg_temp.id('orgA'), pg_temp.id(_k), _v, 'anexo', pg_temp.id('orgA') || '/' || pg_temp.id(_k) || '/minutas/' || gen_random_uuid() || '.pdf', 'm.pdf')
  RETURNING id $$;
CREATE FUNCTION pg_temp.apolice(_k text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_anexos (organization_id, locacao_id, tipo, storage_path, nome_arquivo, numero)
  VALUES (pg_temp.id('orgA'), pg_temp.id(_k), 'apolice', pg_temp.id('orgA') || '/' || pg_temp.id(_k) || '/anexos/' || gen_random_uuid() || '.pdf', 'a.pdf', 'AP-1')
  RETURNING id $$;
CREATE FUNCTION pg_temp.link(_k text, _parte text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  INSERT INTO public.locacao_links (locacao_id, organization_id, parte, token_hash, expira_em, dados)
  VALUES (pg_temp.id(_k), pg_temp.id('orgA'), _parte, md5(random()::text) || md5(random()::text), now() + interval '7 days',
          '{"fia_nome":"Fiador Ficticio"}') RETURNING id $$;
CREATE FUNCTION pg_temp.etapa(_k text, _e text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  UPDATE public.locacoes SET etapa = _e, devolvida = false, motivo_devolucao = NULL WHERE id = pg_temp.id(_k) $$;
CREATE FUNCTION pg_temp.campos(_k text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  SELECT campos FROM public.locacao_montagem WHERE locacao_id = pg_temp.id(_k) $$;
CREATE FUNCTION pg_temp.doc_arq(_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT arquivado_troca_id IS NOT NULL FROM public.locacao_documentos WHERE id = _id $$;
CREATE FUNCTION pg_temp.anx_arq(_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT arquivado_troca_id IS NOT NULL FROM public.locacao_anexos WHERE id = _id $$;
CREATE FUNCTION pg_temp.pedido(_k text) RETURNS public.locacao_garantia_pedidos LANGUAGE sql SECURITY DEFINER AS $$
  SELECT p FROM public.locacao_garantia_pedidos p WHERE p.locacao_id = pg_temp.id(_k) ORDER BY p.pedido_em DESC, p.id LIMIT 1 $$;
CREATE FUNCTION pg_temp.trocas(_k text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.locacao_garantia_trocas WHERE locacao_id = pg_temp.id(_k) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;

-- Pessoas (Agência A, 1 vínculo ativo, sem papel de administração) -------------------------------------------------
INSERT INTO ids VALUES ('orgA', '00000000-0000-4000-8000-000000000001');
INSERT INTO ids SELECT k, v FROM (
  SELECT x.id AS v, row_number() OVER (ORDER BY x.id) AS n FROM public.profiles x
   WHERE x.ativo AND x.organization_id = '00000000-0000-4000-8000-000000000001'
     AND (SELECT count(*) FROM public.organization_members m JOIN public.organizations o ON o.id = m.organization_id
           WHERE m.user_id = x.id AND m.ativo AND o.status = 'ativa') = 1
     AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.id AND m.ativo
                  AND m.organization_id = '00000000-0000-4000-8000-000000000001')
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = x.id AND r.role IN ('admin', 'super_admin', 'staff'))
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = x.id AND r.role = 'corretor')
) s JOIN (VALUES (1, 'c'), (2, 'con1'), (3, 'con2'), (4, 'con3'), (5, 'con4'), (6, 'ges'), (7, 'vis'), (8, 'c2')) n(i, k) ON n.i = s.n;
-- Pessoa de OUTRA imobiliária com papel contratos lá (nunca pode receber aviso de locação da A).
INSERT INTO ids SELECT 'fora', x.id FROM public.profiles x
 WHERE x.ativo AND x.organization_id <> '00000000-0000-4000-8000-000000000001' ORDER BY x.id LIMIT 1;
INSERT INTO ids SELECT 'orgF', organization_id FROM public.profiles WHERE id = pg_temp.id('fora');
SELECT pg_temp.ok((SELECT count(*) FROM ids) = 11, 'pessoas fictícias escolhidas (' || (SELECT count(*) FROM ids) || '/11)');

-- WhatsApp ligado nas preferências de todos (o padrão); módulo ligado; lista de documentos padrão.
UPDATE public.user_roles SET notificar_whatsapp = true WHERE user_id IN (SELECT v FROM ids);
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (pg_temp.id('orgA'), 'locacao', true)
ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
INSERT INTO public.locacao_config (organization_id, documentos) VALUES (pg_temp.id('orgA'), public.locacao_docs_padrao())
ON CONFLICT (organization_id) DO UPDATE SET documentos = public.locacao_docs_padrao();
DELETE FROM public.locacao_papeis WHERE organization_id = pg_temp.id('orgA')
  AND user_id IN (SELECT v FROM ids);
INSERT INTO public.locacao_papeis (organization_id, user_id, papel) VALUES
  (pg_temp.id('orgA'), pg_temp.id('con1'), 'contratos'), (pg_temp.id('orgA'), pg_temp.id('con2'), 'contratos'),
  (pg_temp.id('orgA'), pg_temp.id('con3'), 'contratos'), (pg_temp.id('orgA'), pg_temp.id('con4'), 'contratos'),
  (pg_temp.id('orgA'), pg_temp.id('ges'), 'gestora'), (pg_temp.id('orgA'), pg_temp.id('vis'), 'vistoria'),
  (pg_temp.id('orgF'), pg_temp.id('fora'), 'contratos')
ON CONFLICT DO NOTHING;
-- Outros usuários com papel contratos da A (se houver na base) saem da conta: a suíte controla quem é "contratos".
DELETE FROM public.locacao_papeis WHERE organization_id = pg_temp.id('orgA') AND papel = 'contratos'
  AND user_id NOT IN (SELECT v FROM ids);

-- Locações fictícias ----------------------------------------------------------------------------------------------
INSERT INTO ids SELECT k, gen_random_uuid() FROM unnest(ARRAY['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'LP', 'LE']) k;
INSERT INTO public.locacoes (id, organization_id, corretor_id, etapa, garantia, imovel_tipo, tipo, aluguel, endereco, minuta,
  assinatura, situacao)
SELECT pg_temp.id(k), pg_temp.id('orgA'), pg_temp.id(cor), e, g, 'casa', 'residencial', 2000, 'Rua Ficticia, ' || k, m::jsonb,
       a::jsonb, s
  FROM (VALUES ('L1', 'c', 'minuta', 'seguro_fianca', '{"estado":"com_corretor","versao_enviada":1}', '{}', 'ativa'),
               ('L2', 'c', 'conferencia', 'fiador', '{}', '{}', 'ativa'),
               ('L3', 'c', 'assinatura', 'seguro_fianca', '{"estado":"aprovada","versao_enviada":1,"versao_assinatura":1}',
                '{"adm":"nao","loc":"nao","vist":"nao"}', 'ativa'),
               ('L4', 'c', 'documentacao', 'seguro_fianca', '{}', '{}', 'ativa'),
               ('L5', 'c', 'minuta', 'seguro_fianca', '{"estado":"elaborando"}', '{}', 'ativa'),
               ('L6', 'con4', 'documentacao', 'caucao', '{}', '{}', 'ativa'),
               ('LP', 'c', 'pos_assinatura', 'fiador', '{}', '{"enviado_em":"2026-12-01"}', 'ativa'),
               ('LE', 'c', 'minuta', 'fiador', '{}', '{}', 'encerrada')) v(k, cor, e, g, m, a, s);
INSERT INTO public.locacao_montagem (locacao_id, organization_id, campos)
SELECT pg_temp.id(k), pg_temp.id('orgA'), c::jsonb FROM (VALUES
  ('L1', '{"d_seg_seguradora":"porto","d_seg_apolice":"AP-1","d_prop_nome":"Locador Ficticio","aluguel":"2000.00","prazo_meses":"30"}'),
  ('L3', '{"d_seg_seguradora":"porto","d_prop_nome":"Locador Ficticio"}'),
  ('L5', '{"d_seg_seguradora":"porto"}'),
  ('L2', '{"d_fia_nome":"Fiador Ficticio","d_fia_matricula":"123","d_prop_nome":"Locador Ficticio"}')) v(k, c);
SELECT pg_temp.completa(k) FROM unnest(ARRAY['L1', 'L2', 'L3', 'L5']) k;
SELECT pg_temp.put('L1_min1', to_jsonb(pg_temp.minuta('L1', 1)));
SELECT pg_temp.minuta('L3', 1);
SELECT pg_temp.put('L1_apo', to_jsonb(pg_temp.apolice('L1')));
SELECT pg_temp.put('L2_link', to_jsonb(pg_temp.link('L2', 'fiador')));
SELECT pg_temp.put('L2_docfia', to_jsonb((SELECT id FROM public.locacao_documentos WHERE locacao_id = pg_temp.id('L2')
  AND item = 'RG/CNH do fiador')));

-- 0) Estrutura e permissões ---------------------------------------------------------------------------------------
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.locacao_garantia_trocas', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.locacao_garantia_pedidos', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.locacao_garantia_pedidos', 'SELECT')
  AND (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.locacao_garantia_trocas'::regclass,
       'public.locacao_garantia_pedidos'::regclass)), 'tabelas novas: RLS ligada e fechadas ao navegador');
SELECT pg_temp.ok(bool_and(p.prosecdef AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND 'search_path=""' = ANY (p.proconfig)),
  'RPCs novas: SECURITY DEFINER, search_path vazio, só com login (' || count(*) || ')')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('locacao_trocar_garantia_previa',
    'locacao_trocar_garantia', 'locacao_troca_pedir', 'locacao_troca_pedido_cancelar', 'locacao_troca_pedido_recusar',
    'locacao_trocas_ler');
SELECT pg_temp.ok(NOT bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  'regras internas da troca fechadas ao navegador (' || count(*) || ')')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('locacao_troca_plano', 'locacao_troca_atual',
    'locacao_troca_exige', 'locacao_aviso_contratos', 'locacao_troca_campos_grupo', 'locacao_troca_pedido_pega');
SELECT pg_temp.ok(pg_get_constraintdef(oid) LIKE '%troca_pedida%' AND pg_get_constraintdef(oid) LIKE '%troca_recusada%'
  AND pg_get_constraintdef(oid) LIKE '%vistoria_concluida%', 'CHECK da fila com os 10 eventos')
  FROM pg_constraint WHERE conname = 'locacao_avisos_evento_check';
SELECT pg_temp.ok(count(*) = 6, 'as 6 regras de documento ignoram o arquivado (' || count(*) || ')')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('locacao_docs_faltando', 'locacao_docs_parte',
    'locacao_partes_json', 'locacao_docs_completos_em', 'locacao_pacote_preparar', 'locacao_tem_apolice')
   AND pg_get_functiondef(p.oid) LIKE '%arquivado_troca_id IS NULL%';
SELECT pg_temp.ok((SELECT garantia_na_geracao FROM public.locacao_minutas WHERE id = (pg_temp.j('L1_min1')#>>'{}')::uuid)
  = 'seguro_fianca', 'minuta guardada grava a garantia da geração');

SET LOCAL ROLE authenticated;
-- 1) Quem pode trocar (29) ----------------------------------------------------------------------------------------
SELECT pg_temp.as_user('c');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"inquilino mudou","entendi":true}')) LIKE '42501%', 'corretor não troca (42501)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia_previa(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador"}')) LIKE '42501%', 'corretor não vê a prévia da troca (42501)');
SELECT pg_temp.as_user('ges');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"inquilino mudou","entendi":true}')) LIKE '42501%', 'gestora não troca (42501)');
SELECT pg_temp.as_user('vis');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"inquilino mudou","entendi":true}')) LIKE '42501%', 'vistoria não troca (42501)');
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('LP'),
  '{"garantia":"caucao","cau_tipo":"dinheiro","motivo":"inquilino mudou","entendi":true}')) LIKE '22023%',
  'pós-assinatura: recusa (22023)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('LE'),
  '{"garantia":"caucao","cau_tipo":"dinheiro","motivo":"inquilino mudou","entendi":true}')) LIKE '22023%Locação encerrada%',
  'locação encerrada: recusa (22023)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L4'),
  '{"garantia":"fiador","motivo":"inquilino mudou","entendi":true}')) LIKE '22023%', 'documentação: contratos não troca (22023)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"seguro_fianca","seguradora":"porto","motivo":"inquilino mudou","entendi":true}')) LIKE '22023%Nada mudou%',
  'mesma garantia/modelo/tipo/administração: "Nada mudou" (22023)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"curt","entendi":true}')) LIKE '22023%motivo%', 'motivo com menos de 5 caracteres: recusa');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"inquilino mudou"}')) LIKE '22023%Entendi%' OR pg_temp.err(format(
  'SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'), '{"garantia":"fiador","motivo":"inquilino mudou"}')) LIKE '22023%entendeu%',
  'sem marcar "Entendi": recusa');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"xpto","motivo":"inquilino mudou","entendi":true}')) LIKE '22023%', 'garantia inválida: recusa');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"inquilino mudou","entendi":true,"hack":1}')) LIKE '22023%', 'campo desconhecido: recusa');

-- 2) Prévia (somente leitura) ------------------------------------------------------------------------------------
SELECT pg_temp.put('prev', public.locacao_trocar_garantia_previa(pg_temp.id('L1'), '{"garantia":"fiador"}'));
SELECT pg_temp.ok(pg_temp.j('prev')->>'etapa_depois' = 'documentacao' AND (pg_temp.j('prev')->>'devolvida')::boolean
  AND pg_temp.j('prev')->'faltam' ? 'RG/CNH do fiador' AND pg_temp.j('prev')->'campos_arquivar' ? 'd_seg_seguradora'
  AND NOT pg_temp.j('prev')->'campos_arquivar' ? 'd_prop_nome',
  'prévia seguro→fiador: volta à Documentação, faltam docs do fiador, arquiva só os campos do seguro');
SELECT pg_temp.ok(pg_temp.trocas('L1') = 0 AND (pg_temp.loc('L1')).garantia = 'seguro_fianca', 'prévia não grava nada');

-- 3) Troca seguro-fiança (Porto) → fiador com minuta enviada (30, 35, 37) --------------------------------------------
SELECT pg_temp.put('L1_antes', to_jsonb(pg_temp.linhas('L1')));
SELECT pg_temp.put('t1', public.locacao_trocar_garantia(pg_temp.id('L1'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia","entendi":true}'));
SELECT pg_temp.ok(pg_temp.trocas('L1') = 1, '1 linha em locacao_garantia_trocas');
SELECT pg_temp.ok((pg_temp.loc('L1')).garantia = 'fiador' AND (pg_temp.loc('L1')).etapa = 'documentacao'
  AND (pg_temp.loc('L1')).devolvida AND (pg_temp.loc('L1')).motivo_devolucao LIKE 'Garantia trocada de Seguro-fiança (Porto) para Fiador; faltam: %',
  'garantia nova exige documento: volta à Documentação devolvida, com motivo automático');
SELECT pg_temp.ok(pg_temp.linhas('L1') = pg_temp.j('L1_antes')#>>'{}', 'nada apagado: documentos/anexos/links/minutas iguais ('
  || pg_temp.linhas('L1') || ')');
SELECT pg_temp.ok(pg_temp.anx_arq((pg_temp.j('L1_apo')#>>'{}')::uuid), 'apólice arquivada (não apagada)');
SELECT pg_temp.ok(NOT (pg_temp.campos('L1') ? 'd_seg_seguradora') AND NOT (pg_temp.campos('L1') ? 'd_seg_apolice')
  AND pg_temp.campos('L1')->>'d_prop_nome' = 'Locador Ficticio' AND pg_temp.campos('L1')->>'prazo_meses' = '30',
  'campos do seguro saem da Montagem; comuns ficam');
RESET ROLE;
SELECT pg_temp.ok((SELECT campos_arquivados->>'d_seg_seguradora' = 'porto' AND campos_arquivados->>'d_seg_apolice' = 'AP-1'
    AND NOT campos_arquivados ? 'd_prop_nome' AND anexos_arquivados = ARRAY[(pg_temp.j('L1_apo')#>>'{}')::uuid]
    AND minutas_historico = ARRAY[1] AND etapa_antes = 'minuta' AND etapa_depois = 'documentacao'
    FROM public.locacao_garantia_trocas WHERE locacao_id = pg_temp.id('L1')), 'cópia dos campos antigos e ids arquivados no histórico');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((pg_temp.loc('L1')).minuta->>'estado' = 'elaborando' AND NOT ((pg_temp.loc('L1')).minuta ? 'versao_enviada')
  AND ((pg_temp.loc('L1')).minuta->>'troca_versao_minima')::int = 2, 'minuta volta a elaborando; v1 deixa de valer (mínima v2)');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.avisos('L1', 'devolvida') = 1
  AND pg_temp.dest('L1', 'devolvida') = ARRAY[pg_temp.id('c')]
  AND (SELECT chave FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('L1') AND evento = 'devolvida')
      = pg_temp.id('L1') || ':devolvida:troca:' || (pg_temp.j('t1')->>'troca_id'),
  '1 aviso "devolvida" só ao corretor, chave <id>:devolvida:troca:<troca>');
SET LOCAL ROLE authenticated;
RESET ROLE;
SELECT pg_temp.ok((SELECT texto FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('L1') AND evento = 'devolvida')
  LIKE '%Garantia trocada de Seguro-fiança (Porto) para Fiador; faltam:%', 'texto do aviso traz de/para e o que falta');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.avisos('L1', 'troca_pedida') = 0 AND pg_temp.avisos('L1', 'minuta_enviada') = 0,
  'nenhum outro aviso criado pela troca');
RESET ROLE;
SELECT pg_temp.ok('RG/CNH do fiador' = ANY (public.locacao_docs_faltando(pg_temp.loc('L1'))),
  'Montagem trava: faltam documentos do fiador');
SET LOCAL ROLE authenticated;

-- 4) Voltar à garantia original reativa o arquivado (R6) --------------------------------------------------------
RESET ROLE;
SELECT pg_temp.put('L1_docfia', to_jsonb(pg_temp.anexa('L1', 'RG/CNH do fiador')));
SELECT pg_temp.etapa('L1', 'minuta');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('t1b', public.locacao_trocar_garantia(pg_temp.id('L1'),
  '{"garantia":"seguro_fianca","seguradora":"porto","motivo":"voltou para o seguro","entendi":true}'));
RESET ROLE;
SELECT pg_temp.ok(NOT pg_temp.anx_arq((pg_temp.j('L1_apo')#>>'{}')::uuid) AND public.locacao_tem_apolice(pg_temp.id('L1')),
  'voltando ao seguro: apólice reativada');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.doc_arq((pg_temp.j('L1_docfia')#>>'{}')::uuid), 'documento do fiador arquivado');
SELECT pg_temp.ok(pg_temp.campos('L1')->>'d_seg_seguradora' = 'porto' AND pg_temp.campos('L1')->>'d_seg_apolice' = 'AP-1',
  'campos do seguro voltam da cópia');
RESET ROLE;
SELECT pg_temp.ok((pg_temp.loc('L1')).etapa = 'minuta' AND cardinality(public.locacao_docs_faltando(pg_temp.loc('L1'))) = 0,
  'sem documento novo: fica na etapa atual');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.avisos('L1', 'devolvida') = 1, 'troca sem documento novo não cria aviso (36)');

-- 5) Fiador → seguro-fiança na Conferência: docs/link do fiador (30, 36) -----------------------------------------
SELECT pg_temp.put('L2_antes', to_jsonb(pg_temp.linhas('L2')));
SELECT pg_temp.put('t2', public.locacao_trocar_garantia(pg_temp.id('L2'),
  '{"garantia":"seguro_fianca","seguradora":"pottencial","motivo":"vai contratar seguro","entendi":true}'));
SELECT pg_temp.ok((pg_temp.loc('L2')).etapa = 'conferencia' AND NOT (pg_temp.loc('L2')).devolvida, 'fica na Conferência');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.doc_arq((pg_temp.j('L2_docfia')#>>'{}')::uuid)
  AND NOT EXISTS (SELECT 1 FROM unnest(public.locacao_checklist_l(pg_temp.loc('L2'))) i WHERE i LIKE '%fiador%')
  AND cardinality(public.locacao_docs_faltando(pg_temp.loc('L2'))) = 0, 'docs do fiador arquivados; não contam nem faltam');
SET LOCAL ROLE authenticated;
RESET ROLE;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.locacao_partes_json(pg_temp.loc('L2'))) p,
  jsonb_array_elements(p->'itens') i WHERE i->>'item' LIKE '%fiador%'), 'partes/checklist sem o fiador');
SET LOCAL ROLE authenticated;
RESET ROLE;
SELECT pg_temp.ok((SELECT expira_em <= now() AND dados->>'fia_nome' = 'Fiador Ficticio' FROM public.locacao_links
  WHERE id = (pg_temp.j('L2_link')#>>'{}')::uuid), 'link do fiador invalidado (expira agora), dados preservados');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.linhas('L2') = pg_temp.j('L2_antes')#>>'{}', 'nada apagado na L2');
RESET ROLE;
SELECT pg_temp.ok(NOT public.locacao_tem_apolice(pg_temp.id('L2')), 'seguro-fiança novo sem apólice: apólice pendente');
SET LOCAL ROLE authenticated;
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('L2')) = 0,
  'troca sem documento novo: fila vazia (36)');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(NOT (pg_temp.campos('L2') ? 'd_fia_nome') AND pg_temp.campos('L2')->>'d_seg_seguradora' = 'pottencial'
  AND pg_temp.campos('L2')->>'d_prop_nome' = 'Locador Ficticio', 'campos do fiador saem; seguradora nova entra');

-- 6) Assinatura: com envio registrado recusa; sem envio volta à Minuta e trava a versão antiga (R7) ----------------
RESET ROLE;
UPDATE public.locacoes SET assinatura = assinatura || '{"enviado_em":"2026-12-02"}' WHERE id = pg_temp.id('L3');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con2');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L)', pg_temp.id('L3'),
  '{"garantia":"seguro_fianca","seguradora":"tokio","motivo":"seguradora recusou","entendi":true}')) LIKE '22023%Envio para assinatura já registrado%',
  'assinatura com envio registrado: bloqueada com a mensagem');
RESET ROLE;
UPDATE public.locacoes SET assinatura = assinatura - 'enviado_em' WHERE id = pg_temp.id('L3');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con2');
SELECT pg_temp.put('t3', public.locacao_trocar_garantia(pg_temp.id('L3'),
  '{"garantia":"seguro_fianca","seguradora":"tokio","tipo":"comercial","motivo":"seguradora recusou","entendi":true}'));
SELECT pg_temp.ok((pg_temp.loc('L3')).etapa = 'minuta' AND (pg_temp.loc('L3')).minuta->>'estado' = 'elaborando'
  AND NOT ((pg_temp.loc('L3')).minuta ? 'versao_assinatura') AND (pg_temp.loc('L3')).tipo = 'comercial'
  AND (pg_temp.loc('L3')).imovel_tipo = 'comercial', 'assinatura sem envio: volta à Minuta (elaborando), tipo comercial');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_contratos_acao(%L, %L)', pg_temp.id('L3'), 'enviar_minuta'))
  LIKE '22023%gere e guarde a minuta v2%', 'enviar a v1 (anterior à troca) ao corretor: recusado');
RESET ROLE;
SELECT pg_temp.minuta('L3', 2);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con2');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_contratos_acao(%L, %L)', pg_temp.id('L3'), 'enviar_minuta')) IS NULL
  AND (pg_temp.loc('L3')).minuta->>'versao_enviada' = '2', 'com a v2 guardada depois da troca, o envio passa');
RESET ROLE;
SELECT pg_temp.ok((SELECT garantia_na_geracao FROM public.locacao_minutas WHERE locacao_id = pg_temp.id('L3') AND versao = 2)
  = 'seguro_fianca', 'v2 marca a garantia da geração');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con2');
SELECT pg_temp.put('t3b', public.locacao_trocar_garantia(pg_temp.id('L3'),
  '{"garantia":"seguro_fianca","sem_administracao":true,"motivo":"só intermediação","entendi":true}'));
SELECT pg_temp.ok((pg_temp.loc('L3')).sem_administracao AND (pg_temp.loc('L3')).taxa_adm = 0, 'sem administração: taxa 0 (R5)');
SELECT pg_temp.put('t3c', public.locacao_trocar_garantia(pg_temp.id('L3'),
  '{"garantia":"seguro_fianca","sem_administracao":false,"motivo":"volta a administrar","entendi":true}'));
SELECT pg_temp.ok(NOT (pg_temp.loc('L3')).sem_administracao AND (pg_temp.loc('L3')).taxa_adm = 10,
  'voltando para com administração: taxa padrão 10%');

-- 7) Pedido do corretor + avisos para o setor de contratos (33, 34, 37) -------------------------------------------
SELECT pg_temp.as_user('ges');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('L4'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia"}')) LIKE '42501%', 'gestora não pede troca (42501)');
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('L4'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia"}')) LIKE '42501%', 'contratos não pede (ele troca) (42501)');
SELECT pg_temp.as_user('c');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('LP'),
  '{"garantia":"caucao","motivo":"inquilino mudou de ideia"}')) LIKE '22023%', 'pós-assinatura: corretor não pede (22023)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('L4'),
  '{"garantia":"fiador","motivo":"abc"}')) LIKE '22023%motivo%', 'pedido sem motivo (<5): recusa');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('L4'),
  '{"garantia":"seguro_fianca","motivo":"inquilino mudou de ideia"}')) LIKE '22023%Nada mudou%', 'pedido da garantia atual: recusa');
SELECT pg_temp.put('p1', public.locacao_troca_pedir(pg_temp.id('L4'), '{"garantia":"fiador","motivo":"inquilino mudou de ideia"}'));
SELECT pg_temp.ok((pg_temp.pedido('L4')).estado = 'aberto' AND (pg_temp.j('p1')->>'avisados')::int = 3, 'pedido aberto; 3 avisados');
SELECT pg_temp.ok(pg_temp.avisos('L4', 'troca_pedida') = 3
  AND pg_temp.dest('L4', 'troca_pedida') <@ ARRAY[pg_temp.id('con1'), pg_temp.id('con2'), pg_temp.id('con3'), pg_temp.id('con4')]
  AND NOT pg_temp.id('c') = ANY (pg_temp.dest('L4', 'troca_pedida'))
  AND NOT pg_temp.id('fora') = ANY (pg_temp.dest('L4', 'troca_pedida')),
  'troca_pedida: máx. 3, só contratos da mesma imobiliária; nunca o corretor nem outra imobiliária (34)');
RESET ROLE;
SELECT pg_temp.ok((SELECT bool_and(chave = pg_temp.id('L4') || ':troca_pedida:' || (pg_temp.j('p1')->>'id') || ':' || destinatario_id)
  FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('L4') AND evento = 'troca_pedida'),
  'chave locacao:troca_pedida:<pedido>:<usuário>');
SET LOCAL ROLE authenticated;
RESET ROLE;
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.locacao_avisos a WHERE a.locacao_id = pg_temp.id('L4')
  AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = a.destinatario_id)), 'destinatário sempre usuário interno');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedir(%L, %L)', pg_temp.id('L4'),
  '{"garantia":"caucao","motivo":"inquilino mudou de novo"}')) LIKE '22023%Já existe um pedido aberto (de Seguro-fiança para Fiador)%',
  'segundo pedido com um aberto: recusa com a mensagem');
RESET ROLE;
-- Idempotência (37): gatilho/gravação repetida com o mesmo pedido não duplica.
SELECT public.locacao_aviso_contratos(pg_temp.loc('L4'), 'troca_pedida',
  pg_temp.id('L4') || ':troca_pedida:' || (pg_temp.j('p1')->>'id'), 'repetido');
SELECT pg_temp.ok(pg_temp.avisos('L4', 'troca_pedida') = 3, 'repetir o aviso do mesmo pedido: continua 3 linhas (37)');
SET LOCAL ROLE authenticated;
-- Corretor que também é do setor de contratos não recebe o próprio aviso.
SELECT pg_temp.as_user('con4');
SELECT pg_temp.put('p6', public.locacao_troca_pedir(pg_temp.id('L6'),
  '{"garantia":"caucao","cau_tipo":"imovel","motivo":"proprietário pediu"}'));
SELECT pg_temp.ok(pg_temp.avisos('L6', 'troca_pedida') = 3 AND NOT pg_temp.id('con4') = ANY (pg_temp.dest('L6', 'troca_pedida')),
  'quem dispara não recebe (corretor que também é de contratos)');

-- Cancelar e recusar
SELECT pg_temp.as_user('ges');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_cancelar(%L)', pg_temp.j('p1')->>'id')) LIKE '42501%',
  'outra pessoa não cancela o pedido (42501)');
SELECT pg_temp.as_user('c');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_cancelar(%L)', pg_temp.j('p1')->>'id')) IS NULL
  AND (pg_temp.pedido('L4')).estado = 'cancelado', 'corretor cancela o próprio pedido');
SELECT pg_temp.put('p2', public.locacao_troca_pedir(pg_temp.id('L4'),
  '{"garantia":"caucao","cau_tipo":"dinheiro","motivo":"inquilino prefere caução"}'));
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_recusar(%L, %L)', pg_temp.j('p2')->>'id', 'não pode'))
  LIKE '42501%', 'corretor não recusa (42501)');
SELECT pg_temp.as_user('con2');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_recusar(%L, %L)', pg_temp.j('p2')->>'id', 'não')) LIKE '22023%',
  'recusar exige motivo');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_recusar(%L, %L)', pg_temp.j('p2')->>'id',
  'proprietário não aceita caução')) IS NULL AND (pg_temp.pedido('L4')).estado = 'recusado', 'contratos recusa com motivo');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.avisos('L4', 'troca_recusada') = 1 AND pg_temp.dest('L4', 'troca_recusada') = ARRAY[pg_temp.id('c')]
  AND (SELECT chave FROM public.locacao_avisos WHERE locacao_id = pg_temp.id('L4') AND evento = 'troca_recusada')
      = pg_temp.id('L4') || ':troca_recusada:' || (pg_temp.j('p2')->>'id'), 'troca_recusada: 1 aviso só ao corretor (35)');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_recusar(%L, %L)', pg_temp.j('p2')->>'id',
  'de novo, clique duplo')) LIKE '22023%não está mais aberto%' AND pg_temp.avisos('L4', 'troca_recusada') = 1,
  'recusar duas vezes: não duplica o aviso (37)');

-- Pedido atendido pela troca (7b)
SELECT pg_temp.as_user('c');
SELECT pg_temp.put('p5', public.locacao_troca_pedir(pg_temp.id('L5'), '{"garantia":"fiador","motivo":"inquilino mudou de ideia"}'));
-- Autorização (devolução 3, §3.5): pedido aberto (motivo, modelo, nome) só para contratos/admin e o corretor da locação.
SELECT pg_temp.put('ler5_c', public.locacao_trocas_ler(pg_temp.id('L5')));
SELECT pg_temp.ok(pg_temp.j('ler5_c')->'pedido_aberto'->>'motivo' = 'inquilino mudou de ideia'
  AND (pg_temp.j('ler5_c')->'pedido_aberto'->>'meu')::boolean, 'corretor dono vê o próprio pedido aberto');
SELECT pg_temp.as_user('ges');
SELECT pg_temp.put('ler5_g', public.locacao_trocas_ler(pg_temp.id('L5')));
SELECT pg_temp.ok(pg_temp.j('ler5_g')->'pedido_aberto' = 'null'::jsonb
  AND pg_temp.j('ler5_g')::text NOT LIKE '%inquilino mudou de ideia%',
  'gestora: pedido_aberto null (sem motivo, modelo nem nome do solicitante)');
SELECT pg_temp.as_user('vis');
SELECT pg_temp.put('ler5_v', public.locacao_trocas_ler(pg_temp.id('L5')));
SELECT pg_temp.ok(pg_temp.j('ler5_v')->'pedido_aberto' = 'null'::jsonb AND pg_temp.j('ler5_v')->'trocas' = '[]'::jsonb
  AND pg_temp.j('ler5_v')->'docs_arquivados' = '[]'::jsonb AND pg_temp.j('ler5_v')->'anexos_arquivados' = '[]'::jsonb
  AND pg_temp.j('ler5_v')::text NOT LIKE '%inquilino mudou de ideia%',
  'vistoria: pedido_aberto null, sem histórico de trocas nem arquivados');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_recusar(%L, %L)', pg_temp.j('p2')->>'id',
  'tentativa de vistoria')) LIKE '42501%', 'vistoria não recusa nem descobre o estado de outro pedido (42501 antes de 22023)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_troca_pedido_cancelar(%L)', pg_temp.j('p2')->>'id')) LIKE '42501%',
  'quem não pediu não cancela nem descobre o estado de outro pedido (42501 antes de 22023)');
SELECT pg_temp.as_user('con3');
SELECT pg_temp.put('ler5', public.locacao_trocas_ler(pg_temp.id('L5')));
SELECT pg_temp.ok(pg_temp.j('ler5')->'pedido_aberto'->>'rotulo' = 'Seguro-fiança → Fiador', 'contratos vê a faixa do pedido aberto');
SELECT pg_temp.put('t5', public.locacao_trocar_garantia(pg_temp.id('L5'),
  '{"garantia":"fiador","motivo":"inquilino mudou de ideia","entendi":true}', (pg_temp.j('p5')->>'id')::uuid));
SELECT pg_temp.ok((pg_temp.pedido('L5')).estado = 'atendido' AND (pg_temp.pedido('L5')).troca_id = (pg_temp.j('t5')->>'troca_id')::uuid,
  'troca marca o pedido atendido e liga ao histórico');
SELECT pg_temp.ok(pg_temp.avisos('L5', 'devolvida') = 1 AND pg_temp.dest('L5', 'devolvida') = ARRAY[pg_temp.id('c')],
  'troca do pedido com doc novo: 1 aviso devolvida ao corretor (35)');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_trocar_garantia(%L, %L, %L)', pg_temp.id('L2'),
  '{"garantia":"loft","motivo":"pedido velho","entendi":true}', pg_temp.j('p5')->>'id')) LIKE '22023%não está mais aberto%',
  'pedido que não é o aberto desta locação: recusa');
-- Histórico para o corretor: resumo sem os campos arquivados.
SELECT pg_temp.as_user('c');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_trocas_ler(pg_temp.id('L1'))->'trocas') = 2
  AND public.locacao_trocas_ler(pg_temp.id('L1'))->'trocas'->0->'campos_arquivados' = 'null'::jsonb,
  'corretor vê o resumo das trocas, sem o conteúdo arquivado');
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok(public.locacao_trocas_ler(pg_temp.id('L1'))->'trocas'->1->'campos_arquivados'->>'d_seg_seguradora' = 'porto',
  'contratos vê o conteúdo arquivado');

-- 8) Reserva da fila (38) ------------------------------------------------------------------------------------------
RESET ROLE;
-- Aviso de outro evento dirigido a quem é de contratos: continua descartado (ativo = false).
INSERT INTO public.locacao_avisos (organization_id, locacao_id, evento, chave, destinatario_id, texto)
VALUES (pg_temp.id('orgA'), pg_temp.id('L4'), 'andamento', 'teste:andamento:con1', pg_temp.id('con1'), 'teste');
SET LOCAL ROLE service_role;
SELECT pg_temp.put('res', (SELECT jsonb_agg(to_jsonb(x)) FROM public.locacao_avisos_reservar(pg_temp.id('L4'), 5) x));
RESET ROLE;
SELECT pg_temp.ok(jsonb_array_length(pg_temp.j('res')) = 5, 'reserva no máximo 5 por chamada');
SELECT pg_temp.put('res2', pg_temp.j('res') || coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.locacao_avisos_reservar(pg_temp.id('L4'), 5) x), '[]'));
SELECT pg_temp.ok((SELECT bool_and((e->>'ativo')::boolean) FROM jsonb_array_elements(pg_temp.j('res2')) e WHERE e->>'evento' = 'troca_pedida')
  -- L4 teve 2 pedidos (um cancelado, um recusado): 3 avisos cada.
  AND (SELECT count(*) FROM jsonb_array_elements(pg_temp.j('res2')) e WHERE e->>'evento' = 'troca_pedida') = 6,
  'troca_pedida para contratos: ativo = true (6 = 2 pedidos × 3)');
SELECT pg_temp.ok((SELECT bool_and(NOT (e->>'ativo')::boolean) FROM jsonb_array_elements(pg_temp.j('res2')) e WHERE e->>'evento' = 'andamento'),
  'outro evento dirigido a contratos: ativo = false (regressão)');
SELECT pg_temp.ok((SELECT bool_and((e->>'ativo')::boolean) FROM jsonb_array_elements(pg_temp.j('res2')) e WHERE e->>'evento' = 'troca_recusada'),
  'aviso ao corretor continua ativo = true (regressão)');

-- 9) Troca SÓ de modelo (devolução do revisor, 1ª rodada) ------------------------------------------------------------
-- 9a) Porto → Pottencial: a apólice Porto e o número dela deixam de valer; a entrega das chaves volta a pedir apólice.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('t9', public.locacao_trocar_garantia(pg_temp.id('L1'),
  '{"garantia":"seguro_fianca","seguradora":"pottencial","motivo":"seguradora diferente","entendi":true}'));
RESET ROLE;
SELECT pg_temp.ok(pg_temp.anx_arq((pg_temp.j('L1_apo')#>>'{}')::uuid), 'Porto → Pottencial: apólice Porto arquivada (não apagada)');
SELECT pg_temp.ok(NOT public.locacao_tem_apolice(pg_temp.id('L1')), 'Porto → Pottencial: sem apólice valendo (trava das chaves volta)');
SELECT pg_temp.ok(pg_temp.campos('L1')->>'d_seg_seguradora' = 'pottencial' AND NOT (pg_temp.campos('L1') ? 'd_seg_apolice'),
  'Porto → Pottencial: nº da apólice Porto sai da Montagem; seguradora nova gravada');
SELECT pg_temp.ok((SELECT campos_arquivados->>'d_seg_apolice' = 'AP-1' AND anexos_arquivados = ARRAY[(pg_temp.j('L1_apo')#>>'{}')::uuid]
    FROM public.locacao_garantia_trocas WHERE id = (pg_temp.j('t9')->>'troca_id')::uuid),
  'Porto → Pottencial: nº e apólice antigos guardados no histórico da troca');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok((public.locacao_detalhe(pg_temp.id('L1'))->>'apolice_pendente')::boolean, 'detalhe mostra apólice pendente');
SELECT pg_temp.put('prev9', public.locacao_trocar_garantia_previa(pg_temp.id('L1'), '{"garantia":"seguro_fianca","seguradora":"porto"}'));
SELECT pg_temp.ok((SELECT bool_and((e->>'vale_depois')::boolean) FROM jsonb_array_elements(pg_temp.j('prev9')->'anexos') e
  WHERE e->>'tipo' = 'apolice'), 'prévia da volta para Porto: a apólice Porto volta a valer');
-- Autorização (devolução 2): nomes de arquivos/números arquivados só para contratos/admin. Aqui a L1 tem a apólice
-- Porto (AP-1) arquivada e o nº dela nos campos arquivados.
SELECT pg_temp.ok(public.locacao_trocas_ler(pg_temp.id('L1'))->'anexos_arquivados'->0->>'numero' = 'AP-1'
  AND public.locacao_trocas_ler(pg_temp.id('L1'))->'anexos_arquivados'->0->>'nome_arquivo' IS NOT NULL
  AND jsonb_typeof(public.locacao_trocas_ler(pg_temp.id('L1'))->'docs_arquivados') = 'array',
  'contratos recebe docs_arquivados e anexos_arquivados com o conteúdo');
SELECT pg_temp.as_user('c');
SELECT pg_temp.put('ler_c', public.locacao_trocas_ler(pg_temp.id('L1')));
SELECT pg_temp.ok(pg_temp.j('ler_c')->'docs_arquivados' = '[]'::jsonb AND pg_temp.j('ler_c')->'anexos_arquivados' = '[]'::jsonb
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.j('ler_c')->'trocas') t WHERE t->'campos_arquivados' <> 'null'::jsonb)
  AND pg_temp.j('ler_c')::text NOT LIKE '%AP-1%',
  'corretor: sem docs_arquivados, anexos_arquivados, campos_arquivados nem nº da apólice');
SELECT pg_temp.as_user('ges');
SELECT pg_temp.put('ler_g', public.locacao_trocas_ler(pg_temp.id('L1')));
SELECT pg_temp.ok(jsonb_array_length(pg_temp.j('ler_g')->'trocas') = 3
  AND pg_temp.j('ler_g')->'docs_arquivados' = '[]'::jsonb AND pg_temp.j('ler_g')->'anexos_arquivados' = '[]'::jsonb
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.j('ler_g')->'trocas') t WHERE t->'campos_arquivados' <> 'null'::jsonb)
  AND pg_temp.j('ler_g')::text NOT LIKE '%AP-1%',
  'gestora: vê o resumo, sem docs_arquivados, anexos_arquivados, campos_arquivados nem nº da apólice');
-- Admin da plataforma (sem papel contratos na Locação) continua vendo o conteúdo autorizado.
RESET ROLE;
INSERT INTO public.user_roles (organization_id, user_id, role) VALUES (pg_temp.id('orgA'), pg_temp.id('vis'), 'admin');
SELECT pg_temp.as_user('vis');
SELECT pg_temp.ok(jsonb_array_length(public.locacao_trocas_ler(pg_temp.id('L1'))->'anexos_arquivados') >= 1
  AND public.locacao_trocas_ler(pg_temp.id('L1'))->'trocas'->0->'campos_arquivados'->>'d_seg_apolice' = 'AP-1',
  'admin recebe docs/anexos/campos arquivados');
RESET ROLE;
DELETE FROM public.user_roles WHERE user_id = pg_temp.id('vis') AND role = 'admin';
-- 9b) Apólice Pottencial anexada; voltar para Porto reativa a Porto e arquiva a Pottencial (R6 por modelo).
RESET ROLE;
SELECT pg_temp.put('L1_apo2', to_jsonb(pg_temp.apolice('L1')));
UPDATE public.locacao_anexos SET numero = 'AP-POT' WHERE id = (pg_temp.j('L1_apo2')#>>'{}')::uuid;
SELECT pg_temp.ok(public.locacao_tem_apolice(pg_temp.id('L1')), 'com a apólice Pottencial: apólice valendo');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('t9b', public.locacao_trocar_garantia(pg_temp.id('L1'),
  '{"garantia":"seguro_fianca","seguradora":"porto","motivo":"voltou para a Porto","entendi":true}'));
RESET ROLE;
SELECT pg_temp.ok(NOT pg_temp.anx_arq((pg_temp.j('L1_apo')#>>'{}')::uuid) AND pg_temp.anx_arq((pg_temp.j('L1_apo2')#>>'{}')::uuid)
  AND public.locacao_tem_apolice(pg_temp.id('L1')), 'volta para Porto: apólice Porto reativada, Pottencial arquivada');
SELECT pg_temp.ok(pg_temp.campos('L1')->>'d_seg_seguradora' = 'porto' AND pg_temp.campos('L1')->>'d_seg_apolice' = 'AP-1',
  'volta para Porto: nº da apólice Porto volta da cópia');
SELECT pg_temp.ok(split_part(pg_temp.linhas('L1'), '/', 2) = '2' AND split_part(pg_temp.linhas('L1'), '/', 4) = '1',
  'nada apagado: as 2 apólices e a minuta v1 continuam (' || pg_temp.linhas('L1') || ')');
-- 9c) Etiqueta da minuta anterior também em troca só de modelo/tipo (L3: Porto residencial → Tokio comercial).
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con2');
SELECT pg_temp.put('det3', public.locacao_detalhe(pg_temp.id('L3')));
SELECT pg_temp.ok((SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(pg_temp.j('det3')->'minutas') e WHERE (e->>'versao')::int = 1)
  = 'Seguro-fiança (Porto), residencial', 'v1 (Porto → Tokio, mesma garantia): etiqueta da combinação anterior');
SELECT pg_temp.ok((SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(pg_temp.j('det3')->'minutas') e WHERE (e->>'versao')::int = 2)
  = 'Seguro-fiança (Tokio Marine), com administração', 'v2 (só administração mudou depois): etiqueta da combinação anterior');
-- 9d) Caução dinheiro → imóvel: campos da caução em dinheiro saem; minuta v1 ganha a etiqueta.
RESET ROLE;
SELECT pg_temp.etapa('L6', 'minuta');
INSERT INTO public.locacao_montagem (locacao_id, organization_id, campos)
VALUES (pg_temp.id('L6'), pg_temp.id('orgA'), '{"d_cau_tipo":"dinheiro","d_cau_valor":"6000","d_prop_nome":"Locador Ficticio"}');
SELECT pg_temp.minuta('L6', 1);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.put('t6', public.locacao_trocar_garantia(pg_temp.id('L6'),
  '{"garantia":"caucao","cau_tipo":"imovel","motivo":"proprietário pediu","entendi":true}'));
RESET ROLE;
SELECT pg_temp.ok(pg_temp.campos('L6')->>'d_cau_tipo' = 'imovel' AND NOT (pg_temp.campos('L6') ? 'd_cau_valor')
  AND pg_temp.campos('L6')->>'d_prop_nome' = 'Locador Ficticio', 'caução dinheiro → imóvel: valor em dinheiro sai; comuns ficam');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('con1');
SELECT pg_temp.ok((SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(public.locacao_detalhe(pg_temp.id('L6'))->'minutas') e
  WHERE (e->>'versao')::int = 1) = 'Caução (dinheiro)', 'caução dinheiro → imóvel: v1 com etiqueta da combinação anterior');
SELECT pg_temp.ok((SELECT e->>'combinacao_anterior' FROM jsonb_array_elements(public.locacao_trocas_ler(pg_temp.id('L6'))->'minutas') e
  WHERE (e->>'versao')::int = 1) = 'Caução (dinheiro)', 'histórico de trocas devolve a mesma etiqueta');
RESET ROLE;

