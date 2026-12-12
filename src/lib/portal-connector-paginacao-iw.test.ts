// Regressão t_481bbe28 / t_ef55495a: a coleta do Imovelweb parava na primeira página com qualquer anúncio fora de
// ONLINE (99 de 1446 em 11/12). Testa o coletor REAL (services/portal-connector/coleta-portais.mjs) contra um
// Chrome/CDP falso, e a trava do conector que não grava leitura com mais de 20% menos anúncios que a última boa.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { createConnector, COLLECT_DROP_LIMIT } from "../../services/portal-connector/connector.mjs";

const DIR = fileURLToPath(new URL("../../services/portal-connector/", import.meta.url));

// WebSocket mínimo (RFC 6455, só quadros de texto) para o CDP falso, sem dependência nova.
function miniWs(req: http.IncomingMessage, socket: Duplex) {
  const accept = createHash("sha1")
    .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  let buf = Buffer.alloc(0);
  const handlers: ((s: string) => void)[] = [];
  socket.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const masked = (buf[1] & 0x80) !== 0;
      const total = off + (masked ? 4 : 0) + len;
      if (buf.length < total) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const data = Buffer.from(buf.subarray(total - len, total));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      buf = buf.subarray(total);
      if (op === 0x8) return void socket.end();
      if (op === 0x1) handlers.forEach((h) => h(data.toString("utf8")));
    }
  });
  socket.on("error", () => {});
  return {
    onMessage: (h: (s: string) => void) => handlers.push(h),
    send(text: string) {
      const p = Buffer.from(text, "utf8");
      const head =
        p.length < 126
          ? Buffer.from([0x81, p.length])
          : p.length < 65536
            ? Buffer.from([0x81, 126, p.length >> 8, p.length & 0xff])
            : (() => {
                const h = Buffer.alloc(10);
                h[0] = 0x81;
                h[1] = 127;
                h.writeBigUInt64BE(BigInt(p.length), 2);
                return h;
              })();
      if (!socket.destroyed) socket.write(Buffer.concat([head, p]));
    },
  };
}

type Posting = {
  postingId: number;
  internalCode: string;
  stateAndDates: { status: string }[];
  pricesOperationTypes: { operationType: number }[];
};
function postagens(
  n: number,
  base: number,
  venda: number[] = [],
  offline: number[] = [],
): Posting[] {
  return Array.from({ length: n }, (_, i) => ({
    postingId: base + i,
    internalCode: `630000000-${base + i}`,
    stateAndDates: [{ status: offline.includes(i) ? "OFFLINE" : "ONLINE" }],
    pricesOperationTypes: [{ operationType: venda.includes(i) ? 1 : 2 }],
  }));
}

// Chrome falso: responde ao /json/new, à navegação (com o cabeçalho de sessão do painel) e aos fetch da página.
async function fakeCdp(pages: Posting[][]) {
  const server = http.createServer((req, res) => {
    const port = (server.address() as AddressInfo).port;
    if (req.url?.startsWith("/json/new")) {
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
  const sockets: Duplex[] = [];
  server.on("upgrade", (req, socket: Duplex) => {
    sockets.push(socket);
    const ws = miniWs(req, socket);
    ws.onMessage((raw) => {
      const m = JSON.parse(raw);
      const reply = (result: unknown) => ws.send(JSON.stringify({ id: m.id, result }));
      if (m.method === "Page.navigate") {
        reply({});
        setTimeout(
          () =>
            ws.send(
              JSON.stringify({
                method: "Network.requestWillBeSent",
                params: {
                  request: {
                    url: "https://www.imovelweb.com.br/avisos-api/panel/api/v2/me",
                    headers: { sessionId: "sessao-falsa", "x-panel-portal": "IMOVELWEB" },
                  },
                },
              }),
            ),
          5,
        );
        return;
      }
      if (m.method !== "Runtime.evaluate") return reply({});
      const f = String(m.params.expression).match(/fetch\(("(?:[^"\\]|\\.)*")/);
      if (!f) return reply({ result: { type: "number", value: 1 } });
      const url: string = JSON.parse(f[1]);
      const pg = url.match(/v2\/postings\?page=(\d+)/);
      const body = pg
        ? { postings: pages[Number(pg[1]) - 1] ?? [] }
        : { impressions: 10, views: 2, leadUsers: 0, from: "2026-11-12", to: "2026-12-11" };
      reply({ result: { type: "string", value: JSON.stringify({ ok: body }) } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      for (const s of sockets) s.destroy();
      server.closeAllConnections?.();
      server.close();
    },
  };
}

function coletar(cdp: string) {
  const out = join(mkdtempSync(join(tmpdir(), "iw-pag-")), "saida.json");
  return new Promise<{
    code: number | null;
    json: { online_all: number; online: number; items: { code: string }[] } | null;
    out: string;
  }>((resolve) => {
    const child = spawn(process.execPath, [`${DIR}coleta-portais.mjs`, "imovelweb", out], {
      env: { ...process.env, PORTAIS_CDP: cdp },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (c) => (log += c));
    child.stderr.on("data", (c) => (log += c));
    const t = setTimeout(() => child.kill("SIGKILL"), 50_000);
    child.on("close", (code) => {
      clearTimeout(t);
      let json = null;
      try {
        json = JSON.parse(readFileSync(out, "utf8"));
      } catch {
        /* sem saída */
      }
      resolve({ code, json, out: log });
    });
  });
}

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
});

describe("coletor Imovelweb: paginação lê todos os anúncios ONLINE", () => {
  it("OFFLINE no meio da página 2 não corta a leitura (antes: 99 ativos; agora: todos)", async () => {
    const pages = [
      postagens(50, 1000, [0]),
      postagens(50, 1050, [10], [25]), // 1 OFFLINE no meio da página 2
      postagens(50, 1100, [5]),
      postagens(
        20,
        1150,
        [],
        Array.from({ length: 20 }, (_, i) => i),
      ), // página inteira sem ONLINE: fim
    ];
    const cdp = await fakeCdp(pages);
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    expect(r.json?.online_all).toBe(149);
    expect(r.json?.online).toBe(3);
    expect(r.json?.items.map((x) => x.code)).toEqual([
      "630000000-1000",
      "630000000-1060",
      "630000000-1105",
    ]);
  }, 60_000);

  it("anúncio repetido entre páginas (lista deslizou) entra uma vez só", async () => {
    const p1 = postagens(50, 2000, [49]);
    const pages = [p1, [p1[49], ...postagens(10, 2050)]];
    const cdp = await fakeCdp(pages);
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    expect(r.json?.online_all).toBe(60);
    expect(r.json?.items).toHaveLength(1);
  }, 60_000);
});

describe("conector: trava de leitura cortada (queda > 20% contra a última boa)", () => {
  const ORIGIN = "https://janela.example.test";
  const APP = "https://adm.example.test";
  const ORG = "00000000-0000-4000-8000-000000000001";
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function rodar(lastGood: number, n: number) {
    const state = { ticket: "issued", finished: [] as unknown[][] };
    const vnc = http.createServer((_q, s) => {
      s.writeHead(200);
      s.end("vnc");
    });
    const items = Array.from({ length: n }, (_, i) => ({ code: `C${i}`, views: 1, contacts: 0 }));
    const db = {
      claim: vi.fn(async () => {
        state.ticket = "claimed";
        return {
          id: "t1aaaaaa-0000-4000-8000-000000000001",
          organization_id: ORG,
          portal: "imovelweb",
        };
      }),
      finish: vi.fn(async (...a: unknown[]) => {
        state.finished.push(a);
        state.ticket = String(a[1]);
      }),
      ingest: vi.fn(async () => ({ ok: n, error: 0 })),
      lastGood: vi.fn(async () => lastGood),
      ticketStatus: vi.fn(async () => state.ticket),
    };
    const docker = {
      start: vi.fn(async () => {
        if (!vnc.listening) await new Promise<void>((r) => vnc.listen(0, "127.0.0.1", () => r()));
        return { name: "max-portal-x", port: (vnc.address() as AddressInfo).port };
      }),
      collect: vi.fn(async () => ({ online: n, items })),
      stop: vi.fn(async () => {}),
    };
    const { server } = createConnector(
      { origin: ORIGIN, appOrigin: APP, allowedOrgs: [ORG], pollMs: 20 },
      { docker, db, log: () => {} },
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    stop = () => {
      server.close();
      vnc.close();
    };
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const open = await fetch(`${base}/open`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: APP, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ticket: "a".repeat(64), jwt: "jwt-admin" }),
    });
    const cookie = (open.headers.get("set-cookie") ?? "").split(";")[0];
    await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
    for (
      let i = 0;
      i < 200 && !db.ingest.mock.calls.length && !state.finished.some((a) => a[1] === "failed");
      i++
    )
      await sleep(10);
    return { db, state };
  }

  it("queda acima do limite: não grava e fecha a janela com motivo fixo", async () => {
    expect(COLLECT_DROP_LIMIT).toBe(0.2);
    const { db, state } = await rodar(714, 99);
    expect(db.lastGood).toHaveBeenCalledWith(ORG, "imovelweb");
    expect(db.ingest).not.toHaveBeenCalled();
    expect(state.finished).toContainEqual([
      "t1aaaaaa-0000-4000-8000-000000000001",
      "failed",
      "dados_incompletos",
    ]);
  });

  it("queda de até 20% (ou sem leitura boa anterior) grava normalmente", async () => {
    expect((await rodar(714, 572)).db.ingest).toHaveBeenCalledTimes(1);
    stop?.();
    stop = null;
    expect((await rodar(0, 5)).db.ingest).toHaveBeenCalledTimes(1);
  });
});
