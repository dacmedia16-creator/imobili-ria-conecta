// @vitest-environment jsdom
/**
 * Ficha do colaborador — F2 "foto ampliável" (cartão t_edd1cdfe; SPEC t_76608e99 §6 e §14 F2).
 * Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts): a ROTA REAL /ficha-colaboradores (guarda `beforeLoad`
 * e componente reais, com a guarda REAL do layout `_authenticated` antes) e o supabase-js REAL; só o `fetch` é falso e
 * registra cada chamada com o token de quem age. A medida móvel roda no Google Chrome a 390 px, na rota viva com o
 * layout autenticado real (vite dev do repositório + o mesmo banco falso servindo também as fotos fictícias).
 *
 * O banco falso reproduz o porteiro de hoje (ficha_pode_ver_colaboradores / ficha_colaboradores_listar: staff, admin e
 * super_admin da organização da sessão; demais = false / 42501). A prova de que o banco REAL recorta por organização
 * fica na F1. Aqui se prova a TELA.
 *
 * TOTAL = 19 = 12 comportamento + 3 positivos da matriz + 3 negativos da matriz + 1 outra imobiliária.
 * Conferido no afterAll (it.skip, .only, filtro ou caso a menos derrubam a suíte).
 * Dados 100% fictícios; nenhum teste imprime nome, e-mail ou telefone.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

// ---------------------------------------------------------------- pessoas fictícias (matriz SPEC §8)
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
type Pessoa = { id: string; org: string; roles: string[] };
const P = {
  staff: { id: "a0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["staff"] },
  admin: { id: "a0000000-0000-4000-8000-000000000002", org: ORG_A, roles: ["admin"] },
  superAdmin: { id: "a0000000-0000-4000-8000-000000000003", org: ORG_A, roles: ["super_admin"] },
  corretor: { id: "a0000000-0000-4000-8000-000000000004", org: ORG_A, roles: ["corretor"] },
  gestor: { id: "a0000000-0000-4000-8000-000000000005", org: ORG_A, roles: ["gestor"] },
  adminB: { id: "b0000000-0000-4000-8000-000000000001", org: ORG_B, roles: ["admin"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

// ---------------------------------------------------------------- colaboradores fictícios
const URL_SB = "https://exemplo-teste.supabase.co";
const FOTO_OK = "/storage/v1/object/public/avatars/ficticio/ok.png";
const FOTO_QUEBRADA = "/storage/v1/object/public/avatars/ficticio/sumiu.png";
const NOME_COM_FOTO = "Pessoa Com Foto";
const NOME_SEM_FOTO = "Pessoa Sem Foto";
const NOME_FOTO_JS = "Pessoa Foto Estranha";
const NOME_QUEBRADA = "Pessoa Foto Quebrada";
const NOME_B = "Pessoa Somente B";
function linha(id: string, nome: string, avatar_url: string | null) {
  return {
    user_id: id,
    nome,
    email: `${id.slice(-4)}@example.test`,
    telefone: null,
    papeis: ["corretor"],
    equipes: [],
    data_nascimento: null,
    comemora_aniversario: null,
    completa: true,
    cadastro_pendente: [],
    qtd_filhos: 0,
    filhos_faixas: [],
    tem_plano_saude: false,
    plano_saude: null,
    emergencia_nome: null,
    emergencia_parentesco: null,
    emergencia_telefone: null,
    hospital_preferencia: null,
    religiao: null,
    preenchida_em: "2026-12-01T12:00:00Z",
    updated_at: "2026-12-01T12:00:00Z",
    avatar_url,
  };
}
/** `base` = de onde a foto é servida: o Supabase fictício (jsdom) ou o servidor local (Chrome). */
function colaboradoresDa(org: string, base: string) {
  if (org === ORG_B)
    return [linha("c0000000-0000-4000-8000-0000000000b1", NOME_B, `${base}${FOTO_OK}`)];
  return [
    linha("c0000000-0000-4000-8000-000000000001", NOME_COM_FOTO, `${base}${FOTO_OK}?t=1`),
    linha("c0000000-0000-4000-8000-000000000002", NOME_SEM_FOTO, null),
    linha("c0000000-0000-4000-8000-000000000003", NOME_FOTO_JS, "javascript:alert(1)"),
    linha("c0000000-0000-4000-8000-000000000004", NOME_QUEBRADA, `${base}${FOTO_QUEBRADA}`),
  ];
}

// ---------------------------------------------------------------- banco falso (mesmo para jsdom e Chrome)
type Chamada = { url: string; metodo: string; uid: string | null };
const estado = { chamadas: [] as Chamada[], externas: 0 };
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (uid: string, exp: number) =>
  `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: uid, exp, role: "authenticated" })}.assinatura-ficticia`;
function uidDoAuth(auth: string | null | undefined): string | null {
  const partes = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}
const GESTAO = ["staff", "admin", "super_admin"];
function banco(
  caminho: string,
  uid: string | null,
  objeto: boolean,
  base: string,
): { status: number; body: unknown } {
  const pessoa = uid ? porId.get(uid) : undefined;
  const erro = (status: number, code: string, message: string) => ({
    status,
    body: { code, message, details: null, hint: null },
  });
  if (caminho.startsWith("/auth/v1/user")) {
    if (!pessoa) return { status: 401, body: { msg: "invalid jwt" } };
    return {
      status: 200,
      body: { id: pessoa.id, aud: "authenticated", role: "authenticated", email: "x@example.test" },
    };
  }
  if (caminho.startsWith("/auth/v1/")) return { status: 200, body: {} };
  if (caminho.startsWith("/rest/v1/user_roles"))
    return { status: 200, body: (pessoa?.roles ?? []).map((role) => ({ role })) };
  if (caminho.startsWith("/rest/v1/profiles")) {
    const p = pessoa
      ? {
          id: pessoa.id,
          ativo: true,
          nome: "Quem Age",
          telefone: null,
          avatar_url: null,
          organization_id: pessoa.org,
        }
      : null;
    return objeto
      ? p
        ? { status: 200, body: p }
        : erro(406, "PGRST116", "sem linha")
      : { status: 200, body: p ? [p] : [] };
  }
  if (caminho.startsWith("/rest/v1/rpc/")) {
    const rpc = caminho.slice("/rest/v1/rpc/".length).split("?")[0];
    if (!pessoa) return erro(401, "42501", "permission denied");
    const gestao = pessoa.roles.some((r) => GESTAO.includes(r));
    if (rpc === "is_platform_super_admin") return { status: 200, body: false };
    if (rpc === "current_org_id") return { status: 200, body: pessoa.org };
    if (rpc === "ficha_minha_situacao") return { status: 200, body: { aplica: false } };
    if (rpc === "ficha_pode_ver_colaboradores") return { status: 200, body: gestao };
    if (rpc === "ficha_colaboradores_listar") {
      if (!gestao) return erro(403, "42501", "Sem permissao");
      return {
        status: 200,
        body: {
          obrigatoria_a_partir_de: "2026-12-31T03:00:00Z",
          colaboradores: colaboradoresDa(pessoa.org, base),
        },
      };
    }
    return { status: 200, body: null };
  }
  return objeto ? erro(406, "PGRST116", "sem linha") : { status: 200, body: [] };
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return new Response("{}", { status: 404 });
  }
  const caminho = url.slice(URL_SB.length);
  const uid = uidDoAuth(new Headers(init?.headers).get("authorization"));
  estado.chamadas.push({ url: caminho, metodo: init?.method ?? "GET", uid });
  const r = banco(
    caminho,
    uid,
    (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object"),
    URL_SB,
  );
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// Sessão do supabase-js (o papel do localStorage do navegador).
const CHAVE_SESSAO = "sb-teste-auth-token";
const guardado = new Map<string, string>();
const armazenamentoSessao = {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => void guardado.set(k, v),
  removeItem: (k: string) => void guardado.delete(k),
};
function sessaoDe(pessoa: Pessoa) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: tokenDe(pessoa.id, exp),
    refresh_token: `refresh-ficticio-${pessoa.id.slice(-2)}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: pessoa.id,
      aud: "authenticated",
      role: "authenticated",
      email: "x@example.test",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    },
  };
}
async function entrarComo(pessoa: Pessoa | null) {
  guardado.clear();
  const { clearRouteAccessCache } = await import("@/lib/route-access");
  const { clearPlatformStateCache } = await import("@/lib/platform-context");
  clearPlatformStateCache();
  clearRouteAccessCache();
  if (pessoa) guardado.set(CHAVE_SESSAO, JSON.stringify(sessaoDe(pessoa)));
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: {
        persistSession: true,
        storage: armazenamentoSessao,
        storageKey: CHAVE_SESSAO,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});
// Roteador: createFileRoute devolve as opções REAIS (beforeLoad, componente); redirect vira objeto lançado.
vi.mock("@tanstack/react-router", async () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Outlet: () => null,
  Link: ({ children }: { children?: ReactNode }) => children,
  useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
  useNavigate: () => vi.fn(),
  redirect: (destino: { to: string }) => ({ redirecionaPara: destino.to }),
}));
vi.mock("@/lib/user-impersonation.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user-impersonation.functions")>()),
  restoreOperationalImpersonation: vi.fn(),
}));

// ---------------------------------------------------------------- ajudantes
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const listar = () =>
  estado.chamadas.filter((c) => c.url.startsWith("/rest/v1/rpc/ficha_colaboradores_listar"));

/** Guarda REAL do layout _authenticated e depois a da rota. null = entra; senão, para onde manda. */
async function guarda(): Promise<string | null> {
  const [{ Route: Layout }, { Route: Rota }] = await Promise.all([
    import("@/routes/_authenticated/route"),
    import("@/routes/_authenticated/ficha-colaboradores"),
  ]);
  const bl = (r: unknown) =>
    (r as { options: { beforeLoad: (a: unknown) => Promise<unknown> } }).options.beforeLoad;
  try {
    await bl(Layout)({ location: { pathname: "/ficha-colaboradores" } });
    await bl(Rota)({ location: { pathname: "/ficha-colaboradores" } });
    return null;
  } catch (e) {
    const destino = (e as { redirecionaPara?: string }).redirecionaPara;
    if (!destino) throw e;
    return destino;
  }
}
async function abrir(pessoa: Pessoa | null): Promise<string | null> {
  await entrarComo(pessoa);
  const destino = await guarda();
  if (destino) return destino;
  const { Route } = await import("@/routes/_authenticated/ficha-colaboradores");
  render(
    createElement(
      (Route as unknown as { options: { component: ComponentType } }).options.component,
    ),
  );
  for (let i = 0; i < 80 && !document.querySelector('[data-testid="ficha-tabela"]'); i++)
    await esperar(25);
  await esperar(20);
  return null;
}
const cartaoAberto = () =>
  document.querySelector<HTMLElement>(
    '[role="dialog"][data-state="open"][data-testid="ficha-card"]',
  );
const fotoAberta = () =>
  document.querySelector<HTMLElement>(
    '[role="dialog"][data-state="open"][data-testid="ficha-foto-grande"]',
  );
async function abrirCartaoDe(nome: string) {
  const b = screen.getAllByTestId("ficha-abrir-card").find((e) => e.textContent === nome);
  if (!b) throw new Error("nome não está na lista");
  fireEvent.click(b);
  await esperar(20);
  expect(cartaoAberto()).not.toBeNull();
  return cartaoAberto()!;
}
const botaoFoto = () =>
  within(cartaoAberto()!).queryByRole("button", { name: /^Ampliar foto de / });
async function tocarFoto() {
  fireEvent.click(botaoFoto()!);
  await esperar(20);
}
async function teclaEsc() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", code: "Escape" });
  await esperar(20);
}

// ---------------------------------------------------------------- Chrome 390 px (rota viva) — memorizado
function png(w: number, h: number): Buffer {
  const pedaco = (tipo: string, dados: Buffer) => {
    const t = Buffer.concat([Buffer.from(tipo, "ascii"), dados]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(t) >>> 0);
    const n = Buffer.alloc(4);
    n.writeUInt32BE(dados.length);
    return Buffer.concat([n, t, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8 bits
  ihdr[9] = 2; // RGB
  const linhaPx = Buffer.alloc(1 + w * 3, 0x7f);
  linhaPx[0] = 0;
  const cru = Buffer.concat(Array.from({ length: h }, () => linhaPx));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pedaco("IHDR", ihdr),
    pedaco("IDAT", deflateSync(cru)),
    pedaco("IEND", Buffer.alloc(0)),
  ]);
}
type Alvo = {
  largura: number;
  altura: number;
  esquerda: number;
  direita: number;
  topo: number;
  base: number;
  livreParaToque: boolean;
};
type Jornada = {
  caminho: string;
  alvoFotoPequena: Alvo;
  nomeAcessivel: string | null;
  grande: {
    viewportL: number;
    viewportA: number;
    imgL: number;
    imgA: number;
    imgEsq: number;
    imgDir: number;
    imgTopo: number;
    imgBase: number;
    natural: [number, number];
    objectFit: string;
    transform: string;
    rolagemHorizontal: boolean;
  };
  alvoX: Alvo;
  depoisX: { cartao: boolean; grande: boolean; foco: string | null };
  depoisEsc: { cartao: boolean; grande: boolean; foco: string | null };
  depoisFora: { cartao: boolean; grande: boolean; foco: string | null };
  redeDuranteFoto: string[];
  quebrada: { frase: string | null; iniciais: string; temImg: boolean };
  alvoXQuebrada: Alvo;
  depoisQuebrada: { cartao: boolean; grande: boolean };
  errosPagina: string[];
  chamadasServidor: string[];
};
let jornadaMemo: Promise<Jornada> | null = null;
const jornada = () => (jornadaMemo ??= jornadaNoChrome390(P.staff));
async function jornadaNoChrome390(pessoa: Pessoa): Promise<Jornada> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const chamadasServidor: string[] = [];
  const imagem = png(400, 1200); // mais larga que 390 e mais alta que 85% de 844: as duas travas agem
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  let base = "";
  const servidor = http.createServer(async (req, res) => {
    for await (const _ of req) void _;
    const url = req.url ?? "/";
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    chamadasServidor.push(url.split("?")[0]);
    if (url.startsWith(FOTO_OK)) {
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store", ...cors });
      return res.end(imagem);
    }
    if (url.startsWith("/storage/")) {
      res.writeHead(404, { "content-type": "application/json", ...cors });
      return res.end("{}");
    }
    const r = banco(
      url,
      uidDoAuth(req.headers.authorization),
      (req.headers.accept ?? "").includes("vnd.pgrst.object"),
      base,
    );
    res.writeHead(r.status, { "content-type": "application/json", ...cors });
    res.end(JSON.stringify(r.body));
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const app = `http://127.0.0.1:${livre}`;
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: base,
    SUPABASE_URL: base,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    NODE_ENV: "development",
  };
  const vite = spawn(
    process.execPath,
    [
      path.join(raiz, "node_modules/vite/bin/vite.js"),
      "dev",
      "--port",
      String(livre),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 180000;
    for (;;) {
      // O `fetch` global está trocado pelo falso nesta suíte: a espera usa node:http direto.
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/ficha-colaboradores`, (s) => {
          s.resume();
          pronto((s.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/ficha-foto-390/medir.mjs")], {
        cwd: raiz,
        env: {
          ...process.env,
          APP: app,
          SESSAO: JSON.stringify(sessaoDe(pessoa)),
          COM_FOTO: NOME_COM_FOTO,
          FOTO_QUEBRADA: NOME_QUEBRADA,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_FOTO ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_FOTO ") + 12).split("\n")[0]);
    if (json.erro) throw new Error(`medição no Chrome falhou: ${json.erro}`);
    return { ...json, chamadasServidor };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}

// ---------------------------------------------------------------- suíte
const TOTAL_ESPERADO = 19;
let executados = 0;
beforeEach(() => {
  estado.chamadas = [];
  estado.externas = 0;
});
afterEach(() => cleanup());
afterAll(() => {
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe(
  "Ficha do colaborador F2 — foto ampliável na rota real /ficha-colaboradores",
  { timeout: 240_000 },
  () => {
    // ---------------------------------------------------------------- comportamento (12)
    it("C1 abre ao tocar na foto: foto grande por cima do cartão, com o nome embaixo", async () => {
      executados++;
      expect(await abrir(P.staff)).toBeNull();
      await abrirCartaoDe(NOME_COM_FOTO);
      expect(fotoAberta()).toBeNull();
      await tocarFoto();
      const g = fotoAberta();
      expect(g).not.toBeNull();
      const img = within(g!).getByTestId("ficha-foto-grande-img") as HTMLImageElement;
      expect(img.getAttribute("src")).toBe(`${URL_SB}${FOTO_OK}?t=1`); // a mesma URL do cartão
      expect(within(g!).getByRole("heading").textContent).toBe(NOME_COM_FOTO);
      expect(cartaoAberto()).not.toBeNull();
    });

    it("C2 fecha pelo X (botão 'Fechar foto')", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_COM_FOTO);
      await tocarFoto();
      fireEvent.click(within(fotoAberta()!).getByRole("button", { name: "Fechar foto" }));
      await esperar(20);
      expect(fotoAberta()).toBeNull();
    });

    it("C3 fecha por Esc", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_COM_FOTO);
      await tocarFoto();
      await teclaEsc();
      expect(fotoAberta()).toBeNull();
    });

    it("C4 fecha ao tocar fora da foto (fundo escuro); tocar na própria foto não fecha", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_COM_FOTO);
      await tocarFoto();
      fireEvent.click(within(fotoAberta()!).getByTestId("ficha-foto-grande-img"));
      await esperar(20);
      expect(fotoAberta()).not.toBeNull(); // na foto: continua
      fireEvent.click(fotoAberta()!); // no fundo
      await esperar(20);
      expect(fotoAberta()).toBeNull();
    });

    it("C5 fechar a foto (X, Esc e toque fora) não fecha o cartão", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_COM_FOTO);
      const fechar = [
        async () => {
          fireEvent.click(within(fotoAberta()!).getByRole("button", { name: "Fechar foto" }));
          await esperar(20);
        },
        teclaEsc,
        async () => {
          fireEvent.click(fotoAberta()!);
          await esperar(20);
        },
      ];
      for (const f of fechar) {
        await tocarFoto();
        expect(fotoAberta()).not.toBeNull();
        await f();
        expect(fotoAberta()).toBeNull();
        expect(cartaoAberto()).not.toBeNull();
      }
      // Controle: com a foto fechada, Esc agora fecha o cartão (o Esc anterior foi só da foto).
      await teclaEsc();
      expect(cartaoAberto()).toBeNull();
    });

    it("C6 sem foto: a foto pequena (iniciais) não é botão e nada abre", async () => {
      executados++;
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_SEM_FOTO);
      expect(botaoFoto()).toBeNull();
      expect(within(c).queryAllByRole("button", { name: /foto/i })).toHaveLength(0);
      const av = within(c).getByTestId("ficha-card-avatar");
      expect(av.closest("button")).toBeNull();
      fireEvent.click(av);
      await esperar(20);
      expect(fotoAberta()).toBeNull();
      expect(within(c).getByRole("img", { name: NOME_SEM_FOTO }).textContent).toBe("PF");
    });

    it("C7 URL javascript:/não-http não vira botão nem vai para nenhum src", async () => {
      executados++;
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_FOTO_JS);
      expect(botaoFoto()).toBeNull();
      const av = within(c).getByTestId("ficha-card-avatar");
      expect(av.closest("button")).toBeNull();
      fireEvent.click(av);
      await esperar(20);
      expect(fotoAberta()).toBeNull();
      expect(document.body.innerHTML).not.toContain("javascript:");
    });

    it("C8 foto que falha ao carregar mostra as iniciais grandes e 'Não foi possível abrir a foto.' com o X", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_QUEBRADA);
      await tocarFoto();
      const g = fotoAberta()!;
      fireEvent.error(within(g).getByTestId("ficha-foto-grande-img"));
      await esperar(20);
      expect(within(g).queryByTestId("ficha-foto-grande-img")).toBeNull();
      expect(within(g).getByTestId("ficha-foto-erro").textContent).toBe(
        "Não foi possível abrir a foto.",
      );
      expect(within(g).getByRole("img", { name: NOME_QUEBRADA }).textContent).toBe("PQ");
      fireEvent.click(within(g).getByRole("button", { name: "Fechar foto" }));
      await esperar(20);
      expect(fotoAberta()).toBeNull();
      expect(cartaoAberto()).not.toBeNull();
    });

    it("C9 ao fechar a foto, o foco volta para a foto pequena", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_COM_FOTO);
      for (const fechar of ["x", "esc"] as const) {
        await tocarFoto();
        expect(fotoAberta()!.contains(document.activeElement)).toBe(true); // foco preso na foto aberta
        if (fechar === "x")
          fireEvent.click(within(fotoAberta()!).getByRole("button", { name: "Fechar foto" }));
        else fireEvent.keyDown(document.activeElement!, { key: "Escape", code: "Escape" });
        await esperar(50);
        expect(document.activeElement).toBe(botaoFoto());
      }
    });

    it("C10 o botão tem nome acessível 'Ampliar foto de <nome>'", async () => {
      executados++;
      await abrir(P.staff);
      await abrirCartaoDe(NOME_COM_FOTO);
      const b = within(cartaoAberto()!).getByRole("button", {
        name: `Ampliar foto de ${NOME_COM_FOTO}`,
      });
      expect(b.getAttribute("type")).toBe("button");
      expect(b.getAttribute("aria-haspopup")).toBe("dialog");
      expect(within(b).getByTestId("ficha-card-avatar")).toBeTruthy();
    });

    it("C11 Chrome 390 px (rota viva, layout real): X e foto pequena ≥ 44 px; imagem cabe em 100dvw × 85dvh; X/Esc/toque fora; foto quebrada", async () => {
      executados++;
      const r = await jornada();
      expect(r.errosPagina).toEqual([]);
      expect(r.caminho).toBe("/ficha-colaboradores");
      expect(r.nomeAcessivel).toBe(`Ampliar foto de ${NOME_COM_FOTO}`);
      for (const a of [r.alvoFotoPequena, r.alvoX, r.alvoXQuebrada]) {
        expect(a.largura).toBeGreaterThanOrEqual(44);
        expect(a.altura).toBeGreaterThanOrEqual(44);
        expect(a.esquerda).toBeGreaterThanOrEqual(0);
        expect(a.direita).toBeLessThanOrEqual(390);
        expect(a.topo).toBeGreaterThanOrEqual(0);
        expect(a.livreParaToque).toBe(true);
      }
      const g = r.grande;
      expect([g.viewportL, g.viewportA]).toEqual([390, 844]);
      expect(g.natural).toEqual([400, 1200]);
      expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(g.transform); // medido depois da animação
      expect(g.objectFit).toBe("contain");
      expect(g.imgL).toBeLessThanOrEqual(390);
      expect(g.imgA).toBeLessThanOrEqual(844 * 0.85 + 0.5);
      expect(g.imgA).toBeGreaterThan(844 * 0.85 - 2); // a foto cresce até o limite (não ficou miniatura)
      expect(g.imgEsq).toBeGreaterThanOrEqual(0);
      expect(g.imgDir).toBeLessThanOrEqual(390);
      expect(g.imgTopo).toBeGreaterThanOrEqual(0);
      expect(g.imgBase).toBeLessThanOrEqual(844);
      expect(g.rolagemHorizontal).toBe(false);
      for (const d of [r.depoisX, r.depoisEsc, r.depoisFora]) {
        expect(d).toEqual({ cartao: true, grande: false, foco: "ficha-card-foto-ampliar" });
      }
      expect(r.quebrada).toEqual({
        frase: "Não foi possível abrir a foto.",
        iniciais: "PQ",
        temImg: false,
      });
      expect(r.depoisQuebrada).toEqual({ cartao: true, grande: false });
    });

    it("C12 rota viva sem chamada de rede além da RPC e da imagem", async () => {
      executados++;
      // jsdom: uma única leitura (a RPC) e nada mais enquanto abre/fecha a foto.
      await abrir(P.staff);
      expect(listar()).toHaveLength(1);
      await abrirCartaoDe(NOME_COM_FOTO);
      const antes = estado.chamadas.length;
      await tocarFoto();
      await teclaEsc();
      await tocarFoto();
      fireEvent.click(fotoAberta()!);
      await esperar(20);
      expect(estado.chamadas.length).toBe(antes);
      expect(estado.externas).toBe(0);
      // Chrome: durante abrir/fechar a foto, a página só pede (no máximo) a própria imagem.
      const r = await jornada();
      // (A contagem exata da RPC é a do jsdom acima; no `vite dev` o StrictMode do React repete efeitos ao montar.)
      for (const u of r.redeDuranteFoto) expect(u).toBe(FOTO_OK);
      expect(r.redeDuranteFoto.some((u) => u.startsWith("/rest/") || u.startsWith("/auth/"))).toBe(
        false,
      );
      expect(
        r.chamadasServidor.filter(
          (u) => u.startsWith("/storage/") && u !== FOTO_OK && u !== FOTO_QUEBRADA,
        ),
      ).toEqual([]);
    });

    // ---------------------------------------------------------------- matriz: positivos (3)
    for (const [rotulo, pessoa] of [
      ["M+ staff", P.staff],
      ["M+ admin", P.admin],
      ["M+ super_admin", P.superAdmin],
    ] as const) {
      it(`${rotulo}: a guarda real deixa entrar, a RPC lê com o login de quem age e a foto amplia`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBeNull();
        expect(listar()).toHaveLength(1);
        expect(listar()[0].uid).toBe(pessoa.id);
        await abrirCartaoDe(NOME_COM_FOTO);
        await tocarFoto();
        expect(fotoAberta()).not.toBeNull();
      });
    }

    // ---------------------------------------------------------------- matriz: negativos (3)
    for (const [rotulo, pessoa, destino] of [
      ["M- corretor", P.corretor, "/dashboard"],
      ["M- gestor", P.gestor, "/dashboard"],
      ["M- sem login", null, "/auth"],
    ] as const) {
      it(`${rotulo}: redirecionado e ficha_colaboradores_listar nem é chamada`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBe(destino);
        expect(listar()).toHaveLength(0);
        expect(document.querySelector('[data-testid="ficha-card"]')).toBeNull();
        expect(screen.queryByRole("button", { name: /^Ampliar foto de / })).toBeNull();
      });
    }

    // ---------------------------------------------------------------- outra imobiliária (1)
    it("M outra imobiliária: a tela mostra só o que a RPC devolveu para a organização da sessão", async () => {
      executados++;
      await abrir(P.staff);
      const nomesA = screen.getAllByTestId("ficha-abrir-card").map((e) => e.textContent);
      expect(nomesA).toHaveLength(4);
      expect(nomesA).not.toContain(NOME_B);
      cleanup();
      estado.chamadas = [];
      await abrir(P.adminB);
      const nomesB = screen.getAllByTestId("ficha-abrir-card").map((e) => e.textContent);
      expect(nomesB).toEqual([NOME_B]);
      expect(listar()[0].uid).toBe(P.adminB.id);
      await abrirCartaoDe(NOME_B);
      await tocarFoto();
      expect(within(fotoAberta()!).getByRole("heading").textContent).toBe(NOME_B);
    });
  },
);
