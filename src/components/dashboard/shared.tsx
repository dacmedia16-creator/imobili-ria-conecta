import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Card, CardContent } from "@/components/ui/card";
import { type ChartConfig } from "@/components/ui/chart";
import {
  fetchResumoGrupoVenda,
  vgvAtivoTotal,
  type ResumoPorGrupo,
} from "@/lib/dashboard-perfil-query";
import { Send, CheckCircle2, DollarSign, Info, type LucideIcon } from "lucide-react";
import { formatBRL } from "@/lib/formato-moeda";

/** Cores compartilhadas do gráfico "Comissão: prevista x concluída" — usado no Dashboard (Painel
 * financeiro, fila) e na Visão Executiva ("Comissão em carteira"), pra manter a mesma legenda/cor
 * nos dois lugares. */
export const comissaoChartConfig = {
  prevista: { label: "Prevista", color: "var(--color-chart-4)" },
  concluida: { label: "Concluída", color: "var(--color-chart-2)" },
} satisfies ChartConfig;

/** Pontinho "i" no canto do card, com o texto explicando como aquele número foi calculado —
 * abre no hover (desktop) e no toque/clique (mobile, onde hover não existe). `stopPropagation` e
 * `preventDefault` no clique evitam disparar a navegação quando o card inteiro é um <Link>
 * (KpiCard com `to`). Compartilhado entre Dashboard e Visão Executiva — mesmo comportamento nas
 * duas telas. */
export function InfoDot({
  text,
  label = "Como esse número foi calculado",
  inline = false,
  popClassName,
}: {
  text: string;
  /** Troca posição e largura da explicação (ex.: dentro de um botão estreito no celular, para não sair
   * da tela). Sem ela, vale o padrão de cada modo. */
  popClassName?: string;
  /** Nome lido pelo leitor de tela (padrão: explicação de número). */
  label?: string;
  /** Ao lado de um selo, em vez do canto do card. A explicação abre embaixo, alinhada à esquerda
   * do primeiro pai com `relative` (ex.: a linha do selo), para não sair da tela no celular. */
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div
      className={
        inline ? "group/info inline-flex align-middle" : "group/info absolute right-1.5 top-1.5"
      }
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={id}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            e.currentTarget.blur();
          }
        }}
        // Ícone continua com 16px, mas a área de toque é ampliada para ~40px pelo ::after.
        // `peer`: com o teclado (Tab), a explicação aparece só de focar o botão.
        className={`peer relative grid h-4 w-4 place-items-center rounded-full transition-colors after:absolute after:-inset-3.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/info:bg-primary group-hover/info:text-primary-foreground ${
          open ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
        }`}
      >
        <Info className="h-2.5 w-2.5" />
      </button>
      <div
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute z-10 rounded-md bg-primary px-2.5 py-2 text-left text-[11px] font-normal normal-case leading-snug tracking-normal text-primary-foreground opacity-0 shadow-lg transition-opacity group-hover/info:opacity-100 group-hover/info:pointer-events-auto peer-focus-visible:opacity-100 ${
          popClassName ??
          (inline ? "left-0 top-full mt-1 w-56 max-w-[70vw]" : "right-0 top-6 w-56 max-w-[70vw]")
        } ${open ? "opacity-100 pointer-events-auto" : ""}`}
      >
        {text}
      </div>
    </div>
  );
}

export function KpiCard({
  icon: Icon,
  label,
  value,
  to,
  search,
  info,
  display,
}: {
  icon: LucideIcon;
  label: string;
  value: number | string;
  to?: string;
  /** Filtros da lista de destino (ex.: Vendas já filtrada pelo status do cartão). */
  search?: Record<string, unknown>;
  info?: string;
  /** Como mostrar o valor (ex.: NumberTicker); `value` continua definindo o estado "zerado". */
  display?: ReactNode;
}) {
  const numeric =
    typeof value === "number"
      ? value
      : Number(
          String(value)
            .replace(/[^\d,.-]/g, "")
            .replace(/\./g, "")
            .replace(",", "."),
        );
  const isZero = !Number.isNaN(numeric) && numeric === 0;
  const inner = (
    <Card className={`relative ${to ? "transition hover:shadow-md" : ""}`}>
      {info && <InfoDot text={info} />}
      <CardContent className="flex items-center gap-3 p-4">
        <div
          className={`rounded-md p-2 ${isZero ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"}`}
        >
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <div
            className={`text-xl font-semibold leading-none ${isZero ? "text-muted-foreground" : ""}`}
          >
            {display ?? value}
          </div>
          <div className="mt-1 text-xs text-muted-foreground pr-4">{label}</div>
        </div>
      </CardContent>
    </Card>
  );
  return to ? (
    <Link to={to} search={search as never}>
      {inner}
    </Link>
  ) : (
    inner
  );
}

export function MovimentacaoCard({
  icon: Icon,
  label,
  quantidade,
  vgv,
  info,
  detalhe,
}: {
  icon: LucideIcon;
  label: string;
  quantidade: number;
  vgv?: number;
  info?: string;
  /** Linha extra abaixo do rótulo (ex.: "3 canceladas · 1 distrato"). */
  detalhe?: string | null;
}) {
  return (
    <Card className="relative">
      {info && <InfoDot text={info} />}
      <CardContent className="flex items-center gap-3 p-4">
        <div
          className={`rounded-md p-2 ${quantidade === 0 ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"}`}
        >
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <div
            className={`text-xl font-semibold leading-none ${quantidade === 0 ? "text-muted-foreground" : ""}`}
          >
            {quantidade}
          </div>
          <div className="mt-1 text-xs text-muted-foreground pr-4">{label}</div>
          {detalhe && (
            <div
              className="mt-0.5 text-xs text-muted-foreground"
              data-testid="movimentacao-detalhe"
            >
              {detalhe}
            </div>
          )}
          {vgv !== undefined && (
            <div className="mt-0.5 text-xs text-muted-foreground">VGV: {formatBRL(vgv)}</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Posição ATUAL de VGV (não confundir com a Movimentação do período, que é histórico de eventos) —
 * escopada por um conjunto de corretores, ou `"todas"` pra financeiro/admin/super_admin (que já
 * enxergam toda a `sales` via RLS). Usado no painel do Corretor (`[user.id]`) e do Gestor
 * (`Array.from(teamIds)`) no Dashboard, e na Visão Executiva ("da imobiliária").
 *
 * Cada venda pertence a exatamente um grupo pelo status ATUAL (classificarGrupoVenda é exaustivo e
 * mutuamente exclusivo) — por isso "VGV em andamento" + "VGV confirmado" nunca contam a mesma
 * venda duas vezes, e "VGV ativo total" (vgvAtivoTotal) é a soma direta dos dois sem risco de
 * sobreposição. Vendas de Lançamento que pulam contrato_assinado (vão direto de rascunho pra
 * ocorrencia_analise_financeiro — ver criar_ocorrencia_lancamento_rpc) já caem em "confirmada"
 * porque a classificação é só por status, não por modalidade nem por caminho percorrido.
 *
 * Não usa dashboard_stats() nem RPC nova — busca direta em `sales` (RLS já restringe pelo papel de
 * quem está logado) mais `agruparVendasPorGrupoComVgv` (dashboard-perfil-query.ts), pura e testada
 * isoladamente.
 */
export function ResumoGrupoVendaCards({
  corretorIds,
  sufixoLabel,
}: {
  corretorIds: string[] | "todas";
  sufixoLabel?: string;
}) {
  const idsKey = corretorIds === "todas" ? "todas" : [...corretorIds].sort().join(",");
  const [resumo, setResumo] = useState<ResumoPorGrupo | null>(null);

  useEffect(() => {
    if (idsKey !== "todas" && idsKey === "") {
      setResumo(null);
      return;
    }
    let cancelado = false;
    fetchResumoGrupoVenda(idsKey === "todas" ? "todas" : idsKey.split(","))
      .then((r) => {
        if (!cancelado) setResumo(r);
      })
      .catch((e: unknown) => {
        // Silencioso na interface de propósito: são cards a mais dentro de um painel que já tem
        // outros KPIs funcionando (vindos de dashboard_stats()) — um erro aqui não deve quebrar
        // nem exibir mensagem técnica sobre o resto do painel, só ficar de fora.
        console.error("fetchResumoGrupoVenda:", e);
      });
    return () => {
      cancelado = true;
    };
  }, [idsKey]);

  if (!resumo) return null;

  // Insere o sufixo (ex.: "da equipe", "da imobiliária") logo antes do travessão do rótulo
  // recomendado, mantendo o "— explicação" no final: "VGV em andamento da equipe — ainda não
  // confirmado".
  const rotulo = (base: string) => (sufixoLabel ? `${base} ${sufixoLabel}` : base);
  const ativoTotal = vgvAtivoTotal(resumo);

  return (
    <>
      <MovimentacaoCard
        icon={Send}
        label={rotulo("VGV REMAX em andamento")}
        quantidade={resumo.futura.quantidade}
        vgv={resumo.futura.vgv}
        info="Ainda não confirmado. VGV atribuído à REMAX, já sem parceria externa, das vendas já enviadas e ainda sem contrato assinado. Rascunhos ficam de fora."
      />
      <MovimentacaoCard
        icon={CheckCircle2}
        label={rotulo("VGV REMAX confirmado")}
        quantidade={resumo.confirmada.quantidade}
        vgv={resumo.confirmada.vgv}
        info="Contrato assinado ou já avançado ao financeiro. VGV atribuído à REMAX, já sem parceria externa."
      />
      <MovimentacaoCard
        icon={DollarSign}
        label={rotulo("VGV REMAX ativo total")}
        quantidade={ativoTotal.quantidade}
        vgv={ativoTotal.vgv}
        info="Soma direta de “em andamento” + “confirmado”. Cada venda ativa pertence a
          exatamente um desses dois grupos pelo status atual, então nunca é contada duas vezes."
      />
    </>
  );
}
