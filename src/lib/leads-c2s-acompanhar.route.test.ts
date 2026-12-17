/**
 * t_0602913e (F1 C2S acompanhar): ROTA REAL /api/leads/c2s/$token (modelo-rota-real.test.ts do kit da fábrica).
 *  - handler POST/GET do arquivo real da rota, receberLeadC2s real, supabase-js REAL (supabaseAdmin) e
 *    enviarAvisosCorretor real; só o `fetch` é falso (banco PostgREST e ZionTalk) e registra cada chamada.
 *  - Matriz: cada resposta nova da RPC lead_c2s_receber vira 200 (resposta desconhecida = 503 = reenvio em massa).
 *  - "atualizado" (troca de dono): o aviso "transferencia" enfileirado pelo banco sai pela MESMA rota, logo depois.
 *  - Negativos: token inválido / desconhecido / erro do banco / resposta desconhecida não disparam aviso.
 *  - LGPD: nenhum log com nome, telefone, e-mail, mensagem ou token.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
const ZION = "https://app.ziontalk.com/api/send_message/";
type Chamada = { url: string; corpo: unknown };
let chamadas: Chamada[] = [];
let zion = 0;
let respostaRpc: () => { status: number; body: unknown } = () => ({
  status: 200,
  body: { r: "ok" },
});
let avisosNaFila: Array<{ aviso_id: string; telefone: string; texto: string }> = [];

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith(ZION)) {
    zion++;
    return new Response("ok", { status: 201 }); // a ZionTalk responde 201 quando aceita a mensagem
  }
  if (!url.startsWith(URL_SB)) throw new Error(`rede fora do teste: ${url}`);
  const corpoTxt = init?.body ? String(init.body) : null;
  const caminho = url.slice(URL_SB.length);
  chamadas.push({ url: caminho, corpo: corpoTxt ? JSON.parse(corpoTxt) : null });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (caminho.startsWith("/rest/v1/rpc/lead_c2s_receber")) {
    const r = respostaRpc();
    return json(r.status, r.body);
  }
  if (caminho.startsWith("/rest/v1/rpc/lead_avisos_corretor_reservar")) {
    const fila = avisosNaFila;
    avisosNaFila = [];
    return json(200, fila);
  }
  if (caminho.startsWith("/rest/v1/rpc/lead_avisos_corretor_resultado")) return json(200, null);
  return json(404, {});
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

const ENV_ANTES = { ...process.env };
process.env.SUPABASE_URL = URL_SB;
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_teste_ficticio";
process.env.LEADS_IA_ENVIO_REAL = "on";
process.env.ZIONTALK_LEADS_IA_API_KEY = "chave-ficticia-zion";
delete process.env.C2S_API_TOKEN;
afterAll(() => {
  process.env = ENV_ANTES;
});

// Rota REAL (depois do stub de fetch e do ambiente).
const { Route } = await import("@/routes/api/leads/c2s.$token");
type Handler = (ctx: { request: Request; params: { token: string } }) => Promise<Response>;
const handlers = (Route.options as unknown as { server: { handlers: Record<string, Handler> } })
  .server.handlers;

const TOKEN = "T".repeat(43);
const NOME = "Cliente Ficticio Acompanhar";
const FONE = "5515999990123";
const MAIL = "cliente.ficticio@example.com";
const LEAD = {
  data: {
    id: "c2s-acomp-1",
    attributes: {
      created_at: "2026-12-16T10:00:00-03:00",
      updated_at: "2026-12-16T11:00:00-03:00",
      customer: { name: NOME, phone: FONE, email: MAIL },
      seller: { id: "s1", email: "corretor.novo@example.com", name: "Corretor Novo" },
      lead_status: { id: 1, alias: "under_negotiation", name: "Em negociação" },
      archive_details: { archived: false, archive_notes: "nota privada do cliente" },
      done_details: { done: false },
    },
    messages: [{ sender_type: "Customer", body: "mensagem privada do cliente" }],
  },
};
const post = (token = TOKEN) => {
  const request = new Request(`https://app/api/leads/c2s/${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(LEAD),
  });
  return handlers.POST({ request, params: { token } });
};

let logs: string[] = [];
beforeEach(() => {
  chamadas = [];
  zion = 0;
  avisosNaFila = [];
  logs = [];
  for (const m of ["log", "error", "warn", "info"] as const)
    vi.spyOn(console, m).mockImplementation(
      (...a: unknown[]) => void logs.push(a.map(String).join(" ")),
    );
});

// ---------------------------------------------------------------- matriz de respostas
const NOVAS = ["atualizado", "repetido", "bolsao", "arquivado", "ganho", "reaberto", "sem_mudanca"];
const LEGADO_200 = ["ok", "duplicado", "antigo", "sem_contato", "sem_corretor"];
const NEGATIVOS: Array<[string, () => { status: number; body: unknown }, number]> = [
  ["banco responde token desconhecido", () => ({ status: 200, body: { r: "token" } }), 401],
  ["banco responde módulo desligado", () => ({ status: 200, body: { r: "modulo" } }), 404],
  ["banco responde inválido", () => ({ status: 200, body: { r: "invalido" } }), 400],
  [
    "erro do banco",
    () => ({ status: 500, body: { code: "XX000", message: "falha simulada" } }),
    503,
  ],
  ["resposta desconhecida", () => ({ status: 200, body: { r: "inventada" } }), 503],
];
const TOTAL_ESPERADO = NOVAS.length + LEGADO_200.length + NEGATIVOS.length + 5;
let executados = 0;

describe("rota real /api/leads/c2s/$token — respostas novas do acompanhar", () => {
  for (const r of NOVAS) {
    it(`banco "${r}" → 200, RPC chamada 1 vez com o token, rota tenta os avisos`, async () => {
      executados++;
      respostaRpc = () => ({ status: 200, body: { r } });
      const res = await post();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ r });
      const rpc = chamadas.filter((c) => c.url.startsWith("/rest/v1/rpc/lead_c2s_receber"));
      expect(rpc).toHaveLength(1);
      expect((rpc[0].corpo as { _token: string })._token).toBe(TOKEN);
      expect(
        chamadas.some((c) => c.url.startsWith("/rest/v1/rpc/lead_avisos_corretor_reservar")),
      ).toBe(true);
    });
  }

  for (const r of LEGADO_200) {
    it(`legado "${r}" continua 200 (chave desligada = comportamento de hoje)`, async () => {
      executados++;
      respostaRpc = () => ({ status: 200, body: { r } });
      expect((await post()).status).toBe(200);
    });
  }

  for (const [nome, resp, status] of NEGATIVOS) {
    it(`NEGA: ${nome} → ${status}, sem reservar nem enviar aviso`, async () => {
      executados++;
      respostaRpc = resp;
      avisosNaFila = [{ aviso_id: "a-neg", telefone: "15999990000", texto: "x" }];
      expect((await post()).status).toBe(status);
      expect(
        chamadas.some((c) => c.url.startsWith("/rest/v1/rpc/lead_avisos_corretor_reservar")),
      ).toBe(false);
      expect(zion).toBe(0);
    });
  }

  it("atualizado (troca de dono): o aviso 'transferencia' da fila sai pela rota e o resultado é gravado", async () => {
    executados++;
    respostaRpc = () => ({ status: 200, body: { r: "atualizado" } });
    avisosNaFila = [
      { aviso_id: "aviso-transf-1", telefone: "15999990000", texto: "Lead transferido" },
    ];
    const res = await post();
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(zion).toBe(1));
    await vi.waitFor(() =>
      expect(
        chamadas.find((c) => c.url.startsWith("/rest/v1/rpc/lead_avisos_corretor_resultado"))
          ?.corpo,
      ).toEqual({ _aviso: "aviso-transf-1", _ok: true }),
    );
  });

  it("bolsão: nada na fila = nenhum WhatsApp sai", async () => {
    executados++;
    respostaRpc = () => ({ status: 200, body: { r: "bolsao" } });
    expect((await post()).status).toBe(200);
    expect(zion).toBe(0);
  });

  it("NEGA: token fora do formato → 401 sem chamar o banco", async () => {
    executados++;
    expect((await post("curto")).status).toBe(401);
    expect(chamadas).toHaveLength(0);
    expect(zion).toBe(0);
  });

  it("GET → 405 sem banco", async () => {
    executados++;
    const r = await handlers.GET({
      request: new Request(`https://app/api/leads/c2s/${TOKEN}`),
      params: { token: TOKEN },
    });
    expect(r.status).toBe(405);
    expect(chamadas).toHaveLength(0);
  });

  it("LGPD: nenhum log com nome, telefone, e-mail, mensagem, nota de arquivo ou token", async () => {
    executados++;
    for (const r of ["atualizado", "inventada"]) {
      respostaRpc = () => ({ status: r === "inventada" ? 500 : 200, body: { r } });
      await post();
    }
    const tudo = logs.join("\n");
    for (const s of [NOME, FONE, MAIL, "mensagem privada", "nota privada", TOKEN])
      expect(tudo).not.toContain(s);
  });

  it("rodou exatamente o total esperado", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO + 1);
  });
});
