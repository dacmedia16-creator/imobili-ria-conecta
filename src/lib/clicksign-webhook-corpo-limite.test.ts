// A2-02 (t_38cc3156): o clicksign-webhook lia o corpo INTEIRO (req.arrayBuffer) antes de conferir o
// teto de 1 MB. Aqui carregamos o index.ts real da função com Deno.serve e createClient simulados
// (nenhuma rede, nenhum segredo real) e contamos quantos bytes/pedaços do corpo foram consumidos.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MAX_BODY } from "../../supabase/functions/clicksign-webhook/core.ts";
import { hmacSha256Hex } from "../../supabase/functions/_shared/clicksign.ts";

vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: () => fakeAdmin,
}));

const SLUG = "a".repeat(32);
const SECRET = "segredo-de-teste-".repeat(3);
const ORG = "00000000-0000-4000-8000-000000000001";

const eventos: Array<Record<string, unknown>> = [];
const chain = (table: string) => {
  const c: Record<string, unknown> = {};
  const self = () => c;
  Object.assign(c, {
    select: self,
    eq: self,
    order: self,
    limit: self,
    update: self,
    maybeSingle: async () =>
      table === "clicksign_org_settings"
        ? { data: { organization_id: ORG }, error: null }
        : { data: null, error: null },
    insert: (row: Record<string, unknown>) => {
      eventos.push(row);
      return {
        select: () => ({ single: async () => ({ data: { id: eventos.length }, error: null }) }),
      };
    },
  });
  return c;
};
const fakeAdmin = {
  from: chain,
  rpc: async (_fn: string, args: { _kind: string }) => ({
    data: args._kind === "webhook" ? SECRET : "token",
    error: null,
  }),
};

let handler: (req: Request) => Promise<Response>;
const DenoAntes = (globalThis as { Deno?: unknown }).Deno;

beforeAll(async () => {
  (globalThis as { Deno?: unknown }).Deno = {
    serve: (h: typeof handler) => {
      handler = h;
    },
    env: { get: (k: string) => (k === "SUPABASE_URL" ? "http://local.invalid" : "chave-falsa") },
  };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // index.ts é código Deno (Deno.serve, import https://esm.sh): o tsc do app não tem esses tipos.
  // Caminho em variável para o tsc não puxar o arquivo para o projeto; o vitest resolve igual.
  const indexDeno = "../../supabase/functions/clicksign-webhook/index.ts";
  await import(/* @vite-ignore */ indexDeno);
});
afterAll(() => {
  (globalThis as { Deno?: unknown }).Deno = DenoAntes;
});

const CHUNK = 64 * 1024;
/** Corpo em fluxo (sem Content-Length) que conta quantos pedaços e bytes foram puxados. */
function corpoContado(totalBytes: number) {
  const contagem = { pedacos: 0, bytes: 0, cancelado: false };
  let enviados = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (enviados >= totalBytes) return controller.close();
        const n = Math.min(CHUNK, totalBytes - enviados);
        enviados += n;
        contagem.pedacos += 1;
        contagem.bytes += n;
        controller.enqueue(new Uint8Array(n).fill(0x20));
      },
      cancel() {
        contagem.cancelado = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, contagem };
}

const url = `http://local.invalid/functions/v1/clicksign-webhook/${SLUG}`;

describe("clicksign-webhook — teto do corpo antes de ler (A2-02)", () => {
  it("o teto é 1 MB (mesma constante do core)", () => {
    expect(MAX_BODY).toBe(1024 * 1024);
  });

  it("Content-Length de 1 MB + 1 byte: 413 sem consumir o corpo", async () => {
    const { stream, contagem } = corpoContado(MAX_BODY + 1);
    const req = new Request(url, {
      method: "POST",
      body: stream,
      // @ts-expect-error duplex é exigido pelo Node para corpo em fluxo
      duplex: "half",
      headers: { "content-length": String(MAX_BODY + 1), "content-hmac": "sha256=00" },
    });
    const res = await handler(req);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    expect(contagem.bytes).toBe(0);
  });

  it("sem Content-Length (chunked) com 3 MB: 413 e para logo depois de passar 1 MB", async () => {
    const { stream, contagem } = corpoContado(3 * MAX_BODY);
    const req = new Request(url, {
      method: "POST",
      body: stream,
      // @ts-expect-error duplex é exigido pelo Node para corpo em fluxo
      duplex: "half",
      headers: { "content-hmac": "sha256=00" },
    });
    const res = await handler(req);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    // 1 MB = 16 pedaços de 64 KB; o 17º passa do teto e a leitura para (cancelada).
    expect(contagem.pedacos).toBeLessThanOrEqual(MAX_BODY / CHUNK + 1);
    expect(contagem.bytes).toBeLessThanOrEqual(MAX_BODY + CHUNK);
    expect(contagem.cancelado).toBe(true);
  });

  it("corpo no limite exato (1 MB) passa do teto e segue para o HMAC", async () => {
    const corpo = new TextEncoder().encode(
      JSON.stringify({ event: { name: "x" }, pad: "" }).padEnd(MAX_BODY, " "),
    );
    expect(corpo.length).toBe(MAX_BODY);
    const res = await handler(
      new Request(url, { method: "POST", body: corpo, headers: { "content-hmac": "sha256=00" } }),
    );
    expect(res.status).toBe(401); // chegou à conferência do HMAC (não foi 413 nem 400)
  });

  it("regressão: HMAC válido continua passando com os mesmos bytes", async () => {
    const corpo = new TextEncoder().encode(JSON.stringify({ event: { name: "auto_close" } }));
    const hmac = await hmacSha256Hex(SECRET, corpo);
    const res = await handler(
      new Request(url, {
        method: "POST",
        body: corpo,
        headers: { "content-hmac": `sha256=${hmac}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, result: "ignored:no_document" });
  });
});
