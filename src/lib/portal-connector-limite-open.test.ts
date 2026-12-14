// Limite de requisições em /open (t_5fae315f, achado A4): por IP antes de chamar o banco e por imobiliária depois do
// ticket validado. Sem navegador real nem banco.
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { createConnector } from "../../services/portal-connector/connector.mjs";

const ORIGIN = "https://janela.example.test";
const APP = "https://adm.example.test";
const ORG = "00000000-0000-4000-8000-000000000001";
const TOKEN = "a".repeat(64);

let running: { close: () => void } | null = null;
afterEach(() => {
  running?.close();
  running = null;
});

async function boot(extra: Record<string, unknown> = {}, claimOk = false) {
  let t = 1_000_000;
  const db = {
    claim: vi.fn(async () => {
      if (!claimOk) throw new Error("403");
      return { id: `t${db.claim.mock.calls.length}`, organization_id: ORG, portal: "zap" };
    }),
    finish: vi.fn(async () => null),
    ingest: vi.fn(),
    ticketStatus: vi.fn(async () => "claimed"),
  };
  const docker = {
    start: vi.fn(async () => {
      throw new Error("sem docker no teste");
    }),
    collect: vi.fn(),
    stop: vi.fn(async () => null),
  };
  const clock = { advance: (ms: number) => (t += ms) };
  const { server } = createConnector(
    { origin: ORIGIN, appOrigin: APP, allowedOrgs: ["*"], pollMs: 20, ...extra },
    { docker, db, now: () => t, log: () => {} },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  running = server;
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, db, docker, clock };
}
const open = (base: string, ip = "203.0.113.7") =>
  fetch(`${base}/open`, {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: APP,
      "content-type": "application/x-www-form-urlencoded",
      "cf-connecting-ip": ip,
    },
    body: new URLSearchParams({ ticket: TOKEN, jwt: "jwt" }),
  });

describe("/open: limite por IP (antes do banco)", () => {
  it("passa do limite = 429 e o banco NÃO é chamado; outro IP segue normal; zera depois da janela", async () => {
    const { base, db, clock } = await boot({ openPerIp: 3, openPerOrg: 100 });
    for (let i = 0; i < 3; i++) expect((await open(base)).status).toBe(403); // ticket falso: banco recusa
    expect(db.claim).toHaveBeenCalledTimes(3);
    const r = await open(base);
    expect(r.status).toBe(429);
    expect(await r.text()).toContain("Muitas tentativas");
    expect(db.claim).toHaveBeenCalledTimes(3);
    expect((await open(base, "198.51.100.9")).status).toBe(403);
    expect(db.claim).toHaveBeenCalledTimes(4);
    clock.advance(10 * 60_000 + 1);
    expect((await open(base)).status).toBe(403);
    expect(db.claim).toHaveBeenCalledTimes(5);
  });

  it("valor inválido no CF-Connecting-IP não vira chave livre (cai no IP da conexão)", async () => {
    const { base, db } = await boot({ openPerIp: 2, openPerOrg: 100 });
    expect((await open(base, "x' OR 1=1")).status).toBe(403);
    expect((await open(base, "outra coisa")).status).toBe(403);
    expect((await open(base, "mais uma")).status).toBe(429);
    expect(db.claim).toHaveBeenCalledTimes(2);
  });
});

describe("/open: limite por imobiliária (depois do ticket validado)", () => {
  it("a mesma org de IPs diferentes também para no limite; o ticket é fechado com motivo fixo", async () => {
    const { base, db, docker } = await boot({ openPerIp: 100, openPerOrg: 2 }, true);
    expect((await open(base, "203.0.113.1")).status).toBe(503); // passou do limite? não: abriu e o docker falhou
    expect((await open(base, "203.0.113.2")).status).toBe(503);
    expect(docker.start).toHaveBeenCalledTimes(2);
    const r = await open(base, "203.0.113.3");
    expect(r.status).toBe(429);
    expect(docker.start).toHaveBeenCalledTimes(2);
    expect(db.finish).toHaveBeenLastCalledWith(expect.any(String), "failed", "limite_de_janelas");
  });

  it("padrão: 10 por IP e 6 por imobiliária a cada 10 minutos", async () => {
    const { base, db } = await boot();
    for (let i = 0; i < 10; i++) expect((await open(base)).status).toBe(403);
    expect((await open(base)).status).toBe(429);
    expect(db.claim).toHaveBeenCalledTimes(10);
  });
});

// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { windowRunArgs } from "../../services/portal-connector/window-args.mjs";
import { readFileSync } from "node:fs";
describe("sandbox do Chromium (t_5fae315f, achado A1)", () => {
  const base = { name: "n", loginUrl: "https://x.test/", image: "img", network: "rede" };
  it("docker run leva o perfil seccomp próprio, sem cap-add e sem perder cap-drop/no-new-privileges", () => {
    const args: string[] = windowRunArgs({ ...base, portal: "zap", seccomp: "/opt/p.json" });
    expect(args).toContain("--security-opt=seccomp=/opt/p.json");
    expect(args).toEqual(
      expect.arrayContaining(["--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only"]),
    );
    expect(args.join(" ")).not.toMatch(/cap-add|privileged|unconfined/);
  });
  it("browser.sh não usa mais --no-sandbox", () => {
    const sh = readFileSync("services/portal-connector/browser.sh", "utf8");
    expect(sh).not.toMatch(/--no-sandbox/);
  });
  it("perfil seccomp: padrão do Docker (nega por padrão) + só clone/unshare/setns/chroot liberados sem capability", () => {
    const p = JSON.parse(readFileSync("services/portal-connector/seccomp-chromium.json", "utf8"));
    expect(p.defaultAction).toBe("SCMP_ACT_ERRNO");
    const extra = p.syscalls.filter(
      (s: { names: string[]; includes?: object; excludes?: object; args?: unknown }) =>
        s.names.includes("unshare") && !s.includes?.["caps" as never] && !s.args,
    );
    expect(extra.map((s: { names: string[] }) => s.names.sort())).toEqual([
      ["chroot", "clone", "setns", "unshare"],
    ]);
    const livres = p.syscalls
      .filter(
        (s: { includes?: Record<string, unknown> }) =>
          !s.includes || Object.keys(s.includes).length === 0,
      )
      .flatMap((s: { names: string[]; action: string }) =>
        s.action === "SCMP_ACT_ALLOW" ? s.names : [],
      );
    for (const proibida of ["mount", "bpf", "ptrace", "keyctl", "perf_event_open", "pivot_root"])
      expect(livres).not.toContain(proibida);
  });
});
