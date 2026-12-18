-- Locação: o link do cliente avisa o que não coube no limite de 3 (migration 20270523120000, t_97233feb). Roda dentro de
-- transação revertida (runner-sql.sh do kit) no banco descartável montado por run-locacao-link-nao-aceitos.sh
-- (base do ciclo + seed.sql + 20270521120000). Só dados fictícios; a suíte nunca imprime linha de tabela.
-- Cenários: matrícula do fiador (M) e comprovante de renda da caução (R), com F arquivos ATIVOS na ficha do corretor e
-- L arquivos no link: M01 M03 M12 M13 M21 M22 M31 M33 / R01 R13 R22 R33. Cada um confere 6 coisas (ver pg_temp.cen).
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, service_role, anon;
CREATE TEMP TABLE alvo(k text PRIMARY KEY, id uuid);
GRANT ALL ON alvo TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.ip() RETURNS text LANGUAGE sql AS $$ SELECT repeat('1', 64) $$;
CREATE FUNCTION pg_temp.tk(_k text) RETURNS text LANGUAGE sql AS $$ SELECT repeat(md5(_k), 2) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role, anon;

-- Monta uma locação na pré-análise com _ficha arquivos ativos do corretor e um link do cliente com _link arquivos
-- registrados; lê o link, envia, lê de novo e confere. Roda como dono; troca para service_role só nas chamadas do link.
CREATE FUNCTION pg_temp.cen(_k text, _renda boolean, _ficha int, _link int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  _org uuid := ensaio.id(101);
  _id uuid := ensaio.id(400 + (SELECT count(*) FROM alvo)::int);
  _l public.locacoes; _item text; _parte text := CASE WHEN _renda THEN 'locatario' ELSE 'fiador' END;
  _tok text := pg_temp.tk(_k); _lk uuid; _i int; _a int := least(_link, 3 - _ficha); _nao int := _link - least(_link, 3 - _ficha);
  _ler0 jsonb; _r jsonb; _ler1 jsonb; _ev text; _dados jsonb; _esp text[];
BEGIN
  INSERT INTO alvo VALUES (_k, _id);
  INSERT INTO public.locacoes(id, organization_id, corretor_id, imovel_tipo) VALUES (_id, _org, ensaio.id(3), 'casa');
  UPDATE public.locacoes SET etapa = 'pre_analise', situacao = 'ativa', devolvida = false,
    garantia = CASE WHEN _renda THEN 'caucao' ELSE 'fiador' END, ficha = '{"cep":"18035-120"}'::jsonb,
    pre_renda_dispensada = false, pre_renda_tipo = 'holerites' WHERE id = _id;
  INSERT INTO public.locacao_pre_modos(locacao_id, organization_id, modo) VALUES (_id, _org, 'cliente')
    ON CONFLICT (locacao_id) DO UPDATE SET modo = 'cliente';
  SELECT * INTO _l FROM public.locacoes WHERE id = _id;
  _item := CASE WHEN _renda THEN public.locacao_pre_item_renda(_l) ELSE public.locacao_pre_item_matricula(_l) END;
  FOR _i IN 1.._ficha LOOP
    INSERT INTO public.locacao_documentos(organization_id, locacao_id, item, storage_path, nome_arquivo)
      VALUES (_org, _id, _item, _org || '/' || _id || '/ficha-' || _k || '-' || _i || '.pdf', 'ficha-' || _k || '-' || _i || '.pdf');
  END LOOP;
  _dados := CASE WHEN _renda THEN '{"cpf":"529.982.247-25","nome":"Cliente Caução Fictício","nascimento":"1991-05-20","telefone":"(15) 98888-0000","email":"cli@exemplo.invalid","renda":"6500.00","renda_tipo":"extratos"}'::jsonb
    ELSE '{"nome":"Fiador Ficticio Teste","cpf":"529.982.247-25","renda":"5000","matricula":"12345"}'::jsonb END;
  INSERT INTO public.locacao_pre_links(locacao_id, organization_id, parte, token_hash, expira_em, status, dados)
    VALUES (_id, _org, _parte, encode(extensions.digest(_tok, 'sha256'), 'hex'), now() + interval '7 days', 'em_preenchimento', _dados)
    RETURNING id INTO _lk;
  FOR _i IN 1.._link LOOP
    INSERT INTO public.locacao_pre_link_arquivos(link_id, organization_id, path, nome, registrado_em)
      VALUES (_lk, _org, _org || '/' || _id || '/pre-' || _parte || '/' || _k || '-' || _i || '.pdf', _k || '-l' || _i || '.pdf',
        now() - interval '1 hour' + _i * interval '1 second');
  END LOOP;

  PERFORM set_config('role', 'service_role', true);
  _ler0 := public.locacao_pre_link_ler(_tok, pg_temp.ip());
  _r := public.locacao_pre_link_enviar(_tok, pg_temp.ip());
  _ler1 := public.locacao_pre_link_ler(_tok, pg_temp.ip());
  RESET ROLE;

  _esp := ARRAY(SELECT _k || '-l' || i || '.pdf' FROM generate_series(_a + 1, _link) i ORDER BY i);
  SELECT descricao INTO _ev FROM public.locacao_eventos WHERE locacao_id = _id ORDER BY id DESC LIMIT 1;

  PERFORM pg_temp.ok((_ler0->>'ja_anexados')::int = _ficha AND _ler0->'nao_aceitos' = '[]'::jsonb,
    _k || ': ler antes do envio devolve ja_anexados e nenhum nome em nao_aceitos');
  PERFORM pg_temp.ok((_r->>'ok')::boolean AND (_r->>'aceitos')::int = _a, _k || ': enviar devolve aceitos certo');
  PERFORM pg_temp.ok(ARRAY(SELECT jsonb_array_elements_text(_r->'nao_aceitos')) = _esp,
    _k || ': enviar devolve em nao_aceitos só os nomes que ficaram de fora, na ordem');
  PERFORM pg_temp.ok(
    ARRAY(SELECT nome_arquivo FROM public.locacao_documentos WHERE locacao_id = _id AND item = _item AND nome_arquivo LIKE _k || '-l%'
          ORDER BY nome_arquivo) = ARRAY(SELECT _k || '-l' || i || '.pdf' FROM generate_series(1, _a) i ORDER BY i)
    AND (SELECT count(*) FROM public.locacao_documentos WHERE locacao_id = _id AND item = _item AND removido_em IS NULL) = _ficha + _a
    AND (SELECT count(*) FROM public.locacao_documentos WHERE locacao_id = _id AND nome_arquivo LIKE 'ficha-%') = _ficha,
    _k || ': entram no item as mesmas linhas de antes (primeiras por ordem de registro) e a ficha não muda');
  PERFORM pg_temp.ok(ARRAY(SELECT jsonb_array_elements_text(_ler1->'nao_aceitos')) = _esp
    AND (_ler1->>'ja_anexados')::int = _ficha + _a, _k || ': ler depois do envio devolve os mesmos nao_aceitos');
  PERFORM pg_temp.ok(_ev = 'Link do cliente: ' || CASE _parte WHEN 'locatario' THEN 'locatário' ELSE 'fiador' END
    || ' enviou os dados da pré-aprovação' || CASE WHEN _nao > 0 THEN ' (' || _nao || ' arquivo(s) não couberam no limite)' ELSE '' END,
    _k || ': o evento leva só a contagem dos que não couberam, sem nomes');
END $f$;

SELECT pg_temp.cen(k, renda, f, l) FROM (VALUES
  ('M01', false, 0, 1), ('M03', false, 0, 3), ('M12', false, 1, 2), ('M13', false, 1, 3),
  ('M21', false, 2, 1), ('M22', false, 2, 2), ('M31', false, 3, 1), ('M33', false, 3, 3),
  ('R01', true, 0, 1), ('R13', true, 1, 3), ('R22', true, 2, 2), ('R33', true, 3, 3)) v(k, renda, f, l) ORDER BY k;

-- Matriz do link: só o próprio token vê; token inexistente, outro link e anon não veem nada -----------------------------
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(NOT (public.locacao_pre_link_ler(repeat('a', 64), pg_temp.ip())->>'ok')::boolean
  AND NOT public.locacao_pre_link_ler(repeat('a', 64), pg_temp.ip()) ? 'ja_anexados'
  AND NOT public.locacao_pre_link_ler(repeat('a', 64), pg_temp.ip()) ? 'nao_aceitos', 'não vê: token inexistente não lê nada');
SELECT pg_temp.ok(public.locacao_pre_link_ler(pg_temp.tk('M01'), pg_temp.ip())->'nao_aceitos' = '[]'::jsonb
  AND public.locacao_pre_link_ler(pg_temp.tk('M01'), pg_temp.ip())::text NOT LIKE '%M13-%'
  AND public.locacao_pre_link_ler(pg_temp.tk('M13'), pg_temp.ip())::text NOT LIKE '%M01-%',
  'não vê: o token de um link não mostra nomes de outro link');
SELECT pg_temp.ok(public.locacao_pre_link_ler(pg_temp.tk('M13'), pg_temp.ip())::text !~ '/pre-'
  AND public.locacao_pre_link_ler(pg_temp.tk('M13'), pg_temp.ip())::text NOT LIKE '%storage_path%',
  'ler não expõe caminho de arquivo');
SELECT pg_temp.ok(NOT (public.locacao_pre_link_enviar(pg_temp.tk('M13'), pg_temp.ip())->>'ok')::boolean,
  'link já enviado não envia de novo');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_pre_link_ler(%L, %L)', pg_temp.tk('M13'), pg_temp.ip())) = '42501',
  'não vê: sem login (anon) não executa ler');
SELECT pg_temp.ok(pg_temp.err(format('SELECT public.locacao_pre_link_enviar(%L, %L)', pg_temp.tk('M13'), pg_temp.ip())) = '42501',
  'não vê: sem login (anon) não executa enviar');
RESET ROLE;

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
