// @vitest-environment jsdom
// F6 — casos 4 e 5 do TOTAL=11 (SPEC t_00bd5f3c §9 F6; cartão t_76fcf7ef, devolução 1 do revisor).
// NAVEGAÇÃO REAL: roteador do TanStack de verdade (memória), com as rotas /trocar-senha e /redefinir-senha do app
// (beforeLoad + componente) e a chave LOGIN_SO_GOOGLE COMO ESTÁ NO AR (true, sem mock). REAIS também: server
// functions (handler, validador, middleware), supabase-js do navegador e do servidor. Só a REDE é falsa (oráculo
// da F3). A volta acontece FORA do AuthProvider (estas páginas ficam fora da área logada).
//   4. /trocar-senha com entrada de LÍDER: o aviso e o Voltar aparecem (antes iam para /dashboard), sem
//      formulário; a volta falha uma vez (erro + botão liberado) e a 2ª tentativa devolve a identidade do líder.
//   5. /redefinir-senha com entrada da PLATAFORMA: idem, volta ao painel da plataforma; com entrada de líder também.
//   Controles (sem entrada, configuração entregue): sessão própria → /dashboard; sem login → /auth; nenhum
//   formulário de senha aparece com o login só Google.
// Nomes, ids e e-mails sintéticos; nada impresso.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { BASE, ORIGEM, U, criarOraculo } from "@/lib/user-impersonation.oraculo";

process.env.SUPABASE_URL = BASE;
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_sintetica";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_sintetica";

let o = criarOraculo();
let trilha: { method: string; path: string; body: string }[] = [];
let noServidor = 0;
/** Falhas de rede sintéticas, por caminho, consumidas uma a uma. */
let falharUmaVez = new Set<string>();
vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
  const full = String(i instanceof Request ? i.url : i);
  if (!full.startsWith(BASE)) return new Response("{}", { status: 404 });
  const path = full.slice(BASE.length).split("?")[0];
  const method = init?.method ?? (i instanceof Request ? i.method : "GET");
  trilha.push({ method, path, body: typeof init?.body === "string" ? init.body : "" });
  if (falharUmaVez.delete(path))
    return new Response(JSON.stringify({ code: "XX000", message: "falha sintética" }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  if (path === "/auth/v1/user" && method === "PUT") return new Response("{}", { status: 599 }); // nenhuma troca de senha pode acontecer aqui
  const r = await o.fetchFalso(i, init);
  if (r.status === 404 && noServidor === 0)
    return new Response(path.startsWith("/rest/v1/rpc/") ? "null" : "[]", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  return r;
});

// Transporte do TanStack Start: middlewares, validador e handler REAIS; Bearer = sessão atual do navegador.
let req: Request | undefined;
let cookies = new Map<string, string>();
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({
    server: (f: unknown) => ({ __server: f }),
    client: (f: unknown) => ({ __client: f }),
  }),
  createServerFn: () => {
    let validate: (x: unknown) => unknown = (x) => x;
    let mws: { __server: (a: unknown) => Promise<unknown> }[] = [];
    const b = {
      middleware: (m: typeof mws) => ((mws = m), b),
      validator: (f: (x: unknown) => unknown) => ((validate = f), b),
      inputValidator: (f: (x: unknown) => unknown) => ((validate = f), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const { supabase: nav } = await import("@/integrations/supabase/client");
          const { data: s } = await nav.auth.getSession();
          const headers: Record<string, string> = { origin: ORIGEM };
          if (s.session) headers.authorization = `Bearer ${s.session.access_token}`;
          req = new Request(`${ORIGEM}/_serverFn/x`, { method: "POST", headers });
          noServidor++;
          try {
            const v = validate(data);
            const run = async (i: number, ctx: object): Promise<unknown> =>
              i < mws.length
                ? mws[i].__server({
                    context: ctx,
                    next: (opts?: { context?: object }) => run(i + 1, { ...ctx, ...opts?.context }),
                  })
                : h({ data: v, context: ctx });
            return await run(0, {});
          } finally {
            noServidor--;
          }
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => req,
  getCookie: (n: string) => cookies.get(n),
  getCookies: () => Object.fromEntries(cookies),
  setCookie: (name: string, value: string, opts: Record<string, unknown>) => {
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));
const avisos: string[] = [];
vi.mock("sonner", () => ({
  toast: Object.assign(() => undefined, {
    error: (m: string) => void avisos.push(`erro:${m}`),
    success: (m: string) => void avisos.push(`ok:${m}`),
    info: () => undefined,
  }),
}));
const travas = new Map<string, number>();
Object.defineProperty(window.navigator, "locks", {
  configurable: true,
  value: {
    request: (nome: string, cb: () => Promise<void>) => {
      travas.set(nome, 1);
      return Promise.resolve(cb()).finally(() => travas.delete(nome));
    },
    query: async () => ({ held: [...travas.keys()].map((name) => ({ name })), pending: [] }),
  },
});

const R = await import("@tanstack/react-router");
const { supabase: navegador } = await import("@/integrations/supabase/client");
const route = await import("@/lib/user-impersonation.functions");
const tela = await import("@/lib/entrar-como-tela");
const memoria = await import("@/lib/sessao-lider-memoria");
const faixa = await import("@/components/FaixaEntrarComo");
const { LOGIN_SO_GOOGLE } = await import("@/lib/login-so-google");
const trocar = (await import("@/routes/trocar-senha")).Route;
const redefinir = (await import("@/routes/redefinir-senha")).Route;

/** Roteador real com as duas rotas do app e destinos mínimos para os redirecionamentos. */
function montarApp(inicio: string) {
  const raiz = R.createRootRoute({ component: () => createElement(R.Outlet) });
  const simples = (path: string, texto: string) =>
    R.createRoute({
      getParentRoute: () => raiz,
      path,
      component: () => createElement("p", { "data-testid": "destino" }, texto),
    });
  const arvore = raiz.addChildren([
    (trocar as unknown as { update: (o: object) => never }).update({
      id: "/trocar-senha",
      path: "/trocar-senha",
      getParentRoute: () => raiz,
    }),
    (redefinir as unknown as { update: (o: object) => never }).update({
      id: "/redefinir-senha",
      path: "/redefinir-senha",
      getParentRoute: () => raiz,
    }),
    simples("/dashboard", "Início"),
    simples("/auth", "Entrar"),
  ]);
  const router = R.createRouter({
    routeTree: arvore,
    history: R.createMemoryHistory({ initialEntries: [inicio] }),
  });
  render(createElement(R.RouterProvider, { router: router as never }));
  return router;
}
const ondeEstou = (router: { state: { location: { pathname: string } } }) =>
  router.state.location.pathname;

async function loginNavegador(uid: string) {
  const t = o.emitir(uid);
  const { error } = await navegador.auth.setSession({
    access_token: t.access,
    refresh_token: t.refresh,
  });
  if (error) throw new Error("login sintético falhou");
  trilha = [];
}
// O jsdom não implementa scrollTo (o roteador real restaura a rolagem a cada navegação).
Object.defineProperty(window, "scrollTo", { configurable: true, value: () => undefined });
const quemEstaNoNavegador = async () =>
  (await navegador.auth.getSession()).data.session?.user.id ?? null;
type Fn = (a: { data: unknown }) => Promise<unknown>;
async function entrarComoLider() {
  await loginNavegador(U.G1);
  let r: { ok: boolean } = { ok: false };
  await act(async () => {
    r = await tela.entrarComoLiderNaTela(
      { id: U.C1, nome: null },
      {
        supabase: navegador,
        iniciar: route.iniciarEntradaLider as unknown as Fn,
        voltar: route.voltarDaEntradaLider as unknown as Fn,
        irPara: () => undefined,
      },
    );
  });
  expect(r.ok).toBe(true);
  expect(await quemEstaNoNavegador()).toBe(U.C1);
  trilha = [];
}
async function entrarComoPlataforma() {
  process.env.ENTRAR_COMO_LIDERES = "off";
  await loginNavegador(U.PLAT);
  let r: { ok: boolean } = { ok: false };
  await act(async () => {
    r = await tela.entrarComoPlataformaNaTela(
      { id: U.C1 },
      {
        supabase: navegador,
        start: route.startOperationalImpersonation as never,
        finalize: route.finalizeOperationalImpersonation as never,
        restore: route.restoreOperationalImpersonation as never,
        irPara: () => undefined,
      },
    );
  });
  expect(r.ok).toBe(true);
  expect(await quemEstaNoNavegador()).toBe(U.C1);
  trilha = [];
}
const TEXTO_BLOQUEIO =
  "Disponível só na sua conta. Volte para a sua conta para trocar senha, e-mail ou telefone.Voltar para minha conta";
const semFormulario = () => {
  expect(screen.queryByLabelText("Nova senha")).toBeNull();
  expect(screen.queryByLabelText("Confirmar nova senha")).toBeNull();
  expect(document.querySelector("form")).toBeNull();
};
const trocasDeSenha = () => trilha.filter((p) => p.path === "/auth/v1/user" && p.method === "PUT");
const recarregou: string[] = [];

beforeEach(() => {
  o = criarOraculo();
  trilha = [];
  cookies = new Map();
  falharUmaVez = new Set();
  recarregou.length = 0;
  avisos.length = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  travas.clear();
  process.env.ENTRAR_COMO_LIDERES = "on";
  vi.spyOn(faixa.navegacaoFaixa, "recarregar").mockImplementation((u) => void recarregou.push(u));
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  memoria.desligarSessaoEmMemoria();
  await navegador.auth.signOut({ scope: "local" }).catch(() => undefined);
});

describe("F6 — /trocar-senha e /redefinir-senha pela NAVEGAÇÃO real (login só Google, como no ar)", () => {
  it("configuração entregue: LOGIN_SO_GOOGLE está ligado (nenhum mock da chave neste arquivo)", () => {
    expect(LOGIN_SO_GOOGLE).toBe(true);
  });

  it("4. /trocar-senha com entrada de LÍDER: aviso + Voltar alcançáveis; falha na volta → erro e nova tentativa → líder", async () => {
    await entrarComoLider();
    const router = montarApp("/trocar-senha");
    const caixa = await screen.findByTestId("bloqueio-como-outro", {}, { timeout: 5000 });
    expect(ondeEstou(router)).toBe("/trocar-senha");
    expect(caixa.textContent).toBe(TEXTO_BLOQUEIO);
    semFormulario();
    // 1ª tentativa: a rede falha no consumo da prova de volta (fora do AuthProvider).
    falharUmaVez.add("/rest/v1/rpc/impersonation_retorno_consumir");
    const botao = within(caixa).getByRole("button", { name: "Voltar para minha conta" });
    fireEvent.click(botao);
    await waitFor(() => expect(avisos).toContain(`erro:${route.MSG_LIDER.voltar}`));
    expect(recarregou).toEqual([]);
    expect(await quemEstaNoNavegador()).toBe(U.C1); // segue como o corretor, sem falso sucesso
    expect(o.st.linhas[0].status).toBe("active");
    await waitFor(() =>
      expect((screen.getByTestId("bloqueio-como-outro-voltar") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    // 2ª tentativa: volta real, sem senha, para a identidade do líder.
    fireEvent.click(screen.getByTestId("bloqueio-como-outro-voltar"));
    await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
    expect(await quemEstaNoNavegador()).toBe(U.G1);
    expect(o.st.linhas[0].status).toBe("ended");
    expect(trilha.some((p) => p.path === "/auth/v1/token" && p.body.includes("password"))).toBe(
      false,
    );
    expect(trocasDeSenha()).toEqual([]);
  });

  it("5. /redefinir-senha com entrada da PLATAFORMA e de LÍDER: aviso + Voltar alcançáveis, volta à conta de quem entrou", async () => {
    await entrarComoPlataforma();
    let router = montarApp("/redefinir-senha");
    let caixa = await screen.findByTestId("bloqueio-como-outro", {}, { timeout: 5000 });
    expect(ondeEstou(router)).toBe("/redefinir-senha");
    expect(caixa.textContent).toBe(TEXTO_BLOQUEIO);
    semFormulario();
    fireEvent.click(within(caixa).getByRole("button", { name: "Voltar para minha conta" }));
    await waitFor(() => expect(recarregou).toEqual(["/plataforma/imobiliarias"]));
    expect(await quemEstaNoNavegador()).toBe(U.PLAT);
    cleanup();
    // Líder também chega ao aviso em /redefinir-senha.
    await navegador.auth.signOut({ scope: "local" });
    o = criarOraculo();
    cookies = new Map();
    recarregou.length = 0;
    process.env.ENTRAR_COMO_LIDERES = "on";
    await entrarComoLider();
    router = montarApp("/redefinir-senha");
    caixa = await screen.findByTestId("bloqueio-como-outro", {}, { timeout: 5000 });
    expect(ondeEstou(router)).toBe("/redefinir-senha");
    semFormulario();
    fireEvent.click(within(caixa).getByRole("button", { name: "Voltar para minha conta" }));
    await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
    expect(await quemEstaNoNavegador()).toBe(U.G1);
    expect(trocasDeSenha()).toEqual([]);
  });

  it("controle SEM entrada (como no ar): sessão própria vai a /dashboard e sem login vai a /auth, nas duas rotas, sem formulário", async () => {
    // Sessão própria: com o login só Google as duas rotas mandam para o Início, como antes da F6.
    await loginNavegador(U.C1);
    for (const rota of ["/trocar-senha", "/redefinir-senha"]) {
      const router = montarApp(rota);
      await waitFor(() => expect(ondeEstou(router)).toBe("/dashboard"));
      expect(screen.getByTestId("destino").textContent).toBe("Início");
      expect(screen.queryByTestId("bloqueio-como-outro")).toBeNull();
      semFormulario();
      cleanup();
    }
    await navegador.auth.signOut({ scope: "local" });
    for (const rota of ["/trocar-senha", "/redefinir-senha"]) {
      const router = montarApp(rota);
      await waitFor(() => expect(ondeEstou(router)).toBe("/auth"));
      expect(screen.queryByTestId("bloqueio-como-outro")).toBeNull();
      cleanup();
    }
    expect(trocasDeSenha()).toEqual([]);
  });
});
