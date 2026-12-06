-- Lote A (t_d4b69854): a homologação está atrás da produção nestas funções usadas pelo aviso Clicksign e pela
-- sincronização da Ocorrência. Este arquivo copia (verbatim, pg_get_functiondef de produção em 06/12/2026, só
-- leitura) apenas as que diferem, DENTRO da transação da suíte (ROLLBACK no fim). Não é migration.
-- Também deixa sale_corretores/sale_responsaveis com o dono de produção (mt_1b_definer), que é a causa do defeito.
-- clicksign_attach_signed: md5 prod ee46ce95fe1a4c10752d9ff880bf8ed8, dono postgres
CREATE OR REPLACE FUNCTION public.clicksign_attach_signed(_envelope uuid, _path text, _file_name text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _e public.clicksign_envelopes%ROWTYPE; _st text; _gerado timestamptz; _doc uuid; _mime text;
  _c public.exclusive_captures%ROWTYPE; _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT * INTO _e FROM public.clicksign_envelopes WHERE id = _envelope FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Envelope inexistente'; END IF;
  IF _e.signed_document_id IS NOT NULL THEN RETURN 'already'; END IF;
  -- Prazo vencido/cancelado/recusado antes do "fechou" (ex.: padrão antigo deadline=closed fecha com
  -- assinatura parcial): não anexa, não muda o status cancelado.
  IF _e.status = 'canceled' THEN RETURN 'stale'; END IF;
  SELECT status INTO _st FROM public.exclusive_captures WHERE id = _e.capture_id FOR UPDATE;
  SELECT created_at INTO _gerado FROM public.exclusive_documents
    WHERE id = _e.source_document_id AND capture_id = _e.capture_id AND kind = 'gerado';
  IF _st IS NULL OR _st NOT IN ('enviada','em_assinatura') OR _gerado IS NULL THEN
    UPDATE public.clicksign_envelopes SET status = 'closed', last_event = 'stale', updated_at = now()
      WHERE id = _envelope;
    RETURN 'stale';
  END IF;
  IF EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id = _e.capture_id
      AND kind = 'assinado' AND created_at >= _gerado) THEN
    UPDATE public.clicksign_envelopes SET status = 'closed', last_event = 'manual_exists',
      updated_at = now() WHERE id = _envelope;
    RETURN 'manual_exists';
  END IF;
  IF _path !~ ('^' || _e.organization_id::text || '/' || _e.capture_id::text || '/[0-9a-f-]{36}[.]pdf$')
    OR _file_name IS NULL OR length(trim(_file_name)) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'Documento inválido';
  END IF;
  SELECT metadata->>'mimetype' INTO _mime FROM storage.objects
    WHERE bucket_id = 'exclusive-captures' AND name = _path;
  IF _mime IS DISTINCT FROM 'application/pdf' THEN RAISE EXCEPTION 'Arquivo ausente ou formato inválido'; END IF;
  INSERT INTO public.exclusive_documents (capture_id, kind, owner_index, storage_path, file_name, uploaded_by)
    VALUES (_e.capture_id, 'assinado', 0, _path, trim(_file_name), _e.created_by)
    ON CONFLICT (capture_id, kind, owner_index) DO UPDATE
      SET storage_path = excluded.storage_path, file_name = excluded.file_name,
          uploaded_by = excluded.uploaded_by, created_at = now()
    RETURNING id INTO _doc;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_e.capture_id, _e.created_by, 'documento_anexado',
      'assinado:0 (Clicksign, automático' || CASE WHEN _e.is_test THEN ', TESTE' ELSE '' END || ')');
  -- Aprovação automática de toda captação do fluxo normal (t_e433a198, ampliada em t_2cbd375c). Antes de
  -- fechar o envelope, para o aviso "todos assinaram" (gatilho do envelope) já saber que foi aprovada.
  BEGIN
    SELECT * INTO _c FROM public.exclusive_captures WHERE id = _e.capture_id;
    -- Plano de Marketing: MESMA regra de exclusive_plano_ok, escrita aqui porque aquela função tem dono
    -- mt_1b_definer (sem bypass de RLS) e, sem JWT (webhook), não enxerga módulos/ações e responde "ok"
    -- com o Plano vazio. shortcut: se a regra de exclusive_plano_ok mudar, mudar aqui também.
    IF NOT _e.is_test AND NOT _c.manual AND _c.archived_at IS NULL AND _c.discarded_at IS NULL
       AND (NOT (coalesce((SELECT m.enabled FROM public.organization_modules m
                            WHERE m.organization_id = _c.organization_id
                              AND m.module = 'feedback_proprietario'), false)
                 AND EXISTS (SELECT 1 FROM public.owner_feedback_actions a
                              WHERE a.organization_id = _c.organization_id AND a.list = 'marketing' AND a.active))
            OR EXISTS (SELECT 1 FROM public.owner_feedback_actions a
                        WHERE a.organization_id = _c.organization_id AND a.list = 'marketing' AND a.active
                          AND jsonb_typeof(_c.form_data->'dossie') = 'array'
                          AND (_c.form_data->'dossie') ? a.id::text)) THEN
      UPDATE public.exclusive_captures SET status = 'aprovada', updated_at = now(),
        signed_on = coalesce(signed_on, _hoje) WHERE id = _c.id;
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
        VALUES (_c.id,
          -- Autor: o captador se ainda for da imobiliária (gatilho de autoria); senão quem enviou à Clicksign.
          CASE WHEN EXISTS (SELECT 1 FROM public.profiles p
                             WHERE p.id = _c.captor_id AND p.organization_id = _c.organization_id)
               THEN _c.captor_id ELSE _e.created_by END,
          'aprovar', 'Aprovada automaticamente: contrato assinado pela Clicksign e Plano de Marketing marcado');
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'captação: aprovação automática não aconteceu: %', left(SQLERRM, 120);
    -- Deixa rastro na própria captação: o gestor vê no histórico que precisa aprovar pelo botão.
    BEGIN
      INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
        VALUES (_e.capture_id, _e.created_by, 'aprovacao_auto_falhou',
          'Aprovação automática não aconteceu; aprove pelo botão. Motivo técnico: ' || left(SQLERRM, 120));
    EXCEPTION WHEN others THEN NULL;
    END;
  END;
  UPDATE public.clicksign_envelopes SET status = 'closed', signed_document_id = _doc,
    last_event = 'document_closed', updated_at = now() WHERE id = _envelope;
  RETURN 'attached';
END $function$;
ALTER FUNCTION public.clicksign_attach_signed(uuid,text,text) OWNER TO postgres;
-- clicksign_envelope_aviso_trg: md5 prod 86e7d1591ddd51e6bca3598ed3eeca16, dono postgres
CREATE OR REPLACE FUNCTION public.clicksign_envelope_aviso_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r text; _venda boolean := NEW.origem = 'venda'; _auto boolean;
BEGIN
  BEGIN
    _r := public.clicksign_aviso_rotulo(NEW);
    IF NEW.status = 'running' AND OLD.status IS DISTINCT FROM 'running' THEN
      PERFORM public.clicksign_aviso(NEW, 'enviado', 'enviado',
        _r || ': contrato enviado para assinatura',
        'Enviado pela Clicksign' || CASE WHEN NEW.is_test THEN ' (TESTE)' ELSE '' END
          || coalesce('. Prazo para assinar: ' || public.clicksign_data_br(NEW.deadline_at), '') || '.',
        true, NEW.created_by);
    ELSIF NEW.status = 'closed' AND NEW.signed_document_id IS NOT NULL
          AND OLD.signed_document_id IS NULL THEN
      -- Captação já aprovada na mesma transação (clicksign_attach_signed, aprovação automática).
      _auto := NOT _venda AND EXISTS (SELECT 1 FROM public.exclusive_captures c
        WHERE c.id = NEW.capture_id AND c.status = 'aprovada');
      PERFORM public.clicksign_aviso(NEW, 'finalizado',
        CASE WHEN _auto THEN 'aprovada_auto' ELSE 'finalizado' END,
        _r || ': todos assinaram',
        CASE WHEN _venda THEN 'O contrato assinado foi anexado à venda e está disponível para baixar.'
          WHEN _auto THEN 'O contrato assinado está disponível para baixar. A captação foi aprovada automaticamente.'
          ELSE 'O contrato assinado está disponível para baixar. O gestor precisa aprovar a captação.' END,
        true, NULL);
    ELSIF NEW.status = 'canceled' AND OLD.status IS DISTINCT FROM 'canceled' THEN
      IF NEW.last_event = 'refusal' THEN
        PERFORM public.clicksign_aviso(NEW, 'recusado', 'recusado',
          _r || ': assinatura recusada',
          'Um signatário recusou a assinatura na Clicksign e o envio foi cancelado. Confira e envie o contrato de novo.',
          true, NULL);
      ELSIF NEW.last_event = 'deadline' THEN
        PERFORM public.clicksign_aviso(NEW, 'prazo_vencido', 'prazo_vencido',
          _r || ': prazo da assinatura venceu',
          'O prazo na Clicksign venceu sem todas as assinaturas e o envio foi cancelado. Envie o contrato de novo.',
          false, NULL);
      ELSE
        PERFORM public.clicksign_aviso(NEW, 'cancelado', 'cancelado',
          _r || ': assinatura cancelada', 'O envio pela Clicksign foi cancelado.', false, NULL);
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'clicksign aviso falhou: %', left(SQLERRM, 120);
  END;
  RETURN NULL;
END $function$;
ALTER FUNCTION public.clicksign_envelope_aviso_trg() OWNER TO postgres;
-- sync_occurrence_commissions: md5 prod 8840fe53c125b8fbba51674f008142e0, dono postgres
CREATE OR REPLACE FUNCTION public.sync_occurrence_commissions(_sale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_occ_id uuid;
  v_total numeric;
  v_sale sales%rowtype;
  v_dist jsonb;
  v_pct numeric;
  v_fixed record;
  v_extra record;
begin
  select id, valor_comissao into v_occ_id, v_total from occurrences where sale_id = _sale_id;
  if v_occ_id is null then
    return;
  end if;

  select * into v_sale from sales where id = _sale_id;
  v_dist := calcular_distribuicao_venda(_sale_id);

  for v_fixed in
    select * from (values
      ('corretor_captador', v_sale.corretor_captador, v_sale.valor_comissao_captador, (v_dist->>'liquido_captador')::numeric, v_sale.corretor_captador_id),
      ('corretor_vendedor', v_sale.corretor_vendedor, v_sale.valor_comissao_vendedor, (v_dist->>'liquido_vendedor')::numeric, v_sale.corretor_vendedor_id),
      ('indicador_captador', v_sale.indicador_captador, v_sale.valor_comissao_indicador_captador, v_sale.valor_comissao_indicador_captador, v_sale.indicador_captador_id),
      ('indicador_vendedor', v_sale.indicador_vendedor, v_sale.valor_comissao_indicador_vendedor, v_sale.valor_comissao_indicador_vendedor, v_sale.indicador_vendedor_id),
      ('lider_captador', v_sale.lider_captador_nome, v_sale.valor_comissao_lider_captador, v_sale.valor_comissao_lider_captador, v_sale.lider_captador_id),
      ('lider_vendedor', v_sale.lider_vendedor_nome, v_sale.valor_comissao_lider_vendedor, v_sale.valor_comissao_lider_vendedor, v_sale.lider_vendedor_id)
    ) as t(papel, nome, valor_bruto, valor_final, user_id)
  loop
    if v_fixed.nome is null and v_fixed.user_id is null and coalesce(v_fixed.valor_bruto, 0) = 0 then
      delete from occurrence_commissions
      where occurrence_id = v_occ_id and papel = v_fixed.papel and sale_commission_extra_id is null and managed_by_sale = true;
    else
      v_pct := case when v_fixed.valor_final is not null and v_total > 0 then round((v_fixed.valor_final / v_total) * 100, 3) else null end;
      update occurrence_commissions
      set nome = v_fixed.nome, valor = v_fixed.valor_final, percentual = v_pct, user_id = v_fixed.user_id
      where occurrence_id = v_occ_id and papel = v_fixed.papel and sale_commission_extra_id is null and managed_by_sale = true;
      if not found then
        insert into occurrence_commissions (occurrence_id, papel, nome, valor, percentual, user_id, managed_by_sale)
        values (v_occ_id, v_fixed.papel, v_fixed.nome, v_fixed.valor_final, v_pct, v_fixed.user_id, true);
      end if;
    end if;
  end loop;

  for v_extra in
    select
      m.id as extra_id, m.papel, m.nome, m.valor, m.sem_cadastro_confirmado, m.lado,
      coalesce(m.user_id_raw,
        case m.papel when 'gestor' then v_sale.coordenador_id when 'team_leader' then v_sale.team_leader_id else null end
      ) as user_id
    from (
      select e.id, e.nome, e.valor, e.user_id as user_id_raw, e.sem_cadastro_confirmado, e.lado,
        case when e.papel in ('gestor','team_leader','outro','corretor_captador','corretor_vendedor') then e.papel else 'outro' end as papel
      from sale_commission_extras e
      where e.sale_id = _sale_id
    ) m
  loop
    v_pct := case when v_extra.valor is not null and v_total > 0 then round((v_extra.valor / v_total) * 100, 3) else null end;
    update occurrence_commissions
    set nome = v_extra.nome, valor = v_extra.valor, percentual = v_pct, papel = v_extra.papel, user_id = v_extra.user_id, managed_by_sale = true, sem_cadastro_confirmado = v_extra.sem_cadastro_confirmado, lado = v_extra.lado
    where occurrence_id = v_occ_id and sale_commission_extra_id = v_extra.extra_id;
    if not found then
      insert into occurrence_commissions (occurrence_id, papel, nome, valor, percentual, sale_commission_extra_id, user_id, managed_by_sale, sem_cadastro_confirmado, lado)
      values (v_occ_id, v_extra.papel, v_extra.nome, v_extra.valor, v_pct, v_extra.extra_id, v_extra.user_id, true, v_extra.sem_cadastro_confirmado, v_extra.lado);
    end if;
  end loop;

  delete from occurrence_commissions oc
  where oc.occurrence_id = v_occ_id
    and oc.sale_commission_extra_id is not null
    and not exists (select 1 from sale_commission_extras e where e.id = oc.sale_commission_extra_id);
end;
$function$;
ALTER FUNCTION public.sync_occurrence_commissions(uuid) OWNER TO postgres;
-- validar_composicao_pagamento_venda: md5 prod 7af22a6ce6e683437525bfe451ca580f, dono postgres
CREATE OR REPLACE FUNCTION public.validar_composicao_pagamento_venda(p_sale_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sale public.sales%rowtype;
  v_payment public.sale_payment%rowtype;
  v_tipo text;
  v_total numeric := 0;
  v_diferenca numeric := 0;
  v_mensagem text;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  -- t_0c874b61: mesma trava da imobiliária de validar_participantes_internos_venda.
  if not found
     or not public.mt_1b_gate(v_sale.organization_id)
     or (auth.uid() is not null
         and (public.eh_so_fotografo(auth.uid()) or public.eh_so_locacao(auth.uid()))) then
    raise exception 'Venda não encontrada.' using errcode = 'P0002';
  end if;

  select * into v_payment from public.sale_payment
    where sale_id = p_sale_id and organization_id = v_sale.organization_id;
  if not found then
    return jsonb_build_object('valido', false, 'mensagem', 'Falta detalhar a forma de pagamento.');
  end if;

  if coalesce(v_sale.valor_negociado, 0) <= 0 then
    return jsonb_build_object('valido', false, 'mensagem', 'Falta informar o valor negociado.');
  end if;

  v_tipo := coalesce(v_payment.tipo_pagamento, 'vista');
  if v_tipo = 'financiamento' and coalesce(v_payment.financiamento_valor, 0) <= 0 then
    return jsonb_build_object('valido', false, 'mensagem', 'Informe o valor financiado.');
  end if;
  if v_tipo = 'consorcio' and coalesce(v_payment.consorcio_valor, 0) <= 0 then
    return jsonb_build_object('valido', false, 'mensagem', 'Informe o valor da carta de consórcio.');
  end if;

  v_total :=
    coalesce(v_payment.entrada_valor, 0) +
    coalesce(v_payment.parcela1_valor, 0) +
    coalesce(v_payment.parcela2_valor, 0) +
    coalesce(v_payment.pagamento_final_valor, 0) +
    case when coalesce(v_payment.fgts, false) then coalesce(v_payment.fgts_valor, 0) else 0 end +
    case when v_tipo = 'financiamento' then coalesce(v_payment.financiamento_valor, 0) else 0 end +
    case when v_tipo = 'consorcio' then coalesce(v_payment.consorcio_valor, 0) else 0 end;

  v_diferenca := round(v_sale.valor_negociado - v_total, 2);
  if abs(v_diferenca) <= 0.01 then
    return jsonb_build_object('valido', true, 'total', v_total, 'diferenca', v_diferenca);
  end if;

  v_mensagem := case when v_diferenca > 0 then
    'A composição do pagamento está R$ ' || to_char(v_diferenca, 'FM999G999G999G990D00') || ' abaixo do valor da venda.'
  else
    'A composição do pagamento está R$ ' || to_char(abs(v_diferenca), 'FM999G999G999G990D00') || ' acima do valor da venda.'
  end;
  return jsonb_build_object('valido', false, 'mensagem', v_mensagem, 'total', v_total, 'diferenca', v_diferenca);
end;
$function$;
ALTER FUNCTION public.validar_composicao_pagamento_venda(uuid) OWNER TO postgres;
-- validar_participantes_internos_venda: md5 prod 5e6bef7db33e41e9293026061115d8c7, dono postgres
CREATE OR REPLACE FUNCTION public.validar_participantes_internos_venda(p_sale_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sale public.sales%rowtype;
  v_inconsistencias jsonb := '[]'::jsonb;
  v_item record;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  -- t_0c874b61: dono postgres (ignora RLS). A trava da imobiliária é esta linha: usuário só a venda da
  -- própria imobiliária; servidor (webhook Clicksign) passa; anon não. Mesma mensagem nos dois casos.
  if not found
     or not public.mt_1b_gate(v_sale.organization_id)
     or (auth.uid() is not null
         and (public.eh_so_fotografo(auth.uid()) or public.eh_so_locacao(auth.uid()))) then
    raise exception 'Venda não encontrada.' using errcode = 'P0002';
  end if;

  for v_item in
    select * from (values
      ('Corretor responsável', nullif(trim(coalesce((select p.nome from public.profiles p where p.id = v_sale.corretor_id and p.organization_id = v_sale.organization_id), '')), ''), v_sale.corretor_id),
      ('Captador', nullif(trim(v_sale.corretor_captador), ''), v_sale.corretor_captador_id),
      ('Vendedor', nullif(trim(v_sale.corretor_vendedor), ''), v_sale.corretor_vendedor_id),
      ('Indicador do captador', nullif(trim(v_sale.indicador_captador), ''), v_sale.indicador_captador_id),
      ('Indicador do vendedor', nullif(trim(v_sale.indicador_vendedor), ''), v_sale.indicador_vendedor_id),
      ('Líder do captador', nullif(trim(v_sale.lider_captador_nome), ''), v_sale.lider_captador_id),
      ('Líder do vendedor', nullif(trim(v_sale.lider_vendedor_nome), ''), v_sale.lider_vendedor_id)
    ) as participantes(papel, nome, user_id)
  loop
    if v_item.user_id is not null and not exists (
      select 1 from public.profiles p
      where p.id = v_item.user_id and p.ativo = true and p.organization_id = v_sale.organization_id
    ) then
      v_inconsistencias := v_inconsistencias || jsonb_build_array(
        v_item.papel || case when v_item.nome is not null then ' "' || v_item.nome || '"' else '' end ||
        ' está sem cadastro ativo no sistema.'
      );
    elsif v_item.nome is not null and v_item.user_id is null then
      v_inconsistencias := v_inconsistencias || jsonb_build_array(
        v_item.papel || ' "' || v_item.nome || '" está sem conta vinculada no sistema.'
      );
    end if;
  end loop;

  for v_item in
    select e.nome, e.papel, e.user_id
    from public.sale_commission_extras e
    where e.sale_id = p_sale_id
      and e.organization_id = v_sale.organization_id
      and nullif(trim(e.nome), '') is not null
      and coalesce(e.sem_cadastro_confirmado, false) = false
      and (
        e.user_id is null
        or not exists (select 1 from public.profiles p
                       where p.id = e.user_id and p.ativo = true
                         and p.organization_id = v_sale.organization_id)
      )
  loop
    v_inconsistencias := v_inconsistencias || jsonb_build_array(
      coalesce(initcap(replace(v_item.papel, '_', ' ')), 'Participante') ||
      ' "' || trim(v_item.nome) || '" está sem conta ativa vinculada no sistema.'
    );
  end loop;

  return jsonb_build_object(
    'valido', jsonb_array_length(v_inconsistencias) = 0,
    'inconsistencias', v_inconsistencias
  );
end;
$function$;
ALTER FUNCTION public.validar_participantes_internos_venda(uuid) OWNER TO postgres;
ALTER TABLE public.clicksign_whatsapp_fila DROP CONSTRAINT IF EXISTS clicksign_whatsapp_fila_evento_check;
ALTER TABLE public.clicksign_whatsapp_fila ADD CONSTRAINT clicksign_whatsapp_fila_evento_check CHECK ((evento = ANY (ARRAY['enviado'::text, 'finalizado'::text, 'recusado'::text, 'prazo_perto'::text, 'aprovada_auto'::text])));
-- Donos/permissões de produção (06/12/2026).
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.sale_corretores(uuid) OWNER TO mt_1b_definer;
ALTER FUNCTION public.sale_responsaveis(uuid) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.sale_corretores(uuid) FROM PUBLIC, anon, authenticated, postgres;
REVOKE ALL ON FUNCTION public.sale_responsaveis(uuid) FROM PUBLIC, anon, authenticated, postgres;
GRANT EXECUTE ON FUNCTION public.sale_corretores(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sale_responsaveis(uuid) TO service_role;
\echo [espelho de produção: clicksign_attach_signed, clicksign_envelope_aviso_trg, sync_occurrence_commissions, validar_composicao_pagamento_venda, validar_participantes_internos_venda]
