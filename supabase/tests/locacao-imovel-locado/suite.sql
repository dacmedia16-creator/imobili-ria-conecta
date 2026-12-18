-- Locação · "Imóvel locado": foto das contas, vaga detalhada, link do proprietário (t_c88381bb). Protocolo kit v3.
-- Roda SÓ pelo testar.py (banco novo, sem rede), depois da migration. Dados 100% fictícios; só rótulo/ok.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text) TO authenticated, anon;
CREATE TEMP TABLE e(k text, v text);
GRANT ALL ON e TO authenticated, anon;
CREATE FUNCTION pg_temp.tok(_n bigint) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT md5(_n::text) || md5('x' || _n::text) $$;
CREATE FUNCTION pg_temp.ip() RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT repeat('a', 64) $$;
CREATE FUNCTION pg_temp.itens(_j jsonb) RETURNS text[] LANGUAGE sql AS
  $$ SELECT coalesce(array_agg(x->>'item'), ARRAY[]::text[]) FROM jsonb_array_elements(_j->'itens') x $$;
CREATE FUNCTION pg_temp.cfg(_n int, _v jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.locacao_contrato_dados(locacao_id, organization_id, valores)
  VALUES (ensaio.id(_n), (SELECT organization_id FROM public.locacoes WHERE id = ensaio.id(_n)), _v)
  ON CONFLICT (locacao_id) DO UPDATE SET valores = excluded.valores $$;
CREATE FUNCTION pg_temp.fal(_n int) RETURNS text[] LANGUAGE sql AS
  $$ SELECT public.locacao_contrato_faltando(l) FROM public.locacoes l WHERE l.id = ensaio.id(_n) $$;

-- 401 condomínio/fiador (org 101); 402 casa/fiador (org 101); 403 condomínio/fiador (org 102, outra imobiliária).
INSERT INTO public.locacoes(id, organization_id, corretor_id, imovel_tipo)
  SELECT ensaio.id(x), ensaio.id(CASE WHEN x = 403 THEN 102 ELSE 101 END), ensaio.id(3), CASE WHEN x = 402 THEN 'casa' ELSE 'condominio' END
  FROM generate_series(401, 403) x;
UPDATE public.locacoes SET garantia = 'fiador', etapa = 'documentacao' WHERE id IN (SELECT ensaio.id(x) FROM generate_series(401, 403) x);
INSERT INTO public.locacao_link_modos(locacao_id, organization_id, modo)
  SELECT id, organization_id, 'cliente' FROM public.locacoes WHERE id IN (SELECT ensaio.id(x) FROM generate_series(401, 403) x);
INSERT INTO public.locacao_links(locacao_id, organization_id, parte, token_hash, expira_em)
  SELECT l.id, l.organization_id, p.parte, encode(extensions.digest(pg_temp.tok(p.n + l.n), 'sha256'), 'hex'), now() + interval '1 day'
  FROM (SELECT id, organization_id, (x - 400) * 10 + 0 AS n FROM public.locacoes, generate_series(401, 403) x
         WHERE id = ensaio.id(x)) l,
       (VALUES (1, 'proprietario'), (2, 'locatario'), (3, 'fiador')) p(n, parte);
-- tokens: 401 → 11 prop, 12 loc, 13 fia | 402 → 21, 22, 23 | 403 → 31, 32, 33.
SELECT pg_temp.cfg(401, '{"imv_energia":"123","imv_agua":"incluída no condomínio","imv_gas":"não possui","imv_vagas":"uma"}');
SELECT pg_temp.cfg(402, '{"imv_energia":"","imv_agua":"456","imv_vagas":"não possui"}');
SELECT pg_temp.cfg(403, '{"imv_energia":"789"}');

-- Matriz de permissão das funções novas e das redefinidas: ninguém sem papel de serviço executa direto.
SET ROLE anon;
INSERT INTO e SELECT 'anon_fotos', pg_temp.err('select public.locacao_imovel_fotos(null::public.locacoes)');
INSERT INTO e SELECT 'anon_extra', pg_temp.err('select public.locacao_link_itens_extra(null::public.locacoes, ''proprietario'')');
INSERT INTO e SELECT 'anon_ler', pg_temp.err('select public.locacao_link_ler(''x'', ''y'')');
RESET ROLE;
SET ROLE authenticated;
INSERT INTO e SELECT 'auth_fotos', pg_temp.err('select public.locacao_imovel_fotos(null::public.locacoes)');
INSERT INTO e SELECT 'auth_extra', pg_temp.err('select public.locacao_link_itens_extra(null::public.locacoes, ''proprietario'')');
INSERT INTO e SELECT 'auth_salvar', pg_temp.err('select public.locacao_link_salvar(''x'', ''y'', ''{}''::jsonb)');
INSERT INTO e SELECT 'auth_preparar', pg_temp.err('select public.locacao_link_preparar(''x'', ''y'', ''z'', ''pdf'')');
RESET ROLE;

SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'anon_fotos') = '42501', 'sem login: foto das contas barrada (42501)');
SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'anon_extra') = '42501', 'sem login: itens extras do link barrados (42501)');
SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'anon_ler') = '42501', 'sem login: leitura do link por chamada direta barrada (42501)');
SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'auth_fotos') = '42501', 'outra imobiliária logada: foto das contas barrada (42501)');
SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'auth_extra') = '42501', 'outra imobiliária logada: itens extras barrados (42501)');
SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'auth_salvar') = '42501', 'outra imobiliária logada: salvar do link por chamada direta barrado (42501)');
SELECT pg_temp.ok((SELECT v FROM e WHERE k = 'auth_preparar') = '42501', 'outra imobiliária logada: anexo do link por chamada direta barrado (42501)');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.locacao_imovel_fotos(public.locacoes)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.locacao_link_itens_extra(public.locacoes,text)', 'EXECUTE'),
  'acl: funções novas sem execução para anon e authenticated');
SELECT pg_temp.ok(has_function_privilege('service_role', 'public.locacao_link_ler(text,text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.locacao_link_salvar(text,text,jsonb)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.locacao_link_preparar(text,text,text,text)', 'EXECUTE'),
  'acl: as 3 funções do link seguem liberadas só ao serviço');

-- Chaves e validação da vaga.
SELECT pg_temp.ok(public.locacao_contrato_chaves() @> ARRAY['imv_vaga_cobertura', 'imv_vaga_uso', 'imv_vaga_numero', 'imv_vagas', 'inicio'],
  'chaves: vaga detalhada aceita e dado antigo preservado');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('imv_vaga_cobertura', 'coberta') AND public.locacao_contrato_valor_ok('imv_vaga_cobertura', 'descoberta')
  AND NOT public.locacao_contrato_valor_ok('imv_vaga_cobertura', 'talvez'), 'valor: cobertura só coberta ou descoberta');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('imv_vaga_uso', 'fixa') AND public.locacao_contrato_valor_ok('imv_vaga_uso', 'rotativa')
  AND NOT public.locacao_contrato_valor_ok('imv_vaga_uso', 'qualquer'), 'valor: uso só fixa ou rotativa');
SELECT pg_temp.ok(public.locacao_contrato_valor_ok('imv_vaga_numero', 'B-12') AND NOT public.locacao_contrato_valor_ok('imv_vaga_numero', repeat('9', 21)),
  'valor: número da vaga até 20 caracteres');

-- Faltas da vaga, em linguagem simples.
SELECT pg_temp.ok('informe se a vaga é coberta ou descoberta' = ANY (pg_temp.fal(401)) AND 'informe se a vaga é fixa ou rotativa' = ANY (pg_temp.fal(401)),
  'faltando: vaga sem detalhe pede cobertura e uso');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM unnest(pg_temp.fal(402)) f WHERE f ~* 'vaga'), 'faltando: sem vaga não pede detalhe');
SELECT pg_temp.cfg(401, '{"imv_energia":"123","imv_agua":"incluída no condomínio","imv_gas":"não possui","imv_vagas":"uma","imv_vaga_cobertura":"coberta","imv_vaga_uso":"fixa"}');
SELECT pg_temp.ok('informe o número da vaga' = ANY (pg_temp.fal(401)) AND NOT ('informe se a vaga é coberta ou descoberta' = ANY (pg_temp.fal(401))),
  'faltando: fixa sem número pede o número');
SELECT pg_temp.cfg(401, '{"imv_energia":"123","imv_agua":"incluída no condomínio","imv_gas":"não possui","imv_vagas":"uma","imv_vaga_cobertura":"descoberta","imv_vaga_uso":"rotativa"}');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM unnest(pg_temp.fal(401)) f WHERE f ~* 'vaga'), 'faltando: rotativa sem número está completa');
SELECT pg_temp.ok(pg_temp.err('select public.locacao_contrato_faltando(l) from public.locacoes l where l.id = ensaio.id(401)') IS NULL
  AND (SELECT valores->>'imv_vagas' FROM public.locacao_contrato_dados WHERE locacao_id = ensaio.id(401)) = 'uma',
  'dado antigo: vaga em texto livre continua salva e legível');

-- Fotos das contas: só quando a conta tem código.
SELECT pg_temp.ok((SELECT public.locacao_imovel_fotos(l) FROM public.locacoes l WHERE l.id = ensaio.id(401)) = ARRAY['Foto da conta de energia'],
  'fotos: só energia (água incluída no condomínio e gás "não possui" dispensam)');
SELECT pg_temp.ok((SELECT public.locacao_imovel_fotos(l) FROM public.locacoes l WHERE l.id = ensaio.id(402)) = ARRAY['Foto da conta de água'],
  'fotos: código de água pede a foto; energia vazia não pede');
SELECT pg_temp.ok((SELECT 'Foto da conta de energia' = ANY (public.locacao_docs_faltando(l)) FROM public.locacoes l WHERE l.id = ensaio.id(401)),
  'falta: foto da conta de energia entra no que falta da seção');
SELECT pg_temp.ok((SELECT NOT ('Foto da conta de água' = ANY (public.locacao_docs_faltando(l))) FROM public.locacoes l WHERE l.id = ensaio.id(401)),
  'falta: conta incluída no condomínio não pede foto');
INSERT INTO public.locacao_documentos(organization_id, locacao_id, item, storage_path, nome_arquivo)
  VALUES (ensaio.id(101), ensaio.id(401), 'Foto da conta de energia', ensaio.id(101) || '/' || ensaio.id(401) || '/' || gen_random_uuid() || '.jpg', 'conta.jpg');
SELECT pg_temp.ok((SELECT NOT ('Foto da conta de energia' = ANY (public.locacao_docs_faltando(l))) FROM public.locacoes l WHERE l.id = ensaio.id(401)),
  'falta: foto anexada tira a falta');
SELECT pg_temp.ok((SELECT count(*) FROM public.locacao_documentos WHERE locacao_id = ensaio.id(401)) = 1, 'nada já salvo é apagado pela regra nova');

-- Link do proprietário: abre a seção do imóvel; locatário e fiador nunca.
SELECT pg_temp.ok('Foto da conta de energia' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(11), pg_temp.ip()))),
  'link proprietário: vê a foto da conta de energia');
SELECT pg_temp.ok('Boleto do condomínio' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(11), pg_temp.ip()))),
  'link proprietário: vê o boleto do condomínio (imóvel de condomínio)');
SELECT pg_temp.ok(NOT ('Boleto do condomínio' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(21), pg_temp.ip())))),
  'link proprietário: casa não vê o boleto do condomínio');
SELECT pg_temp.ok(NOT ('Foto da conta de energia' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(12), pg_temp.ip())))),
  'link locatário: não vê a foto das contas');
SELECT pg_temp.ok(NOT ('Boleto do condomínio' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(12), pg_temp.ip())))),
  'link locatário: não vê o boleto do condomínio');
SELECT pg_temp.ok(NOT ('Foto da conta de energia' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(13), pg_temp.ip())))),
  'link fiador: não vê a foto das contas');
SELECT pg_temp.ok(NOT ('Boleto do condomínio' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(13), pg_temp.ip())))),
  'link fiador: não vê o boleto do condomínio');
SELECT pg_temp.ok(public.locacao_link_ler(pg_temp.tok(11), pg_temp.ip())->>'imovel_tipo' = 'condominio'
  AND public.locacao_link_ler(pg_temp.tok(12), pg_temp.ip())->>'imovel_tipo' IS NULL,
  'link: tipo do imóvel só vai para o proprietário');
SELECT pg_temp.ok((public.locacao_link_ler('0' || repeat('f', 63), pg_temp.ip())->>'ok')::boolean IS NOT TRUE,
  'sem login e sem convite válido: link não lê nada');
SELECT pg_temp.ok('Foto da conta de energia' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(31), pg_temp.ip())))
  AND NOT ('Foto da conta de água' = ANY (pg_temp.itens(public.locacao_link_ler(pg_temp.tok(31), pg_temp.ip())))),
  'outra imobiliária: o link dela só enxerga a locação dela');

-- Salvar: o servidor confere a parte, não só a tela.
SELECT pg_temp.ok((public.locacao_link_salvar(pg_temp.tok(11), pg_temp.ip(), '{"imv_vaga_cobertura":"coberta"}'::jsonb)->>'ok')::boolean,
  'salvar proprietário: aceita a vaga detalhada');
SELECT pg_temp.ok((public.locacao_link_salvar(pg_temp.tok(11), pg_temp.ip(), '{"imv_vaga_uso":"talvez"}'::jsonb)->>'ok')::boolean IS NOT TRUE,
  'salvar proprietário: valor inválido barrado');
SELECT pg_temp.ok((public.locacao_link_salvar(pg_temp.tok(12), pg_temp.ip(), '{"imv_vaga_cobertura":"coberta"}'::jsonb)->>'ok')::boolean IS NOT TRUE,
  'salvar locatário: campo do imóvel barrado no servidor');
SELECT pg_temp.ok((public.locacao_link_salvar(pg_temp.tok(13), pg_temp.ip(), '{"imv_vaga_cobertura":"coberta"}'::jsonb)->>'ok')::boolean IS NOT TRUE,
  'salvar fiador: campo do imóvel barrado no servidor');
SELECT pg_temp.ok((public.locacao_link_salvar(pg_temp.tok(11), pg_temp.ip(), '{"loc_nome":"Fulano Fictício"}'::jsonb)->>'ok')::boolean IS NOT TRUE,
  'salvar proprietário: campo do locatário continua barrado');
SELECT pg_temp.ok((public.locacao_link_salvar('0' || repeat('f', 63), pg_temp.ip(), '{"imv_vaga_cobertura":"coberta"}'::jsonb)->>'ok')::boolean IS NOT TRUE,
  'salvar sem convite válido: barrado');

-- Preparar anexo: só o proprietário, só os itens da seção, só o que a locação pede.
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(11), pg_temp.ip(), 'Foto da conta de energia', 'jpg')->>'ok')::boolean,
  'anexo proprietário: foto da conta de energia aceita');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(11), pg_temp.ip(), 'Boleto do condomínio', 'pdf')->>'ok')::boolean,
  'anexo proprietário: boleto do condomínio aceito em condomínio');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(21), pg_temp.ip(), 'Boleto do condomínio', 'pdf')->>'ok')::boolean IS NOT TRUE,
  'anexo proprietário: boleto barrado em casa');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(11), pg_temp.ip(), 'Foto da conta de água', 'jpg')->>'ok')::boolean IS NOT TRUE,
  'anexo proprietário: foto de conta incluída no condomínio barrada');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(12), pg_temp.ip(), 'Foto da conta de energia', 'jpg')->>'ok')::boolean IS NOT TRUE,
  'anexo locatário: foto das contas barrada no servidor');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(13), pg_temp.ip(), 'Boleto do condomínio', 'pdf')->>'ok')::boolean IS NOT TRUE,
  'anexo fiador: boleto do condomínio barrado no servidor');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(11), pg_temp.ip(), 'Foto da conta de energia', 'exe')->>'ok')::boolean IS NOT TRUE,
  'anexo proprietário: extensão inválida barrada');
SELECT pg_temp.ok((public.locacao_link_preparar(pg_temp.tok(11), pg_temp.ip(), 'Matrícula atualizada do imóvel', 'jpg')->>'ok')::boolean,
  'anexo proprietário: itens de antes seguem aceitos');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
