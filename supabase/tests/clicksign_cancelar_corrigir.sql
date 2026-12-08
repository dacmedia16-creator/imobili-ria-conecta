-- Suíte: "Cancelar envio e corrigir" da captação (migration 20270326120000, SPEC t_b5013681, cartão t_56fe674e).
-- Roda DENTRO de transação revertida (run-clicksign-cancelar-corrigir.sh), em banco local descartável ou
-- homologação; nunca em produção. Dados 100% fictícios, criados aqui. A concorrência real (duas sessões) está em
-- run-clicksign-cancelar-corrigir-concorrencia.sh.
-- Imobiliária A: admin, gestor (líder da equipe do C1), gestor2 (líder de outra equipe), TL (co-líder da equipe do C1),
-- TL2 (co-líder de outra equipe, sem C1), jurídico, C1 (captador), C2 (outro corretor), locação, fotógrafo.
-- Imobiliária B: admin B.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, service_role;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE || ' ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.as_user(_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid, true) $$;
CREATE FUNCTION pg_temp.as_service() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true) $$;

\set org_a 'a0000000-0000-4000-8000-0000000000a0'
\set org_b 'b0000000-0000-4000-8000-0000000000b0'
\set admin 'a0000000-0000-4000-8000-000000000001'
\set gestor 'a0000000-0000-4000-8000-000000000002'
\set gestor2 'a0000000-0000-4000-8000-000000000003'
\set tl 'a0000000-0000-4000-8000-000000000004'
\set tl2 'a0000000-0000-4000-8000-000000000005'
\set jur 'a0000000-0000-4000-8000-000000000006'
\set c1 'a0000000-0000-4000-8000-000000000007'
\set c2 'a0000000-0000-4000-8000-000000000008'
\set loc 'a0000000-0000-4000-8000-000000000009'
\set foto 'a0000000-0000-4000-8000-00000000000a'
\set adm_b 'b0000000-0000-4000-8000-000000000001'
\set super 'a0000000-0000-4000-8000-00000000000b'
\set inativo 'a0000000-0000-4000-8000-00000000000c'
\set team 'a0000000-0000-4000-8000-0000000000f1'
\set team2 'a0000000-0000-4000-8000-0000000000f2'
\set unit 'a0000000-0000-4000-8000-0000000000e1'
-- Captações do C1: cap (fluxo principal), capw (webhook adiantado), caps (assinado anexado), capd (devolvida),
-- capap (aprovada), capm (manual), capar (arquivada), capf (Fatia 2: devolver com envio), cape (enviada, sem envio).
\set cap 'c0000000-0000-4000-8000-000000000001'
\set capw 'c0000000-0000-4000-8000-000000000002'
\set caps 'c0000000-0000-4000-8000-000000000003'
\set capd 'c0000000-0000-4000-8000-000000000004'
\set capap 'c0000000-0000-4000-8000-000000000005'
\set capm 'c0000000-0000-4000-8000-000000000006'
\set capar 'c0000000-0000-4000-8000-000000000007'
\set capf 'c0000000-0000-4000-8000-000000000008'
\set cape 'c0000000-0000-4000-8000-000000000009'

-- Montagem (sem gatilhos, só nesta transação) -----------------------------------------------------
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org_a', 'teste-corrigir-a', 'Imobiliária Exemplo A', 'ativa', '00000000000191', '#112233', '#445566'),
  (:'org_b', 'teste-corrigir-b', 'Imobiliária Exemplo B', 'ativa', '00000000000272', '#112233', '#445566');
INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES
  (:'org_a', 'captacao_exclusiva', true), (:'org_b', 'captacao_exclusiva', true);
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'admin', :'gestor', :'gestor2', :'tl', :'tl2', :'jur', :'c1', :'c2',
  :'loc', :'foto', :'adm_b', :'super', :'inativo']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT u, 'Pessoa Exemplo ' || right(u::text, 2), right(u::text, 2) || '@exemplo.test', u <> :'inativo'::uuid,
    CASE WHEN u = :'adm_b'::uuid THEN :'org_b'::uuid ELSE :'org_a'::uuid END
  FROM unnest(ARRAY[:'admin', :'gestor', :'gestor2', :'tl', :'tl2', :'jur', :'c1', :'c2', :'loc', :'foto',
    :'adm_b', :'super', :'inativo']::uuid[]) u;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT organization_id, id, id <> :'inativo'::uuid FROM public.profiles WHERE organization_id IN (:'org_a', :'org_b');
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'admin', 'admin', :'org_a'), (:'gestor', 'gestor', :'org_a'), (:'gestor2', 'gestor', :'org_a'),
  (:'tl', 'team_leader', :'org_a'), (:'tl2', 'team_leader', :'org_a'), (:'jur', 'juridico', :'org_a'),
  (:'c1', 'corretor', :'org_a'), (:'c2', 'corretor', :'org_a'), (:'loc', 'locacao', :'org_a'),
  (:'foto', 'fotografo', :'org_a'), (:'adm_b', 'admin', :'org_b'),
  (:'super', 'super_admin', :'org_a'), (:'inativo', 'admin', :'org_a');
-- Cada corretor está em 1 equipe só (team_members_membro_id_key): o TL é co-líder da equipe do C1 e o TL2 da do C2.
INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
  (:'team', :'gestor', 'Equipe do C1', :'org_a'), (:'team2', :'gestor2', 'Outra equipe', :'org_a');
INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
  (:'c1', :'team', :'org_a'), (:'c2', :'team2', :'org_a');
INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES
  (:'team', :'tl', :'org_a'), (:'team2', :'tl2', :'org_a');
INSERT INTO public.clicksign_org_settings (organization_id, enabled, sale_enabled, test_mode, access_token_secret_id)
  VALUES (:'org_a', true, false, true, gen_random_uuid()), (:'org_b', true, false, true, gen_random_uuid());
INSERT INTO public.exclusive_units (id, organization_id, nome, creci, razao_social, endereco, cidade, estado, cnpj, nome_comercial)
  VALUES (:'unit', :'org_a', 'Unidade Exemplo', 'J-0001', 'Exemplo Ltda', 'Rua Exemplo, 1', 'Sorocaba', 'SP', '00000000000191', 'Exemplo');
INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, unit_id, status, form_data,
    broker_name, broker_cpf, broker_creci, organization_id, manual, signed_on, archived_at)
  SELECT v.id, :'c1', :'c1', 'remax-padrao', :'unit', v.st,
    jsonb_build_object('imovel', jsonb_build_object('bairro', 'Centro', 'valor', '500000'),
      'proprietarios', jsonb_build_array(jsonb_build_object('nome', 'Proprietário Exemplo'))),
    'Corretor Exemplo', '11144477735', 'CRECI 1', :'org_a', v.manual,
    CASE WHEN v.st = 'aprovada' THEN current_date END, CASE WHEN v.arq THEN now() END
  FROM (VALUES (:'cap'::uuid, 'em_assinatura', false, false), (:'capw'::uuid, 'em_assinatura', false, false),
               (:'caps'::uuid, 'em_assinatura', false, false), (:'capd'::uuid, 'devolvida', false, false),
               (:'capap'::uuid, 'aprovada', false, false), (:'capm'::uuid, 'em_assinatura', true, false),
               (:'capar'::uuid, 'em_assinatura', false, true), (:'capf'::uuid, 'em_assinatura', false, false),
               (:'cape'::uuid, 'enviada', false, false)) v(id, st, manual, arq);
-- PDF gerado (1 h atrás) em todas; documentos do proprietário e do imóvel na principal (têm de ficar intactos).
INSERT INTO public.exclusive_documents (id, capture_id, kind, owner_index, storage_path, file_name, uploaded_by,
    created_at, organization_id)
  SELECT gen_random_uuid(), c, 'gerado', 0, :'org_a' || '/' || c || '/gerado.pdf', 'gerado.pdf', :'gestor',
    now() - interval '1 hour', :'org_a'
  FROM unnest(ARRAY[:'cap', :'capw', :'caps', :'capd', :'capap', :'capm', :'capar', :'capf', :'cape']::uuid[]) c;
INSERT INTO public.exclusive_documents (id, capture_id, kind, owner_index, storage_path, file_name, uploaded_by,
    created_at, organization_id)
  SELECT gen_random_uuid(), :'cap', k, o, :'org_a' || '/' || :'cap' || '/' || k || '.pdf', k || '.pdf', :'c1',
    now() - interval '2 hours', :'org_a'
  FROM (VALUES ('rg', 1), ('cpf', 1), ('matricula', 0), ('iptu', 0)) d(k, o);
-- Assinado anexado DEPOIS do gerado (R4) na caps.
INSERT INTO public.exclusive_documents (id, capture_id, kind, owner_index, storage_path, file_name, uploaded_by,
    created_at, organization_id)
  VALUES (gen_random_uuid(), :'caps', 'assinado', 0, :'org_a' || '/' || :'caps' || '/assinado.pdf', 'assinado.pdf',
    :'gestor', now(), :'org_a');
-- Envio na Clicksign: running em todas, menos a do webhook adiantado (já canceled/cancel).
INSERT INTO public.clicksign_envelopes (id, organization_id, origem, capture_id, source_document_id,
    envelope_key, document_key, status, last_event, is_test, created_by, signers, created_at)
  SELECT gen_random_uuid(), :'org_a', 'captacao', d.capture_id, d.id, 'env-' || left(d.capture_id::text, 8) || '-' || right(d.capture_id::text, 2),
    'doc-' || right(d.capture_id::text, 2), CASE WHEN d.capture_id = :'capw'::uuid THEN 'canceled' ELSE 'running' END,
    CASE WHEN d.capture_id = :'capw'::uuid THEN 'cancel' END, true, :'gestor', '[]'::jsonb, now() - interval '30 minutes'
  FROM public.exclusive_documents d
  WHERE d.organization_id = :'org_a' AND d.kind = 'gerado' AND d.capture_id <> :'cape'::uuid;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.env(_cap uuid) RETURNS uuid LANGUAGE sql AS
  $$ SELECT id FROM public.clicksign_envelopes WHERE capture_id = _cap ORDER BY created_at DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.st(_cap uuid) RETURNS text LANGUAGE sql AS
  $$ SELECT status FROM public.exclusive_captures WHERE id = _cap $$;
CREATE FUNCTION pg_temp.hist(_cap uuid) RETURNS bigint LANGUAGE sql AS
  $$ SELECT count(*) FROM public.exclusive_history WHERE capture_id = _cap AND action = 'clicksign_cancelado' $$;
-- A edge: clicksign_capture_canceled_corrigir como service_role (depois da Clicksign confirmar).
CREATE FUNCTION pg_temp.marcar(_cap uuid, _actor uuid, _motivo text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _r text;
BEGIN
  PERFORM pg_temp.as_service();
  SET LOCAL ROLE service_role;
  _r := public.clicksign_capture_canceled_corrigir(pg_temp.env(_cap), _actor, _motivo);
  RESET ROLE;
  RETURN _r;
EXCEPTION WHEN others THEN RESET ROLE; RETURN 'ERRO ' || SQLERRM;
END $$;
-- Autorização como a pessoa (JWT): devolve o envelope ou o erro.
CREATE FUNCTION pg_temp.autoriza(_uid uuid, _cap uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE _r jsonb;
BEGIN
  PERFORM pg_temp.as_user(_uid::text);
  SET LOCAL ROLE authenticated;
  _r := public.clicksign_capture_cancel_authorize(_cap);
  RESET ROLE;
  RETURN _r::text;
EXCEPTION WHEN others THEN RESET ROLE; RETURN 'ERRO ' || SQLERRM;
END $$;
CREATE TEMP TABLE antes AS SELECT id, md5(form_data::text) AS fd, md5(coalesce(broker_cpf, '') || coalesce(broker_creci, '')) AS br
  FROM public.exclusive_captures WHERE organization_id = :'org_a';

-- S1..S5: quem pode autorizar (positivos) --------------------------------------------------------
SELECT pg_temp.ok((pg_temp.autoriza(:'admin', :'cap')::jsonb->>'envelope')::uuid = pg_temp.env(:'cap'),
  'S1 admin da imobiliária: autoriza (envelope running mais recente)');
SELECT pg_temp.ok((pg_temp.autoriza(:'super', :'cap')::jsonb->>'org')::uuid = :'org_a', 'S1b administrador principal: autoriza');
SELECT pg_temp.ok((pg_temp.autoriza(:'gestor', :'cap')::jsonb->>'org')::uuid = :'org_a', 'S2 gestor da equipe: autoriza');
SELECT pg_temp.ok((pg_temp.autoriza(:'tl', :'cap')::jsonb->>'org')::uuid = :'org_a', 'S3 team leader da equipe: autoriza');
SELECT pg_temp.ok((pg_temp.autoriza(:'jur', :'cap')::jsonb->>'org')::uuid = :'org_a', 'S4 jurídico: autoriza');
SELECT pg_temp.ok((pg_temp.autoriza(:'c1', :'cap')::jsonb->>'org')::uuid = :'org_a', 'S5 corretor captador: autoriza (decisão 1)');
SELECT pg_temp.ok(pg_temp.autoriza(:'c1', :'cap') !~ '@' AND NOT (pg_temp.autoriza(:'c1', :'cap')::jsonb ? 'envelope_key'),
  'S5b autorização não devolve chave da Clicksign nem e-mail');
-- S6..S9: negativos ------------------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.autoriza(:'c2', :'cap') LIKE 'ERRO Captação não disponível%', 'S6 outro corretor (não captador): recusa');
SELECT pg_temp.ok(pg_temp.autoriza(:'tl2', :'cap') LIKE 'ERRO Captação não disponível%', 'S7 team leader de OUTRA equipe: recusa');
SELECT pg_temp.ok(pg_temp.autoriza(:'adm_b', :'cap') LIKE 'ERRO Captação não disponível%', 'S8 admin de OUTRA imobiliária: recusa');
SELECT pg_temp.ok(pg_temp.autoriza(:'loc', :'cap') LIKE 'ERRO Captação não disponível%', 'S9 locação: recusa');
SELECT pg_temp.ok(pg_temp.autoriza(:'foto', :'cap') LIKE 'ERRO Captação não disponível%', 'S9b fotógrafo: recusa');
SELECT pg_temp.ok(pg_temp.autoriza(:'inativo', :'cap') LIKE 'ERRO Sem acesso a esta captação%', 'S9c usuário inativo: recusa');
-- Regra de envio legada aceita gestor de qualquer equipe, mas esta ação respeita a visibilidade da matriz.
SELECT pg_temp.ok(pg_temp.autoriza(:'gestor2', :'cap') LIKE 'ERRO Captação não disponível%',
  'S7b gestor de outra equipe sem visibilidade: recusa');
-- S10/S11: privilégios ---------------------------------------------------------------------------
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.clicksign_capture_cancel_authorize(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.clicksign_capture_canceled_corrigir(uuid,uuid,text)', 'EXECUTE'),
  'S10 anon sem EXECUTE nas 2 funções');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.clicksign_capture_canceled_corrigir(uuid,uuid,text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.clicksign_capture_canceled_corrigir(uuid,uuid,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.clicksign_capture_cancel_authorize(uuid)', 'EXECUTE'),
  'S11 canceled_corrigir só service_role; authorize para authenticated');
SELECT pg_temp.as_user(:'admin');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.clicksign_capture_canceled_corrigir(%L, %L, %L)',
  pg_temp.env(:'cap'), :'admin', 'Motivo qualquer')) LIKE '42501%', 'S11b admin logado não chama canceled_corrigir direto (42501)');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.st(:'cap') = 'em_assinatura', 'S11c nada mudou depois das tentativas negadas');

-- Motivo inválido no banco (R2) ------------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.marcar(:'cap', :'c1', 'abc') LIKE 'ERRO Motivo inválido%', 'R2 motivo curto: recusa');
SELECT pg_temp.ok(pg_temp.marcar(:'cap', :'c1', 'mandar para x@y.com') LIKE 'ERRO Motivo inválido%', 'R2 motivo com e-mail: recusa');
SELECT pg_temp.ok(pg_temp.marcar(:'cap', :'c1', 'CPF 111.444.777-35') LIKE 'ERRO Motivo inválido%', 'R2 motivo com CPF: recusa');
SELECT pg_temp.ok(pg_temp.st(:'cap') = 'em_assinatura' AND pg_temp.hist(:'cap') = 0, 'R2 nada mudou com motivo inválido');

-- S12: positivo ----------------------------------------------------------------------------------
SELECT count(*) AS docs_outros FROM public.exclusive_documents WHERE capture_id = :'cap' AND kind <> 'gerado' \gset
SELECT pg_temp.ok(pg_temp.marcar(:'cap', :'c1', '  Valor do imóvel errado  ') = 'canceled', 'S12 primeira chamada: canceled');
SELECT pg_temp.ok(pg_temp.st(:'cap') = 'devolvida', 'S12 captação volta para devolvida (sem status novo)');
SELECT pg_temp.ok(c.status = 'devolvida' AND md5(c.form_data::text) = a.fd
  AND md5(coalesce(c.broker_cpf, '') || coalesce(c.broker_creci, '')) = a.br,
  'S12 form_data e CPF/CRECI do corretor idênticos (md5 antes = depois)')
  FROM public.exclusive_captures c JOIN antes a ON a.id = c.id WHERE c.id = :'cap';
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = :'cap' AND kind = 'gerado'),
  'S12 PDF gerado apagado');
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_documents WHERE capture_id = :'cap' AND kind <> 'gerado') = :docs_outros
  AND :docs_outros = 4, 'S12 documentos do proprietário e do imóvel intactos (4)');
SELECT pg_temp.ok(e.status = 'canceled' AND e.last_event = 'corrigir' AND e.action_lock_until IS NULL,
  'S12 envelope canceled / last_event corrigir / trava solta') FROM public.clicksign_envelopes e WHERE e.id = pg_temp.env(:'cap');
SELECT pg_temp.ok(count(*) = 1 AND bool_and(actor_id = :'c1') AND bool_and(detail = 'Cancelado para correção: Valor do imóvel errado (TESTE)'),
  'S12 1 linha de histórico com o motivo (aparado), o autor e (TESTE)')
  FROM public.exclusive_history WHERE capture_id = :'cap' AND action = 'clicksign_cancelado';
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.clicksign_envelopes WHERE capture_id = :'cap' AND status IN ('sending','running')),
  'S12 R6 nenhum envio ativo: índice um_ativo liberado');
SELECT pg_temp.ok((SELECT count(*) FROM public.clicksign_whatsapp_fila f
    WHERE f.envelope_id = pg_temp.env(:'cap') AND f.evento = 'corrigir') = 2
  AND (SELECT count(*) FROM public.notifications n
    WHERE n.exclusive_capture_id = :'cap' AND n.tipo = 'captacao_cancelada_corrigir') = 2,
  'AV1 corretor: dois avisos persistidos no servidor (sino + fila)');
SELECT pg_temp.ok((SELECT array_agg(f.user_id ORDER BY f.user_id) FROM public.clicksign_whatsapp_fila f
    WHERE f.envelope_id = pg_temp.env(:'cap') AND f.evento = 'corrigir') = ARRAY[:'gestor', :'tl']::uuid[]
  AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.exclusive_capture_id = :'cap'
    AND n.tipo = 'captacao_cancelada_corrigir' AND (n.mensagem LIKE '%Valor do imóvel%' OR n.mensagem LIKE '%@%')),
  'AV2 só gestor/TL da equipe, sem motivo livre no aviso');

SELECT pg_temp.ok((SELECT count(*) FROM public.clicksign_whatsapp_pendentes(200) p
    WHERE p.ref_id = :'cap' AND p.evento = 'corrigir' AND p.env_status = 'canceled') = 2,
  'AV2b rotina de fila enxerga ambos os avisos após cancelamento');

-- S13: idempotência (mesma conexão; a concorrência real está no runner de concorrência) ------------
SELECT pg_temp.ok(pg_temp.marcar(:'cap', :'c1', 'Valor do imóvel errado') = 'already', 'S13 segunda chamada: already');
SELECT pg_temp.ok(pg_temp.hist(:'cap') = 1, 'S13 sem 2ª linha de histórico');
SELECT pg_temp.ok((SELECT count(*) FROM public.clicksign_whatsapp_fila f
    WHERE f.envelope_id = pg_temp.env(:'cap') AND f.evento = 'corrigir') = 2
  AND (SELECT count(*) FROM public.notifications n WHERE n.exclusive_capture_id = :'cap'
    AND n.tipo = 'captacao_cancelada_corrigir') = 2,
  'AV3 duas chamadas: fila e sino sem duplicação');
SELECT pg_temp.ok((pg_temp.autoriza(:'c1', :'cap')::jsonb->>'already')::bool, 'S13 2ª aba: authorize devolve already=true');
SELECT pg_temp.ok(pg_temp.autoriza(:'c2', :'cap') LIKE 'ERRO Captação não disponível%', 'S13b already não vaza para quem não pode');
-- O webhook 'cancel' da própria Clicksign chega depois e troca last_event (clicksign-webhook updateEnvelope).
SET LOCAL session_replication_role = replica;
UPDATE public.clicksign_envelopes SET last_event = 'cancel' WHERE id = pg_temp.env(:'cap');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok((pg_temp.autoriza(:'c1', :'cap')::jsonb->>'already')::bool,
  'S13c webhook cancel depois do nosso cancelamento: 2ª aba continua recebendo already');

-- S14: webhook 'cancel' chegou antes (envelope canceled, captação ainda em assinatura) --------------
SELECT pg_temp.ok((pg_temp.autoriza(:'gestor', :'capw')::jsonb->>'recover')::bool,
  'S14a webhook adiantado: ação recuperável sobre o mesmo envio');
SELECT pg_temp.ok(pg_temp.marcar(:'capw', :'gestor', 'Endereço do imóvel errado') = 'canceled'
  AND pg_temp.st(:'capw') = 'devolvida', 'S14 RPC decide pela captação: devolvida mesmo com envelope já canceled');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.clicksign_whatsapp_fila f WHERE f.envelope_id = pg_temp.env(:'capw') AND f.evento = 'corrigir')
  AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.exclusive_capture_id = :'capw' AND n.tipo = 'captacao_cancelada_corrigir'),
  'AV4 gestor cancela: não gera aviso ao gestor');

-- S15: captação fora de em_assinatura / manual / arquivada -------------------------------------------
SELECT pg_temp.ok(pg_temp.autoriza(:'gestor', :'capd') LIKE 'ERRO Só dá para cancelar%', 'S15a devolvida (sem cancelamento): authorize recusa');
SELECT pg_temp.ok(pg_temp.marcar(:'capd', :'gestor', 'Motivo qualquer') = 'already' AND pg_temp.st(:'capd') = 'devolvida'
  AND pg_temp.hist(:'capd') = 0, 'S15b devolvida: RPC already, nada muda');
SELECT pg_temp.ok(pg_temp.marcar(:'capap', :'gestor', 'Motivo qualquer') = 'already' AND pg_temp.st(:'capap') = 'aprovada'
  AND (SELECT status FROM public.clicksign_envelopes WHERE id = pg_temp.env(:'capap')) = 'running',
  'S15c aprovada: RPC already, envelope e captação intactos');
SELECT pg_temp.ok(pg_temp.autoriza(:'gestor', :'capm') LIKE 'ERRO Captação não disponível%'
  AND pg_temp.marcar(:'capm', :'gestor', 'Motivo qualquer') LIKE 'ERRO Captação não disponível%'
  AND pg_temp.st(:'capm') = 'em_assinatura', 'S15d manual: recusa (fora do escopo, R5)');
SELECT pg_temp.ok(pg_temp.autoriza(:'admin', :'capar') LIKE 'ERRO Captação não disponível%'
  AND pg_temp.marcar(:'capar', :'admin', 'Motivo qualquer') LIKE 'ERRO Captação não disponível%'
  AND pg_temp.st(:'capar') = 'em_assinatura', 'S15e arquivada: recusa');

-- S16: assinado anexado depois do gerado ----------------------------------------------------------
SELECT pg_temp.ok(pg_temp.autoriza(:'gestor', :'caps') LIKE 'ERRO Já existe contrato assinado anexado%',
  'S16a authorize recusa com assinado posterior ao gerado');
SELECT pg_temp.ok(pg_temp.marcar(:'caps', :'gestor', 'Motivo qualquer') LIKE 'ERRO Já existe contrato assinado anexado%'
  AND pg_temp.st(:'caps') = 'em_assinatura'
  AND EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = :'caps' AND kind = 'gerado')
  AND (SELECT status FROM public.clicksign_envelopes WHERE id = pg_temp.env(:'caps')) = 'running',
  'S16b RPC recusa e nada muda (gerado, envelope e status)');

-- S17: depois do cancelamento, reenviar volta a valer e o fechamento antigo é stale -----------------
SELECT pg_temp.as_service();
SELECT pg_temp.ok(public.clicksign_attach_signed(e.id, :'org_a' || '/' || :'cap' || '/' || gen_random_uuid() || '.pdf', 'x.pdf') = 'stale',
  'S17a document_closed atrasado do envelope cancelado: stale, nada anexado')
  FROM public.clicksign_envelopes e WHERE e.id = pg_temp.env(:'cap');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = :'cap' AND kind = 'assinado'),
  'S17b nenhum assinado anexado pelo envelope antigo');
-- Corrigido e reenviado ao gestor (status enviada) + PDF novo: o envio volta a ser autorizado.
SET LOCAL session_replication_role = replica;
UPDATE public.exclusive_captures SET status = 'enviada' WHERE id = :'cap';
INSERT INTO public.exclusive_documents (id, capture_id, kind, owner_index, storage_path, file_name, uploaded_by, organization_id)
  VALUES (gen_random_uuid(), :'cap', 'gerado', 0, :'org_a' || '/' || :'cap' || '/gerado2.pdf', 'gerado2.pdf', :'gestor', :'org_a');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.as_user(:'gestor');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.clicksign_capture_authorize(%L)', :'cap')) IS NULL,
  'S17c PDF novo: clicksign_capture_authorize aceita enviar de novo');
RESET ROLE;

-- Fatia 2: "Devolver" com envio ativo ------------------------------------------------------------
SELECT pg_temp.as_user(:'gestor');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_transition(%L, %L, %L)', :'capf', 'devolver', 'Falta IPTU'))
  LIKE '%Para devolver, use “Cancelar envio e corrigir”%', 'F2a devolver com envio running: recusa e orienta');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.st(:'capf') = 'em_assinatura'
  AND EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = :'capf' AND kind = 'gerado'),
  'F2b nada mudou (status e PDF gerado)');
SET LOCAL session_replication_role = replica;
UPDATE public.clicksign_envelopes SET status = 'sending' WHERE id = pg_temp.env(:'capf');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.as_user(:'gestor');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_transition(%L, %L, %L)', :'capf', 'devolver', 'Falta IPTU'))
  LIKE '%Conferir na Clicksign%', 'F2c devolver com envio sem confirmação (sending): recusa');
RESET ROLE;
SET LOCAL session_replication_role = replica;
UPDATE public.clicksign_envelopes SET status = 'canceled', last_event = 'cancel' WHERE id = pg_temp.env(:'capf');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.as_user(:'gestor');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_transition(%L, %L, %L)', :'capf', 'devolver', 'Falta IPTU')) IS NULL,
  'F2d envio já cancelado: devolver volta a funcionar');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.exclusive_transition(%L, %L, %L)', :'cape', 'devolver', 'Falta IPTU')) IS NULL,
  'F2e enviada sem envio na Clicksign: devolver como antes (regressão)');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.st(:'capf') = 'devolvida' AND pg_temp.st(:'cape') = 'devolvida', 'F2f as duas ficaram devolvidas');

-- S18: o runner confere o TOTAL fixo e trata asserção NULL como falha (coalesce em pg_temp.ok) ---------
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
