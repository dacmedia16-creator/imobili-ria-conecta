-- Rollback de 20270126120000_captador_creci_corretor (t_9e449a79).
-- Volta os 6 corpos EXATOS de produção (lidos por pg_get_functiondef em 02/12/2026, antes da migration),
-- apaga a RPC nova e a coluna testemunha_2_usuario_id. Testemunha 2 escolhida entre usuários some;
-- a avulsa (testemunha_2_manual) fica gravada mas é ignorada pelo resolvedor antigo no captador com CRECI.
-- PDFs gerados no modo novo deixam de valer para envio (gera de novo). Envelopes não são tocados.
BEGIN;
DROP FUNCTION IF EXISTS public.exclusive_testemunha_2_usuario_escolher(uuid, uuid);
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas_resolver(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _lider uuid; _gestor uuid; _origem text; _motivo text;
  _cor jsonb; _ges jsonb; _probs text[] := '{}'; _doc_at timestamptz; _doc_path text; _pdf_ok boolean := false;
  _papel_ok boolean; _lider_nome text;
  _sem_creci boolean; _cc uuid; _cc_origem text; _ctr jsonb; _dados text; _algum_creci boolean;
  _cap jsonb; _cap_prop boolean; _donos jsonb; _evitar jsonb; _conf text[]; _t1 jsonb;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Sem CRECI = vazio ou sem valor real (só zeros, ex.: 0000000000) — t_77132312.
  _sem_creci := public.creci_real(_c.broker_creci) IS NULL;

  -- Gestor da equipe: líder da equipe em que o corretor é membro (team_members.membro_id é único).
  SELECT t.lider_id INTO _lider FROM public.team_members tm
    JOIN public.teams t ON t.id = tm.team_id AND t.organization_id = _c.organization_id
    WHERE tm.membro_id = _c.captor_id AND tm.organization_id = _c.organization_id LIMIT 1;
  SELECT nullif(btrim(p.nome), '') INTO _lider_nome FROM public.profiles p WHERE p.id = _lider;

  _cap := public.exclusive_testemunha_pessoa(_c.captor_id, _c.organization_id, _c.broker_cpf);
  _cor := _cap;
  _donos := public.exclusive_proprietarios_evitar(_c.form_data);
  _cap_prop := public.exclusive_captador_proprietario(_c.form_data,
    coalesce(nullif(_cap->>'cpf', ''), _c.broker_cpf), coalesce(nullif(_cap->>'nome', ''), _c.broker_name));

  IF NOT _cap_prop AND NOT (_cor->>'ok')::boolean THEN
    _probs := _probs || format('Testemunha 1 (corretor%s): falta %s no cadastro',
      coalesce(' ' || nullif(_cor->>'nome', ''), ''),
      (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_cor->'falta') x));
  END IF;

  IF NOT _sem_creci THEN
    IF NOT _cap_prop THEN
      -- ===== Captador com CRECI: regra de t_e8078685 =====
      IF _c.testemunha_gestor_id IS NOT NULL THEN
        _gestor := _c.testemunha_gestor_id; _origem := 'escolhido';
      ELSIF _lider IS NOT NULL AND _lider <> _c.captor_id THEN
        _gestor := _lider; _origem := 'equipe';
      ELSIF _lider = _c.captor_id OR EXISTS (SELECT 1 FROM public.teams t
          WHERE t.lider_id = _c.captor_id AND t.organization_id = _c.organization_id) THEN
        _motivo := 'corretor_e_lider';
      ELSE
        _motivo := 'sem_equipe';
      END IF;
      IF _gestor IS NULL THEN
        _probs := _probs || CASE _motivo
          WHEN 'corretor_e_lider' THEN 'Testemunha 2: o corretor é o próprio líder da equipe. Escolha outro gestor ou team leader da imobiliária'
          ELSE 'Testemunha 2: o corretor não está em nenhuma equipe. Escolha um gestor ou team leader da imobiliária' END;
      ELSE
        _ges := public.exclusive_testemunha_pessoa(_gestor, _c.organization_id);
        _papel_ok := EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _gestor
          AND ur.organization_id = _c.organization_id AND ur.role IN ('gestor', 'team_leader'));
        IF _gestor = _c.captor_id THEN
          _ges := jsonb_set(jsonb_set(_ges, '{ok}', 'false'), '{falta}',
            (_ges->'falta') || '["ser outra pessoa (o corretor já é a testemunha 1)"]');
        ELSIF _origem = 'escolhido' AND NOT _papel_ok THEN
          _ges := jsonb_set(jsonb_set(_ges, '{ok}', 'false'), '{falta}',
            (_ges->'falta') || '["papel de gestor ou team leader"]');
        END IF;
        -- Parte do contrato não é testemunha: gestor que também é proprietário (t_77132312).
        _conf := public.exclusive_testemunha_conflitos(_ges, _donos);
        IF cardinality(_conf) > 0 THEN
          _ges := jsonb_set(jsonb_set(_ges, '{ok}', 'false'), '{falta}', (_ges->'falta') || to_jsonb(_conf));
        END IF;
        _ges := _ges || jsonb_build_object('origem', _origem);
        IF NOT (_ges->>'ok')::boolean THEN
          _probs := _probs || format('Testemunha 2 (%s%s): falta %s. Peça para completar o cadastro ou escolha outro gestor ou team leader',
            CASE _origem WHEN 'equipe' THEN 'gestor da equipe' ELSE 'escolhida' END,
            coalesce(' ' || nullif(_ges->>'nome', ''), ''),
            (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ges->'falta') x));
        END IF;
      END IF;
    END IF;
  ELSE
    -- ===== Captador SEM CRECI (t_e75b58c5) =====
    -- Corretor do contrato: o escolhido pelo staff ou o líder da equipe (nunca o próprio captador).
    IF _c.contrato_corretor_id IS NOT NULL AND _c.contrato_corretor_id <> _c.captor_id THEN
      _cc := _c.contrato_corretor_id; _cc_origem := 'escolhido';
    ELSIF _lider IS NOT NULL AND _lider <> _c.captor_id THEN
      _cc := _lider; _cc_origem := 'equipe';
    END IF;
    _ctr := public.exclusive_contrato_corretor_pessoa(_cc, _c.organization_id);
    IF _ctr IS NOT NULL THEN _ctr := _ctr || jsonb_build_object('origem', _cc_origem); END IF;
    IF _ctr IS NULL OR NOT (_ctr->>'ok')::boolean THEN
      _algum_creci := EXISTS (SELECT 1 FROM public.user_roles ur
        WHERE ur.organization_id = _c.organization_id AND ur.role IN ('gestor', 'team_leader')
          AND ur.user_id <> _c.captor_id
          AND (public.exclusive_contrato_corretor_pessoa(ur.user_id, _c.organization_id)->>'ok')::boolean);
      IF NOT _algum_creci THEN
        _probs := _probs || 'Corretor do contrato: o captador não tem CRECI e nenhum gestor ou team leader desta imobiliária tem CRECI e CPF válidos no cadastro. O contrato não pode ser gerado sem CRECI: cadastre o CRECI de um gestor/TL (ou do captador)'::text;
      ELSIF _ctr IS NULL THEN
        _probs := _probs || 'Corretor do contrato: o captador não tem CRECI e não está em equipe com líder. Escolha um gestor ou team leader com CRECI'::text;
      ELSE
        _probs := _probs || format('Corretor do contrato (%s%s): falta %s. Complete o cadastro ou escolha outro gestor ou team leader com CRECI',
          CASE _cc_origem WHEN 'equipe' THEN 'gestor da equipe' ELSE 'escolhido' END,
          coalesce(' ' || nullif(_ctr->>'nome', ''), ''),
          (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ctr->'falta') x));
      END IF;
    END IF;
  END IF;

  -- Quem nunca pode ser testemunha digitada: proprietários e o corretor do contrato.
  _evitar := _donos || CASE WHEN _ctr IS NOT NULL THEN jsonb_build_array(jsonb_build_object(
    'cpf', _ctr->>'cpf', 'email', _ctr->>'email', 'quem', 'não pode ser o corretor do contrato')) ELSE '[]'::jsonb END;

  IF _cap_prop THEN
    -- ===== Captador é proprietário: as duas testemunhas são digitadas (t_77132312) =====
    _evitar := _evitar || jsonb_build_array(jsonb_build_object('cpf', _cap->>'cpf', 'email', _cap->>'email',
      'quem', 'não pode ser o captador, que é proprietário'));
    _t1 := public.exclusive_testemunha_digitada(_c.testemunha_1_manual, _evitar);
    _ges := public.exclusive_testemunha_digitada(_c.testemunha_2_manual, _evitar
      || CASE WHEN _t1 IS NOT NULL THEN jsonb_build_array(jsonb_build_object('cpf', _t1->>'cpf',
        'email', _t1->>'email', 'quem', 'não pode ser a testemunha 1')) ELSE '[]'::jsonb END);
    IF _t1 IS NULL THEN
      _probs := _probs || 'Testemunha 1: o captador também é proprietário deste imóvel e não pode ser testemunha. Digite a testemunha 1 (nome, CPF e e-mail)'::text;
    ELSIF NOT (_t1->>'ok')::boolean THEN
      _probs := _probs || format('Testemunha 1 (digitada%s): falta %s', coalesce(' ' || nullif(_t1->>'nome', ''), ''),
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_t1->'falta') x));
    END IF;
    IF _ges IS NULL THEN
      _probs := _probs || 'Testemunha 2: o captador também é proprietário deste imóvel e não pode ser testemunha. Digite a testemunha 2 (nome, CPF e e-mail)'::text;
    ELSIF NOT (_ges->>'ok')::boolean THEN
      _probs := _probs || format('Testemunha 2 (digitada%s): falta %s', coalesce(' ' || nullif(_ges->>'nome', ''), ''),
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ges->'falta') x));
    END IF;
    _cor := coalesce(_t1, jsonb_build_object('id', NULL, 'nome', '', 'email', '', 'cpf', '', 'ok', false,
      'falta', jsonb_build_array('não informada'), 'origem', 'manual'));
    _gestor := NULL;
  ELSIF _sem_creci THEN
    -- Testemunha 2 digitada (t_e75b58c5): não pode ser o captador, o corretor do contrato nem proprietário.
    _ges := public.exclusive_testemunha_digitada(_c.testemunha_2_manual, jsonb_build_array(jsonb_build_object(
      'cpf', _cap->>'cpf', 'email', _cap->>'email', 'quem', 'o captador já é a testemunha 1')) || _evitar);
    IF _ges IS NULL THEN
      _probs := _probs || 'Testemunha 2: o captador não tem CRECI, então a testemunha 2 é digitada. Informe nome, CPF e e-mail'::text;
    ELSIF NOT (_ges->>'ok')::boolean THEN
      _probs := _probs || format('Testemunha 2 (digitada%s): falta %s',
        coalesce(' ' || nullif(_ges->>'nome', ''), ''),
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ges->'falta') x));
    END IF;
  END IF;

  IF _sem_creci THEN
    -- Impressão digital inclui o bloco corretor do contrato (nome, CPF, CRECI).
    _dados := md5(public.exclusive_testemunhas_assinatura(_cor, _ges) || '|' || coalesce(_ctr->>'nome', '')
      || '|' || coalesce(_ctr->>'cpf', '') || '|' || coalesce(_ctr->>'creci', ''));
  ELSE
    _dados := public.exclusive_testemunhas_assinatura(_cor, _ges);
  END IF;

  SELECT d.created_at, d.storage_path INTO _doc_at, _doc_path FROM public.exclusive_documents d
    WHERE d.capture_id = _id AND d.kind = 'gerado';
  _pdf_ok := _doc_at IS NOT NULL AND _c.testemunhas_pdf IS NOT NULL
    AND (_c.testemunhas_pdf->>'path') = _doc_path
    AND (_c.testemunhas_pdf->>'corretor_id')::uuid IS NOT DISTINCT FROM (CASE WHEN _cap_prop THEN NULL ELSE _c.captor_id END)
    AND (_c.testemunhas_pdf->>'gestor_id')::uuid IS NOT DISTINCT FROM _gestor
    AND (_c.testemunhas_pdf->>'contrato_id')::uuid IS NOT DISTINCT FROM (CASE WHEN _sem_creci THEN _cc END)
    AND (_c.testemunhas_pdf->>'dados') = _dados;

  RETURN jsonb_build_object(
    'aplica', EXISTS (SELECT 1 FROM public.clicksign_org_settings s
      WHERE s.organization_id = _c.organization_id AND s.enabled),
    'corretor', _cor,
    'gestor', _ges,
    'gestor_equipe', CASE WHEN _lider IS NOT NULL AND _lider <> _c.captor_id
      THEN jsonb_build_object('id', _lider, 'nome', coalesce(_lider_nome, '')) END,
    'motivo', _motivo,
    'escolhido', _c.testemunha_gestor_id IS NOT NULL,
    'problemas', to_jsonb(_probs),
    'ok', cardinality(_probs) = 0,
    'pdf_gerado', _doc_at IS NOT NULL,
    'pdf_ok', coalesce(_pdf_ok, false),
    'dados', _dados,
    'captador_proprietario', _cap_prop)
    || CASE WHEN _sem_creci THEN jsonb_build_object(
      'modo', 'sem_creci',
      'contrato', _ctr,
      'contrato_escolhido', _cc_origem = 'escolhido')
    ELSE jsonb_build_object('modo', 'padrao') END;
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_resolver(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas_resolver(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _acesso text := public.exclusive_testemunhas_acesso(_id); _r jsonb; _c public.exclusive_captures%ROWTYPE;
BEGIN
  IF _acesso IS NULL THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  _r := public.exclusive_testemunhas_resolver(_id);
  _r := jsonb_set(_r, '{corretor}', (_r->'corretor') - 'email');
  IF _r->'gestor' IS NOT NULL AND jsonb_typeof(_r->'gestor') = 'object' THEN
    _r := jsonb_set(_r, '{gestor}', (_r->'gestor') - 'email');
  END IF;
  IF jsonb_typeof(_r->'contrato') = 'object' THEN
    _r := jsonb_set(_r, '{contrato}', (_r->'contrato') - 'email');
  END IF;
  IF _acesso <> 'gerir' THEN
    _r := _r - 'dados';
    _r := jsonb_set(_r, '{corretor}', (_r->'corretor') - 'cpf');
    IF jsonb_typeof(_r->'gestor') = 'object' THEN
      _r := jsonb_set(_r, '{gestor}', (_r->'gestor') - 'cpf');
    END IF;
    IF jsonb_typeof(_r->'contrato') = 'object' THEN
      _r := jsonb_set(_r, '{contrato}', (_r->'contrato') - 'cpf');
    END IF;
  ELSIF _r->>'modo' = 'sem_creci' OR (_r->>'captador_proprietario')::boolean THEN
    -- Quem gere vê o que digitou (para corrigir), inclusive o e-mail.
    SELECT * INTO _c FROM public.exclusive_captures c WHERE c.id = _id;
    IF _c.testemunha_2_manual IS NOT NULL THEN _r := _r || jsonb_build_object('manual', _c.testemunha_2_manual); END IF;
    IF (_r->>'captador_proprietario')::boolean AND _c.testemunha_1_manual IS NOT NULL THEN
      _r := _r || jsonb_build_object('manual_1', _c.testemunha_1_manual);
    END IF;
  END IF;
  RETURN _r || jsonb_build_object('pode_gerir', _acesso = 'gerir');
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.exclusive_testemunha_gestor_escolher(_id uuid, _user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _p jsonb;
BEGIN
  IF coalesce(public.exclusive_testemunhas_acesso(_id), '') <> 'gerir' THEN
    RAISE EXCEPTION 'Apenas gestor, team leader, jurídico ou admin da imobiliária pode escolher a testemunha';
  END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF _c.manual OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL
     OR _c.status NOT IN ('rascunho', 'devolvida', 'enviada') THEN
    RAISE EXCEPTION 'A testemunha só pode ser trocada antes de o contrato ir para assinatura';
  END IF;
  IF EXISTS (SELECT 1 FROM public.clicksign_envelopes e WHERE e.capture_id = _id
      AND e.status IN ('sending', 'running')) THEN
    RAISE EXCEPTION 'Este contrato já está em envio ou em assinatura na Clicksign';
  END IF;
  IF _user IS NOT NULL THEN
    IF _user = _c.captor_id THEN
      RAISE EXCEPTION 'O corretor já é a testemunha 1: escolha outra pessoa';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _user
        AND ur.organization_id = _c.organization_id AND ur.role IN ('gestor', 'team_leader')) THEN
      RAISE EXCEPTION 'Escolha um gestor ou team leader desta imobiliária';
    END IF;
    _p := public.exclusive_testemunha_pessoa(_user, _c.organization_id);
    IF NOT (_p->>'ok')::boolean THEN
      RAISE EXCEPTION 'Cadastro incompleto para ser testemunha: falta %',
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_p->'falta') x);
    END IF;
  END IF;
  IF _user IS NOT DISTINCT FROM _c.testemunha_gestor_id THEN
    RETURN public.exclusive_testemunhas(_id);
  END IF;
  UPDATE public.exclusive_captures SET testemunha_gestor_id = _user WHERE id = _id;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, auth.uid(), 'testemunha_escolhida', CASE WHEN _user IS NULL
      THEN 'Testemunha 2: volta para o gestor da equipe'
      ELSE 'Testemunha 2: ' || (_p->>'nome') END);
  RETURN public.exclusive_testemunhas(_id);
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_gestor_escolher(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunha_gestor_escolher(uuid, uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.exclusive_testemunha_manual_salvar(_id uuid, _qual integer, _nome text, _cpf text, _email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _m jsonb; _r jsonb; _p jsonb; _prop boolean;
BEGIN
  IF _qual IS NULL OR _qual NOT IN (1, 2) THEN RAISE EXCEPTION 'Testemunha inválida'; END IF;
  _c := public.exclusive_testemunhas_editavel(_id);
  _r := public.exclusive_testemunhas_resolver(_id);
  _prop := coalesce((_r->>'captador_proprietario')::boolean, false);
  IF NOT _prop AND _r->>'modo' <> 'sem_creci' THEN
    RAISE EXCEPTION 'O captador tem CRECI: o contrato sai com ele e as testemunhas são as automáticas';
  END IF;
  IF _qual = 1 AND NOT _prop THEN
    RAISE EXCEPTION 'A testemunha 1 só é digitada quando o captador também é proprietário';
  END IF;
  IF coalesce(btrim(_nome), '') = '' AND coalesce(btrim(_cpf), '') = '' AND coalesce(btrim(_email), '') = '' THEN
    _m := NULL;
  ELSE
    IF length(coalesce(_nome, '')) > 200 OR length(coalesce(_cpf, '')) > 20 OR length(coalesce(_email, '')) > 254 THEN
      RAISE EXCEPTION 'Dados da testemunha % grandes demais', _qual;
    END IF;
    _m := jsonb_build_object('nome', btrim(regexp_replace(coalesce(_nome, ''), '\s+', ' ', 'g')),
      'cpf', regexp_replace(coalesce(_cpf, ''), '[^0-9]', '', 'g'), 'email', lower(btrim(coalesce(_email, ''))));
  END IF;
  IF _m IS NOT DISTINCT FROM (CASE _qual WHEN 1 THEN _c.testemunha_1_manual ELSE _c.testemunha_2_manual END) THEN
    RETURN public.exclusive_testemunhas(_id);
  END IF;
  IF _qual = 1 THEN
    UPDATE public.exclusive_captures SET testemunha_1_manual = _m WHERE id = _id;
  ELSE
    UPDATE public.exclusive_captures SET testemunha_2_manual = _m WHERE id = _id;
  END IF;
  IF _m IS NOT NULL THEN
    _r := public.exclusive_testemunhas_resolver(_id);
    _p := CASE _qual WHEN 1 THEN _r->'corretor' ELSE _r->'gestor' END;
    IF _p IS NULL OR jsonb_typeof(_p) <> 'object' OR NOT (_p->>'ok')::boolean THEN
      RAISE EXCEPTION 'Testemunha %: falta %', _qual,
        coalesce((SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_p->'falta') x), 'dados');
    END IF;
  END IF;
  -- Histórico só com o nome (sem CPF nem e-mail).
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, auth.uid(), 'testemunha_digitada', CASE WHEN _m IS NULL
      THEN format('Testemunha %s digitada: apagada', _qual)
      ELSE format('Testemunha %s digitada: %s', _qual, _m->>'nome') END);
  RETURN public.exclusive_testemunhas(_id);
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_manual_salvar(uuid, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunha_manual_salvar(uuid, integer, text, text, text) TO authenticated;
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas_fixar(_id uuid, _corretor uuid, _gestor uuid, _path text, _dados text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _r jsonb; _doc_at timestamptz; _doc_path text;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.exclusive_is_manager(_id, auth.uid()), false) THEN
    RAISE EXCEPTION 'Apenas gestor, team leader ou ADM pode gerar o contrato';
  END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF _c.status <> 'enviada' OR _c.manual THEN
    RAISE EXCEPTION 'O contrato só é gerado com a captação enviada ao gestor';
  END IF;
  SELECT created_at, storage_path INTO _doc_at, _doc_path FROM public.exclusive_documents
    WHERE capture_id = _id AND kind = 'gerado';
  IF _doc_at IS NULL THEN RAISE EXCEPTION 'Gere o contrato antes'; END IF;
  IF _path IS DISTINCT FROM _doc_path THEN
    RAISE EXCEPTION 'Outro PDF foi gerado ao mesmo tempo: gere o PDF de novo';
  END IF;
  _r := public.exclusive_testemunhas_resolver(_id);
  IF NOT (_r->>'ok')::boolean OR _corretor IS DISTINCT FROM (_r->'corretor'->>'id')::uuid
     OR _gestor IS DISTINCT FROM (_r->'gestor'->>'id')::uuid
     OR _dados IS DISTINCT FROM (_r->>'dados') THEN
    RAISE EXCEPTION 'As testemunhas ou o corretor do contrato mudaram ou estão incompletos: gere o PDF de novo';
  END IF;
  UPDATE public.exclusive_captures SET testemunhas_pdf = jsonb_build_object(
    'path', _doc_path, 'gerado_at', _doc_at, 'corretor_id', _corretor, 'gestor_id', _gestor,
    'dados', _dados, 'em', now())
    || CASE WHEN _r->>'modo' = 'sem_creci'
      THEN jsonb_build_object('contrato_id', (_r->'contrato'->>'id')::uuid) ELSE '{}'::jsonb END
  WHERE id = _id;
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_fixar(uuid, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas_fixar(uuid, uuid, uuid, text, text) TO authenticated;
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas_reset_captor()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.captor_id IS DISTINCT FROM OLD.captor_id THEN
    NEW.testemunha_gestor_id := NULL;
    NEW.testemunhas_pdf := NULL;
    NEW.contrato_corretor_id := NULL;
    NEW.testemunha_1_manual := NULL;
    NEW.testemunha_2_manual := NULL;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_reset_captor() FROM PUBLIC, anon, authenticated;
ALTER TABLE public.exclusive_captures DROP COLUMN IF EXISTS testemunha_2_usuario_id;
COMMIT;
