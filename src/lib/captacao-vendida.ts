// Captação vendida encerra as cobranças (Denis 29/11/2026, t_b7ee343b).
// A situação vem da venda ATIVA ligada à captação (exclusive_venda_da_captacao → venda_situacao_captacao):
// contrato assinado ou ocorrência = "vendida". Venda arquivada/cancelada (distrato) não volta da RPC, e a venda
// que voltou para negociação vem como "em_negociacao": nos dois casos a captação volta a cobrar sozinha.
// O banco usa a MESMA regra (exclusive_captacao_vendida, migration 20270111120000).
import type { PlanItem, PlanSummary } from "@/lib/feedback-captacao";
import { planItemState, planSummary } from "@/lib/feedback-captacao";

export type SituacaoVenda = "rascunho" | "em_negociacao" | "vendida";

/** true = a captação está encerrada pela venda (não cobra plano, anúncio nem vencimento). */
export function encerradaPelaVenda(venda: { situacao: SituacaoVenda } | null | undefined): boolean {
  return venda?.situacao === "vendida";
}

export type EstadoItemPlano = ReturnType<typeof planItemState> | "encerrada_venda";

/** Item feito continua "feito" (histórico intacto); o que faltava vira "encerrada pela venda", nunca "atrasada". */
export function estadoItemPlano(it: PlanItem, hoje: string, encerrada: boolean): EstadoItemPlano {
  const st = planItemState(it, hoje);
  return encerrada && st !== "feito" ? "encerrada_venda" : st;
}

/** Resumo do plano: com a captação encerrada pela venda, nada conta como atrasado. */
export function resumoPlano(items: PlanItem[], hoje: string, encerrada: boolean): PlanSummary {
  const r = planSummary(items, hoje);
  return encerrada ? { ...r, atrasadas: 0 } : r;
}
