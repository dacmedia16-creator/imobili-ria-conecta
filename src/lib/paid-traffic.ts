/**
 * Ações de divulgação lançadas à mão no Feedback ao Proprietário (antes "Tráfego pago", t_f3f64be0; ampliado na
 * SPEC t_68259b16 para 7 tipos). Regra de dados:
 *  - Cada ação tem tipo (canal), período (início/fim), quantidade (coluna `visualizacoes`, mantida por
 *    compatibilidade; o rótulo muda com o tipo), contatos e, opcionalmente, valor investido e observação.
 *  - No relatório do proprietário entram só as ações com o período INTEIRO dentro do período do relatório
 *    (não rateamos dias: isso inventaria número). As que passam do período ficam listadas só na tela interna.
 *  - Valor investido e observação são internos: o resumo que vai para PDF/WhatsApp/IA (PaidTrafficSummary/PaidAcao)
 *    nem tem esses campos, e a leitura do servidor (PAID_SELECT_OWNER) não pede essas colunas.
 */
import { codeKey } from "@/lib/feedback-captacao";
import type { SupabaseClient } from "@supabase/supabase-js";

export type PaidChannel =
  "meta" | "google" | "panfletagem" | "placa" | "plantao" | "rede" | "outro";

/** Ordem dos botões e desempate da ordem das linhas ao proprietário (SPEC §4). */
export const PAID_CHANNELS: PaidChannel[] = [
  "meta",
  "google",
  "panfletagem",
  "placa",
  "plantao",
  "rede",
  "outro",
];

/** Nome do botão/tipo na tela interna. */
export const PAID_CHANNEL_LABEL: Record<PaidChannel, string> = {
  meta: "Meta Ads",
  google: "Google Ads",
  panfletagem: "Panfletagem",
  placa: "Placa no imóvel",
  plantao: "Plantão / open house",
  rede: "Rede RE/MAX / entre corretores",
  outro: "Outro",
};

/** Rótulo da quantidade no formulário; null = o tipo não tem quantidade (campo oculto, grava 0). */
export const PAID_QTD_LABEL: Record<PaidChannel, string | null> = {
  meta: "Visualizações",
  google: "Visualizações",
  panfletagem: "Panfletos entregues",
  placa: null,
  plantao: "Visitantes no plantão",
  rede: "Corretores alcançados",
  outro: "Pessoas alcançadas",
};

/** Nome da ação na linha do proprietário (SPEC §4). Outro com "qual" usa o texto digitado. */
const OWNER_LABEL: Record<PaidChannel, string> = {
  meta: "Meta Ads",
  google: "Google Ads",
  panfletagem: "Panfletagem",
  placa: "Placa no imóvel",
  plantao: "Plantão/open house",
  rede: "Divulgação na rede RE/MAX",
  outro: "Outro",
};

/** Unidade da quantidade na linha do proprietário: [singular, plural]. */
const UNIDADE: Record<string, [string, string]> = {
  visualizacoes: ["visualização", "visualizações"],
  panfletagem: ["panfleto entregue", "panfletos entregues"],
  plantao: ["visitante", "visitantes"],
  rede: ["corretor alcançado", "corretores alcançados"],
  outro: ["pessoa alcançada", "pessoas alcançadas"],
};

/** Título do quadro na tela interna (pedido de Denis, 13/12/2026). */
export const PAID_SCREEN_LABEL = "Ações de divulgação";

export interface PaidTrafficEntry {
  id: string;
  listing_code: string;
  code_key: string;
  canal: PaidChannel;
  /** "Qual ação?" do Outro (1–60). Outro antigo pode vir sem. */
  canal_descricao?: string | null;
  inicio: string; // YYYY-MM-DD
  fim: string; // YYYY-MM-DD
  /** Quantidade da ação (rótulo depende do canal). Nome mantido por compatibilidade. */
  visualizacoes: number;
  contatos: number;
  investimento: number | null;
  /** Nota interna (até 200). Nunca vai ao proprietário. */
  observacao?: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export const PAID_SELECT =
  "id,listing_code,code_key,canal,canal_descricao,inicio,fim,visualizacoes,contatos,investimento,observacao,created_by,updated_by,created_at,updated_at";
/** Leitura para o relatório do proprietário/IA: sem valor investido e sem observação. */
export const PAID_SELECT_OWNER =
  "id,listing_code,code_key,canal,canal_descricao,inicio,fim,visualizacoes,contatos,created_at";

/** Lê todas as páginas sob a RLS do usuário. Uma falha não vira relatório parcial. */
export async function readAllPaid(
  db: SupabaseClient,
  select: string,
  code?: string,
): Promise<PaidTrafficEntry[]> {
  const pageSize = 500; // menor que o teto padrão de 1.000 linhas do PostgREST
  const all: PaidTrafficEntry[] = [];
  for (let from = 0; ; from += pageSize) {
    let query = db
      .from("listing_paid_traffic_entries")
      .select(select)
      .order("inicio", { ascending: false })
      .order("id", { ascending: true });
    if (code) query = query.eq("code_key", codeKey(code));
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data) throw new Error("Página de ações de divulgação indisponível.");
    all.push(...(data as unknown as PaidTrafficEntry[]));
    if (data.length < pageSize) return all;
  }
}

/** Outro lançado antes da ampliação (sem "qual"): continua aparecendo como antes, com visualizações. */
export function outroAntigo(e: Pick<PaidTrafficEntry, "canal" | "canal_descricao">): boolean {
  return e.canal === "outro" && !(e.canal_descricao ?? "").trim();
}

/** A quantidade desta ação soma em "visualizações"? Só anúncio (Meta/Google) e Outro antigo (D7). */
export function contaComoVisualizacao(
  e: Pick<PaidTrafficEntry, "canal" | "canal_descricao">,
): boolean {
  return e.canal === "meta" || e.canal === "google" || outroAntigo(e);
}

/** Nome da ação na tela interna (Outro com "qual" mostra o texto). */
export function paidEntryLabel(e: Pick<PaidTrafficEntry, "canal" | "canal_descricao">): string {
  const qual = (e.canal_descricao ?? "").trim();
  return e.canal === "outro" && qual ? qual : (PAID_CHANNEL_LABEL[e.canal] ?? e.canal);
}

/** Rótulo da quantidade de um lançamento já gravado (Outro antigo = visualizações). */
export function paidEntryQtdLabel(
  e: Pick<PaidTrafficEntry, "canal" | "canal_descricao">,
): string | null {
  return outroAntigo(e) ? "Visualizações" : PAID_QTD_LABEL[e.canal];
}

/**
 * O período do relatório e a janela dos portais são diferentes? (o total do relatório junta os dois).
 * Devolve o aviso para a tela, ou null quando batem/não há portal confirmado.
 */
export function periodMismatch(
  p: ReportPeriod,
  windows: Array<{ from: string | null; to: string | null }>,
): string | null {
  const ok = windows.filter((w) => w.from && w.to);
  if (!ok.length) return null;
  const de = ok.map((w) => w.from as string).sort()[0];
  const ate = ok
    .map((w) => w.to as string)
    .sort()
    .at(-1) as string;
  if (p.de === de && p.ate === ate) return null;
  return `Atenção: os portais mostram ${fmtDataBr(de)} a ${fmtDataBr(ate)} e as ações de divulgação usam ${fmtDataBr(p.de)} a ${fmtDataBr(p.ate)}. O total junta os dois períodos.`;
}

/** Período do relatório (datas civis YYYY-MM-DD, inclusivas). */
export interface ReportPeriod {
  de: string;
  ate: string;
}

/** Uma ação como vai ao proprietário: sem valor investido e sem observação (por construção). */
export interface PaidAcao {
  canal: PaidChannel;
  /** Nome da ação na linha (Outro com "qual" = o texto digitado). */
  label: string;
  inicio: string;
  fim: string;
  /** null = o tipo não tem quantidade (Placa). */
  quantidade: number | null;
  /** Unidade no plural ("panfletos entregues"); null junto com quantidade. */
  quantidadeRotulo: string | null;
  contatos: number;
}

/** O que vai para o proprietário: sem valor investido nem observação (por construção). */
export interface PaidTrafficSummary {
  /** Visualizações só de anúncio (Meta, Google e Outro antigo) — D7. */
  views: number;
  /** Contatos de todas as ações. */
  contacts: number;
  /** Menor início e maior fim das ações que entraram. */
  de: string;
  ate: string;
  /** Fim do período do relatório (referência do ano nas datas dd/mm). */
  relatorioAte: string;
  lancamentos: number;
  /** Uma por ação, ordenadas por início e depois pela ordem dos tipos. */
  acoes: PaidAcao[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function fmtDataBr(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Período padrão do relatório: a janela "últimos 30 dias" confirmada dos portais (menor início, maior fim);
 * sem ela, os 30 dias até hoje (horário de SP, vindo de quem chama).
 */
export function defaultReportPeriod(
  windows: Array<{ from: string | null; to: string | null }>,
  hoje: string,
): ReportPeriod {
  const ok = windows.filter((w) => w.from && w.to && ISO.test(w.from) && ISO.test(w.to)) as Array<{
    from: string;
    to: string;
  }>;
  if (ok.length) {
    return {
      de: ok.map((w) => w.from).sort()[0],
      ate: ok
        .map((w) => w.to)
        .sort()
        .at(-1) as string,
    };
  }
  return { de: addDays(hoje, -29), ate: hoje };
}

export function periodValid(p: ReportPeriod | null | undefined): p is ReportPeriod {
  return !!p && ISO.test(p.de) && ISO.test(p.ate) && p.ate >= p.de;
}

/** Lançamento inteiro dentro do período do relatório. */
export function insidePeriod(
  e: Pick<PaidTrafficEntry, "inicio" | "fim">,
  p: ReportPeriod,
): boolean {
  return e.inicio >= p.de && e.fim <= p.ate;
}

/** Lançamentos do imóvel (mesma chave de código: x/hífen/zeros). */
export function entriesForListing(entries: PaidTrafficEntry[], code: string): PaidTrafficEntry[] {
  const k = codeKey(code);
  return entries
    .filter((e) => (e.code_key || codeKey(e.listing_code)) === k)
    .sort((a, b) => b.inicio.localeCompare(a.inicio) || b.created_at.localeCompare(a.created_at));
}

/** Uma ação do lançamento, já no formato do proprietário (sem investimento/observação). */
function acaoDe(e: PaidTrafficEntry): PaidAcao {
  const antigo = outroAntigo(e);
  const qual = (e.canal_descricao ?? "").trim();
  const chave = contaComoVisualizacao(e) ? "visualizacoes" : e.canal;
  const temQtd = e.canal !== "placa";
  return {
    canal: e.canal,
    label: e.canal === "outro" && !antigo ? qual : OWNER_LABEL[e.canal],
    inicio: e.inicio,
    fim: e.fim,
    quantidade: temQtd ? Math.max(0, e.visualizacoes ?? 0) : null,
    quantidadeRotulo: temQtd ? (UNIDADE[chave]?.[1] ?? null) : null,
    contatos: Math.max(0, e.contatos ?? 0),
  };
}

/** Soma o que vai para o proprietário no período. Nenhuma ação dentro = null (bloco não aparece). */
export function summarizePaid(
  entries: PaidTrafficEntry[],
  p: ReportPeriod | null | undefined,
): PaidTrafficSummary | null {
  if (!periodValid(p)) return null;
  const dentro = entries
    .filter((e) => insidePeriod(e, p))
    .sort(
      (a, b) =>
        a.inicio.localeCompare(b.inicio) ||
        PAID_CHANNELS.indexOf(a.canal) - PAID_CHANNELS.indexOf(b.canal) ||
        (a.created_at ?? "").localeCompare(b.created_at ?? ""),
    );
  if (!dentro.length) return null;
  return {
    views: dentro
      .filter(contaComoVisualizacao)
      .reduce((s, e) => s + Math.max(0, e.visualizacoes ?? 0), 0),
    contacts: dentro.reduce((s, e) => s + Math.max(0, e.contatos ?? 0), 0),
    de: dentro.map((e) => e.inicio).sort()[0],
    ate: dentro
      .map((e) => e.fim)
      .sort()
      .at(-1) as string,
    relatorioAte: p.ate,
    lancamentos: dentro.length,
    acoes: dentro.map(acaoDe),
  };
}

/** Investido no período (só tela interna). */
export function investedInPeriod(
  entries: PaidTrafficEntry[],
  p: ReportPeriod | null | undefined,
): number {
  if (!periodValid(p)) return 0;
  return entries
    .filter((e) => insidePeriod(e, p))
    .reduce(
      (s, e) => s + (e.investimento != null && e.investimento > 0 ? Number(e.investimento) : 0),
      0,
    );
}

export function paidPeriodText(s: Pick<PaidTrafficSummary, "de" | "ate">): string {
  return s.de === s.ate ? `em ${fmtDataBr(s.de)}` : `${fmtDataBr(s.de)} a ${fmtDataBr(s.ate)}`;
}

/** dd/mm; com /aaaa só quando o ano difere do fim do relatório (decisão P2). */
function ddmm(iso: string, ref: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y === ref.slice(0, 4) ? `${d}/${m}` : `${d}/${m}/${y}`;
}

const nBr = (x: number) => x.toLocaleString("pt-BR");

/**
 * Linha de uma ação ao proprietário (SPEC §4): "<Rótulo> (<início> a <fim>): <quantidade>, <contatos>".
 * Quantidade: anúncio mostra sempre (até 0); os outros tipos omitem 0 (nunca "0 panfletos"); Placa não tem.
 * Contatos: sempre, menos Placa com 0. `ref` = fim do período do relatório (ano das datas).
 */
export function paidActionLine(a: PaidAcao, ref: string): string {
  const per =
    a.inicio === a.fim
      ? `em ${ddmm(a.inicio, ref)}`
      : `${ddmm(a.inicio, ref)} a ${ddmm(a.fim, ref)}`;
  const partes: string[] = [];
  if (a.quantidade != null && a.quantidadeRotulo) {
    const anuncio = a.quantidadeRotulo === UNIDADE.visualizacoes[1];
    if (a.quantidade > 0 || anuncio) {
      const un = Object.values(UNIDADE).find((u) => u[1] === a.quantidadeRotulo);
      partes.push(`${nBr(a.quantidade)} ${a.quantidade === 1 && un ? un[0] : a.quantidadeRotulo}`);
    }
  }
  if (a.canal !== "placa" || a.contatos > 0)
    partes.push(`${nBr(a.contatos)} ${a.contatos === 1 ? "contato" : "contatos"}`);
  return partes.length ? `${a.label} (${per}): ${partes.join(", ")}` : `${a.label} (${per})`;
}

/** Uma linha por ação do resumo, na ordem do resumo. */
export function paidActionLines(s: PaidTrafficSummary): string[] {
  return s.acoes.map((a) => paidActionLine(a, s.relatorioAte));
}

export interface PaidDraft {
  canal: string;
  /** "Qual ação?" (só Outro). */
  canal_descricao: string;
  inicio: string;
  fim: string;
  visualizacoes: string;
  contatos: string;
  investimento: string;
  observacao: string;
}

export interface PaidValues {
  canal: PaidChannel;
  canal_descricao: string | null;
  inicio: string;
  fim: string;
  visualizacoes: number;
  contatos: number;
  investimento: number | null;
  observacao: string | null;
}

export const QUAL_MAX = 60;
export const OBS_MAX = 200;

/** Inteiro >= 0 a partir do texto digitado ("1.200" = 1200). Vazio = 0. */
function inteiro(t: string): number | null {
  const s = t.trim();
  if (!s) return 0;
  // Só dígitos ou milhar com ponto ("1.200"); "1.5" ou "12.34" são recusados (não vira 15/1234 calado).
  if (/^\d+$/.test(s)) return Number(s);
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ""));
  return null;
}

/** Valor em reais ("1.234,56", "350,5", "350.50") >= 0. Vazio = null (não informado). */
export function parseReais(t: string): number | null | "erro" {
  let s = t.trim().replace(/^R\$\s*/i, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return "erro";
  return Number(s);
}

/**
 * Mesmas regras do banco: tipo da lista, Outro com "qual" (1–60), observação até 200, fim >= início (até 366
 * dias), números >= 0. Tipo sem quantidade (Placa) grava 0; tipo que não é Outro grava "qual" vazio.
 */
export function validatePaid(
  d: PaidDraft,
): { ok: true; value: PaidValues } | { ok: false; error: string } {
  if (!(PAID_CHANNELS as string[]).includes(d.canal))
    return { ok: false, error: "Escolha o tipo da ação." };
  const canal = d.canal as PaidChannel;
  const qual = canal === "outro" ? (d.canal_descricao ?? "").trim() : "";
  if (canal === "outro" && !qual)
    return { ok: false, error: 'Em "Outro", diga qual foi a ação (campo "Qual ação?").' };
  if (qual.length > QUAL_MAX)
    return { ok: false, error: `"Qual ação?" pode ter no máximo ${QUAL_MAX} caracteres.` };
  const obs = (d.observacao ?? "").trim();
  if (obs.length > OBS_MAX)
    return { ok: false, error: `A observação pode ter no máximo ${OBS_MAX} caracteres.` };
  if (!ISO.test(d.inicio) || !ISO.test(d.fim))
    return { ok: false, error: "Informe a data de início e a de fim." };
  if (d.fim < d.inicio) return { ok: false, error: "A data de fim não pode ser antes do início." };
  const dias = (Date.parse(d.fim) - Date.parse(d.inicio)) / 86_400_000;
  if (dias > 366) return { ok: false, error: "O período pode ter no máximo 1 ano." };
  const temQtd = PAID_QTD_LABEL[canal] != null;
  const v = temQtd ? inteiro(d.visualizacoes) : 0;
  const c = inteiro(d.contatos);
  if (v == null || c == null)
    return {
      ok: false,
      error: temQtd
        ? `${PAID_QTD_LABEL[canal]} e contatos devem ser números inteiros (0 ou mais).`
        : "Contatos devem ser um número inteiro (0 ou mais).",
    };
  if (v > 100_000_000 || c > 10_000_000) return { ok: false, error: "Número muito alto. Confira." };
  const inv = parseReais(d.investimento);
  if (inv === "erro") return { ok: false, error: "Valor investido inválido. Ex.: 350,00" };
  if (inv != null && inv > 10_000_000)
    return { ok: false, error: "Valor investido muito alto. Confira." };
  return {
    ok: true,
    value: {
      canal,
      canal_descricao: qual || null,
      inicio: d.inicio,
      fim: d.fim,
      visualizacoes: v,
      contatos: c,
      investimento: inv,
      observacao: obs || null,
    },
  };
}

export function draftFrom(e?: PaidTrafficEntry | null, p?: ReportPeriod | null): PaidDraft {
  if (!e)
    return {
      canal: "meta",
      canal_descricao: "",
      inicio: p?.de ?? "",
      fim: p?.ate ?? "",
      visualizacoes: "",
      contatos: "",
      investimento: "",
      observacao: "",
    };
  return {
    canal: e.canal,
    canal_descricao: e.canal_descricao ?? "",
    inicio: e.inicio,
    fim: e.fim,
    visualizacoes: String(e.visualizacoes),
    contatos: String(e.contatos),
    investimento: e.investimento == null ? "" : String(e.investimento).replace(".", ","),
    observacao: e.observacao ?? "",
  };
}

/**
 * O que a tela mostra. O banco (RLS, owner_feedback_can_edit) é a autoridade: quem pode lançar é o corretor
 * responsável pelo imóvel, o gestor/TL dele e o admin da imobiliária. Quem não pode lançar não lê os lançamentos,
 * então o valor investido só aparece para quem lança e para os gestores.
 */
export function paidTrafficAccess(podeEditar: boolean): {
  lancar: boolean;
  verInvestimento: boolean;
} {
  return { lancar: podeEditar, verInvestimento: podeEditar };
}

export const fmtReais = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
