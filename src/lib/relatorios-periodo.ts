export type AtalhoPeriodoRelatorios = "mes_atual" | "mes_anterior" | "todo_periodo";

// "Todo o período": intervalo largo que cobre qualquer lançamento já feito ou previsto, para
// buscar tudo de um corretor sem precisar ajustar datas (pedido de Denis, 10/12/2026).
export const TODO_PERIODO_RELATORIOS = { de: "2000-01-01", ate: "2099-12-31" } as const;

function anoMesSaoPaulo(data: Date): { ano: number; mes: number } {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "numeric",
  }).formatToParts(data);
  return {
    ano: Number(partes.find((p) => p.type === "year")?.value),
    mes: Number(partes.find((p) => p.type === "month")?.value),
  };
}

export function periodoMensalRelatorios(
  periodo: AtalhoPeriodoRelatorios,
  agora = new Date(),
): { de: string; ate: string } {
  if (periodo === "todo_periodo") return { ...TODO_PERIODO_RELATORIOS };
  const deslocamento = periodo === "mes_anterior" ? -1 : 0;
  const { ano, mes } = anoMesSaoPaulo(agora);
  const primeiro = new Date(Date.UTC(ano, mes - 1 + deslocamento, 1));
  const ultimo = new Date(Date.UTC(ano, mes + deslocamento, 0));
  return {
    de: primeiro.toISOString().slice(0, 10),
    ate: ultimo.toISOString().slice(0, 10),
  };
}
