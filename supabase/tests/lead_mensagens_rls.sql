-- Suíte A — lead_mensagens_rls (t_508dca89, spec t_8ba2517e §7). Rode SEMPRE pelo runner do kit:
--   PSQL="…" bash runner-sql.sh supabase/tests/lead_mensagens_rls.sql 73 supabase/tests/lead_mensagens_rls.catalogo.txt \
--     supabase/tests/lead_mensagens_rls_guarda.sql supabase/migrations/20270416120000_lead_mensagens_rls_so_a_conversa.sql
-- N = 73 = 56 (matriz 8 papéis × 7 leads) + 8 (equivalência antes×depois por papel) + 2 (lead_ia_pode_ver ≤ 1 por
--   mensagem lida, TL e gestor) + 3 (escrita negada) + 3 (catálogo da política) + 1 (dono do Reativo vê L6).
-- Pré-requisito: guarda (helpers, fixtures u/lid, baseline base_pol/base_vis). Só imprime rótulo, ok/FALHA e contagem.

-- ---------- Matriz (56): leitura pelo caminho do app (GET lead_mensagens?conversa_id=eq.X) ----------
CREATE TEMP TABLE matriz(papel text, k text, espera text);  -- '1' vê · '0' não vê · '42501' erro
INSERT INTO matriz(papel, k, espera)
SELECT p.papel, l.k, CASE
  WHEN p.papel = 'anon' THEN '42501'
  WHEN (p.papel, l.k) IN (('admin_a','L1'),('admin_a','L2'),('admin_a','L3'),('admin_a','L4'),('admin_a','L5'),
                          ('gestor_a','L1'),('gestor_a','L2'),('gestor_a','L3'),
                          ('tl_a','L4'),
                          ('corretor_a','L1'),
                          ('admin_b','L7')) THEN '1'
  ELSE '0' END
FROM (VALUES ('admin_a'),('gestor_a'),('tl_a'),('corretor_a'),('corretor_c'),('so_locacao_a'),('admin_b'),('anon')) p(papel)
CROSS JOIN (VALUES ('L1'),('L2'),('L3'),('L4'),('L5'),('L6'),('L7')) l(k);
GRANT SELECT ON matriz TO authenticated, anon;

DO $$ DECLARE l record; _got text; _c uuid; BEGIN
  FOR l IN SELECT m.*, u.uid FROM matriz m JOIN u USING (papel) ORDER BY m.papel, m.k LOOP
    _c := (SELECT conversa FROM lid WHERE k = l.k);
    PERFORM pg_temp.as_user(l.uid);
    IF l.espera = '42501' THEN
      _got := pg_temp.err(format('SELECT 1 FROM public.lead_mensagens WHERE conversa_id = %L', _c));
    ELSE
      _got := pg_temp.n(format('SELECT 1 FROM public.lead_mensagens WHERE conversa_id = %L', _c))::text;
    END IF;
    RESET ROLE;
    PERFORM pg_temp.ok(_got IS NOT DISTINCT FROM l.espera, l.papel || '×' || l.k);
  END LOOP; END $$;

-- ---------- Equivalência (8): conjunto visível igual ao baseline gravado com a política original ----------
DO $$ DECLARE l record; _s text; BEGIN
  FOR l IN SELECT b.papel, b.ids, u.uid FROM base_vis b JOIN u USING (papel) ORDER BY b.papel LOOP
    PERFORM pg_temp.as_user(l.uid);
    _s := pg_temp.visiveis();
    RESET ROLE;
    PERFORM pg_temp.ok(_s = l.ids, 'equivalencia: ' || l.papel);
  END LOOP; END $$;

-- ---------- lead_ia_pode_ver ≤ 1 por mensagem lida (2), TL e gestor ----------
SET LOCAL track_functions = 'all';
DO $$ DECLARE l record; c0 bigint; c1 bigint; _n bigint; BEGIN
  FOR l IN SELECT * FROM (VALUES ('tl_a', 'L4'), ('gestor_a', 'L1')) v(papel, k) LOOP
    SELECT coalesce(sum(calls), 0) INTO c0 FROM pg_stat_xact_user_functions WHERE schemaname = 'public' AND funcname = 'lead_ia_pode_ver';
    PERFORM pg_temp.as_user((SELECT uid FROM u WHERE papel = l.papel));
    _n := pg_temp.n(format('SELECT 1 FROM public.lead_mensagens WHERE conversa_id = %L', (SELECT conversa FROM lid WHERE k = l.k)));
    RESET ROLE;
    SELECT coalesce(sum(calls), 0) INTO c1 FROM pg_stat_xact_user_functions WHERE schemaname = 'public' AND funcname = 'lead_ia_pode_ver';
    PERFORM pg_temp.ok(_n = 1 AND c1 - c0 BETWEEN 1 AND _n, 'chamadas pode_ver por mensagem: ' || l.papel);
  END LOOP; END $$;

-- ---------- Escrita negada (3): 42501 E contagem de mensagens inalterada ----------
CREATE TEMP TABLE antes_msg AS SELECT count(*) AS n, md5(string_agg(id::text || texto, ',' ORDER BY id)) AS h FROM public.lead_mensagens;
DO $$ DECLARE l record; _e text; _ok bool; _c uuid := (SELECT conversa FROM lid WHERE k = 'L1');
                         _m uuid := (SELECT msg FROM lid WHERE k = 'L1'); BEGIN
  FOR l IN SELECT * FROM (VALUES
      ('insert', format('INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status) VALUES (%L, %L, %L, %L, %L)',
                        'a5080000-0000-4000-8000-0000000000a0', _c, 'ia', 'tentativa', 'simulada')),
      ('update', format('UPDATE public.lead_mensagens SET texto = %L WHERE id = %L', 'alterado', _m)),
      ('delete', format('DELETE FROM public.lead_mensagens WHERE id = %L', _m))) v(acao, cmd) LOOP
    PERFORM pg_temp.as_user((SELECT uid FROM u WHERE papel = 'corretor_a'));
    _e := pg_temp.err(l.cmd);
    RESET ROLE;
    SELECT count(*) = a.n AND md5(string_agg(m.id::text || m.texto, ',' ORDER BY m.id)) = a.h INTO _ok
      FROM public.lead_mensagens m, antes_msg a GROUP BY a.n, a.h;
    PERFORM pg_temp.ok(_e = '42501' AND _ok, 'escrita negada: ' || l.acao || ' corretor_a');
  END LOOP; END $$;

-- ---------- Catálogo da política (3) ----------
SELECT pg_temp.ok(
  (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.lead_mensagens'::regclass AND polpermissive) = 1
  AND EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.lead_mensagens'::regclass AND polname = 'lead_mensagens_read'
                AND polpermissive AND polcmd = 'r' AND polroles = ARRAY['authenticated'::regrole]::oid[]),
  'catalogo: so lead_mensagens_read FOR SELECT TO authenticated');
SELECT pg_temp.ok(
  (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.lead_mensagens'::regclass AND NOT polpermissive
     AND polname IN ('org_isolation', 'zz_mt_modulo_leads') AND polcmd = '*') = 2,
  'catalogo: RESTRICTIVE org_isolation e zz_mt_modulo_leads mantidas');
SELECT pg_temp.ok(
  q NOT LIKE '%IN ( SELECT%' AND q NOT LIKE '%IN (SELECT%' AND q LIKE '%EXISTS%' AND q LIKE '%c.id = lead_mensagens.conversa_id%',
  'catalogo: texto EXISTS correlacionado sem IN (SELECT')
  FROM (SELECT pg_get_expr(polqual, polrelid) q FROM pg_policy
         WHERE polrelid = 'public.lead_mensagens'::regclass AND polname = 'lead_mensagens_read') x;

-- ---------- Dono do Reativo vê L6 (1) ----------
DO $$ DECLARE _n bigint; BEGIN
  PERFORM pg_temp.as_user((SELECT uid FROM u WHERE papel = 'dono_a'));
  _n := pg_temp.n(format('SELECT 1 FROM public.lead_mensagens WHERE conversa_id = %L', (SELECT conversa FROM lid WHERE k = 'L6')));
  RESET ROLE;
  PERFORM pg_temp.ok(_n = 1, 'dono do Reativo ve L6');
END $$;

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
