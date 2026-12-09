/**
 * Metas 2027 — Corretor × Imobiliária, fatia F2 (cartão t_7818adca; SPEC t_5dadbee1 §3–§6 e §9). Puro, sem banco.
 *
 * Junta o ORIGINAL (o que o corretor gravou no Meu Plano, lido ao vivo de metas_equipe_planos) com o valor da
 * IMOBILIÁRIA (ajustes gravados pela F1 em metas_quadro_ajuste, lidos por metas_quadro_ajustes_ler). A tela só mostra
 * o que sai daqui. O banco decide o escopo (diretoria = todas as equipes; gestor/TL = só a dele; os demais = 42501).
 *
 * Regras (SPEC §3):
 * - R1: original = meta oficial GRAVADA (carreira_plano.meta_oficial): VGC = meta_comissao, VGV = meta_vgv,
 *   transações = meta_vendas, captações = meta_captacoes; ticket = m.ticket das respostas (ou d.ticket > 0), a mesma
 *   fonte que a F1 usa no recálculo. Quem conta = regra única planoComSelo (consolidado.ts).
 * - R4: valor da imobiliária = ajuste; sem ajuste herda o original ("sem ajuste").
 * - R6: totais = soma dos valores finais; ticket total ponderado (nunca média dos tickets), ver ticketPonderado.
 * - R7: sem meta oficial: "Não preencheu" (sem plano) ou "Em preenchimento" (plano começado); original "—".
 * - §13: meta gravada acima dos limites = "a conferir": aparece, mas fica fora da soma do original.
 * - D6: total da empresa só para a diretoria (planos.todas, decidido pelo banco).
 */
import { num, ok } from "@/lib/meu-plano-2027/regras";
import { planoComSelo } from "@/lib/metas-2027/consolidado";
import type { PlanosRpc, PessoaRpc } from "@/lib/metas-2027/painel-gestor";

/** Nome único em todo lugar (SPEC D9). */
export const NOME_ABA = "Metas 2027 — Corretor × Imobiliária";
/** Valor de ?v= da aba dentro de /painel-metas (SPEC §4). */
export const ABA_CXI = "corretor-x-imobiliaria" as const;

export const COLUNAS = [
  { k: "captacoes", rotulo: "Captações", tipo: "qtd" },
  { k: "transacoes", rotulo: "Transações", tipo: "qtd" },
  { k: "ticket", rotulo: "Ticket médio", tipo: "brl" },
  { k: "vgv", rotulo: "VGV", tipo: "brl" },
  { k: "vgc", rotulo: "VGC", tipo: "brl" },
] as const;
export type Coluna = (typeof COLUNAS)[number]["k"];
export type Cinco = Record<Coluna, number | null>;

export type StatusLinha = "preencheu" | "nao_preencheu" | "em_preenchimento" | "a_conferir";
export type PapelAjuste = "diretoria" | "gestor" | "tl";
export const PAPEL_ROTULO: Record<PapelAjuste, string> = {
  diretoria: "Diretoria",
  gestor: "Gestor",
  tl: "TL",
};

export type UltimoAjuste = { nome: string; papel: PapelAjuste | null; em: string | null };

export type LinhaCorretor = {
  userId: string;
  nome: string;
  teamId: string | null;
  status: StatusLinha;
  original: Cinco;
  imobiliaria: Cinco;
  ajustado: Record<Coluna, boolean>;
  ultimoAjuste: UltimoAjuste | null;
};
export type Totais = { original: Cinco; imobiliaria: Cinco };
export type GrupoQuadro = {
  id: string | null;
  nome: string;
  liderNome: string | null;
  linhas: LinhaCorretor[];
  preencheram: number;
  total: Totais;
};
export type Quadro = {
  /** Diretoria (o banco devolveu a imobiliária inteira). */
  todas: boolean;
  grupos: GrupoQuadro[];
  /** Total da empresa: só diretoria (D6); null para gestor/TL. */
  empresa: Totais | null;
  preencheram: number;
  pessoas: number;
};

const vazio = (): Cinco => ({
  captacoes: null,
  transacoes: null,
  ticket: null,
  vgv: null,
  vgc: null,
});
const r2 = (v: number) => Math.round(v * 100) / 100;

function numOuNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : null;
}

/** Ticket médio de venda das respostas do Meu Plano: m.ticket ou, sem ele, d.ticket > 0 (mesma fonte da F1). */
function ticketDasRespostas(r: PessoaRpc["respostas"]): number | null {
  if (!r) return null;
  const m = num(r["m.ticket"]);
  if (ok(m)) return m;
  const d = num(r["d.ticket"]);
  return ok(d) && d > 0 ? d : null;
}

function statusEOriginal(p: PessoaRpc): { status: StatusLinha; original: Cinco } {
  const x = p.tem_plano
    ? planoComSelo({
        respostas: p.respostas,
        assinadoEm: p.assinado_em,
        metaOficial: p.meta_oficial,
        metaOficialEm: p.meta_oficial_em,
      })
    : planoComSelo(null);
  if (!x.oficial) {
    return {
      status: x.situacao === "sem_plano" ? "nao_preencheu" : "em_preenchimento",
      original: vazio(),
    };
  }
  const g = p.meta_oficial ?? {};
  return {
    status: x.foraDoLimite ? "a_conferir" : "preencheu",
    original: {
      captacoes: numOuNull(g.meta_captacoes),
      transacoes: numOuNull(g.meta_vendas),
      ticket: ticketDasRespostas(p.respostas),
      vgv: numOuNull(g.meta_vgv),
      vgc: numOuNull(g.meta_comissao),
    },
  };
}

type AjusteRpc = {
  user_id: string;
  updated_by_nome?: string | null;
  updated_por_papel?: string | null;
  updated_at?: string | null;
} & Partial<Record<Coluna, unknown>>;

/** Lê o retorno de metas_quadro_ajustes_ler ({ ano, ajustes: [...] }). Formato inesperado = erro (nunca vira 0). */
export function normalizarAjustesRpc(x: unknown): Map<string, AjusteRpc> {
  const o = x as { ajustes?: unknown } | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.ajustes))
    throw new Error("Resposta dos ajustes em formato inesperado");
  const m = new Map<string, AjusteRpc>();
  for (const a of o.ajustes as AjusteRpc[])
    if (a && typeof a.user_id === "string") m.set(a.user_id, a);
  return m;
}

/**
 * Ticket total ponderado (R6, nunca média dos tickets). Regra do Meu Plano (Nota Denis 09/12 na SPEC; regras.ts):
 * cada venda tem 2 lados, VGV = (transações ÷ 2) × ticket. Logo o ticket do grupo = VGV total ÷ (transações ÷ 2),
 * que é a média dos tickets pesada pelo número de vendas de cada um.
 */
export function ticketPonderado(vgv: number | null, transacoes: number | null): number | null {
  if (vgv == null || transacoes == null || transacoes <= 0) return null;
  return r2(vgv / (transacoes / 2));
}

function somar(linhas: readonly LinhaCorretor[]): Totais {
  const original = vazio();
  const imobiliaria = vazio();
  const add = (alvo: Cinco, k: Coluna, v: number | null) => {
    if (v == null) return;
    alvo[k] = r2((alvo[k] ?? 0) + v);
  };
  for (const l of linhas) {
    for (const k of ["captacoes", "transacoes", "vgv", "vgc"] as const) {
      // Original: só quem tem meta oficial dentro do limite (a conferir fica fora, como no painel de hoje).
      if (l.status === "preencheu") add(original, k, l.original[k]);
      add(imobiliaria, k, l.imobiliaria[k]);
    }
  }
  original.ticket = ticketPonderado(original.vgv, original.transacoes);
  imobiliaria.ticket = ticketPonderado(imobiliaria.vgv, imobiliaria.transacoes);
  return { original, imobiliaria };
}

export function montarQuadro(planos: PlanosRpc, ajustes: Map<string, AjusteRpc>): Quadro {
  const vistos = new Set<string>();
  const linhas: LinhaCorretor[] = [];
  for (const p of planos.pessoas) {
    if (vistos.has(p.user_id)) continue;
    vistos.add(p.user_id);
    const { status, original } = statusEOriginal(p);
    const a = ajustes.get(p.user_id);
    const imobiliaria = vazio();
    const ajustado = {} as Record<Coluna, boolean>;
    for (const { k } of COLUNAS) {
      const v = a ? numOuNull(a[k]) : null;
      ajustado[k] = v != null;
      // Sem ajuste herda o original (R4); "a conferir" sem ajuste não entra (fica fora da soma).
      imobiliaria[k] = v ?? (status === "preencheu" ? original[k] : null);
    }
    const papel = a?.updated_por_papel;
    linhas.push({
      userId: p.user_id,
      nome: p.nome?.trim() || "Sem nome",
      teamId: p.team_id,
      status,
      original,
      imobiliaria,
      ajustado,
      ultimoAjuste: a
        ? {
            nome: a.updated_by_nome?.trim() || "Alguém da imobiliária",
            papel: papel === "diretoria" || papel === "gestor" || papel === "tl" ? papel : null,
            em: a.updated_at ?? null,
          }
        : null,
    });
  }
  linhas.sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"));
  const grupo = (
    id: string | null,
    nome: string,
    liderNome: string | null,
    ls: LinhaCorretor[],
  ): GrupoQuadro => ({
    id,
    nome,
    liderNome,
    linhas: ls,
    preencheram: ls.filter((l) => l.status === "preencheu" || l.status === "a_conferir").length,
    total: somar(ls),
  });
  const equipes = [...planos.equipes].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const ids = new Set(equipes.map((e) => e.id));
  const grupos = equipes.map((e) =>
    grupo(
      e.id,
      e.nome,
      e.lider_nome,
      linhas.filter((l) => l.teamId === e.id),
    ),
  );
  // "Sem equipe": só diretoria (matriz §6).
  const sem = linhas.filter((l) => !l.teamId || !ids.has(l.teamId));
  if (planos.todas && sem.length) grupos.push(grupo(null, "Sem equipe", null, sem));
  const visiveis = grupos.flatMap((g) => g.linhas);
  return {
    todas: planos.todas,
    grupos,
    empresa: planos.todas ? somar(visiveis) : null,
    preencheram: visiveis.filter((l) => l.status === "preencheu" || l.status === "a_conferir")
      .length,
    pessoas: visiveis.length,
  };
}

// --- Formatação (pt-BR) -------------------------------------------------------------------------------------

const BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const QTD = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

export function formatar(k: Coluna, v: number | null): string {
  if (v == null) return "—";
  const tipo = COLUNAS.find((c) => c.k === k)!.tipo;
  return tipo === "brl" ? BRL.format(v) : QTD.format(v);
}

/** Diferença imobiliária − original (Denis 09/12: em R$, sem %). null = sem diferença a mostrar. */
export function diferenca(k: Coluna, orig: number | null, imob: number | null): string | null {
  if (orig == null || imob == null) return null;
  const d = r2(imob - orig);
  if (d === 0) return null;
  return `${d > 0 ? "▲ +" : "▼ −"}${formatar(k, Math.abs(d))}`;
}

/** "09/12 10:14" no horário de São Paulo. */
export function dataHoraSP(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("day")}/${g("month")} ${g("hour")}:${g("minute")}`;
}

export function textoUltimoAjuste(u: UltimoAjuste | null): string {
  if (!u) return "Sem ajuste da imobiliária";
  const papel = u.papel ? ` (${PAPEL_ROTULO[u.papel]})` : "";
  const quando = dataHoraSP(u.em);
  return `Último ajuste: ${u.nome}${papel}${quando ? ` · ${quando}` : ""}`;
}
