-- Suíte lead_criar_funil (t_d0b4389b, SPEC t_6845499e §9.1 + ADENDO de Denis 12/12). Rode SÓ pelo kit:
--   PSQL="docker exec -i <pg> psql -U supabase_admin -d postgres" bash runner-sql.sh \
--     supabase/tests/lead_criar_funil.sql 37 supabase/tests/lead_criar_funil.catalogo.txt \
--     supabase/tests/lead_criar_funil.base.sql supabase/migrations/20270422120000_lead_criar_funil.sql \
--     docs/sql/rollback/20270422120000_lead_criar_funil.rollback.sql supabase/tests/lead_criar_funil.foto_rollback.sql \
--     supabase/migrations/20270422120000_lead_criar_funil.sql
-- TOTAL = 37 = 9 positivos de criação/padrão (T01–T09) + 7 negativos de funil/papel/login (T10–T16)
--   + 1 ACL (T17) + 2 outra imobiliária (T18–T19) + 2 estruturais (T20–T21) + 4 efeitos (T22–T25) + 1 rollback (T26)
--   + 11 do adendo de Denis (A01–A11: quem cadastrou fica com o lead, sem rodízio, sem IA, erro sem dono, diff).
-- Só rótulo, ok/FALHA e contagens. Nenhum nome/telefone/e-mail é impresso. A IA da imobiliária A fica LIGADA, para
-- que "0 conversa" prove a marca app.lead_sem_ia (com a IA desligada o teste passaria à toa).

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text) TO authenticated;

-- Chama lead_criar COMO a pessoa (claims do PostgREST + papel). _sem_funil = chamada antiga de 7 argumentos.
-- _uid NULL = sem sessão. Devolve id ou SQLSTATE; nunca a mensagem para a saída (só comparada aqui dentro).
CREATE FUNCTION pg_temp.cria(_uid uuid, _tel text, _funil text DEFAULT 'venda', _resp uuid DEFAULT NULL,
                             _cap uuid DEFAULT NULL, _sem_funil boolean DEFAULT false, _papel text DEFAULT 'authenticated',
                             OUT id uuid, OUT st text, OUT msg text)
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
    IF _sem_funil THEN
      id := public.lead_criar('Cliente Ficticio Funil', _tel, NULL, 'manual', 'mensagem ficticia', _cap, _resp);
    ELSE
      id := public.lead_criar('Cliente Ficticio Funil', _tel, NULL, 'manual', 'mensagem ficticia', _cap, _resp, _funil);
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
CREATE FUNCTION pg_temp.ev(_l uuid, _tipo text) RETURNS bigint LANGUAGE sql AS
  $c$ SELECT count(*) FROM public.lead_eventos WHERE lead_id = _l AND tipo = _tipo $c$;
CREATE FUNCTION pg_temp.v(_k text) RETURNS uuid LANGUAGE sql AS $c$ SELECT v FROM _ids WHERE k = _k $c$;

UPDATE public.lead_config SET ia_ativa = true WHERE organization_id = pg_temp.v('A');

-- ===== T01–T09: criação e padrão =====
DO $$
DECLARE r record; l public.leads; c record; n0 bigint;
BEGIN
  FOR c IN SELECT * FROM (VALUES (1, 'venda', '01'), (2, 'captacao', '02'), (3, 'locacao', '03')) v(n, f, s) LOOP
    r := pg_temp.cria(pg_temp.v('GA'), '159000671' || c.s, c.f);
    SELECT * INTO l FROM public.leads WHERE id = r.id;
    PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = c.f AND l.etapa = 'novo' AND l.organization_id = pg_temp.v('A'),
      'T0' || c.n || ' gestor cria ' || c.f || ': funil ' || c.f || ' e etapa novo');
  END LOOP;
  FOR c IN SELECT * FROM (VALUES (4, 'venda', '04'), (5, 'captacao', '05'), (6, 'locacao', '06')) v(n, f, s) LOOP
    r := pg_temp.cria(pg_temp.v('C1'), '159000671' || c.s, c.f);
    SELECT * INTO l FROM public.leads WHERE id = r.id;
    PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = c.f AND l.etapa = 'novo' AND l.responsavel_id = pg_temp.v('C1'),
      'T0' || c.n || ' corretor cria ' || c.f || ': funil ' || c.f || ', etapa novo, responsavel = ele');
  END LOOP;
  r := pg_temp.cria(pg_temp.v('TL'), '15900067107', 'locacao');
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = 'locacao' AND l.etapa = 'novo' AND l.responsavel_id = pg_temp.v('TL'),
    'T07 team leader cria locacao: funil locacao, etapa novo');
  r := pg_temp.cria(pg_temp.v('GA'), '15900067108', NULL, NULL, NULL, true);
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = 'venda' AND l.etapa = 'novo',
    'T08 gestor sem _funil (chamada antiga de 7 argumentos) -> venda');
  r := pg_temp.cria(pg_temp.v('C1'), '15900067109', NULL, NULL, NULL, true);
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = 'venda' AND l.responsavel_id = pg_temp.v('C1'),
    'T09 corretor sem _funil (chamada antiga) -> venda');
END $$;

-- ===== T10–T16: negativos (erro E nada criado) =====
DO $$
DECLARE r record; n0 bigint;
BEGIN
  n0 := (SELECT count(*) FROM public.leads);
  r := pg_temp.cria(pg_temp.v('GA'), '15900067110', NULL);
  PERFORM pg_temp.ok(r.st = '22023' AND r.msg = 'Funil invalido' AND (SELECT count(*) FROM public.leads) = n0,
    'T10 _funil NULL -> 22023 Funil invalido e 0 leads novos');
  r := pg_temp.cria(pg_temp.v('GA'), '15900067111', 'aluguel');
  PERFORM pg_temp.ok(r.st = '22023' AND r.msg = 'Funil invalido' AND (SELECT count(*) FROM public.leads) = n0,
    'T11 gestor com _funil invalido -> 22023 e 0 leads novos');
  r := pg_temp.cria(pg_temp.v('C1'), '15900067112', 'Venda');
  PERFORM pg_temp.ok(r.st = '22023' AND r.msg = 'Funil invalido' AND (SELECT count(*) FROM public.leads) = n0,
    'T12 corretor com _funil invalido -> 22023 e 0 leads novos');
  r := pg_temp.cria(pg_temp.v('C1'), '15900067113', 'locacao', pg_temp.v('C2'));
  PERFORM pg_temp.ok(r.st = '42501' AND (SELECT count(*) FROM public.leads) = n0,
    'T13 corretor com _responsavel_id de outro e funil valido -> 42501 e 0 leads');
  r := pg_temp.cria(pg_temp.v('FI'), '15900067114', 'locacao');
  PERFORM pg_temp.ok(r.st = '42501' AND (SELECT count(*) FROM public.leads) = n0,
    'T14 papel sem permissao (financeiro) com locacao -> 42501 e 0 leads');
  r := pg_temp.cria(pg_temp.v('FI'), '15900067114', 'invalido');
  PERFORM pg_temp.ok(
    NOT has_function_privilege('anon', 'public.lead_criar(text,text,text,text,text,uuid,uuid,text)', 'EXECUTE')
    AND r.st = '42501' AND (SELECT count(*) FROM public.leads) = n0,
    'T15 anon sem EXECUTE na assinatura de 8 argumentos (e portao de papel antes do funil)');
  r := pg_temp.cria(NULL, '15900067116', 'venda', NULL, NULL, false, 'anon');
  PERFORM pg_temp.ok(r.st = '42501' AND (SELECT count(*) FROM public.leads) = n0
    AND (pg_temp.cria(NULL, '15900067116', 'venda')).st = '42501' AND (SELECT count(*) FROM public.leads) = n0,
    'T16 sem login (anon e authenticated sem sub) -> 42501 e 0 leads');
END $$;

SELECT pg_temp.ok(
  has_function_privilege('authenticated', 'public.lead_criar(text,text,text,text,text,uuid,uuid,text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.lead_criar(text,text,text,text,text,uuid,uuid,text)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   WHERE p.oid = 'public.lead_criar(text,text,text,text,text,uuid,uuid,text)'::regprocedure AND a.grantee = 0),
  'T17 authenticated e service_role tem EXECUTE; PUBLIC nao');

-- ===== T18–T19: outra imobiliária =====
DO $$
DECLARE r record; na bigint; vis_ga bigint; vis_c1 bigint;
BEGIN
  na := (SELECT count(*) FROM public.leads WHERE organization_id = pg_temp.v('A'));
  r := pg_temp.cria(pg_temp.v('BA'), '15900067118', 'locacao');
  PERFORM pg_temp.como(pg_temp.v('GA')); SET LOCAL ROLE authenticated;
  vis_ga := (SELECT count(*) FROM public.leads WHERE id = r.id);
  RESET ROLE;
  PERFORM pg_temp.como(pg_temp.v('C1')); SET LOCAL ROLE authenticated;
  vis_c1 := (SELECT count(*) FROM public.leads WHERE id = r.id);
  RESET ROLE;
  PERFORM pg_temp.ok(r.st = 'ok' AND (SELECT organization_id = pg_temp.v('B') AND funil = 'locacao' FROM public.leads WHERE id = r.id)
    AND vis_ga = 0 AND vis_c1 = 0 AND (SELECT count(*) FROM public.leads WHERE organization_id = pg_temp.v('A')) = na,
    'T18 gestor da org B cria locacao: lead so na B; gestor e corretor da A nao o veem; nada novo na A');
  r := pg_temp.cria(pg_temp.v('CB'), '15900067119', 'captacao');
  PERFORM pg_temp.como(pg_temp.v('GA')); SET LOCAL ROLE authenticated;
  vis_ga := (SELECT count(*) FROM public.leads WHERE id = r.id);
  RESET ROLE;
  PERFORM pg_temp.ok(r.st = 'ok' AND (SELECT organization_id = pg_temp.v('B') AND funil = 'captacao'
                                             AND responsavel_id = pg_temp.v('CB') FROM public.leads WHERE id = r.id)
    AND vis_ga = 0 AND (SELECT count(*) FROM public.leads WHERE organization_id = pg_temp.v('A')) = na,
    'T19 corretor da org B cria captacao: so na B; contagem da A inalterada');
END $$;

-- ===== T20–T21: estrutura =====
SELECT pg_temp.ok((SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'lead_criar') = 1
  AND to_regprocedure('public.lead_criar(text,text,text,text,text,uuid,uuid)') IS NULL,
  'T20 exatamente 1 lead_criar em pg_proc (sem sobrecarga)');
SELECT pg_temp.ok(p.prosecdef AND p.proconfig::text = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:cfg')
  AND (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:secdef') = 'true',
  'T21 SECURITY DEFINER e search_path vazio iguais aos de antes')
  FROM pg_proc p WHERE p.oid = 'public.lead_criar(text,text,text,text,text,uuid,uuid,text)'::regprocedure;

-- ===== T22–T25: efeitos =====
DO $$
DECLARE r record; l public.leads; n0 bigint; rod uuid;
BEGIN
  -- T22 (adendo 4: gestor com responsável = como hoje, com prazo de aceite e aviso).
  n0 := (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.v('C2'));
  r := pg_temp.cria(pg_temp.v('GA'), '15900067122', 'locacao', pg_temp.v('C2'));
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = 'locacao' AND l.responsavel_id = pg_temp.v('C2') AND l.aceito_em IS NULL
    AND NOT l.sem_prazo AND l.tentativas_aceite = 1
    AND (SELECT count(*) FROM public.notifications WHERE user_id = pg_temp.v('C2')) = n0 + 1
    AND pg_temp.ev(r.id, 'funil') = 0
    AND (SELECT count(*) FROM public.lead_eventos WHERE lead_id = r.id AND tipo = 'atribuido' AND nota = 'escolhido pelo gestor') = 1,
    'T22 gestor, locacao, com responsavel: funil locacao, prazo de aceite, 1 aviso ao escolhido, 0 eventos funil');
  -- T23 (substitui "distribuição automática"; adendo 1): gestor sem responsável fica com ele, sem rodízio.
  rod := (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A'));
  n0 := (SELECT count(*) FROM public.notifications);
  r := pg_temp.cria(pg_temp.v('GA'), '15900067123', 'captacao');
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = 'captacao' AND l.responsavel_id = pg_temp.v('GA') AND l.aceito_em IS NOT NULL
    AND l.atribuido_em IS NOT NULL AND l.sem_prazo AND l.no_banco_desde IS NULL AND l.distribuir_apos IS NULL
    AND (SELECT count(*) FROM public.notifications) = n0 AND pg_temp.ev(r.id, 'funil') = 0
    AND (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A')) IS NOT DISTINCT FROM rod
    AND (SELECT string_agg(tipo || ':' || coalesce(nota, ''), ',' ORDER BY tipo) FROM public.lead_eventos WHERE lead_id = r.id)
        = 'atribuido:Cadastrado manualmente — fica com quem cadastrou,criado:',
    'T23 gestor, captacao, sem responsavel: fica com o gestor, aceito, sem prazo, sem rodizio nem aviso, 0 eventos funil');
  -- T24
  n0 := (SELECT count(*) FROM public.notifications);
  r := pg_temp.cria(pg_temp.v('C1'), '15900067124', 'locacao');
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.funil = 'locacao' AND l.sem_prazo AND pg_temp.ia(r.id) = 0
    AND (SELECT count(*) FROM public.notifications) = n0 AND pg_temp.ev(r.id, 'funil') = 0,
    'T24 corretor, locacao: sem conversa/mensagem da IA, sem_prazo, 0 aviso, 0 eventos funil');
  -- T25 (substitui "venda do gestor igual a antes"; adendo 3): com imóvel, não vai ao captador.
  r := pg_temp.cria(pg_temp.v('GA'), '15900067125', 'venda', NULL, pg_temp.v('CP'));
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.responsavel_id = pg_temp.v('GA') AND l.capture_id = pg_temp.v('CP')
    AND l.captador_id = pg_temp.v('C2') AND pg_temp.ev(r.id, 'vinculo') = 1 AND l.sem_prazo AND l.aceito_em IS NOT NULL,
    'T25 gestor com imovel de interesse e sem responsavel: fica com o gestor (nao com o captador); vinculo gravado');
END $$;

-- ===== T26: rollback ensaiado (fotografia tirada entre o rollback e a 2ª aplicação da migration) =====
SELECT pg_temp.ok(
  (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:args') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:args')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:md5') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:md5')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:acl') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:acl')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:cfg') = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:cfg')
  AND (SELECT v FROM _foto WHERE fase = 'rollback' AND k = 'criar:secdef') = 'true'
  AND (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'criar:args') NOT LIKE '%_funil%'
  AND pg_get_function_identity_arguments('public.lead_criar'::regproc) LIKE '%, _funil text',
  'T26 rollback: so a assinatura de 7, md5 = corpo de 20270304, ACL igual; migration de novo -> 8');

-- ===== A01–A11: adendo de Denis 12/12 ("o lead sempre fica com quem cadastrou"; IA não manda mensagem) =====
DO $$
DECLARE r record; l public.leads; n0 bigint; rod uuid; nl bigint;
BEGIN
  rod := (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A'));
  -- A01: corretor com _responsavel_id = ele mesmo.
  r := pg_temp.cria(pg_temp.v('C1'), '15900067201', 'captacao', pg_temp.v('C1'));
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.responsavel_id = pg_temp.v('C1') AND l.sem_prazo AND l.aceito_em IS NOT NULL
    AND pg_temp.ia(r.id) = 0,
    'A01 corretor com _responsavel_id = ele mesmo: fica com ele, aceito, sem prazo, sem IA');
  -- A02/A03: team leader sem e com responsável (ele mesmo).
  r := pg_temp.cria(pg_temp.v('TL'), '15900067202', 'venda');
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.responsavel_id = pg_temp.v('TL') AND l.sem_prazo AND l.aceito_em IS NOT NULL
    AND pg_temp.ia(r.id) = 0 AND pg_temp.ev(r.id, 'atribuido') = 1,
    'A02 team leader sem responsavel: fica com ele, aceito, sem prazo, sem IA');
  r := pg_temp.cria(pg_temp.v('TL'), '15900067203', 'locacao', pg_temp.v('TL'));
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.responsavel_id = pg_temp.v('TL') AND l.sem_prazo AND pg_temp.ia(r.id) = 0,
    'A03 team leader com _responsavel_id = ele mesmo: fica com ele, sem IA');
  -- A04: admin sem responsável.
  n0 := (SELECT count(*) FROM public.notifications);
  r := pg_temp.cria(pg_temp.v('AA'), '15900067204', 'locacao');
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.responsavel_id = pg_temp.v('AA') AND l.sem_prazo AND l.aceito_em IS NOT NULL
    AND (SELECT count(*) FROM public.notifications) = n0 AND pg_temp.ia(r.id) = 0,
    'A04 admin sem responsavel: fica com o admin, aceito, sem prazo, 0 aviso, sem IA');
  -- A05: ninguém do rodízio recebeu nada em nenhum dos cadastros sem responsável (ponteiro intacto, 0 'distribuido').
  PERFORM pg_temp.ok(
    (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = pg_temp.v('A')) IS NOT DISTINCT FROM rod
    AND NOT EXISTS (SELECT 1 FROM public.lead_eventos e JOIN public.leads x ON x.id = e.lead_id
                     WHERE x.organization_id = pg_temp.v('A') AND x.nome = 'Cliente Ficticio Funil'
                       AND (e.tipo NOT IN ('criado', 'atribuido', 'vinculo')
                            OR (e.tipo = 'atribuido' AND e.nota NOT IN ('escolhido pelo gestor', 'cadastrado pelo próprio corretor',
                                                                         'Cadastrado manualmente — fica com quem cadastrou'))))
    AND NOT EXISTS (SELECT 1 FROM public.leads x WHERE x.organization_id = pg_temp.v('A') AND x.nome = 'Cliente Ficticio Funil'
                     AND (x.responsavel_id IS NULL OR x.no_banco_desde IS NOT NULL)),
    'A05 nenhum lead manual passou por lead_distribuir: ponteiro do rodizio intacto, sem banco, sem lead sem dono');
  -- A06: IA ligada + gestor (com e sem responsável): 0 conversa/mensagem/evento ia em TODOS os leads manuais da A.
  PERFORM pg_temp.ok((SELECT ia_ativa FROM public.lead_config WHERE organization_id = pg_temp.v('A'))
    AND (SELECT count(*) FROM public.leads x WHERE x.organization_id = pg_temp.v('A') AND x.nome = 'Cliente Ficticio Funil') >= 15
    AND NOT EXISTS (SELECT 1 FROM public.leads x WHERE x.organization_id = pg_temp.v('A') AND x.nome = 'Cliente Ficticio Funil'
                     AND pg_temp.ia(x.id) > 0),
    'A06 IA ligada: nenhum lead manual (gestor, admin, corretor, TL; com e sem responsavel) tem conversa, mensagem ou evento ia');
  -- A07: a marca da transação volta a vazio depois do lead_criar (gestor e corretor).
  PERFORM set_config('app.lead_sem_ia', 'x', true);
  r := pg_temp.cria(pg_temp.v('GA'), '15900067207', 'venda');
  PERFORM pg_temp.ok(r.st = 'ok' AND current_setting('app.lead_sem_ia', true) = '',
    'A07 marca app.lead_sem_ia volta a vazio depois do lead_criar');
  -- A08: integração (lead_inserir direto, autor NULL) DEPOIS da migration e dos lead_criar: IA igual a antes.
  r.id := public.lead_inserir(pg_temp.v('A'), 'Cliente Ficticio Integracao', '15900067208', NULL, 'site',
                              NULL, NULL, NULL, false, NULL, NULL);
  PERFORM pg_temp.ok((SELECT count(*) FROM public.lead_conversas WHERE lead_id = r.id)::text || '/' ||
    (SELECT count(*) FROM public.lead_mensagens m JOIN public.lead_conversas c ON c.id = m.conversa_id WHERE c.lead_id = r.id)::text || '/' ||
    (SELECT count(*) FROM public.lead_eventos WHERE lead_id = r.id AND tipo = 'ia')::text
    = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'ia_integracao')
    AND (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'ia_integracao') = '1/1/1',
    'A08 lead de integracao (lead_inserir direto) continua entrando na IA igual a antes (1 conversa, 1 mensagem, 1 evento)');
  -- A09/A10: quem cadastrou não pode ser responsável (gestor de demonstração).
  nl := (SELECT count(*) FROM public.leads);
  r := pg_temp.cria(pg_temp.v('GD'), '15900067209', 'captacao');
  PERFORM pg_temp.ok(r.st = '22023' AND r.msg = 'Escolha o corretor responsavel' AND (SELECT count(*) FROM public.leads) = nl,
    'A09 gestor que nao pode ser responsavel e sem responsavel -> 22023 Escolha o corretor responsavel e 0 leads');
  r := pg_temp.cria(pg_temp.v('GD'), '15900067210', 'captacao', pg_temp.v('C1'));
  SELECT * INTO l FROM public.leads WHERE id = r.id;
  PERFORM pg_temp.ok(r.st = 'ok' AND l.responsavel_id = pg_temp.v('C1') AND l.funil = 'captacao' AND pg_temp.ia(r.id) = 0,
    'A10 o mesmo gestor escolhendo o responsavel: cria normalmente (controle positivo de A09)');
END $$;

-- A11: critério 6 revisto: nada além de lead_criar muda (funções vizinhas, RLS, gatilhos) e leads existentes intactos.
SELECT pg_temp.ok(pg_temp.vizinhos() = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'vizinhos')
  AND pg_temp.leads_existentes() = (SELECT v FROM _foto WHERE fase = 'antes' AND k = 'leads'),
  'A11 lead_inserir, IA, distribuir, notificar, crm_definir_funil, RLS e gatilhos iguais; leads existentes intactos');

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
