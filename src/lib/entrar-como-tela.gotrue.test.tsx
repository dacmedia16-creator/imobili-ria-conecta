// @vitest-environment jsdom
// F3c — prova Auth REAL da tela (fora do TOTAL=10): o fluxo de tela (entrar-como-tela.ts) com o supabase-js
// do NAVEGADOR (cliente do app, localStorage do jsdom) e as server functions reais contra GoTrue v2.197.0 +
// PostgREST + Postgres (F1+F2+F2b+F3) do trio DESCARTÁVEL f3e-* (rede Docker interna). Só roda com
// ENSAIO_GOTRUE/ENSAIO_REST/ENSAIO_JWT_SECRET/ENSAIO_PG e depois da trava de isolamento da F3
// (provarIsolamento, só leituras); sem as variáveis, é pulado. Nunca produção.
// Saída: só nomes de teste e booleanos; nenhum token, e-mail ou nome.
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
let navegador: typeof import("@/integrations/supabase/client").supabase;
let CHAVE_META = "";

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

describe.skipIf(!LIGADO)("F3c — tela com GoTrue/PostgREST reais (fora do TOTAL=10)", () => {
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
    CHAVE_META = (await import("@/lib/user-impersonation")).IMPERSONATION_STORAGE_KEY;
    // Fixtures do ensaio F3 presentes e política real do banco como esperado.
    expect(
      sql(`SELECT count(*) FROM auth.users WHERE id IN ('${COR_G}','${COR_T}')`) +
        sql(
          `SELECT '|' || public.impersonation_pode_entrar('${md5("ges")}','${COR_G}') || public.impersonation_pode_entrar('${md5("tl")}','${COR_T}') || public.impersonation_pode_entrar('${md5("ges")}','${COR_T}')`,
        ),
    ).toBe("2|truetruefalse");
  });
  beforeEach(async () => {
    process.env.ENTRAR_COMO_LIDERES = "on";
    cookies.clear();
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const c of document.cookie.split(";")) {
      const n = c.split("=")[0].trim();
      if (n) document.cookie = `${n}=; Path=/; Max-Age=0`;
    }
    await navegador.auth.signOut({ scope: "local" }).catch(() => undefined);
    window.localStorage.clear();
    // Isola: encerra SÓ as linhas abertas destas fixtures (alvos f3e-* × atores ecp-ges/ecp-tl).
    sql(
      `SET session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now() WHERE status IN ('pending','active') AND target_user_id IN ('${COR_G}','${COR_T}') AND actor_user_id IN ('${md5("ges")}','${md5("tl")}');`,
    );
  });

  it("gestor: setSession real com a sessão vinculada, sem /verify no navegador; metadados sem token; volta sem senha", async () => {
    await loginNavegador("ges");
    const r = await tela.entrarComoLiderNaTela({ id: COR_G, nome: null }, deps());
    expect(r).toEqual({ ok: true });
    const s = (await noNavegador())!;
    expect(s.user.id).toBe(COR_G);
    // O GoTrue real aceitou o token no setSession (getUser) e o sid é o vinculado no banco.
    const sid = sidDe(s.access_token);
    const linha = sql(
      `SELECT id || '|' || status FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}' AND target_user_id = '${COR_G}'`,
    ).split("|");
    expect(linha[1]).toBe("active");
    expect(trilha.filter((p) => p.lado === "navegador" && p.path === "/auth/v1/verify")).toEqual(
      [],
    );
    expect(trilha.some((p) => p.lado === "servidor" && p.path === "/auth/v1/verify")).toBe(true);
    const meta = window.localStorage.getItem(CHAVE_META)!;
    expect(JSON.parse(meta)).toMatchObject({
      auditId: linha[0],
      targetUserId: COR_G,
      modo: "lider",
    });
    const segredo = cookies.get(route.cookieRetorno(linha[0]))!.split(".")[1];
    expect(
      [s.access_token, s.refresh_token, segredo, "@example.test"].some((x) => meta.includes(x)),
    ).toBe(false);
    // SDK real: nenhuma chave do navegador (inclusive `sb-*`) tem token do corretor nem a prova.
    const tudo = armazenamentoTodo();
    expect([s.access_token, s.refresh_token, segredo].some((x) => tudo.includes(x))).toBe(false);
    // Volta pela credencial de retorno: o navegador volta para o gestor; sessão da entrada apagada.
    const v = await tela.voltarDaEntradaLiderNaTela(
      { auditId: linha[0], actorUserId: md5("ges") },
      deps(),
    );
    expect(v).toEqual({ ok: true });
    expect((await noNavegador())!.user.id).toBe(md5("ges"));
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${linha[0]}'`),
    ).toBe("ended");
    expect(window.localStorage.getItem(CHAVE_META)).toBeNull();
  });

  it("vencido com auth.sessions apagada: getUser real do navegador recusa; volta só pela credencial; sem replay", async () => {
    await loginNavegador("tl");
    expect((await tela.entrarComoLiderNaTela({ id: COR_T, nome: null }, deps())).ok).toBe(true);
    const s = (await noNavegador())!;
    const sid = sidDe(s.access_token);
    const audit = sql(
      `SELECT id FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}'`,
    );
    sql(
      `SET session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET requested_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE id = '${audit}';`,
    );
    sql(`SELECT public.impersonation_expirar()`);
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${audit}'`),
    ).toBe("expired");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    expect((await navegador.auth.getUser()).data.user).toBeNull(); // GoTrue real: sessão sumiu
    const v = await tela.voltarDaEntradaLiderNaTela(
      { auditId: audit, actorUserId: md5("tl") },
      deps(),
    );
    expect(v).toEqual({ ok: true });
    expect((await noNavegador())!.user.id).toBe(md5("tl"));
    const v2 = await tela.voltarDaEntradaLiderNaTela(
      { auditId: audit, actorUserId: md5("tl") },
      deps(),
    );
    expect(v2.ok).toBe(false);
  });

  it("login normal do corretor no intervalo (GoTrue real): não é a sessão vinculada e segue vivo depois da volta", async () => {
    await loginNavegador("ges");
    let sidNormal = "";
    antesDoVincular = async () => {
      const { createClient } = await import("@supabase/supabase-js");
      const adm = createClient(BASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: l } = await adm.auth.admin.generateLink({
        type: "magiclink",
        email: "ecp-f3cor_g@example.test",
      });
      const outro = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data } = await outro.auth.verifyOtp({
        token_hash: l!.properties!.hashed_token,
        type: "magiclink",
      });
      sidNormal = sidDe(data.session!.access_token);
    };
    expect((await tela.entrarComoLiderNaTela({ id: COR_G, nome: null }, deps())).ok).toBe(true);
    const sid = sidDe((await noNavegador())!.access_token);
    expect(sidNormal).not.toBe("");
    expect(sid).not.toBe(sidNormal);
    expect(
      sql(
        `SELECT count(*) FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sidNormal}'`,
      ),
    ).toBe("0");
    const audit = sql(
      `SELECT id FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}'`,
    );
    expect(
      (await tela.voltarDaEntradaLiderNaTela({ auditId: audit, actorUserId: md5("ges") }, deps()))
        .ok,
    ).toBe(true);
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sidNormal}'`)).toBe("1");
    sql(`DELETE FROM auth.sessions WHERE id = '${sidNormal}'`); // limpeza só da sessão criada aqui
  });

  it("aba FECHADA no meio da troca (depois do setSession real, antes dos metadados) e Hub aberto em aba nova sem sessionStorage: líder sem senha; a aba nova fecha pela credencial HttpOnly; sessão Auth da entrada apagada", async () => {
    await loginNavegador("tl");
    // A aba "morre" logo depois que o GoTrue real aceitou a sessão do corretor.
    let instalou = false;
    const original = navegador.auth.setSession.bind(navegador.auth);
    const spy = vi.spyOn(navegador.auth, "setSession").mockImplementation(async (x) => {
      await original(x);
      instalou = true;
      return new Promise(() => undefined);
    });
    void tela.entrarComoLiderNaTela({ id: COR_T, nome: null }, deps());
    await vi.waitFor(() => expect(instalou).toBe(true), { timeout: 15000 });
    const s = (await noNavegador())!;
    expect(s.user.id).toBe(COR_T);
    const sid = sidDe(s.access_token);
    const audit = sql(
      `SELECT id FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sid}' AND status = 'active'`,
    );
    expect(audit).toMatch(/^[0-9a-f-]{36}$/);
    expect(window.localStorage.getItem(CHAVE_META)).toBeNull();
    expect(armazenamentoTodo().includes(s.refresh_token)).toBe(false);
    spy.mockRestore();
    // Aba FECHADA e aba NOVA: módulos e memória recomeçam; travas Web Locks da aba fechada são soltas;
    // sessionStorage é o da aba nova (vazio). Ficam localStorage (sessão do líder) e cookies.
    const { soltarEntradaViva } = await import("@/lib/sessao-lider-memoria");
    soltarEntradaViva(audit);
    window.sessionStorage.clear();
    vi.resetModules();
    route = await import("@/lib/user-impersonation.functions");
    tela = await import("@/lib/entrar-como-tela");
    navegador = (await import("@/integrations/supabase/client")).supabase;
    expect((await noNavegador())!.user.id).toBe(md5("tl")); // sem senha: sessão do líder intacta
    const avisos: string[] = [];
    trilha = [];
    const r = await tela.recuperarEntradaLiderInterrompida({
      encerrar: route.encerrarEntradasInterrompidas as unknown as Fn,
      avisar: (m) => avisos.push(m),
    });
    const trilhaRecuperar = trilha;
    expect(r).toBe("troca");
    expect(avisos).toEqual(["Não foi possível entrar agora. Tente de novo."]);
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${audit}'`),
    ).toBe("ended");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    expect(cookies.has(route.cookieRetorno(audit))).toBe(false);
    // Fechamento sem /verify (nenhum link consumido) e sem escrita direta na auditoria (finalize).
    expect(trilhaRecuperar.filter((p) => p.path.startsWith("/auth/v1/verify"))).toEqual([]);
    expect(trilhaRecuperar.filter((p) => p.path.startsWith("/rest/v1/operational_"))).toEqual([]);
    // O GoTrue real recusa o refresh da sessão da entrada (fechada).
    const { error } = await navegador.auth.refreshSession({ refresh_token: s.refresh_token });
    expect(error).not.toBeNull();
  });

  it("chave OFF: líder não entra; nenhuma linha nova e nenhuma sessão Auth nova do alvo", async () => {
    process.env.ENTRAR_COMO_LIDERES = "off";
    await loginNavegador("tl");
    const antes = sql(
      `SELECT (SELECT count(*) FROM public.operational_impersonation_sessions) || '|' || (SELECT count(*) FROM auth.sessions WHERE user_id = '${COR_T}')`,
    );
    const r = await tela.entrarComoLiderNaTela({ id: COR_T, nome: null }, deps());
    expect(r).toEqual({ ok: false, mensagem: "Não foi possível entrar agora. Tente de novo." });
    expect((await noNavegador())!.user.id).toBe(md5("tl"));
    expect(
      sql(
        `SELECT (SELECT count(*) FROM public.operational_impersonation_sessions) || '|' || (SELECT count(*) FROM auth.sessions WHERE user_id = '${COR_T}')`,
      ),
    ).toBe(antes);
    expect(window.localStorage.getItem(CHAVE_META)).toBeNull();
  });
});
