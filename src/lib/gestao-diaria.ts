// Gestão Diária (t_3fb22707, spec t_b020837b, Denis 07/12/2026): 1ª subaba de "Minha carreira", para corretor,
// team leader e gestor (dono e administrador NÃO lançam; continuam em "Minha imobiliária"). Funções puras: abas,
// seletor de mês (mês atual até 12 meses atrás) e soma do mês a partir das próprias linhas de carreira_diario.
// "Hoje" sempre vem de periodoAtual() (America/Sao_Paulo).

/**
 * Subabas de Minha carreira (PR B, t_15372fcf, ordem D6 da spec). Só números e blocos da PRÓPRIA pessoa: o painel
 * de equipe NÃO fica aqui (Denis 08/12: fica em /painel-equipe e em Minha imobiliária). Nada foi removido: o
 * conteúdo da antiga aba "Mais" foi repartido entre as subabas abaixo.
 */
export const ABAS_CARREIRA = [
  "gestao",
  "semana",
  "metas",
  "dinheiro",
  "conquistas",
  "plano",
  "pendencias",
] as const;
export type AbaCarreira = (typeof ABAS_CARREIRA)[number];

export const ROTULO_ABA: Record<AbaCarreira, string> = {
  gestao: "Gestão Diária",
  semana: "Minha semana",
  metas: "Metas",
  dinheiro: "Meu dinheiro",
  conquistas: "Conquistas",
  plano: "Meu Plano",
  pendencias: "Pendências e captações",
};

/**
 * `?aba=` da URL: ausente ou inválido abre sempre a Gestão Diária. O link antigo `?aba=mais` (PR A, "Ver diário
 * completo") abre "Minha semana", onde está o Diário completo.
 */
export function abaCarreira(v: unknown): AbaCarreira {
  if (v === "mais") return "semana";
  return (ABAS_CARREIRA as readonly unknown[]).includes(v) ? (v as AbaCarreira) : "gestao";
}

/** Quantos meses para trás o seletor oferece (além do mês atual). */
export const MESES_ATRAS = 12;

const RE_MES = /^(\d{4})-(\d{2})$/;
const pad = (x: number) => String(x).padStart(2, "0");

/** "2026-12-07" -> "2026-12" (o mês do dia de hoje em São Paulo). */
export function mesPadrao(hoje: string): string {
  return hoje.slice(0, 7);
}

/** "2026-12" -> "dezembro de 2026" (minúsculo, pt-BR; UTC para não escorregar de mês pelo fuso). */
export function rotuloMes(mes: string): string {
  const m = RE_MES.exec(mes);
  if (!m) return mes;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return d
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })
    .toLowerCase();
}

/** Mês atual primeiro, depois os 12 anteriores (13 itens). */
export function mesesDisponiveis(hoje: string): { valor: string; rotulo: string }[] {
  const [y, m] = hoje.split("-").map(Number);
  const lista: { valor: string; rotulo: string }[] = [];
  for (let i = 0; i <= MESES_ATRAS; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const valor = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
    lista.push({ valor, rotulo: rotuloMes(valor) });
  }
  return lista;
}

/** O mês está no seletor (nem futuro, nem mais de 12 meses atrás, nem texto)? */
export function mesValido(mes: unknown, hoje: string): mes is string {
  return typeof mes === "string" && mesesDisponiveis(hoje).some((x) => x.valor === mes);
}

/** "2026-11" -> { inicio: "2026-11-01", fim: "2026-11-30" }. Formato inválido -> null. */
export function intervaloMes(mes: string): { inicio: string; fim: string } | null {
  const m = RE_MES.exec(mes);
  if (!m) return null;
  const y = Number(m[1]);
  const mm = Number(m[2]);
  if (mm < 1 || mm > 12) return null;
  const dias = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  return { inicio: `${y}-${pad(mm)}-01`, fim: `${y}-${pad(mm)}-${pad(dias)}` };
}

/** Soma `quantidade` por tipo (linhas próprias do mês, já filtradas pelo banco). */
export function somarPorTipo(
  rows: { tipo: unknown; quantidade: unknown }[] | null | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows ?? []) {
    const t = String(r.tipo);
    out[t] = (out[t] ?? 0) + (Number(r.quantidade) || 0);
  }
  return out;
}

/** Tamanho da página na leitura do mês anterior (o PostgREST corta em 1000 linhas). */
export const PAGINA_MES = 1000;

/** "2026-12-07T17:32:10Z" -> "14:32" (hora de São Paulo) para o botão Desfazer. */
export function horaSP(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}
