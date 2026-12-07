// Recepção de leads da Cliquei Mudei (plataforma Leads4Sales) — t_9da5244f, SPEC t_44f532fc.
// Manual "Leads4Sales — Integração de Leads JSON":
//  - POST JSON, 1 lead por requisição. 2xx = recebido; 3xx/4xx/5xx = falha (3 retentativas, guarda até 14 dias).
//  - O corpo da resposta é ignorado pela Cliquei Mudei: só o código HTTP vale.
//  - A imobiliária é identificada SÓ pelo token da URL (o banco guarda o hash em lead_origens). O manual não define
//    cabeçalho de autenticação: nenhum cabeçalho de credencial que chegue é lido, guardado, repassado ao banco nem
//    registrado em log (D2). Só o cf-connecting-ip é lido, para o limite de falhas de token por IP.
// LGPD: NUNCA registrar em log o corpo, nome, telefone, e-mail, mensagem, cabeçalhos ou o token. Só o resultado.
import {
  bloqueadoPorFalhas,
  GRUPO_OLX_MAX_BYTES,
  registrarFalhaToken,
  type RpcReceber,
} from "@/lib/leads-grupo-olx.server";
import { GRUPO_OLX_TOKEN_RE } from "@/lib/leads";

/** Mesmo limite do Grupo ZAP/Chaves (20 000 bytes; um lead da Leads4Sales tem menos de 2 KB). */
export const CLIQUEIMUDEI_MAX_BYTES = GRUPO_OLX_MAX_BYTES;

export type ResultadoCliqueiMudei =
  "ok" | "duplicado" | "juntado" | "sem_contato" | "token" | "modulo" | "invalido" | "limite";

/** Código HTTP de cada resultado do banco (2xx = a Cliquei Mudei não reenvia). */
export const STATUS_CLIQUEIMUDEI: Record<ResultadoCliqueiMudei, number> = {
  ok: 200,
  duplicado: 200, // reenvio do mesmo originLeadId: já temos, confirma para parar de tentar
  juntado: 200, // mesmo telefone com lead aberto na janela (24 h): juntado, sem lead novo
  sem_contato: 200, // sem telefone nem e-mail válidos: reenviar não adianta
  token: 401,
  modulo: 404,
  invalido: 400, // corpo não é objeto ou sem originLeadId
  limite: 429, // 600 leads/h da origem
};

const resposta = (status: number, r: string) =>
  new Response(JSON.stringify({ r }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function lerCorpo(request: Request): Promise<string | null> {
  const cl = Number(request.headers.get("content-length") ?? "0");
  if (cl > CLIQUEIMUDEI_MAX_BYTES) return null;
  const buf = await request.arrayBuffer();
  if (buf.byteLength > CLIQUEIMUDEI_MAX_BYTES) return null;
  return new TextDecoder().decode(buf);
}

/** Trata o POST da Cliquei Mudei. Não registra dados do cliente nem cabeçalhos em lugar nenhum fora do banco. */
export async function receberLeadCliqueiMudei(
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
      console.error("leads cliqueimudei: falha no banco", r.error.code ?? "sem_codigo");
      return resposta(503, "erro");
    }
    data = r.data;
  } catch {
    console.error("leads cliqueimudei: falha inesperada");
    return resposta(503, "erro");
  }
  const r = (data as { r?: string } | null)?.r as ResultadoCliqueiMudei | undefined;
  const status = r && Object.hasOwn(STATUS_CLIQUEIMUDEI, r) ? STATUS_CLIQUEIMUDEI[r] : undefined;
  if (!status) {
    console.error("leads cliqueimudei: resposta inesperada do banco");
    return resposta(503, "erro");
  }
  if (r === "token") registrarFalhaToken(ip);
  return resposta(status, r as string);
}

/** RPC real (service_role). Só o servidor importa este arquivo. */
export async function rpcCliqueiMudeiReal(): Promise<RpcReceber> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
  };
  return async (token, lead) =>
    await db.rpc("lead_cliqueimudei_receber", { _token: token, _lead: lead });
}
