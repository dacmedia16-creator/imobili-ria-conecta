-- Asserções da suíte run-captacao-mes-assinatura.sh (PR3a, t_c9d3794a). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Pré-requisito: captacao_mes_assinatura_base.sql (fixtures + helpers). Só contagens e chaves fictícias.
-- O runner roda este arquivo DUAS vezes: FASE=antes (corpos de produção de hoje) e FASE=depois (migration aplicada).
-- Na fase "antes", os testes de comportamento novo levam o prefixo "ANTES (esperado FALHAR)" e precisam falhar.
DO $$
DECLARE
  _fase text := current_setting('suite.fase');
  _px text := CASE WHEN current_setting('suite.fase') = 'antes' THEN 'ANTES (esperado FALHAR) ' ELSE '' END;
  h date := (SELECT d FROM _hoje); M date := (SELECT m FROM _m); P date := (SELECT p FROM _m);
  ini90 date := (SELECT d FROM _hoje) - 89;
  A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
  cx uuid := pg_temp.cap('A', 'X'); cw uuid := pg_temp.cap('A', 'W'); cz uuid := pg_temp.cap('A', 'Z');
  cv uuid := pg_temp.cap('A', 'V'); cr uuid := pg_temp.cap('A', 'R'); cd uuid := pg_temp.cap('A', 'D');
  fx record; fw record; fv record; fr record;
  e_meu int; e_far int; v_meu jsonb; v_metas jsonb; v_far jsonb; r1 jsonb; r2 jsonb; r3 jsonb; rb jsonb;
BEGIN
  SELECT * INTO fx FROM _fx WHERE nome = 'X'; SELECT * INTO fw FROM _fx WHERE nome = 'W';
  SELECT * INTO fv FROM _fx WHERE nome = 'V'; SELECT * INTO fr FROM _fx WHERE nome = 'R';

  -- ===================== A data única (exclusive_aprovada_em) =====================
  INSERT INTO _t (nome, ok, info) SELECT _px || 'exclusive_aprovada_em(X) = signed_on (assinada no mes anterior, aprovada neste)',
    public.exclusive_aprovada_em(cx) = fx.signed_on, public.exclusive_aprovada_em(cx)::text;
  INSERT INTO _t (nome, ok, info) SELECT 'reserva: exclusive_aprovada_em(W sem signed_on) = dia do aprovar',
    public.exclusive_aprovada_em(cw) = fw.aprov, coalesce(public.exclusive_aprovada_em(cw)::text, 'null');
  INSERT INTO _t (nome, ok, info) SELECT 'controle: V assinada e aprovada no mesmo dia = mesma data antes e depois',
    public.exclusive_aprovada_em(cv) = fv.signed_on, public.exclusive_aprovada_em(cv)::text;
  INSERT INTO _t (nome, ok, info) SELECT 'controle: R sem evento aprovar = signed_on antes e depois',
    public.exclusive_aprovada_em(cr) = fr.signed_on, public.exclusive_aprovada_em(cr)::text;

  -- ===================== Meu Realizado (corretor) pelo mês da assinatura =====================
  SELECT count(*) INTO e_meu FROM _fx_nova WHERE conta_em BETWEEN P AND M - 1;
  v_meu := pg_temp.meu('CA', P, M - 1);
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'meu_realizado: mes anterior conta pela assinatura (X entra; regra nova = ' || e_meu || ')',
    v_meu = to_jsonb(e_meu), v_meu::text);
  SELECT count(*) INTO e_meu FROM _fx_nova WHERE conta_em BETWEEN M AND h;
  v_meu := pg_temp.meu('CA', M, h);
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'meu_realizado: mes corrente nao conta X nem Z (aprovadas agora, assinadas antes) = ' || e_meu,
    v_meu = to_jsonb(e_meu), v_meu::text);

  -- ===================== metas_equipe_realizado: chave aprovada_em = data da assinatura =====================
  v_metas := pg_temp.metas('AA', P, h);
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'metas_equipe_realizado: aprovada_em de X = signed_on (chave mantem o nome)',
    pg_temp.metas_data(v_metas, cx) = fx.signed_on::text, coalesce(pg_temp.metas_data(v_metas, cx), 'nao listada'));
  v_metas := pg_temp.metas('AA', ini90, h);
  INSERT INTO _t (nome, ok, info) VALUES ('reserva: metas_equipe_realizado lista W (sem signed_on) no dia do aprovar',
    pg_temp.metas_data(v_metas, cw) = fw.aprov::text, coalesce(pg_temp.metas_data(v_metas, cw), 'nao listada'));
  INSERT INTO _t (nome, ok, info) VALUES ('descartada (D) nao aparece em metas_equipe_realizado',
    pg_temp.metas_data(v_metas, cd) IS NULL, coalesce(pg_temp.metas_data(v_metas, cd), 'fora'));

  -- ===================== Farol: só signed_on =====================
  SELECT count(*) INTO e_far FROM _fx WHERE NOT descartada AND signed_on BETWEEN ini90 AND h;
  v_far := pg_temp.farol('AA', 'CA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'farol: funil 90d conta so pelo signed_on (W sem signed_on fica fora) = ' || e_far,
    v_far->'funil90'->'captacoes' = to_jsonb(e_far), coalesce(v_far->'funil90'->>'captacoes', v_far::text));

  -- ===================== A MESMA captação no MESMO mês nas 3 telas (sem W, que só tem a reserva) =====================
  PERFORM pg_temp.status(cw, 'rascunho');
  -- janela de 90 dias do farol
  v_meu := pg_temp.meu('CA', ini90, h);
  v_metas := pg_temp.metas('AA', ini90, h);
  v_far := pg_temp.farol('AA', 'CA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'mesma janela (90d): meu_realizado = metas_equipe_realizado = farol',
    v_meu = to_jsonb(jsonb_array_length(v_metas)) AND v_meu = v_far->'funil90'->'captacoes',
    'meu ' || v_meu::text || ' metas ' || jsonb_array_length(v_metas) || ' farol ' || coalesce(v_far->'funil90'->>'captacoes', '?'));
  -- mês anterior: contagem de meu_realizado, lista de metas e lista de captações do farol (signed_on) no mesmo mês
  v_meu := pg_temp.meu('CA', P, M - 1);
  v_metas := pg_temp.metas('AA', P, M - 1);
  INSERT INTO _t (nome, ok, info) SELECT _px || 'mesmo mes (anterior): meu_realizado = metas_equipe_realizado = farol (signed_on no mes)',
    v_meu = to_jsonb(jsonb_array_length(v_metas)) AND v_meu = to_jsonb(count(*)) AND pg_temp.metas_data(v_metas, cx) IS NOT NULL,
    'meu ' || v_meu::text || ' metas ' || jsonb_array_length(v_metas) || ' farol ' || count(*)
    FROM jsonb_array_elements(v_far->'captacoes') e WHERE (e->>'signed_on')::date BETWEEN P AND M - 1;
  PERFORM pg_temp.status(cw, 'aprovada');

  -- ===================== Fotos: photo_captacoes_assinadas não muda (regressão) =====================
  INSERT INTO _photo SELECT _fase, mm, public.photo_captacoes_assinadas(A, pg_temp.id('CA'), mm)
    FROM unnest(ARRAY[(P - interval '3 month')::date, (P - interval '2 month')::date, (P - interval '1 month')::date, P, M]) mm;
  INSERT INTO _t (nome, ok, info) SELECT 'fotos: photo_captacoes_assinadas = captacoes aprovadas assinadas no mes (todas as fixtures)',
    bool_and(ph.n = (SELECT count(*) FROM _fx f WHERE NOT f.descartada AND f.signed_on IS NOT NULL
                       AND date_trunc('month', f.signed_on) = date_trunc('month', ph.mes))),
    string_agg(to_char(ph.mes, 'YYYY-MM') || '=' || ph.n, ' ' ORDER BY ph.mes)
    FROM _photo ph WHERE ph.fase = _fase;

  -- ===================== Matriz de acesso (como hoje) =====================
  INSERT INTO _t (nome, ok, info) SELECT 'meu_realizado: corretor dono le (ok:1)', NOT (rr ? 'erro') AND jsonb_typeof(rr) = 'number', rr::text
    FROM (SELECT pg_temp.meu('CA', P, h) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'meu_realizado: so-Locacao recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.meu('LA', P, h) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'meu_realizado: anon nao executa', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc_anon(format('SELECT to_jsonb(captacoes) FROM public.meu_realizado(%L::date, %L::date)', P, h)) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'metas_equipe_realizado: admin le (ok:1)', jsonb_typeof(rr) = 'array', left(rr::text, 60)
    FROM (SELECT pg_temp.metas('AA', P, h) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'metas_equipe_realizado: corretor recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.metas('CA', P, h) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'metas_equipe_realizado: so-Locacao recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.metas('LA', P, h) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'metas_equipe_realizado: anon nao executa', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc_anon(format('SELECT public.metas_equipe_realizado(%L::date, %L::date)', P, h)) rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'farol: admin le o corretor da propria org (ok:1)', jsonb_typeof(rr->'funil90') = 'object', left(coalesce(rr::text, 'null'), 60)
    FROM (SELECT pg_temp.farol('AA', 'CA') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'farol: so-Locacao recebe erro 42501', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.farol('LA', 'CA') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'farol: admin da org B nao le corretor da org A (42501)', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.farol('BA', 'CA') rr) x;
  INSERT INTO _t (nome, ok, info) SELECT 'exclusive_aprovada_em: authenticated sem EXECUTE direto (ACL de producao)', rr->>'erro' = '42501', rr::text
    FROM (SELECT pg_temp.rpc('CA', format('SELECT to_jsonb(public.exclusive_aprovada_em(%L::uuid))', cx)) rr) x;

  -- ===================== 2 organizações: B não entra em A (inclusive com a RLS desligada) =====================
  r1 := jsonb_build_object('meu', pg_temp.meu('CA', ini90, h), 'metas', pg_temp.metas('AA', ini90, h),
                           'farol', pg_temp.farol('AA', 'CA')->'funil90', 'mes', pg_temp.meu('CA', P, M - 1));
  PERFORM pg_temp.carga('B');
  r2 := jsonb_build_object('meu', pg_temp.meu('CA', ini90, h), 'metas', pg_temp.metas('AA', ini90, h),
                           'farol', pg_temp.farol('AA', 'CA')->'funil90', 'mes', pg_temp.meu('CA', P, M - 1));
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: dados iguais em B nao mudam nada para A (meu, metas, farol)', r1 = r2,
    left(r1::text, 80) || ' | ' || left(r2::text, 80));
  INSERT INTO _t (nome, ok, info) SELECT '2 orgs: metas de A so lista captacoes de A', bool_and((e->>'capture_id')::uuid IN (
      SELECT c.id FROM public.exclusive_captures c WHERE c.organization_id = A)) AND count(*) > 0, count(*)::text
    FROM jsonb_array_elements(r2->'metas') e;
  -- RLS desligada: as 3 funções são SECURITY DEFINER; o filtro de organização tem de estar nelas.
  ALTER TABLE public.exclusive_captures DISABLE ROW LEVEL SECURITY;
  ALTER TABLE public.exclusive_history DISABLE ROW LEVEL SECURITY;
  r3 := jsonb_build_object('meu', pg_temp.meu('CA', ini90, h), 'metas', pg_temp.metas('AA', ini90, h),
                           'farol', pg_temp.farol('AA', 'CA')->'funil90', 'mes', pg_temp.meu('CA', P, M - 1));
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs + RLS desligada: A continua sem B (filtro dentro das funcoes DEFINER)', r1 = r3,
    left(r3::text, 80));
  ALTER TABLE public.exclusive_captures ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.exclusive_history ENABLE ROW LEVEL SECURITY;
  rb := jsonb_build_object('meu', pg_temp.meu('CB', ini90, h), 'metas', pg_temp.metas('BA', ini90, h),
                           'farol', pg_temp.farol('BA', 'CB')->'funil90', 'mes', pg_temp.meu('CB', P, M - 1));
  INSERT INTO _t (nome, ok, info) SELECT '2 orgs: usuario de B ve so B (mesmos numeros, so ids de B)',
    rb->'meu' = r1->'meu' AND rb->'farol' = r1->'farol' AND rb->'mes' = r1->'mes'
    AND jsonb_array_length(rb->'metas') = jsonb_array_length(r1->'metas')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rb->'metas') e
                     WHERE (e->>'capture_id')::uuid IN (SELECT c.id FROM public.exclusive_captures c WHERE c.organization_id = A)),
    left(rb::text, 80);
  PERFORM pg_temp.apaga('B');
END $$;
