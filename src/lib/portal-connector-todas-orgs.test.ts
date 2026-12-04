// "Conecte seus portais" para todas as imobiliárias (t_57203a51; Denis 04/12, "Pode liberar para todas").
// Prova: (1) o conector aceita qualquer org quando PILOT_ORG_IDS='*', mas cada janela fica na org do ticket
// (que o banco só emite para o admin da própria org); (2) 1 janela por imobiliária e 3 no servidor continuam;
// (3) teto do proxy do Chaves na Mão atingido => mensagem clara, sem abrir navegador, e motivo fixo no ticket.
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CNM_DAILY_LIMIT_MSG,
  CNM_EXEC_LIMIT_MSG,
  FAILURE_REASONS,
  cnmQuota,
  createConnector,
  // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
} from "../../services/portal-connector/connector.mjs";
import {
  PORTAL_DAILY_LIMIT_LABEL,
  PORTAL_EXEC_LIMIT_LABEL,
  ticketStatusLabel,
} from "./portal-connector";

const ORIGIN = "https://janela.example.test";
const APP = "https://adm.example.test";
const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ORG_C = "00000000-0000-4000-8000-00000000000c";
const ORG_D = "00000000-0000-4000-8000-00000000000d";
const NOW = Date.parse("2026-12-04T18:00:00Z"); // 15h em Brasília
const HOJE = "2026-12-04";
const MB = 1024 * 1024;

type Ticket = { id: string; organization_id: string; portal: string };
function setup(opts: { allowedOrgs?: string[]; cnm?: unknown; maxWindows?: number } = {}) {
  const queue: Ticket[] = [];
  const finished: { id: string; status: string; reason: string | null }[] = [];
  const vncs: http.Server[] = [];
  const docker = {
    start: vi.fn(async () => {
      const vnc = http.createServer((_q, r) => r.end("vnc"));
      vncs.push(vnc);
      await new Promise<void>((r) => vnc.listen(0, "127.0.0.1", () => r()));
      return { name: `c${vncs.length}`, port: (vnc.address() as AddressInfo).port };
    }),
    collect: vi.fn(async () => ({ items: [] })),
    stop: vi.fn(async () => {}),
  };
  const db = {
    claim: vi.fn(async () => {
      const t = queue.shift();
      if (!t) throw new Error("403");
      return t;
    }),
    finish: vi.fn(async (id: string, status: string, reason: string | null = null) => {
      finished.push({ id, status, reason });
    }),
    ingest: vi.fn(async () => ({ ok: 0, error: 0 })),
    ticketStatus: vi.fn(async () => "claimed"),
  };
  const cnmState = vi.fn(async () => opts.cnm ?? null);
  const { server } = createConnector(
    {
      origin: ORIGIN,
      appOrigin: APP,
      allowedOrgs: opts.allowedOrgs ?? ["*"],
      pollMs: 60_000,
      maxWindows: opts.maxWindows ?? 3,
    },
    { docker, db, cnmState, now: () => NOW, log: () => {} },
  );
  return { server, docker, db, queue, finished, vncs, cnmState };
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanup) c();
  cleanup = [];
});
async function boot(s: ReturnType<typeof setup>) {
  await new Promise<void>((r) => s.server.listen(0, "127.0.0.1", () => r()));
  cleanup.push(() => {
    s.server.close();
    for (const v of s.vncs) v.close();
  });
  return `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
}
const open = (base: string) =>
  fetch(`${base}/open`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: APP, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ticket: "a".repeat(64), jwt: "jwt" }),
  });

describe("todas as imobiliárias ('*')", () => {
  it("duas orgs diferentes abrem cada uma a sua janela (antes: 'fora do piloto')", async () => {
    const s = setup();
    const base = await boot(s);
    s.queue.push({ id: "ta", organization_id: ORG_A, portal: "zap" });
    s.queue.push({ id: "tb", organization_id: ORG_B, portal: "zap" });
    expect((await open(base)).status).toBe(303);
    expect((await open(base)).status).toBe(303);
    expect(s.docker.start).toHaveBeenCalledTimes(2);
    expect(s.finished).toEqual([]);
  });

  it("a sessão de uma org não enxerga a janela da outra (cookie próprio por janela)", async () => {
    const s = setup();
    const base = await boot(s);
    s.queue.push({ id: "ta", organization_id: ORG_A, portal: "zap" });
    s.queue.push({ id: "tb", organization_id: ORG_B, portal: "imovelweb" });
    const a = (await open(base)).headers.get("set-cookie")!.split(";")[0];
    const b = (await open(base)).headers.get("set-cookie")!.split(";")[0];
    expect(a).not.toBe(b);
    const pa = await (await fetch(`${base}/session`, { headers: { cookie: a } })).text();
    const pb = await (await fetch(`${base}/session`, { headers: { cookie: b } })).text();
    expect(pa).toContain("Zap / Canal Pro");
    expect(pb).toContain("Imovelweb");
    expect((await fetch(`${base}/session`)).status).toBe(403); // sem cookie, nada
  });

  it("continua: 1 janela por imobiliária e no máximo 3 no servidor", async () => {
    const s = setup();
    const base = await boot(s);
    s.queue.push({ id: "t1", organization_id: ORG_A, portal: "zap" });
    s.queue.push({ id: "t2", organization_id: ORG_A, portal: "imovelweb" });
    expect((await open(base)).status).toBe(303);
    expect((await open(base)).status).toBe(409); // mesma org
    s.queue.push({ id: "t3", organization_id: ORG_B, portal: "zap" });
    s.queue.push({ id: "t4", organization_id: ORG_C, portal: "zap" });
    s.queue.push({ id: "t5", organization_id: ORG_D, portal: "zap" });
    expect((await open(base)).status).toBe(303);
    expect((await open(base)).status).toBe(303);
    expect((await open(base)).status).toBe(503); // 4ª janela no servidor
    expect(s.docker.start).toHaveBeenCalledTimes(3);
    expect(s.finished.map((f) => f.reason)).toEqual(["janela_ocupada", "limite_de_janelas"]);
  });

  it("lista explícita (sem '*') continua barrando quem não está nela", async () => {
    const s = setup({ allowedOrgs: [ORG_A] });
    const base = await boot(s);
    s.queue.push({ id: "tb", organization_id: ORG_B, portal: "zap" });
    expect((await open(base)).status).toBe(403);
    expect(s.finished[0]).toMatchObject({ status: "failed", reason: "fora_do_piloto" });
    expect(s.docker.start).not.toHaveBeenCalled();
  });
});

describe("teto do proxy do Chaves na Mão", () => {
  const cheio = {
    dia: HOJE,
    bytes_dia: 31 * MB,
    bytes_exec: 1 * MB,
    teto_dia: 30 * MB,
    teto_exec: 15 * MB,
  };
  it("dia estourado: 429 com 'limite diário atingido, tente amanhã', sem abrir navegador", async () => {
    const s = setup({ cnm: cheio });
    const base = await boot(s);
    s.queue.push({ id: "tc", organization_id: ORG_A, portal: "chavesnamao" });
    const r = await open(base);
    expect(r.status).toBe(429);
    expect(await r.text()).toContain("Limite diário do Chaves na Mão atingido. Tente amanhã.");
    expect(s.docker.start).not.toHaveBeenCalled();
    expect(s.finished).toEqual([{ id: "tc", status: "failed", reason: "limite_diario_proxy" }]);
  });

  it("outros portais não são afetados pelo teto do proxy", async () => {
    const s = setup({ cnm: cheio });
    const base = await boot(s);
    s.queue.push({ id: "tz", organization_id: ORG_A, portal: "zap" });
    expect((await open(base)).status).toBe(303);
    expect(s.cnmState).not.toHaveBeenCalled();
  });

  it("abaixo do teto, ou estado de ontem, abre normalmente", async () => {
    const s = setup({ cnm: { ...cheio, bytes_dia: 9 * MB } });
    const base = await boot(s);
    s.queue.push({ id: "tc", organization_id: ORG_A, portal: "chavesnamao" });
    expect((await open(base)).status).toBe(303);
    expect(cnmQuota({ ...cheio, dia: "2026-12-03" }, NOW)).toBeNull();
  });

  it("só o teto por execução: 429 com código e mensagem PRÓPRIOS (não manda 'tentar amanhã')", async () => {
    const s = setup({ cnm: { ...cheio, bytes_dia: 1 * MB, bytes_exec: 16 * MB } });
    const base = await boot(s);
    s.queue.push({ id: "te", organization_id: ORG_A, portal: "chavesnamao" });
    const r = await open(base);
    expect(r.status).toBe(429);
    const body = await r.text();
    expect(body).toContain("Limite de uso do Chaves na Mão atingido por agora.");
    expect(body).not.toContain("Tente amanhã");
    expect(s.docker.start).not.toHaveBeenCalled();
    expect(s.finished).toEqual([{ id: "te", status: "failed", reason: "limite_execucao_proxy" }]);
  });

  it("cnmQuota: diário x execução têm códigos distintos; diário vence quando os dois estouram", () => {
    expect(cnmQuota(cheio, NOW)).toEqual({
      reason: "limite_diario_proxy",
      message: CNM_DAILY_LIMIT_MSG,
    });
    expect(cnmQuota({ ...cheio, bytes_dia: 1, bytes_exec: 16 * MB }, NOW)).toEqual({
      reason: "limite_execucao_proxy",
      message: CNM_EXEC_LIMIT_MSG,
    });
    expect(cnmQuota({ ...cheio, bytes_exec: 16 * MB }, NOW)?.reason).toBe("limite_diario_proxy");
    // estado de ontem com execução cheia: só o teto por execução vale
    expect(cnmQuota({ ...cheio, dia: "2026-12-03", bytes_exec: 16 * MB }, NOW)?.reason).toBe(
      "limite_execucao_proxy",
    );
  });

  it("estado ilegível não bloqueia (o proxy segue sendo a trava)", () => {
    expect(cnmQuota(null, NOW)).toBeNull();
    expect(cnmQuota({ dia: HOJE }, NOW)).toBeNull();
  });

  it("erro ao ler o estado não derruba a abertura", async () => {
    const s = setup();
    s.cnmState.mockRejectedValueOnce(new Error("ENOENT"));
    const base = await boot(s);
    s.queue.push({ id: "tc", organization_id: ORG_A, portal: "chavesnamao" });
    expect((await open(base)).status).toBe(303);
  });

  it("tela do ADM mostra a mesma mensagem para o motivo fixo", () => {
    expect(PORTAL_DAILY_LIMIT_LABEL).toBe(CNM_DAILY_LIMIT_MSG);
    expect(PORTAL_EXEC_LIMIT_LABEL).toBe(CNM_EXEC_LIMIT_MSG);
    expect(
      ticketStatusLabel({
        status: "failed",
        listings_updated: null,
        failure_reason: "limite_execucao_proxy",
      }),
    ).toBe(CNM_EXEC_LIMIT_MSG);
    expect(
      ticketStatusLabel({
        status: "failed",
        listings_updated: null,
        failure_reason: "limite_diario_proxy",
      }),
    ).toBe("Limite diário do Chaves na Mão atingido. Tente amanhã.");
    expect(
      ticketStatusLabel({
        status: "failed",
        listings_updated: null,
        failure_reason: "prazo_login",
      }),
    ).toBe("Não concluída (números anteriores mantidos)");
  });
});

describe("banco e conector usam a mesma lista de motivos", () => {
  it("o código novo está na CHECK da migration e no FAILURE_REASONS; rollback devolve a lista antiga", () => {
    const mig = readFileSync(
      "supabase/migrations/20270214120000_portal_login_todas_imobiliarias.sql",
      "utf8",
    );
    const rb = readFileSync(
      "supabase/rollback/20270214120000_portal_login_todas_imobiliarias.sql",
      "utf8",
    );
    const inCheck = (sql: string) =>
      [...sql.slice(sql.indexOf("CHECK (failure_reason")).matchAll(/'([a-z_]+)'/g)].map(
        (m) => m[1],
      );
    expect(new Set(inCheck(mig))).toEqual(new Set(FAILURE_REASONS));
    expect(inCheck(rb)).not.toContain("limite_diario_proxy");
    expect(inCheck(rb)).not.toContain("limite_execucao_proxy");
    // rollback converte os 2 códigos novos antes de recriar a CHECK antiga
    expect(rb).toContain("IN ('limite_diario_proxy','limite_execucao_proxy')");
    // A migration tira só a trava do piloto; o rollback a devolve.
    expect(mig.slice(mig.indexOf("CREATE OR REPLACE"))).not.toContain("legacy_default");
    expect(rb).toContain("legacy_default");
    for (const sql of [mig, rb]) {
      expect(sql).toContain("public.current_org_id()");
      expect(sql).toContain("portal_module_enabled(_org)");
      expect(sql).toContain("ARRAY['admin','super_admin']");
      expect(sql).toContain("pg_advisory_xact_lock");
    }
  });
});
