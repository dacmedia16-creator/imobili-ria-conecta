-- ADM MAX — t_c0e1c558 (diagnóstico t_49a02179) — aprovado por Denis em 03/12/2026 ("sim", tópico 6238).
-- Bug: ao enviar a venda ao Financeiro (gatilho trg_sales_sync_antes_financeiro_status) ou ao editar
-- comissão/parceria antes disso (trg_sales_sync_antes_financeiro), sincronizar_ocorrencia_antes_financeiro
-- copiava SEMPRE sales.previsao_recebimento_* para occurrences.prev_recebimento_*. Desde t_8f18d797 a
-- previsão é digitada só na Ocorrência (o Resumo fica vazio), então a cópia apagava as parcelas e o envio
-- era recusado com "Previsão de recebimento não informada".
-- Correção: as 3 parcelas previstas da Ocorrência só são copiadas da venda quando as 3 estão VAZIAS na
-- Ocorrência (sem data, sem valor e sem forma). Se houver qualquer parcela na Ocorrência, nada da previsão
-- é tocado. Todos os outros campos continuam sincronizados exatamente como antes.
-- CREATE OR REPLACE mantém dono (mt_1b_definer em produção) e permissões atuais.
-- Desfazer: supabase/rollback/20270202120000_ocorrencia_preserva_previsao.rollback.sql

BEGIN;
CREATE OR REPLACE FUNCTION public.sincronizar_ocorrencia_antes_financeiro(p_sale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sale public.sales%rowtype;
  v_payment public.sale_payment%rowtype;
  v_occ_id uuid;
  -- t_c0e1c558: true quando a Ocorrência não tem nenhuma parcela prevista (pode herdar do Resumo).
  v_prev_vazia boolean;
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

  select o.id,
         o.prev_recebimento_valor is null
           and o.prev_recebimento_data is null
           and nullif(btrim(o.prev_recebimento_forma), '') is null
           and o.prev_recebimento2_valor is null
           and o.prev_recebimento2_data is null
           and nullif(btrim(o.prev_recebimento2_forma), '') is null
           and o.prev_recebimento3_valor is null
           and o.prev_recebimento3_data is null
           and nullif(btrim(o.prev_recebimento3_forma), '') is null
    into v_occ_id, v_prev_vazia
  from public.occurrences o
  where o.sale_id = p_sale_id
    and o.status = 'pendente';

  if v_occ_id is null then
    return;
  end if;

  select * into v_payment
  from public.sale_payment
  where sale_id = p_sale_id;

  update public.occurrences
  set
    valor_anunciado = v_sale.valor_anunciado,
    valor_negociado = v_sale.valor_negociado,
    percentual_comissao = v_sale.percentual_comissao,
    valor_comissao = coalesce(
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
    financiamento = coalesce(v_payment.financiamento, false),
    financiamento_valor = v_payment.financiamento_valor,
    financiamento_banco = v_payment.financiamento_banco,
    financiamento_correspondente = v_payment.financiamento_correspondente,
    financiamento_previsao = v_payment.financiamento_previsao,
    oba_credito = coalesce(v_payment.oba_credito, false)
  where id = v_occ_id;

  perform public.sync_occurrence_commissions(p_sale_id);

  if v_sale.parceria_tipo is null then
    delete from public.occurrence_partners
    where occurrence_id = v_occ_id
      and from_sale = true;
  else
    update public.occurrence_partners
    set
      tipo = v_sale.parceria_tipo,
      nome = v_sale.parceria_nome,
      -- Venda sem e-mail (legado) não apaga o que o Financeiro já preencheu.
      email = coalesce(nullif(trim(coalesce(v_sale.parceria_email, '')), ''), email),
      cpf_cnpj = v_sale.parceria_cpf_cnpj,
      percentual = v_sale.parceria_percentual,
      valor = v_sale.parceria_valor
    where occurrence_id = v_occ_id
      and from_sale = true;

    if not found then
      insert into public.occurrence_partners (
        occurrence_id, from_sale, tipo, nome, email, cpf_cnpj, percentual, valor,
        banco, agencia, conta, pix
      ) values (
        v_occ_id, true, v_sale.parceria_tipo, v_sale.parceria_nome,
        nullif(trim(coalesce(v_sale.parceria_email, '')), ''),
        v_sale.parceria_cpf_cnpj, v_sale.parceria_percentual, v_sale.parceria_valor,
        v_sale.parceria_banco, v_sale.parceria_agencia, v_sale.parceria_conta,
        v_sale.parceria_pix
      );
    end if;
  end if;
end;
$function$;
COMMIT;
