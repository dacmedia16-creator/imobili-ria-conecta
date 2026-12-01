/**
 * Filtro "Todos | Venda | Locação" do Painel de leads (t_23cb4475, pedido de Denis 01/12).
 * Só tela: não apaga nem altera lead, não muda distribuição, avisos, C2S nem "Meus leads".
 *
 * Regra: usa `leads.portal_transacao` ('venda' | 'aluguel').
 * - "venda": transação 'venda' E transação vazia (null). Suposição combinada com Denis: lead sem
 *   transação informada pode ser de venda, então não some do painel de venda.
 * - "locacao": só transação 'aluguel'.
 * - "todos": tudo, como era antes.
 *
 * A última escolha fica guardada neste navegador, por usuário (localStorage). Sem escolha salva,
 * abre em "todos" (nada muda para quem não mexer no filtro).
 */
import type { Lead } from "@/lib/leads";

export type FiltroTransacao = "todos" | "venda" | "locacao";

export const FILTROS_TRANSACAO: { valor: FiltroTransacao; rotulo: string }[] = [
  { valor: "todos", rotulo: "Todos" },
  { valor: "venda", rotulo: "Venda" },
  { valor: "locacao", rotulo: "Locação" },
];

export const TRANSACAO_PADRAO: FiltroTransacao = "todos";

/** Chave do localStorage, separada por usuário (dois logins no mesmo navegador não se misturam). */
export function chaveTransacao(userId: string): string {
  return `adm-max:painel-leads-transacao:${userId}`;
}

/** Lê o valor salvo. Vazio ou estragado = "todos". */
export function lerFiltroTransacao(raw: string | null): FiltroTransacao {
  return raw === "venda" || raw === "locacao" || raw === "todos" ? raw : TRANSACAO_PADRAO;
}

export function passaTransacao(
  l: Pick<Lead, "portal_transacao">,
  filtro: FiltroTransacao,
): boolean {
  if (filtro === "venda") return l.portal_transacao !== "aluguel";
  if (filtro === "locacao") return l.portal_transacao === "aluguel";
  return true;
}

export function filtrarPorTransacao<T extends Pick<Lead, "portal_transacao">>(
  leads: T[],
  filtro: FiltroTransacao,
): T[] {
  return filtro === "todos" ? leads : leads.filter((l) => passaTransacao(l, filtro));
}
