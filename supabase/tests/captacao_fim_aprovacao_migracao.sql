-- Conferência da MIGRAÇÃO DE DADOS do PR3b (SPEC 4.3, 4.6, 4.8), logo depois da migration no runner
-- run-captacao-fim-aprovacao.sh. Oráculo escrito à mão (destino esperado de cada fixture de captacao_fim_aprovacao_base.sql).
CREATE TEMP TABLE _esperado (nome text, st text);
INSERT INTO _esperado SELECT x.nome, x.st FROM (VALUES
  ('P1', 'aprovada|' || pg_temp.h(3)), ('P2', 'aprovada|' || pg_temp.h(40)), ('P3', 'aprovada|' || pg_temp.h(7)),
  ('P4', 'em_assinatura|-'), ('P5', 'enviada|-'), ('P6', 'em_assinatura|' || pg_temp.h(-5)),
  ('D1', 'aprovada|' || pg_temp.h(50)), ('D2', 'devolvida|-'), ('D3', 'devolvida|-'),
  ('W1', 'aprovada|' || pg_temp.h(20)), ('W2', 'aprovada|-'), ('Q1', 'em_assinatura|-'),
  ('PB1', 'aprovada|' || pg_temp.h(2)), ('RB', 'rascunho|-'), ('AB', 'aprovada|' || pg_temp.h(10)),
  ('EB', 'enviada|-'), ('WB2', 'aprovada|-')) x(nome, st);
INSERT INTO _t (nome, ok, info) SELECT 'migracao: destino de cada uma das 17 captacoes = oraculo (4.3/4.6)',
  count(*) = 0, coalesce(string_agg(e.nome || ' esperado ' || e.st || ' veio ' || coalesce(pg_temp.st(e.nome), '?'), '; '), 'ok')
  FROM _esperado e WHERE pg_temp.st(e.nome) IS DISTINCT FROM e.st;
INSERT INTO _t (nome, ok, info) SELECT 'migracao: aprovadas de A depois = antes + pendentes/devolvidas assinadas (2 + 4 = 6)',
  (SELECT count(*) FROM public.exclusive_captures WHERE organization_id = pg_temp.id('A') AND status = 'aprovada') = a.aprov_a + 4,
  a.aprov_a || ' -> ' || (SELECT count(*) FROM public.exclusive_captures WHERE organization_id = pg_temp.id('A') AND status = 'aprovada')
  FROM _antes a;
INSERT INTO _t (nome, ok, info) SELECT 'migracao: nenhuma enviada/em_assinatura com assinado valido ficou para tras (so P6 data futura e Q1 arquivada)',
  coalesce(string_agg(e.nome, ',' ORDER BY e.nome), '') = 'P6,Q1', coalesce(string_agg(e.nome, ',' ORDER BY e.nome), '')
  FROM _esperado e JOIN public.exclusive_captures c ON c.id = pg_temp.cap(e.nome)
 WHERE c.status IN ('enviada', 'em_assinatura') AND public.exclusive_tem_assinado_valido(c.id);
INSERT INTO _t (nome, ok, info) SELECT 'migracao: backup com as 6 linhas tocadas (antes, depois, regra, fonte da data)',
  count(*) = 6
  AND bool_and(b.status_depois || '|' || coalesce(b.signed_on_depois::text, '-') = pg_temp.st(e.nome))
  AND count(*) FILTER (WHERE b.regra = 'pendente_assinada') = 4 AND count(*) FILTER (WHERE b.regra = 'devolvida_com_assinado') = 1
  AND count(*) FILTER (WHERE b.regra = 'aprovada_sem_data') = 1
  AND bool_and(b.organization_id = c.organization_id) AND bool_and(c.updated_at = b.migrado_em),
  string_agg(e.nome || ':' || b.regra || ':' || coalesce(b.fonte_data, 'signed_on ja gravado'), '; ' ORDER BY e.nome)
  FROM public.exclusive_migracao_aprovacao_bkp b JOIN _esperado e ON pg_temp.cap(e.nome) = b.id
  JOIN public.exclusive_captures c ON c.id = b.id;
INSERT INTO _t (nome, ok, info) SELECT 'migracao: historico aprovar com o texto da 4.6 nas 5 que viraram aprovada, na org de cada uma',
  count(*) = 5 AND bool_and(h.organization_id = c.organization_id)
  AND bool_and(h.detail = 'Aprovada automaticamente na mudança de regra de 04/12/2026: contrato assinado anexado'),
  count(*)::text
  FROM public.exclusive_history h JOIN public.exclusive_captures c ON c.id = h.capture_id
 WHERE h.action = 'aprovar' AND h.detail LIKE 'Aprovada automaticamente na mudança de regra%'
   AND c.organization_id IN (pg_temp.id('A'), pg_temp.id('B'));
INSERT INTO _t (nome, ok, info) SELECT 'migracao: signed_on_preenchido_migracao nas 5 que ganharam data (P1, P2, D1, W1 e PB1 da B)',
  string_agg(e.nome, ',' ORDER BY e.nome) = 'D1,P1,P2,PB1,W1', string_agg(e.nome || '=' || h.detail, '; ' ORDER BY e.nome)
  FROM public.exclusive_history h JOIN _esperado e ON pg_temp.cap(e.nome) = h.capture_id
 WHERE h.action = 'signed_on_preenchido_migracao';
INSERT INTO _t (nome, ok, info) SELECT 'org B: as 4 captacoes de B que nao sao alvo ficam identicas (status, data, updated_at)',
  pg_temp.foto_b() = f.h, 'ok' FROM _foto_b f;
INSERT INTO _t (nome, ok, info) SELECT 'avisos: zero notificacao e zero WhatsApp na fila novos (sino e fila iguais)',
  (SELECT count(*) FROM public.notifications) = a.notif AND (SELECT count(*) FROM public.clicksign_whatsapp_fila) = a.fila,
  'sino ' || a.notif || '->' || (SELECT count(*) FROM public.notifications) || ' fila ' || a.fila || '->'
  || (SELECT count(*) FROM public.clicksign_whatsapp_fila) FROM _antes a;
INSERT INTO _t (nome, ok, info) SELECT 'vouchers: B (fotos desligadas) sem voucher novo; A informativo (Denis 05/12 liberou)',
  (SELECT count(*) FROM public.photo_vouchers WHERE organization_id = pg_temp.id('B')) = a.vouch_b,
  'novos em A: ' || (SELECT count(*) FROM public.photo_vouchers v WHERE v.organization_id = pg_temp.id('A')
                      AND v.id NOT IN (SELECT id FROM _vouch_antes))
  FROM _antes a;
INSERT INTO _t (nome, ok, info) SELECT 'restricao: CHECK (status <> aprovada OR signed_on IS NOT NULL) criada NOT VALID',
  count(*) = 1 AND bool_and(NOT convalidated), string_agg(pg_get_constraintdef(oid), '')
  FROM pg_constraint WHERE conrelid = 'public.exclusive_captures'::regclass AND conname = 'exclusive_captures_aprovada_signed_on_check';
INSERT INTO _t (nome, ok, info) SELECT 'restricao: aprovada nova sem signed_on e recusada',
  pg_temp.erro_sql(format('UPDATE public.exclusive_captures SET status = ''aprovada'', signed_on = NULL WHERE id = %L',
    pg_temp.cap('P5'))) LIKE '%exclusive_captures_aprovada_signed_on_check%', 'ok';
INSERT INTO _t (nome, ok, info) SELECT 'backup: tabela com RLS ligada e sem acesso para anon/authenticated/service_role',
  c.relrowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
  AND NOT has_table_privilege('anon', c.oid, 'SELECT') AND NOT has_table_privilege('service_role', c.oid, 'SELECT'), 'ok'
  FROM pg_class c WHERE c.oid = 'public.exclusive_migracao_aprovacao_bkp'::regclass;
INSERT INTO _t (nome, ok, info) SELECT 'gatilho de anuncio religado depois do UPDATE em massa',
  count(*) = 1 AND bool_and(tgenabled = 'O'), string_agg(tgenabled::text, '')
  FROM pg_trigger WHERE tgrelid = 'public.exclusive_captures'::regclass AND tgname = 'zz_exclusive_captures_auto_ligar';
CREATE TEMP TABLE _cont1 AS SELECT
  (SELECT count(*) FROM public.exclusive_migracao_aprovacao_bkp) AS bkp,
  (SELECT count(*) FROM public.exclusive_history WHERE action IN ('aprovar', 'signed_on_preenchido_migracao')) AS hist,
  (SELECT count(*) FROM public.photo_vouchers) AS vouch,
  (SELECT md5(string_agg(c.id || c.status || coalesce(c.signed_on::text, '-'), ',' ORDER BY c.id)) FROM public.exclusive_captures c) AS caps;
