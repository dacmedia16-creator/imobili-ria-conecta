// V9 executável (t_9da5244f, devolução do revisor): chama o handler POST/GET REAL da rota
// /api/leads/cliqueimudei/$token com o RPC do banco e a 1ª mensagem automática simulados.
// Prova: 200 -> dispararPrimeiraAuto chamada 1 vez; 401/503 (e demais não-200) -> nenhuma chamada; GET -> 405 sem efeito.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  rpcReal: vi.fn(),
  disparar: vi.fn(),
}));

vi.mock("@/lib/leads-cliqueimudei.server", async (orig) => ({
  ...(await orig<typeof import("./leads-cliqueimudei.server")>()),
  rpcCliqueiMudeiReal: m.rpcReal,
}));
vi.mock("@/lib/leads-ia-retorno.server", () => ({ dispararPrimeiraAuto: m.disparar }));

import { _zerarFalhasToken } from "./leads-grupo-olx.server";
import { Route } from "@/routes/api/leads/cliqueimudei.$token";

const TOKEN = "M".repeat(43);
const LEAD = {
  leadOrigin: "Leads4Sales",
  originLeadId: "L4S-100234",
  name: "Cliente Ficticio Silva",
  ddd: "15",
  phone: "988776655",
};

type Handler = (ctx: { request: Request; params: { token: string } }) => Promise<Response>;
const handlers = (Route.options as unknown as { server: { handlers: Record<string, Handler> } })
  .server.handlers;

const req = (method: string, token = TOKEN) =>
  new Request(`https://app/api/leads/cliqueimudei/${token}`, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(LEAD) : undefined,
  });
const chamarPost = (token = TOKEN) => {
  const request = req("POST", token);
  return { request, res: handlers.POST({ request, params: { token } }) };
};

beforeEach(() => {
  _zerarFalhasToken();
  m.rpc.mockReset();
  m.rpcReal.mockReset().mockResolvedValue(m.rpc);
  m.disparar.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("V9 rota /api/leads/cliqueimudei/$token (handler executado)", () => {
  it("expõe só POST e GET", () => {
    expect(Object.keys(handlers).sort()).toEqual(["GET", "POST"]);
  });

  it("200 (ok): grava pelo RPC e dispara a 1ª mensagem automática 1 vez com o mesmo request", async () => {
    m.rpc.mockResolvedValue({ data: { r: "ok" }, error: null });
    const { request, res } = chamarPost();
    const r = await res;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ r: "ok" });
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith(TOKEN, LEAD);
    expect(m.disparar).toHaveBeenCalledTimes(1);
    expect(m.disparar).toHaveBeenCalledWith(request);
  });

  it("200 com falha no disparo: a resposta continua 200 (a Cliquei Mudei não reenvia)", async () => {
    m.rpc.mockResolvedValue({ data: { r: "ok" }, error: null });
    m.disparar.mockRejectedValue(new Error("fila"));
    expect((await chamarPost().res).status).toBe(200);
    expect(m.disparar).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["token", 401],
    ["invalido", 400],
    ["modulo", 404],
    ["limite", 429],
  ])("banco %s -> %i, sem disparo", async (r, status) => {
    m.rpc.mockResolvedValue({ data: { r }, error: null });
    expect((await chamarPost().res).status).toBe(status);
    expect(m.disparar).not.toHaveBeenCalled();
  });

  it("401 por token mal formado: nem RPC nem disparo", async () => {
    expect((await chamarPost("curto").res).status).toBe(401);
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.disparar).not.toHaveBeenCalled();
  });

  it("503 (erro do banco ou exceção): sem disparo", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    expect((await chamarPost().res).status).toBe(503);
    m.rpc.mockRejectedValueOnce(new Error("rede"));
    expect((await chamarPost().res).status).toBe(503);
    expect(m.disparar).not.toHaveBeenCalled();
  });

  it("GET: 405 com allow POST, sem banco e sem disparo", async () => {
    const r = await handlers.GET({ request: req("GET"), params: { token: TOKEN } });
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("POST");
    expect(m.rpcReal).not.toHaveBeenCalled();
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.disparar).not.toHaveBeenCalled();
  });
});
