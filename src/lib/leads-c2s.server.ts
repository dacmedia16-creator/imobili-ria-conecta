// Recepção de leads do C2S (Contact2Sale) no ADM. Card t_32f5458d (Denis 24/11/2026, tópico 6238).
// Doc oficial: https://docs-api-leads.c2sapp.com/docs.html (Webhooks: POST /integration/api/subscribe,
// hook_action on_create_lead; o C2S manda "as informações do lead no momento em que ele é criado").
//  - A imobiliária é identificada pelo token da URL (/api/leads/c2s/<token>); o banco guarda só o hash.
//  - O corpo do webhook não tem exemplo na doc. Aceitamos o formato do GET /leads/:id ({data:{id,attributes,messages}})
//    ou o lead direto. Se vier só o id, buscamos o lead completo no C2S (precisa de C2S_API_TOKEN no servidor).
//  - Reenvio do mesmo lead = 2xx sem duplicar; erro nosso = 5xx (para o C2S tentar de novo).
// LGPD: NUNCA registrar em log o corpo, nome, telefone, e-mail, mensagens ou o token. Só o resultado.
import { GRUPO_OLX_TOKEN_RE } from "@/lib/leads";

/** Um lead do C2S com ~15 mensagens tem poucos KB; folga para históricos longos. */
export const C2S_MAX_BYTES = 200_000;
export const C2S_API_BASE = "https://api.contact2sale.com/integration";
export const ENV_C2S_TOKEN = "C2S_API_TOKEN";

export type ResultadoC2s =
  | "ok"
  | "duplicado"
  | "antigo"
  | "sem_contato"
  | "sem_corretor"
  | "atualizado"
  | "repetido"
  | "bolsao"
  | "arquivado"
  | "ganho"
  | "reaberto"
  | "sem_mudanca"
  | "token"
  | "modulo"
  | "invalido";

export const STATUS_C2S: Record<ResultadoC2s, number> = {
  ok: 200,
  duplicado: 200, // reenvio: já temos
  antigo: 200, // criado antes de lead_config.c2s_desde (Denis 24/11: sem estoque antigo)
  sem_contato: 200, // sem telefone nem e-mail: não adianta reenviar
  // corretor do C2S sem cadastro ativo no ADM: não importa (Denis 01/12, t_01675911); 200 para o C2S não reenviar
  sem_corretor: 200,
  // t_0602913e: chave lead_config.c2s_acompanhar ligada + lead já conhecido (on_update_lead / on_close_lead).
  // Todas 200: resposta desconhecida vira 503 e o C2S reenviaria em massa.
  atualizado: 200, // trocou o corretor (o aviso "transferencia" sai pela mesma rota, logo depois)
  repetido: 200, // evento igual ou mais antigo que o último aplicado: nada muda
  bolsao: 200, // seller vazio (bolsão) ou corretor sem cadastro: lead sem dono, só gestor/admin veem
  arquivado: 200,
  ganho: 200,
  reaberto: 200,
  sem_mudanca: 200,
  token: 401,
  modulo: 404,
  invalido: 400,
};

export type RpcC2s = (
  token: string,
  lead: Record<string, unknown>,
) => Promise<{ data: unknown; error: { code?: string } | null }>;

/** Busca o lead completo no C2S pelo id (GET /leads/:id). null = não deu. */
export type BuscarLeadC2s = (id: string) => Promise<Record<string, unknown> | null>;

const resposta = (status: number, r: string) =>
  new Response(JSON.stringify({ r }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** Lê o corpo parando no limite (vale também sem content-length / envio em partes). */
async function lerCorpo(request: Request): Promise<string | null> {
  const cl = Number(request.headers.get("content-length") ?? "0");
  if (cl > C2S_MAX_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > C2S_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  const buf = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    buf.set(p, pos);
    pos += p.byteLength;
  }
  return new TextDecoder().decode(buf);
}

const ehObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** Lead do C2S dentro do corpo: {data:{...}}, {lead:{...}} ou o próprio objeto. */
export function extrairLead(corpo: unknown): Record<string, unknown> | null {
  if (!ehObj(corpo)) return null;
  for (const k of ["data", "lead"]) if (ehObj(corpo[k])) return corpo[k] as Record<string, unknown>;
  return corpo;
}

/** Id do lead (string/number), aceito como o C2S manda (criptografado). */
export function idDoLead(lead: Record<string, unknown>): string | null {
  const v = lead.id ?? lead.lead_id;
  const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  return /^[A-Za-z0-9_-]{1,200}$/.test(s) ? s : null;
}

export async function receberLeadC2s(
  request: Request,
  token: string,
  rpc: RpcC2s,
  buscar?: BuscarLeadC2s,
  /** t_15752e22: escolhe a chave pela imobiliária dona do token, só quando o corpo traz apenas o id. */
  resolverBusca?: () => Promise<BuscarLeadC2s | undefined>,
): Promise<Response> {
  if (request.method !== "POST") return resposta(405, "metodo");
  if (!GRUPO_OLX_TOKEN_RE.test(token)) return resposta(401, "token");
  const texto = await lerCorpo(request).catch(() => null);
  if (texto === null) return resposta(413, "grande");
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return resposta(400, "invalido");
  }
  let lead = extrairLead(corpo);
  if (!lead) return resposta(400, "invalido");
  // Só o id (sem atributos): busca o lead completo no C2S.
  if (!ehObj(lead.attributes)) {
    const id = idDoLead(lead);
    const busca =
      buscar ?? (id && resolverBusca ? await resolverBusca().catch(() => undefined) : undefined);
    if (!id || !busca) return resposta(400, "invalido");
    const completo = await busca(id).catch(() => null);
    const l = extrairLead(completo);
    if (!l || !ehObj(l.attributes)) {
      console.error("leads c2s: lead não encontrado no C2S");
      return resposta(503, "erro");
    }
    // Marca para o banco: só a imobiliária dona da conta C2S do servidor aceita (lead_config.c2s_busca_api).
    lead = { ...l, _via_api: true };
  }
  let data: unknown;
  try {
    const r = await rpc(token, lead);
    if (r.error) {
      console.error("leads c2s: falha no banco", r.error.code ?? "sem_codigo");
      return resposta(503, "erro");
    }
    data = r.data;
  } catch {
    console.error("leads c2s: falha inesperada");
    return resposta(503, "erro");
  }
  const r = (data as { r?: string } | null)?.r as ResultadoC2s | undefined;
  const status = r ? STATUS_C2S[r] : undefined;
  if (!status) {
    console.error("leads c2s: resposta inesperada do banco");
    return resposta(503, "erro");
  }
  return resposta(status, r as string);
}

/** GET /leads/:id no C2S com o token do servidor. Sem token = não busca. */
export function buscarLeadC2sReal(
  env: Record<string, string | undefined>,
  fetchFn: typeof fetch = fetch,
): BuscarLeadC2s | undefined {
  const tok = env[ENV_C2S_TOKEN]?.trim();
  if (!tok) return undefined;
  return async (id) => {
    const r = await fetchFn(`${C2S_API_BASE}/leads/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${tok}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  };
}

/** RPC real (service_role). Só o servidor importa este arquivo. */
export async function rpcC2sReal(): Promise<RpcC2s> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
  };
  return async (token, lead) => await db.rpc("lead_c2s_receber", { _token: token, _lead: lead });
}
