// @vitest-environment jsdom
/**
 * Fatia 4 da SPEC t_1877a57d (item 5, §10 B1–B7), cartão t_41563569: dica "2 letras ou mais" na busca de
 * Vendas. Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts): a ROTA REAL (`vendas.index.tsx`,
 * componente montado) dentro do AuthProvider REAL, depois da guarda REAL do layout `_authenticated`
 * (beforeLoad), com o supabase-js REAL; só o `fetch` é falso e registra cada chamada à rede (com o token).
 *
 * A dica aparece só quando q.trim().length === 1. A regra de 2 letras continua no banco
 * (vendas_busca_corretor_ids, migration 20270328120000) e NÃO muda: a tela não chama essa função direto
 * e manda o termo como está (B5). Nenhum dado real: ids e textos fictícios.
 *
 * Matriz §6, linha "Dica da busca (item 5)" — um subcaso por célula:
 *   vê     → corretor (captador), outro corretor da mesma org, TL, gestor, admin, MAX (super-admin da
 *            plataforma dentro da imobiliária), Locação que hoje abre Vendas (locacao + corretor): B1.
 *   não vê → sem login (guarda manda para /auth) e só-Locação (guarda manda para /dashboard): B2.
 *   outra org → abre a PRÓPRIA Vendas (vê a dica), mas a consulta sai com o token dela e sem nenhum id de
 *            organização escolhido pela tela (B5). Quem filtra é a RLS/RPC do banco, que não muda; o
 *            isolamento já está provado na fronteira real pela suíte SQL
 *            supabase/tests/vendas_busca_nome_corretor.sql (c_org_a_nome_de_outra_org_0, c_cb_nome_igual_so_V5,
 *            c_ab_nome_org_a_0, c_d1_cb_so_proprio_org, anon_recusado:*, d1_anon_recusado).
 *
 * B7 mede em navegador de verdade: a tela renderizada a 390 px vai para o Chrome headless com o CSS REAL
 * do projeto (src/styles.css compilado pelo Tailwind) e o caso falha se a dica não estiver visível logo
 * abaixo do campo ou se houver rolagem horizontal. Um controle (dica alargada de propósito) precisa acusar
 * a rolagem, senão a própria medida é que está quebrada.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------- pessoas fictícias por célula da matriz
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
type Pessoa = { id: string; org: string; roles: string[]; superAdminPlataforma?: boolean };
const P = {
  captador: { id: "a0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["corretor"] },
  outroCorretor: { id: "a0000000-0000-4000-8000-000000000002", org: ORG_A, roles: ["corretor"] },
  tl: { id: "a0000000-0000-4000-8000-000000000003", org: ORG_A, roles: ["team_leader"] },
  gestor: { id: "a0000000-0000-4000-8000-000000000004", org: ORG_A, roles: ["gestor"] },
  adm: { id: "a0000000-0000-4000-8000-000000000005", org: ORG_A, roles: ["admin"] },
  // MAX: super-admin da plataforma, sem papel próprio na org; dentro da imobiliária ganha os papéis virtuais.
  max: {
    id: "a0000000-0000-4000-8000-000000000006",
    org: ORG_A,
    roles: [],
    superAdminPlataforma: true,
  },
  locacaoComVenda: {
    id: "a0000000-0000-4000-8000-000000000007",
    org: ORG_A,
    roles: ["locacao", "corretor"],
  },
  soLocacao: { id: "a0000000-0000-4000-8000-000000000008", org: ORG_A, roles: ["locacao"] },
  outraOrg: { id: "b0000000-0000-4000-8000-000000000009", org: ORG_B, roles: ["corretor"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = {
  url: string;
  metodo: string;
  corpo: Record<string, unknown> | null;
  uid: string | null;
};
const estado = {
  chamadas: [] as Chamada[],
  externas: 0,
  // true = a lista devolve 0 vendas quando há termo de busca.
  semResultadoNaBusca: false,
};

const hoje = new Date();
const dataNoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
const vendaFicticia = (uid: string) => ({
  id: "50000000-0000-4000-8000-000000000001",
  status: "rascunho",
  valor_negociado: 500000,
  imovel_id: null,
  codigo_interno: "C-FICT-1",
  corretor_captador: null,
  corretor_vendedor: null,
  updated_at: dataNoMes,
  created_at: dataNoMes,
  corretor_id: uid,
  modalidade: "venda",
  data_assinatura: null,
  data_venda: dataNoMes,
  corretores_ids: [uid],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (uid: string, exp: number) =>
  `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: uid, exp, role: "authenticated" })}.assinatura-ficticia`;
function uidDoToken(headers: HeadersInit | undefined): string | null {
  const auth = new Headers(headers).get("authorization") ?? "";
  const partes = auth.replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return json({}, 404);
  }
  const caminho = url.slice(URL_SB.length);
  const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  const uid = uidDoToken(init?.headers);
  estado.chamadas.push({ url: caminho, metodo: init?.method ?? "GET", corpo, uid });
  const pessoa = uid ? porId.get(uid) : undefined;
  if (caminho.startsWith("/rest/v1/user_roles")) {
    // Papéis do próprio token (o que a RLS de user_roles devolve a quem está logado).
    return json((pessoa?.roles ?? []).map((role) => ({ role })));
  }
  if (caminho.startsWith("/rest/v1/rpc/is_platform_super_admin"))
    return json(Boolean(pessoa?.superAdminPlataforma));
  if (caminho.startsWith("/rest/v1/rpc/platform_current_org")) {
    if (!pessoa?.superAdminPlataforma) return json(null);
    return json({
      organization_id: pessoa.org,
      organization_name: "Imobiliária Fictícia A",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
  }
  if (
    caminho.startsWith("/rest/v1/rpc/list_vendas_comerciais_paginadas") // inclui a _fila
  ) {
    const termo = (corpo?._q as string | null) ?? null;
    if (termo !== null && estado.semResultadoNaBusca)
      return json({ rows: [], total_count: 0, total_valor: 0 });
    return json({
      rows: [vendaFicticia(uid ?? P.captador.id)],
      total_count: 1,
      total_valor: 500000,
    });
  }
  if (caminho.startsWith("/rest/v1/rpc/vendas_busca_corretor_ids")) return json([]);
  if (caminho.startsWith("/rest/v1/rpc/")) return json([]);
  return json([]); // demais tabelas (perfis, histórico, equipes…): nada além do mínimo
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// Armazenamento da sessão do supabase-js (o mesmo papel do localStorage do navegador).
const CHAVE_SESSAO = "sb-teste-auth-token";
const guardado = new Map<string, string>();
const armazenamentoSessao = {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => void guardado.set(k, v),
  removeItem: (k: string) => void guardado.delete(k),
};
function entrarComo(pessoa: Pessoa | null) {
  guardado.clear();
  if (!pessoa) return;
  const exp = Math.floor(Date.now() / 1000) + 3600;
  guardado.set(
    CHAVE_SESSAO,
    JSON.stringify({
      access_token: tokenDe(pessoa.id, exp),
      refresh_token: `refresh-ficticio-${pessoa.id}`,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: exp,
      user: {
        id: pessoa.id,
        aud: "authenticated",
        role: "authenticated",
        email: `pessoa-${pessoa.id.slice(-2)}@example.test`,
        app_metadata: {},
        user_metadata: {},
        created_at: dataNoMes,
      },
    }),
  );
}

// Cliente do app = supabase-js REAL com chave pública fictícia; só a rede é o fetch falso.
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

// Roteador: createFileRoute devolve as opções (componente e beforeLoad REAIS); redirect vira um objeto
// lançado que o teste lê. As telas do layout (menu, porteiros) não entram: o teste roda a guarda dele.
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
  Outlet: () => null,
  useRouter: () => ({ invalidate: vi.fn() }),
  redirect: (destino: { to: string }) => ({ redirecionaPara: destino.to }),
}));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/CompletarPerfil", () => ({
  CompletarPerfilGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ficha/FichaColaboradorGate", () => ({
  FichaColaboradorGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ComemoraAniversarioPergunta", () => ({
  ComemoraAniversarioPergunta: () => null,
}));
// Função de servidor do "voltar ao super-admin": não é usada aqui e não roda no jsdom.
vi.mock("@/lib/user-impersonation.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user-impersonation.functions")>()),
  restoreOperationalImpersonation: vi.fn(),
}));

// ---------------------------------------------------------------- ajudantes
const DICA = "Para buscar pelo nome do corretor, digite 2 letras ou mais.";
const ROTULO = "Buscar por código, imóvel, endereço, bairro, cliente ou corretor";
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const chamadasLista = () =>
  estado.chamadas.filter(
    (c) =>
      c.url.startsWith("/rest/v1/rpc/list_vendas_comerciais_paginadas") &&
      c.corpo?._page_size !== 1, // pageSize 1 = contagem do atalho "Sua vez"
  );
const carregando = () => !!document.querySelector('[aria-label="Carregando vendas"]');

/** Roda a guarda REAL do layout _authenticated para /vendas: null = entra; senão, para onde manda. */
async function guardaVendas(): Promise<string | null> {
  const { Route } = await import("./route");
  const beforeLoad = (
    Route as unknown as {
      options: { beforeLoad: (a: { location: { pathname: string } }) => Promise<void> };
    }
  ).options.beforeLoad;
  try {
    await beforeLoad({ location: { pathname: "/vendas" } });
    return null;
  } catch (e) {
    const destino = (e as { redirecionaPara?: string }).redirecionaPara;
    if (!destino) throw e;
    return destino;
  }
}

/** Entra como a pessoa, passa pela guarda real e, se ela deixar, monta Vendas no AuthProvider real. */
async function abrirTela(pessoa: Pessoa | null = P.captador): Promise<string | null> {
  entrarComo(pessoa);
  const destino = await guardaVendas();
  if (destino) return destino;
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("./vendas.index"),
    import("@/lib/auth"),
  ]);
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(AuthProvider, null, createElement(Tela)));
  for (let i = 0; i < 80; i++) {
    await esperar(100);
    if (!carregando() && chamadasLista().some((c) => c.uid === pessoa?.id)) break;
  }
  await esperar(300);
  return null;
}

async function buscar(termo: string) {
  fireEvent.change(screen.getByLabelText(ROTULO), { target: { value: termo } });
  const esperado = termo.trim() || null;
  for (let i = 0; i < 40; i++) {
    await esperar(100);
    if (chamadasLista().at(-1)?.corpo?._q === esperado && !carregando()) break;
  }
  await esperar(200);
  // A consulta REAL desta busca chegou à rede com o termo aparado (prova que a rota rodou de verdade).
  expect(chamadasLista().at(-1)?.corpo?._q).toBe(esperado);
}

function celular390() {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  window.matchMedia = ((query: string) => ({
    matches: /max-width:\s*767px/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

// ---------------------------------------------------------------- medida em Chrome real (B7)
type Medida = {
  viewport: number;
  clientWidth: number;
  scrollWidth: number;
  dica: { w: number; h: number; top: number; left: number; right: number; bottom: number };
  campoBottom: number;
  visivel: boolean;
  abaixoDoCampo: boolean;
  texto: string;
};

/** CSS real do projeto: src/styles.css compilado pelo Tailwind com as classes presentes na tela. */
async function cssReal(html: string): Promise<string> {
  const { compile } = await import("@tailwindcss/node");
  const raiz = process.cwd();
  const fonte = readFileSync(path.join(raiz, "src/styles.css"), "utf8");
  const compilador = await compile(fonte, {
    base: path.join(raiz, "src"),
    onDependency: () => {},
  });
  const classes = new Set<string>();
  for (const m of html.matchAll(/class="([^"]*)"/g))
    for (const c of m[1].split(/\s+/)) if (c) classes.add(c.replace(/&amp;/g, "&"));
  return compilador.build([...classes]);
}

const CHROME = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
].find((c) => existsSync(c));

/** Mede no Chrome headless, a 390 px, a tela renderizada (dentro da moldura do AppShell no celular). */
function medirNoChrome(corpoHtml: string, css: string): Medida {
  if (!CHROME) throw new Error("Chrome não encontrado: B7 precisa de navegador real (não pula).");
  // Moldura do conteúdo no celular, igual ao AppShell (<main><div class="mx-auto max-w-6xl p-4 md:p-8">).
  const interno = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main id="conteudo-principal"><div class="mx-auto max-w-6xl p-4 md:p-8">${corpoHtml}</div></main></body></html>`;
  const medir = `window.addEventListener('load', () => {
    const f = document.querySelector('iframe'), d = f.contentDocument, w = f.contentWindow;
    const dica = d.querySelector('[data-testid="vendas-busca-dica"]');
    const campo = d.querySelector('[data-testid="vendas-busca"]');
    const out = document.querySelector('output');
    if (!dica || !campo) { out.textContent = JSON.stringify({ erro: 'sem dica ou campo' }); return; }
    const a = dica.getBoundingClientRect(), b = campo.getBoundingClientRect(), c = w.getComputedStyle(dica);
    const viewport = w.innerWidth, cw = d.documentElement.clientWidth, sw = d.documentElement.scrollWidth;
    const visivel = a.width > 0 && a.height > 0 && c.visibility === 'visible' && c.display !== 'none'
      && Number(c.opacity) > 0 && a.left >= 0 && a.right <= cw;
    out.textContent = JSON.stringify({ viewport, clientWidth: cw, scrollWidth: sw,
      dica: { w: a.width, h: a.height, top: a.top, left: a.left, right: a.right, bottom: a.bottom },
      campoBottom: b.bottom, visivel, abaixoDoCampo: a.top >= b.bottom, texto: dica.textContent });
  });`;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "vendas-dica-390-"));
  try {
    const pagina = path.join(pasta, "medida.html");
    writeFileSync(
      pagina,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><iframe width="390" height="844" style="border:0;display:block" srcdoc="${esc(interno)}"></iframe><output></output><script>${medir}</script>`,
    );
    const saida = execFileSync(
      CHROME,
      [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-background-networking",
        "--no-first-run",
        `--user-data-dir=${path.join(pasta, "perfil")}`,
        "--virtual-time-budget=5000",
        "--dump-dom",
        pathToFileURL(pagina).href,
      ],
      { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const bruto = /<output>([\s\S]*?)<\/output>/.exec(saida)?.[1];
    if (!bruto) throw new Error("Chrome não devolveu a medida");
    const medida = JSON.parse(
      bruto
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    );
    if (medida.erro) throw new Error(medida.erro);
    return medida as Medida;
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const TOTAL_ESPERADO = 7; // B1–B7 da §10 "Fatia 4". Mudou? explique no PR.
let executados = 0;
const matchMediaOriginal = window.matchMedia;

beforeEach(() => {
  Object.assign(estado, { chamadas: [], externas: 0, semResultadoNaBusca: false });
  window.history.replaceState(null, "", "/vendas");
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  window.matchMedia = matchMediaOriginal;
});

describe(
  "Vendas — dica da busca com 1 letra (rota real, AuthProvider e guarda reais, supabase-js real)",
  { timeout: 180_000 },
  () => {
    it("B1: 1 letra mostra a dica com o texto exato, logo abaixo do campo — em cada célula 'vê' da §6", async () => {
      executados++;
      const celulasVe: [string, Pessoa][] = [
        ["captador (corretor)", P.captador],
        ["outro corretor da mesma org", P.outroCorretor],
        ["TL", P.tl],
        ["gestor", P.gestor],
        ["adm", P.adm],
        ["MAX (super-admin da plataforma na imobiliária)", P.max],
        ["Locação que hoje abre Vendas (locacao + corretor)", P.locacaoComVenda],
      ];
      for (const [celula, pessoa] of celulasVe) {
        Object.assign(estado, { chamadas: [] });
        window.sessionStorage.clear();
        expect(await abrirTela(pessoa), `${celula}: a guarda real deixa entrar`).toBeNull();
        await buscar("m");
        // A consulta saiu com o login desta pessoa (não de outra).
        expect(chamadasLista().at(-1)?.uid, celula).toBe(pessoa.id);
        const dica = screen.getByTestId("vendas-busca-dica");
        expect(dica.textContent, celula).toBe(DICA);
        // Mesma linha de busca, logo depois do campo (nada entre os dois).
        expect(screen.getByTestId("vendas-busca").nextElementSibling, celula).toBe(dica);
        // Com resultado, a lista continua: a dica não troca a lista por tela vazia.
        expect(screen.queryByTestId("vendas-busca-vazia"), celula).toBeNull();
        expect(estado.externas, celula).toBe(0);
        cleanup();
      }
    });

    it("B2: 0 letras não mostra a dica; células 'não vê' da §6 (sem login, só-Locação) nem chegam à tela", async () => {
      executados++;
      expect(await abrirTela(P.captador)).toBeNull();
      expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
      await buscar("m");
      expect(screen.getByTestId("vendas-busca-dica")).toBeTruthy();
      await buscar("");
      expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
      expect(document.body.textContent).not.toContain(DICA);
      cleanup();

      // Sem login: a guarda real manda para /auth; a tela não monta e nada de Vendas é consultado.
      Object.assign(estado, { chamadas: [] });
      expect(await abrirTela(null)).toBe("/auth");
      expect(screen.queryByLabelText(ROTULO)).toBeNull();
      expect(document.body.textContent).not.toContain(DICA);
      expect(chamadasLista()).toHaveLength(0);

      // Só-Locação (não abre Vendas hoje): a guarda real manda para o Início; a tela não monta.
      Object.assign(estado, { chamadas: [] });
      expect(await abrirTela(P.soLocacao)).toBe("/dashboard");
      expect(screen.queryByLabelText(ROTULO)).toBeNull();
      expect(document.body.textContent).not.toContain(DICA);
      expect(chamadasLista()).toHaveLength(0);
    });

    it("B3: 2 letras ou mais não mostram a dica", async () => {
      executados++;
      await abrirTela();
      for (const termo of ["ma", " ma ", "mar"]) {
        await buscar(termo);
        expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
        expect(document.body.textContent).not.toContain(DICA);
      }
    });

    it("B4: 1 letra e 0 resultados — a tela 'nenhuma venda encontrada' traz também a dica", async () => {
      executados++;
      estado.semResultadoNaBusca = true;
      await abrirTela();
      await buscar("m");
      const vazio = screen.getByTestId("vendas-busca-vazia");
      expect(vazio.textContent).toContain("Nenhuma venda encontrada para “m”");
      expect(vazio.textContent).toContain(DICA);
      expect(screen.getByRole("button", { name: "Limpar busca" })).toBeTruthy();
      // Controle: com 2 letras e 0 resultados, o vazio da busca vem SEM a dica.
      await buscar("ma");
      expect(screen.getByTestId("vendas-busca-vazia").textContent).not.toContain(DICA);
    });

    it("B5: 1 letra NÃO chama vendas_busca_corretor_ids e manda o termo sem mudança; outra org só com o próprio login", async () => {
      executados++;
      for (const pessoa of [P.captador, P.outraOrg]) {
        Object.assign(estado, { chamadas: [] });
        window.sessionStorage.clear();
        expect(await abrirTela(pessoa)).toBeNull();
        await buscar("m");
        expect(estado.chamadas.some((c) => c.url.includes("vendas_busca_corretor_ids"))).toBe(
          false,
        );
        // A tela só manda _q à RPC da lista; quem aplica o mínimo de 2 letras é o banco (não mudou).
        const ultima = chamadasLista().at(-1)!;
        expect(ultima.metodo).toBe("POST");
        expect(ultima.corpo?._q).toBe("m");
        expect(Object.keys(ultima.corpo ?? {})).not.toContain("_corretor_nome");
        // Outra imobiliária: toda consulta de Vendas sai com o token DELA e sem id de organização escolhido
        // pela tela, então o recorte por org é só o da RLS/RPC (suíte SQL: c_org_a_nome_de_outra_org_0…).
        for (const c of chamadasLista()) {
          expect(c.uid).toBe(pessoa.id);
          expect(Object.keys(c.corpo ?? {}).filter((k) => /org/i.test(k))).toEqual([]);
          expect(JSON.stringify(c.corpo)).not.toContain(pessoa.org === ORG_A ? ORG_B : ORG_A);
        }
        expect(screen.getByTestId("vendas-busca-dica").textContent).toBe(DICA);
        cleanup();
      }
    });

    it("B6: 'a ' (com espaço) conta como 1 letra e mostra a dica", async () => {
      executados++;
      await abrirTela();
      await buscar("a ");
      expect(screen.getByTestId("vendas-busca-dica").textContent).toBe(DICA);
      await buscar("  a  ");
      expect(screen.getByTestId("vendas-busca-dica").textContent).toBe(DICA);
      // "a b" já tem 3 caracteres depois do trim: sem dica.
      await buscar("a b");
      expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
    });

    it("B7: 390 px — em Chrome real com o CSS do projeto, dica visível abaixo do campo e sem rolagem horizontal", async () => {
      executados++;
      celular390();
      await abrirTela();
      // Prova de que a tela entrou no modo celular (placeholder curto do celular).
      expect((screen.getByLabelText(ROTULO) as HTMLInputElement).placeholder).toBe(
        "Código, imóvel, cliente ou corretor…",
      );
      await buscar("m");
      expect(screen.getByTestId("vendas-busca-dica").textContent).toBe(DICA);

      // A tela exatamente como ficou a 390 px, medida no navegador com o CSS real.
      const html = document.body.innerHTML;
      const css = await cssReal(html);
      expect(css).toMatch(/flex-basis:\s*100%/); // basis-full veio do Tailwind de verdade
      const m = medirNoChrome(html, css);
      expect(m.viewport).toBe(390);
      expect(m.texto).toBe(DICA);
      expect(m.visivel).toBe(true);
      expect(m.abaixoDoCampo).toBe(true);
      expect(m.dica.top - m.campoBottom).toBeLessThanOrEqual(16); // logo abaixo (gap da linha)
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth); // sem rolagem horizontal

      // Controle da própria medida: a mesma tela com a dica alargada de propósito TEM de acusar rolagem.
      const largo = html.replace(
        'data-testid="vendas-busca-dica"',
        'data-testid="vendas-busca-dica" style="min-width:600px"',
      );
      expect(largo).not.toBe(html);
      const r = medirNoChrome(largo, css);
      expect(r.scrollWidth).toBeGreaterThan(r.clientWidth);
    });

    // Último: prova que nenhum teste foi pulado (it.skip, filtro, loop vazio). Fail-closed.
    it("rodou exatamente o total esperado", () => {
      expect(executados).toBe(TOTAL_ESPERADO);
    });
  },
);
