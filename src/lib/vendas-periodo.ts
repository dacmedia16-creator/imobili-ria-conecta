// A5-R-01: o mês da lista de vendas é o da data civil de São Paulo (fuso comercial do sistema,
// o mesmo usado em vendas-data-comercial), e não o fuso do navegador ou do servidor (UTC).
const formatoDataSP = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Ano e mês (0–11) da data civil em São Paulo no instante informado. */
function anoMesSP(agora: Date) {
  const partes = formatoDataSP.formatToParts(agora);
  const valor = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  return { ano: valor("year"), mes: valor("month") - 1 };
}

/** Data civil YYYY-MM-DD; a conta de calendário é feita em UTC para não depender do fuso local. */
function dataCivil(ano: number, mes: number, dia: number) {
  const d = new Date(Date.UTC(ano, mes, dia));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function periodoMesAtual(agora = new Date()) {
  const { ano, mes } = anoMesSP(agora);
  return {
    de: dataCivil(ano, mes, 1),
    ate: dataCivil(ano, mes + 1, 0),
  };
}

export function periodoInicialVendas(agora = new Date()) {
  return periodoMesAtual(agora);
}

export function periodoMesAnterior(agora = new Date()) {
  const { ano, mes } = anoMesSP(agora);
  return {
    de: dataCivil(ano, mes - 1, 1),
    ate: dataCivil(ano, mes, 0),
  };
}
