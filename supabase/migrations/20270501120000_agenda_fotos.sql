-- 6238 F1. Executar em transação. Não ativa a agenda automática.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.photo_settings, public.photo_agenda, public.photo_sessions IN ACCESS EXCLUSIVE MODE;
CREATE SCHEMA foto_agenda;
REVOKE ALL ON SCHEMA foto_agenda FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.photo_settings
  ADD COLUMN agenda_automatica boolean NOT NULL DEFAULT false,
  ADD COLUMN agenda_usada boolean NOT NULL DEFAULT false,
  ADD COLUMN agenda_pausada boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT photo_modo_seguro CHECK (agenda_automatica OR NOT (agenda_usada OR agenda_pausada));
ALTER TABLE public.photo_agenda ADD COLUMN grupo uuid;
-- Sem atualizar legados. A garantia adicional de 3h no modo antigo fica em photo_agendar
-- sob a mesma trava por imobiliária. Não há DML direto do cliente.
ALTER TABLE public.photo_sessions ADD CONSTRAINT photo_sessions_intervalo_real
  EXCLUDE USING gist (organization_id WITH =, tstzrange(inicio, fim) WITH &&)
  WHERE (status NOT IN ('cancelada','recusada'));
ALTER TABLE public.photo_sessions DROP CONSTRAINT photo_sessions_sem_choque;

CREATE FUNCTION foto_agenda.ativa(o uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.photo_settings WHERE organization_id=o AND agenda_automatica)
$$;
-- Chamadores já fixam o contexto. eh_so_locacao inclui Locação + Fotógrafo.
CREATE FUNCTION foto_agenda.habilitado(o uuid,u uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.profiles p JOIN public.organization_members m ON m.user_id=p.id
    JOIN public.organizations g ON g.id=m.organization_id
    WHERE p.id=u AND p.ativo AND m.organization_id=o AND m.ativo AND g.status='ativa')
    AND EXISTS(SELECT FROM public.user_roles r WHERE r.organization_id=o AND r.user_id=u)
    AND NOT public.eh_so_locacao(u)
$$;
CREATE FUNCTION foto_agenda.designado(o uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT fotografo_id FROM public.photo_settings WHERE organization_id=o
    AND public.photo_eh_fotografo(o,fotografo_id) AND foto_agenda.habilitado(o,fotografo_id)
$$;
CREATE FUNCTION foto_agenda.leitura() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path='' AS $$
  SELECT NOT foto_agenda.ativa(public.current_org_id()) OR
    (public.vouchers_fotos_enabled() AND foto_agenda.habilitado(public.current_org_id(),auth.uid()))
$$;
CREATE POLICY agenda_local ON public.photo_sessions AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT foto_agenda.leitura()));
CREATE POLICY agenda_local ON public.photo_vouchers AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT foto_agenda.leitura()));
CREATE POLICY agenda_local ON public.photo_agenda AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT foto_agenda.leitura()));
CREATE POLICY agenda_local ON public.photo_settings AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT foto_agenda.leitura()));
CREATE POLICY agenda_local ON public.photo_penalidades AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT foto_agenda.leitura()));

-- Ordem: barreira de reversão, imobiliária (mesmo sem configuração), configuração,
-- sessão ou captação, voucher, penalidade. Depois da espera, nova leitura em READ COMMITTED.
CREATE FUNCTION foto_agenda.travar(nova_vaga boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE o uuid; cfg public.photo_settings;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(6238,1);
  o := public.current_org_id();
  IF o IS NULL OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Contexto de agenda inválido' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('photo_agenda:'||o,0));
  SELECT * INTO cfg FROM public.photo_settings WHERE organization_id=o FOR UPDATE;
  -- mt_ctx_org memoriza o contexto por declaração. Revalidar também depois de esperar.
  PERFORM set_config('mt.ctx','',true);
  IF o IS DISTINCT FROM public.photo_org_ativa() THEN RAISE EXCEPTION 'Contexto alterado' USING ERRCODE='42501'; END IF;
  IF cfg.agenda_automatica THEN
    IF nova_vaga AND cfg.agenda_pausada THEN RAISE EXCEPTION 'Agenda pausada' USING ERRCODE='55000'; END IF;
    IF NOT cfg.agenda_usada THEN UPDATE public.photo_settings SET agenda_usada=true WHERE organization_id=o; END IF;
  END IF;
  RETURN o;
END $$;

-- Uma única fonte dos impedimentos reais, inclusive continuação do dia anterior.
CREATE FUNCTION foto_agenda.ocupacao(o uuid, janela tstzrange) RETURNS tstzmultirange LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(range_agg(r), '{}'::tstzmultirange) FROM (
    SELECT tstzrange(inicio,fim) r FROM public.photo_sessions WHERE organization_id=o
      AND status NOT IN ('cancelada','recusada') AND tstzrange(inicio,fim) && janela
    UNION ALL
    SELECT tstzrange(inicio,fim) FROM public.photo_agenda WHERE organization_id=o AND tipo='bloqueio'
      AND inicio<upper(janela) AND fim>lower(janela)
  ) ocupados
$$;
CREATE FUNCTION foto_agenda.destinos(s public.photo_sessions, evento text) RETURNS uuid[] LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN NOT foto_agenda.ativa(s.organization_id) THEN public.photo_destinos_aviso(s,evento)
    ELSE ARRAY(SELECT DISTINCT u FROM unnest(ARRAY[
      CASE WHEN evento IN ('marcada','desmarcada') THEN foto_agenda.designado(s.organization_id) END,
      CASE WHEN evento IN ('confirmada','recusada','desmarcada') THEN s.corretor_id END
    ]) u WHERE u IS NOT NULL AND u<>auth.uid() AND foto_agenda.habilitado(s.organization_id,u)) END
$$;

CREATE FUNCTION foto_agenda.log(op text, correlacao uuid, org uuid, inicio timestamptz, resultado text, codigo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE LOG '%', jsonb_build_object('operacao',op,'correlacao',correlacao,'organizacao',org,
    'resultado',resultado,'codigo',codigo,'ms',round(extract(epoch FROM clock_timestamp()-inicio)*1000,2));
END $$;

CREATE FUNCTION public.photo_grade(_de date,_ate date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE _out jsonb; _req uuid := gen_random_uuid(); _org uuid := public.current_org_id(); _ts timestamptz := clock_timestamp();
  _agora timestamptz := statement_timestamp(); _auto boolean; _valido boolean; _aberta boolean;
  _z constant text := 'America/Sao_Paulo'; _ocupacao tstzmultirange;
BEGIN
  PERFORM foto_agenda.log('photo_grade',_req,_org,_ts,'inicio');
  _org := public.photo_org_ativa();
  _auto := foto_agenda.ativa(_org);
  _valido := foto_agenda.designado(_org) IS NOT NULL;
  IF NOT public.vouchers_fotos_enabled() OR NOT foto_agenda.habilitado(_org, auth.uid()) OR
    (public.eh_so_fotografo(auth.uid()) AND NOT public.photo_eh_fotografo(_org,auth.uid())) THEN
    RAISE EXCEPTION 'Sem acesso à grade' USING ERRCODE='42501';
  END IF;
  IF _de IS NULL OR _ate IS NULL OR NOT isfinite(_de) OR NOT isfinite(_ate) OR _ate<_de OR _ate-_de>62 THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE='22023';
  END IF;
  _aberta := _auto AND _valido AND NOT EXISTS (SELECT FROM public.photo_settings WHERE organization_id=_org AND agenda_pausada);
  _out := jsonb_build_object('automatica',_auto,'hoje',(_agora AT TIME ZONE _z)::date,'agora',_agora,
    'fotografo_valido',_valido,'aberta',_aberta,'dias','[]'::jsonb);
  IF _auto THEN
    _ocupacao := foto_agenda.ocupacao(_org,tstzrange(_de::timestamp AT TIME ZONE _z,
      ((_ate+1)::timestamp AT TIME ZONE _z)+interval '2 hours'));
    WITH dias AS (
      SELECT d, extract(isodow FROM d) dow, d::timestamp AT TIME ZONE _z ini, (d+1)::timestamp AT TIME ZONE _z prox
      FROM (SELECT _de+i d FROM generate_series(0,_ate-_de) i) x
    ), compromissos AS MATERIALIZED (
      SELECT inicio, fim, status FROM public.photo_sessions WHERE organization_id=_org AND status IN ('aguardando','confirmada')
        AND inicio>=(_de::timestamp AT TIME ZONE _z) AND inicio<((_ate+1)::timestamp AT TIME ZONE _z)
    ), fixos AS (
      SELECT d,(d+make_time(h,0,0)) AT TIME ZONE _z t FROM dias CROSS JOIN unnest(ARRAY[8,10,14,16]) h
      WHERE dow<=5 OR (dow=6 AND h<12)
    ), blocos AS (
      SELECT d,t,CASE WHEN status='aguardando' THEN 'pendente' WHEN status='confirmada' THEN 'reservado'
        WHEN t<=_agora THEN 'passado' WHEN NOT _aberta THEN 'fechado'
        WHEN _ocupacao && tstzrange(t,t+interval '2 hours') THEN 'ocupado' ELSE 'livre' END motivo
      FROM fixos LEFT JOIN compromissos ON inicio=t AND fim=t+interval '2 hours'
    )
    SELECT _out || jsonb_build_object('dias',jsonb_agg(jsonb_build_object(
      'data',d,'pausa',dow<=5,'fechamento',CASE WHEN dow<=5 THEN 18 WHEN dow=6 THEN 12 ELSE 0 END,
      'pendentes',(SELECT count(*) FROM compromissos WHERE inicio>=ini AND inicio<prox AND status='aguardando'),
      'reservas',(SELECT count(*) FROM compromissos WHERE inicio>=ini AND inicio<prox AND status='confirmada'),
      'livres',(SELECT count(*) FROM blocos b WHERE b.d=dias.d AND motivo='livre'),
      'blocos',coalesce((SELECT jsonb_agg(jsonb_build_object('inicio',t,'fim',t+interval '2 hours',
        'estado',CASE WHEN motivo IN ('passado','fechado','ocupado') THEN 'indisponivel' ELSE motivo END,
        'motivo',motivo) ORDER BY t) FROM blocos b WHERE b.d=dias.d),'[]'::jsonb),
      -- Basta testar o primeiro minuto inteiro futuro de cada lacuna, sem enumerar 1440 horários.
      'personalizado',_aberta AND EXISTS (
        SELECT FROM unnest(tstzmultirange(tstzrange(ini,prox+interval '2 hours'))-_ocupacao) r
          CROSS JOIN LATERAL (SELECT greatest(lower(r),_agora+interval '1 microsecond') x) a
          CROSS JOIN LATERAL (SELECT date_trunc('minute',x+interval '59.999999 seconds') t) m
        WHERE t<prox AND t+interval '2 hours'<=upper(r))
    ) ORDER BY d)) INTO _out FROM dias;
  END IF;
  PERFORM foto_agenda.log('photo_grade',_req,_org,_ts,'ok');
  RETURN _out;
EXCEPTION WHEN OTHERS THEN
  PERFORM foto_agenda.log('photo_grade',_req,_org,_ts,'erro',SQLSTATE);
  RAISE;
END $$;
REVOKE ALL ON FUNCTION public.photo_grade FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.photo_grade TO authenticated;

CREATE FUNCTION public.photo_abertos(_apos uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE _out jsonb; _req uuid := gen_random_uuid(); _org uuid := public.current_org_id(); _ts timestamptz := clock_timestamp();
BEGIN
  PERFORM foto_agenda.log('photo_abertos',_req,_org,_ts,'inicio');
  _org := public.photo_org_ativa();
  IF NOT (public.photo_eh_admin(auth.uid()) OR public.photo_eh_fotografo(_org,auth.uid())) THEN
    RAISE EXCEPTION 'Sem acesso à agenda' USING ERRCODE='42501';
  END IF;
  -- Cursor pela chave imutável. Pedir nova página com o último ID se vierem 100 itens.
  SELECT coalesce(jsonb_agg(public.photo_sessao_json(t.s) ORDER BY (t.s).id),'[]'::jsonb) INTO _out
  FROM (SELECT s FROM public.photo_sessions s WHERE s.organization_id=_org
    AND status IN ('aguardando','confirmada') AND (_apos IS NULL OR s.id>_apos) ORDER BY s.id LIMIT 100) t;
  PERFORM foto_agenda.log('photo_abertos',_req,_org,_ts,'ok');
  RETURN _out;
EXCEPTION WHEN OTHERS THEN
  PERFORM foto_agenda.log('photo_abertos',_req,_org,_ts,'erro',SQLSTATE);
  RAISE;
END $$;
REVOKE ALL ON FUNCTION public.photo_abertos FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.photo_abertos TO authenticated;

CREATE FUNCTION public.photo_bloquear_dia(_dia date) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE _out uuid; _req uuid := gen_random_uuid(); _org uuid := public.current_org_id(); _ts timestamptz := clock_timestamp();
  _ini timestamptz; _fim timestamptz; _meio timestamptz; _fot uuid;
BEGIN
  PERFORM foto_agenda.log('photo_bloquear_dia',_req,_org,_ts,'inicio');
  _org := foto_agenda.travar(true);
  IF NOT foto_agenda.ativa(_org) OR NOT (public.photo_eh_admin(auth.uid()) OR public.photo_eh_fotografo(_org,auth.uid())) THEN
    RAISE EXCEPTION 'Sem acesso ao bloqueio' USING ERRCODE='42501';
  END IF;
  SELECT fotografo_id INTO _fot FROM public.photo_settings WHERE organization_id=_org;
  IF _dia IS NULL OR NOT isfinite(_dia) OR _fot IS NULL THEN RAISE EXCEPTION 'Confira o dia e a configuração' USING ERRCODE='22023'; END IF;
  _ini := greatest(_dia::timestamp AT TIME ZONE 'America/Sao_Paulo',clock_timestamp());
  _meio := (_dia+time '12:00') AT TIME ZONE 'America/Sao_Paulo';
  _fim := (_dia+1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
  IF _ini>=_fim THEN RAISE EXCEPTION 'Dia encerrado' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT FROM public.photo_agenda WHERE organization_id=_org AND grupo IS NOT NULL
    AND inicio>=(_dia::timestamp AT TIME ZONE 'America/Sao_Paulo') AND inicio<_fim) THEN
    RAISE EXCEPTION 'Dia já bloqueado' USING ERRCODE='22023';
  END IF;
  _out := gen_random_uuid();
  INSERT INTO public.photo_agenda(organization_id,fotografo_id,tipo,inicio,fim,criado_por,grupo)
    SELECT _org,_fot,'bloqueio',a,b,auth.uid(),_out
    FROM (VALUES (_ini,_meio),(greatest(_ini,_meio),_fim)) faixas(a,b) WHERE b>a;
  INSERT INTO public.photo_history(organization_id,ator_id,acao,payload) VALUES
    (_org,auth.uid(),'faixa_bloqueio',jsonb_build_object('grupo',_out,'inicio',_ini,'fim',_fim));
  PERFORM foto_agenda.log('photo_bloquear_dia',_req,_org,_ts,'ok');
  RETURN _out;
EXCEPTION WHEN OTHERS THEN
  PERFORM foto_agenda.log('photo_bloquear_dia',_req,_org,_ts,'erro',SQLSTATE);
  RAISE;
END $$;
REVOKE ALL ON FUNCTION public.photo_bloquear_dia FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.photo_bloquear_dia TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA foto_agenda FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION foto_agenda.leitura() TO authenticated;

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
  IF foto_agenda.ativa(_org) AND NOT foto_agenda.habilitado(_org,auth.uid()) THEN
    RAISE EXCEPTION 'Sem acesso à agenda desta imobiliária' USING ERRCODE='42501';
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
  FOREACH _u IN ARRAY foto_agenda.destinos(_s, _evento) LOOP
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
  IF foto_agenda.ativa(_org) AND _uid<>_s.corretor_id AND NOT (public.photo_eh_fotografo(_org,_uid) OR public.photo_eh_admin(_uid)) THEN
    RETURN NULL;
  END IF;
  _papel := _h.payload->>'papel';
  _t := public.photo_texto_aviso(_s, _evento, _papel);
  RETURN jsonb_build_object('organization_id', _org, 'capture_id', _s.capture_id, 'tipo', 'foto_' || _evento,
    'titulo', _t->>'titulo', 'mensagem', _t->>'mensagem',
    'destinos', coalesce((SELECT jsonb_agg(d) FROM unnest(foto_agenda.destinos(_s, _evento)) d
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
      CASE WHEN _papel='admin' AND foto_agenda.ativa(_s.organization_id) THEN 'A administração' ELSE 'O fotógrafo' END || ' recusou sua sessão de ' || public.photo_quando(_s.inicio)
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
  _org uuid := foto_agenda.travar(true);
  _fot uuid;
  _cap public.exclusive_captures;
  _v public.photo_vouchers;
  _s public.photo_sessions;
  _bloq timestamptz;
  _fim timestamptz;
  _auto boolean := foto_agenda.ativa(_org);
BEGIN
  -- t_00c1173c: segue a chave do módulo para a pessoa (desligada para o só-Locação).
  IF NOT public.vouchers_fotos_enabled() THEN
    RAISE EXCEPTION 'Modulo Agendar fotos desligado' USING ERRCODE = '42501';
  END IF;
  SELECT fotografo_id INTO _fot FROM public.photo_settings WHERE organization_id = _org;
  IF _fot IS NULL OR (_auto AND foto_agenda.designado(_org) IS NULL) THEN RAISE EXCEPTION 'A imobiliaria ainda nao escolheu o fotografo' USING ERRCODE = '22023'; END IF;
  _bloq := public.photo_bloqueado_ate(_org, _uid);
  IF _bloq IS NOT NULL THEN
    RAISE EXCEPTION 'Agendamento bloqueado ate % (3 desmarcacoes em 30 dias)',
      to_char(_bloq AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') USING ERRCODE = '42501';
  END IF;
  IF _inicio IS NULL OR _inicio <= (CASE WHEN _auto THEN clock_timestamp() ELSE now() END) OR (_auto AND NOT isfinite(_inicio)) THEN RAISE EXCEPTION 'Escolha um horario futuro' USING ERRCODE = '22023'; END IF;
  _fim := _inicio + interval '2 hours';

  SELECT * INTO _cap FROM public.exclusive_captures WHERE id = _capture AND organization_id = _org FOR SHARE;
  -- coalesce: com captador_original_id nulo, "x = NULL" daria NULL e o IF deixaria passar.
  IF _cap.id IS NULL OR NOT coalesce(_cap.captor_id = _uid OR _cap.captador_original_id = _uid, false) THEN
    RAISE EXCEPTION 'So e possivel agendar fotos de imovel captado por voce' USING ERRCODE = '42501';
  END IF;
  IF _cap.status <> 'aprovada' OR _cap.discarded_at IS NOT NULL OR _cap.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'A captacao precisa estar aprovada (assinada) e ativa' USING ERRCODE = '22023';
  END IF;

  IF _auto THEN
    IF NOT (foto_agenda.ocupacao(_org,tstzrange(_inicio,_fim)) = '{}'::tstzmultirange) THEN
      RAISE EXCEPTION 'Não há duas horas livres a partir desse horário' USING ERRCODE='23P01';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.photo_agenda w WHERE w.organization_id = _org AND w.fotografo_id = _fot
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

  IF NOT _auto AND EXISTS (SELECT FROM public.photo_sessions s WHERE s.organization_id=_org
      AND s.status NOT IN ('cancelada','recusada') AND tstzrange(s.inicio,s.ocupa_ate) && tstzrange(_inicio,_fim+interval '1 hour')) THEN
    RAISE EXCEPTION 'Horario indisponivel (sessao de 2 h + 1 h de intervalo)' USING ERRCODE='23P01';
  END IF;
  -- A captação ou voucher também podem ter feito a operação esperar.
  IF _auto AND (_inicio<=clock_timestamp() OR _fot IS DISTINCT FROM foto_agenda.designado(_org)
      OR (_voucher IS NOT NULL AND _v.vence_em<(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date)) THEN
    RAISE EXCEPTION 'Confira o horário, fotógrafo e voucher' USING ERRCODE='22023';
  END IF;
  BEGIN
    INSERT INTO public.photo_sessions (organization_id, fotografo_id, corretor_id, capture_id, voucher_id,
      inicio, fim, ocupa_ate, paga_por, created_by)
    VALUES (_org, _fot, _uid, _capture, _voucher, _inicio, _fim, _fim + interval '1 hour',
      CASE WHEN _voucher IS NULL THEN 'corretor' ELSE 'imobiliaria' END, _uid)
    RETURNING * INTO _s;
  EXCEPTION
    WHEN exclusion_violation THEN
      IF _auto THEN RAISE EXCEPTION 'Horário indisponível' USING ERRCODE='23P01'; END IF;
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
DECLARE _uid uuid := auth.uid(); _org uuid := foto_agenda.travar();
BEGIN
  IF NOT public.photo_eh_admin(_uid) THEN RAISE EXCEPTION 'Apenas o admin configura' USING ERRCODE = '42501'; END IF;
  IF _valor IS NULL OR _valor < 0 OR _valor > 100000 THEN
    RAISE EXCEPTION 'Valor por sessao invalido' USING ERRCODE = '22023';
  END IF;
  IF _fotografo IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.profiles p WHERE p.id = _fotografo AND p.ativo IS TRUE
          AND (NOT foto_agenda.ativa(_org) OR foto_agenda.habilitado(_org,p.id))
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
DECLARE _uid uuid := auth.uid(); _org uuid := foto_agenda.travar(); _s public.photo_sessions; _papel text;
BEGIN
  IF foto_agenda.ativa(_org) AND public.photo_eh_fotografo(_org,_uid) THEN _papel := 'fotografo';
  ELSIF foto_agenda.ativa(_org) AND _confirmar THEN RAISE EXCEPTION 'Só o fotógrafo confirma' USING ERRCODE='42501';
  ELSIF public.photo_eh_admin(_uid) THEN _papel := 'admin';
  ELSIF public.photo_eh_fotografo(_org, _uid) THEN _papel := 'fotografo';
  ELSE RAISE EXCEPTION 'Apenas o fotografo ou o admin confirmam' USING ERRCODE = '42501';
  END IF;
  IF _confirmar IS NULL THEN RAISE EXCEPTION 'Resposta invalida' USING ERRCODE = '22023'; END IF;
  IF _motivo IS NOT NULL AND char_length(_motivo) > 300 THEN RAISE EXCEPTION 'Motivo muito longo' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org FOR UPDATE;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Sessao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _s.status <> 'aguardando' THEN RAISE EXCEPTION 'So sessoes aguardando confirmacao' USING ERRCODE = '22023'; END IF;
  IF _confirmar THEN
    IF foto_agenda.ativa(_org) AND foto_agenda.designado(_org) IS DISTINCT FROM _uid THEN
      RAISE EXCEPTION 'Só o fotógrafo confirma' USING ERRCODE='42501';
    END IF;
    _s.confirmada_em := CASE WHEN foto_agenda.ativa(_org) THEN clock_timestamp() ELSE now() END;
    IF foto_agenda.ativa(_org) AND _s.inicio<=_s.confirmada_em THEN
      RAISE EXCEPTION 'Não é possível confirmar este pedido' USING ERRCODE='22023';
    END IF;
    UPDATE public.photo_sessions SET status = 'confirmada', confirmada_em = _s.confirmada_em, confirmada_por = _uid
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
DECLARE _uid uuid := auth.uid(); _org uuid := foto_agenda.travar(); _s public.photo_sessions; _valor numeric;
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.photo_sessions WHERE id = _session AND organization_id = _org FOR UPDATE;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Sessao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF (foto_agenda.ativa(_org) AND _s.status<>'confirmada') OR _s.status NOT IN ('aguardando', 'confirmada') THEN RAISE EXCEPTION 'So sessoes marcadas podem virar feitas' USING ERRCODE = '22023'; END IF;
  IF _s.inicio > (CASE WHEN foto_agenda.ativa(_org) THEN clock_timestamp() ELSE now() END) THEN RAISE EXCEPTION 'A sessao ainda nao comecou' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(valor_sessao, 0) INTO _valor FROM public.photo_settings WHERE organization_id = _org;
  UPDATE public.photo_sessions SET status = 'feita', feita_em = CASE WHEN foto_agenda.ativa(_org) THEN clock_timestamp() ELSE now() END, feita_por = _uid,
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
DECLARE _uid uuid := auth.uid(); _org uuid := foto_agenda.travar(); _s public.photo_sessions;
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
DECLARE _uid uuid := auth.uid(); _org uuid := foto_agenda.travar(true); _fot uuid; _id uuid;
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin mexem na agenda' USING ERRCODE = '42501';
  END IF;
  SELECT fotografo_id INTO _fot FROM public.photo_settings WHERE organization_id = _org;
  IF _fot IS NULL THEN RAISE EXCEPTION 'Escolha o fotografo nas configuracoes' USING ERRCODE = '22023'; END IF;
  IF foto_agenda.ativa(_org) THEN
    IF _tipo='livre' THEN RAISE EXCEPTION 'A grade é automática' USING ERRCODE='42501'; END IF;
    IF NOT isfinite(_inicio) OR NOT isfinite(_fim) OR _fim<=clock_timestamp() OR EXISTS (
        SELECT FROM public.photo_agenda WHERE organization_id=_org AND tipo='bloqueio' AND inicio=_inicio AND fim=_fim) THEN
      RAISE EXCEPTION 'Bloqueio inválido ou repetido' USING ERRCODE='22023';
    END IF;
  END IF;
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
DECLARE _uid uuid := auth.uid(); _org uuid := foto_agenda.travar(true);
BEGIN
  IF NOT (public.photo_eh_fotografo(_org, _uid) OR public.photo_eh_admin(_uid)) THEN
    RAISE EXCEPTION 'Apenas o fotografo ou o admin mexem na agenda' USING ERRCODE = '42501';
  END IF;
  IF foto_agenda.ativa(_org) THEN
    WITH removidas AS (
      DELETE FROM public.photo_agenda WHERE organization_id=_org AND tipo='bloqueio'
        AND coalesce(grupo,id)=_id RETURNING inicio,fim,grupo
    ) INSERT INTO public.photo_history(organization_id,ator_id,acao,payload)
      SELECT _org,_uid,'faixa_removida',jsonb_build_object('faixa_id',_id,'grupo',grupo,'inicio',min(inicio),'fim',max(fim))
      FROM removidas GROUP BY grupo;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloqueio não encontrado' USING ERRCODE='P0002'; END IF;
    RETURN true;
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
  _org uuid := foto_agenda.travar();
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
          AND (NOT foto_agenda.ativa(_org) OR foto_agenda.habilitado(_org,p.id))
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
  IF _de IS NULL OR _ate IS NULL OR (foto_agenda.ativa(_org) AND (NOT isfinite(_de) OR NOT isfinite(_ate))) OR _ate < _de OR _ate - _de > 400 THEN
    RAISE EXCEPTION 'Periodo invalido' USING ERRCODE = '22023';
  END IF;
  _ini := (_de::timestamp) AT TIME ZONE 'America/Sao_Paulo';
  _fim := ((_ate + 1)::timestamp) AT TIME ZONE 'America/Sao_Paulo';
  IF foto_agenda.ativa(_org) THEN
    RETURN jsonb_build_object(
      'faixas',coalesce((SELECT jsonb_agg(jsonb_build_object('id',chave,'grupo',grupo,'tipo','bloqueio','inicio',a,'fim',b) ORDER BY a,chave)
        FROM (SELECT coalesce(grupo,id) chave,grupo,min(inicio) a,max(fim) b FROM public.photo_agenda
          WHERE organization_id=_org AND tipo='bloqueio' GROUP BY coalesce(grupo,id),grupo) f
        WHERE a<_fim AND b>_ini),'[]'::jsonb),
      'sessoes',coalesce((SELECT jsonb_agg(public.photo_sessao_json(s) ORDER BY s.inicio,s.id)
        FROM public.photo_sessions s WHERE s.organization_id=_org AND s.fim>_ini AND s.inicio<_fim),'[]'::jsonb));
  END IF;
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
  IF _de IS NULL OR _ate IS NULL OR (foto_agenda.ativa(_org) AND (NOT isfinite(_de) OR NOT isfinite(_ate))) OR _ate < _de OR _ate - _de > 62 THEN
    RAISE EXCEPTION 'Periodo invalido' USING ERRCODE = '22023';
  END IF;
  IF foto_agenda.ativa(_org) THEN
    RETURN QUERY SELECT (b->>'inicio')::timestamptz FROM jsonb_array_elements(public.photo_grade(_de,_ate)->'dias') d
      CROSS JOIN LATERAL jsonb_array_elements(d->'blocos') b WHERE b->>'estado'='livre' ORDER BY 1;
    RETURN;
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
COMMIT;
