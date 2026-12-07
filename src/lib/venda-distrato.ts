// PR4a (SPEC t_9394be96 item 7 / ADR 1, cartão t_abacb0b6): "Distrato" como RÓTULO DERIVADO, sem status novo.
// O status no banco continua 'cancelada'; os números (vendas, VGV, comissão) não mudam. A fonte da verdade é a
// função de banco venda_tipo_encerramento(_sale) (migration 20270226140000); este arquivo tem:
//   - o espelho puro da regra (para teste e documentação);
//   - o texto do chip ("Distrato" no lugar de "Cancelada");
//   - a divisão das "encerradas" da Movimentação do período (soma igual);
//   - a coluna tipo_encerramento das exportações;
//   - a leitura em lote pela RPC, FAIL-CLOSED: se a função não existir (rollback) ou falhar, nenhuma venda recebe
//     rótulo e o site mostra "Cancelada" como antes.
import { STATUS_LABEL, type SaleStatus } from "@/lib/status";

export type TipoEncerramento = "distrato" | "cancelamento";

export const ROTULO_DISTRATO = "Distrato";

/** Um evento do histórico de status da venda (sale_status_history). */
export type EventoStatusVenda = { para: string; created_at: string };

/** Etapas que contam como "assinada" para o distrato. Lançamento não passa por contrato assinado: vai direto ao
 * financeiro (ocorrencia_analise_financeiro), que vale como assinatura só nessa modalidade. */
function contaComoAssinada(para: string, modalidade: string | null | undefined): boolean {
  return (
    para === "contrato_assinado" ||
    (modalidade === "lancamento" && para === "ocorrencia_analise_financeiro")
  );
}

/**
 * Espelho de public.venda_tipo_encerramento (mesma regra, para teste):
 *   'distrato'     = status 'cancelada' e houve assinatura ANTES do evento 'cancelada';
 *   'cancelamento' = status 'cancelada' sem assinatura antes;
 *   null           = qualquer outro status (arquivada NÃO é distrato).
 * Sem evento 'cancelada' no histórico (venda antiga), toda assinatura registrada conta como anterior.
 */
export function tipoEncerramentoDoHistorico(
  status: string,
  modalidade: string | null | undefined,
  historico: EventoStatusVenda[],
): TipoEncerramento | null {
  if (status !== "cancelada") return null;
  const cancelamentos = historico
    .filter((h) => h.para === "cancelada")
    .map((h) => new Date(h.created_at).getTime());
  const canceladaEm = cancelamentos.length ? Math.max(...cancelamentos) : Infinity;
  const assinadaAntes = historico.some(
    (h) => contaComoAssinada(h.para, modalidade) && new Date(h.created_at).getTime() < canceladaEm,
  );
  return assinadaAntes ? "distrato" : "cancelamento";
}

/** Texto do chip de status: "Distrato" no lugar de "Cancelada"; nos demais casos, o rótulo de sempre. */
export function rotuloStatusVenda(
  status: SaleStatus,
  tipo: TipoEncerramento | null | undefined,
): string {
  if (status === "cancelada" && tipo === "distrato") return ROTULO_DISTRATO;
  return STATUS_LABEL[status];
}

/** Valor da coluna tipo_encerramento nas exportações ("" quando não se aplica ou não foi possível ler). */
export function colunaTipoEncerramento(
  status: string | null | undefined,
  tipo: TipoEncerramento | null | undefined,
): string {
  return status === "cancelada" && tipo ? tipo : "";
}

export type EncerradasSeparadas = {
  /** Total que a RPC dashboard_movimentacao_periodo já devolve (inalterado). */
  encerradas: number;
  distratos: number;
  /** encerradas − distratos: canceladas sem assinatura e arquivadas (como o cartão sempre contou). */
  canceladas: number;
};

/**
 * Divide as "encerradas" da Movimentação do período. Os distratos são um SUBCONJUNTO das encerradas, então a soma
 * canceladas + distratos é sempre igual ao total de antes. Número inválido (falha de leitura) vira 0 distratos:
 * o cartão continua mostrando o total de encerradas (fail-closed).
 */
export function separarEncerradas(encerradas: number, distratos: number): EncerradasSeparadas {
  const d = Number.isInteger(distratos) && distratos > 0 && distratos <= encerradas ? distratos : 0;
  return { encerradas, distratos: d, canceladas: encerradas - d };
}

/** Linha do cartão "Foram encerradas no período": "3 canceladas · 1 distrato" (só com encerradas > 0). */
export function detalheEncerradas(e: EncerradasSeparadas): string | null {
  if (e.encerradas <= 0) return null;
  const c = `${e.canceladas} ${e.canceladas === 1 ? "cancelada" : "canceladas"}`;
  const d = `${e.distratos} ${e.distratos === 1 ? "distrato" : "distratos"}`;
  return `${c} · ${d}`;
}

type RpcTipo = (
  fn: "venda_tipo_encerramento",
  args: { _sale: string },
) => PromiseLike<{ data: unknown; error: unknown }>;

/**
 * Lê o tipo de encerramento das vendas CANCELADAS da lista (as outras nunca têm rótulo, então nem consulta).
 * Fail-closed por venda: erro ou resposta fora de 'distrato'/'cancelamento' = sem rótulo ("Cancelada").
 */
export async function buscarTiposEncerramento(
  rpc: RpcTipo,
  vendas: { id: string; status: string | null | undefined }[],
): Promise<Record<string, TipoEncerramento>> {
  const ids = Array.from(new Set(vendas.filter((v) => v.status === "cancelada").map((v) => v.id)));
  const pares = await Promise.all(
    ids.map(async (id) => {
      try {
        const { data, error } = await rpc("venda_tipo_encerramento", { _sale: id });
        if (error) return null;
        return data === "distrato" || data === "cancelamento"
          ? ([id, data as TipoEncerramento] as const)
          : null;
      } catch {
        return null;
      }
    }),
  );
  const mapa: Record<string, TipoEncerramento> = {};
  for (const p of pares) if (p) mapa[p[0]] = p[1];
  return mapa;
}

/**
 * Distratos da Movimentação do período: vendas com o evento 'cancelada' dentro de [início, fim) que a função
 * rotula como distrato. 'cancelada' é estado final (nenhuma transição sai dele), então toda venda cancelada no
 * período termina o período "encerrada" na RPC dashboard_movimentacao_periodo: os distratos são um subconjunto
 * das encerradas. `idsCanceladasNoPeriodo` lê sale_status_history com a RLS de quem está logado.
 */
export async function contarDistratosPeriodo(
  idsCanceladasNoPeriodo: () => Promise<string[]>,
  rpc: RpcTipo,
): Promise<number> {
  const ids = await idsCanceladasNoPeriodo();
  const tipos = await buscarTiposEncerramento(
    rpc,
    ids.map((id) => ({ id, status: "cancelada" })),
  );
  return Object.values(tipos).filter((t) => t === "distrato").length;
}
