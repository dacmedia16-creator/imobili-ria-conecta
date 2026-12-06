-- Asserções da suíte run-captacao-ativa.sh (PR2b, t_c20f3723). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Pré-requisito: captacao_ativa_base.sql (fixture + helpers). Só contagens e chaves fictícias.
-- O runner roda este arquivo DUAS vezes: FASE=antes (corpos de produção de hoje) e FASE=depois (migration aplicada).
-- Na fase "antes", os testes de comportamento novo levam o prefixo "ANTES (esperado FALHAR)" e precisam falhar.
DO $$
DECLARE
  _fase text := current_setting('suite.fase');
  _px text := CASE WHEN current_setting('suite.fase') = 'antes' THEN 'ANTES (esperado FALHAR) ' ELSE '' END;
  A uuid := pg_temp.id('A'); h date := (SELECT d FROM _hoje);
  p jsonb; p2 jsonb; r jsonb; _f01 uuid := pg_temp.cap('A', 'F01_aprovada_no_prazo');
  _f07 uuid := pg_temp.cap('A', 'F07_vencida'); _f11 uuid := pg_temp.cap('A', 'F11_vendida_contrato_assinado');
  _ok boolean; _info text;
BEGIN
  DELETE FROM public.visita_visitas WHERE organization_id = A;

  -- ===================== Os 5 pontos dão a mesma contagem (= 11 fixtures ativas) =====================
  p := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || '5 pontos: estoque = mapa = visita = cartao Ativas = Em vigor (admin de A, 11 ativas)',
    pg_temp.cinco(p, 11), p::text);
  INSERT INTO _t (nome, ok, info) VALUES ('controle: cartao Ativas e Em vigor (regra do espelho TS sobre o que o navegador le) = 11',
    (p->>'cartao') = '11' AND (p->>'vigor') = '11', p::text);

  -- ===================== Vendida sai dos 5; venda cancelada devolve =====================
  PERFORM pg_temp.venda(_f01, 'contrato_assinado');
  p2 := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'vendida (F01 ganha venda assinada) sai dos 5 pontos: 11 -> 10',
    pg_temp.cinco(p2, 10), p2::text);
  PERFORM pg_temp.venda(_f01, 'cancelada');
  p := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'venda cancelada devolve a captacao aos 5 pontos: 10 -> 11',
    pg_temp.cinco(p2, 10) AND pg_temp.cinco(p, 11), p2::text || ' -> ' || p::text);
  PERFORM pg_temp.venda(_f01, 'aguardando_assinatura');
  p := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'venda em negociacao (nao assinada) nao tira: continua 11',
    pg_temp.cinco(p, 11), p::text);
  PERFORM pg_temp.venda(_f01, NULL);

  -- ===================== Vencida sai dos 5 =====================
  PERFORM pg_temp.assina(_f01, h - 181);  -- prazo 180: venceu ontem
  p2 := pg_temp.pontos('AA');
  PERFORM pg_temp.assina(_f01, h - 180);  -- vence hoje: ainda vale
  p := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'vencida (F01 signed_on + 180 < hoje SP) sai dos 5 pontos; no ultimo dia ainda conta',
    pg_temp.cinco(p2, 10) AND pg_temp.cinco(p, 11), p2::text || ' / ' || p::text);
  PERFORM pg_temp.assina(_f01, h - 66);

  -- ===================== Estoque só para admin (como hoje) =====================
  INSERT INTO _t (nome, ok, info) SELECT 'estoque: admin de A le (ok:1)', NOT (rr ? 'erro') AND jsonb_typeof(rr) = 'number', rr::text
    FROM (SELECT pg_temp.rpc('AA', 'SELECT public.metas_imobiliaria_estoque()->''exclusivas_ativas''') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'estoque: gestor recebe erro 42501 (como hoje)', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc('GA', 'SELECT public.metas_imobiliaria_estoque()') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'estoque: corretor recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc('CA', 'SELECT public.metas_imobiliaria_estoque()') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'estoque: so-Locacao recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc('LA', 'SELECT public.metas_imobiliaria_estoque()') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'estoque: anon nao executa', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc_anon('SELECT public.metas_imobiliaria_estoque()') rr) x;

  -- ===================== Mapa (regra atual de acesso) e cartão (RLS) =====================
  INSERT INTO _t (nome, ok, info) SELECT _px || 'mapa: corretor ve o mapa da org com a mesma contagem (11)', rr::text = '11', rr::text
    FROM (SELECT pg_temp.rpc('CA', 'SELECT to_jsonb(count(DISTINCT id)) FROM public.mapa_captacoes_v2()') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'mapa: so-Locacao recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc('LA', 'SELECT count(*) FROM public.mapa_captacoes_v2()') rr) x;
  p := pg_temp.pontos('CA');
  INSERT INTO _t (nome, ok, info) VALUES ('cartao segue a RLS: corretor dono ve as proprias (11)', (p->>'cartao') = '11', p::text);
  p := pg_temp.pontos('OA');
  INSERT INTO _t (nome, ok, info) VALUES ('cartao segue a RLS: outro corretor nao ve (0)', (p->>'cartao') = '0', p::text);
  p := pg_temp.pontos('GA');
  INSERT INTO _t (nome, ok, info) VALUES ('cartao segue a RLS: gestor que nao lidera o captador nao ve (0)', (p->>'cartao') = '0', p::text);

  -- ===================== captacao_ativa: contrato técnico (ADR 3) =====================
  IF _fase = 'depois' THEN
    INSERT INTO _t (nome, ok, info) SELECT 'captacao_ativa: STABLE, SECURITY INVOKER, search_path vazio',
      p.provolatile = 's' AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=""'], p.provolatile::text || '/' || p.prosecdef::text || '/' || p.proconfig::text
      FROM pg_proc p WHERE p.oid = 'public.captacao_ativa(public.exclusive_captures, date)'::regprocedure;
    INSERT INTO _t (nome, ok, info) SELECT 'captacao_ativa: anon e authenticated sem EXECUTE; mt_1b_definer e service_role com',
      NOT has_function_privilege('anon', 'public.captacao_ativa(public.exclusive_captures, date)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.captacao_ativa(public.exclusive_captures, date)', 'EXECUTE')
      AND has_function_privilege('mt_1b_definer', 'public.captacao_ativa(public.exclusive_captures, date)', 'EXECUTE')
      AND has_function_privilege('service_role', 'public.captacao_ativa(public.exclusive_captures, date)', 'EXECUTE'), 'ok';
    INSERT INTO _t (nome, ok, info) SELECT 'exclusive_captacao_vendida: authenticated/anon continuam sem EXECUTE',
      NOT has_function_privilege('anon', 'public.exclusive_captacao_vendida(uuid)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.exclusive_captacao_vendida(uuid)', 'EXECUTE'), 'ok';
    -- Paridade SQL × TS: as MESMAS 24 fixtures; o runner grava as linhas PARIDADE para o vitest comparar.
    SELECT bool_and(public.captacao_ativa(c) = f.ativa), string_agg(f.nome, ',') FILTER (WHERE public.captacao_ativa(c) <> f.ativa)
      INTO _ok, _info
      FROM _fx f JOIN public.exclusive_captures c ON c.id = pg_temp.cap('A', f.nome);
    INSERT INTO _t (nome, ok, info) VALUES ('paridade: captacao_ativa(c) = esperado das fixtures (24 casos, mesmas do vitest)',
      coalesce(_ok, false), coalesce(_info, 'todas iguais'));
    INSERT INTO _t (nome, ok, info) SELECT 'captacao_ativa: _hoje explicito muda o vencimento (F01 vence em hoje+114)',
      public.captacao_ativa(c, h) AND public.captacao_ativa(c, h + 114) AND NOT public.captacao_ativa(c, h + 115), 'ok'
      FROM public.exclusive_captures c WHERE c.id = _f01;
  END IF;

  -- ===================== Visita Prova: só ligação NOVA segue a regra (pergunta 7) =====================
  r := public.visita_visitas_gravar(A, jsonb_build_array(jsonb_build_object('ficha_id', md5('pr2b-v1')::uuid, 'versao', '1',
         'data_visita', '2026-12-01T10:00:00-03:00', 'adm_captacao_id', _f11)));
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'visita NOVA escolhida na lista nao liga em captacao vendida',
    (r->>'gravadas') = '0' AND NOT EXISTS (SELECT 1 FROM public.visita_visitas WHERE organization_id = A AND visita_ficha_id = md5('pr2b-v1')::uuid),
    (r - 'confirmar')::text);
  r := public.visita_visitas_gravar(A, jsonb_build_array(jsonb_build_object('ficha_id', md5('pr2b-v2')::uuid, 'versao', '1',
         'data_visita', '2026-12-01T10:00:00-03:00', 'adm_captacao_id', _f07)));
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'visita NOVA escolhida na lista nao liga em captacao vencida',
    (r->>'gravadas') = '0', (r - 'confirmar')::text);
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'visita NOVA por endereco: vendida e vencida nao sao candidatas',
    public.visita_captacao_por_endereco(A, 'Rua Ficticia Pr2b', '111') IS NULL
    AND public.visita_captacao_por_endereco(A, 'Rua Ficticia Pr2b', '107') IS NULL,
    coalesce(public.visita_captacao_por_endereco(A, 'Rua Ficticia Pr2b', '111')::text, '-') || '/' ||
    coalesce(public.visita_captacao_por_endereco(A, 'Rua Ficticia Pr2b', '107')::text, '-'));
  INSERT INTO _t (nome, ok, info) SELECT 'visita NOVA por endereco: captacao ativa continua candidata',
    public.visita_captacao_por_endereco(A, 'Rua Ficticia Pr2b', '101') = _f01, 'ok';
  r := public.visita_visitas_gravar(A, jsonb_build_array(jsonb_build_object('ficha_id', md5('pr2b-v3')::uuid, 'versao', '1',
         'data_visita', '2026-12-01T10:00:00-03:00', 'adm_captacao_id', _f01)));
  INSERT INTO _t (nome, ok, info) VALUES ('visita NOVA em captacao ativa liga (ok:1)', (r->>'gravadas') = '1'
    AND (SELECT capture_id FROM public.visita_visitas WHERE organization_id = A AND visita_ficha_id = md5('pr2b-v3')::uuid) = _f01,
    (r - 'confirmar')::text);
  -- visita JÁ ligada a captação vendida: nova versão da mesma ficha mantém a ligação
  INSERT INTO public.visita_visitas (organization_id, visita_ficha_id, versao, capture_id, ligacao, data_visita, situacao)
  VALUES (A, md5('pr2b-v4')::uuid, 1, _f11, 'captacao', '2026-11-20T10:00:00-03:00', 'completa');
  r := public.visita_visitas_gravar(A, jsonb_build_array(jsonb_build_object('ficha_id', md5('pr2b-v4')::uuid, 'versao', '2',
         'data_visita', '2026-11-20T10:00:00-03:00', 'adm_captacao_id', _f11, 'situacao', 'completa')));
  INSERT INTO _t (nome, ok, info) VALUES ('visita JA ligada a captacao vendida continua ligada (pergunta 7)', (r->>'gravadas') = '1'
    AND (SELECT capture_id FROM public.visita_visitas WHERE organization_id = A AND visita_ficha_id = md5('pr2b-v4')::uuid) = _f11,
    (r - 'confirmar')::text);
  INSERT INTO public.visita_visitas (organization_id, visita_ficha_id, versao, capture_id, ligacao, data_visita, situacao)
  VALUES (A, md5('pr2b-v5')::uuid, 1, _f07, 'captacao_endereco', '2026-11-20T10:00:00-03:00', 'parcial');
  r := public.visita_visitas_gravar(A, jsonb_build_array(jsonb_build_object('ficha_id', md5('pr2b-v5')::uuid, 'versao', '2',
         'data_visita', '2026-11-20T10:00:00-03:00', 'endereco_chave', jsonb_build_object('rua', 'Rua Ficticia Pr2b', 'numero', '107'))));
  INSERT INTO _t (nome, ok, info) VALUES ('visita JA ligada por endereco a captacao vencida continua ligada (pergunta 7)', (r->>'gravadas') = '1'
    AND (SELECT capture_id FROM public.visita_visitas WHERE organization_id = A AND visita_ficha_id = md5('pr2b-v5')::uuid) = _f07,
    (r - 'confirmar')::text);
  DELETE FROM public.visita_visitas WHERE organization_id = A;

  -- ===================== 2 organizações: B não altera A (também com RLS desligada) =====================
  p := pg_temp.pontos('AA');
  PERFORM pg_temp.carga('B');
  p2 := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: carregar as 24 fixtures em B nao altera nenhum dos 5 pontos de A',
    p = p2, p::text || ' -> ' || p2::text);
  INSERT INTO _t (nome, ok, info) VALUES (_px || '2 orgs: A continua com 11 nos 5 pontos depois da carga de B', pg_temp.cinco(p2, 11), p2::text);
  p := pg_temp.pontos('BA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || '2 orgs: admin de B ve so B (11 nos 5 pontos)', pg_temp.cinco(p, 11), p::text);
  -- venda assinada em B (captação de B com o mesmo "nome" de F01) não mexe em A
  PERFORM pg_temp.venda(pg_temp.cap('B', 'F01_aprovada_no_prazo'), 'contrato_assinado');
  p := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: venda assinada em B nao altera A', p = p2, p::text);
  PERFORM pg_temp.venda(pg_temp.cap('B', 'F01_aprovada_no_prazo'), NULL);
  -- RLS desligada (SÓ nesta transação desfeita): as funções SECURITY DEFINER filtram a org sozinhas
  ALTER TABLE public.exclusive_captures DISABLE ROW LEVEL SECURITY;
  ALTER TABLE public.sales DISABLE ROW LEVEL SECURITY;
  p := pg_temp.pontos('AA');
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs + RLS desligada: estoque, mapa e visita de A iguais aos de antes da carga de B',
    (p->'estoque') = (p2->'estoque') AND (p->'mapa') = (p2->'mapa') AND (p->'visita') = (p2->'visita'), p::text);
  INSERT INTO _t (nome, ok, info) VALUES (_px || '2 orgs + RLS desligada: A = 11 em estoque, mapa e visita (sem B)', pg_temp.tres(p, 11), p::text);
  ALTER TABLE public.exclusive_captures ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
  PERFORM pg_temp.apaga('B');
END $$;
