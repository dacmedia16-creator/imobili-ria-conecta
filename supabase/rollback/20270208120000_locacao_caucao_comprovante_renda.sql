-- Rollback da 20270208120000_locacao_caucao_comprovante_renda (t_e5abad95). Rodar em transação, DEPOIS de voltar o site.
-- 1) As 11 funções voltam com o texto exato lido em produção em 03/12/2026 (conferido por md5 no
--    run-locacao-caucao-renda.sh).
-- 2) Saem as 3 funções internas novas e as colunas pre_renda_tipo / pre_renda_dispensada.
-- Documentos já anexados (comprovante de renda) continuam na Documentação, no item de renda do locatário: nada é
-- apagado. Arquivos enviados pelo link e ainda não registrados ficam no bucket (como na matrícula do fiador).
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

CREATE OR REPLACE FUNCTION public.locacao_pre_faltando(_l public.locacoes)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE _f text[] := ARRAY[]::text[];
BEGIN
  -- t_8f09d406: tipo do imóvel (condomínio, casa de rua ou comercial).
  IF _l.imovel_tipo IS NULL THEN _f := array_append(_f, 'tipo do imóvel'); END IF;
  IF coalesce(_l.ficha->>'cep', '') !~ '^[0-9]{5}-?[0-9]{3}$' THEN _f := array_append(_f, 'CEP'); END IF;
  IF length(btrim(coalesce(_l.endereco, ''))) < 8 THEN _f := array_append(_f, 'endereço do imóvel'); END IF;
  IF _l.aluguel IS NULL THEN _f := array_append(_f, 'aluguel'); END IF;
  _f := _f || public.locacao_pre_parte_faltando('locatario', _l.garantia, _l.candidato);
  _f := _f || public.locacao_pre_parte_faltando('fiador', _l.garantia, _l.ficha->'fiador');
  IF _l.garantia = 'outras' AND length(btrim(coalesce(_l.ficha->>'garantia_outra', ''))) < 3 THEN
    _f := array_append(_f, 'observação da garantia');
  END IF;
  RETURN _f;
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_salvar_pre(_id uuid, _dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id); _cand jsonb; _ficha jsonb; _cap uuid; _sem boolean;
  _antes boolean := _l.sem_administracao;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['pre_analise'], 'corretor');
  IF _dados IS NULL OR jsonb_typeof(_dados) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_dados) k WHERE k NOT IN
     ('candidato', 'endereco', 'tipo', 'garantia', 'aluguel', 'condominio', 'iptu', 'taxa_adm', 'parceria', 'ficha', 'captador_id',
      'sem_administracao')) THEN
    RAISE EXCEPTION 'Campos inválidos' USING ERRCODE = '22023';
  END IF;
  _cand := coalesce(_dados->'candidato', _l.candidato);
  IF jsonb_typeof(_cand) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(_cand) e
     WHERE e.key NOT IN ('cpf', 'nome', 'nascimento', 'telefone', 'email', 'renda') OR jsonb_typeof(e.value) NOT IN ('string', 'null')
        OR length(coalesce(e.value #>> '{}', '')) > 200
        OR (e.key = 'renda' AND coalesce(e.value #>> '{}', '') <> '' AND NOT public.locacao_renda_ok(e.value #>> '{}'))) THEN
    RAISE EXCEPTION 'Dados do candidato inválidos' USING ERRCODE = '22023';
  END IF;
  _ficha := CASE WHEN _dados ? 'ficha' THEN _dados->'ficha' ELSE _l.ficha END;
  IF NOT public.locacao_ficha_ok(_ficha) THEN
    RAISE EXCEPTION 'Dados da ficha inválidos' USING ERRCODE = '22023';
  END IF;
  _ficha := jsonb_strip_nulls(_ficha);
  IF _dados ? 'captador_id' THEN
    _cap := nullif(_dados->>'captador_id', '')::uuid;
    IF _cap IS NOT NULL AND NOT public.locacao_membro_ativo(_cap, _l.organization_id) THEN
      RAISE EXCEPTION 'Captador não pertence a esta imobiliária.' USING ERRCODE = '42501';
    END IF;
  ELSE
    _cap := _l.captador_id;
  END IF;
  -- t_ec2962bd: sem administração grava taxa 0 explícita; voltando para "com" sem taxa informada, 10%.
  _sem := CASE WHEN _dados ? 'sem_administracao' THEN coalesce((_dados->>'sem_administracao')::boolean, false)
               ELSE _l.sem_administracao END;
  UPDATE public.locacoes SET candidato = _cand,
    endereco = CASE WHEN _dados ? 'endereco' THEN nullif(btrim(_dados->>'endereco'), '') ELSE endereco END,
    tipo = coalesce(_dados->>'tipo', tipo), garantia = coalesce(_dados->>'garantia', garantia),
    aluguel = CASE WHEN _dados ? 'aluguel' THEN nullif((_dados->>'aluguel')::numeric, 0) ELSE aluguel END,
    condominio = coalesce((_dados->>'condominio')::numeric, condominio), iptu = coalesce((_dados->>'iptu')::numeric, iptu),
    taxa_adm = CASE WHEN _sem THEN 0
                    ELSE coalesce((_dados->>'taxa_adm')::numeric, CASE WHEN sem_administracao THEN 10 ELSE taxa_adm END) END,
    sem_administracao = _sem, parceria = coalesce((_dados->>'parceria')::boolean, parceria),
    ficha = _ficha, captador_id = _cap, atualizado_em = now()
   WHERE id = _id RETURNING * INTO _l;
  IF _l.sem_administracao IS DISTINCT FROM _antes THEN
    PERFORM public.locacao_evento(_l, 'corretor', CASE WHEN _l.sem_administracao
      THEN 'Marcada sem administração (intermediação: 1 aluguel)' ELSE 'Marcada com administração (taxa '
        || trim(to_char(_l.taxa_adm, 'FM990.99')) || '%)' END);
  END IF;
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR check_violation THEN
  RAISE EXCEPTION 'Valor inválido na pré-análise' USING ERRCODE = '22023';
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_documento_preparar(_id uuid, _item text, _ext text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id);
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');
  IF _item IS NULL OR NOT (CASE WHEN _l.etapa = 'pre_analise'
       THEN _item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN
    RAISE EXCEPTION 'Documento fora da lista desta garantia.' USING ERRCODE = '22023';
  END IF;
  IF _ext IS NULL OR _ext NOT IN ('pdf', 'jpg', 'jpeg', 'png', 'webp') THEN
    RAISE EXCEPTION 'Tipo de arquivo não aceito (PDF ou imagem).' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('path', _l.organization_id::text || '/' || _l.id::text || '/' || gen_random_uuid()::text || '.' || _ext);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_documento_registrar(_id uuid, _item text, _path text, _nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id); _d uuid;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');
  IF _item IS NULL OR NOT (CASE WHEN _l.etapa = 'pre_analise'
       THEN _item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN
    RAISE EXCEPTION 'Documento fora da lista desta garantia.' USING ERRCODE = '22023';
  END IF;
  IF _path IS NULL OR _path !~ ('^' || _l.organization_id::text || '/' || _l.id::text || '/[0-9a-f-]{36}[.](pdf|jpg|jpeg|png|webp)$')
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'locacao-documentos' AND o.name = _path) THEN
    RAISE EXCEPTION 'Arquivo não encontrado.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.locacao_documentos WHERE storage_path = _path) THEN
    RAISE EXCEPTION 'Arquivo já registrado.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.locacao_documentos (organization_id, locacao_id, item, storage_path, nome_arquivo, enviado_por)
  VALUES (_l.organization_id, _l.id, _item, _path, left(coalesce(nullif(btrim(_nome), ''), 'arquivo'), 200), auth.uid())
  RETURNING id INTO _d;
  PERFORM public.locacao_evento(_l, 'corretor', 'Documento anexado: ' || _item);
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN jsonb_build_object('id', _d);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_documento_remover(_doc uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _d public.locacao_documentos; _l public.locacoes;
BEGIN
  SELECT * INTO _d FROM public.locacao_documentos WHERE id = _doc AND removido_em IS NULL;
  IF _d.id IS NULL THEN RAISE EXCEPTION 'Documento não encontrado.' USING ERRCODE = '22023'; END IF;
  _l := public.locacao_pega(_d.locacao_id);
  IF _l.etapa = 'pre_analise' AND _d.item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l) THEN
    PERFORM public.locacao_exige(_l, ARRAY['pre_analise'], 'corretor');
  ELSE
    PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  END IF;
  UPDATE public.locacao_documentos SET removido_em = now() WHERE id = _doc;
  PERFORM public.locacao_evento(_l, 'corretor', 'Documento removido: ' || _d.item);
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_links_lista(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _id AND organization_id = public.locacao_ctx();
  IF _l.id IS NULL OR NOT public.locacao_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a esta locação.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('modo', coalesce((SELECT modo FROM public.locacao_pre_modos WHERE locacao_id = _id), 'corretor'),
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('parte', parte, 'status', status,
      'expira_em', expira_em, 'enviado_em', enviado_em, 'dados', dados,
      'arquivos', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', 'Matrícula (anexo opcional)', 'nome', a.nome)), '[]'::jsonb)
        FROM public.locacao_pre_link_arquivos a WHERE a.link_id = k.id AND a.registrado_em IS NOT NULL)) ORDER BY parte), '[]'::jsonb)
      FROM public.locacao_pre_links k WHERE locacao_id = _id));
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_ler(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id AND organization_id = _k.organization_id;
  RETURN jsonb_build_object('ok', true, 'parte', _k.parte, 'status', _k.status, 'dados', _k.dados,
    'expira_em', _k.expira_em, 'garantia', _l.garantia,
    'pede_renda', _k.parte = 'fiador' OR _l.garantia IN ('caucao', 'fiador'),
    'anexo_matricula', _k.parte = 'fiador' AND public.locacao_pre_item_matricula(_l) IS NOT NULL,
    'arquivos', (SELECT coalesce(jsonb_agg(a.nome ORDER BY a.registrado_em), '[]'::jsonb)
      FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL));
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_salvar(_token text, _ip_hash text, _dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _e record; _v text;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL OR _dados IS NULL OR jsonb_typeof(_dados) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(_dados)) > 10 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  FOR _e IN SELECT key, value FROM jsonb_each(_dados) LOOP
    IF jsonb_typeof(_e.value) <> 'string' OR NOT (_e.key = ANY (CASE _k.parte
         WHEN 'locatario' THEN ARRAY['cpf', 'nome', 'nascimento', 'telefone', 'email', 'renda']
         ELSE ARRAY['nome', 'cpf', 'renda', 'matricula'] END)) THEN
      RETURN jsonb_build_object('ok', false);
    END IF;
    _v := btrim(_e.value #>> '{}');
    IF length(_v) > 200 OR (_v <> '' AND ((_e.key = 'renda' AND NOT public.locacao_renda_ok(_v))
        OR (_e.key = 'nascimento' AND NOT public.locacao_data_ok(_v)))) THEN
      RETURN jsonb_build_object('ok', false);
    END IF;
  END LOOP;
  UPDATE public.locacao_pre_links SET dados = dados || _dados, status = 'em_preenchimento'
    WHERE id = _k.id AND status <> 'enviado';
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_preparar(_token text, _ip_hash text, _ext text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes; _path text;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL OR _k.parte <> 'fiador' THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id;
  IF _ext IS NULL OR _ext NOT IN ('pdf', 'jpg', 'jpeg', 'png', 'webp') OR public.locacao_pre_item_matricula(_l) IS NULL
    OR (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id) >= 5 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  _path := _k.organization_id::text || '/' || _k.locacao_id::text || '/pre-fiador/' || gen_random_uuid()::text || '.' || _ext;
  INSERT INTO public.locacao_pre_link_arquivos(link_id, organization_id, path) VALUES (_k.id, _k.organization_id, _path);
  UPDATE public.locacao_pre_links SET status = 'em_preenchimento' WHERE id = _k.id;
  RETURN jsonb_build_object('ok', true, 'path', _path);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_registrar(_token text, _ip_hash text, _path text, _nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL OR _nome IS NULL OR length(btrim(_nome)) NOT BETWEEN 1 AND 200
    OR NOT EXISTS (SELECT 1 FROM public.locacao_pre_link_arquivos a JOIN storage.objects o
      ON o.bucket_id = 'locacao-documentos' AND o.name = a.path
      WHERE a.link_id = _k.id AND a.path = _path AND a.registrado_em IS NULL AND a.criado_em > now() - interval '2 hours') THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  UPDATE public.locacao_pre_link_arquivos SET nome = _nome, registrado_em = now()
    WHERE link_id = _k.id AND path = _path AND registrado_em IS NULL;
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_enviar(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes; _alvo jsonb; _c text; _item text; _f text[];
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id AND organization_id = _k.organization_id FOR UPDATE;
  SELECT * INTO _k FROM public.locacao_pre_links WHERE id = _k.id FOR UPDATE;
  IF _k.id IS NULL OR _k.status = 'enviado' OR _k.expira_em <= now() THEN RETURN jsonb_build_object('ok', false); END IF;
  _f := public.locacao_pre_parte_faltando(_k.parte, _l.garantia, _k.dados);
  IF cardinality(_f) > 0 THEN RETURN jsonb_build_object('ok', false, 'faltando', to_jsonb(_f)); END IF;
  _alvo := CASE WHEN _k.parte = 'locatario' THEN _l.candidato ELSE coalesce(_l.ficha->'fiador', '{}'::jsonb) END;
  FOR _c IN SELECT unnest(CASE WHEN _k.parte = 'locatario' THEN ARRAY['cpf', 'nome', 'nascimento', 'telefone', 'email', 'renda']
                               ELSE ARRAY['nome', 'cpf', 'renda', 'matricula'] END) LOOP
    IF btrim(coalesce(_alvo->>_c, '')) = '' AND btrim(coalesce(_k.dados->>_c, '')) <> '' THEN
      _alvo := _alvo || jsonb_build_object(_c, btrim(_k.dados->>_c));
    END IF;
  END LOOP;
  IF _k.parte = 'locatario' THEN
    UPDATE public.locacoes SET candidato = _alvo, atualizado_em = now() WHERE id = _l.id;
  ELSE
    UPDATE public.locacoes SET ficha = ficha || jsonb_build_object('fiador', _alvo), atualizado_em = now() WHERE id = _l.id;
    _item := public.locacao_pre_item_matricula(_l);
    IF _item IS NOT NULL THEN
      INSERT INTO public.locacao_documentos(organization_id, locacao_id, item, storage_path, nome_arquivo)
        SELECT _l.organization_id, _l.id, _item, a.path, left(coalesce(nullif(btrim(a.nome), ''), 'arquivo'), 200)
          FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL;
    END IF;
  END IF;
  UPDATE public.locacao_pre_links SET status = 'enviado', enviado_em = now() WHERE id = _k.id;
  PERFORM public.locacao_evento(_l, 'corretor', 'Link do cliente: ' || CASE _k.parte WHEN 'locatario' THEN 'locatário'
    ELSE 'fiador' END || ' enviou os dados da pré-aprovação');
  RETURN jsonb_build_object('ok', true);
END $function$;


DROP FUNCTION public.locacao_pre_renda_msg(public.locacoes);
DROP FUNCTION public.locacao_pre_renda_tipo_ok(public.locacoes, text);
DROP FUNCTION public.locacao_pre_renda_ativos(public.locacoes);
DROP FUNCTION public.locacao_pre_renda_completa(public.locacoes);
DROP FUNCTION public.locacao_pre_exige_renda(public.locacoes);
DROP FUNCTION public.locacao_pre_item_renda(public.locacoes);
ALTER TABLE public.locacoes DROP COLUMN pre_renda_tipo, DROP COLUMN pre_renda_dispensada;
COMMIT;
