// @vitest-environment jsdom
// F6 — caso 8 do TOTAL=11 (SPEC t_00bd5f3c §9 F6): E2E com GoTrue REAL. Com sessão "como outro" marcada, a
// chamada DIRETA do navegador `supabase.auth.updateUser({ password })` FALHA e nada muda em auth.users; o
// telefone (profiles) também é recusado pelo banco. Controles sem sessão: o próprio corretor troca senha e
// telefone. A tela /trocar-senha montada com a MESMA sessão real mostra o bloqueio.
// Banco/Auth: trio DESCARTÁVEL f3e-* (GoTrue v2.197.0 + PostgREST v12.2.3 + Postgres com F1+F2+F2b+F3, rede
// Docker interna) — o mesmo do ensaio F3/F3c; nunca produção. Só roda com ENSAIO_GOTRUE/ENSAIO_REST/
// ENSAIO_JWT_SECRET/ENSAIO_PG e depois da trava de isolamento (provarIsolamento, só leituras); sem elas, é
// pulado. A montagem abaixo é a do ensaio F3c (entrar-como-tela.gotrue.test.tsx), sem mudança de lógica.
// Saída: só nomes de teste e booleanos; nenhum token, e-mail, senha ou nome.
import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as workerThreads from "node:worker_threads";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ENV = {
  gotrue: process.env.ENSAIO_GOTRUE,
  rest: process.env.ENSAIO_REST,
  secret: process.env.ENSAIO_JWT_SECRET,
  pg: process.env.ENSAIO_PG,
};
const LIGADO = Boolean(ENV.gotrue && ENV.rest && ENV.secret && ENV.pg);
let travaOk = false;
function exigirTrava() {
  if (!travaOk) throw new Error("ensaio sem prova de isolamento: nenhuma escrita permitida");
}
const BASE = "http://ensaio-local.invalid";
const ORIGEM = "https://adm.exemplo-teste.invalid";
const md5 = (k: string) =>
  createHash("md5")
    .update(`ecp-${k}`)
    .digest("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
// Alvos f3e-* já montados pelo ensaio da F3 (mesmos ids); conferidos no beforeAll.
const alvoId = (n: number) => `f3e00000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COR_G = alvoId(1); // corretor da equipe do gestor ecp-ges
const COR_T = alvoId(2); // corretor da equipe do TL ecp-tl

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims: Record<string, unknown>) {
  const h = b64({ alg: "HS256", typ: "JWT" });
  const p = b64({
    iss: "ensaio",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  });
  return `${h}.${p}.${createHmac("sha256", ENV.secret ?? "x")
    .update(`${h}.${p}`)
    .digest("base64url")}`;
}
function sql(q: string): string {
  exigirTrava();
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      ENV.pg!,
      "psql",
      "-U",
      "supabase_admin",
      "-d",
      "postgres",
      "-X",
      "-q",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: q, encoding: "utf8" },
  ).trim();
}

// Rede: só roteia /auth/v1 → GoTrue e /rest/v1 → PostgREST (nada simulado). Registra o LADO de cada chamada.
const realFetch = globalThis.fetch;
let noServidor = 0;
let trilha: { lado: string; path: string }[] = [];
let antesDoVincular: (() => Promise<void>) | null = null;
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(BASE)) throw new Error("rota fora do ensaio");
  exigirTrava();
  const path = url.slice(BASE.length);
  trilha.push({ lado: noServidor > 0 ? "servidor" : "navegador", path: path.split("?")[0] });
  if (path.startsWith("/rest/v1/rpc/impersonation_vincular") && antesDoVincular) {
    const f = antesDoVincular;
    antesDoVincular = null;
    await f();
  }
  const destino = path.startsWith("/auth/v1/")
    ? `${ENV.gotrue}${path.slice("/auth/v1".length)}`
    : path.startsWith("/rest/v1/")
      ? `${ENV.rest}${path.slice("/rest/v1".length)}`
      : null;
  if (!destino) throw new Error("rota fora do ensaio");
  return input instanceof Request
    ? realFetch(new Request(destino, input), init)
    : realFetch(destino, { ...init, redirect: "error" });
});

// Transporte do TanStack: middlewares, validador e handler REAIS; como o attacher do app, cada chamada leva o
// Bearer da sessão atual do navegador.
let req: Request | undefined;
const cookies = new Map<string, string>();
const pedido = (h: Record<string, string>) =>
  new Request(`${ORIGEM}/_serverFn/x`, { method: "POST", headers: { origin: ORIGEM, ...h } });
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
  setCookie: (name: string, value: string, opts: { maxAge?: number }) => {
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));

// Web Locks REAL (implementação do Node), no navigator do jsdom.
const locksReais = (workerThreads as unknown as { locks?: unknown }).locks;
Object.defineProperty(window.navigator, "locks", { value: locksReais, configurable: true });

/** Todas as chaves de localStorage e sessionStorage (inclusive `sb-*` do SDK). */
function armazenamentoTodo(): string {
  const out: string[] = [];
  for (const s of [window.localStorage, window.sessionStorage])
    for (let i = 0; i < s.length; i++) out.push(`${s.key(i)}=${s.getItem(s.key(i)!)}`);
  return out.join("\n");
}

type Fn = (a: { data: unknown }) => Promise<unknown>;
let route: typeof import("@/lib/user-impersonation.functions");
let tela: typeof import("@/lib/entrar-como-tela");
let TrocarSenha: import("react").ComponentType;
let navegador: typeof import("@/integrations/supabase/client").supabase;

/** Login normal do líder no NAVEGADOR (magic link gerado pelo Admin API e consumido pelo cliente do app). */
async function loginNavegador(k: string) {
  const { createClient } = await import("@supabase/supabase-js");
  const adm = createClient(BASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: l } = await adm.auth.admin.generateLink({
    type: "magiclink",
    email: `ecp-${k}@example.test`,
  });
  if (!l?.properties?.hashed_token) throw new Error("generateLink indisponível");
  const { error } = await navegador.auth.verifyOtp({
    token_hash: l.properties.hashed_token,
    type: "magiclink",
  });
  if (error) throw new Error("login real indisponível");
  trilha = [];
}
const sidDe = (access: string) =>
  JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString()).session_id as string;
const noNavegador = async () => (await navegador.auth.getSession()).data.session;
const deps = () => ({
  supabase: navegador,
  iniciar: route.iniciarEntradaLider as unknown as Fn,
  voltar: route.voltarDaEntradaLider as unknown as Fn,
  irPara: vi.fn(),
});

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: () => null,
  useNavigate: () => () => Promise.resolve(),
  useRouter: () => ({ navigate: () => Promise.resolve() }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: "/trocar-senha" } }),
  redirect: (x: unknown) => x,
}));
const senhaLigada = vi.hoisted(() => ({ soGoogle: false }));
vi.mock("@/lib/login-so-google", () => ({
  get LOGIN_SO_GOOGLE() {
    return senhaLigada.soGoogle;
  },
  SENHA_DESATIVADA: "Senha desativada.",
}));

/** Corretor da equipe do gestor ecp-ges (fixture própria do ensaio, UUID v4, sem dado real). */
const COR = COR_G;
function montarCorretor() {
  sql(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = '${COR}') THEN
      INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
        email_confirmed_at, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new,
        email_change, email_change_token_current, email_change_confirm_status, phone_change, phone_change_token,
        reauthentication_token)
      VALUES ('${COR}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'ecp-f3cor_g@example.test', jsonb_build_object('organization_id', '00000000-0000-4000-8000-000000000001'::uuid),
        jsonb_build_object('nome', 'Teste f3cor_g'), now(), now(), now(), '', '', '', '', '', 0, '', '', '');
      INSERT INTO public.team_members (organization_id, team_id, membro_id)
        VALUES ('00000000-0000-4000-8000-000000000001', md5('ecp-team-g')::uuid, '${COR}');
    END IF;
  END $$;`);
}
/** Impressão digital (md5) só das colunas que a F2 protege em auth.users e do telefone do perfil. */
const digitalAuth = () =>
  sql(
    `SELECT md5(coalesce(encrypted_password,'') || '|' || coalesce(email,'') || '|' || coalesce(phone,'') || '|' || coalesce(email_change,'')) FROM auth.users WHERE id = '${COR}'`,
  );
const telefonePerfil = () =>
  sql(`SELECT md5(coalesce(telefone,'')) FROM public.profiles WHERE id = '${COR}'`);

describe.skipIf(!LIGADO)("F6 caso 8 — updateUser direto com sessão marcada (GoTrue REAL)", () => {
  beforeAll(async () => {
    const { provarIsolamento, dockerReal } = await import("@/lib/user-impersonation.ensaio-trava");
    const prova = provarIsolamento(ENV, await dockerReal());
    if (!prova.ok) throw new Error(`ensaio recusado: ${prova.motivo}`);
    travaOk = true;
    process.env.SUPABASE_URL = BASE;
    process.env.SUPABASE_PUBLISHABLE_KEY = jwt({ role: "anon" });
    process.env.SUPABASE_SERVICE_ROLE_KEY = jwt({ role: "service_role" });
    route = await import("@/lib/user-impersonation.functions");
    tela = await import("@/lib/entrar-como-tela");
    navegador = (await import("@/integrations/supabase/client")).supabase;
    TrocarSenha = (
      (await import("@/routes/trocar-senha")).Route as unknown as {
        options: { component: import("react").ComponentType };
      }
    ).options.component;
    montarCorretor();
    expect(
      sql(
        `SELECT public.impersonation_pode_entrar('${md5("ges")}','${COR}') || '|' || (SELECT count(*) FROM public.profiles WHERE id = '${COR}')`,
      ),
    ).toBe("true|1");
  });
  beforeEach(async () => {
    process.env.ENTRAR_COMO_LIDERES = "on";
    cookies.clear();
    window.localStorage.clear();
    window.sessionStorage.clear();
    await navegador.auth.signOut({ scope: "local" }).catch(() => undefined);
    window.localStorage.clear();
    sql(
      `SET session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now() WHERE status IN ('pending','active') AND target_user_id = '${COR}' AND actor_user_id = '${md5("ges")}';`,
    );
  });

  it("8. com sessão marcada: updateUser({password}) direto FALHA e auth.users não muda; telefone recusado; /trocar-senha bloqueada; controles sem sessão: senha e telefone funcionam", async () => {
    const { render, screen, cleanup } = await import("@testing-library/react");
    const { createElement } = await import("react");
    // Gestor entra como o corretor da equipe pelo fluxo real da tela.
    await loginNavegador("ges");
    expect((await tela.entrarComoLiderNaTela({ id: COR, nome: null }, deps())).ok).toBe(true);
    const s = (await noNavegador())!;
    expect(s.user.id).toBe(COR);
    const sid = sidDe(s.access_token);
    expect(
      sql(
        `SELECT status FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}'`,
      ),
    ).toBe("active");
    // A tela /trocar-senha com esta sessão REAL: só o bloqueio, sem formulário.
    render(createElement(TrocarSenha));
    expect((await screen.findByTestId("bloqueio-como-outro")).textContent).toContain(
      "Disponível só na sua conta.",
    );
    expect(screen.queryByLabelText("Nova senha")).toBeNull();
    cleanup();
    // Chamada DIRETA do SDK do navegador (contornando a tela): o GoTrue real recusa (gatilho F2).
    const antesAuth = digitalAuth();
    const antesTel = telefonePerfil();
    const senha = await navegador.auth.updateUser({ password: `F6-${crypto.randomUUID()}` });
    expect(senha.error).not.toBeNull();
    expect(senha.error!.status).toBeGreaterThanOrEqual(400);
    expect(digitalAuth()).toBe(antesAuth);
    // Telefone (perfil) direto pelo PostgREST real com a sessão marcada: recusado e nada muda.
    const tel = await navegador.from("profiles").update({ telefone: "11900000008" }).eq("id", COR);
    expect(tel.error).not.toBeNull();
    expect(telefonePerfil()).toBe(antesTel);
    // Volta sem senha.
    const audit = sql(
      `SELECT id FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}'`,
    );
    expect(
      (await tela.voltarDaEntradaLiderNaTela({ auditId: audit, actorUserId: md5("ges") }, deps()))
        .ok,
    ).toBe(true);
    expect((await noNavegador())!.user.id).toBe(md5("ges"));
    // Controles SEM sessão: o próprio corretor (login normal por magic link) troca senha e telefone.
    await navegador.auth.signOut({ scope: "local" });
    await loginNavegador("f3cor_g");
    expect((await noNavegador())!.user.id).toBe(COR);
    render(createElement(TrocarSenha));
    // Sem sessão "como outro" a página não mostra o bloqueio (o LOGIN_SO_GOOGLE da página é que manda).
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("bloqueio-como-outro")).toBeNull();
    cleanup();
    const ok = await navegador.auth.updateUser({ password: `F6-${crypto.randomUUID()}` });
    expect(ok.error).toBeNull();
    expect(digitalAuth()).not.toBe(antesAuth);
    // Número sintético diferente a cada rodada (o caso precisa ver o valor MUDAR, inclusive ao repetir).
    const novoTel = `119${String(Date.now()).slice(-8)}`;
    const telOk = await navegador
      .from("profiles")
      .update({ telefone: novoTel })
      .eq("id", COR)
      .select("id");
    expect(telOk.error).toBeNull();
    expect(telOk.data).toHaveLength(1);
    expect(telefonePerfil()).not.toBe(antesTel);
  });
});
