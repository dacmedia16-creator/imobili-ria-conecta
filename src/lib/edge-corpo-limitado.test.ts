// A2-02 (t_38cc3156): helper de leitura com teto e teste-guarda de todas as Edge Functions.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  TETO_CORPO_PADRAO,
  lerCorpoLimitado,
  lerJsonLimitado,
  lerTextoLimitado,
} from "../../supabase/functions/_shared/ler-corpo.ts";
// protocolo.mjs não tem tipos: lemos o LIMITE_PRINT direto do arquivo.
const LIMITE_PRINT = Number(
  /export const LIMITE_PRINT = ([\d_]+);/
    .exec(
      readFileSync(
        path.resolve(__dirname, "../../supabase/functions/suporte-satelite/protocolo.mjs"),
        "utf8",
      ),
    )?.[1]
    .replaceAll("_", ""),
);
import { TETO_CORPO_SUPORTE } from "../../supabase/functions/suporte-satelite/teto.ts";

function fluxo(pedacos: number[], contagem = { puxados: 0, cancelado: false }) {
  let i = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (i >= pedacos.length) return c.close();
        contagem.puxados += 1;
        c.enqueue(new Uint8Array(pedacos[i++]).fill(0x61));
      },
      cancel() {
        contagem.cancelado = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, contagem };
}
const req = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("http://local.invalid/x", {
    method: "POST",
    body,
    headers,
    // @ts-expect-error duplex é exigido pelo Node para corpo em fluxo
    duplex: "half",
  });

describe("lerCorpoLimitado", () => {
  it("aceita exatamente o teto e devolve os mesmos bytes", async () => {
    const corpo = new Uint8Array(100).map((_, i) => i);
    const r = await lerCorpoLimitado(req(corpo), 100);
    expect(r.ok && Array.from(r.bytes)).toEqual(Array.from(corpo));
  });

  it("1 byte acima do teto: 413 payload_too_large", async () => {
    const r = await lerCorpoLimitado(req(new Uint8Array(101)), 100);
    expect(r).toEqual({ ok: false, status: 413, body: { error: "payload_too_large" } });
  });

  it("Content-Length acima do teto: recusa sem puxar nenhum pedaço", async () => {
    const { stream, contagem } = fluxo([10, 10, 10]);
    const r = await lerCorpoLimitado(req(stream, { "content-length": "1000" }), 100);
    expect(r.ok).toBe(false);
    expect(contagem.puxados).toBe(0);
  });

  it("Content-Length mentiroso (menor que o real): o teto vale para o que chega", async () => {
    const { stream, contagem } = fluxo([60, 60, 60, 60, 60]);
    const r = await lerCorpoLimitado(req(stream, { "content-length": "10" }), 100);
    expect(r.ok).toBe(false);
    expect(contagem.puxados).toBe(2); // parou no 2º pedaço (120 > 100)
    expect(contagem.cancelado).toBe(true);
  });

  it("chunked sem Content-Length: junta os pedaços dentro do teto", async () => {
    const { stream } = fluxo([30, 30, 40]);
    const r = await lerCorpoLimitado(req(stream), 100);
    expect(r.ok && r.bytes.length).toBe(100);
  });

  it("corpo vazio (ou sem corpo) devolve 0 bytes", async () => {
    const a = await lerCorpoLimitado(req(null), 100);
    const b = await lerCorpoLimitado(req(new Uint8Array(0)), 100);
    expect(a.ok && a.bytes.length).toBe(0);
    expect(b.ok && b.bytes.length).toBe(0);
  });

  it("a resposta 413 não ecoa nada do corpo", async () => {
    const r = await lerCorpoLimitado(req("SEGREDO-NO-CORPO".repeat(20)), 100);
    expect(JSON.stringify(r)).not.toContain("SEGREDO");
  });
});

describe("lerTextoLimitado / lerJsonLimitado", () => {
  it("texto UTF-8 igual ao req.text()", async () => {
    const r = await lerTextoLimitado(req("ação ✓"), 100);
    expect(r.ok && r.texto).toBe("ação ✓");
  });
  it("JSON válido, JSON inválido e vazio mantêm o fallback de antes", async () => {
    expect(await lerJsonLimitado(req('{"a":1}'), 100, {})).toEqual({ ok: true, json: { a: 1 } });
    expect(await lerJsonLimitado(req("{quebrado"), 100, { x: 0 })).toEqual({
      ok: true,
      json: { x: 0 },
    });
    expect(await lerJsonLimitado(req(null), 100, {})).toEqual({ ok: true, json: {} });
  });
  it("JSON acima do teto vira 413", async () => {
    const r = await lerJsonLimitado(req(JSON.stringify({ a: "x".repeat(200) })), 100, {});
    expect(r.ok).toBe(false);
  });
});

describe("tetos por função", () => {
  it("padrão = 64 KB", () => expect(TETO_CORPO_PADRAO).toBe(64 * 1024));
  it("suporte-satelite cabe o maior print aceito (1,5 MB em base64) e mais os textos", () => {
    const maiorBase64 = Math.ceil((LIMITE_PRINT * 4) / 3) + 64;
    expect(TETO_CORPO_SUPORTE).toBeGreaterThanOrEqual(maiorBase64 + 32 * 1024);
    expect(TETO_CORPO_SUPORTE).toBeLessThanOrEqual(3 * 1024 * 1024);
  });
});

// Teste-guarda: nenhuma Edge Function lê o corpo direto (sem teto); todas passam pelo helper.
const RAIZ = path.resolve(__dirname, "../../supabase/functions");
function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return arquivos(p);
    return /\.(ts|mjs|js)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}
/** Remove comentários para que só o código conte. */
const semComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"])\/\/.*$/gm, "$1");
const LEITURA_DIRETA = /\b(req|request)\s*\.\s*(json|text|arrayBuffer|formData|blob)\s*\(/;
const funcoes = readdirSync(RAIZ).filter(
  (n) => n !== "_shared" && statSync(path.join(RAIZ, n)).isDirectory(),
);
// Teto esperado de cada função (nome da constante usada no index.ts).
const TETO_ESPERADO: Record<string, string> = {
  "clicksign-webhook": "MAX_BODY",
  "porta-sistemas": "TETO_CORPO_PORTA",
  "suporte-satelite": "TETO_CORPO_SUPORTE",
};

describe("teste-guarda: Edge Functions só leem o corpo com teto", () => {
  it("encontra as 12 funções", () => {
    expect(funcoes.length).toBe(12);
  });
  it("nenhum arquivo em supabase/functions usa req.json()/text()/arrayBuffer() direto", () => {
    const violacoes = arquivos(RAIZ).filter((f) =>
      LEITURA_DIRETA.test(semComentarios(readFileSync(f, "utf8"))),
    );
    expect(violacoes.map((f) => path.relative(RAIZ, f))).toEqual([]);
  });
  it.each(funcoes)("%s lê o corpo pelo helper com o teto certo", (fn) => {
    const src = semComentarios(readFileSync(path.join(RAIZ, fn, "index.ts"), "utf8"));
    expect(src).toMatch(/from "\.\.\/_shared\/ler-corpo\.ts"/);
    expect(src).toMatch(/ler(Corpo|Texto|Json)Limitado(<\w+>)?\(req, /);
    const teto = TETO_ESPERADO[fn] ?? "TETO_CORPO_PADRAO";
    expect(src).toMatch(new RegExp(`ler(Corpo|Texto|Json)Limitado(<\\w+>)?\\(req, ${teto}\\b`));
    // Acima do teto devolve a própria recusa do helper (413 payload_too_large), sem log do corpo.
    expect(src).toMatch(/if \(!lido\.ok\) return \w+\(lido\.body, lido\.status\)/);
  });
});
