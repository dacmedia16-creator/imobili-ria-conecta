// Selo da esteira de venda no card do CRM (t_0a1a69a3, Denis 29/11). Lógica pura (sem tela/banco).
// Rótulo: reaproveita STATUS_LABEL da venda (mesmo texto da tela /vendas). Cor: só dá sentido ao
// status — alerta para devolvida/cancelada, verde para assinada/concluída, o resto neutro ou azul.
import { STATUS_LABEL, type SaleStatus } from "@/lib/status";

export type TomSelo = "red" | "green" | "blue" | "slate";

const TOM_POR_STATUS: Record<SaleStatus, TomSelo> = {
  rascunho: "slate",
  enviada_revisao: "blue",
  devolvida_ajuste: "red",
  aprovada_gestor: "blue",
  enviada_juridico: "blue",
  em_elaboracao_contrato: "blue",
  contrato_conferencia_gestor: "blue",
  contrato_conferencia_corretor: "blue",
  contrato_ok_corretor: "blue",
  aguardando_assinatura: "blue",
  contrato_assinado: "green",
  ocorrencia_pendente: "blue",
  ocorrencia_analise_financeiro: "blue",
  ocorrencia_devolvida_gestor: "red",
  ocorrencia_concluida: "green",
  arquivada: "slate",
  cancelada: "red",
};

export type SeloVenda =
  | { tipo: "status"; saleId: string; status: SaleStatus; texto: string; tom: TomSelo }
  /** Usuário não vê a venda (RLS) ou a consulta falhou: selo genérico, sem status nem link. */
  | { tipo: "generico"; texto: "Venda vinculada"; tom: "green" };

const GENERICO: SeloVenda = { tipo: "generico", texto: "Venda vinculada", tom: "green" };

/** Mapa sale_id → status, a partir de UMA consulta para o quadro inteiro. */
export function mapaStatusVendas(
  linhas: { id: string; status: string | null }[] | null | undefined,
): Map<string, SaleStatus> {
  const m = new Map<string, SaleStatus>();
  for (const l of linhas ?? []) {
    if (l.status && l.status in STATUS_LABEL) m.set(l.id, l.status as SaleStatus);
  }
  return m;
}

/** Selo do lead; null quando o lead não tem venda vinculada. */
export function seloVenda(
  saleId: string | null | undefined,
  statusPorVenda: Map<string, SaleStatus> | undefined,
): SeloVenda | null {
  if (!saleId) return null;
  const status = statusPorVenda?.get(saleId);
  if (!status) return GENERICO;
  return {
    tipo: "status",
    saleId,
    status,
    texto: STATUS_LABEL[status],
    tom: TOM_POR_STATUS[status],
  };
}
