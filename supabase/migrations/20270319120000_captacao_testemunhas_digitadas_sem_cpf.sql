-- Captação: testemunhas DIGITADAS (1 e 2, e a avulsa) sem CPF (t_e0053841, SPEC t_79718a84, Fatia F4).
-- Decisão do MAX Principal (Denis avisado): toda testemunha digitada é só nome completo + e-mail; a
-- Clicksign pede CPF/nascimento à própria testemunha ao assinar. O PDF sai com o CPF dela em branco
-- (como o RG). CPF válido já gravado continua valendo (impresso e usado para "mesma pessoa"), então a
-- impressão digital dos PDFs já gerados não muda. "Mesma pessoa" das novas = mesmo e-mail.
-- Corpos gerados do pg_get_functiondef de produção/teste; únicas mudanças: a linha do CPF em
-- exclusive_testemunha_digitada e 4 textos do resolvedor que pediam CPF.
-- Rollback: supabase/rollback/20270319120000_captacao_testemunhas_digitadas_sem_cpf.rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.exclusive_testemunha_digitada(_m jsonb, _evitar jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE _falta text[] := '{}'; _nome text; _cpf text; _email text;
BEGIN
  IF _m IS NULL OR jsonb_typeof(_m) <> 'object' THEN RETURN NULL; END IF;
  _nome := btrim(regexp_replace(coalesce(_m->>'nome', ''), '\s+', ' ', 'g'));
  _cpf := regexp_replace(coalesce(_m->>'cpf', ''), '[^0-9]', '', 'g');
  _email := lower(btrim(coalesce(_m->>'email', '')));
  IF _nome !~ '^\S+\s+\S+' THEN _falta := _falta || 'nome com sobrenome'::text; END IF;
  -- t_e0053841 (F4): CPF não é mais pedido; só o válido (legado) é guardado.
  IF NOT public.exclusive_valid_cpf(_cpf) THEN _cpf := ''; END IF;
  IF _email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' THEN _falta := _falta || 'e-mail válido'::text; END IF;
  _falta := _falta || public.exclusive_testemunha_conflitos(
    jsonb_build_object('cpf', _cpf, 'email', _email), _evitar);
  RETURN jsonb_build_object('id', NULL, 'nome', _nome, 'email', _email,
    'cpf', CASE WHEN public.exclusive_valid_cpf(_cpf) THEN _cpf ELSE '' END,
    'ok', cardinality(_falta) = 0, 'falta', to_jsonb(_falta), 'origem', 'manual');
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_digitada(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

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
  _novo boolean; _t1id uuid; _extra text[];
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
  -- t_9e449a79: captador com CRECI real e que não é proprietário assina como Corretor.
  _novo := NOT _sem_creci AND NOT _cap_prop;

  -- Captador sem CRECI (não proprietário) continua testemunha 1.
  IF _sem_creci AND NOT _cap_prop AND NOT (_cor->>'ok')::boolean THEN
    _probs := _probs || format('Testemunha 1 (corretor%s): falta %s no cadastro',
      coalesce(' ' || nullif(_cor->>'nome', ''), ''),
      (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_cor->'falta') x));
  END IF;

  IF _novo THEN
    -- ===== Captador COM CRECI (t_9e449a79): ele é o Corretor; testemunha 1 = gestor =====
    _ctr := _cap || jsonb_build_object('creci', public.creci_real(_c.broker_creci), 'origem', 'captador');
    IF NOT (_cap->>'ok')::boolean THEN
      _probs := _probs || format('Corretor (captador%s): falta %s no cadastro',
        coalesce(' ' || nullif(_cap->>'nome', ''), ''),
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_cap->'falta') x));
    END IF;
    IF _c.testemunha_gestor_id IS NOT NULL THEN
      _t1id := _c.testemunha_gestor_id; _origem := 'escolhido';
    ELSIF _lider IS NOT NULL AND _lider <> _c.captor_id THEN
      _t1id := _lider; _origem := 'equipe';
    ELSIF _lider = _c.captor_id OR EXISTS (SELECT 1 FROM public.teams t
        WHERE t.lider_id = _c.captor_id AND t.organization_id = _c.organization_id) THEN
      _motivo := 'corretor_e_lider';
    ELSE
      _motivo := 'sem_equipe';
    END IF;
    IF _t1id IS NULL THEN
      _cor := jsonb_build_object('id', NULL, 'nome', '', 'email', '', 'cpf', '', 'ok', false,
        'falta', jsonb_build_array('não definida'));
      _probs := _probs || CASE _motivo
        WHEN 'corretor_e_lider' THEN 'Testemunha 1: o captador é o próprio líder da equipe, então não há gestor da equipe para ser testemunha. Escolha um gestor ou team leader desta imobiliária'
        ELSE 'Testemunha 1: o captador não está em nenhuma equipe com líder. Escolha um gestor ou team leader desta imobiliária' END;
    ELSE
      _cor := public.exclusive_testemunha_pessoa(_t1id, _c.organization_id);
      _extra := '{}';
      IF _t1id = _c.captor_id THEN
        _extra := _extra || 'ser outra pessoa (o captador assina como Corretor)'::text;
      ELSIF _origem = 'escolhido' AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _t1id
          AND ur.organization_id = _c.organization_id AND ur.role IN ('gestor', 'team_leader')) THEN
        _extra := _extra || 'papel de gestor ou team leader'::text;
      END IF;
      _extra := _extra || public.exclusive_testemunha_conflitos(_cor, _donos);
      IF cardinality(_extra) > 0 THEN
        _cor := jsonb_set(jsonb_set(_cor, '{ok}', 'false'), '{falta}', (_cor->'falta') || to_jsonb(_extra));
      END IF;
      _cor := _cor || jsonb_build_object('origem', _origem);
      IF NOT (_cor->>'ok')::boolean THEN
        _probs := _probs || format('Testemunha 1 (%s%s): falta %s. Peça para completar o cadastro ou escolha outro gestor ou team leader',
          CASE _origem WHEN 'equipe' THEN 'gestor da equipe' ELSE 'escolhida' END,
          coalesce(' ' || nullif(_cor->>'nome', ''), ''),
          (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_cor->'falta') x));
      END IF;
    END IF;
  ELSIF _sem_creci THEN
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

  -- Quem nunca pode ser testemunha digitada: proprietários e quem assina como Corretor.
  _evitar := _donos || CASE WHEN _ctr IS NOT NULL THEN jsonb_build_array(jsonb_build_object(
    'cpf', _ctr->>'cpf', 'email', _ctr->>'email', 'quem', CASE WHEN _novo
      THEN 'não pode ser o captador, que assina como Corretor' ELSE 'não pode ser o corretor do contrato' END))
    ELSE '[]'::jsonb END;

  IF _cap_prop THEN
    -- ===== Captador é proprietário: as duas testemunhas são digitadas (t_77132312) =====
    _evitar := _evitar || jsonb_build_array(jsonb_build_object('cpf', _cap->>'cpf', 'email', _cap->>'email',
      'quem', 'não pode ser o captador, que é proprietário'));
    _t1 := public.exclusive_testemunha_digitada(_c.testemunha_1_manual, _evitar);
    _ges := public.exclusive_testemunha_digitada(_c.testemunha_2_manual, _evitar
      || CASE WHEN _t1 IS NOT NULL THEN jsonb_build_array(jsonb_build_object('cpf', _t1->>'cpf',
        'email', _t1->>'email', 'quem', 'não pode ser a testemunha 1')) ELSE '[]'::jsonb END);
    IF _t1 IS NULL THEN
      _probs := _probs || 'Testemunha 1: o captador também é proprietário deste imóvel e não pode ser testemunha. Digite a testemunha 1 (nome e e-mail)'::text;
    ELSIF NOT (_t1->>'ok')::boolean THEN
      _probs := _probs || format('Testemunha 1 (digitada%s): falta %s', coalesce(' ' || nullif(_t1->>'nome', ''), ''),
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_t1->'falta') x));
    END IF;
    IF _ges IS NULL THEN
      _probs := _probs || 'Testemunha 2: o captador também é proprietário deste imóvel e não pode ser testemunha. Digite a testemunha 2 (nome e e-mail)'::text;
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
      _probs := _probs || 'Testemunha 2: o captador não tem CRECI, então a testemunha 2 é digitada. Informe nome e e-mail'::text;
    ELSIF NOT (_ges->>'ok')::boolean THEN
      _probs := _probs || format('Testemunha 2 (digitada%s): falta %s',
        coalesce(' ' || nullif(_ges->>'nome', ''), ''),
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ges->'falta') x));
    END IF;
  ELSE
    -- ===== Captador COM CRECI (t_9e449a79): testemunha 2 = gestor/TL escolhido OU pessoa avulsa =====
    IF _c.testemunha_2_usuario_id IS NOT NULL THEN
      _gestor := _c.testemunha_2_usuario_id;
      _ges := public.exclusive_testemunha_pessoa(_gestor, _c.organization_id);
      _extra := '{}';
      IF _gestor = _c.captor_id THEN
        _extra := _extra || 'ser outra pessoa (o captador assina como Corretor)'::text;
      ELSIF _gestor IS NOT DISTINCT FROM _t1id THEN
        _extra := _extra || 'ser outra pessoa (já é a testemunha 1)'::text;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _gestor
          AND ur.organization_id = _c.organization_id AND ur.role IN ('gestor', 'team_leader')) THEN
        _extra := _extra || 'papel de gestor ou team leader'::text;
      END IF;
      _extra := _extra || public.exclusive_testemunha_conflitos(_ges, _donos);
      IF cardinality(_extra) > 0 THEN
        _ges := jsonb_set(jsonb_set(_ges, '{ok}', 'false'), '{falta}', (_ges->'falta') || to_jsonb(_extra));
      END IF;
      _ges := _ges || jsonb_build_object('origem', 'escolhido');
      IF NOT (_ges->>'ok')::boolean THEN
        _probs := _probs || format('Testemunha 2 (escolhida%s): falta %s. Peça para completar o cadastro ou escolha outra pessoa',
          coalesce(' ' || nullif(_ges->>'nome', ''), ''),
          (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ges->'falta') x));
      END IF;
    ELSE
      _ges := public.exclusive_testemunha_digitada(_c.testemunha_2_manual, _evitar
        || CASE WHEN _t1id IS NOT NULL THEN jsonb_build_array(jsonb_build_object('cpf', _cor->>'cpf',
          'email', _cor->>'email', 'quem', 'não pode ser a testemunha 1')) ELSE '[]'::jsonb END);
      IF _ges IS NULL THEN
        _probs := _probs || 'Testemunha 2: escolha um gestor ou team leader desta imobiliária ou informe uma pessoa avulsa (nome completo e e-mail)'::text;
      ELSIF NOT (_ges->>'ok')::boolean THEN
        _probs := _probs || format('Testemunha 2 (avulsa%s): falta %s',
          coalesce(' ' || nullif(_ges->>'nome', ''), ''),
          (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_ges->'falta') x));
      END IF;
    END IF;
  END IF;

  IF _sem_creci THEN
    -- Impressão digital inclui o bloco corretor do contrato (nome, CPF, CRECI).
    _dados := md5(public.exclusive_testemunhas_assinatura(_cor, _ges) || '|' || coalesce(_ctr->>'nome', '')
      || '|' || coalesce(_ctr->>'cpf', '') || '|' || coalesce(_ctr->>'creci', ''));
  ELSIF _novo THEN
    -- Marca do modo novo: PDF gerado antes (captador como testemunha) nunca casa com esta.
    _dados := md5(public.exclusive_testemunhas_assinatura(_cor, _ges) || '|captador|' || coalesce(_ctr->>'nome', '')
      || '|' || coalesce(_ctr->>'cpf', '') || '|' || coalesce(_ctr->>'creci', ''));
  ELSE
    _dados := public.exclusive_testemunhas_assinatura(_cor, _ges);
  END IF;

  SELECT d.created_at, d.storage_path INTO _doc_at, _doc_path FROM public.exclusive_documents d
    WHERE d.capture_id = _id AND d.kind = 'gerado';
  _pdf_ok := _doc_at IS NOT NULL AND _c.testemunhas_pdf IS NOT NULL
    AND (_c.testemunhas_pdf->>'path') = _doc_path
    AND (_c.testemunhas_pdf->>'corretor_id')::uuid IS NOT DISTINCT FROM
      (CASE WHEN _cap_prop THEN NULL WHEN _novo THEN _t1id ELSE _c.captor_id END)
    AND (_c.testemunhas_pdf->>'gestor_id')::uuid IS NOT DISTINCT FROM _gestor
    AND (_c.testemunhas_pdf->>'contrato_id')::uuid IS NOT DISTINCT FROM
      (CASE WHEN _sem_creci THEN _cc WHEN _novo THEN _c.captor_id END)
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
    'captador_proprietario', _cap_prop,
    -- Nome do captador (nome do documento na Clicksign), em todos os modos.
    'captador_nome', coalesce(nullif(_cap->>'nome', ''), btrim(coalesce(_c.broker_name, ''))))
    || CASE WHEN _sem_creci THEN jsonb_build_object(
      'modo', 'sem_creci',
      'contrato', _ctr,
      'contrato_escolhido', _cc_origem = 'escolhido')
    WHEN _novo THEN jsonb_build_object('modo', 'captador_corretor', 'contrato', _ctr)
    ELSE jsonb_build_object('modo', 'padrao') END;
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_resolver(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas_resolver(uuid) TO service_role;

COMMIT;
