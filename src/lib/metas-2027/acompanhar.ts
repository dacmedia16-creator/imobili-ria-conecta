/**
 * Metas 2027 · Acompanhar — CÁLCULO PURO (fatia F2; SPEC t_b487d1eb §5, decisões de Denis em 10/12/2026).
 * Nada aqui lê ou grava no banco: a tela (F3) busca os dados e só mostra o que sai daqui.
 *
 * Regras:
 * - Meta usada = ajuste da imobiliária (metas_quadro_ajustes_ler). Ajuste NULL = sem ajuste → meta original do
 *   corretor (meta oficial gravada, planoComSelo). Ajuste 0 vale 0 (não é "sem ajuste").
 * - ✅ Concluído = realizado de 2027 até HOJE (dia civil de São Paulo, inclusivo) pela regra única
 *   (realizadoDoGrupo/realizado.ts): venda na assinatura, comissão = parte da pessoa, VGV próprio, transações = lados,
 *   CRE (Captações) = exclusivas APROVADAS contadas pela data de competência = ASSINATURA (signed_on; adendo SPEC
 *   §5 de 10/12). A RPC metas_equipe_realizado entrega essa data na chave legada `aprovada_em`
 *   (exclusive_aprovada_em, migration 20270222120000_captacao_mes_assinatura); aqui só se consome a chave.
 * - ⏳ Em andamento = números prontos da RPC metas_acompanhar_andamento (vendas ainda NÃO assinadas; P1).
 * - ❗ Falta = max(meta − concluído, 0) (não desconta o em andamento).
 * - "Se fechar o que está em andamento" = (concluído + em andamento) ÷ meta.
 * - Ritmo (P3): meta usada × (esperado da original até hoje ÷ meta ORIGINAL OFICIAL do ano). O esperado da
 *   original é o mesmo de avaliarIndicador (curva mês a mês do plano, já arredondada). Sem plano/curva: linear pelos
 *   dias do ano. No último dia do ano e depois: 100%.
 * - Farol (farolAcompanhar): concluído ÷ esperado, arredondado em 9 casas: 🟢 ≥ 100% · 🟡 80–99,99% · 🔴 < 80%.
 *   Não exige plano assinado. Sem meta (ou meta 0): ⚪. Antes de 01/01/2027 (planoVigente): ⚪ "começa em jan",
 *   sem %, sem barra e sem "se fechar" — só a meta (e a original).
 * - Sem V1/V2 e sem ticket médio neste painel.
 */
import { dataCivilSaoPaulo } from "@/lib/hoje-sao-paulo";
import { ANO_PLANO } from "@/lib/meu-plano-2027/telas";
import { planoVigente } from "@/lib/meu-plano-2027/vigencia";
import {
  LIMITE_AMARELO,
  LIMITE_VERDE,
  posicaoNoAno,
  somaMeses,
  type Indicador,
  type MetaPlano,
  type Posicao,
} from "./regra";
import { assinadaEm, realizadoDoGrupo, type RealizadoRpc } from "./painel-gestor";

// --- Tipos ---------------------------------------------------------------------------------------------

/** Ordem dos 4 cartões na tela: Comissão, Captações (CRE), Transações, VGV. */
export const ORDEM_CARTOES = [
  "comissao",
  "captacoes",
  "vendas",
  "vgv",
] as const satisfies readonly Indicador[];

export const ROTULO_CARTAO: Record<Indicador, string> = {
  comissao: "Comissão",
  captacoes: "Captações (CRE)",
  vendas: "Transações",
  vgv: "VGV",
};

/** Ajuste da imobiliária por indicador. null/ausente = sem ajuste (herda a original); 0 = meta zero. */
export type AjusteMetas = Partial<Record<Indicador, number | null>>;

/** Números de uma pessoa vindos de metas_acompanhar_andamento (captações null = módulo desligado). */
export type AndamentoPessoa = {
  user_id: string;
  comissao: number;
  vendas: number;
  vgv: number;
  captacoes: number | null;
};

export type PessoaAcompanhar = {
  userId: string;
  nome: string;
  teamId: string | null;
  /** Meta original que CONTA (planoComSelo com contaNaMeta); null = sem meta oficial. */
  original: MetaPlano | null;
  /** Ajuste da imobiliária; null = nenhuma linha de ajuste. */
  ajuste: AjusteMetas | null;
};

export type FarolAcompanhar = "verde" | "amarelo" | "vermelho" | "sem_meta" | "aguardando";
export const FAROL_ACOMPANHAR_ROTULO: Record<FarolAcompanhar, string> = {
  verde: "🟢 No ritmo",
  amarelo: "🟡 Atenção",
  vermelho: "🔴 Atrás",
  sem_meta: "⚪ Sem meta",
  aguardando: "⚪ Começa em jan",
};

/** com_meta = meta > 0; meta_zero = meta 0 (ex.: ajuste 0); sem_meta = nenhuma meta. */
export type SituacaoMeta = "com_meta" | "meta_zero" | "sem_meta";

export type CartaoAcompanhar = {
  indicador: Indicador;
  /** Meta usada (ajuste ou, sem ajuste, a original). */
  meta: number | null;
  /** Meta original do Meu Plano (aparece menor, só para comparar). */
  original: number | null;
  /** true = meta ajustada pela imobiliária; false = "sem ajuste: usa a meta dele". */
  ajustado: boolean;
  situacao: SituacaoMeta;
  /** false antes de 01/01/2027: só meta e original aparecem. */
  vigente: boolean;
  concluido: number | null;
  /** Fração (1 = 100%). null = sem meta, meta 0 ou antes de jan. */
  pctConcluido: number | null;
  andamento: number | null;
  falta: number | null;
  /** (concluído + andamento) ÷ meta. */
  seFechar: number | null;
  /** Quanto já deveria estar feito até hoje (na meta usada). */
  esperado: number | null;
  /** esperado ÷ meta: posição da marca de ritmo na barra ("era para estar em X%"). */
  ritmo: number | null;
  /** concluído ÷ esperado (base do farol). */
  pctEsperado: number | null;
  farol: FarolAcompanhar;
};

export type Cartoes = Record<Indicador, CartaoAcompanhar>;

export type AcompanharPessoa = {
  userId: string;
  nome: string;
  teamId: string | null;
  /** Nenhuma meta em nenhum indicador (nem original nem ajuste). */
  semMeta: boolean;
  /** Algum indicador com ajuste da imobiliária. */
  ajustado: boolean;
  cartoes: Cartoes;
  /** Farol da pessoa = farol da comissão (meta principal). */
  farol: FarolAcompanhar;
};

export type AcompanharGrupo = {
  cartoes: Cartoes;
  pessoas: AcompanharPessoa[];
  /** Pessoas sem meta nenhuma: fora da meta e do %, contadas em "N sem meta". */
  qtdSemMeta: number;
  farol: FarolAcompanhar;
};

// --- Contas ----------------------------------------------------------------------------------------------

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Tira só o ruído de ponto flutuante (9 casas), como farolMeta. */
const fr = (x: number) => Math.round(x * 1e9) / 1e9;
const finito = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export function farolAcompanhar(
  pctEsperado: number | null,
  opts: { vigente: boolean },
): FarolAcompanhar {
  if (!opts.vigente) return "aguardando";
  if (pctEsperado == null || !Number.isFinite(pctEsperado)) return "sem_meta";
  const p = fr(pctEsperado);
  if (p >= LIMITE_VERDE) return "verde";
  if (p >= LIMITE_AMARELO) return "amarelo";
  return "vermelho";
}

/** Meta usada de um indicador: ajuste não nulo (inclusive 0) ou, sem ajuste, a original. */
export function metaUsada(
  original: MetaPlano | null,
  ajuste: AjusteMetas | null,
  k: Indicador,
): { meta: number | null; original: number | null; ajustado: boolean } {
  const orig = finito(original?.ano[k] ?? null);
  const aj = finito(ajuste?.[k] ?? null);
  return aj != null
    ? { meta: aj, original: orig, ajustado: true }
    : { meta: orig, original: orig, ajustado: false };
}

/** Fração linear do ano até hoje (contando hoje). */
function fracaoLinear(hoje: string, pos: Posicao, ano: number): number {
  if (pos.fase === "antes") return 0;
  if (pos.fase === "depois") return 1;
  const [a, m, d] = hoje.split("-").map(Number);
  const inicio = Date.UTC(ano, 0, 1);
  const dia = Math.round((Date.UTC(a, m - 1, d) - inicio) / 864e5) + 1;
  const total = Math.round((Date.UTC(ano + 1, 0, 1) - inicio) / 864e5);
  return Math.min(1, Math.max(0, dia / total));
}

/**
 * Fração da meta que já deveria estar feita até hoje (0..1). Com curva do plano original (P3): esperado da
 * original até hoje (mesma conta de avaliarIndicador, curva mensal arredondada) ÷ meta original OFICIAL do ano
 * (não a soma dos meses arredondados). Último dia do ano e depois = 1 (fechamento). Sem curva: linear pelos dias.
 */
export function fracaoEsperada(
  original: MetaPlano | null,
  k: Indicador,
  hoje: string,
  ano: number = ANO_PLANO,
): number {
  const pos = posicaoNoAno(hoje, ano);
  if (pos.fase === "antes") return 0;
  if (pos.fase === "depois" || (pos.mes === 12 && pos.dia >= pos.diasMes)) return 1;
  const metaOrig = finito(original?.ano[k] ?? null);
  const totalCurva = original ? (somaMeses(original.meses, k, 12) ?? 0) : 0;
  if (!original || metaOrig == null || metaOrig <= 0 || totalCurva <= 0)
    return fracaoLinear(hoje, pos, ano);
  const ateAnterior = somaMeses(original.meses, k, pos.mes - 1) ?? 0;
  const esperadoOrig = ateAnterior + (original.meses[pos.mes - 1]?.[k] ?? 0) * pos.fracMes;
  return Math.min(1, Math.max(0, esperadoOrig / metaOrig));
}

function cartao(
  k: Indicador,
  m: { meta: number | null; original: number | null; ajustado: boolean },
  concluidoBruto: number | null,
  andamentoBruto: number | null,
  esperadoBruto: number | null,
  vigente: boolean,
): CartaoAcompanhar {
  const situacao: SituacaoMeta =
    m.meta == null ? "sem_meta" : m.meta > 0 ? "com_meta" : "meta_zero";
  const base = {
    indicador: k,
    meta: m.meta,
    original: m.original,
    ajustado: m.ajustado,
    situacao,
    vigente,
  };
  if (!vigente)
    return {
      ...base,
      concluido: null,
      pctConcluido: null,
      andamento: null,
      falta: null,
      seFechar: null,
      esperado: null,
      ritmo: null,
      pctEsperado: null,
      farol: "aguardando",
    };
  const temMeta = situacao === "com_meta";
  const concluido = concluidoBruto == null ? null : r2(concluidoBruto);
  const andamento = andamentoBruto == null ? null : r2(andamentoBruto);
  const esperado = temMeta && esperadoBruto != null ? esperadoBruto : null;
  const pctEsperado =
    esperado == null || concluido == null ? null : esperado > 0 ? fr(concluido / esperado) : 1;
  return {
    ...base,
    concluido,
    pctConcluido: temMeta && concluido != null ? fr(concluido / m.meta!) : null,
    andamento,
    falta: m.meta == null || concluido == null ? null : Math.max(0, r2(m.meta - concluido)),
    seFechar: temMeta && concluido != null ? fr((concluido + (andamento ?? 0)) / m.meta!) : null,
    esperado: esperado == null ? null : r2(esperado),
    ritmo: esperado == null ? null : fr(esperado / m.meta!),
    pctEsperado,
    farol: farolAcompanhar(pctEsperado, { vigente }),
  };
}

function ateMes(pos: Posicao): number {
  return pos.fase === "antes" ? 0 : pos.mes;
}

type RealLido = Pick<RealizadoRpc, "vendas" | "captacoes" | "captacoes_ligadas">;

/**
 * Corte pelo dia civil de São Paulo, INCLUSIVO: só fica o que aconteceu até `hoje` (aaaa-mm-dd de SP). Timestamp
 * vira o dia de SP (16/06 02:59:59Z = 15/06 em SP, entra em 15/06; 16/06 03:00:00Z = 16/06, fica fora); data civil
 * vale como está. Data inválida fica fora. Feito antes da agregação, para pessoa e grupo usarem o mesmo recorte.
 */
export function recortarAteHoje<R extends RealLido>(real: R, hoje: string): R {
  const ate = (v: string | null | undefined) => {
    const d = dataCivilSaoPaulo(v);
    return d != null && d <= hoje;
  };
  return {
    ...real,
    vendas: real.vendas.filter((v) => ate(v.venda_em)),
    captacoes: real.captacoes.filter((c) => ate(assinadaEm(c))),
  };
}

const andamentoDe = (a: AndamentoPessoa | undefined, k: Indicador): number | null => {
  if (!a) return 0;
  const v = a[k];
  return v == null ? null : (finito(Number(v)) ?? 0);
};

/** Acompanhamento de UMA pessoa (os 4 cartões). */
export function acompanharPessoa(
  p: PessoaAcompanhar,
  real: Pick<RealizadoRpc, "vendas" | "captacoes" | "captacoes_ligadas">,
  andamento: ReadonlyMap<string, AndamentoPessoa>,
  hoje: string,
  ano: number = ANO_PLANO,
): AcompanharPessoa {
  const pos = posicaoNoAno(hoje, ano);
  const vigente = planoVigente(hoje);
  const meses = realizadoDoGrupo(recortarAteHoje(real, hoje), new Set([p.userId]), ano);
  const and = andamento.get(p.userId);
  const cartoes = {} as Cartoes;
  for (const k of ORDEM_CARTOES) {
    const m = metaUsada(p.original, p.ajuste, k);
    const concluido =
      real.captacoes_ligadas || k !== "captacoes" ? (somaMeses(meses, k, ateMes(pos)) ?? 0) : null;
    const esperado = m.meta == null ? null : m.meta * fracaoEsperada(p.original, k, hoje, ano);
    cartoes[k] = cartao(k, m, concluido, andamentoDe(and, k), esperado, vigente);
  }
  const semMeta = ORDEM_CARTOES.every((k) => cartoes[k].situacao === "sem_meta");
  return {
    userId: p.userId,
    nome: p.nome,
    teamId: p.teamId,
    semMeta,
    ajustado: ORDEM_CARTOES.some((k) => cartoes[k].ajustado),
    cartoes,
    farol: cartoes.comissao.farol,
  };
}

/**
 * Soma de um grupo (equipe ou imobiliária). Por indicador: meta = soma das metas de quem tem meta nele;
 * concluído = realizadoDoGrupo só dessas pessoas (VGV 1 vez por venda; sem venda de quem não tem meta);
 * em andamento = soma da RPC dessas pessoas; esperado = soma dos esperados das pessoas.
 * Pessoa sem meta nenhuma fica fora de tudo e conta em qtdSemMeta.
 */
export function acompanharGrupo(
  pessoas: readonly PessoaAcompanhar[],
  real: Pick<RealizadoRpc, "vendas" | "captacoes" | "captacoes_ligadas">,
  andamento: ReadonlyMap<string, AndamentoPessoa>,
  hoje: string,
  ano: number = ANO_PLANO,
): AcompanharGrupo {
  const vistos = new Set<string>();
  const unicas = pessoas.filter((p) =>
    vistos.has(p.userId) ? false : (vistos.add(p.userId), true),
  );
  const lista = unicas.map((p) => acompanharPessoa(p, real, andamento, hoje, ano));
  const realAteHoje = recortarAteHoje(real, hoje);
  const pos = posicaoNoAno(hoje, ano);
  const vigente = planoVigente(hoje);
  const cartoes = {} as Cartoes;
  for (const k of ORDEM_CARTOES) {
    const comMeta = lista.filter((x) => x.cartoes[k].meta != null);
    if (comMeta.length === 0) {
      cartoes[k] = cartao(
        k,
        { meta: null, original: null, ajustado: false },
        null,
        null,
        null,
        vigente,
      );
      continue;
    }
    const soma = (f: (c: CartaoAcompanhar) => number | null) =>
      comMeta.reduce<number | null>((t, x) => {
        const v = f(x.cartoes[k]);
        return v == null ? t : r2((t ?? 0) + v);
      }, null);
    const meta = soma((c) => c.meta) ?? 0;
    const original = soma((c) => c.original);
    const ajustado = comMeta.some((x) => x.cartoes[k].ajustado);
    const ids = new Set(comMeta.map((x) => x.userId));
    const concluido =
      real.captacoes_ligadas || k !== "captacoes"
        ? (somaMeses(realizadoDoGrupo(realAteHoje, ids, ano, true), k, ateMes(pos)) ?? 0)
        : null;
    const andamentoSoma = comMeta.reduce<number | null>((t, x) => {
      const v = andamentoDe(andamento.get(x.userId), k);
      return v == null || t == null ? null : t + v;
    }, 0);
    const esperado = comMeta.reduce(
      (t, x) =>
        t +
        (x.cartoes[k].meta ?? 0) *
          fracaoEsperada(unicas.find((p) => p.userId === x.userId)!.original, k, hoje, ano),
      0,
    );
    cartoes[k] = cartao(
      k,
      { meta, original, ajustado },
      concluido,
      andamentoSoma,
      esperado,
      vigente,
    );
  }
  return {
    cartoes,
    pessoas: lista,
    qtdSemMeta: lista.filter((x) => x.semMeta).length,
    farol: cartoes.comissao.farol,
  };
}

// --- Lista "Todos os corretores" ----------------------------------------------------------------------

/** Tira acento e caixa para busca por nome. */
export const normalizarNome = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();

/**
 * Ordem da lista única:
 * 1. quem TEM meta de comissão (> 0) vem antes de quem não tem (sem meta de comissão ou meta 0) — inclusive antes
 *    de 01/01, quando ninguém tem % ainda (ausência de meta ≠ % indisponível);
 * 2. entre quem tem meta: % de ritmo da COMISSÃO (concluído ÷ esperado) do menor (mais atrasado) ao maior; % ainda
 *    indisponível (antes de jan) vai depois de quem tem %;
 * 3. empate por nome.
 */
export function ordenarTodos<T extends Pick<AcompanharPessoa, "nome" | "cartoes">>(
  lista: readonly T[],
): T[] {
  const semMetaComissao = (x: T) => x.cartoes.comissao.situacao !== "com_meta";
  return [...lista].sort((a, b) => {
    const sa = semMetaComissao(a);
    const sb = semMetaComissao(b);
    if (sa !== sb) return sa ? 1 : -1;
    const pa = a.cartoes.comissao.pctEsperado;
    const pb = b.cartoes.comissao.pctEsperado;
    if (pa == null && pb != null) return 1;
    if (pb == null && pa != null) return -1;
    if (pa != null && pb != null && pa !== pb) return pa - pb;
    return a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" });
  });
}

/** Busca por nome ignorando acento e caixa. Termo vazio = lista inteira. */
export function buscarPorNome<T extends Pick<AcompanharPessoa, "nome">>(
  lista: readonly T[],
  termo: string,
): T[] {
  const t = normalizarNome(termo);
  if (!t) return [...lista];
  return lista.filter((x) => normalizarNome(x.nome).includes(t));
}
