// @vitest-environment jsdom
// F5 — "Entrar como" para líderes: faixa fixa + expiração de 30 min (SPEC t_00bd5f3c §5/§7/§9, cartão t_23df8555).
// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. REAIS: AppShell, AuthProvider, a faixa, as server
// functions (handler, validador e middleware requireSupabaseAuth), supabase-js do NAVEGADOR (o cliente do app)
// e o do servidor. Só a REDE (fetch) é falsa: o oráculo com estado da F3 (user-impersonation.oraculo.ts) faz o
// papel de PostgREST + GoTrue. Simulados além da rede: roteador (Link/estado da rota), Web Locks (o jsdom não
// tem) e a recarga da página (objeto de navegação da faixa). Nomes, ids e e-mails sintéticos; nada impresso.
// A medida real de toque e o texto a 390 px também são conferidos no Chrome (e2e/entrar-como-faixa/).
// TOTAL = 11 = 1 texto (computador) + 1 texto 390 px (gaveta/2 linhas) + 1 três rotas + 1 "Voltar" = volta
//            real sem senha + 1 contagem + 1 expira → volta com aviso + 1 localStorage só metadados
//            + 1 plataforma igual + 1 sem faixa sem sessão + 1 toque ≥ 44 px + 1 total.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { BASE, ORIGEM, U, criarOraculo, emailDe } from "@/lib/user-impersonation.oraculo";

process.env.SUPABASE_URL = BASE;
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_sintetica";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_sintetica";

let o = criarOraculo();
type Passo = { lado: "navegador" | "servidor"; method: string; path: string; body: string };
let trilha: Passo[] = [];
let noServidor = 0;
vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
  const full = String(i instanceof Request ? i.url : i);
  if (!full.startsWith(BASE)) return new Response("{}", { status: 404 });
  const path = full.slice(BASE.length).split("?")[0];
  const method = init?.method ?? (i instanceof Request ? i.method : "GET");
  trilha.push({
    lado: noServidor > 0 ? "servidor" : "navegador",
    method,
    path,
    body: typeof init?.body === "string" ? init.body : "",
  });
  return o.fetchFalso(i, init);
});

// Transporte do TanStack: middlewares, validador e handler REAIS; o Bearer é o da sessão ATUAL do navegador
// (como o attacher do app).
let req: Request | undefined;
let cookies = new Map<string, string>();
const pedido = (headers: Record<string, string>) =>
  new Request(`${ORIGEM}/_serverFn/x`, { method: "POST", headers: { origin: ORIGEM, ...headers } });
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
          req = pedido(s.session ? { authorization: `Bearer ${s.session.access_token}` } : {});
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
// Roteador: só o estado da rota (pathname) e Link como <a>. A rota atual muda pelo `rotaAtual`.
let rotaAtual = "/dashboard";
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: ({ children, to }: { children: ReactNode; to?: string }) =>
    createElement("a", { href: to }, children),
  useNavigate: () => () => Promise.resolve(),
  useRouter: () => ({ navigate: () => Promise.resolve() }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: rotaAtual } }),
  redirect: (x: unknown) => x,
}));
const avisosErro: string[] = [];
vi.mock("sonner", () => ({
  toast: Object.assign(() => undefined, {
    error: (m: string) => void avisosErro.push(m),
    success: () => undefined,
    info: () => undefined,
  }),
}));

// Web Locks (o jsdom não tem): estado de travas por aba, como no navegador.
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
// matchMedia (Radix/Sheet e hooks de tela consultam).
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: (q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

const { supabase: navegador } = await import("@/integrations/supabase/client");
const route = await import("@/lib/user-impersonation.functions");
const tela = await import("@/lib/entrar-como-tela");
const memoria = await import("@/lib/sessao-lider-memoria");
const { IMPERSONATION_STORAGE_KEY, textoRestante, proximaMudancaMs } =
  await import("@/lib/user-impersonation");
const faixa = await import("@/components/FaixaEntrarComo");
const { AuthProvider } = await import("@/lib/auth");
const { AppShell } = await import("@/components/AppShell");

type Fn = (a: { data: unknown }) => Promise<unknown>;
const NOME = "Pessoa sintética 1";
const TEXTO_FAIXA = `Você está como ${NOME}`;
const MSG_30 = "Passou de 30 minutos. Você voltou para a sua conta.";

async function loginNavegador(uid: string) {
  const t = o.emitir(uid);
  const { error } = await navegador.auth.setSession({
    access_token: t.access,
    refresh_token: t.refresh,
  });
  if (error) throw new Error("login sintético falhou");
  trilha = [];
}
const usuarioNoNavegador = async () =>
  (await navegador.auth.getSession()).data.session?.user.id ?? null;
const metadados = () => window.localStorage.getItem(IMPERSONATION_STORAGE_KEY);
const depsLider = () => ({
  supabase: navegador,
  iniciar: route.iniciarEntradaLider as unknown as Fn,
  voltar: route.voltarDaEntradaLider as unknown as Fn,
  irPara: () => undefined,
});
function armazenamentoTodo(): string {
  const out: string[] = [];
  for (const s of [window.localStorage, window.sessionStorage])
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)!;
      out.push(`${k}=${s.getItem(k)}`);
    }
  return out.join("\n");
}

/** Monta o app real (AuthProvider + AppShell) com uma tela qualquer como filho. */
function montarApp(conteudo = "Conteúdo da tela") {
  return render(
    createElement(
      AuthProvider,
      null,
      createElement(AppShell, null, createElement("p", null, conteudo)),
    ),
  );
}
/** Entra como líder pela função da tela (a mesma que a página chama) e espera a faixa aparecer. */
async function entrarComoLider(lider: string = U.G1, alvo: string = U.C1) {
  await loginNavegador(lider);
  montarApp();
  let r: { ok: boolean } = { ok: false };
  await act(async () => {
    r = await tela.entrarComoLiderNaTela({ id: alvo, nome: null }, depsLider());
  });
  expect(r.ok).toBe(true);
  return await screen.findByTestId("faixa-entrar-como", {}, { timeout: 5000 });
}
const recarregou: string[] = [];
const acordar = () =>
  act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 0));
  });

let executados = 0;
const caso = (fn: () => Promise<void>) => async () => {
  await fn();
  executados++;
};

beforeEach(() => {
  o = criarOraculo();
  trilha = [];
  cookies = new Map();
  recarregou.length = 0;
  avisosErro.length = 0;
  rotaAtual = "/dashboard";
  window.localStorage.clear();
  window.sessionStorage.clear();
  for (const c of document.cookie.split(";")) {
    const n = c.split("=")[0].trim();
    if (n) document.cookie = `${n}=; Path=/; Max-Age=0`;
  }
  travas.clear();
  process.env.ENTRAR_COMO_LIDERES = "on";
  vi.spyOn(faixa.navegacaoFaixa, "recarregar").mockImplementation((u) => void recarregou.push(u));
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  memoria.desligarSessaoEmMemoria();
  await navegador.auth.signOut({ scope: "local" }).catch(() => undefined);
});

describe("F5 — faixa do líder no AppShell real (rota real + supabase-js do navegador), TOTAL=11", () => {
  it(
    '1. computador: texto exato "Você está como [nome] — … — Voltar para minha conta" e contagem',
    caso(async () => {
      const f = await entrarComoLider();
      expect(f.textContent).toBe(`${TEXTO_FAIXA}—restam 30 minVoltar para minha conta`);
      expect(screen.getByTestId("faixa-entrar-como-texto").textContent).toBe(TEXTO_FAIXA);
      expect(f.contains(screen.getByRole("button", { name: "Voltar para minha conta" }))).toBe(
        true,
      );
      // Faixa fixa no topo, uma linha no computador (md:) e acima do conteúdo; a da plataforma não aparece.
      expect(f.className).toMatch(/\bfixed\b.*\btop-0\b/);
      expect(f.className).toContain("md:flex-row");
      expect(f.getAttribute("role")).toBe("status");
      expect(screen.queryByTestId("impersonation-banner")).toBeNull();
      expect(document.querySelector("main")!.className).toContain(
        "md:pt-[calc(3rem+env(safe-area-inset-top))]",
      );
      expect(await usuarioNoNavegador()).toBe(U.C1);
    }),
  );

  it(
    "2. celular (390 px): mesma faixa em 2 linhas no topo e a mesma faixa dentro da gaveta",
    caso(async () => {
      const f = await entrarComoLider();
      // Topo: 2 linhas (coluna) com 5,75 rem reservados; cabeçalho e conteúdo descem o mesmo tanto.
      expect(f.className).toContain("flex-col");
      expect(f.className).toContain("h-[calc(5.75rem+env(safe-area-inset-top))]");
      expect(screen.getByTestId("cabecalho-celular").className).toContain(
        "top-[calc(5.75rem+env(safe-area-inset-top))]",
      );
      expect(document.querySelector("main")!.className).toContain(
        "pt-[calc(5.75rem+env(safe-area-inset-top))]",
      );
      // Gaveta: abre pelo botão do cabeçalho e mostra a mesma frase, contagem e botão.
      fireEvent.click(screen.getByRole("button", { name: "Abrir menu" }));
      const g = await screen.findByTestId("faixa-entrar-como-gaveta");
      expect(g.textContent).toBe(`${TEXTO_FAIXA}restam 30 minVoltar para minha conta`);
      expect(screen.queryByTestId("impersonation-banner-drawer")).toBeNull();
    }),
  );

  it(
    "3. aparece em 3 rotas diferentes (Início, Vendas, Meu perfil), com o mesmo texto",
    caso(async () => {
      await entrarComoLider();
      cleanup();
      for (const [rota, conteudo] of [
        ["/dashboard", "Tela Início"],
        ["/vendas", "Tela Vendas"],
        ["/perfil", "Tela Meu perfil"],
      ] as const) {
        rotaAtual = rota;
        // A entrada continua na memória da aba: montar a casca de novo é o que a troca de rota faz.
        montarApp(conteudo);
        await screen.findByText(conteudo);
        const f = await screen.findByTestId("faixa-entrar-como", {}, { timeout: 5000 });
        expect(screen.getByTestId("faixa-entrar-como-texto").textContent).toBe(TEXTO_FAIXA);
        expect(f.textContent).toContain("Voltar para minha conta");
        cleanup();
      }
      expect(await usuarioNoNavegador()).toBe(U.C1);
    }),
  );

  it(
    '4. "Voltar para minha conta" chama a volta real (credencial HttpOnly), sem senha, e volta ao líder',
    caso(async () => {
      await entrarComoLider();
      const linha = o.st.linhas[0];
      trilha = [];
      fireEvent.click(screen.getByTestId("faixa-entrar-como-voltar"));
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      // Servidor: a volta do líder consumiu a prova one-shot (não o restore da plataforma, nem finalize).
      const servidor = trilha.filter((p) => p.lado === "servidor").map((p) => p.path);
      expect(servidor).toContain("/rest/v1/rpc/impersonation_retorno_consumir");
      expect(servidor).not.toContain("/rest/v1/operational_impersonation_sessions");
      // Sem senha: nenhum pedido de token por senha, nenhum campo de senha na tela.
      expect(trilha.some((p) => p.path === "/auth/v1/token" && /password/.test(p.body))).toBe(
        false,
      );
      expect(document.querySelector('input[type="password"]')).toBeNull();
      expect(linha.status).toBe("ended");
      expect(o.st.authSessions.has(linha.auth_session_id!)).toBe(false);
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(metadados()).toBeNull();
      expect(cookies.size).toBe(0); // prova consumida e apagada
      expect(avisosErro).toEqual([]);
      // A mesma porta pela gaveta e pelo menu da conta (outra entrada, mesma volta real).
      cleanup();
      recarregou.length = 0;
      await entrarComoLider(U.TL1, U.C2);
      fireEvent.click(screen.getByRole("button", { name: "Abrir menu" }));
      fireEvent.click(await screen.findByTestId("faixa-entrar-como-gaveta-voltar"));
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(await usuarioNoNavegador()).toBe(U.TL1);
      expect(o.st.linhas[1].status).toBe("ended");
    }),
  );

  it(
    "5. contagem regressiva: 30 → 20 → 1 → menos de 1 min, com a hora do aparelho",
    caso(async () => {
      const inicio = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: inicio });
      await entrarComoLider();
      const tempo = () => screen.getByTestId("faixa-entrar-como-tempo").textContent;
      expect(tempo()).toBe("restam 30 min");
      vi.setSystemTime(inicio + 10 * 60_000 + 1_000);
      await acordar();
      expect(tempo()).toBe("restam 20 min");
      vi.setSystemTime(inicio + 29 * 60_000);
      await acordar();
      expect(tempo()).toBe("restam 1 min");
      vi.setSystemTime(inicio + 29 * 60_000 + 30_000);
      await acordar();
      expect(tempo()).toBe("menos de 1 min");
      expect(recarregou).toEqual([]); // ainda dentro do prazo: nada de volta
      // O relógio só acorda quando o texto muda (1×/min) e no último minuto até o fim exato.
      expect([
        proximaMudancaMs(30 * 60_000),
        proximaMudancaMs(90_500),
        proximaMudancaMs(800),
      ]).toEqual([60_000, 30_500, 800]);
      expect([textoRestante(0), proximaMudancaMs(0)]).toEqual(["tempo esgotado", null]);
    }),
  );

  it(
    '6. aos 30 min volta sozinho para a conta do líder e mostra "Passou de 30 minutos. Você voltou para a sua conta."',
    caso(async () => {
      const inicio = Date.parse("2027-01-15T02:50:00.000Z"); // atravessa a meia-noite de SP
      vi.useFakeTimers({ toFake: ["Date"], now: inicio });
      await entrarComoLider();
      const linha = o.st.linhas[0];
      // 1 ms antes: nada acontece.
      vi.setSystemTime(inicio + 30 * 60_000 - 1);
      await acordar();
      expect(recarregou).toEqual([]);
      expect(await usuarioNoNavegador()).toBe(U.C1);
      // No instante exato: o servidor vence a entrada e a faixa volta pela credencial, sem senha.
      vi.setSystemTime(inicio + 30 * 60_000);
      await acordar();
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(linha.status).toBe("expired");
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(metadados()).toBeNull();
      expect(window.sessionStorage.getItem(faixa.AVISO_30_MIN_KEY)).toBe("1");
      // Depois da recarga: o app abre na conta do líder, sem faixa, com o aviso (uma vez só).
      cleanup();
      montarApp("Tela Início");
      const aviso = await screen.findByTestId("aviso-voltou-30min");
      expect(aviso.textContent).toBe(`${MSG_30}Ok`);
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Ok" }));
      expect(screen.queryByTestId("aviso-voltou-30min")).toBeNull();
      cleanup();
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      expect(screen.queryByTestId("aviso-voltou-30min")).toBeNull();
      // Volta pelo botão (antes dos 30 min) NÃO mostra o aviso de tempo.
      expect(window.sessionStorage.getItem(faixa.AVISO_30_MIN_KEY)).toBeNull();
    }),
  );

  it(
    "7. localStorage guarda só ids, nome exibido e início (nunca token, prova ou e-mail do corretor)",
    caso(async () => {
      await entrarComoLider();
      await acordar();
      const meta = JSON.parse(metadados()!) as Record<string, unknown>;
      expect(Object.keys(meta).sort()).toEqual(
        [
          "actorEmail",
          "actorUserId",
          "auditId",
          "modo",
          "startedAt",
          "targetEmail",
          "targetName",
          "targetUserId",
        ].sort(),
      );
      expect(meta).toMatchObject({
        actorUserId: U.G1,
        targetUserId: U.C1,
        targetName: NOME,
        actorEmail: "",
        targetEmail: "",
        modo: "lider",
      });
      const emitida = o.st.emitidos.find((e) => e.user === U.C1)!;
      const tudo = armazenamentoTodo();
      for (const proibido of [
        emitida.access,
        emitida.refresh,
        [...cookies.values()][0]!,
        emailDe(U.C1),
      ])
        expect(tudo).not.toContain(proibido);
      expect(cookies.size).toBe(1); // a prova fica só no cookie HttpOnly do servidor
    }),
  );

  it(
    '8. plataforma continua igual: faixa "Você está vendo como", "Voltar à plataforma" pelo restore, sem prazo de 30 min',
    caso(async () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
      const inicio = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: inicio });
      await loginNavegador(U.PLAT);
      montarApp();
      await act(async () => {
        const r = await tela.entrarComoPlataformaNaTela(
          { id: U.C1 },
          {
            supabase: navegador,
            start: route.startOperationalImpersonation as never,
            finalize: route.finalizeOperationalImpersonation as never,
            restore: route.restoreOperationalImpersonation as never,
            irPara: () => undefined,
          },
        );
        expect(r.ok).toBe(true);
      });
      const b = await screen.findByTestId("impersonation-banner", {}, { timeout: 5000 });
      expect(b.textContent).toContain("Você está vendo como ");
      expect(b.textContent).toContain("Voltar à plataforma");
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(JSON.parse(metadados()!)).not.toHaveProperty("modo");
      // Passa de 30 min: nenhuma volta automática na plataforma (ela tem as regras dela).
      trilha = [];
      vi.setSystemTime(inicio + 31 * 60_000);
      await acordar();
      expect(recarregou).toEqual([]);
      expect(trilha.filter((p) => p.lado === "servidor")).toEqual([]);
      vi.useRealTimers();
      // "Voltar à plataforma": o caminho de antes (end + restore + verifyOtp), nada do líder.
      const assign = vi.fn();
      vi.spyOn(window, "location", "get").mockReturnValue({
        ...window.location,
        assign,
      } as Location);
      fireEvent.click(screen.getByRole("button", { name: "Voltar à plataforma" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/plataforma/imobiliarias"));
      expect(await usuarioNoNavegador()).toBe(U.PLAT);
      expect(trilha.some((p) => p.path === "/rest/v1/rpc/impersonation_retorno_consumir")).toBe(
        false,
      );
      expect(trilha.some((p) => p.lado === "navegador" && p.path === "/auth/v1/verify")).toBe(true);
      expect(o.st.linhas[0].status).toBe("ended");
      expect(recarregou).toEqual([]);
    }),
  );

  it(
    "9. sem entrada: nenhuma faixa (login normal, e metadados de outra pessoa não contam)",
    caso(async () => {
      await loginNavegador(U.G1);
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(screen.queryByTestId("impersonation-banner")).toBeNull();
      expect(screen.queryByText(/Você está como/)).toBeNull();
      // Metadados de líder sobrando, mas a sessão é do próprio líder (não do alvo): sem faixa e sem volta.
      cleanup();
      window.localStorage.setItem(
        IMPERSONATION_STORAGE_KEY,
        JSON.stringify({
          auditId: "c0000000-0000-4000-8000-0000000000f5",
          actorUserId: U.TL1,
          actorEmail: "",
          targetUserId: U.C2,
          targetName: "Pessoa sintética 2",
          targetEmail: "",
          startedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
          modo: "lider",
        }),
      );
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(recarregou).toEqual([]);
    }),
  );

  it(
    '10. alvo de toque ≥ 44 px (min-h-11) nos dois botões "Voltar"; medida real no Chrome 390 px (e2e)',
    caso(async () => {
      const inicio = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: inicio });
      await entrarComoLider();
      // Classe exata (token), não o "max-md:min-h-11" que o botão base já traz só no celular.
      const classes = (el: HTMLElement) => el.className.split(/\s+/);
      const topo = screen.getByTestId("faixa-entrar-como-voltar");
      expect(classes(topo)).toContain("min-h-11"); // 2,75 rem = 44 px em qualquer largura
      expect(classes(topo)).toContain("w-full"); // largura toda no celular
      fireEvent.click(screen.getByRole("button", { name: "Abrir menu" }));
      const gaveta = await screen.findByTestId("faixa-entrar-como-gaveta-voltar");
      expect(classes(gaveta)).toContain("min-h-11");
      // Toque no "Voltar" e o prazo de 30 min no mesmo instante viram UMA volta (uma prova consumida).
      trilha = [];
      await act(async () => {
        fireEvent.click(topo);
        vi.setSystemTime(inicio + 30 * 60_000);
        window.dispatchEvent(new Event("focus"));
        await new Promise((r) => setTimeout(r, 0));
      });
      await waitFor(() => expect(recarregou.length).toBeGreaterThan(0));
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(
        trilha.filter((p) => p.path === "/rest/v1/rpc/impersonation_retorno_consumir").length,
      ).toBe(1);
      expect(avisosErro).toEqual([]); // nenhuma 2ª volta falhando com "Não foi possível voltar…"
      expect(await usuarioNoNavegador()).toBe(U.G1);
    }),
  );

  it("11. total: os 10 casos acima rodaram", () => {
    executados++;
    expect(executados).toBe(11);
  });
});
