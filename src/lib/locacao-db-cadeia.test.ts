// F2 · cadeia do CLIENTE (locacao-db.ts): chamadores reais do app → supabase-js real do navegador
// (client.ts) e das server functions reais (preparar/registrar com a fronteira e o service_role real).
// Só a REDE é fictícia: um "banco" com loc_ciclo.atual (revisão exata quando há ciclo ou cabeçalho),
// as RPCs que devolvem `revisao_ficha` com o cabeçalho e o serviço de reservas do F1. Nenhuma rede externa.
// Prova: (a) salvarPre manda a revisão da aba; o preparo usa a `revisao_ficha` devolvida e o registro usa a
// sucessora da reserva; (b) 42501 encerra a intenção com UMA chamada, sem locacao_detalhe nem nova tentativa;
// (c) legado sem ciclo vai sem x-locacao-revisao e o JSON não muda.
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://cadeia.invalid";
const SERVICO = "sb_secret_ficticia";
const PUB = "sb_publishable_ficticia";
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICO);
vi.stubEnv("VITE_SUPABASE_URL", URL_SB);
vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", PUB);
vi.stubEnv("ENTRAR_COMO_LIDERES", "");

const ORG = "0a000000-0000-4000-8000-00000000000a";
const LOC = "10000000-0000-4000-8000-000000000001";
const ATOR = "aa000000-0000-4000-8000-000000000003";

// createServerFn real (validador + handler); o contexto é o login do corretor da ficha.
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    const b = {
      middleware: () => b,
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data: unknown }) =>
          h({ data: validar(data), context: contexto() }),
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://a.invalid"),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

function contexto() {
  return {
    userId: ATOR,
    claims: { sub: ATOR, role: "authenticated" },
    supabase: createClient(URL_SB, PUB, {
      global: { headers: { Authorization: "Bearer usuario-ficticio" } },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}

// ------------------------------------------------------------------ "banco" fictício (contrato F1)
type Ficha = { ciclo: number; revisao: string };
let ficha: Ficha;
let chamadas: { rpc: string; cab: string | null; modo?: string; chave?: unknown }[] = [];
let reservas = new Map<string, number>();
let bucket = new Set<string>();
let negarProxima: string | null = null;
let externas = 0;
let executados = 0;
const novo = () => crypto.randomUUID();
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
const negar = () => json({ code: "42501", message: "Atualize a ficha antes de continuar." }, 403);
const revisaoOk = (cab: string | null) => !(ficha.ciclo > 0 || cab) || cab === ficha.revisao;
/** Escrita aceita: avança a revisão; devolve a sucessora só quando o cabeçalho veio (JSON legado igual). */
const avancar = (cab: string | null, corpo: Record<string, unknown>) => {
  ficha.revisao = novo();
  return json(cab ? { ...corpo, revisao_ficha: ficha.revisao } : corpo);
};

function servico(modo: string, chave: string | null, cab: string | null) {
  if (modo === "consultar") return json({ revisao: ficha.revisao });
  if (modo === "consumir")
    return chave && reservas.get(chave) === ficha.ciclo ? json({ ok: true }) : negar();
  if (modo === "liberar") {
    if (!chave || !reservas.delete(chave)) return negar();
    const exata = cab === ficha.revisao;
    ficha.revisao = novo();
    return json(exata ? { ok: true, revisao_ficha: ficha.revisao } : { ok: true });
  }
  if (modo !== "upload" || chave !== ficha.revisao) return negar();
  const reserva = novo();
  reservas.set(reserva, ficha.ciclo);
  ficha.revisao = novo();
  return json({ reserva, revisao: ficha.revisao });
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : null;
  const url = String(req ? req.url : input);
  if (!url.startsWith(URL_SB)) {
    externas++;
    return json({}, 599);
  }
  const h = new Headers(req?.headers);
  new Headers(init?.headers).forEach((v, k) => h.set(k, v));
  const cab = h.get("x-locacao-revisao");
  const ehServico = h.get("apikey") === SERVICO;
  const rota = url.slice(URL_SB.length).split("?")[0];
  const texto = typeof init?.body === "string" ? init.body : null;
  const corpo = texto ? JSON.parse(texto) : {};
  if (rota.startsWith("/rest/v1/rpc/")) {
    const rpc = rota.slice("/rest/v1/rpc/".length);
    chamadas.push({
      rpc,
      cab,
      ...(rpc === "locacao_ciclo_servico" ? { modo: corpo.modo, chave: corpo.chave } : {}),
    });
    if (rpc === "locacao_ciclo_servico")
      return ehServico ? servico(corpo.modo, corpo.chave, cab) : negar();
    if (ehServico) return negar(); // RPC do usuário nunca vai com a chave do servidor
    if (negarProxima === rpc) {
      negarProxima = null;
      return negar();
    }
    if (rpc === "locacao_detalhe")
      return json({ id: LOC, ...(ficha.ciclo > 0 ? { ciclo: { revisao: ficha.revisao } } : {}) });
    if (!revisaoOk(cab)) return negar();
    if (rpc === "locacao_salvar_pre") return avancar(cab, { ok: true, faltando: [] });
    if (rpc === "locacao_documento_preparar") return json({ path: `${ORG}/${LOC}/${novo()}.pdf` });
    if (rpc === "locacao_documento_registrar") {
      if (!bucket.has(corpo._path)) return json({ message: "Arquivo não encontrado" }, 400);
      return avancar(cab, { id: novo() });
    }
    return negar();
  }
  const SIGN_UP = "/storage/v1/object/upload/sign/locacao-documentos/";
  if (rota.startsWith(SIGN_UP)) {
    const caminho = decodeURIComponent(rota.slice(SIGN_UP.length));
    if ((init?.method ?? req?.method) === "PUT") {
      bucket.add(caminho);
      return json({ Key: `locacao-documentos/${caminho}` });
    }
    if (!ehServico) return json({ statusCode: "403" }, 403);
    return json({ url: `/object/upload/sign/locacao-documentos/${caminho}?token=tok-${novo()}` });
  }
  externas++;
  return json({ statusCode: "404" }, 404);
});
vi.stubGlobal("fetch", fetchFalso);

const db = await import("@/lib/locacao-db");
const arquivo = () =>
  new File([new Uint8Array([37, 80, 68, 70])], "rg.pdf", { type: "application/pdf" });
const nomes = () => chamadas.map((c) => (c.modo ? `servico:${c.modo}` : c.rpc));

beforeEach(() => {
  ficha = { ciclo: 1, revisao: novo() };
  chamadas = [];
  reservas = new Map();
  bucket = new Set();
  negarProxima = null;
  externas = 0;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(executados).toBe(4);
});

describe("Locação F2 · cadeia do cliente locacao-db (supabase-js real, só rede fictícia)", () => {
  it("(a) salvarPre → preparar → reservar → registrar: cada passo usa só a sucessora devolvida", async () => {
    await db.detalheLocacao(LOC);
    const aba = ficha.revisao;
    expect(db.revisaoDaFicha(LOC)).toBe(aba);

    await db.salvarPreAnalise(LOC, { garantia: "caucao" });
    const aposSalvar = ficha.revisao; // revisao_ficha devolvida pelo salvar
    await db.anexarDocumento(LOC, "RG/CNH do locatário", arquivo());

    const porNome = (n: string) => chamadas.find((c) => c.rpc === n || c.modo === n)!;
    expect(porNome("locacao_salvar_pre").cab).toBe(aba); // revisão da aba
    expect(porNome("locacao_documento_preparar").cab).toBe(aposSalvar); // sucessora do salvar
    expect(porNome("upload").chave).toBe(aposSalvar); // reserva com a mesma revisão
    // O registro vai com a sucessora da reserva (exata em (a′)), nunca com a do salvar — sem releitura.
    expect(porNome("locacao_documento_registrar").cab).not.toBe(aposSalvar);
    expect(nomes()).toEqual([
      "locacao_detalhe",
      "locacao_salvar_pre",
      "locacao_documento_preparar",
      "servico:upload",
      "servico:consumir",
      "locacao_documento_registrar",
      "servico:liberar",
    ]);
    expect(chamadas.filter((c) => c.rpc === "locacao_detalhe")).toHaveLength(1);
    expect(chamadas.some((c) => c.modo === "consultar")).toBe(false);
    // A aba termina com a sucessora final (liberar com o cabeçalho exato), igual à do banco.
    expect(db.revisaoDaFicha(LOC)).toBe(ficha.revisao);
    expect(reservas.size).toBe(0);
    expect(bucket.size).toBe(1);
    expect(externas).toBe(0);
    executados++;
  });

  it("(a′) o registro usa exatamente a revisão devolvida pela reserva", async () => {
    await db.detalheLocacao(LOC);
    // Espiona a sucessora devolvida pelo serviço no momento da reserva.
    let daReserva: string | null = null;
    const original = fetchFalso.getMockImplementation()!;
    fetchFalso.mockImplementation(async (i, init) => {
      const r = await original(i, init);
      const c = chamadas.at(-1);
      if (c?.modo === "upload" && !daReserva) daReserva = ficha.revisao;
      return r;
    });
    try {
      await db.anexarDocumento(LOC, "RG/CNH do locatário", arquivo());
    } finally {
      fetchFalso.mockImplementation(original);
    }
    expect(daReserva).not.toBeNull();
    expect(chamadas.find((c) => c.rpc === "locacao_documento_registrar")!.cab).toBe(daReserva);
    expect(externas).toBe(0);
    executados++;
  });

  it("(b) 42501 encerra a intenção: uma chamada só, sem locacao_detalhe nem nova tentativa", async () => {
    await db.detalheLocacao(LOC);
    chamadas = [];
    negarProxima = "locacao_salvar_pre";
    await expect(db.salvarPreAnalise(LOC, { garantia: "caucao" })).rejects.toThrow(
      "Atualize a ficha",
    );
    expect(nomes()).toEqual(["locacao_salvar_pre"]);
    expect(db.revisaoDaFicha(LOC)).toBeNull();
    // 42501 no registro de um envio: uma tentativa, a reserva é liberada e não há releitura.
    await db.detalheLocacao(LOC);
    chamadas = [];
    negarProxima = "locacao_documento_registrar";
    await expect(db.anexarDocumento(LOC, "RG/CNH do locatário", arquivo())).rejects.toThrow();
    expect(nomes()).toEqual([
      "locacao_documento_preparar",
      "servico:upload",
      "servico:consumir",
      "locacao_documento_registrar",
      "servico:liberar",
    ]);
    expect(db.revisaoDaFicha(LOC)).toBeNull();
    expect(reservas.size).toBe(0);
    expect(externas).toBe(0);
    executados++;
  });

  it("(c) legado sem ciclo: sem x-locacao-revisao em nenhuma escrita e JSON legado inalterado", async () => {
    ficha.ciclo = 0;
    await db.detalheLocacao(LOC);
    expect(db.revisaoDaFicha(LOC)).toBeNull();
    const r = await db.salvarPreAnalise(LOC, { garantia: "caucao" });
    expect(r).toEqual({ ok: true, faltando: [] }); // sem revisao_ficha
    await db.anexarDocumento(LOC, "RG/CNH do locatário", arquivo());
    const doUsuario = chamadas.filter((c) => !c.modo);
    expect(doUsuario.map((c) => [c.rpc, c.cab])).toEqual([
      ["locacao_detalhe", null],
      ["locacao_salvar_pre", null],
      ["locacao_documento_preparar", null],
      ["locacao_documento_registrar", null],
    ]);
    expect(db.revisaoDaFicha(LOC)).toBeNull();
    expect(reservas.size).toBe(0);
    expect(externas).toBe(0);
    executados++;
  });
});
