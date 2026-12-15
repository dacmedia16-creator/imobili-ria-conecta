/**
 * F2 · Fronteira de efeitos da Locação (contrato F1 `locacao_ciclo_servico`, só service_role).
 *
 * Reservar ANTES de assinar ou de chamar a IA/o transporte, consumir no uso e liberar ao encerrar o efeito,
 * inclusive nas falhas. Sem TTL: se o processo cair, a reserva fica e a ficha continua "ocupada" até a
 * reconciliação manual, porque o contrato não presume cancelamento.
 *
 * A reserva nunca sai em claro para o navegador. Quando o efeito atravessa duas requisições (upload direto
 * ao bucket), ela vai num SELO opaco AES-GCM com chave derivada da chave do servidor e vinculado a
 * ator, ficha, caminho e finalidade. Selo inválido, de outra pessoa ou vencido falha fechado.
 *
 * Log estruturado sem dado pessoal: operação, correlação, ficha (UUID opaco), resultado e duração.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type Finalidade = "upload" | "ia" | "assinatura" | "link";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Selo dura um pouco além do upload assinado (2 h) para permitir liberar depois de um envio lento. */
const SELO_MS = 3 * 60 * 60 * 1000;

export class FronteiraRecusada extends Error {
  constructor() {
    super("Atualize a ficha antes de continuar.");
  }
}

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function log(operacao: string, ficha: string, resultado: string, inicio: number, extra = {}) {
  console.info(
    JSON.stringify({
      operacao: `locacao_fronteira.${operacao}`,
      correlacao: crypto.randomUUID(),
      ficha,
      resultado,
      ms: Date.now() - inicio,
      ...extra,
    }),
  );
}

/** Chamada ao serviço; o cabeçalho de revisão é por requisição, nunca global. */
export async function servico(
  id: string | null,
  modo: string,
  chave: string | null,
  revisao: string | null = null,
): Promise<Record<string, unknown> | null> {
  let q = (await admin()).rpc("locacao_ciclo_servico", { id, modo, chave });
  if (revisao) q = q.setHeader("x-locacao-revisao", revisao);
  const { data, error } = await q;
  if (error) throw new FronteiraRecusada();
  return (data ?? null) as Record<string, unknown> | null;
}

const uuidOu = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);

export type Reserva = { reserva: string; revisao: string | null };

/** Reserva com a revisão da intenção. Sem reserva válida não há efeito. */
export async function reservar(id: string, finalidade: Finalidade, revisao: string) {
  const inicio = Date.now();
  try {
    const r = await servico(id, finalidade, revisao);
    const reserva = uuidOu(r?.reserva);
    if (!reserva) throw new FronteiraRecusada();
    log("reservar", id, "ok", inicio, { finalidade });
    return { reserva, revisao: uuidOu(r?.revisao) } satisfies Reserva;
  } catch (e) {
    log("reservar", id, "recusada", inicio, { finalidade });
    throw e instanceof FronteiraRecusada ? e : new FronteiraRecusada();
  }
}

/** Revalida no uso: ficha ativa, não arquivada e no mesmo ciclo da reserva. */
export async function consumir(id: string, reserva: string) {
  const inicio = Date.now();
  try {
    const r = await servico(id, "consumir", reserva);
    if (r?.ok !== true) throw new FronteiraRecusada();
    log("consumir", id, "ok", inicio);
  } catch (e) {
    log("consumir", id, "recusada", inicio);
    throw e instanceof FronteiraRecusada ? e : new FronteiraRecusada();
  }
}

/**
 * Drena a autorização. Só devolve a sucessora quando o cabeçalho ainda é a versão exata.
 * Falha de liberação nunca é engolida em silêncio: fica no log para a reconciliação manual.
 */
export async function liberar(
  id: string,
  reserva: string,
  revisao: string | null = null,
): Promise<string | null> {
  const inicio = Date.now();
  try {
    const r = await servico(id, "liberar", reserva, revisao);
    log("liberar", id, "ok", inicio);
    return uuidOu(r?.revisao_ficha);
  } catch {
    log("liberar", id, "falhou", inicio);
    return null;
  }
}

/** Revisão interna só para efeitos sem intenção de aba (convite público). Nunca substitui a da aba. */
export async function revisaoInterna(id: string): Promise<string> {
  const r = await servico(id, "consultar", null);
  const v = uuidOu(r?.revisao);
  if (!v) throw new FronteiraRecusada();
  return v;
}

// ------------------------------------------------------------------ selo (reserva opaca)
export type ConteudoSelo = {
  r: string; // reserva
  l: string; // ficha
  u: string; // ator
  p: string; // caminho
  f: Finalidade;
  v: string | null; // sucessora devolvida pela reserva
  e: number; // vence em (ms)
};

async function chave(): Promise<CryptoKey> {
  const segredo = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!segredo) throw new FronteiraRecusada();
  const bruto = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`locacao-fronteira-selo:v1:${segredo}`),
  );
  return crypto.subtle.importKey("raw", bruto, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");

export async function selar(c: Omit<ConteudoSelo, "e">): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const corpo = new TextEncoder().encode(JSON.stringify({ ...c, e: Date.now() + SELO_MS }));
  const cifra = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await chave(), corpo),
  );
  return `${b64u(iv)}.${b64u(cifra)}`;
}

export async function abrirSelo(selo: string, ator: string): Promise<ConteudoSelo> {
  try {
    const [iv, cifra] = selo.split(".");
    const claro = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(iv, "base64url") },
      await chave(),
      Buffer.from(cifra, "base64url"),
    );
    const c = JSON.parse(new TextDecoder().decode(claro)) as ConteudoSelo;
    if (c.u !== ator || !UUID.test(c.r) || !UUID.test(c.l) || !(c.e > Date.now()))
      throw new FronteiraRecusada();
    return c;
  } catch {
    throw new FronteiraRecusada();
  }
}

/** Ficha dona do caminho `<org>/<locação>/...`; caminho fora do formato falha fechado. */
export function fichaDoCaminho(path: string): string {
  const [org, loc] = path.split("/");
  if (!UUID.test(org ?? "") || !UUID.test(loc ?? "")) throw new FronteiraRecusada();
  return loc;
}

/**
 * Preparar (RPC do usuário, com a revisão da aba) → reservar → assinar o envio.
 * Legado (aba sem revisão): o preparo roda sem cabeçalho, como hoje, e só passa sem ciclo e com portas
 * fechadas; a reserva usa então a revisão interna. Nada é assinado sem reserva.
 */
export async function prepararEnvioComReserva(o: {
  user: SupabaseClient;
  rpc: string;
  args: Record<string, unknown>;
  locacaoId: string;
  revisao: string | null;
  ator: string;
  falha: string;
  valido?: (path: string) => boolean;
}) {
  let q = o.user.rpc(o.rpc, o.args);
  if (o.revisao) q = q.setHeader("x-locacao-revisao", o.revisao);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const path = (data as { path?: unknown } | null)?.path;
  if (typeof path !== "string" || !path || fichaDoCaminho(path) !== o.locacaoId)
    throw new Error(o.falha);
  if (o.valido && !o.valido(path)) throw new Error(o.falha);
  const base = o.revisao ?? (await revisaoInterna(o.locacaoId));
  const r = await reservar(o.locacaoId, "upload", base);
  const sucessora = o.revisao ? r.revisao : null;
  const { data: signed, error: e2 } = await (
    await admin()
  ).storage
    .from("locacao-documentos")
    .createSignedUploadUrl(path);
  if (e2 || !signed?.token) {
    await liberar(o.locacaoId, r.reserva);
    throw new Error(o.falha);
  }
  const selo = await selar({
    r: r.reserva,
    l: o.locacaoId,
    u: o.ator,
    p: path,
    f: "upload",
    v: sucessora,
  });
  return { path, token: signed.token, selo, revisao: sucessora };
}

/**
 * Uso do envio: consumir a reserva (ficha ativa, não arquivada, mesmo ciclo) → registrar com a sucessora
 * da reserva → liberar com a sucessora do registro. Libera sempre, inclusive se consumir/registrar falhar.
 * Devolve só a revisão que o banco confirmou como exata; sem ela a intenção da aba termina.
 */
export async function concluirEnvioComReserva<T>(
  c: ConteudoSelo,
  registrar: (revisao: string | null) => Promise<T>,
): Promise<{ dados: T; revisao: string | null }> {
  let ultima: string | null = null;
  try {
    await consumir(c.l, c.r);
    const dados = await registrar(c.v);
    const rf = (dados as { revisao_ficha?: unknown } | null)?.revisao_ficha;
    ultima = c.v ? uuidOu(rf) : null;
    const revisao = await liberar(c.l, c.r, ultima);
    return { dados, revisao: c.v ? revisao : null };
  } catch (e) {
    await liberar(c.l, c.r);
    throw e;
  }
}

/** Identidade opaca do convite público para o selo (hash do token; o token em claro não entra no selo). */
export async function atorDoConvite(token: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`convite:${token}`));
  return `convite:${b64u(new Uint8Array(b))}`;
}

/**
 * Convite público (dois tipos): o preparo já passou por link_validar (ficha aberta). Reserva upload com a
 * revisão interna (não há aba), assina e sela para o token. Sem reserva nada é assinado; falha libera.
 */
export async function assinarEnvioPublico(locacaoId: string, path: string, ator: string) {
  if (fichaDoCaminho(path) !== locacaoId) throw new FronteiraRecusada();
  const r = await reservar(locacaoId, "upload", await revisaoInterna(locacaoId));
  const { data: signed, error } = await (
    await admin()
  ).storage
    .from("locacao-documentos")
    .createSignedUploadUrl(path);
  if (error || !signed?.token) {
    await liberar(locacaoId, r.reserva);
    throw new FronteiraRecusada();
  }
  const selo = await selar({ r: r.reserva, l: locacaoId, u: ator, p: path, f: "upload", v: null });
  return { token: signed.token, selo };
}

/**
 * Convite público (dois tipos): o upload falhou no navegador. Drena a reserva do selo sem registrar nada.
 * O selo precisa ser do mesmo token e do mesmo caminho; não exige convite vigente, porque drenar só
 * retira autorização (nunca emite nem revalida). Selo inválido, de outro token ou vencido falha fechado.
 */
export async function descartarEnvioPublico(token: string, path: string, selo: string) {
  const c = await abrirSelo(selo, await atorDoConvite(token));
  if (c.p !== path || c.f !== "upload" || fichaDoCaminho(c.p) !== c.l)
    throw new FronteiraRecusada();
  await liberar(c.l, c.r);
}

/** Leitura interna: bytes pelo servidor, sem URL assinada reutilizável (inclusive arquivada). */
export async function lerBytes(path: string, bucket = "locacao-documentos") {
  const { data, error } = await (await admin()).storage.from(bucket).download(path);
  if (error || !data) return null;
  return { base64: Buffer.from(await data.arrayBuffer()).toString("base64"), tipo: data.type };
}
