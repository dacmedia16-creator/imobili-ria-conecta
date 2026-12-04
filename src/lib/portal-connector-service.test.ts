// Testes da janela segura "Conecte seus portais" (services/portal-connector), sem navegador real nem banco.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { metricPayload } from "../../services/portal-connector/metrics.mjs";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { createConnector } from "../../services/portal-connector/connector.mjs";

const ORIGIN = "https://janela.example.test";
const APP = "https://adm.example.test";
const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const TOKEN = "a".repeat(64);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("metricPayload: só os números por anúncio", () => {
  it("descarta identificador interno, detalhe de contato e qualquer outro campo", () => {
    const out = metricPayload({
      online: 1,
      items: [
        {
          code: "123",
          views: 5,
          contacts: 2,
          impressions: 40,
          from: "2026-11-01",
          to: "2026-11-30",
          external_id: "abc",
          contacts_detail: { phone: 1 },
          cookie: "nunca",
        },
      ],
    });
    expect(out).toEqual({
      items: [
        {
          code: "123",
          views: 5,
          contacts: 2,
          impressions: 40,
          from: "2026-11-01",
          to: "2026-11-30",
        },
      ],
      total: 1,
    });
  });
  it("coleta parcial, negativa, duplicada ou vazia nunca é gravada", () => {
    for (const row of [
      { code: "1", views: 0, contacts: null },
      { code: "1", views: 3, contacts: 2, error: "timeout" },
      { code: "1", views: -1, contacts: 2 },
      { code: "1", views: 1, contacts: 2, impressions: -3 },
      { code: "", views: 1, contacts: 1 },
    ])
      expect(() => metricPayload({ items: [row] })).toThrow();
    expect(() => metricPayload({ items: [] })).toThrow();
    expect(() =>
      metricPayload({
        items: [
          { code: "a", views: 1, contacts: 2 },
          { code: "a", views: 2, contacts: 3 },
        ],
      }),
    ).toThrow();
  });
});

type Fakes = ReturnType<typeof fakes>;
function fakes(opts: { collectResult?: unknown; collectDelay?: number } = {}) {
  const calls: string[] = [];
  const state = { ticket: "issued" as string, ingested: null as unknown, finished: [] as string[] };
  const vnc = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": req.url?.endsWith(".css") ? "text/css" : "text/html" });
    res.end("vnc");
  });
  const docker = {
    start: vi.fn(async () => {
      await new Promise<void>((r) => vnc.listen(0, "127.0.0.1", () => r()));
      return { name: "max-portal-x", port: (vnc.address() as AddressInfo).port };
    }),
    collect: vi.fn(async () => {
      await sleep(opts.collectDelay ?? 5);
      if (opts.collectResult instanceof Error) throw opts.collectResult;
      return (
        opts.collectResult ?? {
          online: 2,
          items: [
            { code: "A1", views: 9, contacts: 1, external_id: "x" },
            { code: "B2", views: 4, contacts: 0 },
          ],
        }
      );
    }),
    stop: vi.fn(async () => {
      calls.push("stop");
      vnc.close();
    }),
  };
  const db = {
    claim: vi.fn(async (token: string, jwt: string) => {
      if (token !== TOKEN || jwt !== "jwt-admin" || state.ticket !== "issued")
        throw new Error("403");
      state.ticket = "claimed";
      return { id: "t1", organization_id: ORG, portal: "zap" };
    }),
    finish: vi.fn(async (_id: string, status: string) => {
      state.finished.push(status);
      state.ticket = status;
    }),
    ingest: vi.fn(async (_id: string, _w: string, items: unknown[]) => {
      if (state.ticket !== "collecting") throw new Error("revogado");
      state.ingested = items;
      state.ticket = "done";
      return { ok: items.length, error: 0 };
    }),
    ticketStatus: vi.fn(async () => state.ticket),
  };
  return { docker, db, state, calls };
}

let running: http.Server | null = null;
afterEach(() => {
  running?.close();
  running = null;
});
async function boot(f: Fakes, extra: Record<string, unknown> = {}) {
  const { server } = createConnector(
    { origin: ORIGIN, appOrigin: APP, allowedOrgs: [ORG], pollMs: 20, ...extra },
    { docker: f.docker, db: f.db },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  running = server;
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const openForm = (base: string, origin = APP, token = TOKEN) =>
  fetch(`${base}/open`, {
    method: "POST",
    redirect: "manual",
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ticket: token, jwt: "jwt-admin" }),
  });
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
async function waitFor(fn: () => Promise<boolean> | boolean, ms = 2000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) if (await fn()) return true;
  return false;
}

describe("janela segura: abrir", () => {
  it("só aceita o formulário vindo do ADM MAX, com ticket de uso único", async () => {
    const f = fakes();
    const base = await boot(f);
    expect((await openForm(base, "https://evil.test")).status).toBe(403);
    expect(f.db.claim).not.toHaveBeenCalled();
    const ok = await openForm(base);
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/session");
    expect(ok.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax/); // Lax: chega após o redirecionamento vindo do ADM MAX
    // o mesmo ticket não abre outra janela
    expect((await openForm(base)).status).toBe(403);
    expect(f.docker.start).toHaveBeenCalledTimes(1);
  });

  it("página não tem campo de senha próprio e bloqueia moldura/formulários externos", async () => {
    const f = fakes();
    const base = await boot(f);
    const cookie = cookieOf(await openForm(base));
    const page = await fetch(`${base}/session`, { headers: { cookie } });
    const html = await page.text();
    expect(html).toContain("Conectar Zap / Canal Pro");
    expect(html).not.toMatch(/type=["']?password/i);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    // sem cookie de sessão nada é servido
    expect((await fetch(`${base}/session`)).status).toBe(403);
    expect((await fetch(`${base}/vnc.html`)).status).toBe(403);
    const vnc = await fetch(`${base}/vnc.html`, { headers: { cookie } });
    expect(vnc.status).toBe(200);
    expect(vnc.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect((await fetch(`${base}/app/../../etc/passwd`, { headers: { cookie } })).status).toBe(404);
  });

  it("imobiliária fora do piloto e portal desligado não abrem navegador", async () => {
    const f = fakes();
    f.db.claim.mockResolvedValueOnce({ id: "t2", organization_id: OTHER, portal: "zap" });
    const base = await boot(f);
    expect((await openForm(base)).status).toBe(403);
    f.db.claim.mockResolvedValueOnce({ id: "t3", organization_id: ORG, portal: "chavesnamao" });
    running?.close();
    const base2 = await boot(f, { disabledPortals: { chavesnamao: "indisponível" } });
    expect((await openForm(base2)).status).toBe(503);
    expect(f.docker.start).not.toHaveBeenCalled();
    expect(f.state.finished).toEqual(["failed", "failed"]);
  });

  it("uma janela por imobiliária: a segunda é recusada sem gastar navegador", async () => {
    const f = fakes();
    const base = await boot(f);
    expect((await openForm(base)).status).toBe(303);
    f.db.claim.mockResolvedValueOnce({ id: "t9", organization_id: ORG, portal: "imovelweb" });
    expect((await openForm(base)).status).toBe(409);
    expect(f.docker.start).toHaveBeenCalledTimes(1);
  });

  it("teto de janelas simultâneas no servidor (memória)", async () => {
    const f = fakes();
    const base = await boot(f, { maxWindows: 1, allowedOrgs: [ORG, OTHER] });
    expect((await openForm(base)).status).toBe(303);
    f.db.claim.mockResolvedValueOnce({ id: "t7", organization_id: OTHER, portal: "zap" });
    expect((await openForm(base)).status).toBe(503);
    expect(f.docker.start).toHaveBeenCalledTimes(1);
  });

  it("falha da tela remota não derruba o serviço (revisão: rejeição sem tratamento)", async () => {
    const f = fakes();
    const base = await boot(f);
    const cookie = cookieOf(await openForm(base));
    // derruba o noVNC falso: o proxy de arquivos passa a receber conexão recusada
    await f.docker.stop();
    const r = await fetch(`${base}/vnc.html`, { headers: { cookie } });
    expect(r.status).toBe(403);
    // o serviço continua de pé
    const st = await fetch(`${base}/status`, { headers: { cookie } });
    expect(st.status).toBe(200);
  });
});

describe("janela segura: ler na hora", () => {
  it("após o login lê, grava só os números e fecha o navegador: 'Pronto, X anúncios'", async () => {
    const f = fakes();
    const log = vi.spyOn(console, "log");
    const base = await boot(f);
    const cookie = cookieOf(await openForm(base));
    expect((await fetch(`${base}/collect`, { method: "POST", headers: { cookie } })).status).toBe(
      403,
    ); // sem origem
    const r = await fetch(`${base}/collect`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN },
    });
    expect(r.status).toBe(202);
    expect(
      await waitFor(
        async () =>
          (await (await fetch(`${base}/status`, { headers: { cookie } })).json()).state === "done",
      ),
    ).toBe(true);
    const st = await (await fetch(`${base}/status`, { headers: { cookie } })).json();
    expect(st).toEqual({ state: "done", updated: 2 });
    expect(f.state.ingested).toEqual([
      { code: "A1", views: 9, contacts: 1 },
      { code: "B2", views: 4, contacts: 0 },
    ]);
    expect(f.docker.stop).toHaveBeenCalled();
    // a tela remota não volta depois da leitura
    expect((await fetch(`${base}/vnc.html`, { headers: { cookie } })).status).toBe(404);
    // nada de ticket/JWT no log
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/a{64}|jwt-admin/);
    log.mockRestore();
  });

  it("coleta incompleta não grava nada e avisa que os números anteriores ficaram", async () => {
    const f = fakes({ collectResult: { items: [{ code: "A1", views: 1, contacts: null }] } });
    const base = await boot(f);
    const cookie = cookieOf(await openForm(base));
    await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
    expect(
      await waitFor(
        async () =>
          (await (await fetch(`${base}/status`, { headers: { cookie } })).json()).state ===
          "failed",
      ),
    ).toBe(true);
    expect(f.db.ingest).not.toHaveBeenCalled();
    expect(f.state.finished).toContain("failed");
    expect(f.docker.stop).toHaveBeenCalled();
  });

  it("revogar pelo ADM MAX fecha a janela durante o login", async () => {
    const f = fakes();
    const base = await boot(f);
    const cookie = cookieOf(await openForm(base));
    f.state.ticket = "revoked";
    expect(await waitFor(() => f.docker.stop.mock.calls.length > 0)).toBe(true);
    const st = await (await fetch(`${base}/status`, { headers: { cookie } })).json();
    expect(st.state).toBe("revoked");
    expect(
      (await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } }))
        .status,
    ).toBe(403);
  });

  it("revogar durante a leitura impede a gravação", async () => {
    const f = fakes({ collectDelay: 150 });
    const base = await boot(f);
    const cookie = cookieOf(await openForm(base));
    await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
    await sleep(40);
    f.state.ticket = "revoked";
    expect(
      await waitFor(
        async () =>
          (await (await fetch(`${base}/status`, { headers: { cookie } })).json()).state ===
          "revoked",
      ),
    ).toBe(true);
    await sleep(200);
    expect(f.state.ingested).toBeNull();
  });

  it("login sem concluir no prazo encerra a janela sozinho", async () => {
    const f = fakes();
    const base = await boot(f, { loginTimeoutMs: 50 });
    await openForm(base);
    expect(await waitFor(() => f.docker.stop.mock.calls.length > 0)).toBe(true);
    expect(f.state.finished).toContain("failed");
  });
});
