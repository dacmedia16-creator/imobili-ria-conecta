// Recepção de leads do Chaves na Mão (t_11a77c19, PR2a da SPEC t_96df44f9).
// Doc oficial: https://chavesnamao.github.io/lead-documentation/ (introdução, autenticação e webhook de imóveis).
//  - POST JSON, 1 lead por requisição, User-Agent "chavesnamao-leads-api", Authorization "Basic base64(email:token)".
//  - Resposta: 2xx = recebido; 4xx/5xx = erro e o portal tenta reenviar. Por isso: reenvio do mesmo lead = 2xx sem
//    duplicar; erro nosso = 5xx (o portal reenvia); veículos (outro segmento) = 200 "ignorado".
//  - A imobiliária é identificada pelo token da URL (o banco guarda só o hash em lead_origens). O Basic que o portal
//    manda é o e-mail/token da CONTA do cliente no portal: não temos o que comparar, então ele NÃO é lido, guardado,
//    repassado ao banco nem registrado em log.
// LGPD: NUNCA registrar em log o corpo, nome, telefone, e-mail, mensagem, o Authorization ou o token. Só o resultado.
import {
  bloqueadoPorFalhas,
  GRUPO_OLX_MAX_BYTES,
  registrarFalhaToken,
  type RpcReceber,
} from "@/lib/leads-grupo-olx.server";
import { GRUPO_OLX_TOKEN_RE } from "@/lib/leads";

/** Mesmo limite do Grupo ZAP (um lead do Chaves tem menos de 2 KB). */
export const CHAVESNAMAO_MAX_BYTES = GRUPO_OLX_MAX_BYTES;

export type ResultadoChaves =
  | "ok"
  | "duplicado"
  | "juntado"
  | "sem_contato"
  | "ignorado"
  | "token"
  | "modulo"
  | "invalido"
  | "limite";

/** Código HTTP de cada resultado do banco (2xx = o portal não reenvia). */
export const STATUS_CHAVES: Record<ResultadoChaves, number> = {
  ok: 200,
  duplicado: 200, // reenvio do portal: já temos, confirma para ele parar de tentar
  juntado: 200, // mesmo cliente (mesmo telefone) com lead aberto em 24 h: juntado, sem lead novo
  sem_contato: 200, // sem telefone nem e-mail válidos: não adianta reenviar
  ignorado: 200, // segmento de veículos (não é imóvel): confirma sem criar lead
  token: 401,
  modulo: 404,
  invalido: 400,
  limite: 429,
};

const resposta = (status: number, r: string) =>
  new Response(JSON.stringify({ r }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function lerCorpo(request: Request): Promise<string | null> {
  const cl = Number(request.headers.get("content-length") ?? "0");
  if (cl > CHAVESNAMAO_MAX_BYTES) return null;
  const buf = await request.arrayBuffer();
  if (buf.byteLength > CHAVESNAMAO_MAX_BYTES) return null;
  return new TextDecoder().decode(buf);
}

/** Trata o POST do Chaves na Mão. Não registra dados do cliente nem credenciais em lugar nenhum fora do banco. */
export async function receberLeadChavesNaMao(
  request: Request,
  token: string,
  rpc: RpcReceber,
): Promise<Response> {
  if (request.method !== "POST") return resposta(405, "metodo");
  const ip = request.headers.get("cf-connecting-ip");
  if (bloqueadoPorFalhas(ip)) return resposta(429, "limite");
  if (!GRUPO_OLX_TOKEN_RE.test(token)) {
    registrarFalhaToken(ip);
    return resposta(401, "token");
  }
  const texto = await lerCorpo(request).catch(() => null);
  if (texto === null) return resposta(413, "grande");
  let lead: unknown;
  try {
    lead = JSON.parse(texto);
  } catch {
    return resposta(400, "invalido");
  }
  if (!lead || typeof lead !== "object" || Array.isArray(lead)) return resposta(400, "invalido");

  let data: unknown;
  try {
    const r = await rpc(token, lead as Record<string, unknown>);
    if (r.error) {
      // Só o código do erro (nunca a mensagem, que pode citar valores).
      console.error("leads chavesnamao: falha no banco", r.error.code ?? "sem_codigo");
      return resposta(503, "erro");
    }
    data = r.data;
  } catch {
    console.error("leads chavesnamao: falha inesperada");
    return resposta(503, "erro");
  }
  const r = (data as { r?: string } | null)?.r as ResultadoChaves | undefined;
  const status = r && Object.hasOwn(STATUS_CHAVES, r) ? STATUS_CHAVES[r] : undefined;
  if (!status) {
    console.error("leads chavesnamao: resposta inesperada do banco");
    return resposta(503, "erro");
  }
  if (r === "token") registrarFalhaToken(ip);
  return resposta(status, r as string);
}

/** RPC real (service_role). Só o servidor importa este arquivo. */
export async function rpcChavesReal(): Promise<RpcReceber> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
  };
  return async (token, lead) =>
    await db.rpc("lead_chavesnamao_receber", { _token: token, _lead: lead });
}
