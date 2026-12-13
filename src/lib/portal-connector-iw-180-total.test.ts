// t_33a17369 (origem t_ef437712): a leitura do Imovelweb pela janela "Conecte seus portais" grava 180 dias e total,
// com a MESMA lógica aprovada da coleta semanal (SPEC t_0bc8ce51 §4 regras 3, 6, 8; revisão t_a5e4ec7a).
// Núcleo do coletor REAL (services/portal-connector/coleta-portais.mjs) com getJson falso, validação do metricPayload
// e o payload que o conector manda ao banco (adaptador real db.mjs + fetch falso). Dados 100% fictícios.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  iwColetar,
  iwGetJson,
  diaBR,
  somaDias,
  SessaoCaiu,
  IW_TOTAL_DESDE,
  // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
} from "../../services/portal-connector/coleta-portais.mjs";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { metricPayload } from "../../services/portal-connector/metrics.mjs";
import {
  createConnector,
  failureReason,
  COLLECT_TIMEOUT_MS,
  // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
} from "../../services/portal-connector/connector.mjs";
// @ts-expect-error módulo JS do serviço da VPS (sem tipos)
import { createDb } from "../../services/portal-connector/db.mjs";

type R = { ok: unknown } | { err: number };
const HOJE = "2026-12-12";
const DE180 = "2026-06-15"; // 12/12/2026 − 180 dias
const ok = (body: unknown): R => ({ ok: body });
const stat = (v: number, i: number, c: number) => ({
  visit: { total: v },
  impression: { total: i },
  leads: { total: c },
});
const trinta = { impressions: 600, views: 55, leadUsers: 2, from: "2026-11-13", to: "2026-12-12" };
const lista = (ids: number[]) => ({
  postings: ids.map((id) => ({
    postingId: id,
    internalCode: `639990001-${id}`,
    stateAndDates: [{ status: "ONLINE" }],
    pricesOperationTypes: [{ operationType: 1 }],
  })),
});

// Portal falso: cada URL cai numa função; registra as chamadas na ordem.
function portal(
  ids: number[],
  r: { d30?: (id: string) => R; d180?: (id: string) => R; tot?: (id: string) => R } = {},
) {
  const urls: string[] = [];
  const get1 = vi.fn(async (url: string): Promise<R> => {
    urls.push(url);
    if (/v2\/postings\?page=1&/.test(url)) return ok(lista(ids));
    if (/v2\/postings\?page=\d+&/.test(url)) return ok({ postings: [] });
    const m30 = url.match(/getpostingviewsstats\?postingId=(\d+)$/);
    if (m30) return (r.d30 ?? (() => ok(trinta)))(m30[1]);
    const ms = url.match(
      /v1\/statistic\/posting\/(\d+)\?days=0&startPeriod=([\d-]+)&endPeriod=([\d-]+)$/,
    );
    if (ms && ms[2] === DE180 && ms[3] === HOJE)
      return (r.d180 ?? (() => ok(stat(416, 4160, 9))))(ms[1]);
    if (ms && ms[2] === IW_TOTAL_DESDE && ms[3] === HOJE)
      return (r.tot ?? (() => ok(stat(1231, 12310, 31))))(ms[1]);
    throw new Error("URL inesperada");
  });
  return { get1, urls };
}
async function coletar(p: ReturnType<typeof portal>) {
  const sleep = vi.fn(async (_ms: number) => {});
  const refresh = vi.fn(async () => true);
  const getJson = iwGetJson(p.get1, { sleep, refresh });
  const r = await iwColetar(getJson, { sleep, hoje: HOJE });
  return { r, sleep, refresh };
}
const so = (url: string) => (u: string) => u.includes(url);

describe("coletor Imovelweb da janela: 30d + 180d + total por anúncio de venda (D1)", () => {
  it("180d e total ok: grava as duas janelas com as URLs aprovadas, só GET e pausa de 800 ms após cada chamada", async () => {
    const p = portal([7001]);
    const { r, sleep } = await coletar(p);
    expect(r.items).toEqual([
      {
        code: "639990001-7001",
        external_id: "7001",
        impressions: 600,
        views: 55,
        contacts: 2,
        from: "2026-11-13",
        to: "2026-12-12",
        views_180d: 416,
        impressions_180d: 4160,
        contacts_180d: 9,
        window_180_from: DE180,
        window_180_to: HOJE,
        views_total: 1231,
        impressions_total: 12310,
        contacts_total: 31,
      },
    ]);
    expect(p.urls.slice(2)).toEqual([
      "/avisos-api/panel/api/v2/postings/getpostingviewsstats?postingId=7001",
      `/avisos-api/panel/api/v1/statistic/posting/7001?days=0&startPeriod=${DE180}&endPeriod=${HOJE}`,
      `/avisos-api/panel/api/v1/statistic/posting/7001?days=0&startPeriod=2000-01-01&endPeriod=${HOJE}`,
    ]);
    expect(sleep.mock.calls.filter(([ms]) => ms === 800)).toHaveLength(3);
  });

  it("erro 500 só no 180d: só o 180d fica sem número (error_180d = 'HTTP 500'); 30d e total seguem", async () => {
    const p = portal([7001, 7002], {
      d180: (id) => (id === "7001" ? { err: 500 } : ok(stat(1, 2, 3))),
    });
    const { r, sleep, refresh } = await coletar(p);
    const [a, b] = r.items;
    expect(a.error_180d).toBe("HTTP 500");
    for (const k of [
      "views_180d",
      "impressions_180d",
      "contacts_180d",
      "window_180_from",
      "window_180_to",
    ])
      expect(a).not.toHaveProperty(k);
    expect([a.views, a.views_total, a.error_total, a.error]).toEqual([
      55,
      1231,
      undefined,
      undefined,
    ]);
    expect([b.views_180d, b.error_180d]).toEqual([1, undefined]);
    // 5xx repete 3 vezes (20/40/60 s, renovando a sessão) antes de desistir
    expect(p.urls.filter(so("posting/7001?days=0&startPeriod=2026-06-15"))).toHaveLength(4);
    expect(sleep.mock.calls.map(([ms]) => ms).filter((ms) => ms !== 800 && ms !== 600)).toEqual([
      20000, 40000, 60000,
    ]);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("erro só no total (rede/JSON): error_total = 'HTTP falhou', sem texto do portal; 30d e 180d seguem", async () => {
    const p = portal([7001], {
      tot: () => {
        throw new Error("texto livre do portal sessionId=abc");
      },
    });
    const { r } = await coletar(p);
    const [a] = r.items;
    expect(a.error_total).toBe("HTTP falhou");
    for (const k of ["views_total", "impressions_total", "contacts_total"])
      expect(a).not.toHaveProperty(k);
    expect([a.views, a.views_180d, a.error_180d]).toEqual([55, 416, undefined]);
    expect(JSON.stringify(r)).not.toMatch(/sessionId|texto livre/);
  });

  it("o 30d nunca é copiado para 180d/total: resposta 200 sem número vira erro curto da janela", async () => {
    const p = portal([7001], {
      d180: () => ok({ visit: {} }),
      tot: () => ok({ visit: { total: "55" } }),
    });
    const { r } = await coletar(p);
    const [a] = r.items;
    expect(a.views).toBe(55);
    expect([a.error_180d, a.error_total]).toEqual(["HTTP falhou", "HTTP falhou"]);
    expect(
      Object.keys(a).filter((k) => /_180d$|_total$/.test(k) && !k.startsWith("error")),
    ).toEqual([]);
  });

  it("401 em 3 anúncios seguidos para a leitura (SessaoCaiu, motivo sessão); 401 não repete nem renova", async () => {
    const p = portal([7001, 7002, 7003, 7004], { tot: () => ({ err: 401 }) });
    const sleep = vi.fn(async () => {});
    const refresh = vi.fn(async () => true);
    const e = await iwColetar(iwGetJson(p.get1, { sleep, refresh }), { sleep, hoje: HOJE }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(SessaoCaiu);
    expect(
      failureReason(
        new Error(`docker falhou (código 1): FALHA imovelweb: ${(e as Error).message}`),
      ),
    ).toBe("sessao_nao_encontrada");
    expect(p.urls.filter(so("startPeriod=2000-01-01"))).toHaveLength(3); // 1 chamada por anúncio, parou no 3º
    expect(refresh).not.toHaveBeenCalled();
    // controle: 401 em 2 seguidos, depois um anúncio sem 401, zera a contagem
    const q = portal([7001, 7002, 7003, 7004, 7005], {
      tot: (id) => (id === "7003" ? ok(stat(1, 1, 1)) : { err: 401 }),
    });
    const { r } = await coletar(q);
    expect(r.items.map((x: { error_total?: string }) => x.error_total ?? "ok")).toEqual([
      "HTTP 401",
      "HTTP 401",
      "ok",
      "HTTP 401",
      "HTTP 401",
    ]);
  });

  it("403 repete com espera e renovação; na 3ª tentativa vem o número", async () => {
    let n = 0;
    const p = portal([7001], { d180: () => (++n < 3 ? { err: 403 } : ok(stat(5, 6, 7))) });
    const { r, refresh } = await coletar(p);
    expect(r.items[0].views_180d).toBe(5);
    expect(n).toBe(3);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("datas no dia de São Paulo: 13/12 02:59 UTC ainda é 12/12; janela de 180 dias termina hoje", () => {
    expect(diaBR(Date.parse("2026-12-13T02:59:00Z"))).toBe("2026-12-12");
    expect(diaBR(Date.parse("2026-12-13T03:00:00Z"))).toBe("2026-12-13");
    expect(somaDias("2026-12-12", -180)).toBe(DE180);
    expect(somaDias("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("metricPayload aceita e valida 180d/total (D3)", () => {
  const base = { code: "639990001-1", views: 55, contacts: 2 };
  const cheio = {
    ...base,
    impressions: 600,
    from: "2026-11-13",
    to: "2026-12-12",
    views_180d: 416,
    impressions_180d: 4160,
    contacts_180d: 9,
    window_180_from: DE180,
    window_180_to: HOJE,
    views_total: 1231,
    impressions_total: 12310,
    contacts_total: 31,
  };
  const pay = (items: unknown[]) => metricPayload({ online: items.length, items });

  it("repassa as chaves novas; erro curto de uma janela passa; item sem as chaves sai sem elas (banco preserva)", () => {
    const r = pay([
      cheio,
      {
        ...base,
        code: "639990001-2",
        error_180d: "HTTP 500",
        views_total: 0,
        impressions_total: null,
        contacts_total: 0,
      },
      {
        ...base,
        code: "639990001-3",
        error_total: "HTTP falhou",
        views_180d: 1,
        impressions_180d: 2,
        contacts_180d: 0,
      },
      { ...base, code: "639990001-4" },
    ]);
    expect(r.items[0]).toEqual(cheio);
    expect(r.items[1]).toEqual({
      ...base,
      code: "639990001-2",
      error_180d: "HTTP 500",
      views_total: 0,
      impressions_total: null,
      contacts_total: 0,
    });
    expect(r.items[2].error_total).toBe("HTTP falhou");
    expect(Object.keys(r.items[3]).sort()).toEqual(["code", "contacts", "views"]);
  });

  it.each([
    ["número negativo no 180d", { views_180d: -1 }],
    ["número quebrado no total", { contacts_total: 1.5 }],
    ["número como texto", { views_total: "10" }],
    ["data inválida", { window_180_from: "2026-02-30" }],
    ["data fora do formato", { window_180_to: "12/12/2026" }],
    ["erro com número da mesma janela (180d)", { error_180d: "HTTP 500", views_180d: 3 }],
    ["erro com número da mesma janela (total)", { error_total: "HTTP 500", impressions_total: 0 }],
    ["erro com texto livre", { error_180d: "Unauthorized: sessionId expirado" }],
    ["erro com status impossível", { error_total: "HTTP 999" }],
    ["erro 30d com 180d ok", { error: "HTTP 500" }],
  ])("recusa %s com 'Dados incompletos'", (_n, extra) => {
    expect(() => pay([{ ...cheio, ...extra }])).toThrow("Dados incompletos");
  });

  it("deduplicação considera os campos novos: cópia idêntica sai; mesmo código com 180d diferente é recusado", () => {
    expect(pay([cheio, { ...cheio }]).items).toHaveLength(1);
    expect(() => pay([cheio, { ...cheio, views_180d: 417 }])).toThrow("Anúncios duplicados");
    expect(() =>
      pay([
        cheio,
        {
          ...cheio,
          error_total: "HTTP 500",
          views_total: undefined,
          impressions_total: undefined,
          contacts_total: undefined,
        },
      ]),
    ).toThrow("Anúncios duplicados");
  });

  // Devolução 1: chave AUSENTE (banco preserva a janela do mesmo dia, 20270415150000) ≠ null EXPLÍCITO (janela lida
  // sem número). Antes, as duas cópias eram "iguais" e o payload mudava conforme a ordem.
  const sem = (o: Record<string, unknown>, k: string) => {
    const c = { ...o };
    delete c[k];
    return c;
  };
  it.each([
    ["views_180d", "180d"],
    ["contacts_180d", "180d"],
    ["window_180_from", "180d"],
    ["views_total", "total"],
    ["impressions_total", "total"],
  ])("cópias com %s ausente numa e null na outra são recusadas nas DUAS ordens (%s)", (k) => {
    const ausente = sem(cheio, k);
    const nulo = { ...cheio, [k]: null };
    expect(() => pay([ausente, nulo])).toThrow("Anúncios duplicados");
    expect(() => pay([nulo, ausente])).toThrow("Anúncios duplicados");
  });
  it("cópias iguais continuam deduplicadas: as duas sem a chave, as duas com null, e undefined = ausente", () => {
    const ausente = sem(cheio, "views_total");
    expect(pay([ausente, { ...ausente }]).items).toEqual([ausente]);
    const nulo = { ...cheio, views_180d: null };
    expect(pay([nulo, { ...nulo }]).items).toEqual([nulo]);
    // undefined não é serializado (JSON.stringify): vale como ausente nas duas ordens, payload idêntico.
    const indef = { ...cheio, views_total: undefined };
    const a = JSON.stringify(pay([ausente, indef]));
    const b = JSON.stringify(pay([indef, ausente]));
    expect(a).toBe(b);
    expect(JSON.parse(a).items[0]).not.toHaveProperty("views_total");
  });
});

describe("conector: payload final ao banco e prazo da leitura (D3, D5)", () => {
  let fechar: (() => void) | null = null;
  afterEach(() => {
    fechar?.();
    fechar = null;
  });

  it("portal_login_ingest recebe as chaves novas pelo adaptador real; sessão não vai ao banco", async () => {
    const ORG = "00000000-0000-4000-8000-000000000001";
    const corpos: { caminho: string; corpo: unknown }[] = [];
    let ticket = "issued";
    const fetchImpl = async (u: string, init: RequestInit = {}) => {
      const url = new URL(u);
      const corpo = init.body ? JSON.parse(String(init.body)) : null;
      corpos.push({ caminho: url.pathname, corpo });
      const resp = (s: number, b: unknown = null) =>
        new Response(b === null ? null : JSON.stringify(b), { status: s });
      if (url.pathname.endsWith("portal_login_claim"))
        return (
          (ticket = "claimed"),
          resp(200, { id: "t1", organization_id: ORG, portal: "imovelweb" })
        );
      if (url.pathname.endsWith("portal_login_finish"))
        return ((ticket = String(corpo?._status)), resp(204));
      if (url.pathname.endsWith("portal_login_ingest"))
        return ((ticket = "done"), resp(200, { ok: 2, error: 0 }));
      if (url.pathname.endsWith("portal_login_tickets")) return resp(200, [{ status: ticket }]);
      if (url.pathname.endsWith("portal_collection_runs")) return resp(200, []);
      return resp(404);
    };
    const db = createDb({
      api: "https://banco.example.test",
      anonKey: "anon",
      serviceKey: "sb_secret_teste",
      fetchImpl,
    });
    const vnc = http.createServer((_q, s) => s.end("vnc"));
    await new Promise<void>((r) => vnc.listen(0, "127.0.0.1", () => r()));
    const items = [
      {
        code: "639990001-1",
        external_id: "1",
        views: 55,
        contacts: 2,
        impressions: 600,
        views_180d: 416,
        impressions_180d: 4160,
        contacts_180d: 9,
        window_180_from: DE180,
        window_180_to: HOJE,
        views_total: 1231,
        impressions_total: 12310,
        contacts_total: 31,
      },
      {
        code: "639990001-2",
        external_id: "2",
        views: 1,
        contacts: 0,
        error_180d: "HTTP 500",
        error_total: "HTTP falhou",
      },
    ];
    const docker = {
      start: async () => ({ name: "max-portal-x", port: (vnc.address() as AddressInfo).port }),
      collect: async () => ({ online: 2, items, window_180: { from: DE180, to: HOJE } }),
      stop: async () => {},
    };
    const APP = "https://adm.example.test";
    const ORIGIN = "https://janela.example.test";
    const { server } = createConnector(
      { origin: ORIGIN, appOrigin: APP, allowedOrgs: [ORG], pollMs: 20 },
      { docker, db, log: () => {} },
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    fechar = () => (server.close(), vnc.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const open = await fetch(`${base}/open`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: APP, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ticket: "a".repeat(64), jwt: "jwt-admin" }),
    });
    const cookie = (open.headers.get("set-cookie") ?? "").split(";")[0];
    await fetch(`${base}/collect`, { method: "POST", headers: { cookie, origin: ORIGIN } });
    for (let i = 0; i < 300 && !["done", "failed"].includes(ticket); i++)
      await new Promise((r) => setTimeout(r, 10));
    const ing = corpos.filter((c) => c.caminho.endsWith("portal_login_ingest"));
    expect(ing).toHaveLength(1);
    expect(ing[0].corpo).toEqual({
      _id: "t1",
      _window: "last30",
      _total: 2,
      _items: [
        {
          code: "639990001-1",
          views: 55,
          contacts: 2,
          impressions: 600,
          views_180d: 416,
          impressions_180d: 4160,
          contacts_180d: 9,
          window_180_from: DE180,
          window_180_to: HOJE,
          views_total: 1231,
          impressions_total: 12310,
          contacts_total: 31,
        },
        {
          code: "639990001-2",
          views: 1,
          contacts: 0,
          error_180d: "HTTP 500",
          error_total: "HTTP falhou",
        },
      ],
    });
  });

  it("prazo cobre a estimativa de 716 anúncios × 3 chamadas; exec do coletor e vida do contêiner acompanham", () => {
    // pior medição real da leitura de 30d: 1418 s para 715 anúncios (1,98 s por anúncio = latência 1,18 s + pausa 0,8 s)
    const estimativaMs = 716 * 3 * (1180 + 800);
    expect(estimativaMs).toBe(4_253_040); // ≈ 71 min
    expect(COLLECT_TIMEOUT_MS).toBe(90 * 60_000);
    expect(COLLECT_TIMEOUT_MS).toBeGreaterThan(estimativaMs * 1.2);
    const server = readFileSync("services/portal-connector/server.mjs", "utf8");
    const exec =
      Number(
        server.match(/coleta-portais\.mjs', portal, out\], \{ timeout: (\d+) \* 60_000/)?.[1],
      ) * 60_000;
    expect(exec).toBeGreaterThan(estimativaMs);
    expect(exec).toBeLessThan(COLLECT_TIMEOUT_MS);
    // o contêiner se encerra sozinho: precisa durar o login (10 min) + a leitura inteira
    const sh = readFileSync("services/portal-connector/browser.sh", "utf8");
    const vida = Number(sh.match(/exec timeout (\d+)m websockify/)?.[1]) * 60_000;
    expect(vida).toBeGreaterThanOrEqual(10 * 60_000 + COLLECT_TIMEOUT_MS);
  });
});
