-- Clicksign na VENDA: o aviso (sino + WhatsApp) volta a chegar ao corretor e aos líderes da equipe quando
-- o evento vem SEM usuário logado (webhook da Clicksign / service_role). Lote A, cartão t_d4b69854 (dono
-- t_dc6eb6f0, diagnóstico t_5164ad97 itens 1a e 1b), autorizado por Denis em 06/12/2026 no tópico 6238.
-- PREPARADA: NÃO aplicar em produção sem o "sim" de Denis.
-- Rollback: supabase/rollback/20270217120000_clicksign_aviso_venda_sem_usuario.rollback.sql
-- Teste:    supabase/tests/run-clicksign-aviso-venda-sem-usuario.sh (homologação, transação desfeita).
--
-- Causa (1a): clicksign_aviso_destinos (dono postgres) montava os corretores da venda com
-- sale_responsaveis -> sale_corretores. As duas têm dono mt_1b_definer (sem BYPASSRLS) e herdam a política
-- RESTRICTIVE org_isolation (organization_id = current_org_id(), que vem do usuário). Sem JWT, elas
-- enxergam 0 vendas e só quem criou o envio recebia o aviso. A captação não tinha o defeito (lê captor_id).
--
-- Correção 1a: clicksign_aviso_destinos lê sales + sale_commission_extras direto, com
-- organization_id = _e.organization_id nas duas, reproduzindo a regra ATUAL de produção de
-- sale_responsaveis/sale_corretores (conferida por pg_get_functiondef em 06/12/2026). Captação, líderes,
-- co-líderes, quem enviou, perfil ativo da mesma org e _sem: iguais a antes.
--
-- Correção 1b (blindagem; sem dano medido hoje): sincronizar_ocorrencia_antes_financeiro e
-- sincronizar_comissao_ocorrencia_em_analise (chamadas só por gatilhos de sales/sale_payment/
-- sale_commission_extras com dono postgres) tinham dono mt_1b_definer e sem usuário viam 0 linhas.
-- Agora: dono postgres, search_path vazio, trava public.mt_1b_gate(organização da venda) e toda
-- leitura/escrita da Ocorrência/Pagamento/parceria/comissão filtrada pela organização da própria venda.
-- Com usuário logado da mesma imobiliária o resultado é o mesmo de antes; de outra imobiliária, nada muda.
-- EXECUTE continua só para service_role e mt_1b_definer (como hoje); nunca PUBLIC/anon/authenticated.
-- As outras duas candidatas (sincronizar_base_financeira_ocorrencia e sincronizar_previsao_ocorrencia_pendente)
-- não existem mais em produção (removidas pela 20270205120000) e ficam de fora.
--
-- NÃO altera sale_corretores, sale_responsaveis, políticas, gatilhos nem dados.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

-- ===== 1a) destinatários do aviso =====
CREATE OR REPLACE FUNCTION public.clicksign_aviso_destinos(_e public.clicksign_envelopes, _sem uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Venda: lida direto de sales/sale_commission_extras, presa à organização do envelope (sem RLS/usuário).
  -- Regra igual a sale_responsaveis: lançamento -> corretor_id; senão a de sale_corretores (captador,
  -- vendedor e extras corretor_captador/corretor_vendedor; se não houver nenhum, corretor_id).
  WITH v AS (
    SELECT s.id, s.modalidade, s.corretor_id, s.corretor_captador_id, s.corretor_vendedor_id
    FROM public.sales s
    WHERE _e.origem = 'venda' AND s.id = _e.sale_id AND s.organization_id = _e.organization_id
  ), p AS (
    SELECT v.corretor_captador_id AS uid FROM v WHERE v.modalidade::text IS DISTINCT FROM 'lancamento'
    UNION
    SELECT v.corretor_vendedor_id FROM v WHERE v.modalidade::text IS DISTINCT FROM 'lancamento'
    UNION
    SELECT x.user_id FROM public.sale_commission_extras x JOIN v ON v.id = x.sale_id
      WHERE v.modalidade::text IS DISTINCT FROM 'lancamento'
        AND x.organization_id = _e.organization_id AND x.papel IN ('corretor_captador', 'corretor_vendedor')
  ), corretores AS (
    SELECT c.captor_id AS id FROM public.exclusive_captures c
      WHERE _e.origem IS DISTINCT FROM 'venda' AND c.id = _e.capture_id
    UNION
    SELECT v.corretor_id FROM v WHERE v.modalidade::text = 'lancamento'
    UNION
    SELECT p.uid FROM p WHERE p.uid IS NOT NULL
    UNION
    SELECT v.corretor_id FROM v
      WHERE v.modalidade::text IS DISTINCT FROM 'lancamento' AND NOT EXISTS (SELECT 1 FROM p WHERE p.uid IS NOT NULL)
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
ALTER FUNCTION public.clicksign_aviso_destinos(public.clicksign_envelopes, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.clicksign_aviso_destinos(public.clicksign_envelopes, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clicksign_aviso_destinos(public.clicksign_envelopes, uuid) TO service_role;

-- ===== 1b) sincronização da Ocorrência sem depender da RLS =====
CREATE OR REPLACE FUNCTION public.sincronizar_ocorrencia_antes_financeiro(p_sale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

  if not found then
    return;
  end if;

  -- t_d4b69854: a trava da imobiliária fica escrita aqui (antes vinha da RLS do dono mt_1b_definer).
  -- Usuário logado: só venda da própria imobiliária. Servidor (service_role/postgres, ex.: webhook): passa.
  if not public.mt_1b_gate(v_sale.organization_id) then
    return;
  end if;

  if v_sale.modalidade = 'lancamento'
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
    and o.organization_id = v_sale.organization_id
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
  from public.sale_payment sp
  where sp.sale_id = p_sale_id
    and sp.organization_id = v_sale.organization_id;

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
  where id = v_occ.id
    and organization_id = v_sale.organization_id;

  perform public.sync_occurrence_commissions(p_sale_id);

  if v_sale.parceria_tipo is null then
    delete from public.occurrence_partners
    where occurrence_id = v_occ.id
      and organization_id = v_sale.organization_id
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
      and organization_id = v_sale.organization_id
      and from_sale = true;

    if not found then
      insert into public.occurrence_partners (
        occurrence_id, organization_id, from_sale, tipo, nome, email, cpf_cnpj, percentual, valor,
        banco, agencia, conta, pix
      ) values (
        v_occ.id, v_sale.organization_id, true, v_sale.parceria_tipo, v_sale.parceria_nome,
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
 SET search_path TO ''
AS $function$
declare
  v_sale public.sales%rowtype;
  v_valor numeric;
  v_occ_id uuid;
begin
  select * into v_sale
  from public.sales
  where id = p_sale_id;

  if not found then
    return;
  end if;

  -- t_d4b69854: trava da imobiliária escrita aqui (antes vinha da RLS do dono mt_1b_definer).
  if not public.mt_1b_gate(v_sale.organization_id) then
    return;
  end if;

  if v_sale.modalidade = 'lancamento'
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
    and organization_id = v_sale.organization_id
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
        and organization_id = v_sale.organization_id
        and managed_by_sale = false
        and valor is not null
        and percentual is distinct from round(valor / v_valor * 100, 3);
    end if;
  end if;
end;
$function$;

ALTER FUNCTION public.sincronizar_ocorrencia_antes_financeiro(uuid) OWNER TO postgres;
ALTER FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sincronizar_ocorrencia_antes_financeiro(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sincronizar_ocorrencia_antes_financeiro(uuid) TO service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(uuid) TO service_role, mt_1b_definer;

COMMIT;
