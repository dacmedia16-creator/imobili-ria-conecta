// Nome mostrado da locação (t_161120ca, decisão de Denis 03/12): igual à venda (codigoDaVenda), vale o ID do imóvel
// digitado pelo corretor (ficha.imovel_id). O código interno LOC-0000 (numero) só aparece quando o ID está vazio.
// Espelho da função SQL public.locacao_codigo(numero, ficha) — migration 20270206120000.

/** Código interno da locação: LOC + número com 4 dígitos (não corta número maior). */
export function codigoInternoLocacao(numero: number | string | null | undefined): string {
  const n = typeof numero === "number" ? numero : Number(String(numero ?? "").trim());
  if (
    numero === null ||
    numero === undefined ||
    String(numero).trim() === "" ||
    !Number.isFinite(n)
  ) {
    return "LOC";
  }
  return `LOC-${String(Math.trunc(n)).padStart(4, "0")}`;
}

/** Nome da locação para o usuário: ID do imóvel, ou LOC-0000 quando o ID está vazio. */
export function codigoDaLocacao(
  imovelId: string | null | undefined,
  numero: number | string | null | undefined,
): string {
  const id = typeof imovelId === "string" ? imovelId.trim() : "";
  return id || codigoInternoLocacao(numero);
}
