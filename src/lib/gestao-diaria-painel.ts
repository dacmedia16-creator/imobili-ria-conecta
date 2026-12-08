// Painel por corretor da Gestão Diária (t_15372fcf, spec t_b020837b; decisões de Denis 07/12 e 08/12/2026).
// Funções puras do painel: payload da RPC gestao_diaria_painel, normalização das linhas, totais e agrupamento por
// equipe (cartões do celular). A regra de quem vê quem está NO BANCO (RPC); a tela só escolhe o que pedir.
// Dois pontos de entrada, o MESMO componente (PainelGestaoDiaria):
//   - "equipe": /painel-equipe (gestor, team leader e co-líder), só a própria equipe; nunca "Empresa toda".
//   - "imobiliaria": Minha imobiliária (admin/super_admin), todas as equipes + "Empresa toda". Só leitura.
// Minha carreira NÃO tem painel de equipe (decisão de Denis 08/12).

export type ModoPainel = "equipe" | "imobiliaria";

/** Colunas numéricas, na ordem da tabela. */
export const COLUNAS_PAINEL = [
  { chave: "ligacao", rotulo: "Ligação" },
  { chave: "v1", rotulo: "V1" },
  { chave: "v2", rotulo: "V2" },
  { chave: "acm", rotulo: "ACM" },
  { chave: "visita_comprador", rotulo: "Visita c/ comprador" },
  { chave: "captacao", rotulo: "Captação" },
  { chave: "venda", rotulo: "Venda (pontas)" },
] as const;
export type ChaveNumero = (typeof COLUNAS_PAINEL)[number]["chave"];
export type Numeros = Record<ChaveNumero, number>;

export type LinhaPainel = Numeros & {
  user_id: string;
  nome: string;
  equipe_id: string | null;
  equipe_nome: string | null;
};

/** Valor do seletor de equipe que significa "Empresa toda" (NULL na RPC). */
export const EMPRESA_TODA = "__empresa__";

export const zeroNumeros = (): Numeros => ({
  ligacao: 0,
  v1: 0,
  v2: 0,
  acm: 0,
  visita_comprador: 0,
  captacao: 0,
  venda: 0,
});

const inteiro = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

export function normalizarLinhas(data: unknown): LinhaPainel[] {
  if (!Array.isArray(data)) return [];
  return data.map((r: Record<string, unknown>) => {
    const out = zeroNumeros();
    for (const c of COLUNAS_PAINEL) out[c.chave] = inteiro(r[c.chave]);
    return {
      ...out,
      user_id: String(r.user_id),
      nome: String(r.nome ?? ""),
      equipe_id: r.equipe_id == null ? null : String(r.equipe_id),
      equipe_nome: r.equipe_nome == null ? null : String(r.equipe_nome),
    };
  });
}

export function somar(linhas: readonly Numeros[]): Numeros {
  const t = zeroNumeros();
  for (const l of linhas) for (const c of COLUNAS_PAINEL) t[c.chave] += l[c.chave];
  return t;
}

export type GrupoEquipe = {
  id: string | null;
  nome: string;
  linhas: LinhaPainel[];
  total: Numeros;
};

/** Cartões do celular: um por equipe (na ordem que o banco devolveu; "Sem equipe" no fim), com totais. */
export function agruparPorEquipe(linhas: readonly LinhaPainel[]): GrupoEquipe[] {
  const mapa = new Map<string, GrupoEquipe>();
  for (const l of linhas) {
    const k = l.equipe_id ?? "";
    let g = mapa.get(k);
    if (!g)
      mapa.set(
        k,
        (g = {
          id: l.equipe_id,
          nome: l.equipe_nome ?? "Sem equipe",
          linhas: [],
          total: zeroNumeros(),
        }),
      );
    g.linhas.push(l);
  }
  const grupos = [...mapa.values()];
  for (const g of grupos) g.total = somar(g.linhas);
  return [...grupos.filter((g) => g.id != null), ...grupos.filter((g) => g.id == null)];
}

/**
 * Argumentos da RPC. `_mes` sempre no dia 1. `_equipe_id` só vai quando há equipe escolhida; "Empresa toda"
 * (só no modo imobiliária) omite a chave (o banco usa NULL). No modo equipe, sem equipe escolhida, não chama.
 */
export function argsPainel(
  modo: ModoPainel,
  mes: string,
  equipe: string | null,
): { _mes: string; _equipe_id?: string } | null {
  if (!/^\d{4}-\d{2}$/.test(mes)) return null;
  const _mes = `${mes}-01`;
  if (equipe === EMPRESA_TODA) return modo === "imobiliaria" ? { _mes } : null;
  if (!equipe) return null;
  return { _mes, _equipe_id: equipe };
}

/** Opção "Empresa toda" só no modo imobiliária e só para admin/super_admin (o banco também barra). */
export function mostraEmpresaToda(modo: ModoPainel, ehAdm: boolean): boolean {
  return modo === "imobiliaria" && ehAdm;
}
