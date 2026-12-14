import {
  checkState,
  codigoValido,
  codeKey,
  type ListingContext,
  type ListingCheck,
  type ListingSeen,
} from "@/lib/feedback-captacao";
import { listingCheck, listingContext, siteSuggestions } from "@/lib/feedback-captacao-db";
import { tipoLegivel, type SiteSuggestion } from "@/lib/remax-site";
import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";

// Campos livres antigos: não promover documentos, recados e contatos a rótulos de identificação.
const normal = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
export function texto(x: unknown) {
  if (typeof x !== "string") return "";
  const v = x.trim(),
    n = normal(v);
  if (!/^[\p{L}\p{M}\d .,º°ª'’/()–-]+$/u.test(v) || !/[\p{L}\d]/u.test(v)) return "";
  if (
    /^(?:n\/?a|n\/?d|n\/?i|null|undefined|nao (?:se aplica|consta|informad[oa]|disponivel)|sem (?:nome|dados|informacao)|ignorado|desconhecido|x+|pendente|a (?:definir|informar))\.?$/.test(
      n,
    )
  )
    return "";
  if (
    /\b(?:obs|observacao|contato|ligar|falar|recado|cpf|cnpj|rg|creci|tel|telefone|cel|celular|whats(?:app)?|zap|e-?mail|matricula|proprietari[oa]|corretor|https?|www)\b|\.[a-z]{2,}\b|(?:\d[\s./()–-]*){8}/.test(
      n,
    )
  )
    return "";
  return v;
}
export function primeiroNomeCompleto(x: unknown) {
  const v = texto(x);
  return /^[\p{L}\p{M} .’'-]+$/u.test(v) ? v : "";
}
export function imovelSalvo(i: {
  tipo_imovel: string;
  endereco: string;
  bairro: string;
  municipio: string;
}) {
  return {
    tipo: texto(i.tipo_imovel),
    endereco: texto(i.endereco),
    bairro: texto(i.bairro),
    cidade: texto(i.municipio),
  };
}
export type Imovel = ReturnType<typeof imovelSalvo>;
export type Identidade = {
  captureId: string;
  imovel: Imovel;
  org: string;
  revisao?: string | null;
  arquivada: boolean;
};
export async function mesmaCaptacao({ captureId, org, revisao, arquivada }: Identidade) {
  const db = supabase as unknown as SupabaseClient;
  const [sessao, registro] = await Promise.all([
    db.rpc("current_org_id"),
    db
      .from("exclusive_captures")
      .select("id,organization_id,updated_at,status,archived_at")
      .eq("id", captureId)
      .single(),
  ]);
  if (sessao.error || registro.error) throw Error(falha);
  const c = registro.data;
  return (
    sessao.data === org &&
    c?.id === captureId &&
    c.organization_id === org &&
    !!revisao &&
    c.updated_at === revisao &&
    c.status === "aprovada" &&
    !!c.archived_at === arquivada
  );
}
export function comparar(imovel: Imovel, s?: SiteSuggestion) {
  const rua = texto(s?.rua),
    numero = texto(s?.numero);
  const anuncio = {
    tipo: s?.tipo ? tipoLegivel(s.tipo) : "",
    endereco: [rua, numero].filter(Boolean).join(", "),
    bairro: texto(s?.bairro),
    cidade: texto(s?.cidade),
  };
  const rotulos = {
    tipo: "Tipo",
    endereco: "Endereço e número",
    bairro: "Bairro",
    cidade: "Cidade",
  };
  const linhas = (Object.keys(rotulos) as (keyof Imovel)[]).map((k) => {
    const a = imovel[k],
      b = anuncio[k];
    return { campo: rotulos[k], a, b, difere: !!a && !!b && normal(a) !== normal(b) };
  });
  // Sem converter abreviações nem interpretar o último dígito de um logradouro como número.
  const completo =
    /^[1-9]\d{0,4}[a-z]?$/i.test(numero) &&
    /\p{L}/u.test(rua) &&
    !/,|\b(?:cep|bloco|apto|s\s*\/\s*n|km|lote|quadra)\b|\d{5}/.test(normal(rua));
  const local = !!((imovel.bairro && anuncio.bairro) || (imovel.cidade && anuncio.cidade));
  const avisos = [...linhas.filter((l) => l.difere).map((l) => `${l.campo}: diferente.`)];
  if (!completo || !/^.+,\s*[1-9]\d{0,4}[a-z]?$/i.test(imovel.endereco))
    avisos.push("Falta confirmar a rua e o número.");
  if (!local) avisos.push("Falta comparar o bairro ou a cidade.");
  return { linhas, avisos };
}
export function codigoManual(raw: string, prefix: string | null, inteiro: boolean) {
  const v = raw.trim();
  if (inteiro) return codigoValido(v) ? v : "";
  if (!prefix) return "";
  if (codigoValido(v)) return v.slice(0, 9) === prefix ? v : "";
  return /^(?:-|x{1,2})?\d{1,6}$/i.test(v) ? prefix + (/^\d/.test(v) ? "-" : "") + v : "";
}
const codigo = (v: string) => typeof v === "string" && v === v.trim() && codigoValido(v);
const metrica = (x: unknown) =>
  x === null || (typeof x === "number" && Number.isFinite(x) && x >= 0);
const data = (v: string | null) =>
  typeof v === "string" && /^\d{4}-\d\d-\d\d(?:T|$)/.test(v) && Number.isFinite(Date.parse(v));
export function dataLocal(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", {
    timeZone: iso.includes("T") ? "America/Sao_Paulo" : "UTC",
  });
}
const portais = (p: string[]) => Array.isArray(p) && p.every((v) => typeof v === "string");
function coletaValida(v: ListingSeen | null | undefined, c: string) {
  return (
    v === null ||
    (!!v &&
      codigo(v.listing_code) &&
      codeKey(v.listing_code) === codeKey(c) &&
      data(v.collected_on) &&
      portais(v.portals) &&
      metrica(v.views) &&
      metrica(v.contacts))
  );
}
export const conflito =
  "Este anúncio já está ligado a outra captação. Confira o número ou peça ao gestor para mover.";
export const falha = "Não foi possível verificar a ligação.";
export function vigente(ctx: ListingContext) {
  return ctx.link && ["ativo", "aguardando_gestor"].includes(ctx.link.status) ? ctx.link : null;
}
export async function contexto(id: string) {
  const c = await listingContext(id);
  if (
    !c ||
    typeof c.can_link !== "boolean" ||
    typeof c.is_manager !== "boolean" ||
    !(c.prefix === null || (typeof c.prefix === "string" && /^\d{9}$/.test(c.prefix))) ||
    !Array.isArray(c.suggestions) ||
    !(c.latest_collection === null || data(c.latest_collection)) ||
    !data(c.next_monday)
  )
    throw Error(falha);
  const l = c.link;
  if (
    l !== null &&
    (!l ||
      typeof l.id !== "string" ||
      !l.id.trim() ||
      !codigo(l.listing_code) ||
      !["ativo", "aguardando_gestor", "recusado", "encerrado"].includes(l.status) ||
      typeof l.outro_id !== "boolean" ||
      !data(l.linked_at) ||
      !(l.decided_at === null || data(l.decided_at)) ||
      !["manual", "automatica"].includes(l.origem ?? "manual") ||
      !coletaValida(l.seen, l.listing_code))
  )
    throw Error(falha);
  // O coletor também pode trazer códigos sem o formato de ligação. Não bloquear o caminho manual.
  return {
    ...c,
    suggestions: c.suggestions.filter(
      (s) =>
        s &&
        codigo(s.code) &&
        s.code.slice(0, 9) === c.prefix &&
        portais(s.portals) &&
        metrica(s.views),
    ),
  };
}
export async function conferir(id: string, c: string, prefix: string | null) {
  const r: ListingCheck = await listingCheck(id, c);
  if (
    !r ||
    r.valid !== true ||
    r.code !== codeKey(c) ||
    r.own_prefix !== (prefix === c.slice(0, 9))
  )
    throw Error(falha);
  if (checkState(r) === "conflito") throw Error(conflito);
  if (r.conflict !== null || !coletaValida(r.seen, c) || !data(r.next_monday ?? null))
    throw Error(falha);
  return { seen: r.seen ?? null, proprio: r.own_prefix, segunda: r.next_monday! };
}
function linkPublico(v: unknown) {
  if (typeof v !== "string" || !v.startsWith("https://www.remax.com.br/pt-br/imoveis/"))
    return null;
  try {
    const path = decodeURIComponent(v.slice("https://www.remax.com.br/pt-br/imoveis/".length));
    if (
      !/^[\p{L}\p{M}\d _/-]+$/u.test(path) ||
      !/[\p{L}\d]/u.test(path) ||
      /(?:^|[-/ ])(?:cpf|telefone|contato|whatsapp|email)(?:[-/ ]|$)|\d{10}/i.test(path)
    )
      return null;
    return v;
  } catch {
    return null;
  }
}
const motivo =
  /^(?:mesma rua|mesmo número|mesmo bairro|mesmo tipo|área parecida|mesmos quartos|preço parecido|(?:\d{1,3}|1000) m do endereço da captação)$/;
export async function sugestoes(id: string, prefix: string) {
  const r = await siteSuggestions(id);
  if (
    !r ||
    r.prefix !== prefix ||
    !Array.isArray(r.items) ||
    !(r.coleta === null || data(r.coleta))
  )
    throw Error(falha);
  const items = r.items.map((s) => {
    if (
      !s ||
      !codigo(s.code) ||
      s.code.slice(0, 9) !== prefix ||
      !["alta", "media"].includes(s.confianca) ||
      !Array.isArray(s.motivos)
    )
      throw Error(falha);
    return {
      ...s,
      rua: texto(s.rua),
      numero: texto(s.numero),
      bairro: texto(s.bairro),
      cidade: texto(s.cidade),
      tipo: texto(s.tipo),
      motivos: s.motivos.filter((m) => typeof m === "string" && motivo.test(m)),
      url: linkPublico(s.url),
      area: metrica(s.area) ? s.area : null,
      quartos: metrica(s.quartos) ? s.quartos : null,
      preco: metrica(s.preco) ? s.preco : null,
    };
  });
  return { items: items.slice(0, 3), coleta: r.coleta };
}
