// Leitura do corpo das Edge Functions com teto de tamanho (A2-02, t_38cc3156). Sem Deno: testável no vitest.
// Regra: nenhuma função lê o corpo com req.json()/req.text()/req.arrayBuffer() direto (teste-guarda em
// src/lib/edge-corpo-limitado.test.ts). Se o Content-Length declarado passa do teto, recusa sem ler nada;
// senão lê req.body em fluxo e para (cancelando o leitor) assim que passa do teto.
// A recusa é sempre 413 { error: "payload_too_large" }: sem eco do corpo e sem log do corpo.

/** Teto padrão das funções chamadas pela tela ou por servidores (corpos de poucos KB). */
export const TETO_CORPO_PADRAO = 64 * 1024;

export type CorpoRecusado = {
  ok: false;
  status: 413;
  body: { error: "payload_too_large" };
};
export type CorpoBytes = { ok: true; bytes: Uint8Array } | CorpoRecusado;
export type CorpoTexto = { ok: true; texto: string } | CorpoRecusado;
export type CorpoJson<T> = { ok: true; json: T } | CorpoRecusado;

const recusado = (): CorpoRecusado => ({
  ok: false,
  status: 413,
  body: { error: "payload_too_large" },
});

async function descartar(body: ReadableStream<Uint8Array> | null) {
  try {
    await body?.cancel();
  } catch {
    /* corpo já fechado ou com erro: nada a fazer */
  }
}

/** Lê o corpo bruto até `maxBytes`. Acima disso devolve 413, sem ler o resto. */
export async function lerCorpoLimitado(req: Request, maxBytes: number): Promise<CorpoBytes> {
  const declarado = req.headers.get("content-length");
  if (declarado !== null && /^\d+$/.test(declarado.trim()) && Number(declarado) > maxBytes) {
    await descartar(req.body);
    return recusado();
  }
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) };
  // O Content-Length pode mentir (ou faltar, no envio chunked): o teto vale para o que chega de fato.
  const reader = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        /* ignora */
      }
      return recusado();
    }
    partes.push(value);
  }
  if (partes.length === 1) return { ok: true, bytes: partes[0] };
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    bytes.set(p, pos);
    pos += p.byteLength;
  }
  return { ok: true, bytes };
}

/** Igual a req.text() (UTF-8, tira o BOM), com teto. */
export async function lerTextoLimitado(req: Request, maxBytes: number): Promise<CorpoTexto> {
  const lido = await lerCorpoLimitado(req, maxBytes);
  if (!lido.ok) return lido;
  return { ok: true, texto: new TextDecoder().decode(lido.bytes) };
}

/**
 * Igual a `req.json().catch(() => fallback)`, com teto: JSON inválido ou corpo vazio devolve o
 * `fallback`, como antes. Só o tamanho acima do teto vira 413.
 */
export async function lerJsonLimitado<T = unknown>(
  req: Request,
  maxBytes: number,
  fallback: T,
): Promise<CorpoJson<T>> {
  const lido = await lerTextoLimitado(req, maxBytes);
  if (!lido.ok) return lido;
  try {
    return { ok: true, json: JSON.parse(lido.texto) as T };
  } catch {
    return { ok: true, json: fallback };
  }
}
