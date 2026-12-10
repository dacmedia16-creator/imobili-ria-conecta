// @vitest-environment jsdom
/**
 * Ficha do colaborador — F3 "cartão completo" (cartão t_c4231a16; SPEC t_76608e99 §5 e §14 F3).
 * Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts) e da suíte F2 (FichaColaboradorCard.foto.route.test):
 * a ROTA REAL /ficha-colaboradores (guarda `beforeLoad` e componente reais, com a guarda REAL do layout
 * `_authenticated` antes) e o supabase-js REAL; só o `fetch` é falso e registra cada chamada com o token de quem age.
 * A medida móvel roda no Google Chrome a 390 px, na rota viva com o layout autenticado real (vite dev do repositório).
 *
 * O banco falso reproduz o porteiro de hoje (ficha_pode_ver_colaboradores / ficha_colaboradores_listar: staff, admin e
 * super_admin da organização da sessão; demais = false / 42501) e devolve as chaves da F1 (migration
 * 20270328180000_ficha_listar_cadastro.sql). A prova de que o banco REAL recorta por organização está na F1.
 *
 * TOTAL = 32 = 14 (7 campos × preenchido/vazio) + 2 (seções vazias somem) + 1 (Ainda sem preencher)
 *            + 1 (cobertura das chaves) + 1 (banco antigo) + 2 (página pessoal) + 1 (papel sem posicionamento)
 *            + 1 (sem senha/notificações/banco) + 1 (Chrome 390 px) + 3 (matriz +) + 4 (matriz −)
 *            + 1 (outra imobiliária / sem consulta extra).
 * Conferido no afterAll (it.skip, .only, filtro ou caso a menos derrubam a suíte).
 * Dados 100% fictícios; nenhum teste imprime nome, e-mail, telefone ou CPF.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { CHAVES_FORA_DO_CARTAO, secoesFicha, type Colaborador } from "@/lib/ficha-colaborador";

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
  teamLeader: { id: "a0000000-0000-4000-8000-000000000006", org: ORG_A, roles: ["team_leader"] },
  adminB: { id: "b0000000-0000-4000-8000-000000000001", org: ORG_B, roles: ["admin"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

// ---------------------------------------------------------------- colaboradores fictícios
const URL_SB = "https://exemplo-teste.supabase.co";
const V = {
  telefone: "(15) 90000-0001",
  cpf: "000.000.001-91",
  creci: "000001-F",
  remax_id: "630000001",
  pagina: "https://exemplo.test/pessoa-cheia",
  instagram: "https://instagram.com/pessoa.ficticia",
};
// Texto esperado de cada local, escrito à mão (oráculo independente de textoLocal/regionTypeLabel).
const LOCAL_1 = "Bairro Fictício — Bairro · Cidade Fictícia (Zona Sul)";
const LOCAL_2 = "Condomínio Modelo — Condomínio · Cidade Fictícia";
const NOME_CHEIO = "Pessoa Cheia";
const NOME_VAZIO = "Pessoa Vazia";
const NOME_JS = "Pessoa Link Estranho";
const NOME_STAFF = "Pessoa Do Escritorio";
const NOME_STAFF_COR = "Pessoa Do Escritorio Corretora";
const NOME_LONGO =
  "Pessoa Com Nome Muito Comprido Para Testar Quebra De Linha No Celular Silva Souza Oliveira";
const NOME_B = "Pessoa Somente B";

/** Os 7 campos novos da F3: rótulo no cartão, chave da RPC, valor da pessoa cheia e o vazio. */
const CAMPOS = [
  { rotulo: "Telefone / WhatsApp", chave: "telefone", valor: V.telefone },
  { rotulo: "CPF", chave: "cpf", valor: V.cpf },
  { rotulo: "CRECI", chave: "creci", valor: V.creci },
  { rotulo: "ID RE/MAX", chave: "remax_id", valor: V.remax_id },
  { rotulo: "Página pessoal", chave: "pagina_pessoal_url", valor: V.pagina },
  { rotulo: "Instagram", chave: "instagram_url", valor: V.instagram },
  { rotulo: "Local 1", chave: "posicionamento", valor: LOCAL_1 },
] as const;
const nomeSem = (chave: string) => `Pessoa Sem ${chave}`;
const CHAVES_NOVAS = [
  "cpf",
  "creci",
  "remax_id",
  "pagina_pessoal_url",
  "instagram_url",
  "posicionamento",
];

function cheia(id: string, nome: string): Record<string, unknown> {
  return {
    user_id: id,
    nome,
    email: `${id.slice(-4)}@example.test`,
    telefone: V.telefone,
    avatar_url: null,
    papeis: ["corretor"],
    equipes: ["Equipe Ficticia"],
    data_nascimento: "1990-03-12",
    comemora_aniversario: true,
    completa: true,
    cadastro_pendente: [],
    qtd_filhos: 2,
    filhos_faixas: ["0-5", "6-10"],
    tem_plano_saude: true,
    plano_saude: "Plano Ficticio",
    emergencia_nome: "Contato Ficticio",
    emergencia_parentesco: "Mãe",
    emergencia_telefone: "(15) 90000-0009",
    hospital_preferencia: "Hospital Ficticio",
    religiao: "Outra",
    preenchida_em: "2026-12-01T12:00:00Z",
    updated_at: "2026-12-09T12:00:00Z",
    cpf: V.cpf,
    creci: V.creci,
    remax_id: V.remax_id,
    pagina_pessoal_url: V.pagina,
    instagram_url: V.instagram,
    posicionamento: [
      {
        nome: "Bairro Fictício",
        tipo: "bairro",
        cidade: "Cidade Fictícia",
        uf: "SP",
        zona: "Zona Sul",
      },
      {
        nome: "Condomínio Modelo",
        tipo: "condominio",
        cidade: "Cidade Fictícia",
        uf: "SP",
        zona: null,
      },
    ],
  };
}
function vazia(id: string, nome: string): Record<string, unknown> {
  return {
    ...cheia(id, nome),
    telefone: null,
    equipes: [],
    data_nascimento: null,
    comemora_aniversario: null,
    completa: false,
    cadastro_pendente: ["telefone", "cpf"],
    qtd_filhos: null,
    filhos_faixas: [],
    tem_plano_saude: null,
    plano_saude: null,
    emergencia_nome: null,
    emergencia_parentesco: null,
    emergencia_telefone: null,
    hospital_preferencia: null,
    religiao: null,
    preenchida_em: null,
    updated_at: null,
    cpf: null,
    creci: null,
    remax_id: null,
    pagina_pessoal_url: null,
    instagram_url: null,
    posicionamento: [],
  };
}
function trocaDePapel(id: string, nome: string): Record<string, unknown> {
  return {
    ...vazia(id, nome),
    telefone: V.telefone,
    cpf: V.cpf,
    posicionamento: cheia(id, nome).posicionamento,
  };
}
function colaboradoresDa(org: string): Record<string, unknown>[] {
  if (org === ORG_B)
    return [{ ...cheia("c0000000-0000-4000-8000-0000000000b1", NOME_B), cpf: "000.000.009-99" }];
  const semCampo = CAMPOS.map((c, i) => ({
    ...cheia(`c0000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`, nomeSem(c.chave)),
    [c.chave]: c.chave === "posicionamento" ? [] : null,
  }));
  return [
    cheia("c0000000-0000-4000-8000-000000000001", NOME_CHEIO),
    vazia("c0000000-0000-4000-8000-000000000002", NOME_VAZIO),
    {
      ...cheia("c0000000-0000-4000-8000-000000000003", NOME_JS),
      pagina_pessoal_url: "javascript:alert(1)",
    },
    // Mesma pessoa em dois papéis: os MESMOS locais preenchidos (seleção antiga de quando era corretora).
    { ...trocaDePapel("c0000000-0000-4000-8000-000000000004", NOME_STAFF), papeis: ["staff"] },
    {
      ...trocaDePapel("c0000000-0000-4000-8000-000000000006", NOME_STAFF_COR),
      papeis: ["corretor"],
    },
    {
      ...cheia("c0000000-0000-4000-8000-000000000005", NOME_LONGO),
      email: `${"pessoa.com.email.bem.comprido".repeat(3)}@exemplo-de-dominio-longo.test`,
      cpf: "0000000000100000000001000000000010000000000",
      pagina_pessoal_url: `https://exemplo.test/${"caminho-sem-espaco-".repeat(8)}fim`,
      instagram_url: `https://instagram.com/${"perfil_sem_espaco_".repeat(5)}x`,
    },
    ...semCampo,
  ];
}

// ---------------------------------------------------------------- banco falso (mesmo para jsdom e Chrome)
type Chamada = { url: string; metodo: string; uid: string | null };
const estado = { chamadas: [] as Chamada[], externas: 0, versaoAntiga: false };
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
      let linhas = colaboradoresDa(pessoa.org);
      // Banco na versão anterior à F1: as chaves novas não vêm (D7).
      if (estado.versaoAntiga)
        linhas = linhas.map((l) =>
          Object.fromEntries(Object.entries(l).filter(([k]) => !CHAVES_NOVAS.includes(k))),
        );
      return {
        status: 200,
        body: { obrigatoria_a_partir_de: "2026-12-31T03:00:00Z", colaboradores: linhas },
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
async function abrirCartaoDe(nome: string) {
  const b = screen.getAllByTestId("ficha-abrir-card").find((e) => e.textContent === nome);
  if (!b) throw new Error("pessoa não está na lista");
  fireEvent.click(b);
  await esperar(20);
  expect(cartaoAberto()).not.toBeNull();
  return cartaoAberto()!;
}
/** Texto do <dd> do item com esse rótulo (null = o item não está no cartão). */
function item(cartao: HTMLElement, rotulo: string): HTMLElement | null {
  const dt = [...cartao.querySelectorAll("dt")].find((d) => d.textContent === rotulo);
  return (dt?.nextElementSibling as HTMLElement | null) ?? null;
}
const secoes = (cartao: HTMLElement) =>
  [...cartao.querySelectorAll('[data-testid="ficha-card-secao"]')].map((s) =>
    s.getAttribute("aria-label"),
  );
const rotulos = (cartao: HTMLElement) =>
  [...cartao.querySelectorAll("dt")].map((d) => d.textContent);
/** Nenhum item vazio nem com traço (regra de Denis: campo vazio é omitido). */
function semVazioNemTraco(cartao: HTMLElement) {
  for (const dd of cartao.querySelectorAll("dd")) {
    const t = (dd.textContent ?? "").trim();
    expect(t).not.toBe("");
    expect(t).not.toBe("—");
    expect(t).not.toBe("-");
  }
}
const faltando = (cartao: HTMLElement) =>
  cartao.querySelector('[data-testid="ficha-card-faltando"]')?.textContent ?? null;

// ---------------------------------------------------------------- Chrome 390 px (rota viva) — memorizado
type MedidaFicha = {
  caminho: string;
  medida: {
    viewportL: number;
    viewportA: number;
    cartaoEsq: number;
    cartaoDir: number;
    cartaoL: number;
    cartaoRolagemHorizontal: boolean;
    paginaRolagemHorizontal: boolean;
    colunas: number;
    secoes: string[];
    itensMedidos: number;
    foraDoCartao: number;
    transbordando: number;
    link: { esq: number; dir: number; alvo: string | null; rel: string | null } | null;
    temFaltando: boolean;
    transform: string;
  };
  errosPagina: string[];
};
async function medirNoChrome390(pessoa: Pessoa): Promise<MedidaFicha> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (req, res) => {
    for await (const _ of req) void _;
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    const r = banco(
      req.url ?? "/",
      uidDoAuth(req.headers.authorization),
      (req.headers.accept ?? "").includes("vnd.pgrst.object"),
    );
    res.writeHead(r.status, { "content-type": "application/json", ...cors });
    res.end(JSON.stringify(r.body));
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  const base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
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
      const p = spawn(process.execPath, [path.join(raiz, "e2e/ficha-completa-390/medir.mjs")], {
        cwd: raiz,
        env: {
          ...process.env,
          APP: app,
          SESSAO: JSON.stringify(sessaoDe(pessoa)),
          NOME_LONGO,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_FICHA ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_FICHA ") + 13).split("\n")[0]);
    if (json.erro) throw new Error(`medição no Chrome falhou: ${json.erro}`);
    return json;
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
/** Chaves da linha de cada colaborador no SQL da RPC, sem depender de quebra de linha ou espaços. */
function chavesDoContrato(sql: string): string[] {
  const ini = sql.indexOf("jsonb_build_object(", sql.indexOf("'colaboradores'"));
  const fim = sql.indexOf("FROM public.organization_members", ini);
  if (ini < 0 || fim < 0) throw new Error("corpo da RPC não encontrado");
  const corpo = sql
    .slice(ini, fim)
    // o objeto interno de cada local (nome, tipo, cidade…) não é chave da linha
    .replace(
      /'posicionamento'\s*,\s*coalesce\s*\([\s\S]*?'\[\]'::jsonb\s*\)/,
      "'posicionamento', x",
    );
  return [...corpo.matchAll(/'(\w+)'\s*,/g)].map((m) => m[1]);
}
/** Chaves que, trocadas sozinhas pelo valor da pessoa vazia, não mudam o que o cartão desenha. */
function semDestinoDe(chaves: string[]): string[] {
  const A = cheia("c0000000-0000-4000-8000-0000000000aa", NOME_CHEIO);
  const Z = vazia("c0000000-0000-4000-8000-0000000000bb", NOME_VAZIO);
  const desenho = (c: Record<string, unknown>) =>
    JSON.stringify(secoesFicha(c as unknown as Colaborador, {}));
  return chaves.filter((k) => {
    if (k in CHAVES_FORA_DO_CARTAO) return false;
    const outro = JSON.stringify(Z[k]) === JSON.stringify(A[k]) ? null : Z[k];
    return desenho({ ...A, [k]: outro }) === desenho(A);
  });
}

const TOTAL_ESPERADO = 32;
let executados = 0;
beforeEach(() => {
  estado.chamadas = [];
  estado.externas = 0;
  estado.versaoAntiga = false;
});
afterEach(() => cleanup());
afterAll(() => {
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe(
  "Ficha do colaborador F3 — cartão completo na rota real /ficha-colaboradores",
  { timeout: 240_000 },
  () => {
    // ---------------------------------------------------------------- 7 campos × (preenchido, vazio) = 14
    for (const campo of CAMPOS) {
      it(`P ${campo.rotulo}: preenchido aparece com o valor como foi gravado`, async () => {
        executados++;
        expect(await abrir(P.staff)).toBeNull();
        const c = await abrirCartaoDe(NOME_CHEIO);
        expect(item(c, campo.rotulo)?.textContent).toBe(campo.valor);
        if (campo.chave === "posicionamento") expect(item(c, "Local 2")?.textContent).toBe(LOCAL_2);
        semVazioNemTraco(c);
      });

      it(`V ${campo.rotulo}: vazio some, sem traço e sem rótulo (os outros campos continuam)`, async () => {
        executados++;
        await abrir(P.staff);
        const c = await abrirCartaoDe(nomeSem(campo.chave));
        expect(item(c, campo.rotulo)).toBeNull();
        expect(rotulos(c)).not.toContain(campo.rotulo);
        semVazioNemTraco(c);
        // Controle: só esse campo saiu; os outros seis novos continuam no cartão.
        for (const outro of CAMPOS.filter((o) => o.chave !== campo.chave))
          expect(item(c, outro.rotulo)?.textContent).toBe(outro.valor);
      });
    }

    // ---------------------------------------------------------------- seções vazias (2)
    it("S1 seção 'Links públicos' some quando página pessoal e Instagram estão vazios", async () => {
      executados++;
      await abrir(P.staff);
      expect(secoes(await abrirCartaoDe(NOME_CHEIO))).toContain("Links públicos");
      cleanup();
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_VAZIO);
      expect(secoes(c)).not.toContain("Links públicos");
      expect(c.textContent).not.toMatch(/Links públicos/);
      expect(secoes(c)).toContain("Dados gerais"); // controle: o cartão desenhou as seções com valor
    });

    it("S2 seção 'Meu posicionamento' some quando não há local", async () => {
      executados++;
      await abrir(P.staff);
      expect(secoes(await abrirCartaoDe(NOME_CHEIO))).toContain("Meu posicionamento");
      cleanup();
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_VAZIO);
      expect(secoes(c)).not.toContain("Meu posicionamento");
      expect(rotulos(c)).not.toContain("Local 1");
    });

    // ---------------------------------------------------------------- Ainda sem preencher (1)
    it("F 'Ainda sem preencher' lista exatamente os campos vazios (e não aparece na ficha cheia)", async () => {
      executados++;
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_VAZIO);
      expect(faltando(c)).toBe(
        "Ainda sem preencher: Telefone / WhatsApp, CPF, CRECI, ID RE/MAX, Página pessoal, Instagram, " +
          "Meu posicionamento, Nascimento, Religião, Filhos, Plano de saúde, Hospital de preferência, " +
          "Contato de emergência",
      );
      // Exceção da spec: pendências do cadastro aparecem mesmo assim (não é campo vazio, é o que falta).
      expect(item(c, "Pendências do cadastro")?.textContent).toBe("Telefone (WhatsApp), CPF");
      semVazioNemTraco(c);
      cleanup();
      await abrir(P.staff);
      const cheio = await abrirCartaoDe(NOME_CHEIO);
      expect(faltando(cheio)).toBeNull();
      expect(item(cheio, "Pendências do cadastro")?.textContent).toBe("Nenhuma");
    });

    // ---------------------------------------------------------------- cobertura das chaves (1)
    it("K toda chave do contrato VIGENTE da RPC tem destino em secoesFicha ou está na lista explícita de excluídas", () => {
      executados++;
      // Contrato vigente = a migration mais recente que (re)define a função, achada pelo nome do arquivo.
      const dir = path.join(process.cwd(), "supabase/migrations");
      const vigente = readdirSync(dir)
        .filter((n) => n.endsWith(".sql"))
        .sort()
        .filter((n) =>
          /FUNCTION\s+public\.ficha_colaboradores_listar\s*\(/i.test(
            readFileSync(path.join(dir, n), "utf8"),
          ),
        )
        .at(-1)!;
      expect(vigente).toBeTruthy();
      const sql = readFileSync(path.join(dir, vigente), "utf8");
      const chaves = chavesDoContrato(sql);
      expect(chaves.length).toBeGreaterThanOrEqual(25);
      expect(new Set(chaves).size).toBe(chaves.length);
      for (const k of [...CHAVES_NOVAS, "telefone", "religiao"]) expect(chaves).toContain(k);
      for (const k of chaves) expect(Object.keys(cheia("x", "x"))).toContain(k); // a fixture cobre a chave
      expect(semDestinoDe(chaves)).toEqual([]);
      // A lista de excluídas não guarda chave que a RPC não devolve mais.
      for (const k of Object.keys(CHAVES_FORA_DO_CARTAO)) expect(chaves).toContain(k);
      // Controle do próprio verificador: chave nova sem destino é acusada, na mesma linha de outra chave
      // e em linha própria (formatação não importa).
      const mesmaLinha = sql.replace(
        "'cpf', p.cpf,",
        "'cpf', p.cpf, 'chave_nova_ficticia', p.cpf,",
      );
      const linhaPropria = sql.replace(
        "'cpf', p.cpf,",
        "'cpf', p.cpf,\n          'chave_nova_ficticia', p.cpf,",
      );
      for (const variante of [mesmaLinha, linhaPropria]) {
        expect(variante).not.toBe(sql);
        const ch = chavesDoContrato(variante);
        expect(ch).toContain("chave_nova_ficticia");
        expect(semDestinoDe(ch)).toEqual(["chave_nova_ficticia"]);
      }
    });

    // ---------------------------------------------------------------- banco antigo (1)
    it("A banco na versão anterior (sem as chaves novas) não quebra: cartão abre com as seções de antes", async () => {
      executados++;
      estado.versaoAntiga = true;
      expect(await abrir(P.staff)).toBeNull();
      expect(screen.queryByText(/Não foi possível|erro/i)).toBeNull();
      const c = await abrirCartaoDe(NOME_CHEIO);
      expect(secoes(c)).toEqual([
        "Contato e cadastro",
        "Dados gerais",
        "Família e saúde",
        "Contato de emergência",
        "Ficha",
      ]);
      expect(item(c, "Telefone / WhatsApp")?.textContent).toBe(V.telefone); // telefone já vinha antes
      for (const r of ["CPF", "CRECI", "ID RE/MAX", "Página pessoal", "Instagram", "Local 1"])
        expect(item(c, r)).toBeNull();
      semVazioNemTraco(c);
    });

    // ---------------------------------------------------------------- página pessoal (2)
    it("L1 página pessoal https:// vira link que abre em nova aba com rel=noopener", async () => {
      executados++;
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_CHEIO);
      const a = item(c, "Página pessoal")!.querySelector("a")!;
      expect(a.getAttribute("href")).toBe(V.pagina);
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")?.split(" ")).toContain("noopener");
      // Instagram fica como texto, como foi digitado.
      expect(item(c, "Instagram")!.querySelector("a")).toBeNull();
    });

    it("L2 página pessoal javascript: aparece só como texto, sem link", async () => {
      executados++;
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_JS);
      const dd = item(c, "Página pessoal")!;
      expect(dd.textContent).toBe("javascript:alert(1)");
      expect(dd.querySelector("a")).toBeNull();
      expect(c.querySelector('a[href^="javascript"]')).toBeNull();
    });

    // ---------------------------------------------------------------- papel sem posicionamento (1)
    it("R papel sem posicionamento (staff) não mostra a seção nem cobra posicionamento/CRECI/links, mesmo com seleção antiga", async () => {
      executados++;
      // Positivo: com papel de corretor, os mesmos locais aparecem.
      await abrir(P.staff);
      const cor = await abrirCartaoDe(NOME_STAFF_COR);
      expect(secoes(cor)).toContain("Meu posicionamento");
      expect(item(cor, "Local 1")?.textContent).toBe(LOCAL_1);
      expect(item(cor, "Local 2")?.textContent).toBe(LOCAL_2);
      cleanup();
      // Negativo: mesma linha, mesmos locais, papel staff → a seção some.
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_STAFF);
      expect(secoes(c)).not.toContain("Meu posicionamento");
      for (const r of ["Local 1", "Local 2"]) expect(item(c, r)).toBeNull();
      expect(c.textContent).not.toContain("Bairro Fictício");
      expect(item(c, "CPF")?.textContent).toBe(V.cpf);
      const f = faltando(c) ?? "";
      for (const r of ["Meu posicionamento", "CRECI", "ID RE/MAX", "Página pessoal", "Instagram"])
        expect(f).not.toContain(r);
      expect(f).toContain("Nascimento"); // controle: a linha existe e lista o que vale para todos
    });

    // ---------------------------------------------------------------- fora do cartão (1)
    it("N nenhum rótulo de senha, notificações ou banco/PIX aparece", async () => {
      executados++;
      await abrir(P.staff);
      const c = await abrirCartaoDe(NOME_CHEIO);
      expect(c.textContent).not.toMatch(
        /senha|segurança|notifica|avisos de exclusividade|pix|agência|conta bancária|dados de pagamento/i,
      );
      expect(rotulos(c).length).toBeGreaterThanOrEqual(20); // controle: o cartão está cheio
    });

    // ---------------------------------------------------------------- Chrome 390 px (1)
    it("M390 Chrome 390 px (rota viva, layout real): sem rolagem lateral com CPF, e-mail, URL e nome longos", async () => {
      executados++;
      const r = await medirNoChrome390(P.staff);
      expect(r.errosPagina).toEqual([]);
      expect(r.caminho).toBe("/ficha-colaboradores");
      const m = r.medida;
      expect([m.viewportL, m.viewportA]).toEqual([390, 844]);
      expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(m.transform); // medido depois da animação
      expect(m.cartaoEsq).toBeGreaterThanOrEqual(0);
      expect(m.cartaoDir).toBeLessThanOrEqual(390);
      expect(m.cartaoRolagemHorizontal).toBe(false);
      expect(m.paginaRolagemHorizontal).toBe(false);
      expect(m.colunas).toBe(1);
      expect(m.secoes).toEqual([
        "Contato e cadastro",
        "Links públicos",
        "Meu posicionamento",
        "Dados gerais",
        "Família e saúde",
        "Contato de emergência",
        "Ficha",
      ]);
      expect(m.itensMedidos).toBeGreaterThanOrEqual(20);
      expect(m.foraDoCartao).toBe(0);
      expect(m.transbordando).toBe(0);
      expect(m.link).not.toBeNull();
      expect(m.link!.esq).toBeGreaterThanOrEqual(m.cartaoEsq);
      expect(m.link!.dir).toBeLessThanOrEqual(m.cartaoDir);
      expect(m.link!.alvo).toBe("_blank");
    });

    // ---------------------------------------------------------------- matriz: positivos (3)
    for (const [rotulo, pessoa] of [
      ["M+ staff", P.staff],
      ["M+ admin", P.admin],
      ["M+ super_admin", P.superAdmin],
    ] as const) {
      it(`${rotulo}: entra pela guarda real e vê CPF, CRECI, ID RE/MAX, links e posicionamento`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBeNull();
        expect(listar()).toHaveLength(1);
        expect(listar()[0].uid).toBe(pessoa.id);
        const c = await abrirCartaoDe(NOME_CHEIO);
        expect(item(c, "CPF")?.textContent).toBe(V.cpf);
        expect(item(c, "CRECI")?.textContent).toBe(V.creci);
        expect(item(c, "ID RE/MAX")?.textContent).toBe(V.remax_id);
        expect(item(c, "Página pessoal")?.textContent).toBe(V.pagina);
        expect(item(c, "Instagram")?.textContent).toBe(V.instagram);
        expect(item(c, "Local 1")?.textContent).toBe(LOCAL_1);
        expect(item(c, "Local 2")?.textContent).toBe(LOCAL_2);
      });
    }

    // ---------------------------------------------------------------- matriz: negativos (4)
    for (const [rotulo, pessoa, destino] of [
      ["M- corretor", P.corretor, "/dashboard"],
      ["M- gestor", P.gestor, "/dashboard"],
      ["M- team_leader", P.teamLeader, "/dashboard"],
      ["M- sem login", null, "/auth"],
    ] as const) {
      it(`${rotulo}: redirecionado e ficha_colaboradores_listar nem é chamada`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBe(destino);
        expect(listar()).toHaveLength(0);
        expect(document.querySelector('[data-testid="ficha-card"]')).toBeNull();
        expect(document.body.textContent).not.toContain(V.cpf);
      });
    }

    // ---------------------------------------------------------------- outra imobiliária / sem consulta extra (1)
    it("O outra imobiliária e sem consulta extra: só o que a RPC devolveu, uma chamada, nada de profiles/posicionamento de terceiros", async () => {
      executados++;
      await abrir(P.staff);
      expect(listar()).toHaveLength(1);
      const antes = estado.chamadas.length;
      const c = await abrirCartaoDe(NOME_CHEIO);
      expect(item(c, "CPF")?.textContent).toBe(V.cpf);
      expect(estado.chamadas.length).toBe(antes); // abrir o cartão não consulta nada
      expect(screen.getAllByTestId("ficha-abrir-card").map((e) => e.textContent)).not.toContain(
        NOME_B,
      );
      // Nenhuma leitura direta de dados de cadastro: profiles só a do próprio login (layout), nada de posicionamento.
      expect(
        estado.chamadas.some((x) => /corretor_positioning_regions|positioning_regions/.test(x.url)),
      ).toBe(false);
      for (const x of estado.chamadas.filter((x) => x.url.startsWith("/rest/v1/profiles")))
        expect(x.url).toContain(`eq.${P.staff.id}`);
      expect(estado.externas).toBe(0);
      cleanup();
      estado.chamadas = [];
      await abrir(P.adminB);
      expect(screen.getAllByTestId("ficha-abrir-card").map((e) => e.textContent)).toEqual([NOME_B]);
      expect(listar()[0].uid).toBe(P.adminB.id);
      const cb = await abrirCartaoDe(NOME_B);
      expect(item(cb, "CPF")?.textContent).toBe("000.000.009-99");
      expect(document.body.textContent).not.toContain(V.cpf);
    });
  },
);
