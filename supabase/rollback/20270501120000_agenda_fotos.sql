-- Executar isoladamente, antes de qualquer uso novo. Nunca forçar a volta.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN PERFORM pg_advisory_xact_lock(6238,1); END $$;
LOCK TABLE public.photo_settings,public.photo_agenda,public.photo_sessions,public.photo_vouchers,public.photo_penalidades IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.photo_settings WHERE agenda_usada OR agenda_automatica)
     OR EXISTS (SELECT FROM public.photo_agenda WHERE grupo IS NOT NULL)
     OR EXISTS (SELECT FROM public.photo_sessions a JOIN public.photo_sessions b
       ON a.organization_id=b.organization_id AND a.id<b.id AND tstzrange(a.inicio,a.ocupa_ate) && tstzrange(b.inicio,b.ocupa_ate)
       WHERE a.status NOT IN ('cancelada','recusada') AND b.status NOT IN ('cancelada','recusada')) THEN
    RAISE EXCEPTION 'Agenda em uso; manter estrutura e corrigir adiante' USING ERRCODE='55000';
  END IF;
END $$;
ALTER TABLE public.photo_sessions ADD CONSTRAINT photo_sessions_sem_choque
  EXCLUDE USING gist (organization_id WITH =, tstzrange(inicio, ocupa_ate) WITH &&)
  WHERE (status NOT IN ('cancelada','recusada'));
ALTER TABLE public.photo_sessions DROP CONSTRAINT photo_sessions_intervalo_real;

CREATE OR REPLACE FUNCTION public.photo_org_ativa()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sem sessao' USING ERRCODE = '42501'; END IF;
  _org := public.current_org_id();
  IF _org IS NULL OR NOT public.photo_modulo_ligado(_org) THEN
    RAISE EXCEPTION 'Modulo Agendar fotos desligado' USING ERRCODE = '42501';
  END IF;
  RETURN _org;
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_avisar_evento(_s photo_sessions, _evento text, _papel text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _t jsonb := public.photo_texto_aviso(_s, _evento, _papel); _u uuid;
BEGIN
  FOREACH _u IN ARRAY public.photo_destinos_aviso(_s, _evento) LOOP
    PERFORM public.photo_avisar(_s.organization_id, _u, _s.capture_id, 'foto_' || _evento, _t->>'titulo', _t->>'mensagem');
  END LOOP;
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_aviso_para_envio(_session uuid, _evento text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa(); _s public.photo_sessions;
  _h public.photo_history; _papel text; _t jsonb;
BEGIN
  IF _evento IS NULL OR _evento NOT IN ('marcada', 'confirmada', 'recusada', 'desmarcada') THEN
    RAISE EXCEPTION 'Evento invalido' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org;
  IF _s.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO _h FROM public.photo_history WHERE session_id = _session AND organization_id = _org
   ORDER BY id DESC LIMIT 1;
  IF _h.id IS NULL OR _h.acao <> _evento OR _h.ator_id IS DISTINCT FROM _uid
     OR _h.created_at < now() - interval '2 minutes' THEN
    RETURN NULL;
  END IF;
  _papel := _h.payload->>'papel';
  _t := public.photo_texto_aviso(_s, _evento, _papel);
  RETURN jsonb_build_object('organization_id', _org, 'capture_id', _s.capture_id, 'tipo', 'foto_' || _evento,
    'titulo', _t->>'titulo', 'mensagem', _t->>'mensagem',
    'destinos', coalesce((SELECT jsonb_agg(d) FROM unnest(public.photo_destinos_aviso(_s, _evento)) d
                           WHERE d IS DISTINCT FROM _uid), '[]'::jsonb));
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_texto_aviso(_s photo_sessions, _evento text, _papel text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE _evento
    WHEN 'marcada' THEN jsonb_build_object('titulo', 'Nova sessão de fotos para confirmar', 'mensagem',
      coalesce((SELECT nome FROM public.profiles WHERE id = _s.corretor_id), 'Um corretor') || ' pediu fotos para '
      || public.photo_quando(_s.inicio)
      || coalesce(' — ' || (SELECT public.photo_imovel_label(c) FROM public.exclusive_captures c WHERE c.id = _s.capture_id), '')
      || CASE WHEN _s.voucher_id IS NULL THEN ' (sem voucher)' ELSE ' (com voucher)' END || '. Confirme ou recuse na sua agenda.')
    WHEN 'confirmada' THEN jsonb_build_object('titulo', 'Sessão de fotos confirmada', 'mensagem',
      'O fotógrafo confirmou sua sessão de ' || public.photo_quando(_s.inicio) || '.')
    WHEN 'recusada' THEN jsonb_build_object('titulo', 'Sessão de fotos recusada', 'mensagem',
      'O fotógrafo recusou sua sessão de ' || public.photo_quando(_s.inicio)
      || coalesce(' (motivo: ' || _s.motivo_cancelamento || ')', '')
      || CASE WHEN _s.voucher_id IS NOT NULL THEN '. O voucher voltou para você.' ELSE '.' END
      || ' Escolha outro horário.')
    WHEN 'desmarcada' THEN jsonb_build_object('titulo', 'Sessão de fotos desmarcada', 'mensagem',
      'A sessão de ' || public.photo_quando(_s.inicio) || ' foi desmarcada'
      || CASE _papel WHEN 'fotografo' THEN ' pelo fotógrafo' WHEN 'admin' THEN ' pela administração'
                     ELSE ' pelo corretor' END
      || coalesce(' (motivo: ' || _s.motivo_cancelamento || ')', '') || '.')
  END
$function$
;

CREATE OR REPLACE FUNCTION public.photo_agendar(_capture uuid, _inicio timestamp with time zone, _voucher uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _org uuid := public.photo_org_ativa();
  _fot uuid;
  _cap public.exclusive_captures;
  _v public.photo_vouchers;
  _s public.photo_sessions;
  _bloq timestamptz;
  _fim timestamptz;
BEGIN
  -- t_00c1173c: segue a chave do módulo para a pessoa (desligada para o só-Locação).
  IF NOT public.vouchers_fotos_enabled() THEN
    RAISE EXCEPTION 'Modulo Agendar fotos desligado' USING ERRCODE = '42501';
  END IF;
  SELECT fotografo_id INTO _fot FROM public.photo_settings WHERE organization_id = _org;
  IF _fot IS NULL THEN RAISE EXCEPTION 'A imobiliaria ainda nao escolheu o fotografo' USING ERRCODE = '22023'; END IF;
  _bloq := public.photo_bloqueado_ate(_org, _uid);
  IF _bloq IS NOT NULL THEN
    RAISE EXCEPTION 'Agendamento bloqueado ate % (3 desmarcacoes em 30 dias)',
      to_char(_bloq AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') USING ERRCODE = '42501';
  END IF;
  IF _inicio IS NULL OR _inicio <= now() THEN RAISE EXCEPTION 'Escolha um horario futuro' USING ERRCODE = '22023'; END IF;
  _fim := _inicio + interval '2 hours';

  SELECT * INTO _cap FROM public.exclusive_captures WHERE id = _capture AND organization_id = _org FOR SHARE;
  -- coalesce: com captador_original_id nulo, "x = NULL" daria NULL e o IF deixaria passar.
  IF _cap.id IS NULL OR NOT coalesce(_cap.captor_id = _uid OR _cap.captador_original_id = _uid, false) THEN
    RAISE EXCEPTION 'So e possivel agendar fotos de imovel captado por voce' USING ERRCODE = '42501';
  END IF;
  IF _cap.status <> 'aprovada' OR _cap.discarded_at IS NOT NULL OR _cap.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'A captacao precisa estar aprovada (assinada) e ativa' USING ERRCODE = '22023';
  END IF;

  -- Horário dentro de uma faixa livre do fotógrafo e fora de bloqueios.
  IF NOT EXISTS (SELECT 1 FROM public.photo_agenda w WHERE w.organization_id = _org AND w.fotografo_id = _fot
                    AND w.tipo = 'livre' AND w.inicio <= _inicio AND w.fim >= _fim)
     OR EXISTS (SELECT 1 FROM public.photo_agenda b WHERE b.organization_id = _org AND b.tipo = 'bloqueio'
                    AND tstzrange(b.inicio, b.fim) && tstzrange(_inicio, _fim)) THEN
    RAISE EXCEPTION 'Horario fora da agenda liberada do fotografo' USING ERRCODE = '22023';
  END IF;

  IF _voucher IS NOT NULL THEN
    SELECT * INTO _v FROM public.photo_vouchers WHERE id = _voucher AND organization_id = _org FOR UPDATE;
    IF _v.id IS NULL OR _v.corretor_id <> _uid THEN
      RAISE EXCEPTION 'Voucher nao encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF _v.status <> 'disponivel' THEN RAISE EXCEPTION 'Este voucher nao esta disponivel' USING ERRCODE = '22023'; END IF;
    IF _v.vence_em < public.photo_hoje() OR (_inicio AT TIME ZONE 'America/Sao_Paulo')::date > _v.vence_em THEN
      RAISE EXCEPTION 'A sessao precisa ser ate % (validade do voucher)', to_char(_v.vence_em, 'DD/MM/YYYY')
        USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.photo_sessions s WHERE s.capture_id = _capture
                  AND s.voucher_id IS NOT NULL AND s.status NOT IN ('cancelada', 'recusada')) THEN
      RAISE EXCEPTION 'Este imovel ja usou um voucher (1 por imovel)' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.photo_sessions s WHERE s.capture_id = _capture AND s.status IN ('aguardando', 'confirmada')) THEN
    RAISE EXCEPTION 'Este imovel ja tem uma sessao marcada' USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO public.photo_sessions (organization_id, fotografo_id, corretor_id, capture_id, voucher_id,
      inicio, fim, ocupa_ate, paga_por, created_by)
    VALUES (_org, _fot, _uid, _capture, _voucher, _inicio, _fim, _fim + interval '1 hour',
      CASE WHEN _voucher IS NULL THEN 'corretor' ELSE 'imobiliaria' END, _uid)
    RETURNING * INTO _s;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'Horario indisponivel (sessao de 2 h + 1 h de intervalo)' USING ERRCODE = '23P01';
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Imovel ou voucher ja usado em outra sessao' USING ERRCODE = '23505';
  END;
  IF _voucher IS NOT NULL THEN
    UPDATE public.photo_vouchers SET status = 'agendado' WHERE id = _voucher;
  END IF;
  INSERT INTO public.photo_history (organization_id, session_id, voucher_id, ator_id, acao, payload)
  VALUES (_org, _s.id, _voucher, _uid, 'marcada', jsonb_build_object('inicio', _inicio, 'capture_id', _capture));
  PERFORM public.photo_avisar_evento(_s, 'marcada');
  RETURN _s.id;
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_configurar(_fotografo uuid, _valor numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa();
BEGIN
  IF NOT public.photo_eh_admin(_uid) THEN RAISE EXCEPTION 'Apenas o admin configura' USING ERRCODE = '42501'; END IF;
  IF _valor IS NULL OR _valor < 0 OR _valor > 100000 THEN
    RAISE EXCEPTION 'Valor por sessao invalido' USING ERRCODE = '22023';
  END IF;
  IF _fotografo IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.profiles p WHERE p.id = _fotografo AND p.ativo IS TRUE
          AND (p.organization_id = _org OR EXISTS (SELECT 1 FROM public.organization_members m
                WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo))
          AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org
                AND r.role IN ('staff', 'fotografo'))) THEN
    RAISE EXCEPTION 'O fotografo precisa ser um usuario staff ou fotografo ativo desta imobiliaria' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.photo_settings (organization_id, fotografo_id, valor_sessao, updated_at, updated_by)
  VALUES (_org, _fotografo, round(_valor, 2), now(), _uid)
  ON CONFLICT (organization_id) DO UPDATE
    SET fotografo_id = EXCLUDED.fotografo_id, valor_sessao = EXCLUDED.valor_sessao, updated_at = now(), updated_by = _uid;
  INSERT INTO public.photo_history (organization_id, ator_id, acao, payload)
  VALUES (_org, _uid, 'configuracao', jsonb_build_object('fotografo_id', _fotografo, 'valor_sessao', round(_valor, 2)));
  RETURN jsonb_build_object('fotografo_id', _fotografo, 'valor_sessao', round(_valor, 2));
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_responder(_session uuid, _confirmar boolean, _motivo text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa(); _s public.photo_sessions; _papel text;
BEGIN
  IF public.photo_eh_admin(_uid) THEN _papel := 'admin';
  ELSIF public.photo_eh_fotografo(_org, _uid) THEN _papel := 'fotografo';
  ELSE RAISE EXCEPTION 'Apenas o fotografo ou o admin confirmam' USING ERRCODE = '42501';
  END IF;
  IF _confirmar IS NULL THEN RAISE EXCEPTION 'Resposta invalida' USING ERRCODE = '22023'; END IF;
  IF _motivo IS NOT NULL AND char_length(_motivo) > 300 THEN RAISE EXCEPTION 'Motivo muito longo' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org FOR UPDATE;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Sessao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _s.status <> 'aguardando' THEN RAISE EXCEPTION 'So sessoes aguardando confirmacao' USING ERRCODE = '22023'; END IF;
  IF _confirmar THEN
    UPDATE public.photo_sessions SET status = 'confirmada', confirmada_em = now(), confirmada_por = _uid
     WHERE id = _session RETURNING * INTO _s;
  ELSE
    UPDATE public.photo_sessions SET status = 'recusada', cancelada_em = now(), cancelada_por = _uid,
      cancelada_papel = _papel, motivo_cancelamento = nullif(btrim(_motivo), '')
     WHERE id = _session RETURNING * INTO _s;
    IF _s.voucher_id IS NOT NULL THEN
      UPDATE public.photo_vouchers SET status = 'disponivel' WHERE id = _s.voucher_id AND status = 'agendado';
    END IF;
  END IF;
  INSERT INTO public.photo_history (organization_id, session_id, voucher_id, ator_id, acao, payload)
  VALUES (_org, _session, _s.voucher_id, _uid, CASE WHEN _confirmar THEN 'confirmada' ELSE 'recusada' END,
    jsonb_build_object('papel', _papel));
  PERFORM public.photo_avisar_evento(_s, CASE WHEN _confirmar THEN 'confirmada' ELSE 'recusada' END, _papel);
  RETURN _s.status;
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_marcar_feita(_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa(); _s public.photo_sessions; _valor numeric;
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org FOR UPDATE;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Sessao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _s.status NOT IN ('aguardando', 'confirmada') THEN RAISE EXCEPTION 'So sessoes marcadas podem virar feitas' USING ERRCODE = '22023'; END IF;
  IF _s.inicio > now() THEN RAISE EXCEPTION 'A sessao ainda nao comecou' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(valor_sessao, 0) INTO _valor FROM public.photo_settings WHERE organization_id = _org;
  UPDATE public.photo_sessions SET status = 'feita', feita_em = now(), feita_por = _uid,
    valor_congelado = coalesce(_valor, 0),
    cobranca_status = CASE WHEN _s.paga_por = 'corretor' THEN 'a_cobrar' END
   WHERE id = _session;
  IF _s.voucher_id IS NOT NULL THEN UPDATE public.photo_vouchers SET status = 'usado' WHERE id = _s.voucher_id; END IF;
  INSERT INTO public.photo_history (organization_id, session_id, voucher_id, ator_id, acao, payload)
  VALUES (_org, _session, _s.voucher_id, _uid, 'feita', jsonb_build_object('valor', coalesce(_valor, 0)));
  RETURN jsonb_build_object('valor_congelado', coalesce(_valor, 0));
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_marcar_cobrado(_session uuid, _cobrado boolean DEFAULT true)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa(); _s public.photo_sessions;
BEGIN
  IF NOT public.photo_eh_financeiro(_uid) THEN RAISE EXCEPTION 'Apenas o Financeiro ou o admin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org FOR UPDATE;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Sessao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _s.status <> 'feita' OR _s.paga_por <> 'corretor' THEN
    RAISE EXCEPTION 'So sessoes feitas sem voucher entram na cobranca' USING ERRCODE = '22023';
  END IF;
  UPDATE public.photo_sessions SET
    cobranca_status = CASE WHEN coalesce(_cobrado, true) THEN 'cobrado' ELSE 'a_cobrar' END,
    cobrado_em = CASE WHEN coalesce(_cobrado, true) THEN now() END,
    cobrado_por = CASE WHEN coalesce(_cobrado, true) THEN _uid END
   WHERE id = _session;
  INSERT INTO public.photo_history (organization_id, session_id, ator_id, acao, payload)
  VALUES (_org, _session, _uid, CASE WHEN coalesce(_cobrado, true) THEN 'cobrado' ELSE 'cobranca_reaberta' END, '{}'::jsonb);
  RETURN coalesce(_cobrado, true);
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_faixa_salvar(_tipo text, _inicio timestamp with time zone, _fim timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa(); _fot uuid; _id uuid;
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin mexem na agenda' USING ERRCODE = '42501';
  END IF;
  SELECT fotografo_id INTO _fot FROM public.photo_settings WHERE organization_id = _org;
  IF _fot IS NULL THEN RAISE EXCEPTION 'Escolha o fotografo nas configuracoes' USING ERRCODE = '22023'; END IF;
  IF _tipo IS NULL OR _tipo NOT IN ('livre', 'bloqueio') OR _inicio IS NULL OR _fim IS NULL
     OR _fim <= _inicio OR _fim - _inicio > interval '16 hours' THEN
    RAISE EXCEPTION 'Faixa invalida' USING ERRCODE = '22023';
  END IF;
  IF _fim <= now() THEN RAISE EXCEPTION 'Faixa no passado' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.photo_agenda (organization_id, fotografo_id, tipo, inicio, fim, criado_por)
  VALUES (_org, _fot, _tipo, _inicio, _fim, _uid) RETURNING id INTO _id;
  INSERT INTO public.photo_history (organization_id, ator_id, acao, payload)
  VALUES (_org, _uid, 'faixa_' || _tipo, jsonb_build_object('faixa_id', _id, 'inicio', _inicio, 'fim', _fim));
  RETURN _id;
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_faixa_remover(_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa();
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin mexem na agenda' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.photo_agenda WHERE id = _id AND organization_id = _org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Faixa nao encontrada' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.photo_history (organization_id, ator_id, acao, payload)
  VALUES (_org, _uid, 'faixa_removida', jsonb_build_object('faixa_id', _id));
  RETURN true;
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_desmarcar(_session uuid, _motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _org uuid := public.photo_org_ativa();
  _s public.photo_sessions;
  _papel text;
  _qtd int := 0;
  _bloq timestamptz;
BEGIN
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org FOR UPDATE;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Sessao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  -- O papel vem de quem está agindo sobre a sessão: o próprio corretor desmarcando a sua é "corretor",
  -- mesmo que também seja admin.
  IF _s.corretor_id = _uid THEN _papel := 'corretor';
  ELSIF public.photo_eh_admin(_uid) THEN _papel := 'admin';
  ELSIF public.photo_eh_fotografo(_org, _uid) THEN _papel := 'fotografo';
  ELSE RAISE EXCEPTION 'Sem permissao para desmarcar' USING ERRCODE = '42501';
  END IF;
  IF _s.status NOT IN ('aguardando', 'confirmada') THEN
    RAISE EXCEPTION 'So sessoes marcadas podem ser desmarcadas' USING ERRCODE = '22023';
  END IF;
  IF _motivo IS NOT NULL AND char_length(_motivo) > 300 THEN
    RAISE EXCEPTION 'Motivo muito longo' USING ERRCODE = '22023';
  END IF;

  UPDATE public.photo_sessions SET status = 'cancelada', cancelada_em = now(), cancelada_por = _uid,
    cancelada_papel = _papel, motivo_cancelamento = nullif(btrim(_motivo), '')
   WHERE id = _session RETURNING * INTO _s;
  IF _s.voucher_id IS NOT NULL THEN
    UPDATE public.photo_vouchers SET status = 'disponivel' WHERE id = _s.voucher_id AND status = 'agendado';
  END IF;

  IF _papel = ANY (public.photo_papeis_que_penalizam()) THEN
    -- Trava por corretor: duas desmarcações simultâneas não escapam da contagem.
    PERFORM pg_advisory_xact_lock(hashtextextended('photo_penalidade:' || _org || ':' || _s.corretor_id, 0));
    _qtd := public.photo_desmarcacoes_30d(_org, _s.corretor_id);
    IF _qtd >= 3 THEN
      _bloq := now() + interval '7 days';
      INSERT INTO public.photo_penalidades (organization_id, corretor_id, bloqueado_desde, bloqueado_ate)
      VALUES (_org, _s.corretor_id, now(), _bloq)
      ON CONFLICT (organization_id, corretor_id) DO UPDATE
        SET bloqueado_desde = EXCLUDED.bloqueado_desde, bloqueado_ate = EXCLUDED.bloqueado_ate;
    END IF;
  END IF;

  INSERT INTO public.photo_history (organization_id, session_id, voucher_id, ator_id, acao, payload)
  VALUES (_org, _session, _s.voucher_id, _uid, 'desmarcada',
    jsonb_build_object('papel', _papel, 'desmarcacoes_30d', _qtd, 'bloqueado_ate', _bloq));
  PERFORM public.photo_avisar_evento(_s, 'desmarcada', _papel);
  RETURN jsonb_build_object('papel', _papel, 'desmarcacoes_30d', _qtd, 'bloqueado_ate', _bloq);
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_staff_listar()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.photo_org_ativa();
BEGIN
  IF NOT public.photo_eh_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Apenas o admin configura' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome) ORDER BY p.nome)
    FROM public.profiles p
   WHERE (p.organization_id = _org OR EXISTS (SELECT 1 FROM public.organization_members m
            WHERE m.user_id = p.id AND m.organization_id = _org AND m.ativo)) AND p.ativo IS TRUE
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.organization_id = _org
            AND r.role IN ('staff', 'fotografo'))), '[]'::jsonb);
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_agenda_listar(_de date, _ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _org uuid := public.photo_org_ativa();
  _ini timestamptz; _fim timestamptz;
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin veem a agenda' USING ERRCODE = '42501';
  END IF;
  IF _de IS NULL OR _ate IS NULL OR _ate < _de OR _ate - _de > 400 THEN
    RAISE EXCEPTION 'Periodo invalido' USING ERRCODE = '22023';
  END IF;
  _ini := (_de::timestamp) AT TIME ZONE 'America/Sao_Paulo';
  _fim := ((_ate + 1)::timestamp) AT TIME ZONE 'America/Sao_Paulo';
  RETURN jsonb_build_object(
    'faixas', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'inicio', a.inicio, 'fim', a.fim)
        ORDER BY a.inicio) FROM public.photo_agenda a
       WHERE a.organization_id = _org AND a.fim > _ini AND a.inicio < _fim), '[]'::jsonb),
    'sessoes', coalesce((SELECT jsonb_agg(public.photo_sessao_json(s) ORDER BY s.inicio)
       FROM public.photo_sessions s WHERE s.organization_id = _org AND s.inicio >= _ini AND s.inicio < _fim), '[]'::jsonb));
END $function$
;

CREATE OR REPLACE FUNCTION public.photo_horarios_livres(_de date, _ate date)
 RETURNS SETOF timestamp with time zone
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.photo_org_ativa(); _fot uuid;
BEGIN
  IF _de IS NULL OR _ate IS NULL OR _ate < _de OR _ate - _de > 62 THEN
    RAISE EXCEPTION 'Periodo invalido' USING ERRCODE = '22023';
  END IF;
  SELECT fotografo_id INTO _fot FROM public.photo_settings WHERE organization_id = _org;
  IF _fot IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT DISTINCT c.t FROM public.photo_agenda w
   CROSS JOIN LATERAL generate_series(w.inicio, w.fim - interval '2 hours', interval '30 minutes') AS c(t)
   WHERE w.organization_id = _org AND w.fotografo_id = _fot AND w.tipo = 'livre'
     AND w.fim > ((_de::timestamp) AT TIME ZONE 'America/Sao_Paulo')
     AND w.inicio < (((_ate + 1)::timestamp) AT TIME ZONE 'America/Sao_Paulo')
     AND (c.t AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _de AND _ate
     AND c.t > now()
     AND NOT EXISTS (SELECT 1 FROM public.photo_agenda b
                      WHERE b.organization_id = _org AND b.tipo = 'bloqueio'
                        AND tstzrange(b.inicio, b.fim) && tstzrange(c.t, c.t + interval '2 hours'))
     AND NOT EXISTS (SELECT 1 FROM public.photo_sessions s
                      WHERE s.organization_id = _org AND s.status NOT IN ('cancelada', 'recusada')
                        AND tstzrange(s.inicio, s.ocupa_ate) && tstzrange(c.t, c.t + interval '3 hours'))
   ORDER BY c.t;
END $function$
;
DROP FUNCTION public.photo_grade;
DROP FUNCTION public.photo_abertos;
DROP FUNCTION public.photo_bloquear_dia;
DROP POLICY agenda_local ON public.photo_settings;
DROP POLICY agenda_local ON public.photo_agenda;
DROP POLICY agenda_local ON public.photo_sessions;
DROP POLICY agenda_local ON public.photo_vouchers;
DROP POLICY agenda_local ON public.photo_penalidades;
DROP FUNCTION foto_agenda.ativa;
DROP FUNCTION foto_agenda.habilitado;
DROP FUNCTION foto_agenda.designado;
DROP FUNCTION foto_agenda.leitura;
DROP FUNCTION foto_agenda.travar;
DROP FUNCTION foto_agenda.ocupacao;
DROP FUNCTION foto_agenda.destinos;
DROP FUNCTION foto_agenda.log;
DROP SCHEMA foto_agenda;
ALTER TABLE public.photo_agenda DROP COLUMN grupo;
ALTER TABLE public.photo_settings DROP COLUMN agenda_automatica,DROP COLUMN agenda_usada,DROP COLUMN agenda_pausada;
COMMIT;
