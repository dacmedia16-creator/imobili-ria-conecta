import { estadoProximo, type Etapa, type ResultadoContato } from "./crm";
import type { Lead } from "./leads";
import type { Venda } from "./crm-venda-db";
export const ehVenda = (l: Lead): l is Venda => l.funil === "venda" && "pode_classificar" in l;

export const rotulos = { quente: "Quente", morno: "Morno", frio: "Frio" };
export const estaQuente = (l: Lead) => ehVenda(l) && l.temperatura === "quente";
const sugestoes: Partial<Record<Etapa, string>> = {
  novo: "Fazer primeiro contato",
  em_atendimento: "Enviar opções",
  visita_agendada: "Confirmar visita",
  proposta: "Acompanhar proposta",
};
export function proximaAcao(l: Lead, para?: Etapa | null, resultado?: ResultadoContato) {
  if (l.funil !== "venda") return "";
  const etapa = para ?? l.etapa;
  if (!sugestoes[etapa]) return "";
  if (!resultado) return sugestoes[etapa] ?? "";
  if (resultado === "nao_atendeu") return "Tentar novamente";
  if (etapa === "visita_agendada") return "Pedir retorno da visita";
  return etapa === "proposta" ? "Negociar condições" : "Enviar opções";
}
export function prazoContato(data: string | null | undefined, hoje: string) {
  if (!data) return "Sem próximo passo";
  const n = (Date.parse(data) - Date.parse(hoje)) / 86400000;
  if (n < 0) return `Atrasado há ${-n} ${n === -1 ? "dia" : "dias"}`;
  return n === 0 ? "Hoje" : n === 1 ? "Amanhã" : `Em ${n} dias`;
}
const ordem = { atrasado: 0, sem: 1, hoje: 2, ok: 3, fim: 4 };
export function prioridade(hoje: string) {
  return (a: Lead, b: Lead) => {
    const x = estadoProximo(a, hoje),
      y = estadoProximo(b, hoje);
    return (
      ordem[x] - ordem[y] ||
      (x === "fim" ? 0 : (a.proximo_contato_em ?? "").localeCompare(b.proximo_contato_em ?? "")) ||
      b.created_at.localeCompare(a.created_at) ||
      a.id.localeCompare(b.id)
    );
  };
}
