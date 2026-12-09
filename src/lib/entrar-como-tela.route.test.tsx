// @vitest-environment jsdom
// F3c — "Entrar como" para líderes: fluxo de TELA (SPEC t_00bd5f3c + adendo #3344, cartão t_c7b8861b).
// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. REAIS: server functions (handler, validador e
// middleware requireSupabaseAuth), supabase-js do NAVEGADOR (o cliente do app, com localStorage do jsdom),
// supabase-js do servidor e a página admin.usuarios.tsx (caso 5). Só a REDE (fetch) é falsa: o oráculo
// com estado da F3 (user-impersonation.oraculo.ts) faz o papel de PostgREST + GoTrue. O attacher do app
// (Bearer da sessão do navegador em toda server function) é reproduzido no transporte do TanStack.
// IDs, nomes e e-mails sintéticos; nada pessoal é impresso.
// Devolução 1 (#3457): casos 1/3/6 pelo DISPARO da página (dispararEntrarComo = enterAsUser); caso 4 confere
// TODAS as chaves do navegador (inclusive `sb-*` do SDK real) e o canal entre abas; caso 8 remonta a aba após
// interrupção no meio da troca e prova o fechamento pela credencial HttpOnly sem metadados. Simulados além da
// rede: só as travas Web Locks (o jsdom não tem) e a "recarga" (vi.resetModules + travas da aba soltas).
// TOTAL = 10 = 1 setSession sem verifyOtp/finalize + 1 sem bind sem setSession + 1 falha → mensagem fixa
//            + 1 localStorage só metadados + 1 plataforma chave OFF idêntica + 1 líder chave OFF
//            + 1 prazo na virada UTC/SP + 1 volta após apagar auth.sessions + 1 login normal não atribuído
//            + 1 total.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { BASE, ORIGEM, ORG_A, U, criarOraculo, emailDe } from "./user-impersonation.oraculo";

process.env.SUPABASE_URL = BASE;
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_sintetica";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_sintetica";

let o = criarOraculo();
type Passo = { lado: "navegador" | "servidor"; method: string; path: string };
let trilha: Passo[] = [];
let noServidor = 0;
/** Gancho: muda o "banco" quando o servidor lê a linha de auditoria (falha do finalize, caso 5). */
let aoLerSessaoNoServidor: (() => void) | null = null;
const falharUmaVez = new Set<string>();
vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
  const full = String(i instanceof Request ? i.url : i);
  const path = full.slice(BASE.length).split("?")[0];
  const method = init?.method ?? (i instanceof Request ? i.method : "GET");
  const lado = noServidor > 0 ? "servidor" : "navegador";
  trilha.push({ lado, method, path });
  // Falha de transporte injetada uma vez por rota/lado (nada é enviado ao oráculo).
  const chave = `${lado}:${path}`;
  if (falharUmaVez.delete(chave))
    return Response.json({ code: "XX000", message: "detalhe interno sintético" }, { status: 500 });
  if (
    lado === "servidor" &&
    method === "GET" &&
    path === "/rest/v1/operational_impersonation_sessions" &&
    aoLerSessaoNoServidor
  ) {
    const f = aoLerSessaoNoServidor;
    aoLerSessaoNoServidor = null;
    f();
  }
  // Rotas só da carga da página (caso 5); o resto é o oráculo da F3, sem mudança.
  if (lado === "navegador" && method === "GET") {
    if (path === "/rest/v1/profiles" && !full.includes("id=eq."))
      return Response.json([
        {
          id: U.C1,
          nome: "Pessoa sintética 1",
          email: emailDe(U.C1),
          telefone: null,
          ativo: true,
          avatar_url: null,
          remax_id: null,
        },
      ]);
    if (["/rest/v1/teams", "/rest/v1/team_members", "/rest/v1/team_co_leaders"].includes(path))
      return Response.json([]);
  }
  if (path === "/rest/v1/rpc/exclusive_profile_registration") return Response.json([]);
  return o.fetchFalso(i, init);
});

// Transporte do TanStack: encadeia os middlewares REAIS e chama validador e handler REAIS. Como o attacher do
// app (auth-attacher.ts), cada chamada leva o Bearer da sessão ATUAL do navegador.
let req: Request | undefined;
let cookies = new Map<string, string>();
let setCookies: { name: string; value: string; opts: Record<string, unknown> }[] = [];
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
    setCookies.push({ name, value, opts });
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (x: unknown) => x,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

// Web Locks do navegador (o jsdom não tem). Cada trava pertence a uma ABA; recarregar/fechar a aba solta as
// travas dela, como no navegador. Só o estado de travas é simulado; nada da lógica do app.
let abaAtual = 1;
const travas = new Map<string, number>();
const locksDoNavegador = {
  request: (nome: string, cb: () => Promise<void>) => {
    const aba = abaAtual;
    travas.set(nome, aba);
    return Promise.resolve(cb()).finally(() => {
      if (travas.get(nome) === aba) travas.delete(nome);
    });
  },
  query: async () => ({ held: [...travas.keys()].map((name) => ({ name })), pending: [] }),
};
Object.defineProperty(window.navigator, "locks", { value: locksDoNavegador, configurable: true });

let { supabase: navegador } = await import("@/integrations/supabase/client");
let route = await import("@/lib/user-impersonation.functions");
let tela = await import("@/lib/entrar-como-tela");
let memoria = await import("@/lib/sessao-lider-memoria");
const { IMPERSONATION_STORAGE_KEY, writeOperationalImpersonation } =
  await import("@/lib/user-impersonation");
const { errorMessage } = await import("@/lib/errors");
const { AuthContextParaTeste } = await import("@/lib/auth");
const { Route: RotaUsuarios } = await import("@/routes/_authenticated/admin.usuarios");

type Fn = (a: { data: unknown }) => Promise<unknown>;
const MSG_FALHA = "Não foi possível entrar agora. Tente de novo.";
const NOME_ALVO: Record<string, string> = {
  [U.C1]: "Pessoa sintética 1",
  [U.C2]: "Pessoa sintética 2",
  [U.C3]: "Pessoa sintética 3",
};
const idsDe = (s: string) =>
  JSON.parse(Buffer.from(s.split(".")[1], "base64url").toString()) as {
    sub: string;
    session_id: string;
  };

/** Login normal no navegador (sessão Auth própria, pelo setSession real do supabase-js). */
async function loginNavegador(uid: string) {
  const t = o.emitir(uid);
  const { error } = await navegador.auth.setSession({
    access_token: t.access,
    refresh_token: t.refresh,
  });
  if (error) throw new Error("login sintético falhou");
  trilha = [];
  return t;
}
const usuarioNoNavegador = async () =>
  (await navegador.auth.getSession()).data.session?.user.id ?? null;
const tokenNoNavegador = async () =>
  (await navegador.auth.getSession()).data.session?.access_token ?? null;
const metadados = () => window.localStorage.getItem(IMPERSONATION_STORAGE_KEY);

/**
 * Espiões das três portas do navegador. O setSession confere, NO INSTANTE em que o token chega ao navegador,
 * que o session_id dele já está vinculado (auth_session_id) a uma linha `active` no banco.
 */
let entregasSemVinculo = 0;
function espiar() {
  entregasSemVinculo = 0;
  const auth = navegador.auth;
  const original = auth.setSession.bind(auth);
  const setS = vi.spyOn(auth, "setSession").mockImplementation(async (s) => {
    const { session_id } = idsDe(s.access_token);
    const l = o.st.linhas.find((x) => x.auth_session_id === session_id);
    if (!l || l.status !== "active") entregasSemVinculo++;
    return original(s);
  });
  const verify = vi.spyOn(auth, "verifyOtp");
  return { setS, verify };
}
const depsLider = (irPara = vi.fn()) => ({
  supabase: navegador,
  iniciar: route.iniciarEntradaLider as unknown as Fn,
  voltar: route.voltarDaEntradaLider as unknown as Fn,
  irPara,
});
/** Chamada de servidor a partir da aba atual que só dispara a manutenção (impersonation_expirar). */
const tocarServidor = () =>
  (route.iniciarEntradaLider as unknown as Fn)({ data: { targetUserId: U.C3 } }).catch(
    () => undefined,
  );

/**
 * O DISPARO da página: `enterAsUser` de admin.usuarios.tsx é `dispararEntrarComo(...)` (caso 5 clica na
 * página real). Aqui com isPlatformInOrg=false (líder; o botão por linha é da F4). Registra o estado
 * "Entrando…" (setEnteringAs) e os avisos de erro exatamente como a página os recebe.
 */
async function disparar(alvo: string, irPara = vi.fn()) {
  const estados: (string | null)[] = [];
  const erros: string[] = [];
  await tela.dispararEntrarComo(
    { id: alvo, nome: null, email: null, ativo: true },
    {
      userId: await usuarioNoNavegador(),
      isPlatformInOrg: false,
      confirmar: () => true,
      setEnteringAs: (x) => estados.push(x),
      erro: (m) => erros.push(m),
      plataforma: null as never,
      lider: depsLider(irPara),
    },
  );
  return { estados, erros, irPara };
}

/** TODO o armazenamento do navegador: localStorage e sessionStorage, todas as chaves (inclusive `sb-*`). */
function armazenamentoTodo(): string {
  const out: string[] = [];
  for (const s of [window.localStorage, window.sessionStorage])
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)!;
      out.push(`${k}=${s.getItem(k)}`);
    }
  return out.join("\n");
}
/** Tokens do ALVO emitidos pelo servidor nesta execução (o que nunca pode ir ao armazenamento). */
const tokensDoAlvo = (alvo: string) =>
  o.st.emitidos.filter((e) => e.user === alvo).flatMap((e) => [e.access, e.refresh]);

/** O que o APP vê: avisos do SDK aos assinantes (auth.tsx usa onAuthStateChange). */
function ouvirApp() {
  const vistos: { evento: string; uid: string | null; comMetadados: boolean }[] = [];
  const { data } = navegador.auth.onAuthStateChange((evento, s) => {
    vistos.push({ evento, uid: s?.user.id ?? null, comMetadados: metadados() !== null });
  });
  return { vistos, parar: () => data.subscription.unsubscribe() };
}

/** Outra aba: o canal entre abas do supabase-js (BroadcastChannel com a chave de armazenamento). */
function ouvirOutrasAbas() {
  const chave = (navegador.auth as unknown as { storageKey: string }).storageKey;
  const msgs: string[] = [];
  const bc = new BroadcastChannel(chave);
  bc.onmessage = (e: MessageEvent) => msgs.push(JSON.stringify(e.data));
  return { msgs, fechar: () => bc.close() };
}

/**
 * Abre uma aba NOVA no mesmo navegador (recarga = `fecharAtual`): módulos e memória JS recomeçam do zero;
 * localStorage, sessionStorage da aba (só na recarga), cookies e o "banco" continuam. Travas da aba fechada
 * somem, como no Web Locks.
 */
async function abrirAba(fecharAtual: boolean) {
  if (fecharAtual) {
    for (const [n, a] of travas) if (a === abaAtual) travas.delete(n);
  } else window.sessionStorage.clear(); // aba diferente: sessionStorage próprio
  abaAtual++;
  vi.resetModules();
  ({ supabase: navegador } = await import("@/integrations/supabase/client"));
  route = await import("@/lib/user-impersonation.functions");
  tela = await import("@/lib/entrar-como-tela");
  memoria = await import("@/lib/sessao-lider-memoria");
}
/** Recuperação da inicialização do app (auth.tsx) com a server function REAL. */
async function recuperar() {
  const avisos: string[] = [];
  const r = await tela.recuperarEntradaLiderInterrompida({
    encerrar: route.encerrarEntradasInterrompidas as unknown as Fn,
    avisar: (m) => avisos.push(m),
  });
  return { r, avisos };
}
/** Faz a aba "morrer" logo depois do setSession da entrada (antes dos metadados): nada mais roda nela. */
function morrerDepoisDoSetSession() {
  let instalou = false;
  const auth = navegador.auth;
  const original = auth.setSession.bind(auth);
  vi.spyOn(auth, "setSession").mockImplementation(async (s) => {
    await original(s);
    instalou = true;
    return new Promise(() => undefined); // a página recarregou/fechou aqui
  });
  return () => instalou;
}

let executados = 0;
const caso = (fn: () => Promise<void>) => async () => {
  await fn();
  executados++;
};

beforeEach(() => {
  o = criarOraculo();
  // Fixtures distintas por caso: pares líder→corretor extras (o "banco" diria que pode).
  o.st.pode.add(`${U.TL2}>${U.C3}`).add(`${U.G1}>${U.C2}`).add(`${U.TL1}>${U.C1}`);
  o.st.userOrg.set(U.TL2, ORG_A);
  trilha = [];
  cookies = new Map();
  setCookies = [];
  aoLerSessaoNoServidor = null;
  falharUmaVez.clear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  for (const c of document.cookie.split(";")) {
    const n = c.split("=")[0].trim();
    if (n) document.cookie = `${n}=; Path=/; Max-Age=0`;
  }
  travas.clear();
  process.env.ENTRAR_COMO_LIDERES = "on";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  memoria.desligarSessaoEmMemoria(); // cada caso começa com o armazenamento de sempre
});

describe("F3c — tela do líder (rota real + supabase-js do navegador), TOTAL=10", () => {
  it(
    "1. líder com a chave ON: setSession com a sessão vinculada; nenhum verifyOtp nem finalize no navegador",
    caso(async () => {
      await loginNavegador(U.G1);
      const { setS, verify } = espiar();
      const app = ouvirApp();
      // Pelo DISPARO da página (enterAsUser = dispararEntrarComo).
      const { estados, erros, irPara } = await disparar(U.C1);
      app.parar();
      expect(erros).toEqual([]);
      expect(estados).toEqual([U.C1]); // "Entrando…" até a navegação
      // O app só vê a identidade do corretor DEPOIS dos metadados gravados (nunca alvo sem indicação).
      expect(app.vistos.filter((v) => v.uid === U.C1)).toEqual([
        { evento: "SIGNED_IN", uid: U.C1, comMetadados: true },
      ]);
      expect(setS).toHaveBeenCalledTimes(1);
      expect(verify).not.toHaveBeenCalled();
      expect(entregasSemVinculo).toBe(0);
      // Nada de verifyOtp/finalize/restore pelo navegador: nenhum /verify do lado do navegador e nenhuma
      // escrita direta na tabela de auditoria (finalize = PATCH).
      expect(trilha.filter((p) => p.lado === "navegador" && p.path === "/auth/v1/verify")).toEqual(
        [],
      );
      expect(
        trilha.filter(
          (p) => p.path === "/rest/v1/operational_impersonation_sessions" && p.method !== "GET",
        ),
      ).toEqual([]);
      // Estado final: o navegador está na sessão que o banco vinculou.
      const ids = idsDe((await tokenNoNavegador())!);
      const l = o.st.linhas.find((x) => x.actor_user_id === U.G1)!;
      expect(ids.sub).toBe(U.C1);
      expect(l).toMatchObject({ status: "active", auth_session_id: ids.session_id });
      expect(irPara).toHaveBeenCalledWith("/dashboard");
    }),
  );

  it(
    "2. nenhum token ao navegador sem sid persistido: bind recusado ou resposta sem vínculo não geram setSession",
    caso(async () => {
      // (a) servidor real: o líder perde a equipe entre o link e o bind → o banco recusa o vínculo.
      await loginNavegador(U.TL1);
      const { setS } = espiar();
      o.st.revogarEntreEtapas = `${U.TL1}>${U.C2}`;
      const r = await tela.entrarComoLiderNaTela({ id: U.C2, nome: null }, depsLider());
      expect(r.ok).toBe(false);
      expect(setS).not.toHaveBeenCalled();
      expect(await usuarioNoNavegador()).toBe(U.TL1);
      expect(metadados()).toBeNull();
      const emitida = o.st.emitidos.at(-1)!;
      expect(o.st.authSessions.has(emitida.sid)).toBe(false); // a sessão criada no servidor foi revogada
      expect(o.st.linhas.find((x) => x.target_user_id === U.C2)!.status).toBe("failed");

      // (b) resposta que não é de entrada vinculada (sem auditId / token de outra pessoa): nada entra.
      const t = o.emitir(U.C3);
      for (const resposta of [
        { session: { access_token: t.access, refresh_token: t.refresh }, target: { id: U.C3 } },
        {
          auditId: "c0000000-0000-4000-8000-000000000999",
          session: { access_token: t.access, refresh_token: t.refresh },
          target: { id: U.C1, name: null },
        },
      ]) {
        const iniciar = vi.fn(async () => resposta);
        const voltar = vi.fn(async () => {
          throw new Error("sem credencial");
        });
        const r2 = await tela.entrarComoLiderNaTela(
          { id: U.C1, nome: null },
          { supabase: navegador, iniciar, voltar, irPara: vi.fn() },
        );
        expect(r2).toEqual({ ok: false, mensagem: MSG_FALHA });
      }
      expect(setS).not.toHaveBeenCalled();
      expect(await usuarioNoNavegador()).toBe(U.TL1);
      expect(metadados()).toBeNull();
    }),
  );

  it(
    "3. falha do servidor: mensagem fixa, nada no localStorage, nenhum detalhe técnico",
    caso(async () => {
      // Tudo pelo DISPARO da página: texto exato, espera encerrada ("Entrando…" → null), armazenamento
      // inteiro sem token do alvo, navegador no líder.
      const conferir = async (
        d: { estados: (string | null)[]; erros: string[]; irPara: ReturnType<typeof vi.fn> },
        alvo: string,
        lider: string,
      ) => {
        expect(d.erros).toEqual([MSG_FALHA]);
        expect(d.estados).toEqual([alvo, null]);
        expect(d.irPara).not.toHaveBeenCalled();
        expect(metadados()).toBeNull();
        const tudo = armazenamentoTodo();
        for (const t of tokensDoAlvo(alvo)) expect(tudo).not.toContain(t);
        expect(await usuarioNoNavegador()).toBe(lider);
        expect(memoria.sessaoEmMemoriaLigada()).toBe(false);
      };
      // (a) falha real do servidor (Auth recusa o link): nada criado no navegador.
      await loginNavegador(U.TL2);
      const { setS } = espiar();
      o.st.falhas.verify = true;
      await conferir(await disparar(U.C3), U.C3, U.TL2);
      expect(setS).not.toHaveBeenCalled();
      expect(setCookies).toEqual([]);
      expect(o.st.linhas.find((x) => x.actor_user_id === U.TL2)!.status).toBe("failed");
      o.st.falhas.verify = false;

      // (b) o servidor recusa com uma mensagem própria (alvo já ocupado): a tela mostra só a frase fixa.
      await loginNavegador(U.G1);
      const agora = new Date().toISOString();
      o.st.linhas.push({
        id: "c0000000-0000-4000-8000-0000000000b1",
        organization_id: ORG_A,
        actor_user_id: U.ADM, // outro ator (fixture só deste passo)
        target_user_id: U.C1,
        auth_session_id: null,
        status: "active",
        requested_at: agora,
        started_at: agora,
        ended_at: null,
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        legado: false,
      });
      const ocupado = await tela.entrarComoLiderNaTela({ id: U.C1, nome: null }, depsLider());
      expect(ocupado).toEqual({ ok: false, mensagem: MSG_FALHA }); // e não MSG_LIDER.ocupado
      await conferir(await disparar(U.C1), U.C1, U.G1);
      expect(o.st.linhas.filter((x) => x.actor_user_id === U.G1)).toEqual([]);

      // (c) exceção LOCAL depois da troca no Auth: a gravação dos metadados lança (armazenamento cheio).
      //     A sessão do alvo, só em memória, é descartada; a entrada é fechada pela credencial de retorno.
      await loginNavegador(U.TL1);
      const setItem = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
        if (k === IMPERSONATION_STORAGE_KEY) throw new DOMException("cheio", "QuotaExceededError");
        return setItem.call(this, k, v);
      });
      await conferir(await disparar(U.C2), U.C2, U.TL1);
      const l = o.st.linhas.find((x) => x.actor_user_id === U.TL1 && x.target_user_id === U.C2)!;
      expect(l.status).toBe("ended");
      expect(o.st.authSessions.has(l.auth_session_id!)).toBe(false);
      expect(cookies.has(route.cookieRetorno(l.id))).toBe(false);
      expect(tela.temAvisoTroca()).toBe(false); // fechamento confirmado: nada a recuperar
      vi.mocked(Storage.prototype.setItem).mockRestore();

      // (d) exceção LOCAL antes de qualquer rede (leitura da sessão lança): espera encerrada, frase fixa.
      // 1ª leitura = a do próprio auxiliar (userId da página); a 2ª, já dentro da tela, lança.
      const getSession = navegador.auth.getSession.bind(navegador.auth);
      vi.spyOn(navegador.auth, "getSession")
        .mockImplementationOnce(getSession)
        .mockRejectedValueOnce(new Error("detalhe local"));
      const antes = o.st.linhas.length;
      await conferir(await disparar(U.C2), U.C2, U.TL1);
      expect(o.st.linhas.length).toBe(antes);
      vi.mocked(navegador.auth.getSession).mockRestore();

      // (e) COMPENSAÇÃO com falha transitória (#3469 item 2 / decisão MAX): exceção local depois da troca e a
      //     1ª RPC de fechamento pela credencial responde com erro (sem encerrar). A credencial HttpOnly NÃO
      //     pode ser apagada sem confirmação do banco; o aviso fica. Na carga seguinte, a recuperação fecha
      //     a entrada com confirmação (auditoria encerrada e sessão Auth removida), sem finalize.
      await loginNavegador(U.G1); // fixture própria deste passo: par G1→C2
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
        if (k === IMPERSONATION_STORAGE_KEY) throw new DOMException("cheio", "QuotaExceededError");
        return setItem.call(this, k, v);
      });
      falharUmaVez.add("servidor:/rest/v1/rpc/impersonation_retorno_consumir");
      await conferir(await disparar(U.C2), U.C2, U.G1);
      vi.mocked(Storage.prototype.setItem).mockRestore();
      expect(falharUmaVez.size).toBe(0); // a 1ª RPC de fechamento de fato falhou
      const l5 = o.st.linhas.find((x) => x.actor_user_id === U.G1 && x.target_user_id === U.C2)!;
      expect(l5.status).toBe("active"); // nada foi dado como encerrado
      expect(o.st.authSessions.has(l5.auth_session_id!)).toBe(true);
      expect(cookies.has(route.cookieRetorno(l5.id))).toBe(true); // credencial preservada
      expect(tela.temAvisoTroca()).toBe(true);
      await abrirAba(true); // nova carga
      trilha = [];
      expect(await recuperar()).toEqual({ r: "troca", avisos: [MSG_FALHA] });
      expect(l5.status).toBe("ended");
      expect(o.st.authSessions.has(l5.auth_session_id!)).toBe(false);
      expect(cookies.has(route.cookieRetorno(l5.id))).toBe(false);
      expect(tela.temAvisoTroca()).toBe(false);
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(
        trilha.filter(
          (p) => p.path === "/rest/v1/operational_impersonation_sessions" && p.method !== "GET",
        ),
      ).toEqual([]); // sem finalize
    }),
  );

  it(
    "4. localStorage só com metadados: sem token, sem e-mail e sem o segredo de retorno (cookie __Host- HttpOnly)",
    caso(async () => {
      const lider = await loginNavegador(U.G1);
      const sbAntes = Object.keys(window.localStorage).filter((k) => k.startsWith("sb-"));
      expect(sbAntes.length).toBeGreaterThan(0); // o SDK real guarda a sessão do líder no localStorage
      const outraAba = ouvirOutrasAbas();
      const r = await tela.entrarComoLiderNaTela(
        { id: U.C2, nome: "Pessoa sintética 2" },
        depsLider(),
      );
      expect(r.ok).toBe(true);
      expect(await usuarioNoNavegador()).toBe(U.C2); // a aba está como o corretor...
      // ...mas NENHUMA chave do navegador (localStorage e sessionStorage, inclusive `sb-*` do SDK) tem token
      // do corretor; a chave do SDK segue com a sessão do PRÓPRIO líder.
      const tudo = armazenamentoTodo();
      const doAlvo = tokensDoAlvo(U.C2);
      expect(doAlvo.length).toBe(2);
      for (const t of doAlvo) expect(tudo).not.toContain(t);
      expect(window.localStorage.getItem(sbAntes[0])).toContain(lider.refresh);
      // Outras abas não recebem a sessão do corretor pelo canal do SDK.
      await new Promise((res) => setTimeout(res, 20));
      outraAba.fechar();
      for (const t of doAlvo) expect(outraAba.msgs.join("\n")).not.toContain(t);
      const bruto = metadados()!;
      const m = JSON.parse(bruto) as Record<string, string>;
      const l = o.st.linhas.find((x) => x.actor_user_id === U.G1)!;
      expect(Object.keys(m).sort()).toEqual(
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
      expect(m).toMatchObject({
        auditId: l.id,
        actorUserId: U.G1,
        targetUserId: U.C2,
        targetName: NOME_ALVO[U.C2],
        actorEmail: "",
        targetEmail: "",
        modo: "lider",
      });
      const emitida = o.st.emitidos.at(-1)!;
      const ck = setCookies.find((c) => c.name === route.cookieRetorno(l.id))!;
      expect(ck.name.startsWith("__Host-")).toBe(true);
      expect(ck.opts).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        path: "/",
      });
      const segredo = ck.value.split(".")[1];
      for (const proibido of [
        emitida.access,
        emitida.refresh,
        segredo,
        ck.value,
        emailDe(U.C2),
        emailDe(U.G1),
      ])
        expect(bruto).not.toContain(proibido);
      // Nenhuma chave do navegador, SEM exceção, guarda token do corretor, segredo ou e-mail dele.
      for (const proibido of [emitida.access, emitida.refresh, segredo, ck.value, emailDe(U.C2)])
        expect(armazenamentoTodo()).not.toContain(proibido);
    }),
  );

  it(
    "5. plataforma com a chave OFF: a página segue o fluxo anterior, idêntico (sucesso e recuperação)",
    caso(async () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
      vi.spyOn(window, "confirm").mockReturnValue(true);
      // A página faz `window.location.href = "/dashboard"`; o jsdom não navega e escreve
      // "Not implemented: navigation" no stderr (esperado). O redirecionamento é conferido em (b) por irPara.
      // (a) clique REAL na página (admin.usuarios.tsx) como plataforma no contexto da imobiliária.
      const plat = await loginNavegador(U.PLAT);
      const Pagina = (RotaUsuarios as unknown as { options: { component: () => ReactNode } })
        .options.component;
      const ctx = {
        session: (await navegador.auth.getSession()).data.session,
        user: { id: U.PLAT, email: emailDe(U.PLAT) },
        roles: ["admin", "super_admin"],
        loading: false,
        hasRole: (r: string) => ["admin", "super_admin"].includes(r),
        hasAny: (rs: string[]) => rs.some((r) => ["admin", "super_admin"].includes(r)),
        signOut: async () => undefined,
        refreshRoles: async () => undefined,
        impersonation: null,
        restoreSuperAdmin: async () => undefined,
        platformAdmin: true,
        platformContext: { organizationId: ORG_A, organizationName: "Imobiliária sintética" },
        platformReady: true,
        refreshPlatform: async () => undefined,
      };
      render(
        createElement(
          AuthContextParaTeste.Provider,
          { value: ctx as never },
          createElement(Pagina),
        ),
      );
      const botao = await screen.findByRole("button", { name: /Entrar como usuário/ });
      await new Promise((r) => setTimeout(r, 20));
      trilha = [];
      const antesLinhas = o.st.linhas.length;
      fireEvent.click(botao);
      await waitFor(() =>
        expect(o.st.linhas.slice(antesLinhas).map((l) => l.status)).toEqual(["active"]),
      );
      const trilhaPagina = trilha.filter((p) => p.path !== "/auth/v1/user");
      const metaPagina = JSON.parse(metadados()!) as Record<string, unknown>;
      expect(await usuarioNoNavegador()).toBe(U.C1);
      void plat;

      // (b) mesmo cenário rodado pela CÓPIA LITERAL do fluxo anterior (ada89f93) em rede nova.
      async function anterior(failFinalize: boolean) {
        o = criarOraculo();
        window.localStorage.clear();
        await loginNavegador(U.PLAT);
        if (failFinalize)
          aoLerSessaoNoServidor = () =>
            o.st.linhas.forEach((l) =>
              Object.assign(l, { status: "ended", ended_at: new Date().toISOString() }),
            );
        const irPara = vi.fn();
        const r = await fluxoAnteriorCopiaLiteral(U.C1, irPara);
        return { r, irPara, trilha: trilha.filter((p) => p.path !== "/auth/v1/user"), o };
      }
      async function novo(failFinalize: boolean) {
        o = criarOraculo();
        window.localStorage.clear();
        await loginNavegador(U.PLAT);
        if (failFinalize)
          aoLerSessaoNoServidor = () =>
            o.st.linhas.forEach((l) =>
              Object.assign(l, { status: "ended", ended_at: new Date().toISOString() }),
            );
        const irPara = vi.fn();
        const r = await tela.entrarComoPlataformaNaTela(
          { id: U.C1 },
          {
            supabase: navegador,
            start: route.startOperationalImpersonation as never,
            finalize: route.finalizeOperationalImpersonation as never,
            restore: route.restoreOperationalImpersonation as never,
            irPara,
          },
        );
        return { r, irPara, trilha: trilha.filter((p) => p.path !== "/auth/v1/user"), o };
      }
      const A = await anterior(false);
      const metaAnterior = JSON.parse(metadados()!) as Record<string, unknown>;
      const linhaAnterior = A.o.st.linhas.map((l) => [l.status, l.expires_at]);
      const N = await novo(false);
      const metaNovo = JSON.parse(metadados()!) as Record<string, unknown>;
      expect(N.trilha).toEqual(A.trilha);
      expect(trilhaPagina).toEqual(A.trilha);
      expect(N.o.st.linhas.map((l) => [l.status, l.expires_at])).toEqual(linhaAnterior);
      const semHora = (m: Record<string, unknown>) => ({ ...m, startedAt: "x", auditId: "x" });
      expect(semHora(metaNovo)).toEqual(semHora(metaAnterior));
      expect(semHora(metaPagina)).toEqual(semHora(metaAnterior));
      expect(Object.keys(metaNovo)).not.toContain("modo");
      expect(A.irPara.mock.calls).toEqual([["/dashboard"]]);
      expect(N.irPara.mock.calls).toEqual(A.irPara.mock.calls);
      // Caminho anterior: verifyOtp no navegador + finalize; nenhuma RPC do líder.
      expect(A.trilha.some((p) => p.lado === "navegador" && p.path === "/auth/v1/verify")).toBe(
        true,
      );
      expect(A.trilha.some((p) => p.path.startsWith("/rest/v1/rpc/impersonation_"))).toBe(false);

      // (c) finalize falha → recuperação pelo restore da plataforma, idêntica.
      const A2 = await anterior(true);
      const metaA2 = metadados();
      const userA2 = await usuarioNoNavegador();
      const N2 = await novo(true);
      expect(N2.trilha).toEqual(A2.trilha);
      expect(N2.r).toEqual(A2.r);
      expect(metadados()).toEqual(metaA2);
      expect(await usuarioNoNavegador()).toBe(userA2);
      expect(userA2).toBe(U.PLAT);
    }),
  );

  it(
    "6. líder com a chave OFF não entra: mensagem do servidor, nenhum link, linha, cookie ou sessão",
    caso(async () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
      await loginNavegador(U.TL1);
      const { setS, verify } = espiar();
      // Pelo disparo da página: a frase fixa do cartão (não o texto do servidor) e a espera encerrada.
      const d = await disparar(U.C1);
      expect(d.erros).toEqual([MSG_FALHA]);
      expect(d.estados).toEqual([U.C1, null]);
      expect(setS).not.toHaveBeenCalled();
      expect(verify).not.toHaveBeenCalled();
      // No servidor, só a validação do login pelo middleware real; nenhum banco, link ou Auth admin.
      expect(trilha.filter((p) => p.lado === "servidor")).toEqual([
        { lado: "servidor", method: "GET", path: "/auth/v1/user" },
      ]);
      expect(o.st.linhas).toEqual([]);
      expect(setCookies).toEqual([]);
      expect(metadados()).toBeNull();
      expect(await usuarioNoNavegador()).toBe(U.TL1);
    }),
  );

  it(
    "7. prazo de 30 min na virada do dia UTC e de SP: vale até 1 ms antes, vence no instante exato, a volta funciona",
    caso(async () => {
      const diaSP = (iso: string) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
      for (const [ator, alvo, inicio, fim, vira] of [
        [U.G1, U.C1, "2027-01-14T23:50:00.000Z", "2027-01-15T00:20:00.000Z", "utc"],
        [U.TL1, U.C2, "2027-01-15T02:50:00.000Z", "2027-01-15T03:20:00.000Z", "sp"],
      ] as const) {
        o = criarOraculo();
        window.localStorage.clear();
        cookies = new Map();
        vi.useFakeTimers({ toFake: ["Date"], now: new Date(inicio) });
        await loginNavegador(ator);
        expect((await tela.entrarComoLiderNaTela({ id: alvo, nome: null }, depsLider())).ok).toBe(
          true,
        );
        const l = o.st.linhas[0];
        expect([l.requested_at, l.expires_at]).toEqual([inicio, fim]);
        if (vira === "utc") expect(fim.slice(0, 10)).not.toBe(inicio.slice(0, 10));
        else {
          expect(fim.slice(0, 10)).toBe(inicio.slice(0, 10));
          expect(diaSP(fim)).not.toBe(diaSP(inicio));
        }
        // 1 ms antes do fim: a manutenção do servidor roda e não vence; a sessão do alvo segue válida.
        vi.setSystemTime(new Date(Date.parse(fim) - 1));
        await tocarServidor();
        expect(l.status).toBe("active");
        expect((await navegador.auth.getUser()).data.user?.id).toBe(alvo);
        // No instante exato (fronteira inclusiva): vence, a sessão Auth do alvo some.
        vi.setSystemTime(new Date(fim));
        await tocarServidor();
        expect(l.status).toBe("expired");
        expect(o.st.authSessions.has(l.auth_session_id!)).toBe(false);
        expect((await navegador.auth.getUser()).data.user).toBeNull();
        // A volta do líder continua sem senha, pela credencial de retorno.
        const v = await tela.voltarDaEntradaLiderNaTela(
          { auditId: l.id, actorUserId: ator },
          depsLider(),
        );
        expect(v).toEqual({ ok: true });
        expect(await usuarioNoNavegador()).toBe(ator);
        expect(metadados()).toBeNull();
        vi.useRealTimers();
      }
    }),
  );

  it(
    "8. volta após apagar auth.sessions: credencial de retorno sem JWT do alvo (getUser/JWT simétrico recusa), sem finalize, sem replay",
    caso(async () => {
      await loginNavegador(U.TL2);
      expect((await tela.entrarComoLiderNaTela({ id: U.C3, nome: null }, depsLider())).ok).toBe(
        true,
      );
      const l = o.st.linhas[0];
      o.st.authSessions.delete(l.auth_session_id!); // cron/expirar apagou a sessão no Auth
      // O token do alvo (HS256, simétrico) não passa mais no middleware real: getClaims → getUser → recusa.
      await expect(
        (route.endOperationalImpersonation as unknown as Fn)({ data: { auditId: l.id } }),
      ).rejects.toThrow(/Unauthorized/);
      expect(trilha.some((p) => p.lado === "servidor" && p.path === "/auth/v1/user")).toBe(true);
      trilha = [];
      const v = await tela.voltarDaEntradaLiderNaTela(
        { auditId: l.id, actorUserId: U.TL2 },
        depsLider(),
      );
      expect(v).toEqual({ ok: true });
      expect(await usuarioNoNavegador()).toBe(U.TL2);
      expect(l.status).toBe("ended");
      expect(metadados()).toBeNull();
      expect(cookies.has(route.cookieRetorno(l.id))).toBe(false);
      // Volta não usa finalize/restore nem o JWT do alvo.
      expect(
        trilha.filter(
          (p) => p.path === "/rest/v1/operational_impersonation_sessions" && p.method !== "GET",
        ),
      ).toEqual([]);
      expect(trilha.filter((p) => p.lado === "servidor" && p.path === "/auth/v1/user")).toEqual([]);
      // Replay: a mesma credencial não serve de novo; mensagem fixa.
      const v2 = await tela.voltarDaEntradaLiderNaTela(
        { auditId: l.id, actorUserId: U.TL2 },
        depsLider(),
      );
      expect(v2).toEqual({ ok: false, mensagem: route.MSG_LIDER.voltar });

      // (b) INTERRUPÇÃO no meio da troca (recarga logo depois do setSession, antes dos metadados):
      //     a aba remontada encontra a entrada certa pela credencial HttpOnly, SEM auditId da tela.
      await loginNavegador(U.G1);
      const instalou = morrerDepoisDoSetSession();
      void tela.entrarComoLiderNaTela({ id: U.C2, nome: null }, depsLider());
      await vi.waitFor(() => expect(instalou()).toBe(true));
      const l2 = o.st.linhas.find((x) => x.actor_user_id === U.G1)!;
      expect(l2.status).toBe("active");
      expect(metadados()).toBeNull();
      expect(await usuarioNoNavegador()).toBe(U.C2); // a aba que "morreu" estava como o corretor
      for (const t of tokensDoAlvo(U.C2)) expect(armazenamentoTodo()).not.toContain(t);
      await abrirAba(true); // recarga: memória e travas desta aba somem
      expect(await usuarioNoNavegador()).toBe(U.G1); // volta sem senha: a sessão do líder estava intacta
      trilha = [];
      expect(await recuperar()).toEqual({ r: "troca", avisos: [MSG_FALHA] });
      expect(l2.status).toBe("ended");
      expect(o.st.authSessions.has(l2.auth_session_id!)).toBe(false);
      expect(cookies.has(route.cookieRetorno(l2.id))).toBe(false);
      expect(tela.temAvisoTroca()).toBe(false);
      expect(trilha.filter((p) => p.path === "/auth/v1/verify")).toEqual([]); // sem link/verifyOtp
      expect(
        trilha.filter(
          (p) => p.path === "/rest/v1/operational_impersonation_sessions" && p.method !== "GET",
        ),
      ).toEqual([]); // sem finalize
      trilha = [];
      expect((await recuperar()).r).toBe("nada"); // próxima carga: nada a fazer, nenhuma rede
      expect(trilha).toEqual([]);

      // (c) mesma interrupção SEM credencial (cookie ausente): termina de modo seguro — navegador no
      //     líder, nenhum token do alvo guardado, aviso fixo; a entrada fica para o banco vencer.
      await loginNavegador(U.TL1);
      const instalou2 = morrerDepoisDoSetSession();
      void tela.entrarComoLiderNaTela({ id: U.C1, nome: null }, depsLider());
      await vi.waitFor(() => expect(instalou2()).toBe(true));
      const l3 = o.st.linhas.find((x) => x.actor_user_id === U.TL1)!;
      cookies.delete(route.cookieRetorno(l3.id));
      await abrirAba(true);
      expect(await recuperar()).toEqual({ r: "troca", avisos: [MSG_FALHA] });
      expect(await usuarioNoNavegador()).toBe(U.TL1);
      for (const t of tokensDoAlvo(U.C1)) expect(armazenamentoTodo()).not.toContain(t);
      expect(metadados()).toBeNull();
      expect(l3.status).toBe("active"); // o banco vence (≤ 30 min); nada no navegador a segura

      // (d) entrada VIVA em outra aba não é encerrada (o servidor só fecha o que não está em `manter`);
      //     quando aquela aba fecha, a reabertura fecha a entrada pela credencial e limpa os metadados.
      await loginNavegador(U.TL2);
      expect((await tela.entrarComoLiderNaTela({ id: U.C3, nome: null }, depsLider())).ok).toBe(
        true,
      );
      const l4 = o.st.linhas.find((x) => x.actor_user_id === U.TL2 && x.status === "active")!;
      const abaDaEntrada = abaAtual;
      await abrirAba(false); // nova aba ao lado (a da entrada continua aberta)
      expect(await recuperar()).toEqual({ r: "nada", avisos: [] });
      expect(l4.status).toBe("active");
      expect(cookies.has(route.cookieRetorno(l4.id))).toBe(true);
      for (const [n, a] of travas) if (a === abaDaEntrada) travas.delete(n); // a aba da entrada fechou
      expect((await recuperar()).r).toBe("entrada");
      expect(l4.status).toBe("ended");
      expect(o.st.authSessions.has(l4.auth_session_id!)).toBe(false);
      expect(metadados()).toBeNull();
      expect(await usuarioNoNavegador()).toBe(U.TL2);
      expect(tela.temAvisoTroca()).toBe(false);

      // (e) FECHAR (não recarregar) no meio da troca e abrir o Hub numa aba NOVA, sem o sessionStorage da
      //     aba fechada e sem metadados dessa troca, enquanto OUTRA entrada do mesmo navegador está viva em
      //     uma terceira aba. A aba nova identifica a entrada só pela credencial HttpOnly (servidor), fecha
      //     a interrompida com confirmação do banco, mostra a frase fixa e preserva a viva.
      l3.status = "expired"; // o banco venceu a entrada do controle (c), que segurava o alvo C1
      await loginNavegador(U.G1);
      expect((await tela.entrarComoLiderNaTela({ id: U.C1, nome: null }, depsLider())).ok).toBe(
        true,
      );
      const viva = o.st.linhas.find((x) => x.target_user_id === U.C1 && x.status === "active")!;
      const metaViva = metadados();
      await abrirAba(false); // aba B (a aba da entrada viva continua aberta)
      await loginNavegador(U.TL2); // outro líder neste navegador (um líder só tem uma entrada aberta)
      const instalou3 = morrerDepoisDoSetSession();
      void tela.entrarComoLiderNaTela({ id: U.C3, nome: null }, depsLider());
      await vi.waitFor(() => expect(instalou3()).toBe(true));
      const l5 = o.st.linhas.find((x) => x.target_user_id === U.C3 && x.status === "active")!;
      for (const [n, a] of travas) if (a === abaAtual) travas.delete(n); // aba B FECHADA
      await abrirAba(false); // aba C nova: sessionStorage vazio
      expect(window.sessionStorage.length).toBe(0);
      expect(metadados()).toBe(metaViva); // só os metadados da entrada viva; nada da troca interrompida
      trilha = [];
      expect(await recuperar()).toEqual({ r: "troca", avisos: [MSG_FALHA] });
      expect(l5.status).toBe("ended");
      expect(o.st.authSessions.has(l5.auth_session_id!)).toBe(false);
      expect(cookies.has(route.cookieRetorno(l5.id))).toBe(false);
      expect(viva.status).toBe("active"); // a entrada viva da outra aba segue intacta
      expect(cookies.has(route.cookieRetorno(viva.id))).toBe(true);
      expect(metadados()).toBe(metaViva);
      expect(tela.temAvisoTroca()).toBe(true); // ainda há credencial (a viva) neste navegador
      expect(trilha.filter((p) => p.path === "/auth/v1/verify")).toEqual([]);
      expect(
        trilha.filter(
          (p) => p.path === "/rest/v1/operational_impersonation_sessions" && p.method !== "GET",
        ),
      ).toEqual([]); // sem finalize
      for (const t of tokensDoAlvo(U.C3)) expect(armazenamentoTodo()).not.toContain(t);
      expect(await usuarioNoNavegador()).toBe(U.TL2); // aba nova: o líder, sem senha

      // (f) FALHA TRANSITÓRIA na recuperação (a RPC não responde): nada é dado como encerrado e nenhum
      //     gatilho é apagado, mas a frase fixa aparece JÁ nesta carga (#3469/decisão MAX); a próxima carga
      //     tenta de novo e fecha com confirmação, preservando a entrada viva da outra aba.
      await abrirAba(false);
      o.st.pode.add(`${U.TL2}>${U.C2}`); // fixture própria: par TL2→C2
      const instalou4 = morrerDepoisDoSetSession();
      void tela.entrarComoLiderNaTela({ id: U.C2, nome: null }, depsLider());
      await vi.waitFor(() => expect(instalou4()).toBe(true));
      const l6 = o.st.linhas.find((x) => x.target_user_id === U.C2 && x.status === "active")!;
      for (const [n, a] of travas) if (a === abaAtual) travas.delete(n);
      await abrirAba(false);
      falharUmaVez.add("servidor:/rest/v1/rpc/impersonation_retorno_consumir");
      expect(await recuperar()).toEqual({ r: "pendente", avisos: [MSG_FALHA] });
      expect(l6.status).toBe("active"); // não afirma encerramento
      expect(o.st.authSessions.has(l6.auth_session_id!)).toBe(true);
      expect(cookies.has(route.cookieRetorno(l6.id))).toBe(true);
      expect(tela.temAvisoTroca()).toBe(true);
      expect(viva.status).toBe("active");
      // (f') falha de TRANSPORTE da própria server function (sem resposta): mesma regra, aviso já agora.
      await abrirAba(false);
      const avisosTransporte: string[] = [];
      const semResposta = await tela.recuperarEntradaLiderInterrompida({
        encerrar: async () => {
          throw new TypeError("Failed to fetch");
        },
        avisar: (m) => avisosTransporte.push(m),
      });
      expect([semResposta, avisosTransporte]).toEqual(["pendente", [MSG_FALHA]]);
      expect(l6.status).toBe("active");
      expect(cookies.has(route.cookieRetorno(l6.id))).toBe(true);
      expect(tela.temAvisoTroca()).toBe(true);
      await abrirAba(false); // próxima carga
      expect(await recuperar()).toEqual({ r: "troca", avisos: [MSG_FALHA] });
      expect(l6.status).toBe("ended");
      expect(o.st.authSessions.has(l6.auth_session_id!)).toBe(false);
      expect(cookies.has(route.cookieRetorno(l6.id))).toBe(false);
      expect(viva.status).toBe("active");
      // Controle: com a credencial já consumida, a carga seguinte não fecha nada nem avisa de novo.
      await abrirAba(false);
      expect(await recuperar()).toEqual({ r: "nada", avisos: [] });
      expect(viva.status).toBe("active");
    }),
  );

  it(
    "9. login normal do corretor no intervalo não é atribuído à entrada nem afetado por ela",
    caso(async () => {
      await loginNavegador(U.G1);
      let normal: { access: string; sid: string } | null = null;
      // O corretor entra normalmente em outro aparelho ENTRE o consumo do link e o bind.
      o.st.antesDe = {
        path: "/rest/v1/rpc/impersonation_vincular",
        f: () => (normal = o.emitir(U.C2)),
      };
      const r = await tela.entrarComoLiderNaTela({ id: U.C2, nome: null }, depsLider());
      expect(r.ok).toBe(true);
      expect(normal).not.toBeNull();
      const l = o.st.linhas[0];
      const ids = idsDe((await tokenNoNavegador())!);
      expect(l.auth_session_id).toBe(ids.session_id);
      expect(l.auth_session_id).not.toBe(normal!.sid);
      expect(o.st.linhas.filter((x) => x.auth_session_id === normal!.sid)).toEqual([]);
      expect(o.st.userAgents.get(normal!.sid)).toBe("navegador");
      // A volta do líder encerra só a sessão da entrada; a do corretor continua viva.
      const v = await tela.voltarDaEntradaLiderNaTela(
        { auditId: l.id, actorUserId: U.G1 },
        depsLider(),
      );
      expect(v.ok).toBe(true);
      expect(o.st.authSessions.has(ids.session_id)).toBe(false);
      expect(o.st.authSessions.get(normal!.sid)).toBe(U.C2);
    }),
  );

  it("10. rodou exatamente o total esperado", () => {
    executados++;
    expect(executados).toBe(10);
  });
});

/**
 * CÓPIA LITERAL do corpo de `enterAsUser` de admin.usuarios.tsx no HEAD ada89f93 (antes da F3c), trocando
 * só `useServerFn(...)` pelas server functions e `window.location.href =` por `irPara`. Serve de oráculo
 * de "fluxo anterior idêntico" para a plataforma.
 */
async function fluxoAnteriorCopiaLiteral(targetId: string, irPara: (u: string) => void) {
  const supabase = navegador;
  const startImpersonationFn = route.startOperationalImpersonation as unknown as (a: {
    data: { targetUserId: string };
  }) => Promise<{
    auditId: string;
    tokenHash: string;
    target: { id: string; name: string; email: string };
  }>;
  const finalizeImpersonationFn = route.finalizeOperationalImpersonation as unknown as Fn;
  const restoreImpersonationFn = route.restoreOperationalImpersonation as unknown as (a: {
    data: { auditId: string };
  }) => Promise<{ tokenHash: string }>;
  const target = { id: targetId };
  let saved = false;
  let switchedToTarget = false;
  let auditId: string | null = null;
  try {
    const { data: current } = await supabase.auth.getSession();
    if (!current.session) throw new Error("Sua sessão da plataforma expirou.");
    const result = await startImpersonationFn({ data: { targetUserId: target.id } });
    auditId = result.auditId;
    writeOperationalImpersonation({
      auditId: result.auditId,
      actorUserId: current.session.user.id,
      actorEmail: current.session.user.email ?? "Plataforma",
      targetUserId: result.target.id,
      targetName: result.target.name,
      targetEmail: result.target.email,
      startedAt: new Date().toISOString(),
    });
    saved = true;
    const { error } = await supabase.auth.verifyOtp({
      token_hash: result.tokenHash,
      type: "magiclink",
    });
    if (error) throw error;
    switchedToTarget = true;
    await finalizeImpersonationFn({ data: { auditId: result.auditId } });
    irPara("/dashboard");
    return { ok: true as const };
  } catch (error: unknown) {
    let restored = false;
    if (saved && switchedToTarget && auditId) {
      try {
        const result = await restoreImpersonationFn({ data: { auditId } });
        const { error: restoreError } = await supabase.auth.verifyOtp({
          token_hash: result.tokenHash,
          type: "magiclink",
        });
        if (restoreError) throw restoreError;
        restored = true;
      } catch {
        // Keep the metadata when restoration fails.
      }
    }
    if (!saved || !switchedToTarget || restored) {
      writeOperationalImpersonation(null);
    }
    return {
      ok: false as const,
      mensagem: errorMessage(error, "Não foi possível entrar como esse usuário."),
    };
  }
}
