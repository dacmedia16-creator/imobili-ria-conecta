/**
 * Visitas presenciais do Visita MAX no Feedback ao Proprietário (fase 1, t_d3ea95ad).
 * Linhas vêm de owner_feedback_visitas (banco): data, se respondeu a pesquisa, 8 notas (1 a 5) e o comentário
 * JÁ REVISADO pelo corretor no Visita. Nada que identifique quem visitou (nem corretor, nem visitante).
 */

export interface VisitaFeedbackRow {
  data_visita: string;
  respondida: boolean;
  nota_localizacao: number | null;
  nota_tamanho: number | null;
  nota_planta: number | null;
  nota_acabamento: number | null;
  nota_conservacao: number | null;
  nota_areas_comuns: number | null;
  nota_preco: number | null;
  nota_corretor: number | null;
  comentario: string | null;
}

export const NOTAS_VISITA = [
  ["nota_localizacao", "Localização"],
  ["nota_tamanho", "Tamanho"],
  ["nota_planta", "Planta"],
  ["nota_acabamento", "Acabamento"],
  ["nota_conservacao", "Conservação"],
  ["nota_areas_comuns", "Áreas comuns"],
  ["nota_preco", "Preço"],
  ["nota_corretor", "Atendimento do corretor"],
] as const;

export interface VisitasResumo {
  visitas: number;
  pesquisas: number;
  /** Média geral (todas as notas válidas de todas as pesquisas), 1 casa. null = sem nota. */
  media: number | null;
  medias: Array<{ label: string; media: number | null; respostas: number }>;
  comentarios: string[];
}

const nota = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
const umaCasa = (x: number) => Math.round(x * 10) / 10;

export function resumirVisitas(rows: VisitaFeedbackRow[]): VisitasResumo | null {
  if (!rows.length) return null;
  let soma = 0;
  let qtd = 0;
  const medias = NOTAS_VISITA.map(([k, label]) => {
    const vs = rows.map((r) => nota(r[k])).filter((v): v is number => v != null);
    soma += vs.reduce((s, v) => s + v, 0);
    qtd += vs.length;
    return {
      label,
      media: vs.length ? umaCasa(vs.reduce((s, v) => s + v, 0) / vs.length) : null,
      respostas: vs.length,
    };
  });
  const comentarios = rows
    .map((r) => (r.comentario ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 10);
  return {
    visitas: rows.length,
    pesquisas: rows.filter((r) => r.respondida).length,
    media: qtd ? umaCasa(soma / qtd) : null,
    medias,
    comentarios,
  };
}

const fmtNota = (x: number) =>
  x.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmtMedia = (x: number | null) => (x == null ? "—" : fmtNota(x));

/** Bloco da mensagem de WhatsApp. Sem visitas no período: vazio (a mensagem fica igual à de antes). */
export function visitasTexto(r: VisitasResumo | null): string {
  if (!r) return "";
  const linhas = [
    `Visitas presenciais no período: ${r.visitas}${r.pesquisas ? ` (${r.pesquisas} com pesquisa respondida)` : ""}`,
  ];
  if (r.media != null) linhas.push(`Nota média dos visitantes: ${fmtNota(r.media)} de 5`);
  for (const c of r.comentarios.slice(0, 5)) linhas.push(`• "${c}"`);
  return linhas.join("\n");
}
