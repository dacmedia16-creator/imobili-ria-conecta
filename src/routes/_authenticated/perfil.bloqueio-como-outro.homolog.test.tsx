// @vitest-environment jsdom
// F6 — caso 8 do TOTAL=11 (SPEC t_00bd5f3c §9 F6; cartão t_76fcf7ef): E2E na HOMOLOGAÇÃO (GoTrue e PostgREST do
// projeto de homologação, com F1+F2+F2b+F3 aplicadas só durante o ensaio). Com a sessão "como outro" marcada:
// a chamada DIRETA `supabase.auth.updateUser({ password })` do navegador FALHA e auth.users não muda; o telefone
// (profiles) também é recusado e não muda; /trocar-senha, aberta pelo roteador real, só mostra o aviso.
// Controles sem sessão: o próprio corretor troca senha e telefone.
// Fixture sintética f6f60000-* (e-mails @example.test). Só roda com ENSAIO_HOMOLOG_F6=1, as variáveis da
// homologação e depois da trava (ref + host + system_identifier); sem elas, é PULADO, e o conferidor do total
// (e2e/entrar-como-bloqueios/total.mjs) reprova o TOTAL. Saída: só nomes de teste; nenhum token, e-mail ou senha.
// Roteiro: e2e/entrar-como-bloqueios/homolog.sh (aplica, fixture, roda, limpa, desfaz, compara o estado).
import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it, vi } from "vitest";

const REF = "qvhyepwduhlgqwpgmpvh";
const SYSID = "7678069749886157684";
const ENV = {
  ligado: process.env.ENSAIO_HOMOLOG_F6 === "1",
  ref: process.env.HOMOLOG_REF,
  url: process.env.HOMOLOG_URL,
  anon: process.env.HOMOLOG_ANON_KEY,
  service: process.env.HOMOLOG_SERVICE_ROLE_KEY,
  psql: process.env.ENSAIO_HOMOLOG_PSQL,
};
const LIGADO = Boolean(ENV.ligado && ENV.ref && ENV.url && ENV.anon && ENV.service && ENV.psql);
let travaOk = false;
const exigirTrava = () => {
  if (!travaOk) throw new Error("ensaio sem trava da homologação: nenhuma escrita permitida");
};
const BASE = "http://ensaio-homolog.invalid";
const ORIGEM = "https://adm.exemplo-teste.invalid";
const GES = "f6f60000-0000-4000-8000-000000000001";
const COR = "f6f60000-0000-4000-8000-000000000002";
const EMAIL = { ges: "f6h-ges@example.test", cor: "f6h-cor@example.test" };

function sqlLivre(q: string): string {
  return execFileSync("bash", [ENV.psql!, "-At", "-q", "-c", q], { encoding: "utf8" }).trim();
}
function sql(q: string): string {
  exigirTrava();
  return sqlLivre(q);
}

// Rede: /auth/v1 e /rest/v1 vão para a HOMOLOGAÇÃO, nada simulado.
const realFetch = globalThis.fetch;
let noServidor = 0;
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(BASE)) throw new Error("rota fora do ensaio");
  exigirTrava();
  const path = url.slice(BASE.length);
  if (!path.startsWith("/auth/v1/") && !path.startsWith("/rest/v1/"))
    throw new Error("rota fora do ensaio");
  const destino = `${ENV.url}${path}`;
  return input instanceof Request
    ? realFetch(new Request(destino, input), init)
    : realFetch(destino, { ...init, redirect: "error" });
});

// Transporte do TanStack Start: middlewares, validador e handler REAIS; Bearer = sessão atual do navegador.
let req: Request | undefined;
const cookies = new Map<string, string>();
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
  setCookie: (name: string, value: string, opts: { maxAge?: number }) => {
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));
vi.mock("sonner", () => ({
  toast: Object.assign(() => undefined, {
    error: () => undefined,
    success: () => undefined,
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
Object.defineProperty(window, "scrollTo", { configurable: true, value: () => undefined });

type Fn = (a: { data: unknown }) => Promise<unknown>;
let route: typeof import("@/lib/user-impersonation.functions");
let tela: typeof import("@/lib/entrar-como-tela");
let navegador: typeof import("@/integrations/supabase/client").supabase;

async function loginNavegador(email: string) {
  const { createClient } = await import("@supabase/supabase-js");
  const adm = createClient(BASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: l } = await adm.auth.admin.generateLink({ type: "magiclink", email });
  if (!l?.properties?.hashed_token) throw new Error("generateLink indisponível");
  const { error } = await navegador.auth.verifyOtp({
    token_hash: l.properties.hashed_token,
    type: "magiclink",
  });
  if (error) throw new Error("login real indisponível");
}
const sessaoAtual = async () => (await navegador.auth.getSession()).data.session;
const deps = () => ({
  supabase: navegador,
  iniciar: route.iniciarEntradaLider as unknown as Fn,
  voltar: route.voltarDaEntradaLider as unknown as Fn,
  irPara: () => undefined,
});
/** Impressão digital (md5) só das colunas que a F2 protege em auth.users e do telefone do perfil. */
const digitalAuth = () =>
  sql(
    `SELECT md5(coalesce(encrypted_password,'') || '|' || coalesce(email,'') || '|' || coalesce(phone,'') || '|' || coalesce(email_change,'')) FROM auth.users WHERE id = '${COR}'`,
  );
const telefonePerfil = () =>
  sql(`SELECT md5(coalesce(telefone,'')) FROM public.profiles WHERE id = '${COR}'`);

describe.skipIf(!LIGADO)("F6 caso 8 — E2E na HOMOLOGAÇÃO (GoTrue e PostgREST reais)", () => {
  beforeAll(async () => {
    // Trava: só a homologação (ref, host e identificador do banco), antes de qualquer escrita ou chamada.
    expect(ENV.ref).toBe(REF);
    expect(new URL(ENV.url!).host).toBe(`${REF}.supabase.co`);
    expect(sqlLivre("SELECT system_identifier::text FROM pg_control_system()")).toBe(SYSID);
    travaOk = true;
    expect(
      sql(
        `SELECT (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND tgname LIKE 'entrar_como_bloqueio_%') || '|' || public.impersonation_pode_entrar('${GES}','${COR}')::text`,
      ),
    ).toBe("2|true");
    process.env.SUPABASE_URL = BASE;
    process.env.SUPABASE_PUBLISHABLE_KEY = ENV.anon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = ENV.service;
    process.env.ENTRAR_COMO_LIDERES = "on";
    route = await import("@/lib/user-impersonation.functions");
    tela = await import("@/lib/entrar-como-tela");
    navegador = (await import("@/integrations/supabase/client")).supabase;
  });

  it("8. homologação: com sessão marcada updateUser({password}) direto FALHA e nada muda; telefone recusado; /trocar-senha pelo roteador só mostra o aviso; controles sem sessão: senha e telefone funcionam", async () => {
    const { render, screen, cleanup, waitFor } = await import("@testing-library/react");
    const { createElement } = await import("react");
    const R = await import("@tanstack/react-router");
    // Gestor entra como o corretor da equipe pelo fluxo real da tela.
    await loginNavegador(EMAIL.ges);
    expect((await sessaoAtual())!.user.id).toBe(GES);
    expect((await tela.entrarComoLiderNaTela({ id: COR, nome: null }, deps())).ok).toBe(true);
    const s = (await sessaoAtual())!;
    expect(s.user.id).toBe(COR);
    const sid = JSON.parse(Buffer.from(s.access_token.split(".")[1], "base64url").toString())
      .session_id as string;
    const audit = sql(
      `SELECT id FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}' AND status = 'active'`,
    );
    expect(audit).toMatch(/^[0-9a-f-]{36}$/);

    // /trocar-senha pelo roteador REAL (beforeLoad + componente), login só Google como no ar.
    const trocar = (await import("@/routes/trocar-senha")).Route;
    const raiz = R.createRootRoute({ component: () => createElement(R.Outlet) });
    const arvore = raiz.addChildren([
      (trocar as unknown as { update: (o: object) => never }).update({
        id: "/trocar-senha",
        path: "/trocar-senha",
        getParentRoute: () => raiz,
      }),
      R.createRoute({ getParentRoute: () => raiz, path: "/dashboard", component: () => null }),
      R.createRoute({ getParentRoute: () => raiz, path: "/auth", component: () => null }),
    ]);
    const router = R.createRouter({
      routeTree: arvore,
      history: R.createMemoryHistory({ initialEntries: ["/trocar-senha"] }),
    });
    render(createElement(R.RouterProvider, { router: router as never }));
    const caixa = await screen.findByTestId("bloqueio-como-outro", {}, { timeout: 10000 });
    expect(caixa.textContent).toContain("Disponível só na sua conta.");
    expect(router.state.location.pathname).toBe("/trocar-senha");
    expect(screen.queryByLabelText("Nova senha")).toBeNull();
    cleanup();

    // Chamada DIRETA do SDK do navegador (contornando a tela): a homologação recusa (gatilho F2).
    const antesAuth = digitalAuth();
    const antesTel = telefonePerfil();
    const senha = await navegador.auth.updateUser({ password: `F6h-${crypto.randomUUID()}` });
    expect(senha.error).not.toBeNull();
    expect(senha.error!.status).toBeGreaterThanOrEqual(400);
    expect(digitalAuth()).toBe(antesAuth);
    const tel = await navegador.from("profiles").update({ telefone: "11900000008" }).eq("id", COR);
    expect(tel.error).not.toBeNull();
    expect(telefonePerfil()).toBe(antesTel);
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${audit}'`),
    ).toBe("active");

    // Volta sem senha.
    expect(
      (await tela.voltarDaEntradaLiderNaTela({ auditId: audit, actorUserId: GES }, deps())).ok,
    ).toBe(true);
    expect((await sessaoAtual())!.user.id).toBe(GES);
    await waitFor(() =>
      expect(
        sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${audit}'`),
      ).toBe("ended"),
    );

    // Controles SEM sessão: o próprio corretor (login normal por magic link) troca senha e telefone.
    await navegador.auth.signOut({ scope: "local" });
    await loginNavegador(EMAIL.cor);
    expect((await sessaoAtual())!.user.id).toBe(COR);
    const ok = await navegador.auth.updateUser({ password: `F6h-${crypto.randomUUID()}` });
    expect(ok.error).toBeNull();
    expect(digitalAuth()).not.toBe(antesAuth);
    const novoTel = `119${String(Date.now()).slice(-8)}`;
    const telOk = await navegador
      .from("profiles")
      .update({ telefone: novoTel })
      .eq("id", COR)
      .select("id");
    expect(telOk.error).toBeNull();
    expect(telOk.data).toHaveLength(1);
    expect(telefonePerfil()).not.toBe(antesTel);
    await navegador.auth.signOut({ scope: "local" });
  }, 120_000);
});
