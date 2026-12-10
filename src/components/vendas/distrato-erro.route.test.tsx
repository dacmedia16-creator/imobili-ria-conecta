// @vitest-environment jsdom
/** D1–D8: rota de Vendas e AuthProvider reais, guarda real e supabase-js real;
 * somente fetch responde por fixtures sintéticas, seguindo kit-testes/modelo-rota-real.test.ts. */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const ID = "50000000-0000-4000-8000-000000000001";
const FRASE =
  "Não consegui conferir quais cancelamentos são distratos. As vendas canceladas aparecem como Cancelada por enquanto.";
const TECNICO = "erro-tecnico-ficticio";
type RespostaTipo = "erro" | "distrato" | "cancelamento" | "vazio";
const estado = {
  chamadas: [] as Chamada[],
  tipo: "erro" as RespostaTipo,
  linhas: "canceladas" as "canceladas" | "nenhuma" | "rascunho" | "duas",
  pendente: null as null | ((resposta: Response) => void),
  /** Resposta que a RLS fictícia calculou para a chamada segurada (D7 libera exatamente ela). */
  pendenteCalculada: null as null | Response,
  segurar: false,
  /** Falha de servidor antes da RLS (independe de quem chama). */
  falhar: false,
  /** Responsável real da venda na lista exibida; null = a própria pessoa logada. */
  dono: null as null | string,
  ultimaRespostaTipo: null as null | Response,
};

/** Espelho mínimo de sales_select (atribuicao_participantes) para a RPC SECURITY INVOKER
 * venda_tipo_encerramento: mesma org E (participante OU financeiro/admin/super_admin OU líder).
 * Quem não tem direito recebe NULL — o mesmo que o banco devolve; nada aqui amplia acesso. */
function temDireitoAoRotulo(pessoa: Pessoa, donoDaVenda: string) {
  const dono = porId.get(donoDaVenda);
  if (!dono || pessoa.org !== dono.org) return false;
  if (pessoa.id === dono.id || pessoa.superAdminPlataforma) return true;
  return pessoa.roles.some((r) =>
    ["financeiro", "admin", "super_admin", "gestor", "team_leader"].includes(r),
  );
}

const hoje = new Date();
const dataNoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
const vendaFicticia = (uidLogado: string) => {
  const uid = estado.dono ?? uidLogado;
  return {
    id: ID,
    status: estado.linhas === "rascunho" ? "rascunho" : "cancelada",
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
    corretor_captador_id: uid,
    corretor_vendedor_id: null,
  };
};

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
  if (!url.startsWith(URL_SB)) return json({}, 404);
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
  if (caminho.startsWith("/rest/v1/rpc/venda_tipo_encerramento")) {
    const segundoFalhou =
      corpo?._sale === "50000000-0000-4000-8000-000000000002" && estado.tipo === "distrato";
    const donoDaVenda = estado.dono ?? uid ?? "";
    const resposta = estado.falhar
      ? json({ code: "XX000", message: TECNICO }, 500)
      : !pessoa || !temDireitoAoRotulo(pessoa, donoDaVenda) || estado.tipo === "vazio"
        ? json(null)
        : estado.tipo === "erro" || segundoFalhou
          ? json({ code: "XX000", message: TECNICO }, 500)
          : json(estado.tipo);
    if (estado.segurar) {
      estado.pendenteCalculada = resposta;
      return new Promise<Response>((resolve) => {
        estado.pendente = (r: Response) => {
          estado.ultimaRespostaTipo = r;
          resolve(r);
        };
      });
    }
    estado.ultimaRespostaTipo = resposta;
    return resposta;
  }
  if (caminho.startsWith("/rest/v1/rpc/list_vendas_comerciais_paginadas")) {
    // A outra imobiliária consulta com seu JWT, mas a venda A não é visível na lista.
    const rows = pessoa?.org === ORG_A && estado.linhas !== "nenhuma" ? [vendaFicticia(uid!)] : [];
    if (estado.linhas === "duas" && rows.length)
      rows.push({
        ...vendaFicticia(uid!),
        id: "50000000-0000-4000-8000-000000000002",
        codigo_interno: "C-FICT-2",
      });
    return json({ rows, total_count: rows.length, total_valor: rows.length ? 500000 : 0 });
  }
  if (caminho.startsWith("/rest/v1/rpc/metas_progresso")) return json({ corretor: [] });
  if (caminho.startsWith("/rest/v1/rpc/dashboard_stats")) return json(null);
  if (caminho.startsWith("/rest/v1/sales?") && init?.method !== "POST") {
    // «Vendas recentes» do Início: sales sob RLS — só a própria org vê a venda fictícia.
    if (pessoa?.org !== ORG_A || estado.linhas === "nenhuma") return json([]);
    const v = vendaFicticia(uid!);
    return json([
      {
        id: v.id,
        status: v.status,
        valor_negociado: v.valor_negociado,
        imovel_id: null,
        codigo_interno: v.codigo_interno,
        corretor_id: v.corretor_id,
        corretor_captador_id: v.corretor_captador_id,
        corretor_vendedor_id: null,
        modalidade: "venda",
        data_assinatura: null,
        updated_at: v.updated_at,
        created_at: v.created_at,
      },
    ]);
  }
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
  useNavigate: () => vi.fn(),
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

/** A mesma lista renderizada pelo React, com o CSS real do projeto, em Chrome 390 px. */
async function medirAviso390(seletor = '[data-testid="distrato-erro"]') {
  const chrome = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
  ].find((p) => existsSync(p));
  if (!chrome) throw new Error("Chrome obrigatório para a medição 390 px");
  const html = document.body.innerHTML;
  const { compile } = await import("@tailwindcss/node");
  const base = process.cwd();
  const compilador = await compile(readFileSync(path.join(base, "src/styles.css"), "utf8"), {
    base: path.join(base, "src"),
    onDependency: () => {},
  });
  const classes = [
    ...new Set(
      [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean),
    ),
  ];
  const css = compilador.build(classes);
  const interior = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="mx-auto max-w-6xl p-4 md:p-8">${html}</main></body></html>`;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "distrato-390-"));
  try {
    const pagina = path.join(pasta, "prova.html");
    writeFileSync(
      pagina,
      `<!doctype html><meta charset="utf-8"><iframe width="390" height="844" style="border:0" srcdoc="${esc(interior)}"></iframe><output></output><script>
      window.addEventListener('load', () => {
        const f = document.querySelector('iframe'), d = f.contentDocument;
        const a = d.querySelector(${JSON.stringify(seletor)}), b = a.querySelector('button');
        const ar = a.getBoundingClientRect(), br = b?.getBoundingClientRect();
        document.querySelector('output').textContent = JSON.stringify({
          viewport: f.contentWindow.innerWidth, scrollWidth: d.documentElement.scrollWidth,
          clientWidth: d.documentElement.clientWidth, faixa: [ar.left, ar.right, ar.height],
          botaoAltura: br?.height ?? 0, visivel: f.contentWindow.getComputedStyle(a).display !== 'none', texto: a.textContent
        });
      });</script>`,
    );
    const saida = execFileSync(
      chrome,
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
      { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const m = /<output>([\s\S]*?)<\/output>/.exec(saida)?.[1];
    if (!m) throw new Error("Chrome não devolveu medição");
    return JSON.parse(
      m
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    ) as {
      viewport: number;
      scrollWidth: number;
      clientWidth: number;
      faixa: [number, number, number];
      botaoAltura: number;
      visivel: boolean;
      texto: string;
    };
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const listaCalls = () =>
  estado.chamadas.filter(
    (c) =>
      c.url.startsWith("/rest/v1/rpc/list_vendas_comerciais_paginadas") &&
      c.corpo?._page_size !== 1,
  );
const tipoCalls = () =>
  estado.chamadas.filter((c) => c.url.includes("/rpc/venda_tipo_encerramento"));
async function abrir(pessoa: Pessoa | null = P.captador) {
  entrarComo(pessoa);
  const { Route: layout } = await import("@/routes/_authenticated/route");
  try {
    await (
      layout as unknown as {
        options: { beforeLoad: (a: { location: { pathname: string } }) => Promise<void> };
      }
    ).options.beforeLoad({ location: { pathname: "/vendas" } });
  } catch (e) {
    const destino = (e as { redirecionaPara?: string }).redirecionaPara;
    if (!destino) throw e;
    return destino;
  }
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("@/routes/_authenticated/vendas.index"),
    import("@/lib/auth"),
  ]);
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(AuthProvider, null, createElement(Tela)));
  await waitFor(() => expect(listaCalls().some((c) => c.uid === pessoa?.id)).toBe(true));
  await waitFor(() => expect(screen.queryByLabelText("Carregando vendas")).toBeNull());
  await esperar(50);
  return null;
}
async function liberar(tipo?: RespostaTipo) {
  const resolver = estado.pendente;
  expect(resolver).toBeTruthy();
  const calculada = estado.pendenteCalculada;
  estado.segurar = false;
  estado.pendente = null;
  estado.pendenteCalculada = null;
  await act(async () => {
    resolver!(
      tipo === undefined
        ? calculada!
        : tipo === "erro"
          ? json({ code: "XX000", message: TECNICO }, 500)
          : json(tipo === "vazio" ? null : tipo),
    );
  });
}
/** Espera o supabase-js ler o corpo da resposta de tipo e o hook assentar o estado. */
async function respostaTipoConsumida() {
  await waitFor(() => expect(estado.ultimaRespostaTipo?.bodyUsed).toBe(true));
  await esperar(50);
}
let total = 0;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    tipo: "erro",
    linhas: "canceladas",
    pendente: null,
    pendenteCalculada: null,
    segurar: false,
    falhar: false,
    dono: null,
    ultimaRespostaTipo: null,
  });
  window.history.replaceState(null, "", "/vendas");
  window.sessionStorage.clear();
});
afterEach(() => cleanup());
describe("D1–D8 na rota real, sessão real e rede sintética", { timeout: 180_000 }, () => {
  it("D1: erro exibe faixa única e botão no celular", async () => {
    total++;
    await abrir();
    const faixa = await screen.findByTestId("distrato-erro");
    expect(faixa.textContent).toContain(FRASE);
    expect(screen.getAllByTestId("distrato-erro")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    const m = await medirAviso390();
    expect(m.viewport).toBe(390);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
    expect(m.botaoAltura).toBeGreaterThanOrEqual(44);
  });
  it("D2: retry pendente mantém faixa, falha de novo e sucesso sem recarregar vendas", async () => {
    total++;
    await abrir();
    await screen.findByTestId("distrato-erro");
    const cargaInicial = listaCalls().length;
    expect(cargaInicial).toBeGreaterThan(0);
    expect(tipoCalls()).toHaveLength(1);
    estado.segurar = true;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(estado.pendente).toBeTruthy());
    expect(screen.getByTestId("distrato-erro").textContent).toContain(FRASE);
    expect(screen.getByText("Conferindo cancelamentos…")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Tentar de novo" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(tipoCalls()).toHaveLength(2); // evita retentativa simultânea
    expect(screen.getAllByText("Cancelada").length).toBeGreaterThan(0);
    expect(listaCalls()).toHaveLength(cargaInicial);
    await liberar("erro");
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Tentar de novo" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(screen.getByTestId("distrato-erro")).toBeTruthy();
    estado.segurar = true;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(estado.pendente).toBeTruthy());
    await liberar("distrato");
    await waitFor(() => expect(screen.queryByTestId("distrato-erro")).toBeNull());
    expect(screen.getAllByText("Distrato")).toHaveLength(2);
    expect(listaCalls()).toHaveLength(cargaInicial);
    expect(tipoCalls()).toHaveLength(3);
  });
  it("D3: consulta ok não avisa em cada papel que vê; token próprio em lista e tipo", async () => {
    total++;
    for (const [nome, pessoa] of Object.entries(P).filter(
      ([k]) => !["soLocacao", "outraOrg"].includes(k),
    )) {
      estado.chamadas = [];
      estado.tipo = "distrato";
      expect(await abrir(pessoa), nome).toBeNull();
      await waitFor(() => expect(tipoCalls().length, nome).toBeGreaterThan(0));
      await waitFor(() => expect(screen.getAllByText("Distrato").length, nome).toBeGreaterThan(0));
      expect(screen.queryByTestId("distrato-erro"), nome).toBeNull();
      expect(listaCalls()[0].uid, nome).toBe(pessoa.id);
      expect(tipoCalls()[0].uid, nome).toBe(pessoa.id);
      cleanup();
    }
  });
  it("D4: falha não inventa Distrato e lote misto preserva tipo confirmado no consumidor legado", async () => {
    total++;
    await abrir();
    await screen.findByTestId("distrato-erro");
    expect(screen.getAllByText("Cancelada").length).toBeGreaterThan(0);
    expect(screen.queryByText("Distrato")).toBeNull();
    cleanup();
    // Dois ids no mesmo hook: uma resposta segura e outra falha; helper de produção permanece intacto.
    const { renderHook } = await import("@testing-library/react");
    const { useTiposEncerramento } = await import("@/hooks/use-tipos-encerramento");
    estado.tipo = "distrato";
    const segundo = "50000000-0000-4000-8000-000000000002";
    const { result } = renderHook(() =>
      useTiposEncerramento([
        { id: ID, status: "cancelada" },
        { id: segundo, status: "cancelada" },
      ]),
    );
    await waitFor(() => expect(result.current[ID]).toBe("distrato"));
    expect(result.current[segundo]).toBeUndefined();
    expect(
      tipoCalls()
        .slice(-2)
        .map((c) => c.corpo?._sale)
        .sort(),
    ).toEqual([ID, segundo].sort());
    cleanup();
    estado.chamadas = [];
    estado.linhas = "duas";
    await abrir();
    await screen.findByTestId("distrato-erro");
    expect(
      screen.getAllByText("C-FICT-1")[0].closest("[class*=cursor-pointer]")?.textContent,
    ).toContain("Distrato");
    expect(
      screen.getAllByText("C-FICT-2")[0].closest("[class*=cursor-pointer]")?.textContent,
    ).toContain("Cancelada");
  });
  it("D5: detalhe real mostra frase ao lado do chip", async () => {
    total++;
    const { LancamentoDetail } = await import("./LancamentoDetail");
    const { AuthProvider } = await import("@/lib/auth");
    entrarComo(P.captador);
    const venda = { ...vendaFicticia(P.captador.id), status: "cancelada" };
    render(
      createElement(
        AuthProvider,
        null,
        createElement(LancamentoDetail, {
          saleId: ID,
          sale: venda as never,
          parties: {},
          payment: null,
          commissionExtras: [],
          onChange: vi.fn(),
        }),
      ),
    );
    await screen.findByText(FRASE);
    expect(
      screen.getByText("Cancelada").parentElement?.querySelector('[role="alert"]')?.textContent,
    ).toBe(FRASE);
    const m = await medirAviso390('[role="alert"]');
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
  });
  it("D6: sem canceladas não consulta; Início real com cancelada e erro não mostra faixa", async () => {
    total++;
    estado.linhas = "rascunho";
    await abrir();
    expect(tipoCalls()).toHaveLength(0);
    expect(screen.queryByTestId("distrato-erro")).toBeNull();
    cleanup();
    // Início pelo chamador real (rota /dashboard, Vendas recentes lendo sales); RPC de tipo falha.
    estado.chamadas = [];
    estado.linhas = "canceladas";
    estado.falhar = true;
    entrarComo(P.captador);
    const [{ Route: inicio }, { AuthProvider }] = await Promise.all([
      import("@/routes/_authenticated/dashboard"),
      import("@/lib/auth"),
    ]);
    const Inicio = (inicio as unknown as { options: { component: ComponentType } }).options
      .component;
    render(createElement(AuthProvider, null, createElement(Inicio)));
    await waitFor(() =>
      expect(
        estado.chamadas.some((c) => c.url.startsWith("/rest/v1/sales?") && c.uid === P.captador.id),
      ).toBe(true),
    );
    await screen.findByText("Vendas recentes");
    await waitFor(() => expect(tipoCalls()).toHaveLength(1));
    expect(tipoCalls()[0].uid).toBe(P.captador.id);
    expect(estado.ultimaRespostaTipo?.status).toBe(500);
    await respostaTipoConsumida();
    expect(screen.getAllByText("C-FICT-1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cancelada").length).toBeGreaterThan(0);
    expect(screen.queryByText("Distrato")).toBeNull();
    expect(screen.queryByTestId("distrato-erro")).toBeNull();
    expect(screen.queryByText(FRASE)).toBeNull();
    expect(document.body.textContent).not.toContain(TECNICO);
    cleanup();
    // Controle: o mesmo erro, consumido na rota /vendas, mostra a faixa (o negativo acima não é vazio).
    estado.chamadas = [];
    await abrir();
    await respostaTipoConsumida();
    expect(screen.getByTestId("distrato-erro").textContent).toContain(FRASE);
  });
  it("D7: null da RLS para quem não tem direito apaga a faixa; outra org, só-Locação e anônimo", async () => {
    total++;
    // Corretor da mesma org que não participa da venda do captador (lista exibida antes de a venda
    // mudar de responsável): a RLS fictícia, ligada a pessoa × venda, devolve NULL a ele.
    estado.dono = P.captador.id;
    estado.tipo = "distrato";
    estado.falhar = true;
    expect(await abrir(P.outroCorretor)).toBeNull();
    await respostaTipoConsumida();
    expect(screen.getByTestId("distrato-erro")).toBeTruthy();
    estado.falhar = false;
    estado.segurar = true;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(estado.pendente).toBeTruthy());
    const chamada = tipoCalls().at(-1)!;
    expect(chamada.uid).toBe(P.outroCorretor.id);
    expect(chamada.corpo?._sale).toBe(ID);
    expect(await estado.pendenteCalculada!.clone().json()).toBeNull();
    expect(screen.getByTestId("distrato-erro")).toBeTruthy(); // ainda pendente
    await liberar(); // entrega exatamente o NULL calculado
    await respostaTipoConsumida();
    expect(screen.queryByTestId("distrato-erro")).toBeNull();
    expect(screen.getAllByText("Cancelada").length).toBeGreaterThan(0);
    expect(screen.queryByText("Distrato")).toBeNull();
    cleanup();
    // Controle da mesma venda: o captador, que tem direito, recebe o rótulo (o NULL vem da relação).
    estado.chamadas = [];
    estado.dono = null;
    expect(await abrir(P.captador)).toBeNull();
    await respostaTipoConsumida();
    expect(screen.getAllByText("Distrato").length).toBeGreaterThan(0);
    cleanup();
    estado.chamadas = [];
    expect(await abrir(P.outraOrg)).toBeNull();
    expect(listaCalls()[0].uid).toBe(P.outraOrg.id);
    expect(tipoCalls()).toHaveLength(0);
    expect(screen.queryByText("C-FICT-1")).toBeNull();
    expect(screen.queryByTestId("distrato-erro")).toBeNull();
    cleanup();
    estado.chamadas = [];
    expect(await abrir(P.soLocacao)).toBe("/dashboard");
    expect(listaCalls()).toHaveLength(0);
    expect(await abrir(null)).toBe("/auth");
    expect(listaCalls()).toHaveLength(0);
    expect(tipoCalls()).toHaveLength(0);
  });
  it("D8: mensagem técnica não vaza", async () => {
    total++;
    await abrir();
    await screen.findByTestId("distrato-erro");
    expect(document.body.textContent).not.toContain(TECNICO);
  });
  it("controle D1–D8 (não conta como D9)", () => expect(total).toBe(8));
});
