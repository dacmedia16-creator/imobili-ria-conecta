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
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { createDb } from "../../services/portal-connector/db.mjs";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { metricPayload } from "../../services/portal-connector/metrics.mjs";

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
// Página = lista de anúncios, ou { corpo } para devolver um corpo HTTP 200 arbitrário (ex.: sem o campo postings).
type Pagina = Posting[] | { corpo: unknown };
// t_33a17369 (devolução 1): opções para provar o sigilo da sessão no processo real.
// sessoes: sessionId mandado a cada navegação (renovação = próxima da lista; a última se repete).
// responder(url, sessaoAtual, n): devolve { ok }, { err } ou { exc: texto } (exceptionDetails do Runtime.evaluate)
// para substituir a resposta padrão; undefined = resposta padrão. n = quantas vezes essa URL já foi pedida.
type Resposta = { ok: unknown } | { err: number } | { exc: string };
type Opcoes = {
  sessoes?: string[];
  responder?: (url: string, sessao: string, n: number) => Resposta | undefined;
};
async function fakeCdp(pages: Pagina[], opcoes: Opcoes = {}) {
  const sessoes = opcoes.sessoes ?? ["sessao-falsa"];
  let navs = 0;
  let sessao = sessoes[0];
  const pedidos = new Map<string, number>();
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
        sessao = sessoes[Math.min(navs++, sessoes.length - 1)];
        const atual = sessao;
        reply({});
        setTimeout(
          () =>
            ws.send(
              JSON.stringify({
                method: "Network.requestWillBeSent",
                params: {
                  request: {
                    url: "https://www.imovelweb.com.br/avisos-api/panel/api/v2/me",
                    headers: { sessionId: atual, "x-panel-portal": "IMOVELWEB" },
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
      const n = pedidos.get(url) ?? 0;
      pedidos.set(url, n + 1);
      const especial = opcoes.responder?.(url, sessao, n);
      if (especial && "exc" in especial)
        return reply({
          result: { type: "object", subtype: "error" },
          exceptionDetails: { text: especial.exc, exception: { description: especial.exc } },
        });
      if (especial) return reply({ result: { type: "string", value: JSON.stringify(especial) } });
      const pg = url.match(/v2\/postings\?page=(\d+)/);
      const pagina = pg ? pages[Number(pg[1]) - 1] : undefined;
      // t_33a17369: 180d/total vêm de v1/statistic/posting (total = startPeriod 2000-01-01).
      const st = url.match(/v1\/statistic\/posting\/\d+\?days=0&startPeriod=([\d-]+)/);
      const body = pg
        ? pagina && !Array.isArray(pagina)
          ? pagina.corpo
          : { postings: pagina ?? [] }
        : st
          ? st[1] === "2000-01-01"
            ? { visit: { total: 1231 }, impression: { total: 12310 }, leads: { total: 31 } }
            : { visit: { total: 416 }, impression: { total: 4160 }, leads: { total: 9 } }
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
    json: { online_all: number; online: number; items: Record<string, unknown>[] } | null;
    out: string;
    arquivo: string;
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
      resolve({ code, json, out: log, arquivo: out });
    });
  });
}

let stop: (() => void) | null = null;
const parar = () => {
  stop?.();
  stop = null;
};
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

describe("coletor Imovelweb pela janela: 180d e total (t_33a17369)", () => {
  it("processo real grava 30d + 180d + total; sessionId e cabeçalhos ausentes do stdout e do JSON", async () => {
    const cdp = await fakeCdp([postagens(3, 5000, [0, 2])]);
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    expect(r.json?.items).toHaveLength(2);
    for (const it of r.json?.items ?? []) {
      expect(it).toMatchObject({
        views: 2,
        views_180d: 416,
        contacts_180d: 9,
        views_total: 1231,
        contacts_total: 31,
      });
      expect(it.window_180_to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(it).not.toHaveProperty("error_180d");
      expect(it).not.toHaveProperty("error_total");
    }
    expect(r.out).toMatch(
      /^OK imovelweb .* erros=0 erros_180d=0 erros_total=0 descartados=0 tempo=/,
    );
    const tudo = r.out + JSON.stringify(r.json);
    for (const segredo of ["sessao-falsa", "sessionid", "x-panel-portal"]) {
      expect(tudo.toLowerCase()).not.toContain(segredo.toLowerCase());
    }
  }, 60_000);
});

// Devolução 1 do t_33a17369 (D6): a sessão refletida pelo portal não pode chegar ao arquivo, ao stdout nem ao envio
// ao banco (metricPayload). Marcadores sintéticos com "_" (não aparecem no caminho temporário do mkdtemp).
describe("coletor Imovelweb pela janela: sessão refletida nunca sai (D6, devolução 1)", () => {
  // Arquivo + stdout + payload que o conector mandaria ao banco: nenhum pode conter o marcador.
  async function semMarcador(r: Awaited<ReturnType<typeof coletar>>, marcadores: string[]) {
    let arquivo = "";
    try {
      arquivo = readFileSync(r.arquivo, "utf8");
    } catch {
      /* sem arquivo */
    }
    let envio = "";
    try {
      envio = JSON.stringify(metricPayload(r.json));
    } catch (e) {
      envio = String((e as Error).message);
    }
    for (const mk of marcadores) {
      expect(r.out).not.toContain(mk);
      expect(arquivo).not.toContain(mk);
      expect(envio).not.toContain(mk);
    }
  }

  it("sessão CURTA refletida no internalCode: o anúncio é descartado, os outros saem; nada contaminado é gravado", async () => {
    const MK = "q_7";
    const lista = postagens(3, 6000, [0, 1, 2]);
    lista[1].internalCode = `630000000-${MK}`;
    const cdp = await fakeCdp([lista], { sessoes: [MK] });
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    expect(r.json?.items.map((x) => x.code)).toEqual(["630000000-6000", "630000000-6002"]);
    expect((r.json as unknown as { descartados: number }).descartados).toBe(1);
    expect(r.out).toMatch(/ descartados=1 /);
    expect(metricPayload(r.json).items).toHaveLength(2);
    await semMarcador(r, [MK]);
  }, 60_000);

  it("sessão RENOVADA (403 renova): a sessão nova refletida também é barrada", async () => {
    const A = "sessao_A_original";
    const B = "r_9";
    const lista = postagens(2, 6100, [0, 1]);
    lista[0].internalCode = `630000000-${B}`; // só a sessão NOVA aparece refletida
    const cdp = await fakeCdp([lista], {
      sessoes: [A, B],
      // 1ª leitura da página 1 = 403 → espera e renova a sessão (navegação 2 manda B)
      responder: (url, _s, n) =>
        /v2\/postings\?page=1&/.test(url) && n === 0 ? { err: 403 } : undefined,
    });
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    expect(r.json?.items.map((x) => x.code)).toEqual(["630000000-6101"]);
    expect((r.json as unknown as { descartados: number }).descartados).toBe(1);
    await semMarcador(r, [A, B]);
  }, 60_000);

  it("exceptionDetails com a sessão na leitura da LISTA: falha com texto fixo, sem JSON e sem a sessão no stdout", async () => {
    const MK = "x_sessao_lista";
    const cdp = await fakeCdp([postagens(2, 6200, [0])], {
      sessoes: [MK],
      responder: (url, s) =>
        /v2\/postings\?page=1&/.test(url)
          ? { exc: `TypeError: sessionId=${s} recusado` }
          : undefined,
    });
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(1);
    expect(r.json).toBeNull();
    expect(r.out.trim()).toBe(
      "FALHA imovelweb: Imovelweb lista HTTP falhou na pagina 1 (ja lidos 0)",
    );
    await semMarcador(r, [MK, "TypeError", "sessionId"]);
  }, 60_000);

  it("exceptionDetails com a sessão numa JANELA do anúncio: só aquela janela fica 'HTTP falhou'", async () => {
    const MK = "y_sessao_janela";
    const cdp = await fakeCdp([postagens(2, 6300, [0, 1])], {
      sessoes: [MK],
      responder: (url, s) =>
        /statistic\/posting\/6300\?days=0&startPeriod=2000-01-01/.test(url)
          ? { exc: `Error: ${s}` }
          : undefined,
    });
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    const [a, b] = r.json?.items ?? [];
    expect(a).toMatchObject({
      code: "630000000-6300",
      views: 2,
      views_180d: 416,
      error_total: "HTTP falhou",
    });
    expect(a).not.toHaveProperty("views_total");
    expect(b).toMatchObject({ code: "630000000-6301", views_total: 1231 });
    await semMarcador(r, [MK]);
  }, 60_000);
});

describe("coletor Imovelweb: página HTTP 200 sem lista é falha, não fim (t_16345bf2, item 4)", () => {
  for (const [nome, corpo] of [
    ["sem o campo postings", { total: 300 }],
    ["postings nulo", { postings: null }],
    ["postings objeto", { postings: { itens: [] } }],
    ["postings texto", { postings: "x" }],
  ] as const) {
    it(`página 2 ${nome}: sai com falha e não grava JSON (antes: fim normal com só a página 1)`, async () => {
      const cdp = await fakeCdp([postagens(50, 3000, [0, 1]), { corpo }]);
      stop = cdp.close;
      const r = await coletar(cdp.url);
      expect(r.code, r.out).toBe(1);
      expect(r.json).toBeNull();
      expect(r.out.trim()).toBe(
        "FALHA imovelweb: Imovelweb lista sem dados na pagina 2 (ja lidos 50)",
      );
    }, 60_000);
  }

  it("página com lista explicitamente vazia continua sendo o fim normal", async () => {
    const cdp = await fakeCdp([postagens(50, 4000, [0]), { corpo: { postings: [] } }]);
    stop = cdp.close;
    const r = await coletar(cdp.url);
    expect(r.code, r.out).toBe(0);
    expect(r.json?.online_all).toBe(50);
  }, 60_000);
});

// Trava do conector pelo ADAPTADOR REAL (db.mjs) com fetch falso: a consulta da régua, o portal_mark_failed e o
// portal_login_ingest são as requisições HTTP de verdade que o serviço faz (item 5 da revisão t_a5e4ec7a).
describe("conector: trava de leitura cortada pelo adaptador real (db.mjs + fetch falso)", () => {
  const ORIGIN = "https://janela.example.test";
  const APP = "https://adm.example.test";
  const API = "https://banco.example.test";
  const ORG = "00000000-0000-4000-8000-000000000001";
  const TICKET = "t1aaaaaa-0000-4000-8000-000000000001";
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  type Run = {
    organization_id: string;
    portal: string;
    collected_on: string;
    status: string;
    listings_ok: number;
  };
  type Chamada = {
    metodo: string;
    caminho: string;
    url: URL;
    corpo: Record<string, unknown> | null;
  };

  // PostgREST falso: avalia de verdade os filtros eq/gt/gte/lt, a ordem e o limit da consulta de portal_collection_runs.
  function bancoFalso(runs: Run[]) {
    const chamadas: Chamada[] = [];
    let ticket = "issued";
    const resp = (status: number, corpo: unknown = null) =>
      new Response(corpo === null ? null : JSON.stringify(corpo), { status });
    const fetchImpl = async (u: string, init: RequestInit = {}) => {
      const url = new URL(u);
      const corpo = init.body ? JSON.parse(String(init.body)) : null;
      chamadas.push({ metodo: init.method ?? "GET", caminho: url.pathname, url, corpo });
      switch (url.pathname) {
        case "/rest/v1/rpc/portal_login_claim":
          ticket = "claimed";
          return resp(200, { id: TICKET, organization_id: ORG, portal: "imovelweb" });
        case "/rest/v1/rpc/portal_login_finish":
          ticket = String(corpo?._status);
          return resp(204);
        case "/rest/v1/rpc/portal_login_ingest":
          ticket = "done";
          return resp(200, { ok: 1, error: 0 });
        case "/rest/v1/rpc/portal_mark_failed":
          return resp(204);
        case "/rest/v1/portal_login_tickets":
          return resp(200, [{ status: ticket }]);
        case "/rest/v1/portal_collection_runs": {
          let linhas = [...runs];
          for (const [k, v] of url.searchParams.entries()) {
            const [op, ...resto] = v.split(".");
            const val = resto.join(".");
            const f = (r: Run) => {
              const x = (r as unknown as Record<string, string | number>)[k];
              if (op === "eq") return String(x) === val;
              if (op === "gt") return Number(x) > Number(val);
              if (op === "gte") return String(x) >= val;
              if (op === "lt") return String(x) < val;
              return true;
            };
            if (["eq", "gt", "gte", "lt"].includes(op)) linhas = linhas.filter(f);
          }
          const ordem = (url.searchParams.get("order") ?? "").split(",").filter(Boolean);
          linhas.sort((a, b) => {
            for (const o of ordem) {
              const [c, dir] = o.split(".");
              const x = (a as unknown as Record<string, string | number>)[c];
              const y = (b as unknown as Record<string, string | number>)[c];
              if (x !== y) return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
            }
            return 0;
          });
          return resp(200, linhas.slice(0, Number(url.searchParams.get("limit") ?? 1000)));
        }
      }
      return resp(404);
    };
    return {
      chamadas,
      fetchImpl,
      get ticket() {
        return ticket;
      },
    };
  }

  // nowMs: instante "agora" do conector. collect: o que o coletor devolveu.
  async function rodar(runs: Run[], n: number, nowMs: number, coletado?: Record<string, unknown>) {
    const banco = bancoFalso(runs);
    const db = createDb({
      api: API,
      anonKey: "anon",
      serviceKey: "sb_secret_teste",
      fetchImpl: banco.fetchImpl,
    });
    const vnc = http.createServer((_q, s) => {
      s.writeHead(200);
      s.end("vnc");
    });
    const items = Array.from({ length: n }, (_, i) => ({ code: `C${i}`, views: 1, contacts: 0 }));
    const docker = {
      start: vi.fn(async () => {
        if (!vnc.listening) await new Promise<void>((r) => vnc.listen(0, "127.0.0.1", () => r()));
        return { name: "max-portal-x", port: (vnc.address() as AddressInfo).port };
      }),
      collect: vi.fn(async () => coletado ?? { online: n, items }),
      stop: vi.fn(async () => {}),
    };
    const { server } = createConnector(
      { origin: ORIGIN, appOrigin: APP, allowedOrgs: [ORG], pollMs: 20 },
      { docker, db, log: () => {}, now: () => nowMs },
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
    for (let i = 0; i < 300 && !["done", "failed"].includes(banco.ticket); i++) await sleep(10);
    await sleep(30);
    const de = (p: string) => banco.chamadas.filter((c) => c.caminho === p);
    return { banco, de };
  }

  const run = (collected_on: string, listings_ok: number, extra: Partial<Run> = {}): Run => ({
    organization_id: ORG,
    portal: "imovelweb",
    collected_on,
    status: "ok",
    listings_ok,
    ...extra,
  });
  // 12/12/2026 01:30 UTC = 11/12/2026 22:30 em SP: o "hoje" da trava é 2026-12-11 (não o dia UTC).
  const AGORA = Date.parse("2026-12-12T01:30:00Z");

  it("régua = maior ok dos 30 dias civis anteriores de SP, sem hoje, org e portal certos; corte chama portal_mark_failed", async () => {
    expect(COLLECT_DROP_LIMIT).toBe(0.2);
    const runs = [
      run("2026-12-11", 2000), // hoje em SP: fora da régua
      run("2026-11-10", 3000), // 31 dias antes: fora
      run("2026-11-11", 700), // 30 dias antes: dentro (limite inferior inclusivo)
      run("2026-12-10", 600),
      run("2026-12-09", 43), // a leitura cortada que ficou ok não vira a régua (é menor)
      run("2026-12-08", 5000, { status: "partial" }),
      run("2026-12-08", 5000, { organization_id: "00000000-0000-4000-8000-000000000009" }),
      run("2026-12-08", 5000, { portal: "zap" }),
    ];
    const { de } = await rodar(runs, 99, AGORA);
    const q = de("/rest/v1/portal_collection_runs")[0].url.searchParams;
    expect(q.getAll("collected_on")).toEqual(["gte.2026-11-11", "lt.2026-12-11"]);
    expect(q.get("organization_id")).toBe(`eq.${ORG}`);
    expect(q.get("portal")).toBe("eq.imovelweb");
    expect(q.get("status")).toBe("eq.ok");
    expect(de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(0);
    const mf = de("/rest/v1/rpc/portal_mark_failed");
    expect(mf).toHaveLength(1);
    expect(mf[0].corpo).toEqual({
      _org: ORG,
      _portal: "imovelweb",
      _on: "2026-12-11",
      _message:
        "Coleta cortada: 99 anúncios contra 700 da última boa (2026-11-11); queda acima de 20%. Leitura anterior mantida.",
    });
    // a mensagem não bate no regex do gatilho que marca a conexão como caída
    expect(String(mf[0].corpo?._message)).not.toMatch(
      /(sessão.*caiu|login expirado|sessão não encontrada|sem sessão|sessão recusada|HTTP 401)/i,
    );
    const fim = de("/rest/v1/rpc/portal_login_finish").map((c) => c.corpo);
    expect(fim).toContainEqual({
      _id: TICKET,
      _status: "failed",
      _updated: null,
      _reason: "dados_incompletos",
    });
  });

  it("queda de até 20% grava; hoje (SP) e dias fora da janela não contam como régua", async () => {
    // 560 = exatamente 20% abaixo de 700: grava
    let r = await rodar([run("2026-11-11", 700)], 560, AGORA);
    expect(r.de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(1);
    expect(r.de("/rest/v1/rpc/portal_mark_failed")).toHaveLength(0);
    parar();
    // só existe leitura boa HOJE (em SP) e uma de 31 dias atrás: sem régua, grava
    r = await rodar([run("2026-12-11", 2000), run("2026-11-10", 3000)], 99, AGORA);
    expect(r.de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(1);
    expect(r.de("/rest/v1/rpc/portal_mark_failed")).toHaveLength(0);
    parar();
    // às 02:59 UTC de 12/12 ainda é 11/12 em SP; às 03:00 UTC vira 12/12 e a leitura de 11/12 passa a ser régua
    r = await rodar([run("2026-12-11", 2000)], 99, Date.parse("2026-12-12T03:00:00Z"));
    expect(r.de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(0);
    expect(r.de("/rest/v1/rpc/portal_mark_failed")[0].corpo?._on).toBe("2026-12-12");
  });

  // Revisão t_a5e4ec7a, comentário 3703 (t_39366509): lista explicitamente vazia é fim válido do coletor. Com histórico
  // positivo, ler ZERO é o corte mais forte: consulta a régua, registra failed uma vez e não grava. Antes, metricPayload
  // recusava items: [] antes da régua (0 consultas, 0 mark_failed).
  it("corte para zero (online 0, items []) com histórico: consulta a régua, portal_mark_failed 1 vez, sem ingest", async () => {
    const { de } = await rodar([run("2026-11-11", 700)], 0, AGORA, { online: 0, items: [] });
    expect(de("/rest/v1/portal_collection_runs")).toHaveLength(1);
    expect(de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(0);
    const mf = de("/rest/v1/rpc/portal_mark_failed");
    expect(mf).toHaveLength(1);
    expect(mf[0].corpo).toEqual({
      _org: ORG,
      _portal: "imovelweb",
      _on: "2026-12-11",
      _message:
        "Coleta cortada: 0 anúncios contra 700 da última boa (2026-11-11); queda acima de 20%. Leitura anterior mantida.",
    });
    expect(de("/rest/v1/rpc/portal_login_finish").map((c) => c.corpo)).toContainEqual({
      _id: TICKET,
      _status: "failed",
      _updated: null,
      _reason: "dados_incompletos",
    });
  });

  it("zero sem histórico não grava leitura vazia (sem ingest, sem mark_failed); página malformada nem consulta a régua", async () => {
    // zero, sem régua: continua recusado como dados incompletos (nunca ingest vazio)
    let r = await rodar([], 0, AGORA, { online: 0, items: [] });
    expect(r.de("/rest/v1/portal_collection_runs")).toHaveLength(1);
    expect(r.de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(0);
    expect(r.de("/rest/v1/rpc/portal_mark_failed")).toHaveLength(0);
    expect(r.de("/rest/v1/rpc/portal_login_finish").map((c) => c.corpo)).toContainEqual({
      _id: TICKET,
      _status: "failed",
      _updated: null,
      _reason: "dados_incompletos",
    });
    parar();
    // malformados (sem lista, lista que não é array, lista vazia com total positivo, item inválido): falha sem régua
    for (const coletado of [
      { online: 0 },
      { online: 0, items: null },
      { online: 0, items: {} },
      { online: 5, items: [] },
      { online: 1, items: [{ code: "C0", views: -1, contacts: 0 }] },
    ]) {
      r = await rodar([run("2026-11-11", 700)], 0, AGORA, coletado);
      expect(r.de("/rest/v1/portal_collection_runs")).toHaveLength(0);
      expect(r.de("/rest/v1/rpc/portal_mark_failed")).toHaveLength(0);
      expect(r.de("/rest/v1/rpc/portal_login_ingest")).toHaveLength(0);
      expect(r.banco.ticket).toBe("failed");
      parar();
    }
  });
});
