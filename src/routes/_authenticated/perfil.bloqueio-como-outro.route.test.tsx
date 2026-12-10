// @vitest-environment jsdom
// F6 — "Entrar como" líderes: bloqueios na tela (SPEC t_00bd5f3c §6.2, §7, §9; cartão t_76fcf7ef).
// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. REAIS: páginas /perfil, /trocar-senha e /redefinir-senha,
// AppShell, AuthProvider, as server functions (handler, validador e middleware) e o supabase-js do NAVEGADOR e
// do servidor. Só a REDE (fetch) é falsa: o oráculo com estado da F3 (user-impersonation.oraculo.ts) faz o papel
// de PostgREST + GoTrue; rotas que o oráculo não conhece (leituras secundárias do perfil) respondem vazio.
// Simulados além da rede: roteador (Link/estado da rota), Web Locks (o jsdom não tem), a recarga da página e a
// chave LOGIN_SO_GOOGLE (para a tela de senha existir; no ar ela está ligada e a senha nem aparece).
// Nomes, ids e e-mails sintéticos; nada impresso.
// TOTAL = 11 (SPEC §9 F6) — 10 aqui + 1 E2E com GoTrue REAL (perfil.bloqueio-como-outro.gotrue.test.ts):
//   1 perfil: senha bloqueada  2 perfil: telefone bloqueado (nada gravado)  3 perfil: e-mail bloqueado e
//   "Voltar para minha conta" = volta real sem senha  4 /trocar-senha bloqueada  5 /redefinir-senha bloqueada
//   (sessão da plataforma)  6 menus de usuários/permissões ocultos  7 "Excluir conta" não existe
//   [8 = E2E GoTrue real: updateUser com sessão marcada FALHA]  9 controle sem sessão: senha funciona
//   10 controle sem sessão: telefone funciona  11 total.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ComponentType, type ReactNode } from "react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BASE, ORIGEM, U, criarOraculo } from "@/lib/user-impersonation.oraculo";

process.env.SUPABASE_URL = BASE;
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_sintetica";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_sintetica";

const flags = vi.hoisted(() => ({ soGoogle: true }));
vi.mock("@/lib/login-so-google", () => ({
  get LOGIN_SO_GOOGLE() {
    return flags.soGoogle;
  },
  SENHA_DESATIVADA: "Senha desativada.",
}));

let o = criarOraculo();
type Passo = { lado: "navegador" | "servidor"; method: string; path: string; body: string };
let trilha: Passo[] = [];
let noServidor = 0;
/** Papéis que o banco devolveria para cada usuário (pelo `sub` do JWT); ausente = corretor. */
let papeisDe = new Map<string, string[]>();
const TELEFONE_SALVO = "(11) 90000-0001";
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
function subDoPedido(i: RequestInfo | URL, init?: RequestInit): string | null {
  const h = new Headers(init?.headers ?? (i instanceof Request ? i.headers : undefined));
  const tok = (h.get("authorization") ?? "").replace(/^Bearer /, "");
  try {
    return JSON.parse(Buffer.from(tok.split(".")[1] ?? "", "base64url").toString()).sub ?? null;
  } catch {
    return null;
  }
}
vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
  const full = String(i instanceof Request ? i.url : i);
  if (!full.startsWith(BASE)) return new Response("{}", { status: 404 });
  const [path, qs = ""] = full.slice(BASE.length).split("?");
  const method = init?.method ?? (i instanceof Request ? i.method : "GET");
  const body = typeof init?.body === "string" ? init.body : "";
  trilha.push({ lado: noServidor > 0 ? "servidor" : "navegador", method, path, body });
  const sub = subDoPedido(i, init);
  // Perfil (leitura da própria linha e gravação do telefone): o que o PostgREST devolveria com a RLS.
  if (path === "/rest/v1/profiles" && method === "GET" && qs.includes("telefone"))
    return json({ nome: "Pessoa sintética", telefone: TELEFONE_SALVO, avatar_url: null });
  if (path === "/rest/v1/profiles" && method === "PATCH") return json([], 200);
  if (path === "/rest/v1/user_roles" && method === "GET" && noServidor === 0)
    return json((papeisDe.get(sub ?? "") ?? ["corretor"]).map((role) => ({ role })));
  if (path === "/auth/v1/user" && method === "PUT")
    return json({ id: sub, aud: "authenticated", email: "x@example.invalid" });
  const r = await o.fetchFalso(i, init);
  if (r.status === 404 && noServidor === 0)
    return path.startsWith("/rest/v1/rpc/") ? json(null) : json([]);
  return r;
});

// Transporte do TanStack: middlewares, validador e handler REAIS; o Bearer é o da sessão ATUAL do navegador.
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
let rotaAtual = "/perfil";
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
const faixa = await import("@/components/FaixaEntrarComo");
const { AuthProvider } = await import("@/lib/auth");
const { AppShell } = await import("@/components/AppShell");
const comp = (m: { Route: unknown }) =>
  (m.Route as { options: { component: ComponentType } }).options.component;
const Perfil = comp(await import("@/routes/_authenticated/perfil"));
const TrocarSenha = comp(await import("@/routes/trocar-senha"));
const RedefinirSenha = comp(await import("@/routes/redefinir-senha"));

type Fn = (a: { data: unknown }) => Promise<unknown>;
const TITULO = "Disponível só na sua conta.";
const TEXTO_BLOQUEIO = `${TITULO} Volte para a sua conta para trocar senha, e-mail ou telefone.Voltar para minha conta`;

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
const depsLider = () => ({
  supabase: navegador,
  iniciar: route.iniciarEntradaLider as unknown as Fn,
  voltar: route.voltarDaEntradaLider as unknown as Fn,
  irPara: () => undefined,
});
const depsPlataforma = () => ({
  supabase: navegador,
  start: route.startOperationalImpersonation as never,
  finalize: route.finalizeOperationalImpersonation as never,
  restore: route.restoreOperationalImpersonation as never,
  irPara: () => undefined,
});
/** Gestor entra como corretor da equipe pela função da tela (a mesma da lista). */
async function entrarComoLider(lider: string = U.G1, alvo: string = U.C1) {
  await loginNavegador(lider);
  let r: { ok: boolean } = { ok: false };
  await act(async () => {
    r = await tela.entrarComoLiderNaTela({ id: alvo, nome: null }, depsLider());
  });
  expect(r.ok).toBe(true);
  expect(await usuarioNoNavegador()).toBe(alvo);
  trilha = [];
}
async function entrarComoPlataforma(alvo: string = U.C1) {
  process.env.ENTRAR_COMO_LIDERES = "off";
  await loginNavegador(U.PLAT);
  let r: { ok: boolean } = { ok: false };
  await act(async () => {
    r = await tela.entrarComoPlataformaNaTela({ id: alvo }, depsPlataforma());
  });
  expect(r.ok).toBe(true);
  expect(await usuarioNoNavegador()).toBe(alvo);
  trilha = [];
}
const noApp = (c: ComponentType) =>
  render(createElement(AuthProvider, null, createElement(AppShell, null, createElement(c))));
const sozinha = (c: ComponentType) => render(createElement(c));
const escritas = () =>
  trilha.filter(
    (p) =>
      (p.path === "/auth/v1/user" && p.method === "PUT") ||
      (p.path === "/rest/v1/profiles" && p.method === "PATCH"),
  );
/** Perfil montado e lido (o campo de telefone já mostra o valor do banco). */
async function perfilPronto() {
  const tel = (await screen.findByLabelText(
    "Telefone (WhatsApp)",
    {},
    { timeout: 5000 },
  )) as HTMLInputElement;
  await waitFor(() => expect(tel.value).toBe(TELEFONE_SALVO));
  return tel;
}

const recarregou: string[] = [];
let executados = 0;
const caso = (fn: () => Promise<void>) => async () => {
  await fn();
  executados++;
};

beforeEach(() => {
  o = criarOraculo();
  trilha = [];
  cookies = new Map();
  papeisDe = new Map();
  recarregou.length = 0;
  avisos.length = 0;
  rotaAtual = "/perfil";
  flags.soGoogle = true;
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

describe('F6 — bloqueios na tela com sessão "como outro" (rota real + supabase-js), TOTAL=11', () => {
  it(
    "1. perfil: SENHA bloqueada (cartão Segurança vira o aviso, sem campos nem updateUser)",
    caso(async () => {
      flags.soGoogle = false; // com o login só Google a senha nem aparece; aqui o cartão existe
      await entrarComoLider();
      noApp(Perfil);
      await perfilPronto();
      expect(screen.queryByLabelText("Nova senha")).toBeNull();
      expect(screen.queryByLabelText("Confirmar nova senha")).toBeNull();
      expect(screen.queryByRole("button", { name: "Alterar senha" })).toBeNull();
      const seguranca = screen.getByText("Segurança").closest(".rounded-xl, [class*='card']")!;
      const caixa = within(seguranca as HTMLElement).getByTestId("bloqueio-como-outro");
      expect(caixa.textContent).toBe(TEXTO_BLOQUEIO);
      expect(escritas()).toEqual([]);
    }),
  );

  it(
    "2. perfil: TELEFONE bloqueado (campo travado com o valor do banco; Salvar não grava nada)",
    caso(async () => {
      await entrarComoLider();
      noApp(Perfil);
      const tel = await perfilPronto();
      expect(tel.disabled).toBe(true);
      expect(tel.getAttribute("aria-describedby")).toBe("perfil-bloqueio-como-outro");
      // Mesmo forçando a mudança no campo (DOM alterado), nada vira gravação.
      fireEvent.change(tel, { target: { value: "(11) 98888-7777" } });
      expect(tel.value).toBe(TELEFONE_SALVO);
      // O botão Salvar da seção não fica "alterado" (o telefone não conta) e o clique não grava.
      const salvar = screen.getByTestId("perfil-salvar-contato") as HTMLButtonElement;
      expect(salvar.tagName).toBe("BUTTON");
      expect(salvar.disabled).toBe(true);
      fireEvent.click(salvar);
      await act(async () => new Promise((r) => setTimeout(r, 30)));
      expect(escritas()).toEqual([]);
      expect(document.getElementById("perfil-bloqueio-como-outro")!.textContent).toBe(
        TEXTO_BLOQUEIO,
      );
    }),
  );

  it(
    '3. perfil: E-MAIL bloqueado (só leitura, aviso) e "Voltar para minha conta" = volta real, sem senha',
    caso(async () => {
      await entrarComoLider();
      noApp(Perfil);
      await perfilPronto();
      expect(document.querySelector('input[type="email"], input[name*="mail" i]')).toBeNull();
      const caixa = document.getElementById("perfil-bloqueio-como-outro")!;
      expect(caixa.textContent).toContain("e-mail");
      fireEvent.click(within(caixa).getByRole("button", { name: "Voltar para minha conta" }));
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(trilha.some((p) => p.path === "/rest/v1/rpc/impersonation_retorno_consumir")).toBe(
        true,
      );
      // Sem senha: nenhum login por senha na volta.
      expect(trilha.some((p) => p.path === "/auth/v1/token" && p.body.includes("password"))).toBe(
        false,
      );
      expect(o.st.linhas[0].status).toBe("ended");
      expect(escritas()).toEqual([]);
    }),
  );

  it(
    "4. /trocar-senha bloqueada com a mesma saída (sessão de líder), sem formulário nem updateUser",
    caso(async () => {
      flags.soGoogle = false;
      await entrarComoLider();
      sozinha(TrocarSenha);
      const caixa = await screen.findByTestId("bloqueio-como-outro");
      expect(caixa.textContent).toBe(TEXTO_BLOQUEIO);
      expect(screen.queryByLabelText("Nova senha")).toBeNull();
      expect(screen.queryByRole("button", { name: "Salvar e continuar" })).toBeNull();
      // A saída funciona fora da casca do app: volta real e recarga no Início.
      fireEvent.click(within(caixa).getByRole("button", { name: "Voltar para minha conta" }));
      await waitFor(() => expect(recarregou).toEqual(["/dashboard"]));
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(escritas()).toEqual([]);
    }),
  );

  it(
    "5. /redefinir-senha bloqueada com a mesma saída (sessão da PLATAFORMA), sem formulário nem updateUser",
    caso(async () => {
      flags.soGoogle = false;
      await entrarComoPlataforma();
      sozinha(RedefinirSenha);
      const caixa = await screen.findByTestId("bloqueio-como-outro");
      expect(caixa.textContent).toBe(TEXTO_BLOQUEIO);
      expect(screen.queryByLabelText("Nova senha")).toBeNull();
      expect(screen.queryByRole("button", { name: "Redefinir senha" })).toBeNull();
      fireEvent.click(within(caixa).getByRole("button", { name: "Voltar para minha conta" }));
      await waitFor(() => expect(recarregou).toEqual(["/plataforma/imobiliarias"]));
      expect(await usuarioNoNavegador()).toBe(U.PLAT);
      expect(escritas()).toEqual([]);
    }),
  );

  it(
    "6. menus de usuários/permissões ocultos com sessão (menu, busca e barra usam o mesmo); sem sessão, iguais",
    caso(async () => {
      // Alvo com papel que VÊ "Usuários" (gestor), para o teste não passar só por causa do papel.
      papeisDe.set(U.C1, ["gestor"]);
      const links = () => document.querySelectorAll('a[href="/admin/usuarios"]').length;
      // Controle: o mesmo usuário com a própria sessão vê o item.
      await loginNavegador(U.C1);
      noApp(() => createElement("p", null, "Tela"));
      await waitFor(() => expect(links()).toBeGreaterThan(0));
      cleanup();
      await navegador.auth.signOut({ scope: "local" });
      // Plataforma "entra como" ele: some.
      await entrarComoPlataforma(U.C1);
      noApp(() => createElement("p", null, "Tela"));
      await screen.findByTestId("impersonation-banner", {}, { timeout: 5000 });
      await waitFor(() => expect(screen.getAllByText("Equipes").length).toBeGreaterThan(0));
      expect(links()).toBe(0);
      expect(document.querySelectorAll('a[href="/plataforma/usuarios"]').length).toBe(0);
      cleanup();
      // Líder (gestor) "entra como" corretor da equipe: também não aparece.
      await navegador.auth.signOut({ scope: "local" });
      o = criarOraculo();
      process.env.ENTRAR_COMO_LIDERES = "on";
      papeisDe = new Map([[U.C1, ["gestor"]]]);
      await entrarComoLider();
      noApp(() => createElement("p", null, "Tela"));
      await screen.findByTestId("faixa-entrar-como", {}, { timeout: 5000 });
      await waitFor(() => expect(screen.getAllByText("Equipes").length).toBeGreaterThan(0));
      expect(links()).toBe(0);
    }),
  );

  it(
    '7. "Excluir conta" não existe (tela, menu e nenhum caminho do navegador que apague a conta)',
    caso(async () => {
      await entrarComoLider();
      noApp(Perfil);
      await perfilPronto();
      expect(
        screen.queryByText(/exclu(ir|a)\s+(minha\s+)?conta|apagar\s+(minha\s+)?conta/i),
      ).toBeNull();
      // Nenhum código de tela/navegador chama exclusão de usuário (só o servidor da plataforma, com guarda F3).
      const arquivos: string[] = [];
      const andar = (d: string) => {
        for (const n of readdirSync(d)) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) andar(p);
          else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) arquivos.push(p);
        }
      };
      andar(join(process.cwd(), "src/routes"));
      andar(join(process.cwd(), "src/components"));
      const achados = arquivos.filter((p) =>
        /deleteUser\(|delete_my_account|excluir_conta|Excluir conta/i.test(readFileSync(p, "utf8")),
      );
      expect(achados).toEqual([]);
    }),
  );

  it(
    "9. controle SEM sessão: senha funciona (formulário real chama updateUser com a nova senha)",
    caso(async () => {
      flags.soGoogle = false;
      await loginNavegador(U.C1);
      noApp(Perfil);
      await perfilPronto();
      expect(screen.queryByTestId("bloqueio-como-outro")).toBeNull();
      fireEvent.change(screen.getByLabelText("Nova senha"), {
        target: { value: "senha-sintetica-9" },
      });
      fireEvent.change(screen.getByLabelText("Confirmar nova senha"), {
        target: { value: "senha-sintetica-9" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Alterar senha" }));
      await waitFor(() => expect(avisos).toContain("ok:Senha alterada"));
      const put = trilha.filter((p) => p.path === "/auth/v1/user" && p.method === "PUT");
      expect(put).toHaveLength(1);
      expect(JSON.parse(put[0].body).password).toBe("senha-sintetica-9");
      // /trocar-senha também mostra o formulário sem sessão "como outro".
      cleanup();
      sozinha(TrocarSenha);
      expect(await screen.findByLabelText("Nova senha")).toBeTruthy();
      expect(screen.queryByTestId("bloqueio-como-outro")).toBeNull();
    }),
  );

  it(
    "10. controle SEM sessão: telefone funciona (campo livre; Salvar grava o telefone no perfil)",
    caso(async () => {
      await loginNavegador(U.C1);
      noApp(Perfil);
      const tel = await perfilPronto();
      expect(tel.disabled).toBe(false);
      expect(screen.queryByTestId("bloqueio-como-outro")).toBeNull();
      fireEvent.change(tel, { target: { value: "(11) 98888-7777" } });
      const salvar = screen.getByTestId("perfil-salvar-contato") as HTMLButtonElement;
      expect(salvar.disabled).toBe(false);
      fireEvent.click(salvar);
      await waitFor(() => expect(avisos).toContain("ok:Contato e aniversário salvos"));
      const patch = trilha.filter((p) => p.path === "/rest/v1/profiles" && p.method === "PATCH");
      expect(patch).toHaveLength(1);
      expect(JSON.parse(patch[0].body)).toEqual({ telefone: "(11) 98888-7777" });
    }),
  );

  it("11. total: os 9 casos desta suíte rodaram (+ o 8, E2E com GoTrue real, em arquivo próprio)", () => {
    executados++;
    expect(executados).toBe(10);
  });
});
