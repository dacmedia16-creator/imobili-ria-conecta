import { REMAX_SEARCH, REMAX_USER_AGENT, type FetchLike } from "./remax-site";

/**
 * Código do escritório RE/MAX em "Dados da imobiliária" (pedido de Denis 29/11, tópico 6238).
 * Módulo puro: a tela e a server function injetam o banco/fetch. Grava só pela RPC já existente
 * remax_site_offices_set (admin da própria imobiliária; um escritório não pode estar em duas imobiliárias).
 */

/** Mesmo limite da RPC remax_site_offices_set. */
export const MAX_OFFICES = 20;

export type ParsedOffices = { codes: number[]; invalid: string[] };

/** "63059, 63060 63183" -> [63059, 63060, 63183]. Só números (até 9 dígitos, > 0); repetidos saem. */
export function parseOfficeCodes(text: string): ParsedOffices {
  const codes: number[] = [];
  const invalid: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const t = part.trim();
    if (!t) continue;
    if (!/^\d{1,9}$/.test(t) || Number(t) <= 0) {
      invalid.push(t);
      continue;
    }
    const n = Number(t);
    if (!codes.includes(n)) codes.push(n);
  }
  return { codes: codes.sort((a, b) => a - b), invalid };
}

/** Mensagem de validação local (null = ok). Lista vazia é permitida: desliga a coleta. */
export function officeCodesError(parsed: ParsedOffices): string | null {
  if (parsed.invalid.length)
    return `Use só números no código do escritório (inválido: ${parsed.invalid.join(", ")}).`;
  if (parsed.codes.length > MAX_OFFICES) return `No máximo ${MAX_OFFICES} escritórios.`;
  return null;
}

export const formatOfficeCodes = (codes: number[]) => codes.join(", ");

export type OfficeCheck =
  | { office: number; status: "ok"; nome: string | null; anuncios: number }
  | { office: number; status: "nao_encontrado" }
  | { office: number; status: "erro"; mensagem: string };

const headers = {
  "Content-Type": "application/json",
  Accept: "application/json",
  Origin: "https://www.remax.com.br",
  Referer: "https://www.remax.com.br/",
  "User-Agent": REMAX_USER_AGENT,
};

async function count(fetchFn: FetchLike, index: string, body: Record<string, unknown>) {
  const r = await fetchFn(`${REMAX_SEARCH}/${index}-search/docs/search`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`site RE/MAX respondeu HTTP ${r.status}`);
  const d = (await r.json()) as { value?: unknown; "@odata.count"?: unknown };
  if (!Array.isArray(d.value) || typeof d["@odata.count"] !== "number")
    throw new Error("formato do site mudou");
  return { total: d["@odata.count"], value: d.value as { content?: Record<string, unknown> }[] };
}

/**
 * Confere no site público remax.com.br se o escritório existe e quantos anúncios ativos ele tem
 * (2 consultas leves, sem baixar anúncios; mesmo filtro da coleta diária). Custo R$ 0.
 */
export async function checkOfficeOnSite(fetchFn: FetchLike, office: number): Promise<OfficeCheck> {
  if (!Number.isInteger(office) || office <= 0) return { office, status: "nao_encontrado" };
  try {
    const of = await count(fetchFn, "office", {
      count: true,
      top: 1,
      search: "*",
      filter: `content/OfficeId eq ${office}`,
      select: "content/OfficeName,content/Disabled",
    });
    const c = of.value[0]?.content;
    if (!of.total || !c || c.Disabled === true) return { office, status: "nao_encontrado" };
    const ls = await count(fetchFn, "listing", {
      count: true,
      top: 0,
      search: "*",
      filter: `content/TenantId eq 6 and content/IsViewable eq true and content/OnHoldListing eq false and content/OfficeId eq ${office}`,
    });
    const nome = typeof c.OfficeName === "string" ? c.OfficeName.slice(0, 120) : null;
    return { office, status: "ok", nome, anuncios: ls.total };
  } catch (e) {
    return { office, status: "erro", mensagem: e instanceof Error ? e.message : "falha" };
  }
}

/** Texto curto de cada conferência para a tela. */
export function describeCheck(c: OfficeCheck): string {
  if (c.status === "ok")
    return `${c.office}: ${c.nome ?? "escritório encontrado"} · ${c.anuncios} ${
      c.anuncios === 1 ? "anúncio" : "anúncios"
    } no site`;
  if (c.status === "nao_encontrado") return `${c.office}: não encontrado no site RE/MAX`;
  return `${c.office}: não deu para conferir agora (${c.mensagem})`;
}

/** Bloqueia salvar só quando o site confirma que o código NÃO existe; site fora do ar não bloqueia. */
export const notFoundCodes = (checks: OfficeCheck[]) =>
  checks.filter((c) => c.status === "nao_encontrado").map((c) => c.office);

type Rpc = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** Códigos ativos da imobiliária atual (RPC só admin). */
export async function loadRemaxOffices(db: Rpc): Promise<number[]> {
  const { data, error } = await db.rpc("remax_site_offices_get");
  if (error) throw new Error("Não foi possível carregar os códigos RE/MAX.");
  const offices = (data as { offices?: unknown } | null)?.offices;
  return Array.isArray(offices)
    ? offices.filter((o): o is number => Number.isInteger(o)).sort((a, b) => a - b)
    : [];
}

/** Grava pela RPC existente (substitui a lista ativa; removidos ficam inativos, nada é apagado). */
export async function saveRemaxOffices(db: Rpc, codes: number[]): Promise<void> {
  const { error } = await db.rpc("remax_site_offices_set", { _offices: codes });
  if (error) {
    const msg = (error as { message?: string }).message ?? "";
    if (msg.includes("outra imobiliária"))
      throw new Error("Esse código de escritório já está cadastrado em outra imobiliária.");
    if (msg.includes("Somente admin"))
      throw new Error("Só o administrador da imobiliária pode alterar o código RE/MAX.");
    throw new Error("Não foi possível salvar o código RE/MAX.");
  }
}
