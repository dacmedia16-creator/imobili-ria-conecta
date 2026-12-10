// @vitest-environment jsdom
// F5 — "Entrar como" para líderes: faixa fixa + expiração de 30 min (SPEC t_00bd5f3c §5/§7/§9, cartão t_23df8555).
// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. REAIS: AppShell, AuthProvider, a faixa, as server
// functions (handler, validador e middleware requireSupabaseAuth), supabase-js do NAVEGADOR (o cliente do app)
// e o do servidor. Só a REDE (fetch) é falsa: o oráculo com estado da F3 (user-impersonation.oraculo.ts) faz o
// papel de PostgREST + GoTrue. Simulados além da rede: roteador (Link/estado da rota), Web Locks (o jsdom não
// tem) e a recarga da página (objeto de navegação da faixa). Nomes, ids e e-mails sintéticos; nada impresso.
// A medida real de toque e o texto a 390 px também são conferidos no Chrome (e2e/entrar-como-faixa/).
// TOTAL = 11 = 1 texto (computador) + 1 texto 390 px (gaveta/nome inteiro) + 1 três rotas + 1 "Voltar" = volta
//            real sem senha, só a entrada DESTA aba, com falha transitória e nova tentativa + 1 contagem pelo
//            prazo do SERVIDOR (handoff atrasado) + 1 expira pelo temporizador (sem foco) → volta com aviso
//            + 1 localStorage só metadados + 1 plataforma igual + 1 sem faixa (sem entrada, outra aba, sem
//            login) + 1 toque ≥ 44 px + 1 total.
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
/** ms que o relógio (Date falso) anda durante o bind: handoff atrasado (servidor lento). */
let atrasoHandoffMs = 0;
/** Quantas vezes a RPC da volta responde 500 (falha transitória do banco/transporte). */
let falharVolta = 0;
vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
  const full = String(i instanceof Request ? i.url : i);
  if (!full.startsWith(BASE)) return new Response("{}", { status: 404 });
  const path = full.slice(BASE.length).split("?")[0];
  const method = init?.method ?? (i instanceof Request ? i.method : "GET");
  if (path === "/rest/v1/rpc/impersonation_vincular" && atrasoHandoffMs > 0)
    vi.setSystemTime(Date.now() + atrasoHandoffMs);
  if (path === "/rest/v1/rpc/impersonation_retorno_consumir" && falharVolta > 0) {
    falharVolta--;
    trilha.push({ lado: "servidor", method, path, body: "falha-sintetica" });
    return new Response(JSON.stringify({ code: "XX000", message: "falha sintética" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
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
const { IMPERSONATION_STORAGE_KEY, IMPERSONATION_EVENT, textoRestante, proximaMudancaMs } =
  await import("@/lib/user-impersonation");
const faixa = await import("@/components/FaixaEntrarComo");
const { Route: RotaAutenticada } = await import("@/routes/_authenticated/route");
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
/**
 * Outra aba (B) do MESMO navegador com uma entrada viva DIFERENTE: linha ativa, sessão Auth do alvo, prova no
 * cookie HttpOnly próprio, trava Web Locks e os metadados do localStorage (o slot compartilhado) apontando
 * para B. Ids sintéticos distintos dos da aba A.
 */
const ID_B = "b0000000-0000-4000-8000-0000000000b5";
const SEGREDO_B = Buffer.alloc(32, 7).toString("base64url");
function abrirEntradaNaOutraAba() {
  const agora = Date.now();
  const sid = "b0000000-0000-4000-8000-00000000051d";
  o.st.authSessions.set(sid, U.C2);
  o.st.linhas.push({
    id: ID_B,
    organization_id: o.st.linhas[0]?.organization_id ?? "",
    actor_user_id: U.TL1,
    target_user_id: U.C2,
    auth_session_id: sid,
    status: "active",
    requested_at: new Date(agora).toISOString(),
    started_at: new Date(agora).toISOString(),
    ended_at: null,
    expires_at: new Date(agora + 30 * 60_000).toISOString(),
    legado: false,
  });
  o.st.retorno.set(ID_B, {
    prova: o.prova(SEGREDO_B),
    sid,
    ator: U.TL1,
    alvo: U.C2,
    ini: agora,
    consumido: false,
  });
  cookies.set(route.cookieRetorno(ID_B), `${ID_B}.${SEGREDO_B}`);
  travas.set(memoria.TRAVA_ENTRADA + ID_B, 1);
  const metaB = JSON.stringify({
    auditId: ID_B,
    actorUserId: U.TL1,
    actorEmail: "",
    targetUserId: U.C2,
    targetName: "Pessoa sintética 2",
    targetEmail: "",
    startedAt: new Date(agora).toISOString(),
    modo: "lider",
  });
  window.localStorage.setItem(IMPERSONATION_STORAGE_KEY, metaB);
  // Qualquer releitura do app (o aviso de mudança nos metadados) passa a ver o slot de B.
  window.dispatchEvent(new CustomEvent(IMPERSONATION_EVENT));
  return { sid, metaB };
}
/** B continua inteira: linha ativa, sessão Auth, prova não consumida, cookie, trava e metadados. */
function confereOutraAbaIntacta(b: { sid: string; metaB: string }) {
  const l = o.st.linhas.find((x) => x.id === ID_B)!;
  expect(l.status).toBe("active");
  expect(o.st.authSessions.get(b.sid)).toBe(U.C2);
  expect(o.st.retorno.get(ID_B)!.consumido).toBe(false);
  expect(cookies.get(route.cookieRetorno(ID_B))).toBe(`${ID_B}.${SEGREDO_B}`);
  expect(travas.has(memoria.TRAVA_ENTRADA + ID_B)).toBe(true);
  expect(metadados()).toBe(b.metaB);
  expect(
    trilha.some(
      (p) => p.path === "/rest/v1/rpc/impersonation_retorno_consumir" && p.body.includes(ID_B),
    ),
  ).toBe(false);
}
const consumos = () =>
  trilha
    .filter(
      (p) =>
        p.path === "/rest/v1/rpc/impersonation_retorno_consumir" && p.body !== "falha-sintetica",
    )
    .map((p) => (JSON.parse(p.body) as { _sessao: string })._sessao);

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
  atrasoHandoffMs = 0;
  falharVolta = 0;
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
      // O conteúdo desce a altura REAL da faixa (variável medida), com 3 rem/5,75 rem como padrão.
      expect(f.className).toContain("md:min-h-[calc(3rem+env(safe-area-inset-top))]");
      expect(document.querySelector("main")!.className).toContain(
        "pt-[var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))]",
      );
      expect(await usuarioNoNavegador()).toBe(U.C1);
    }),
  );

  it(
    "2. celular (390 px): nome INTEIRO (sem reticências) no topo e a mesma faixa dentro da gaveta",
    caso(async () => {
      const f = await entrarComoLider();
      // Topo: coluna com altura mínima de 5,75 rem que CRESCE com o nome; cabeçalho e conteúdo descem a altura
      // medida. Nenhum corte do nome (a medida do texto visível é no Chrome real, e2e).
      expect(f.className).toContain("flex-col");
      expect(f.className).toContain("min-h-[calc(5.75rem+env(safe-area-inset-top))]");
      expect(f.className.split(/\s+/)).not.toContain("h-[calc(5.75rem+env(safe-area-inset-top))]");
      expect(f.querySelector(".truncate, .line-clamp-1, .text-ellipsis")).toBeNull();
      expect(screen.getByTestId("faixa-entrar-como-texto").className).toContain("break-words");
      expect(screen.getByTestId("cabecalho-celular").className).toContain(
        "top-[var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))]",
      );
      expect(document.querySelector("main")!.className).toContain(
        "pt-[var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))]",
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
    '4. "Voltar para minha conta": volta real (HttpOnly) sem senha, SÓ da entrada desta aba; falha transitória → tenta de novo',
    caso(async () => {
      await entrarComoLider();
      const linhaA = o.st.linhas[0];
      // Outra aba abre OUTRA entrada depois: o slot compartilhado do localStorage passa a ser dela.
      const b = abrirEntradaNaOutraAba();
      await acordar();
      // A faixa desta aba continua sendo a da entrada A (memória da aba), não a de B.
      expect(screen.getByTestId("faixa-entrar-como-texto").textContent).toBe(TEXTO_FAIXA);
      // 1ª tentativa: o banco não responde (500). Nada de sucesso, nada apagado, botão volta a ficar ativo.
      falharVolta = 1;
      trilha = [];
      fireEvent.click(screen.getByTestId("faixa-entrar-como-voltar"));
      await waitFor(() => expect(avisosErro).toEqual([route.MSG_LIDER.voltar]));
      const botao = screen.getByTestId("faixa-entrar-como-voltar") as HTMLButtonElement;
      await waitFor(() => expect(botao.disabled).toBe(false));
      expect(botao.textContent).toBe("Voltar para minha conta");
      expect(recarregou).toEqual([]);
      expect(linhaA.status).toBe("active");
      expect(cookies.has(route.cookieRetorno(linhaA.id))).toBe(true); // prova mantida para a nova tentativa
      expect(await usuarioNoNavegador()).toBe(U.C1);
      expect(screen.getByTestId("faixa-entrar-como")).toBeTruthy();
      confereOutraAbaIntacta(b);
      // 2ª tentativa (rede de volta): volta pela prova de A, sem senha, e B continua ativa.
      trilha = [];
      fireEvent.click(botao);
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(consumos()).toEqual([linhaA.id]);
      const servidor = trilha.filter((p) => p.lado === "servidor").map((p) => p.path);
      expect(servidor).not.toContain("/rest/v1/operational_impersonation_sessions");
      expect(trilha.some((p) => p.path === "/auth/v1/token" && /password/.test(p.body))).toBe(
        false,
      );
      expect(document.querySelector('input[type="password"]')).toBeNull();
      expect(linhaA.status).toBe("ended");
      expect(o.st.authSessions.has(linhaA.auth_session_id!)).toBe(false);
      expect(cookies.has(route.cookieRetorno(linhaA.id))).toBe(false);
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(avisosErro).toEqual([route.MSG_LIDER.voltar]); // só o da 1ª tentativa
      confereOutraAbaIntacta(b);
      // A mesma porta pela gaveta (outra entrada nesta aba, mesma volta real, sem outra aba).
      cleanup();
      recarregou.length = 0;
      window.localStorage.clear();
      await entrarComoLider(U.G1, U.C1);
      const linhaA2 = o.st.linhas.at(-1)!;
      fireEvent.click(screen.getByRole("button", { name: "Abrir menu" }));
      fireEvent.click(await screen.findByTestId("faixa-entrar-como-gaveta-voltar"));
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(linhaA2.status).toBe("ended");
    }),
  );

  it(
    "5. contagem pelo prazo do SERVIDOR (reserva): handoff atrasado 4 min → começa em 26 min; 20 → 1 → menos de 1",
    caso(async () => {
      const inicio = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: inicio });
      atrasoHandoffMs = 4 * 60_000; // reserva às `inicio`; o bind e a resposta chegam 4 min depois
      await entrarComoLider();
      atrasoHandoffMs = 0;
      const linha = o.st.linhas[0];
      expect(Date.parse(linha.expires_at!)).toBe(inicio + 30 * 60_000); // prazo nasce na reserva
      expect(memoria.entradaDaAba()!.expiresAt).toBe(linha.expires_at); // a aba conta até ele
      const tempo = () => screen.getByTestId("faixa-entrar-como-tempo").textContent;
      expect(tempo()).toBe("restam 26 min"); // não "30": o relógio do servidor já andou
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
    '6. no vencimento do servidor volta SOZINHO pelo temporizador (sem foco) e mostra "Passou de 30 minutos. Você voltou para a sua conta."',
    caso(async () => {
      // Relógio e temporizadores falsos que também andam sozinhos (a rede falsa e o SDK continuam vivos).
      const inicio = Date.parse("2027-01-15T02:50:00.000Z"); // atravessa a meia-noite de SP
      vi.useFakeTimers({
        toFake: ["Date", "setTimeout", "clearTimeout"],
        now: inicio,
        shouldAdvanceTime: true,
      });
      atrasoHandoffMs = 3 * 60_000; // handoff atrasado: o vencimento é o da reserva, não o do fim da troca
      await entrarComoLider();
      atrasoHandoffMs = 0;
      const linha = o.st.linhas[0];
      const vence = Date.parse(linha.expires_at!);
      expect(vence).toBe(inicio + 30 * 60_000);
      // Outra aba abre outra entrada: a volta automática desta aba não pode consumir a dela.
      const b = abrirEntradaNaOutraAba();
      const foco = vi.fn();
      window.addEventListener("focus", foco);
      document.addEventListener("visibilitychange", foco);
      // 1 ms antes do vencimento do servidor: nada acontece.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(vence - 1 - Date.now());
      });
      expect(Date.now()).toBe(vence - 1);
      expect(recarregou).toEqual([]);
      expect(consumos()).toEqual([]);
      expect(await usuarioNoNavegador()).toBe(U.C1);
      // No instante exato: só o temporizador (nenhum evento de foco) dispara a volta pela credencial.
      trilha = [];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(foco).not.toHaveBeenCalled();
      window.removeEventListener("focus", foco);
      document.removeEventListener("visibilitychange", foco);
      expect(consumos()).toEqual([linha.id]);
      // A sessão do corretor já foi removida pelo vencimento no servidor; a volta autorizada funcionou assim mesmo.
      expect(linha.status).toBe("expired");
      expect(o.st.authSessions.has(linha.auth_session_id!)).toBe(false);
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(window.sessionStorage.getItem(faixa.AVISO_30_MIN_KEY)).toBe("1");
      confereOutraAbaIntacta(b);
      vi.useRealTimers();
      // Depois da recarga: o app abre na conta do líder, sem faixa, com o aviso exato (uma vez só).
      cleanup();
      memoria.desligarSessaoEmMemoria(); // a recarga zera a memória da aba
      montarApp("Tela Início");
      const aviso = await screen.findByTestId("aviso-voltou-30min");
      expect(aviso.textContent).toBe(`${MSG_30}Ok`);
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(await usuarioNoNavegador()).toBe(U.G1);
      fireEvent.click(screen.getByRole("button", { name: "Ok" }));
      expect(screen.queryByTestId("aviso-voltou-30min")).toBeNull();
      cleanup();
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      expect(screen.queryByTestId("aviso-voltou-30min")).toBeNull();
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
      expect(meta).not.toHaveProperty("expiresAt"); // o prazo fica só na memória da aba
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
    "9. sem faixa: login normal, metadados de líder de OUTRA aba (sem a sessão nesta aba) e sem login (redireciona)",
    caso(async () => {
      await loginNavegador(U.G1);
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(screen.queryByTestId("impersonation-banner")).toBeNull();
      expect(screen.queryByText(/Você está como/)).toBeNull();
      // Metadados de líder no slot compartilhado, vivos em OUTRA aba: esta aba (o próprio líder) não mostra
      // faixa nem volta nada.
      cleanup();
      const b = abrirEntradaNaOutraAba();
      trilha = [];
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(screen.queryByText(/Você está como/)).toBeNull();
      expect(recarregou).toEqual([]);
      confereOutraAbaIntacta(b);
      // O próprio corretor logado normalmente nesta aba, com a entrada de outra aba apontando para ele: os
      // metadados batem com a sessão, mas a entrada não é desta aba → sem faixa e sem volta.
      cleanup();
      await loginNavegador(U.C2);
      montarApp("Tela Início");
      await screen.findByText("Tela Início");
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(await usuarioNoNavegador()).toBe(U.C2);
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
      expect(screen.queryByTestId("impersonation-banner")).toBeNull();
      expect(screen.queryByText(/Você está como/)).toBeNull();
      expect(recarregou).toEqual([]);
      confereOutraAbaIntacta(b);
      // Sem login: a rota autenticada REAL manda para /auth antes de montar a casca; nenhuma volta é chamada.
      cleanup();
      await navegador.auth.signOut({ scope: "local" });
      trilha = [];
      const beforeLoad = (
        RotaAutenticada as unknown as {
          options: { beforeLoad: (a: { location: { pathname: string } }) => Promise<void> };
        }
      ).options.beforeLoad;
      await expect(beforeLoad({ location: { pathname: "/dashboard" } })).rejects.toEqual({
        to: "/auth",
      });
      expect(trilha.filter((p) => p.lado === "servidor")).toEqual([]);
      expect(consumos()).toEqual([]);
      expect(screen.queryByTestId("faixa-entrar-como")).toBeNull();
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
