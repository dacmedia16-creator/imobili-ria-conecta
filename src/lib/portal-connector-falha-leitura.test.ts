// Regressão da falha de 04/12 (t_a7246c97): o Denis entrou no Zap pela janela segura e a leitura falhou sem motivo.
// Causa: a política do Chromium (DeveloperToolsAvailability=2) bloqueia também o CDP interno do leitor
// ("403 Target is not inspectable"); o coletor saía mudo (código 13) e o conector engolia o erro.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { metricPayload } from "../../services/portal-connector/metrics.mjs";
import {
  createConnector,
  failureReason,
  FAILURE_REASONS,
  safeDetails,
  // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
} from "../../services/portal-connector/connector.mjs";

const DIR = fileURLToPath(new URL("../../services/portal-connector/", import.meta.url));
const ORIGIN = "https://janela.example.test";
const APP = "https://adm.example.test";
const ORG = "00000000-0000-4000-8000-000000000001";
const TOKEN = "a".repeat(64);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("navegador da janela: o leitor precisa conseguir usar o CDP interno", () => {
  const policy = JSON.parse(readFileSync(`${DIR}chromium-policy.json`, "utf8"));
  it("política não bloqueia o CDP (valor 2 = 403 'Target is not inspectable')", () => {
    expect(policy.DeveloperToolsAvailability).not.toBe(2);
  });
  it("a pessoa continua sem DevTools: devtools:// e chrome:// bloqueados", () => {
    expect(policy.URLBlocklist).toEqual(expect.arrayContaining(["devtools://*", "chrome://*"]));
  });
});

describe("coletor: CDP recusado vira erro com motivo, não saída muda", () => {
  let fake: http.Server | null = null;
  afterEach(() => {
    fake?.close();
    fake = null;
  });
  it("Chromium responde 403 no WebSocket: imprime FALHA ... CDP_BLOQUEADO e sai com 1", async () => {
    // Imita o Chromium com DeveloperToolsAvailability=2: /json/new responde, o upgrade WebSocket leva 403.
    fake = http.createServer((req, res) => {
      if (req.url?.startsWith("/json/new")) {
        const port = (fake!.address() as AddressInfo).port;
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            id: "T1",
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/T1`,
          }),
        );
      }
      res.writeHead(200);
      res.end("{}");
    });
    fake.on("upgrade", (_req, socket) => {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 26\r\n\r\nTarget is not inspectable\n");
    });
    await new Promise<void>((r) => fake!.listen(0, "127.0.0.1", () => r()));
    const cdp = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const { code, out } = await new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(process.execPath, [`${DIR}coleta-portais.mjs`, "zap", "/dev/null"], {
        env: { ...process.env, PORTAIS_CDP: cdp },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (c) => (out += c));
      child.stderr.on("data", (c) => (out += c));
      const t = setTimeout(() => child.kill("SIGKILL"), 15_000);
      child.on("close", (code) => {
        clearTimeout(t);
        resolve({ code, out });
      });
    });
    expect(out).toMatch(/FALHA zap: CDP_BLOQUEADO/);
    expect(code).toBe(1);
  }, 20_000);
});

function fakes(collect: () => Promise<unknown>) {
  const state = { ticket: "issued", finished: [] as unknown[][] };
  const vnc = http.createServer((_q, s) => {
    s.writeHead(200);
    s.end("vnc");
  });
  const docker = {
    start: vi.fn(async () => {
      if (!vnc.listening) await new Promise<void>((r) => vnc.listen(0, "127.0.0.1", () => r()));
      return { name: "max-portal-x", port: (vnc.address() as AddressInfo).port };
    }),
    collect: vi.fn(collect),
    stop: vi.fn(async () => {}),
  };
  const db = {
    claim: vi.fn(async () => {
      if (state.ticket !== "issued") throw new Error("403");
      state.ticket = "claimed";
      return { id: "t1aaaaaa-0000-4000-8000-000000000001", organization_id: ORG, portal: "zap" };
    }),
    finish: vi.fn(async (...args: unknown[]) => {
      state.finished.push(args);
      state.ticket = String(args[1]);
    }),
    ingest: vi.fn(async () => ({ ok: 1, error: 0 })),
    ticketStatus: vi.fn(async () => state.ticket),
  };
  return { docker, db, state, close: () => vnc.close() };
}
let running: http.Server | null = null;
let cleanup: (() => void) | null = null;
afterEach(() => {
  running?.close();
  cleanup?.();
  running = null;
  cleanup = null;
});
async function boot(f: ReturnType<typeof fakes>, log: (l: string) => void, extra = {}) {
  const { server } = createConnector(
    { origin: ORIGIN, appOrigin: APP, allowedOrgs: [ORG], pollMs: 20, ...extra },
    { docker: f.docker, db: f.db, log },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  running = server;
  cleanup = f.close;
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const openForm = (base: string) =>
  fetch(`${base}/open`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: APP, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ticket: TOKEN, jwt: "jwt-admin" }),
  });

describe("conector: motivo da falha no log e no ticket, sem segredo", () => {
  it("falha da leitura grava o motivo fixo no ticket e uma linha no log", async () => {
    // Mensagem real que o run() do server.mjs passa adiante quando o coletor falha.
    const f = fakes(async () => {
      throw new Error(
        "docker falhou (código 1): FALHA zap: CDP_BLOQUEADO: o navegador recusou a conexão do leitor (política de DevTools?)",
      );
    });
    const lines: string[] = [];
    const base = await boot(f, (l) => lines.push(l));
    const cookie = ((await openForm(base)).headers.get("set-cookie") ?? "").split(";")[0];
    await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
    for (let i = 0; i < 100 && !f.state.finished.some((a) => a[1] === "failed"); i++)
      await sleep(10);
    expect(f.state.finished).toContainEqual([
      "t1aaaaaa-0000-4000-8000-000000000001",
      "failed",
      "cdp_bloqueado",
    ]);
    const log = lines.join("\n");
    expect(log).toMatch(/janela falhou ticket=t1aaaaaa portal=zap motivo=cdp_bloqueado/);
    expect(log).not.toMatch(/a{64}|jwt-admin|__Host-portal_sid|[0-9a-f]{64}/);
  });

  it("prazo de login esgotado também registra o motivo", async () => {
    const f = fakes(async () => ({}));
    const lines: string[] = [];
    const base = await boot(f, (l) => lines.push(l), { loginTimeoutMs: 30 });
    await openForm(base);
    for (let i = 0; i < 100 && !f.state.finished.length; i++) await sleep(10);
    expect(f.state.finished).toContainEqual([
      "t1aaaaaa-0000-4000-8000-000000000001",
      "failed",
      "prazo_login",
    ]);
    expect(lines.join("\n")).toMatch(/motivo=prazo_login/);
  });

  it("classifica as mensagens do coletor e da validação só em códigos conhecidos", () => {
    const cases: [string, string][] = [
      ["docker falhou (código 1): FALHA zap: CDP_BLOQUEADO: x", "cdp_bloqueado"],
      [
        "docker falhou (código 1): FALHA zap: Grupo ZAP: sessão não encontrada (login expirado?)",
        "sessao_nao_encontrada",
      ],
      [
        "docker falhou (código 1): FALHA zap: Grupo ZAP lista 401 na pagina 1 (ja lidos 0)",
        "portal_recusou",
      ],
      ["Dados incompletos", "dados_incompletos"],
      ["Anúncios duplicados", "anuncios_duplicados"],
      ["Total inválido", "total_invalido"],
      ["banco 400", "gravacao_recusada"],
      ["docker falhou (código 137)", "coletor_sem_resposta"],
      ["qualquer outra coisa", "erro_inesperado"],
    ];
    for (const [msg, reason] of cases) {
      expect(failureReason(new Error(msg))).toBe(reason);
      expect(FAILURE_REASONS).toContain(reason);
    }
    expect(
      safeDetails(
        new Error("docker falhou (código 1): FALHA zap: Grupo ZAP lista 401 na pagina 1"),
      ),
    ).toBe("saida=1 http=401");
    expect(safeDetails(new Error("sid=abc123 senha=S3.nh@ 9999"))).toBe("");
  });
});

// Valores sintéticos (nenhum real): curtos, longos, pontuados e dados pessoais que o portal poderia ecoar em j.errors.
const SEGREDOS = [
  "sid=Ab12",
  "Tk9.x",
  "S3.nh@!x",
  "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJhLXNpbnRldGljYQ",
  "q".repeat(40),
  "fulano.teste@example.com",
  "123.456.789-09",
  "(15) 99999-0000",
];
describe("conector: log só com campos permitidos (sem texto livre do portal)", () => {
  const casos: [string, string, RegExp][] = [
    [
      `FALHA zap: CDP_BLOQUEADO: ${SEGREDOS.join(" ")}`,
      "cdp_bloqueado",
      /motivo=cdp_bloqueado saida=1$/,
    ],
    [
      `FALHA zap: Grupo ZAP lista 401 na pagina 1 ${JSON.stringify({ errors: SEGREDOS })}`,
      "portal_recusou",
      /motivo=portal_recusou saida=1 http=401$/,
    ],
    [
      `FALHA zap: ${SEGREDOS.join(";")}`,
      "coletor_sem_resposta",
      /motivo=coletor_sem_resposta saida=1$/,
    ],
  ];
  for (const [saida, motivo, linha] of casos) {
    it(`erro do coletor com segredos sintéticos -> ${motivo}, nada do texto no log nem no ticket`, async () => {
      const f = fakes(async () => {
        throw new Error(`docker falhou (código 1): ${saida}`);
      });
      const lines: string[] = [];
      const base = await boot(f, (l) => lines.push(l));
      const cookie = ((await openForm(base)).headers.get("set-cookie") ?? "").split(";")[0];
      await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
      for (let i = 0; i < 100 && !f.state.finished.some((a) => a[1] === "failed"); i++)
        await sleep(10);
      expect(f.state.finished).toContainEqual([
        "t1aaaaaa-0000-4000-8000-000000000001",
        "failed",
        motivo,
      ]);
      const falhas = lines.filter((l) => l.startsWith("janela falhou"));
      expect(falhas).toHaveLength(1);
      expect(falhas[0]).toMatch(
        new RegExp(`^janela falhou ticket=t1aaaaaa portal=zap ${linha.source}`),
      );
      const tudo = lines.join("\n") + JSON.stringify(f.state.finished);
      for (const s of [
        ...SEGREDOS,
        "Ab12",
        "Tk9",
        "S3.nh",
        "eyJ",
        "example.com",
        "99999",
        "456.789",
        "FALHA",
        "Grupo ZAP",
      ])
        expect(tudo).not.toContain(s);
      expect(tudo).not.toMatch(/a{64}|jwt-admin|__Host-portal_sid|[0-9a-f]{64}/);
    });
  }
});

describe("conector: clicar em Conectar de novo não recusa a janela nova", () => {
  it("janela anterior já revogada no banco é fechada na hora e a nova abre (antes: 409)", async () => {
    const f = fakes(async () => ({}));
    const base = await boot(f, () => {}, { pollMs: 60_000 }); // vigia lento: igual à corrida de 04/12 (até 4 s)
    expect((await openForm(base)).status).toBe(303);
    // portal_login_issue revoga o ticket anterior e emite outro para a mesma imobiliária e portal
    f.state.ticket = "revoked";
    f.db.claim.mockResolvedValueOnce({ id: "t2", organization_id: ORG, portal: "zap" });
    expect((await openForm(base)).status).toBe(303);
    expect(f.docker.stop).toHaveBeenCalledWith("max-portal-x");
    expect(f.docker.start).toHaveBeenCalledTimes(2);
  });
});

describe("validação: cópia idêntica do mesmo anúncio não derruba a leitura", () => {
  it("Imovelweb repetindo o mesmo anúncio na paginação (visto em 26/11)", () => {
    const row = { code: "6306A", external_id: "1020", views: 3, contacts: 0, impressions: 119 };
    const out = metricPayload({
      online: 2,
      items: [row, { ...row }, { code: "B", views: 1, contacts: 0 }],
    });
    expect(out.items.map((x: { code: string }) => x.code)).toEqual(["6306A", "B"]);
  });
  it("cópia com erro (HTTP 401) derruba a leitura nas duas ordens e nada é gravado", async () => {
    const ok = { code: "6306A", external_id: "1020", views: 3, contacts: 0, impressions: 119 };
    const ruim = { ...ok, error: "HTTP 401" };
    for (const items of [
      [ok, ruim],
      [ruim, ok],
    ]) {
      expect(() => metricPayload({ online: 1, items })).toThrow(/Dados incompletos/);
      const f = fakes(async () => ({ online: 1, items }));
      const lines: string[] = [];
      const base = await boot(f, (l) => lines.push(l));
      const cookie = ((await openForm(base)).headers.get("set-cookie") ?? "").split(";")[0];
      await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
      for (let i = 0; i < 100 && !f.state.finished.some((a) => a[1] === "failed"); i++)
        await sleep(10);
      expect(f.db.ingest).not.toHaveBeenCalled();
      expect(f.state.finished).toContainEqual([
        "t1aaaaaa-0000-4000-8000-000000000001",
        "failed",
        "dados_incompletos",
      ]);
      expect(lines.join("\n")).not.toContain("HTTP 401");
      running?.close();
      cleanup?.();
      running = null;
      cleanup = null;
    }
  });
  it("mesmo código com números diferentes continua recusado", () => {
    expect(() =>
      metricPayload({
        items: [
          { code: "a", views: 1, contacts: 2 },
          { code: "a", views: 2, contacts: 3 },
        ],
      }),
    ).toThrow(/duplicados/);
  });
});
