-- Suíte lead_criar_imovel_texto (t_4ee24958, SPEC t_b1ce3e9a: "Imóvel de interesse" em texto livre). Rode SÓ pelo kit:
--   PSQL="docker exec -i <pg> psql -U supabase_admin -d postgres" bash runner-sql.sh \
--     supabase/tests/lead_criar_imovel_texto.sql 29 supabase/tests/lead_criar_imovel_texto.catalogo.txt \
--     docs/sql/rollback/20270422120000_lead_criar_funil.rollback.sql \
--     supabase/migrations/20270422120000_lead_criar_funil.sql \
--     supabase/tests/lead_criar_imovel_texto.base.sql supabase/migrations/20270423120000_lead_criar_imovel_texto.sql \
--     docs/sql/rollback/20270423120000_lead_criar_imovel_texto.rollback.sql \
--     supabase/tests/lead_criar_imovel_texto.foto_rollback.sql \
--     supabase/migrations/20270423120000_lead_criar_imovel_texto.sql
-- TOTAL = 29 = 7 gravação por papel/funil (I01–I07) + 6 vazio/antigo/fronteira (I08–I13)
--   + 6 negativos com 0 leads (I14–I19) + 4 efeitos iguais a hoje (I20–I23) + 1 outra imobiliária (I24)
--   + 4 estrutura/ACL/rollback/diff (I25–I28) + 1 texto literal (I29).
-- Só rótulo, ok/FALHA e contagens. Nada de nome/telefone/e-mail na saída. IA da imobiliária A LIGADA (prova real).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text) TO authenticated;

-- Chama lead_criar COMO a pessoa. _args: 9 (com _imovel_interesse), 8 (chamada antiga com _funil), 7 (sem _funil).
-- _uid NULL = sem sessão. Devolve id ou SQLSTATE; a mensagem só é comparada aqui dentro.
CREATE FUNCTION pg_temp.cria(_uid uuid, _tel text, _funil text DEFAULT 'venda', _imovel text DEFAULT NULL,
                             _resp uuid DEFAULT NULL, _cap uuid DEFAULT NULL, _args int DEFAULT 9,
                             _papel text DEFAULT 'authenticated', OUT id uuid, OUT st text, OUT msg text)
LANGUAGE plpgsql AS $c$
BEGIN
  IF _uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('mt.ctx', '', true);
  ELSE
    PERFORM pg_temp.como(_uid);
  END IF;
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', _papel);
    IF _args = 7 THEN
      id := public.lead_criar(_nome => 'Cliente Ficticio Imovel', _telefone => _tel, _email => NULL, _origem => 'manual',
                              _mensagem => 'mensagem ficticia', _capture_id => _cap, _responsavel_id => _resp);
    ELSIF _args = 8 THEN
      id := public.lead_criar(_nome => 'Cliente Ficticio Imovel', _telefone => _tel, _email => NULL, _origem => 'manual',
                              _mensagem => 'mensagem ficticia', _capture_id => _cap, _responsavel_id => _resp,
                              _funil => _funil);
    ELSE
      id := public.lead_criar(_nome => 'Cliente Ficticio Imovel', _telefone => _tel, _email => NULL, _origem => 'manual',
                              _mensagem => 'mensagem ficticia', _capture_id => _cap, _responsavel_id => _resp,
                              _funil => _funil, _imovel_interesse => _imovel);
    END IF;
    st := 'ok';
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    st := SQLSTATE; msg := SQLERRM;
  END;
END $c$;
CREATE FUNCTION pg_temp.ia(_l uuid) RETURNS bigint LANGUAGE sql AS $c$
  SELECT (SELECT count(*) FROM public.lead_conversas WHERE lead_id = _l)
       + (SELECT count(*) FROM public.lead_mensagens m JOIN public.lead_conversas c ON c.id = m.conversa_id WHERE c.lead_id = _l)
       + (SELECT count(*) FROM public.lead_eventos WHERE lead_id = _l AND tipo = 'ia')
$c$;
CREATE FUNCTION pg_temp.v(_k text) RETURNS uuid LANGUAGE sql AS $c$ SELECT v FROM _ids WHERE k = _k $c$;
CREATE FUNCTION pg_temp.imo(_l uuid) RETURNS text LANGUAGE sql AS $c$ SELECT imovel_interesse FROM public.leads WHERE id = _l $c$;
-- Negativa: SQLSTATE (e mensagem, se dada) E nenhum lead novo no banco inteiro.
CREATE FUNCTION pg_temp.neg(_uid uuid, _tel text, _funil text, _imovel text, _st text, _papel text DEFAULT 'authenticated',
                            _msg text DEFAULT NULL, _resp uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql AS $c$
DECLARE n0 bigint := (SELECT count(*) FROM public.leads); x record;
BEGIN
  x := pg_temp.cria(_uid, _tel, _funil, _imovel, _resp, NULL, 9, _papel);
  RETURN x.st = _st AND (_msg IS NULL OR x.msg = _msg) AND (SELECT count(*) FROM public.leads) = n0;
END $c$;
CREATE FUNCTION pg_temp.vis(_uid uuid, _ids uuid[]) RETURNS bigint LANGUAGE plpgsql AS $c$
DECLARE n bigint;
BEGIN
  PERFORM pg_temp.como(_uid);
  SET LOCAL ROLE authenticated;
  n := (SELECT count(*) FROM public.leads WHERE id = ANY(_ids));
  RESET ROLE;
  RETURN n;
END $c$;

UPDATE public.lead_config SET ia_ativa = true WHERE organization_id = pg_temp.v('A');

-- ===== I01–I07: gravação por papel e funil (texto com espaços nas pontas -> gravado aparado) =====
-- Devolução 1: CADA chamada também prova sem_prazo = true, aceito, 0 avisos novos (tabela inteira) e rodízio igual
-- (foto antes/depois da própria chamada), nos 3 funis e nos 3 papéis. Cadastro próprio não avisa ninguém nem roda fila.
CREATE FUNCTION pg_temp.proprio(_uid uuid, _tel text, _funil text, _imovel text, _esperado text) RETURNS boolean
LANGUAGE plpgsql AS $c$
DECLARE x record; l public.leads; nt0 bigint; rod0 uuid; nt1 bigint; rod1 uuid;
BEGIN
  nt0 := (SELECT count(*) FROM public.notifications);
  rod0 := (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A'));
  x := pg_temp.cria(_uid, _tel, _funil, _imovel);
  nt1 := (SELECT count(*) FROM public.notifications);
  rod1 := (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A'));
  SELECT * INTO l FROM public.leads WHERE id = x.id;
  RETURN x.st = 'ok' AND l.imovel_interesse = _esperado AND l.funil = _funil AND l.etapa = 'novo'
     AND l.responsavel_id = _uid AND l.sem_prazo AND l.aceito_em IS NOT NULL AND l.tentativas_aceite = 1
     AND l.no_banco_desde IS NULL
     AND nt1 = nt0 AND rod1 IS NOT DISTINCT FROM rod0;
END $c$;

DO $$
DECLARE c record; n int;
BEGIN
  FOR c IN SELECT * FROM (VALUES (1, 'venda', '01'), (2, 'captacao', '02'), (3, 'locacao', '03')) v(n, f, s) LOOP
    PERFORM pg_temp.ok(pg_temp.proprio(pg_temp.v('GA'), '159000681' || c.s, c.f,
                                       '  Imovel Ficticio ' || c.f || ' cod 1' || c.s || '  ',
                                       'Imovel Ficticio ' || c.f || ' cod 1' || c.s),
      'I0' || c.n || ' gestor grava imovel de interesse aparado em ' || c.f
        || ': funil ' || c.f || ', etapa novo, fica com o gestor, sem prazo, 0 avisos, rodizio igual');
  END LOOP;
  FOR c IN SELECT * FROM (VALUES (4, 'venda', '04'), (5, 'captacao', '05'), (6, 'locacao', '06')) v(n, f, s) LOOP
    PERFORM pg_temp.ok(pg_temp.proprio(pg_temp.v('C1'), '159000681' || c.s, c.f,
                                       E'\tRua Ficticia ' || c.s || ', 100 ', E'\tRua Ficticia ' || c.s || ', 100'),
      'I0' || c.n || ' corretor grava imovel de interesse aparado em ' || c.f
        || ': funil ' || c.f || ', etapa novo, responsavel = ele, sem prazo, 0 avisos, rodizio igual');
  END LOOP;
  n := 0;
  FOR c IN SELECT * FROM (VALUES ('venda', '071'), ('captacao', '072'), ('locacao', '073')) v(f, s) LOOP
    IF pg_temp.proprio(pg_temp.v('TL'), '15900068' || c.s, c.f, ' Cod TL ' || c.s || ' ', 'Cod TL ' || c.s) THEN
      n := n + 1;
    END IF;
  END LOOP;
  PERFORM pg_temp.ok(n = 3,
    'I07 team leader grava imovel de interesse aparado em venda, captacao e locacao, sem prazo, 0 avisos, rodizio igual (3/3)');
END $$;

-- ===== I08–I13: vazio, chamadas antigas e fronteira de 300 =====
DO $$
DECLARE a record; b record; t300 text := repeat('x', 300);
BEGIN
  a := pg_temp.cria(pg_temp.v('GA'), '15900068108', 'venda', '');
  b := pg_temp.cria(pg_temp.v('C1'), '15900068208', 'captacao', '');
  PERFORM pg_temp.ok(a.st = 'ok' AND b.st = 'ok' AND pg_temp.imo(a.id) IS NULL AND pg_temp.imo(b.id) IS NULL,
    'I08 texto vazio -> NULL (gestor e corretor)');
  a := pg_temp.cria(pg_temp.v('GA'), '15900068109', 'locacao', '    ');
  b := pg_temp.cria(pg_temp.v('C1'), '15900068209', 'venda', '   ');
  PERFORM pg_temp.ok(a.st = 'ok' AND b.st = 'ok' AND pg_temp.imo(a.id) IS NULL AND pg_temp.imo(b.id) IS NULL,
    'I09 so espacos -> NULL (gestor e corretor)');
  a := pg_temp.cria(pg_temp.v('GA'), '15900068110', 'venda', NULL);
  b := pg_temp.cria(pg_temp.v('C1'), '15900068210', 'locacao', NULL);
  PERFORM pg_temp.ok(a.st = 'ok' AND b.st = 'ok' AND pg_temp.imo(a.id) IS NULL AND pg_temp.imo(b.id) IS NULL,
    'I10 _imovel_interesse NULL explicito -> NULL (gestor e corretor)');
  a := pg_temp.cria(pg_temp.v('GA'), '15900068111', 'captacao', NULL, NULL, NULL, 8);
  b := pg_temp.cria(pg_temp.v('C1'), '15900068211', 'locacao', NULL, NULL, NULL, 8);
  PERFORM pg_temp.ok(a.st = 'ok' AND b.st = 'ok' AND pg_temp.imo(a.id) IS NULL AND pg_temp.imo(b.id) IS NULL
    AND (SELECT funil FROM public.leads WHERE id = a.id) = 'captacao'
    AND (SELECT funil FROM public.leads WHERE id = b.id) = 'locacao',
    'I11 chamada antiga de 8 argumentos sem _imovel_interesse -> NULL e funil certo (gestor e corretor)');
  a := pg_temp.cria(pg_temp.v('GA'), '15900068112', NULL, NULL, NULL, NULL, 7);
  b := pg_temp.cria(pg_temp.v('C1'), '15900068212', NULL, NULL, NULL, NULL, 7);
  PERFORM pg_temp.ok(a.st = 'ok' AND b.st = 'ok' AND pg_temp.imo(a.id) IS NULL AND pg_temp.imo(b.id) IS NULL
    AND (SELECT funil FROM public.leads WHERE id = a.id) = 'venda'
    AND (SELECT funil FROM public.leads WHERE id = b.id) = 'venda',
    'I12 chamada antiga de 7 argumentos -> NULL e venda (gestor e corretor)');
  a := pg_temp.cria(pg_temp.v('GA'), '15900068113', 'venda', t300);
  b := pg_temp.cria(pg_temp.v('C1'), '15900068213', 'captacao', '   ' || t300 || '   ');
  PERFORM pg_temp.ok(a.st = 'ok' AND b.st = 'ok' AND pg_temp.imo(a.id) = t300 AND pg_temp.imo(b.id) = t300,
    'I13 exatamente 300 caracteres e 300 com espacos nas pontas -> aceito e gravado aparado (gestor e corretor)');
END $$;

-- ===== I14–I19: negativos (erro certo E nenhum lead novo) =====
DO $$
DECLARE t301 text := repeat('y', 301); m text := 'Imovel de interesse muito longo'; n0 bigint;
BEGIN
  PERFORM pg_temp.ok(pg_temp.neg(pg_temp.v('GA'), '15900068141', 'venda', t301, '22023', 'authenticated', m)
    AND pg_temp.neg(pg_temp.v('GA'), '15900068142', 'captacao', t301, '22023', 'authenticated', m)
    AND pg_temp.neg(pg_temp.v('GA'), '15900068143', 'locacao', ' ' || t301 || ' ', '22023', 'authenticated', m),
    'I14 gestor com 301 caracteres -> 22023 Imovel de interesse muito longo e 0 leads novos (3 funis)');
  PERFORM pg_temp.ok(pg_temp.neg(pg_temp.v('C1'), '15900068151', 'venda', t301, '22023', 'authenticated', m)
    AND pg_temp.neg(pg_temp.v('C1'), '15900068152', 'locacao', t301, '22023', 'authenticated', m)
    AND pg_temp.neg(pg_temp.v('TL'), '15900068153', 'captacao', t301, '22023', 'authenticated', m),
    'I15 corretor e team leader com 301 caracteres -> 22023 Imovel de interesse muito longo e 0 leads novos (cada chamada)');
  n0 := (SELECT count(*) FROM public.notifications);
  PERFORM pg_temp.ok(pg_temp.neg(pg_temp.v('GA'), '15900068161', 'venda', t301, '22023', 'authenticated', m, pg_temp.v('C2'))
    AND (SELECT count(*) FROM public.notifications) = n0,
    'I16 gestor com 301 caracteres e responsavel escolhido -> 22023, 0 leads, 0 avisos');
  PERFORM pg_temp.ok(pg_temp.neg(pg_temp.v('FI'), '15900068171', 'venda', 'Imovel Ficticio', '42501')
    AND pg_temp.neg(pg_temp.v('FI'), '15900068172', 'locacao', t301, '42501'),
    'I17 financeiro com texto valido e com 301 -> 42501 e 0 leads (portao de papel antes do tamanho)');
  PERFORM pg_temp.ok(pg_temp.neg(NULL, '15900068181', 'venda', 'Imovel Ficticio', '42501', 'anon')
    AND pg_temp.neg(NULL, '15900068182', 'venda', t301, '42501', 'anon')
    AND pg_temp.neg(NULL, '15900068183', 'captacao', 'Imovel Ficticio', '42501')
    AND pg_temp.neg(NULL, '15900068184', 'locacao', t301, '42501'),
    'I18 sem login (anon e authenticated sem sub) com texto valido e com 301 -> 42501 e 0 leads (cada chamada)');
  PERFORM pg_temp.ok(pg_temp.neg(pg_temp.v('C1'), '15900068191', 'venda', 'Imovel Ficticio', '42501', 'authenticated',
                                 NULL, pg_temp.v('C2')),
    'I19 corretor com responsavel de outro e texto -> 42501 e 0 leads');
END $$;

-- ===== I20–I23: efeitos iguais a hoje com o texto =====
DO $$
DECLARE x record; l public.leads; n0 bigint; rod uuid;
BEGIN
  rod := (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A'));
  x := pg_temp.cria(pg_temp.v('GA'), '15900068120', 'venda', 'Cod Ficticio 20', NULL, pg_temp.v('CP'));
  SELECT * INTO l FROM public.leads WHERE id = x.id;
  PERFORM pg_temp.ok(x.st = 'ok' AND l.capture_id = pg_temp.v('CP') AND l.captador_id = pg_temp.v('C2')
    AND l.imovel_interesse = 'Cod Ficticio 20' AND l.responsavel_id = pg_temp.v('GA') AND l.sem_prazo
    AND (SELECT count(*) FROM public.lead_eventos WHERE lead_id = x.id AND tipo = 'vinculo') = 1,
    'I20 gestor com _capture_id e texto: vinculo com a captacao gravado, captador certo, texto gravado, fica com o gestor');
  x := pg_temp.cria(pg_temp.v('C1'), '15900068121', 'captacao', 'Cod Ficticio 21', NULL, pg_temp.v('CP'));
  SELECT * INTO l FROM public.leads WHERE id = x.id;
  PERFORM pg_temp.ok(x.st = 'ok' AND l.capture_id IS NULL AND l.imovel_interesse = 'Cod Ficticio 21'
    AND l.responsavel_id = pg_temp.v('C1'),
    'I21 corretor com _capture_id e texto: captacao ignorada como antes, texto gravado');
  n0 := (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.v('C2'));
  x := pg_temp.cria(pg_temp.v('GA'), '15900068122', 'locacao', 'Cod Ficticio 22', pg_temp.v('C2'));
  SELECT * INTO l FROM public.leads WHERE id = x.id;
  PERFORM pg_temp.ok(x.st = 'ok' AND l.responsavel_id = pg_temp.v('C2') AND l.aceito_em IS NULL AND NOT l.sem_prazo
    AND l.tentativas_aceite = 1 AND l.imovel_interesse = 'Cod Ficticio 22' AND l.funil = 'locacao'
    AND (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.v('C2')) = n0 + 1,
    'I22 gestor com responsavel escolhido e texto: prazo de aceite, 1 aviso ao escolhido, texto gravado');
  PERFORM pg_temp.ok(
    (SELECT ia_ativa FROM public.lead_config WHERE organization_id = pg_temp.v('A'))
    AND (SELECT count(*) FROM public.leads q WHERE q.organization_id = pg_temp.v('A') AND q.nome = 'Cliente Ficticio Imovel'
          AND q.imovel_interesse IS NOT NULL) >= 12
    AND NOT EXISTS (SELECT 1 FROM public.leads q WHERE q.organization_id = pg_temp.v('A') AND q.nome = 'Cliente Ficticio Imovel'
                     AND (pg_temp.ia(q.id) > 0 OR q.responsavel_id IS NULL OR q.no_banco_desde IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM public.lead_eventos e JOIN public.leads q ON q.id = e.lead_id
                     WHERE q.organization_id = pg_temp.v('A') AND q.nome = 'Cliente Ficticio Imovel'
                       AND (e.tipo NOT IN ('criado', 'atribuido', 'vinculo')
                            OR (e.tipo = 'atribuido' AND e.nota NOT IN ('escolhido pelo gestor', 'cadastrado pelo próprio corretor',
                                                                         'Cadastrado manualmente — fica com quem cadastrou'))))
    AND (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A')) IS NOT DISTINCT FROM rod
    AND current_setting('app.lead_sem_ia', true) = '',
    'I23 com texto: sem IA, sem rodizio, sem banco, sem lead sem dono e sem eventos fora do normal (todos os leads da suite)');
END $$;

-- ===== I24: outra imobiliária =====
DO $$
DECLARE x record; l public.leads; f text; idsa uuid[]; idsb uuid[] := '{}'; n int := 0; quem text; tel int := 0; na bigint;
BEGIN
  idsa := ARRAY(SELECT id FROM public.leads WHERE organization_id = pg_temp.v('A') AND nome = 'Cliente Ficticio Imovel'
                  AND imovel_interesse IS NOT NULL);
  FOREACH quem IN ARRAY ARRAY['GB', 'CB'] LOOP
    FOREACH f IN ARRAY ARRAY['venda', 'captacao', 'locacao'] LOOP
      tel := tel + 1;
      na := (SELECT count(*) FROM public.leads WHERE organization_id = pg_temp.v('A'));
      x := pg_temp.cria(pg_temp.v(quem), '1590006824' || tel, f, ' Imovel Ficticio B ' || tel);
      SELECT * INTO l FROM public.leads WHERE id = x.id;
      IF x.st = 'ok' AND l.organization_id = pg_temp.v('B') AND l.funil = f AND l.imovel_interesse = 'Imovel Ficticio B ' || tel
         AND l.responsavel_id = pg_temp.v(quem)
         AND (SELECT count(*) FROM public.leads WHERE organization_id = pg_temp.v('A')) = na THEN
        n := n + 1; idsb := idsb || x.id;
      END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.ok(n = 6 AND cardinality(idsa) > 0
    AND pg_temp.vis(pg_temp.v('BA'), idsb) = 6 AND pg_temp.vis(pg_temp.v('BA'), idsa) = 0
    AND pg_temp.vis(pg_temp.v('CB'), idsb[4:6]) = 3 AND pg_temp.vis(pg_temp.v('CB'), idsa) = 0
    AND pg_temp.vis(pg_temp.v('AA'), idsa) = cardinality(idsa) AND pg_temp.vis(pg_temp.v('AA'), idsb) = 0
    AND pg_temp.vis(pg_temp.v('C1'), idsb) = 0,
    'I24 outra imobiliaria: gestor e corretor da B gravam o texto so na B; A nao ve B e B nao ve A (controle positivo)');
END $$;

-- ===== I25–I28: estrutura, ACL, rollback e diff =====
SELECT pg_temp.ok(
  NOT has_function_privilege('anon', 'public.lead_criar(text,text,text,text,text,uuid,uuid,text,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.lead_criar(text,text,text,text,text,uuid,uuid,text,text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.lead_criar(text,text,text,text,text,uuid,uuid,text,text)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   WHERE p.oid = 'public.lead_criar(text,text,text,text,text,uuid,uuid,text,text)'::regprocedure AND a.grantee = 0)
  AND pg_temp.acl('public.lead_criar(text,text,text,text,text,uuid,uuid,text,text)'::regprocedure)
      = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:acl'),
  'I25 anon sem EXECUTE na assinatura de 9; authenticated e service_role tem; PUBLIC nao');
SELECT pg_temp.ok((SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'lead_criar') = 1
  AND to_regprocedure('public.lead_criar(text,text,text,text,text,uuid,uuid,text)') IS NULL
  AND pg_get_function_identity_arguments(p.oid) LIKE '%, _funil text, _imovel_interesse text'
  AND p.prosecdef AND p.proconfig::text = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:cfg'),
  'I26 exatamente 1 lead_criar (9 argumentos, _imovel_interesse por ultimo), SECURITY DEFINER e search_path iguais')
  FROM pg_proc p WHERE p.oid = 'public.lead_criar(text,text,text,text,text,uuid,uuid,text,text)'::regprocedure;
SELECT pg_temp.ok(
  (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:args') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:args')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:md5') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:md5')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:acl') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:acl')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:cfg') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:cfg')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:secdef') = 'true'
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'vizinhos') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'vizinhos')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'coluna') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'coluna')
  AND (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:args') LIKE '%, _funil text'
  AND (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:args') NOT LIKE '%_imovel_interesse%'
  AND pg_get_function_identity_arguments('public.lead_criar'::regproc) LIKE '%, _imovel_interesse text',
  'I27 rollback: so a assinatura de 8, md5 = corpo de 20270422120000, ACL igual; migration de novo -> 9');
SELECT pg_temp.ok(pg_temp.vizinhos() = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'vizinhos')
  AND pg_temp.coluna() = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'coluna')
  AND pg_temp.leads_existentes() = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'leads')
  AND pg_temp.imo(pg_temp.v('X2')) = 'Imovel Ficticio de integracao X2',
  'I28 lead_inserir, IA, distribuir, RLS, gatilhos e coluna imovel_interesse iguais; leads existentes intactos');

-- ===== I29: texto literal =====
DO $$
DECLARE x record; t text := 'https://exemplo.test/imovel?id=1&x=2 "Casa" d''Ávila ; DROP -- ção';
BEGIN
  x := pg_temp.cria(pg_temp.v('C1'), '15900068129', 'venda', t);
  PERFORM pg_temp.ok(x.st = 'ok' AND pg_temp.imo(x.id) = t,
    'I29 texto com link, aspas e acento e gravado literal (sem interpretar)');
END $$;

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
