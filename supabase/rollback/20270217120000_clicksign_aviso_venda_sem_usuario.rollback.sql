-- Desfaz 20270217120000_clicksign_aviso_venda_sem_usuario (t_d4b69854). Volta EXATAMENTE ao estado de
-- produção lido em 06/12/2026 (pg_get_functiondef):
--   clicksign_aviso_destinos                    md5(def) 32b5d08a1c865a447cf4bc415a5a3581, dono postgres,
--                                               EXECUTE postgres/service_role;
--   sincronizar_ocorrencia_antes_financeiro     md5(def) 71cd5e520a8e282ca1254a9f8731f6a4, dono mt_1b_definer;
--   sincronizar_comissao_ocorrencia_em_analise  md5(def) 0be99c440c6439aa3380fc5d4f83ff78, dono mt_1b_definer;
--   (as duas: EXECUTE só mt_1b_definer e service_role).
-- Atenção: com o rollback, o aviso de venda pelo webhook volta a chegar só a quem criou o envio.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

CREATE OR REPLACE FUNCTION public.clicksign_aviso_destinos(_e clicksign_envelopes, _sem uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH corretores AS (
    SELECT c.captor_id AS id FROM public.exclusive_captures c
      WHERE _e.origem IS DISTINCT FROM 'venda' AND c.id = _e.capture_id
    UNION
    SELECT r FROM public.sale_responsaveis(_e.sale_id) r WHERE _e.origem = 'venda'
  ), equipes AS (
    SELECT tm.team_id FROM public.team_members tm
      WHERE tm.organization_id = _e.organization_id AND tm.membro_id IN (SELECT id FROM corretores)
  ), todos AS (
    SELECT id FROM corretores
    UNION SELECT t.lider_id FROM public.teams t
      WHERE t.organization_id = _e.organization_id AND t.id IN (SELECT team_id FROM equipes)
    UNION SELECT cl.user_id FROM public.team_co_leaders cl
      WHERE cl.organization_id = _e.organization_id AND cl.team_id IN (SELECT team_id FROM equipes)
    UNION SELECT _e.created_by
  )
  SELECT p.id FROM public.profiles p
  WHERE p.id IN (SELECT id FROM todos WHERE id IS NOT NULL)
    AND p.organization_id = _e.organization_id AND p.ativo IS NOT FALSE
    AND p.id IS DISTINCT FROM _sem
$function$;

CREATE OR REPLACE FUNCTION public.sincronizar_ocorrencia_antes_financeiro(p_sale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sale public.sales%rowtype;
  v_payment public.sale_payment%rowtype;
  v_occ public.occurrences%rowtype;
  -- t_c0e1c558: true quando a Ocorrência não tem nenhuma parcela prevista (pode herdar do Resumo).
  v_prev_vazia boolean;
  -- t_25ae4815: true quando a Ocorrência não tem nada de financiamento/OBA (pode herdar o bloco todo).
  v_fin_vazio boolean;
begin
  select * into v_sale
  from public.sales
  where id = p_sale_id;

  if not found
     or v_sale.modalidade = 'lancamento'
     or v_sale.status::text not in (
       'aguardando_assinatura',
       'contrato_assinado',
       'ocorrencia_pendente',
       'ocorrencia_devolvida_gestor'
     ) then
    return;
  end if;

  select * into v_occ
  from public.occurrences o
  where o.sale_id = p_sale_id
    and o.status = 'pendente';

  if v_occ.id is null then
    return;
  end if;

  v_prev_vazia :=
    v_occ.prev_recebimento_valor is null
    and v_occ.prev_recebimento_data is null
    and nullif(btrim(v_occ.prev_recebimento_forma), '') is null
    and v_occ.prev_recebimento2_valor is null
    and v_occ.prev_recebimento2_data is null
    and nullif(btrim(v_occ.prev_recebimento2_forma), '') is null
    and v_occ.prev_recebimento3_valor is null
    and v_occ.prev_recebimento3_data is null
    and nullif(btrim(v_occ.prev_recebimento3_forma), '') is null;

  v_fin_vazio :=
    not coalesce(v_occ.financiamento, false)
    and not coalesce(v_occ.oba_credito, false)
    and v_occ.financiamento_valor is null
    and nullif(btrim(v_occ.financiamento_banco), '') is null
    and nullif(btrim(v_occ.financiamento_correspondente), '') is null
    and v_occ.financiamento_previsao is null;

  select * into v_payment
  from public.sale_payment
  where sale_id = p_sale_id;

  update public.occurrences
  set
    -- t_25ae4815: a Ocorrência é a fonte; a venda só preenche o que está vazio.
    valor_anunciado = coalesce(valor_anunciado, v_sale.valor_anunciado),
    valor_negociado = coalesce(valor_negociado, v_sale.valor_negociado),
    percentual_comissao = coalesce(percentual_comissao, v_sale.percentual_comissao),
    valor_comissao = coalesce(
      valor_comissao,
      v_sale.valor_total_comissao,
      case
        when v_sale.valor_negociado is not null and v_sale.percentual_comissao is not null
          then round(v_sale.valor_negociado * v_sale.percentual_comissao / 100, 2)
        else null
      end
    ),
    -- t_c0e1c558: previsão da Ocorrência nunca é sobrescrita; só herda do Resumo se estiver toda vazia.
    prev_recebimento_valor = case when v_prev_vazia then v_sale.previsao_recebimento_valor else prev_recebimento_valor end,
    prev_recebimento_data = case when v_prev_vazia then v_sale.previsao_recebimento_data else prev_recebimento_data end,
    prev_recebimento_forma = case when v_prev_vazia then v_sale.previsao_recebimento_forma else prev_recebimento_forma end,
    prev_recebimento2_valor = case when v_prev_vazia then v_sale.previsao_recebimento2_valor else prev_recebimento2_valor end,
    prev_recebimento2_data = case when v_prev_vazia then v_sale.previsao_recebimento2_data else prev_recebimento2_data end,
    prev_recebimento2_forma = case when v_prev_vazia then v_sale.previsao_recebimento2_forma else prev_recebimento2_forma end,
    prev_recebimento3_valor = case when v_prev_vazia then v_sale.previsao_recebimento3_valor else prev_recebimento3_valor end,
    prev_recebimento3_data = case when v_prev_vazia then v_sale.previsao_recebimento3_data else prev_recebimento3_data end,
    prev_recebimento3_forma = case when v_prev_vazia then v_sale.previsao_recebimento3_forma else prev_recebimento3_forma end,
    -- t_25ae4815: bloco vazio herda tudo do Pagamento; com financiamento marcado, só completa o que falta.
    financiamento = case when v_fin_vazio then coalesce(v_payment.financiamento, false) else financiamento end,
    oba_credito = case when v_fin_vazio then coalesce(v_payment.oba_credito, false) else oba_credito end,
    financiamento_valor = case
      when v_fin_vazio or coalesce(financiamento, false) then coalesce(financiamento_valor, v_payment.financiamento_valor)
      else financiamento_valor end,
    financiamento_banco = case
      when v_fin_vazio or coalesce(financiamento, false)
        then coalesce(nullif(btrim(financiamento_banco), ''), v_payment.financiamento_banco)
      else financiamento_banco end,
    financiamento_correspondente = case
      when v_fin_vazio or coalesce(financiamento, false)
        then coalesce(nullif(btrim(financiamento_correspondente), ''), v_payment.financiamento_correspondente)
      else financiamento_correspondente end,
    financiamento_previsao = case
      when v_fin_vazio or coalesce(financiamento, false) then coalesce(financiamento_previsao, v_payment.financiamento_previsao)
      else financiamento_previsao end
  where id = v_occ.id;

  perform public.sync_occurrence_commissions(p_sale_id);

  if v_sale.parceria_tipo is null then
    delete from public.occurrence_partners
    where occurrence_id = v_occ.id
      and from_sale = true;
  else
    -- t_25ae4815: a linha da parceria na Ocorrência é a fonte; a venda só preenche campos vazios.
    update public.occurrence_partners
    set
      tipo = coalesce(nullif(btrim(tipo), ''), v_sale.parceria_tipo),
      nome = coalesce(nullif(btrim(nome), ''), v_sale.parceria_nome),
      -- Venda sem e-mail (legado) não apaga o que o Financeiro já preencheu.
      email = coalesce(nullif(btrim(email), ''), nullif(trim(coalesce(v_sale.parceria_email, '')), '')),
      cpf_cnpj = coalesce(nullif(btrim(cpf_cnpj), ''), v_sale.parceria_cpf_cnpj),
      percentual = coalesce(percentual, v_sale.parceria_percentual),
      valor = coalesce(valor, v_sale.parceria_valor)
    where occurrence_id = v_occ.id
      and from_sale = true;

    if not found then
      insert into public.occurrence_partners (
        occurrence_id, from_sale, tipo, nome, email, cpf_cnpj, percentual, valor,
        banco, agencia, conta, pix
      ) values (
        v_occ.id, true, v_sale.parceria_tipo, v_sale.parceria_nome,
        nullif(trim(coalesce(v_sale.parceria_email, '')), ''),
        v_sale.parceria_cpf_cnpj, v_sale.parceria_percentual, v_sale.parceria_valor,
        v_sale.parceria_banco, v_sale.parceria_agencia, v_sale.parceria_conta,
        v_sale.parceria_pix
      );
    end if;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(p_sale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sale public.sales%rowtype;
  v_valor numeric;
  v_occ_id uuid;
begin
  select * into v_sale
  from public.sales
  where id = p_sale_id;

  if not found
     or v_sale.modalidade = 'lancamento'
     or v_sale.status::text <> 'ocorrencia_analise_financeiro' then
    return;
  end if;

  -- Mesma regra de valor da sincronização das etapas anteriores.
  v_valor := coalesce(
    v_sale.valor_total_comissao,
    case
      when v_sale.valor_negociado is not null and v_sale.percentual_comissao is not null
        then round(v_sale.valor_negociado * v_sale.percentual_comissao / 100, 2)
      else null
    end
  );

  -- Venda sem comissão informada não apaga o que já está na ocorrência.
  if v_valor is null then
    return;
  end if;

  update public.occurrences
  set
    percentual_comissao = v_sale.percentual_comissao,
    valor_comissao = v_valor
  where sale_id = p_sale_id
    and status = 'pendente'
    and coalesce(aceita_financeiro, false) = false
    and (
      percentual_comissao is distinct from v_sale.percentual_comissao
      or valor_comissao is distinct from v_valor
    )
  returning id into v_occ_id;

  if v_occ_id is not null then
    perform public.sync_occurrence_commissions(p_sale_id);

    -- t_a10304e6 (revisão adversarial): linhas criadas à mão pelo Financeiro (managed_by_sale=false)
    -- não passam por sync_occurrence_commissions. O valor em R$ delas é mantido (nunca muda dinheiro
    -- sem alguém digitar); só o % é recalculado sobre o total novo, para a Revisão não mostrar
    -- "10%" numa linha que agora é 5% do total.
    if v_valor > 0 then
      update public.occurrence_commissions
      set percentual = round(valor / v_valor * 100, 3)
      where occurrence_id = v_occ_id
        and managed_by_sale = false
        and valor is not null
        and percentual is distinct from round(valor / v_valor * 100, 3);
    end if;
  end if;
end;
$function$;

-- Permissões e dono de antes. A permissão dada a mt_1b_definer pelo postgres sai antes da troca de dono;
-- o ALTER OWNER exige CREATE no schema para o novo dono durante a troca.
REVOKE ALL ON FUNCTION public.sincronizar_ocorrencia_antes_financeiro(uuid) FROM PUBLIC, anon, authenticated, mt_1b_definer;
REVOKE ALL ON FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(uuid) FROM PUBLIC, anon, authenticated, mt_1b_definer;
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.sincronizar_ocorrencia_antes_financeiro(uuid) OWNER TO mt_1b_definer;
ALTER FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(uuid) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.clicksign_aviso_destinos(public.clicksign_envelopes, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clicksign_aviso_destinos(public.clicksign_envelopes, uuid) TO service_role;

COMMIT;
