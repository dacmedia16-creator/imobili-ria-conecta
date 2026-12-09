-- Montagem da suíte captacao_data_errada_nunca_aprova (t_3bf69511): pessoas e helpers fictícios, depois da cadeia
-- captacao_auto_medir_prod.sql + captacao_fim_aprovacao_base.sql + F1 (20270315120000) + F2 (20270327120000).
-- Pessoas da base: A = AA admin, GA gestor (equipe de CA), GX gestor de outra equipe, CA captador, CX outro corretor;
-- B = BA admin, CB corretor (outra imobiliária). Aqui: PM = plataforma (super_admin), LA = só papel locação na A.
-- Guarda também o md5 dos corpos da 20270327120000 (F2) das 3 funções, para o R15 comparar com o rollback.
CREATE TEMP TABLE _f2md5 AS
  SELECT p.proname::text AS nome, md5(pg_get_functiondef(p.oid)) AS m FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('exclusive_auto_enviar_gestor', 'exclusive_auto_portao', 'exclusive_auto_enviar');
INSERT INTO _ids VALUES ('PM', 'a3b00000-0000-4000-8000-0000000000c1'), ('LA', 'a3b00000-0000-4000-8000-0000000000c2')
  ON CONFLICT (k) DO NOTHING;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(ARRAY['PM','LA']) k;
INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, 'data-errada-' || lower(k) || '@exemplo.test', true, pg_temp.id('A')
    FROM unnest(ARRAY['PM','LA']) k;
INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT pg_temp.id('A'), pg_temp.id(k), true FROM unnest(ARRAY['PM','LA']) k;
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (pg_temp.id('PM'), 'super_admin', pg_temp.id('A')), (pg_temp.id('LA'), 'locacao', pg_temp.id('A'));
INSERT INTO public.platform_admins (user_id) VALUES (pg_temp.id('PM'));
SET LOCAL session_replication_role = origin;

-- Como o servidor (service_role): grava a leitura do contrato.
CREATE FUNCTION pg_temp.servico(_sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN SET LOCAL ROLE service_role; EXECUTE _sql; RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE;
  END;
  RESET ROLE;
  RETURN _r;
END $c$;
-- Sem login (anon): devolve só o SQLSTATE (NULL = passou).
CREATE FUNCTION pg_temp.anon_st(_sql text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN SET LOCAL ROLE anon; EXECUTE _sql; RESET ROLE;
  EXCEPTION WHEN OTHERS THEN _r := SQLSTATE;
  END;
  RESET ROLE;
  RETURN _r;
END $c$;
CREATE FUNCTION pg_temp.doc_id(_nome text) RETURNS uuid LANGUAGE sql AS $c$
  SELECT id FROM public.exclusive_documents WHERE capture_id = pg_temp.cap(_nome) AND kind = 'assinado' $c$;
CREATE FUNCTION pg_temp.doc_path(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT storage_path FROM public.exclusive_documents WHERE capture_id = pg_temp.cap(_nome) AND kind = 'assinado' $c$;
-- Leitura "tudo certo" (data do registro h-10, prazo 180, comissão 6, CPF/nome/endereço iguais ao cadastro) + ajustes.
CREATE FUNCTION pg_temp.leitura_base(_nome text) RETURNS jsonb LANGUAGE sql AS $c$
  SELECT jsonb_build_object('arquivo_sha256', md5('arq-' || _nome) || md5('arq2-' || _nome),
    'data_corpo', pg_temp.h(10), 'data_registro', pg_temp.h(10), 'data_base', pg_temp.h(10), 'data_fonte', 'registro',
    'pdf_lido', true, 'registro_lido', true, 'rodadas', 1, 'envelope_incompleto', false, 'data_manuscrita', false,
    'eh_contrato', true, 'legivel', true, 'assinatura_proprietario', true, 'prazo_dias', 180, 'comissao', '6',
    'proprietarios', jsonb_build_array(jsonb_build_object('cpf', '111.444.777-35', 'nome', 'Proprietario Ficticio')),
    'endereco', 'Rua Ficticia Pr3b ' || _nome) $c$;
CREATE FUNCTION pg_temp.grava(_nome text, _ajuste jsonb DEFAULT '{}'::jsonb) RETURNS text LANGUAGE sql AS $c$
  SELECT pg_temp.servico(format('SELECT public.exclusive_auto_gravar_leitura(%L, %L, %L, %L)',
    pg_temp.cap(_nome), pg_temp.doc_id(_nome), pg_temp.doc_path(_nome), pg_temp.leitura_base(_nome) || _ajuste)) $c$;
-- Captação manual em rascunho do corretor _captor (org A), cadastro completo, contrato assinado anexado, signed_on legado
-- h-40 e data do formulário h-30 (para provar que "data errada" não grava data nenhuma).
CREATE FUNCTION pg_temp.manual(_nome text, _captor text DEFAULT 'CA') RETURNS uuid LANGUAGE plpgsql AS $c$
DECLARE _id uuid;
BEGIN
  _id := pg_temp.nova(_nome, 'A', _captor, 'rascunho', true, pg_temp.h(40), jsonb_build_object(
    'imovel', jsonb_build_object('endereco', 'Rua Ficticia Pr3b ' || _nome, 'municipio', 'Cidade Ficticia'),
    'proprietario_1', jsonb_build_object('nome_completo', 'Proprietario Ficticio', 'cpf', '111.444.777-35'),
    'condicoes', jsonb_build_object('prazo_dias_numero', '180', 'comissao_percentual_numero', '6'),
    'data_assinatura', pg_temp.h(30)::text));
  PERFORM pg_temp.doc(_nome, 'assinado', pg_temp.h(9));
  RETURN _id;
END $c$;
CREATE FUNCTION pg_temp.modo(_modo text) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO public.exclusive_auto_config (organization_id, modo) VALUES (pg_temp.id('A'), _modo)
  ON CONFLICT (organization_id) DO UPDATE SET modo = excluded.modo $c$;
CREATE FUNCTION pg_temp.lt(_nome text) RETURNS public.exclusive_auto_leitura LANGUAGE sql AS $c$
  SELECT l FROM public.exclusive_auto_leitura l WHERE l.capture_id = pg_temp.cap(_nome) $c$;
CREATE FUNCTION pg_temp.ult(_nome text) RETURNS public.exclusive_auto_registro LANGUAGE sql AS $c$
  SELECT r FROM public.exclusive_auto_registro r WHERE r.capture_id = pg_temp.cap(_nome) ORDER BY r.criado_em DESC, r.id LIMIT 1 $c$;
-- "Foto" do que uma chamada negada não pode mudar: status, signed_on, updated_at, data_contestada, histórico, registro.
CREATE FUNCTION pg_temp.foto(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT md5(concat_ws('|', c.status, c.signed_on, c.updated_at, (pg_temp.lt(_nome)).data_contestada,
    (SELECT count(*) FROM public.exclusive_history h WHERE h.capture_id = c.id),
    (SELECT count(*) FROM public.exclusive_auto_registro r WHERE r.capture_id = c.id)))
    FROM public.exclusive_captures c WHERE c.id = pg_temp.cap(_nome) $c$;
-- SQL do "A data está errada" com o documento e a versão da leitura mostrados na tela.
CREATE FUNCTION pg_temp.sql_errada(_nome text) RETURNS text LANGUAGE sql AS $c$
  SELECT format('SELECT public.exclusive_auto_enviar_gestor(%L, true, %L, %L)', pg_temp.cap(_nome), pg_temp.doc_id(_nome),
    (pg_temp.lt(_nome)).lido_em) $c$;
-- Avaliação vista pelo captador (jsonb), sem imprimir nada.
CREATE TEMP TABLE _av (k text PRIMARY KEY, v jsonb);
GRANT ALL ON _av TO authenticated;
CREATE FUNCTION pg_temp.av(_nome text) RETURNS jsonb LANGUAGE plpgsql AS $c$
DECLARE _tag text := md5(random()::text); _x text;
BEGIN
  _x := pg_temp.faz('CA', format('INSERT INTO _av (k, v) SELECT %L, public.exclusive_auto_avaliar(%L)', _tag, pg_temp.cap(_nome)));
  IF _x IS NOT NULL THEN RETURN jsonb_build_object('erro', true); END IF;
  RETURN (SELECT v FROM _av WHERE k = _tag);
END $c$;
CREATE FUNCTION pg_temp.arr(_j jsonb, _k text) RETURNS text LANGUAGE sql AS $c$
  SELECT coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_array_elements_text(_j->_k) x), '') $c$;
CREATE TEMP TABLE _e (k text PRIMARY KEY, e text);
CREATE FUNCTION pg_temp.acao(_k text, _e text) RETURNS void LANGUAGE sql AS $c$ INSERT INTO _e (k, e) VALUES (_k, _e) $c$;
CREATE FUNCTION pg_temp.e(_k text) RETURNS text LANGUAGE sql AS $c$ SELECT e FROM _e WHERE k = _k $c$;
-- Exercita o retorno das RPCs sob o papel real, não apenas o estado visto como postgres.
CREATE TEMP TABLE _vis (k text PRIMARY KEY, v jsonb);
GRANT INSERT ON _vis TO authenticated;
CREATE FUNCTION pg_temp.ler(_k text, _nome text) RETURNS text LANGUAGE plpgsql AS $c$
DECLARE _e text;
BEGIN
  _e := pg_temp.faz(_k, format('INSERT INTO _vis (k,v) SELECT %L, public.exclusive_auto_tela(%L)',
    _k, pg_temp.cap(_nome)));
  RETURN _e;
END $c$;
CREATE FUNCTION pg_temp.corrigir_prova(_k text, _nome text, _dia date, _pode boolean) RETURNS boolean
 LANGUAGE plpgsql AS $c$
DECLARE _foto text := pg_temp.foto(_nome); _n bigint := pg_temp.nh(_nome, 'data_assinatura'); _erro text;
BEGIN
  IF _k = 'anon' THEN
    _erro := pg_temp.anon_st(format('SELECT public.exclusive_set_signed_on(%L, %L)',pg_temp.cap(_nome),_dia));
  ELSE
    _erro := pg_temp.faz(_k, format('SELECT public.exclusive_set_signed_on(%L, %L)',pg_temp.cap(_nome),_dia));
  END IF;
  IF _pode THEN
    RETURN _erro IS NULL AND pg_temp.st(_nome) = 'enviada|' || _dia::text
      AND pg_temp.nh(_nome, 'data_assinatura') = _n + 1;
  END IF;
  RETURN _erro = CASE _k WHEN 'CA' THEN 'A data veio do contrato assinado: só o gestor corrige'
    WHEN 'anon' THEN '42501' ELSE 'Ação não permitida' END
    AND pg_temp.foto(_nome) = _foto AND pg_temp.nh(_nome, 'data_assinatura') = _n;
END $c$;
