-- ADM MAX — t_25ae4815 (auditoria t_75233d5a, itens C2 e C7, Pacote P1). Decisão de Denis em 03/12/2026
-- (tópico 6238, "1 a"): depois que a Ocorrência existe, ela é a FONTE dos valores. A sincronização vinda da
-- venda (Resumo, Pagamento e extras) só PREENCHE o que estiver vazio na Ocorrência e nunca sobrescreve.
--
-- Bug (C2): sincronizar_ocorrencia_antes_financeiro roda a cada gravação no Resumo, no Pagamento (mesmo sem
-- mudança) e nos extras, e ao enviar ao Financeiro. Ela copiava SEMPRE valores, %, comissão, financiamento,
-- OBA e a parceria da venda para a Ocorrência e apagava as correções feitas na aba Ocorrência (prova em
-- rollback no relatório: comissão 26.823,45 voltou a 26.700,00 e o banco voltou a "Caixa").
--
-- O que muda:
-- 1) sincronizar_ocorrencia_antes_financeiro:
--    - valor_anunciado, valor_negociado, percentual_comissao, valor_comissao: só quando NULL na Ocorrência.
--    - financiamento: se o bloco inteiro da Ocorrência está vazio (financiamento e OBA desmarcados, sem
--      valor, banco, correspondente e previsão), herda o bloco do Pagamento como antes. Se a Ocorrência já
--      tem financiamento marcado, só completa valor, banco, correspondente e previsão VAZIOS. Os sim/não
--      (financiamento, oba_credito) preenchidos na Ocorrência nunca são trocados.
--    - previsão de recebimento: igual ao PR #481 (20270202120000), herda só se as 3 parcelas estão vazias.
--    - parceria from_sale: a linha existente só recebe os campos vazios. Sem linha, ela é criada como antes;
--      se a venda deixa de ter parceria, a linha from_sale continua sendo apagada (remoção na origem).
--    - sync_occurrence_commissions continua sendo chamada (a divisão é gerada pela venda; linhas manuais
--      do Financeiro já eram preservadas).
-- 2) C7: o gatilho de status passa a se chamar trg_a_sales_sync_antes_financeiro_status, para rodar ANTES
--    de trg_bloquear_avanco_com_previsao_incompleta (gatilhos BEFORE disparam em ordem alfabética). Assim a
--    validação olha a Ocorrência já completada.
-- 3) Remove 3 funções sem chamador (conferido em produção em 03/12: sem gatilho, cron, view ou dependência):
--    sincronizar_previsao_ocorrencia_pendente(uuid), trg_sincronizar_previsao_ocorrencia_pendente() (função
--    de gatilho sem gatilho, única que chamava a anterior) e sincronizar_base_financeira_ocorrencia(uuid).
--    DROP sem CASCADE: se aparecer alguma dependência, a migration falha inteira.
-- CREATE OR REPLACE mantém dono (mt_1b_definer em produção) e permissões. Fora do escopo:
-- sincronizar_comissao_ocorrencia_em_analise (etapa de análise) e validate_sale_status_transition.
-- Desfazer: supabase/rollback/20270205120000_ocorrencia_fonte_dos_valores.rollback.sql

BEGIN;
-- O ALTER TRIGGER pega trava exclusiva em sales: se outra transação longa (ex.: pg_dump do backup) estiver
-- lendo a tabela, falha em 5 s em vez de enfileirar e travar a tela de vendas. Basta rodar de novo.
SET LOCAL lock_timeout = '5s';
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

-- C7: copiar antes de validar (BEFORE UPDATE dispara em ordem alfabética de nome).
ALTER TRIGGER trg_sales_sync_antes_financeiro_status ON public.sales
  RENAME TO trg_a_sales_sync_antes_financeiro_status;

-- Funções sem chamador (restos de 20260902154000 e 20260902200000).
DROP FUNCTION public.trg_sincronizar_previsao_ocorrencia_pendente();
DROP FUNCTION public.sincronizar_previsao_ocorrencia_pendente(uuid);
DROP FUNCTION public.sincronizar_base_financeira_ocorrencia(uuid);
COMMIT;
