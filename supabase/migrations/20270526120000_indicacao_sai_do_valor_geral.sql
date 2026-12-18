-- Indicação sai do valor geral (Denis, 18/12/2026, cartão t_a2289484) — SÓ vendas novas.
-- Regra nova (sales.regra_indicador = 'imobiliaria'): o indicador do captador e do vendedor NÃO é descontado
-- do corretor; sai do saldo da imobiliária (valor geral), como Gestores/Team Leaders.
--   líquido do lado = comissão do lado − extras do lado ; saldo líquido da imobiliária −= indicadores.
-- Regra antiga ('corretor'): idêntica à atual. Todas as vendas JÁ existentes ficam 'corretor' (nada muda de valor);
-- vendas criadas daqui em diante nascem 'imobiliaria' (default da coluna). Sem liga/desliga por imobiliária.
-- Mudar o marcador de uma venda por usuário logado é bloqueado (trigger), para a regra não mudar sob a venda.
-- Rollback: supabase/rollback/20270526120000_indicacao_sai_do_valor_geral.sql

do $coluna$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'sales' and column_name = 'regra_indicador') then
    -- 1) nasce 'corretor' em TODAS as vendas existentes; 2) o default passa a 'imobiliaria' (vendas novas).
    alter table public.sales add column regra_indicador text not null default 'corretor';
    alter table public.sales add constraint sales_regra_indicador_check check (regra_indicador in ('corretor', 'imobiliaria'));
    alter table public.sales alter column regra_indicador set default 'imobiliaria';
  end if;
end
$coluna$;

comment on column public.sales.regra_indicador is
  'Quem arca com o indicador: corretor = desconta do líquido do lado (vendas antigas); imobiliaria = sai do valor geral/saldo da imobiliária (vendas novas, padrão).';

create or replace function public.enforce_sales_regra_indicador_imutavel()
returns trigger
language plpgsql
set search_path to 'public'
as $f$
begin
  if new.regra_indicador is distinct from old.regra_indicador and auth.uid() is not null then
    raise exception 'A regra do indicador da venda não pode ser alterada.' using errcode = '42501';
  end if;
  return new;
end;
$f$;

drop trigger if exists trg_sales_regra_indicador_imutavel on public.sales;
create trigger trg_sales_regra_indicador_imutavel
  before update of regra_indicador on public.sales
  for each row execute function public.enforce_sales_regra_indicador_imutavel();

do $migration$
declare
  v_def text;
  v_new text;
  v_n text;
begin
  select pg_get_functiondef('public.calcular_distribuicao_venda(public.sales)'::regprocedure) into v_def;
  if position('regra_indicador' in v_def) > 0 then
    null; -- já aplicada
  else
    v_new := v_def;
    -- (a) "indicador ultrapassa a comissão do lado" só vale para a regra antiga
    v_new := replace(v_new, $o$  if v_indicador_captador - v_captador > 0.01 then$o$,
                            $n$  if v_sale.regra_indicador = 'corretor' and v_indicador_captador - v_captador > 0.01 then$n$);
    v_new := replace(v_new, $o$  if v_indicador_vendedor - v_vendedor > 0.01 then$o$,
                            $n$  if v_sale.regra_indicador = 'corretor' and v_indicador_vendedor - v_vendedor > 0.01 then$n$);
    -- (b) líquido do lado: sem indicador na regra nova
    v_new := replace(v_new, $o$  v_liquido_captador := v_captador - v_indicador_captador - v_extra_captador;$o$,
                            $n$  v_liquido_captador := v_captador - (case when v_sale.regra_indicador = 'corretor' then v_indicador_captador else 0 end) - v_extra_captador;$n$);
    v_new := replace(v_new, $o$  v_liquido_vendedor := v_vendedor - v_indicador_vendedor - v_extra_vendedor;$o$,
                            $n$  v_liquido_vendedor := v_vendedor - (case when v_sale.regra_indicador = 'corretor' then v_indicador_vendedor else 0 end) - v_extra_vendedor;$n$);
    -- (c) saldo da imobiliária deduz o indicador na regra nova
    v_new := replace(v_new, $o$  v_saldo_liquido := v_saldo_inicial - v_gestores_team_leaders - v_extra_imobiliaria - v_comissoes_manuais;$o$,
                            $n$  v_saldo_liquido := v_saldo_inicial - v_gestores_team_leaders - v_extra_imobiliaria - v_comissoes_manuais
    - (case when v_sale.regra_indicador = 'imobiliaria' then v_indicador_captador + v_indicador_vendedor else 0 end);$n$);
    v_new := replace(v_new, $o$(gestores, Team Leaders e extras) ultrapassam o saldo disponível$o$,
                            $n$(gestores, Team Leaders' || (case when v_sale.regra_indicador = 'imobiliaria' then ', extras e indicadores' else ' e extras' end) || ') ultrapassam o saldo disponível$n$);
    -- (d) devolve a regra usada
    v_new := replace(v_new, $o$    'indicador_captador', v_indicador_captador,$o$,
                            $n$    'regra_indicador', v_sale.regra_indicador,
    'indicador_captador', v_indicador_captador,$n$);
    if position('regra_indicador = ''corretor'' and v_indicador_captador' in v_new) = 0
       or position('regra_indicador = ''corretor'' and v_indicador_vendedor' in v_new) = 0
       or position('then v_indicador_captador else 0 end) - v_extra_captador' in v_new) = 0
       or position('then v_indicador_vendedor else 0 end) - v_extra_vendedor' in v_new) = 0
       or position('v_indicador_captador + v_indicador_vendedor else 0 end)' in v_new) = 0
       or position('''regra_indicador'', v_sale.regra_indicador' in v_new) = 0
       or position('e indicadores' in v_new) = 0 then
      raise exception 'Trecho esperado de calcular_distribuicao_venda não encontrado; migration interrompida com segurança.';
    end if;
    execute v_new;
  end if;

  -- "Minha comissão": o que foi descontado DO corretor só inclui o indicador na regra antiga.
  select pg_get_functiondef('public.minha_comissao_vendas(date,date)'::regprocedure) into v_def;
  if position('regra_indicador' in v_def) = 0 then
    v_n := replace(v_def, $o$CASE WHEN b.eh_capt THEN coalesce((b.d ->> 'indicador_captador')::numeric, 0) ELSE 0 END$o$,
                          $n$CASE WHEN b.eh_capt AND coalesce(b.d ->> 'regra_indicador', 'corretor') = 'corretor' THEN coalesce((b.d ->> 'indicador_captador')::numeric, 0) ELSE 0 END$n$);
    v_n := replace(v_n, $o$CASE WHEN b.eh_vend THEN coalesce((b.d ->> 'indicador_vendedor')::numeric, 0) ELSE 0 END$o$,
                        $n$CASE WHEN b.eh_vend AND coalesce(b.d ->> 'regra_indicador', 'corretor') = 'corretor' THEN coalesce((b.d ->> 'indicador_vendedor')::numeric, 0) ELSE 0 END$n$);
    if position('regra_indicador' in v_n) = 0 or v_n = v_def then
      raise exception 'Trecho esperado de minha_comissao_vendas não encontrado; migration interrompida com segurança.';
    end if;
    execute v_n;
  end if;
end
$migration$;

-- Regra 1 do CHECKLIST_MIGRATIONS: recalcula o resultado gravado e confere (vendas antigas = 'corretor' → sem mudança).
do $r$ begin perform public.venda_distribuicao_recalcular_todas(); end $r$;
do $c$ begin
  if exists (select 1 from public.venda_distribuicao_conferir()) then
    raise exception 'reconciliação falhou: resultado gravado diferente do cálculo ao vivo';
  end if;
end $c$;
