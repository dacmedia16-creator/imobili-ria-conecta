-- Rollback de 20270526120000_indicacao_sai_do_valor_geral.sql.
-- ATENÇÃO: depois do rollback, vendas criadas com a regra nova ('imobiliaria') passam a ser calculadas pela regra
-- antiga (indicador volta a sair do corretor). Por isso o rollback RECUSA rodar se existir venda 'imobiliaria' com
-- indicador, a menos que se confirme antes: set max.rollback_indicacao = 'sim';
do $rb$
declare
  v_def text;
  v_old text;
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'sales' and column_name = 'regra_indicador') then
    if exists (select 1 from public.sales
                where regra_indicador = 'imobiliaria'
                  and (coalesce(valor_comissao_indicador_captador, 0) > 0 or coalesce(valor_comissao_indicador_vendedor, 0) > 0))
       and coalesce(current_setting('max.rollback_indicacao', true), '') <> 'sim' then
      raise exception 'Há vendas novas com indicador: o rollback mudaria o valor delas. Confirme com set max.rollback_indicacao = ''sim''.';
    end if;
  end if;

  select pg_get_functiondef('public.calcular_distribuicao_venda(public.sales)'::regprocedure) into v_def;
  if position('regra_indicador' in v_def) > 0 then
    v_old := v_def;
    v_old := replace(v_old, $n$  if v_sale.regra_indicador = 'corretor' and v_indicador_captador - v_captador > 0.01 then$n$, $o$  if v_indicador_captador - v_captador > 0.01 then$o$);
    v_old := replace(v_old, $n$  if v_sale.regra_indicador = 'corretor' and v_indicador_vendedor - v_vendedor > 0.01 then$n$, $o$  if v_indicador_vendedor - v_vendedor > 0.01 then$o$);
    v_old := replace(v_old, $n$  v_liquido_captador := v_captador - (case when v_sale.regra_indicador = 'corretor' then v_indicador_captador else 0 end) - v_extra_captador;$n$, $o$  v_liquido_captador := v_captador - v_indicador_captador - v_extra_captador;$o$);
    v_old := replace(v_old, $n$  v_liquido_vendedor := v_vendedor - (case when v_sale.regra_indicador = 'corretor' then v_indicador_vendedor else 0 end) - v_extra_vendedor;$n$, $o$  v_liquido_vendedor := v_vendedor - v_indicador_vendedor - v_extra_vendedor;$o$);
    v_old := replace(v_old, $n$  v_saldo_liquido := v_saldo_inicial - v_gestores_team_leaders - v_extra_imobiliaria - v_comissoes_manuais
    - (case when v_sale.regra_indicador = 'imobiliaria' then v_indicador_captador + v_indicador_vendedor else 0 end);$n$, $o$  v_saldo_liquido := v_saldo_inicial - v_gestores_team_leaders - v_extra_imobiliaria - v_comissoes_manuais;$o$);
    v_old := replace(v_old, $n$(gestores, Team Leaders, extras' || (case when v_sale.regra_indicador = 'imobiliaria' then ' e indicadores' else '' end) || ') ultrapassam o saldo disponível$n$, $o$(gestores, Team Leaders e extras) ultrapassam o saldo disponível$o$);
    v_old := replace(v_old, $n$    'regra_indicador', v_sale.regra_indicador,
    'indicador_captador', v_indicador_captador,$n$, $o$    'indicador_captador', v_indicador_captador,$o$);
    if position('regra_indicador' in v_old) > 0 then
      raise exception 'Rollback de calcular_distribuicao_venda incompleto; interrompido com segurança.';
    end if;
    execute v_old;
  end if;

  select pg_get_functiondef('public.minha_comissao_vendas(date,date)'::regprocedure) into v_def;
  if position('regra_indicador' in v_def) > 0 then
    v_old := replace(v_def, $n$CASE WHEN b.eh_capt AND coalesce(b.d ->> 'regra_indicador', 'corretor') = 'corretor' THEN$n$, $o$CASE WHEN b.eh_capt THEN$o$);
    v_old := replace(v_old, $n$CASE WHEN b.eh_vend AND coalesce(b.d ->> 'regra_indicador', 'corretor') = 'corretor' THEN$n$, $o$CASE WHEN b.eh_vend THEN$o$);
    if position('regra_indicador' in v_old) > 0 then
      raise exception 'Rollback de minha_comissao_vendas incompleto; interrompido com segurança.';
    end if;
    execute v_old;
  end if;
end
$rb$;

drop trigger if exists trg_sales_regra_indicador_imutavel on public.sales;
drop function if exists public.enforce_sales_regra_indicador_imutavel();
alter table public.sales drop constraint if exists sales_regra_indicador_check;
alter table public.sales drop column if exists regra_indicador;

do $r$ begin perform public.venda_distribuicao_recalcular_todas(); end $r$;
do $c$ begin
  if exists (select 1 from public.venda_distribuicao_conferir()) then
    raise exception 'reconciliação falhou: resultado gravado diferente do cálculo ao vivo';
  end if;
end $c$;
