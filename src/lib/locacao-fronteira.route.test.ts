// Kit modelo-rota-real (F2 · fronteira de assinatura). Server functions REAIS (locacao.functions,
// locacao-envio, links e pre-links), validadores reais, fronteira real (locacao-fronteira.server),
// cliente service_role real (client.server.ts) e supabase-js real dos usuários. Só a REDE é fictícia:
// um "banco" com o contrato F1 de locacao_ciclo_servico (reserva/consumir/liberar, revisão que avança,
// ocupada impede arquivar) e um bucket em memória. Nenhuma rede externa. O oráculo de autorização das RPCs
// é a suíte SQL F1; aqui provamos que o servidor não assina sem reserva e falha fechado no uso.
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://fronteira.invalid";
const SERVICO = "sb_secret_ficticia";
const PUB = "sb_publishable_ficticia";
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICO);

const ORG = "0a000000-0000-4000-8000-00000000000a";
const LOC = "10000000-0000-4000-8000-000000000001";
const TOKEN_LINK = "a".repeat(64);
const TOKEN_PRE = "b".repeat(64);

const matriz = [
  "Administrador",
  "Administrador principal",
  "Corretor responsável",
  "Outro corretor",
  "Gestora",
  "Contratos",
  "Vistoria",
  "Quem pediu",
  "Staff",
  "Financeiro global",
  "Financeiro só Locação",
  "Gestor líder",
  "Team Leader líder",
  "Gestor não líder",
  "TL não líder",
  "Jurídico",
  "Administrador de B",
  "Sem login",
  "Inativo",
  "Módulo desligado",
] as const;

// ------------------------------------------------------------------ createServerFn real (validador + handler)
let contextoAtual: { supabase: unknown; userId: string; claims: Record<string, unknown> } | null =
  null;
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    let autenticada = false;
    const b = {
      middleware: () => ((autenticada = true), b),
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data: unknown }) => {
          // Sem login = o middleware real lança antes do handler (só nas rotas autenticadas).
          if (autenticada && !contextoAtual)
            throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validar(data), context: contextoAtual });
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () =>
    new Request("https://app.invalid", { headers: { "cf-connecting-ip": "1.2.3.4" } }),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

// ------------------------------------------------------------------ "banco" fictício com o contrato F1
type Ficha = { arquivada: boolean; ciclo: number; revisao: string; modulo: boolean };
let ficha: Ficha;
let reservas = new Map<string, { ciclo: number; finalidade: string }>();
let bucket = new Map<string, Uint8Array>();
let registros: { rpc: string; path: unknown; cabecalho: string | null }[] = [];
let servico: { modo: string; chave: unknown; cabecalho: string | null }[] = [];
let assinaturas: { tipo: "upload" | "download"; caminho: string }[] = [];
let externas = 0;
let falharRegistro: false | "42501" = false;
let executados = 0;
const novo = () => crypto.randomUUID();

function jwt(n: number) {
  const sub = `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return [btoa('{"alg":"HS256"}'), btoa(JSON.stringify({ sub, exp: 4102444800 })), btoa("t")]
    .map((x) => x.replaceAll("=", ""))
    .join(".");
}
const subDe = (n: number) => `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const negar = () => json({ code: "42501", message: "Atualize a ficha antes de continuar." }, 403);

/** loc_ciclo.atual: com ciclo>0 ou cabeçalho enviado, só a revisão exata passa. */
const revisaoOk = (cab: string | null) => !(ficha.ciclo > 0 || cab) || cab === ficha.revisao;
const corretor = (auth: string | null) => auth === `Bearer ${jwt(3)}`;

function rpcServico(modo: string, chave: string | null, cab: string | null) {
  servico.push({ modo, chave, cabecalho: cab });
  if (ficha.arquivada || !ficha.modulo) return negar();
  if (modo === "consultar") return chave === null ? json({ revisao: ficha.revisao }) : negar();
  if (modo === "consumir") {
    const r = chave ? reservas.get(chave) : undefined;
    return r && r.ciclo === ficha.ciclo ? json({ ok: true }) : negar();
  }
  if (modo === "liberar") {
    if (!chave || !reservas.delete(chave)) return negar();
    const exata = cab === ficha.revisao;
    ficha.revisao = novo();
    return json(exata ? { ok: true, revisao_ficha: ficha.revisao } : { ok: true });
  }
  if (!["upload", "download", "ia", "assinatura", "link"].includes(modo) || chave !== ficha.revisao)
    return negar();
  const reserva = novo();
  reservas.set(reserva, { ciclo: ficha.ciclo, finalidade: modo });
  ficha.revisao = novo();
  return json(
    ["upload", "ia", "assinatura"].includes(modo)
      ? { reserva, revisao: ficha.revisao }
      : { reserva },
  );
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    externas++;
    return json({}, 599);
  }
  const h = new Headers(init?.headers);
  const auth = h.get("authorization");
  const ehServico = h.get("apikey") === SERVICO && !auth;
  const cab = h.get("x-locacao-revisao");
  const rota = url.slice(URL_SB.length).split("?")[0];
  const metodo = init?.method ?? "GET";
  const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  if (rota.startsWith("/rest/v1/rpc/")) {
    const nome = rota.slice("/rest/v1/rpc/".length);
    if (nome === "locacao_ciclo_servico")
      return ehServico ? rpcServico(corpo.modo, corpo.chave, cab) : negar();
    if (nome === "locacao_documento_preparar") {
      if (!corretor(auth) || ficha.arquivada || !revisaoOk(cab)) return negar();
      return json({ path: `${ORG}/${LOC}/${novo()}.pdf` });
    }
    if (nome === "locacao_documento_registrar") {
      registros.push({ rpc: nome, path: corpo._path, cabecalho: cab });
      if (falharRegistro === "42501" || !corretor(auth) || ficha.arquivada || !revisaoOk(cab))
        return negar();
      if (!bucket.has(corpo._path)) return json({ message: "Arquivo não encontrado" }, 400);
      ficha.revisao = novo();
      return json({ id: novo(), ...(cab ? { revisao_ficha: ficha.revisao } : {}) });
    }
    if (nome === "locacao_documento_ver")
      // Consulta interna autorizada (inclusive arquivada): só o corretor da ficha neste recorte.
      return corretor(auth) ? json({ path: `${ORG}/${LOC}/lido.pdf` }) : negar();
    if (nome === "locacao_link_preparar" || nome === "locacao_pre_link_preparar") {
      if (!ehServico) return negar();
      // link_validar do F1: ficha arquivada/encerrada → convite indisponível.
      if (ficha.arquivada) return json({ ok: false });
      const pasta = nome === "locacao_link_preparar" ? "locatario" : "pre-locatario";
      return json({ ok: true, path: `${ORG}/${LOC}/${pasta}/${novo()}.pdf` });
    }
    if (nome === "locacao_link_registrar" || nome === "locacao_pre_link_registrar") {
      registros.push({ rpc: nome, path: corpo._path, cabecalho: cab });
      if (!ehServico || ficha.arquivada) return json({ ok: false });
      return json({ ok: true });
    }
    return negar();
  }
  if (!rota.startsWith("/storage/v1/")) {
    externas++;
    return json({}, 404);
  }
  const SIGN_UP = "/storage/v1/object/upload/sign/locacao-documentos/";
  const SIGN_DL = "/storage/v1/object/sign/locacao-documentos/";
  const OBJ = "/storage/v1/object/locacao-documentos/";
  if (rota.startsWith(SIGN_UP) || rota.startsWith(SIGN_DL)) {
    if (!ehServico) return json({ statusCode: "403" }, 403);
    const caminho = decodeURIComponent(
      rota.slice((rota.startsWith(SIGN_UP) ? SIGN_UP : SIGN_DL).length),
    );
    assinaturas.push({ tipo: rota.startsWith(SIGN_UP) ? "upload" : "download", caminho });
    return json({ url: `/object/upload/sign/locacao-documentos/${caminho}?token=tok-${novo()}` });
  }
  if (rota.startsWith(OBJ) && metodo === "GET") {
    if (!ehServico) return json({ statusCode: "403" }, 403);
    return new Response(new Uint8Array([37, 80, 68, 70]), {
      headers: { "content-type": "application/pdf" },
    });
  }
  return json({ statusCode: "404" }, 404);
});
vi.stubGlobal("fetch", fetchFalso);

const fns = await import("@/lib/locacao.functions");
const { registrarEnvioLocacao, descartarEnvioLocacao } =
  await import("@/lib/locacao-envio.functions");
const links = await import("@/lib/locacao-links.functions");
const pre = await import("@/lib/locacao-pre-links.functions");
const { enviarArquivoConvite } = await import("@/lib/locacao-convite-envio");
type Fn<T = Record<string, unknown>> = (a: { data: unknown }) => Promise<T>;
const preparar = fns.prepararEnvioDocumentoLocacao as unknown as Fn<{
  path: string;
  token: string;
  selo: string;
}>;
const registrar = registrarEnvioLocacao as unknown as Fn<{ revisaoFicha: string | null }>;
const descartar = descartarEnvioLocacao as unknown as Fn;
const verDoc = fns.linkDocumentoLocacao as unknown as Fn<{ base64: string; tipo: string }>;

function loginComo(n: number | null) {
  if (n === null || n === 18) return void (contextoAtual = null);
  contextoAtual = {
    userId: subDe(n),
    claims: { sub: subDe(n), role: "authenticated" },
    supabase: createClient(URL_SB, PUB, {
      global: { headers: { Authorization: `Bearer ${jwt(n)}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}
/** Upload que o navegador faria com o token assinado (direto ao bucket). */
const subir = (path: string) => bucket.set(path, new Uint8Array([1]));
/** Arquivar do F1: ficha ocupada (reserva viva) não arquiva; arquivar avança a revisão. */
function arquivar() {
  if (reservas.size) return false;
  ficha.arquivada = true;
  ficha.revisao = novo();
  return true;
}
function reabrir() {
  ficha.arquivada = false;
  ficha.ciclo++;
  ficha.revisao = novo();
}
const doc = { tipo: "documento", item: "RG/CNH do locatário", nome: "rg.pdf" };

beforeEach(() => {
  ficha = { arquivada: false, ciclo: 1, revisao: novo(), modulo: true };
  reservas = new Map();
  bucket = new Map();
  registros = [];
  servico = [];
  assinaturas = [];
  externas = 0;
  falharRegistro = false;
  contextoAtual = null;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(executados).toBe(26);
});

describe("Locação F2 · fronteira de assinatura: rotas reais, só rede fictícia", () => {
  // 20 × 1: ficha ARQUIVADA — nenhum ator (nem o corretor, nem sem login) obtém URL nova nem reserva.
  matriz.forEach((papel, i) => {
    const n = i + 1;
    it(`arquivada, sem URL nova: ${papel}`, async () => {
      ficha.arquivada = true;
      if (n === 20) ficha.modulo = false;
      loginComo(n);
      const rev = ficha.revisao;
      await expect(
        preparar({ data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: rev } }),
      ).rejects.toThrow();
      expect(assinaturas).toEqual([]);
      expect(servico.filter((s) => s.modo !== "consultar")).toEqual([]);
      expect(reservas.size).toBe(0);
      expect(registros).toEqual([]);
      expect(externas).toBe(0);
      executados++;
    });
  });

  it("cadeia ativa: preparar → reserva com a revisão da aba → assinar → registrar com a sucessora → liberar", async () => {
    loginComo(3);
    const aba = ficha.revisao;
    const p = await preparar({
      data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: aba },
    });
    expect(Object.keys(p).sort()).toEqual(["path", "selo", "token"]); // reserva nunca em claro
    expect(p.selo).not.toContain([...reservas.keys()][0]);
    expect(servico).toEqual([{ modo: "upload", chave: aba, cabecalho: null }]);
    const sucessoraReserva = ficha.revisao;
    expect(assinaturas).toEqual([{ tipo: "upload", caminho: p.path }]);
    subir(p.path);
    const r = await registrar({ data: { locacaoId: LOC, selo: p.selo, registro: doc } });
    // Registro com a sucessora da reserva (sem releitura), consumo antes e liberação depois.
    expect(registros).toEqual([
      { rpc: "locacao_documento_registrar", path: p.path, cabecalho: sucessoraReserva },
    ]);
    expect(servico.map((s) => s.modo)).toEqual(["upload", "consumir", "liberar"]);
    expect(reservas.size).toBe(0);
    expect(r.revisaoFicha).toBe(ficha.revisao);
    expect(servico.some((s) => s.modo === "consultar")).toBe(false);
    // O mesmo selo não registra de novo: a reserva foi drenada (URL já emitida não ganha 2º registro).
    await expect(
      registrar({ data: { locacaoId: LOC, selo: p.selo, registro: doc } }),
    ).rejects.toThrow("Atualize a ficha");
    expect(registros).toHaveLength(1);
    expect(externas).toBe(0);
    executados++;
  });

  it("drenagem: com envio em curso a ficha não arquiva; 42501 no registro libera, sem retry nem releitura", async () => {
    loginComo(3);
    const p = await preparar({
      data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: ficha.revisao },
    });
    expect(arquivar()).toBe(false); // ocupada: a reserva viva impede arquivar
    subir(p.path);
    falharRegistro = "42501";
    await expect(
      registrar({ data: { locacaoId: LOC, selo: p.selo, registro: doc } }),
    ).rejects.toThrow("Atualize a ficha");
    expect(registros).toHaveLength(1); // uma tentativa só
    expect(servico.map((s) => s.modo)).toEqual(["upload", "consumir", "liberar"]);
    expect(servico.some((s) => s.modo === "consultar")).toBe(false);
    expect(reservas.size).toBe(0);
    expect(arquivar()).toBe(true); // drenado → arquiva
    // Upload que falhou no navegador: descartar drena a reserva pelo selo.
    ficha.arquivada = false;
    const p2 = await preparar({
      data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: ficha.revisao },
    });
    expect(reservas.size).toBe(1);
    await descartar({ data: { locacaoId: LOC, selo: p2.selo } });
    expect(reservas.size).toBe(0);
    expect(externas).toBe(0);
    executados++;
  });

  it("links públicos (dois tipos): reserva antes de assinar; arquivada não assina e o uso do convite antigo é recusado", async () => {
    for (const [mod, prep, reg, desc, token] of [
      [
        links,
        "prepararArquivoLinkLocacao",
        "registrarArquivoLinkLocacao",
        "descartarArquivoLinkLocacao",
        TOKEN_LINK,
      ],
      [
        pre,
        "prepararArquivoLinkPreLocacao",
        "registrarArquivoLinkPreLocacao",
        "descartarArquivoLinkPreLocacao",
        TOKEN_PRE,
      ],
    ] as const) {
      ficha = { arquivada: false, ciclo: 1, revisao: novo(), modulo: true };
      servico = [];
      assinaturas = [];
      registros = [];
      const fp = (mod as Record<string, unknown>)[prep] as Fn<{
        ok: boolean;
        path?: string;
        selo?: string;
      }>;
      const fr = (mod as Record<string, unknown>)[reg] as Fn<{ ok: boolean }>;
      const dados = prep.includes("Pre")
        ? { token, ext: "pdf" }
        : { token, item: "RG", ext: "pdf" };
      const p = await fp({ data: dados });
      expect(p.ok).toBe(true);
      expect(servico.map((s) => s.modo)).toEqual(["consultar", "upload"]);
      expect(assinaturas).toHaveLength(1);
      subir(p.path!);
      expect(await fr({ data: { token, path: p.path, nome: "a.pdf", selo: p.selo } })).toEqual({
        ok: true,
      });
      expect(servico.map((s) => s.modo)).toEqual(["consultar", "upload", "consumir", "liberar"]);
      // Selo de outro convite ou com caminho trocado: recusa sem tocar o banco.
      expect(
        await fr({ data: { token: "c".repeat(64), path: p.path, nome: "a.pdf", selo: p.selo } }),
      ).toEqual({ ok: false });
      // Upload que falha no navegador (subcaso): o chamador real das duas rotas públicas
      // (enviarArquivoConvite) com supabase-js real descarta pelo selo → zero reservas, ficha arquivável.
      const fd = (mod as Record<string, unknown>)[desc] as Fn<{ ok: boolean }>;
      const anon = createClient(URL_SB, PUB, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      // Descarte com outro token ou caminho trocado não libera a reserva de ninguém.
      const solto = await fp({ data: dados });
      expect(reservas.size).toBe(1);
      expect(
        await fd({ data: { token: "c".repeat(64), path: solto.path, selo: solto.selo } }),
      ).toEqual({ ok: false });
      expect(
        await fd({ data: { token, path: `${ORG}/${LOC}/outro.pdf`, selo: solto.selo } }),
      ).toEqual({ ok: false });
      expect(reservas.size).toBe(1);
      expect(arquivar()).toBe(false); // ocupada
      expect(await fd({ data: { token, path: solto.path, selo: solto.selo } })).toEqual({
        ok: true,
      });
      expect(reservas.size).toBe(0);
      servico = [];
      const antesReg = registros.length;
      await expect(
        enviarArquivoConvite({
          preparar: () => fp({ data: dados }),
          subir: (path, t) =>
            anon.storage
              .from("locacao-documentos")
              .uploadToSignedUrl(path, t, new Blob(["x"]), { contentType: "application/pdf" }),
          registrar: (path, selo) => fr({ data: { token, path, nome: "a.pdf", selo } }),
          descartar: (path, selo) => fd({ data: { token, path, selo } }),
        }),
      ).rejects.toThrow("Não foi possível enviar o arquivo.");
      expect(servico.map((s) => s.modo)).toEqual(["consultar", "upload", "liberar"]);
      expect(registros).toHaveLength(antesReg); // nada registrado
      expect(reservas.size).toBe(0);
      // Ficha arquivada: o convite antigo não obtém URL nova nem registra.
      expect(arquivar()).toBe(true);
      servico = [];
      assinaturas = [];
      expect(await fp({ data: dados })).toEqual({ ok: false });
      expect(assinaturas).toEqual([]);
      expect(servico).toEqual([]);
      expect(await fr({ data: { token, path: p.path, nome: "a.pdf", selo: p.selo } })).toEqual({
        ok: false,
      });
      expect(registros).toHaveLength(1);
    }
    expect(externas).toBe(0);
    executados++;
  });

  it("reabrir não revalida: selo do ciclo anterior, vencido, de outra pessoa ou adulterado é recusado no uso", async () => {
    loginComo(3);
    const p = await preparar({
      data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: ficha.revisao },
    });
    subir(p.path);
    // Reserva drenada (descarte) → arquivar → reabrir (novo ciclo): o selo antigo não revive.
    await descartar({ data: { locacaoId: LOC, selo: p.selo } });
    expect(arquivar()).toBe(true);
    reabrir();
    servico = [];
    await expect(
      registrar({ data: { locacaoId: LOC, selo: p.selo, registro: doc } }),
    ).rejects.toThrow("Atualize a ficha");
    expect(registros).toEqual([]);
    expect(servico.map((s) => s.modo)).toEqual(["consumir", "liberar"]);
    // Revisão da aba anterior à reabertura: o preparo é recusado (42501), sem reserva nem URL.
    assinaturas = [];
    await expect(
      preparar({
        data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: crypto.randomUUID() },
      }),
    ).rejects.toThrow();
    expect(assinaturas).toEqual([]);
    // Selo de outra pessoa / adulterado / vencido: recusa antes de qualquer chamada.
    servico = [];
    const p2 = await preparar({
      data: { locacaoId: LOC, item: doc.item, ext: "pdf", revisao: ficha.revisao },
    });
    servico = [];
    loginComo(4);
    await expect(
      registrar({ data: { locacaoId: LOC, selo: p2.selo, registro: doc } }),
    ).rejects.toThrow();
    loginComo(3);
    const adulterado = p2.selo.slice(0, -3) + (p2.selo.endsWith("A") ? "BBB" : "AAA");
    await expect(
      registrar({ data: { locacaoId: LOC, selo: adulterado, registro: doc } }),
    ).rejects.toThrow();
    vi.useFakeTimers({ now: Date.now() + 3 * 60 * 60 * 1000 + 1, toFake: ["Date"] });
    await expect(
      registrar({ data: { locacaoId: LOC, selo: p2.selo, registro: doc } }),
    ).rejects.toThrow();
    vi.useRealTimers();
    expect(servico).toEqual([]);
    expect(registros).toEqual([]);
    expect(externas).toBe(0);
    executados++;
  });

  it("leitura interna autorizada continua em arquivada, sem URL assinada; quem não vê, não lê", async () => {
    ficha.arquivada = true;
    loginComo(3);
    const r = await verDoc({ data: { documentoId: crypto.randomUUID() } });
    expect(r.tipo).toBe("application/pdf");
    expect(Buffer.from(r.base64, "base64")).toEqual(Buffer.from([37, 80, 68, 70]));
    expect(assinaturas).toEqual([]); // nenhuma URL (nem de download) emitida
    expect(servico).toEqual([]); // leitura não reserva nem altera a ficha
    loginComo(4);
    await expect(verDoc({ data: { documentoId: crypto.randomUUID() } })).rejects.toThrow();
    loginComo(null);
    await expect(verDoc({ data: { documentoId: crypto.randomUUID() } })).rejects.toThrow(
      "Unauthorized",
    );
    expect(externas).toBe(0);
    executados++;
  });

  it("legado sem ciclo: sem cabeçalho no preparo e no registro, reserva pela revisão interna, retorno sem revisão", async () => {
    ficha.ciclo = 0;
    loginComo(3);
    const p = await preparar({ data: { locacaoId: LOC, item: doc.item, ext: "pdf" } });
    expect(servico.map((s) => [s.modo, s.cabecalho])).toEqual([
      ["consultar", null],
      ["upload", null],
    ]);
    subir(p.path);
    const r = await registrar({ data: { locacaoId: LOC, selo: p.selo, registro: doc } });
    expect(registros).toEqual([
      { rpc: "locacao_documento_registrar", path: p.path, cabecalho: null },
    ]);
    expect(r.revisaoFicha).toBeNull();
    expect(reservas.size).toBe(0);
    expect(externas).toBe(0);
    executados++;
  });
});
