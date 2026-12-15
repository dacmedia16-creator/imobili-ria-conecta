// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. Handlers, validadores, middleware de auth e
// supabase-js REAIS; só a rede (fetch) é simulada pelo oráculo com estado (user-impersonation.oraculo.ts),
// cujas respostas dependem dos argumentos enviados. IDs, nomes e e-mails sintéticos.
// TOTAL = 17 start + 2 plataforma + 2 finalize + 1 finalize vencido + 2 voltar + 1 end + 1 sem aviso
//       + 5 guarda + 1 cobertura + 1 total = 33.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BASE, ORIGEM, ORG_A, U, criarOraculo, emailDe } from "./user-impersonation.oraculo";

let o = criarOraculo();
let req: Request | undefined;
let cookies = new Map<string, string>();
let setCookies: { name: string; value: string; opts: Record<string, unknown> }[] = [];
vi.stubGlobal("fetch", (i: RequestInfo | URL, init?: RequestInit) => o.fetchFalso(i, init));

// Só o transporte do TanStack é adaptado: encadeia os middlewares REAIS e chama validador e handler REAIS.
vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (f: unknown) => ({ __server: f }) }),
  createServerFn: () => {
    let validate: (x: unknown) => unknown = (x) => x;
    let mws: { __server: (a: unknown) => Promise<unknown> }[] = [];
    const b = {
      middleware: (m: typeof mws) => ((mws = m), b),
      validator: (f: (x: unknown) => unknown) => ((validate = f), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const v = validate(data);
          const run = async (i: number, ctx: object): Promise<unknown> =>
            i < mws.length
              ? mws[i].__server({
                  context: ctx,
                  next: (opts?: { context?: object }) => run(i + 1, { ...ctx, ...opts?.context }),
                })
              : h({ data: v, context: ctx });
          return run(0, {});
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => req,
  getCookie: (n: string) => cookies.get(n),
  setCookie: (name: string, value: string, opts: Record<string, unknown>) => {
    setCookies.push({ name, value, opts });
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));

const route = await import("@/lib/user-impersonation.functions");
const users = await import("@/lib/admin-users.functions");
type Fn = (a?: { data?: unknown }) => Promise<unknown>;
const lider = route.iniciarEntradaLider as Fn;
const voltar = route.voltarDaEntradaLider as Fn;
const start = route.startOperationalImpersonation as Fn;
const finalize = route.finalizeOperationalImpersonation as Fn;
const end = route.endOperationalImpersonation as Fn;
const M = route.MSG_LIDER;

const pedido = (headers: Record<string, string>) =>
  new Request(`${ORIGEM}/_serverFn/x`, { method: "POST", headers: { origin: ORIGEM, ...headers } });
/** Login real: sessão Auth + JWT emitidos pelo oráculo; o middleware valida via /auth/v1/user. */
function login(uid: string | null) {
  if (!uid) {
    req = pedido({});
    return null;
  }
  const t = o.emitir(uid);
  req = pedido({ authorization: `Bearer ${t.access}` });
  return t;
}
const comToken = (access: string) => (req = pedido({ authorization: `Bearer ${access}` }));
const ESCRITAS = [
  "/rest/v1/rpc/impersonation_reservar",
  "/rest/v1/rpc/impersonation_vincular",
  "/rest/v1/rpc/impersonation_cancelar_reserva",
  "/rest/v1/rpc/impersonation_retorno_consumir",
  "/auth/v1/admin/generate_link",
  "/auth/v1/verify",
  "/auth/v1/logout",
];
/** Negativo: nenhum link, nenhuma sessão Auth nova, nenhuma escrita REST, nenhum cookie. A manutenção
 *  legítima (impersonation_expirar) pode rodar, mas o estado das sessões fica igual. */
function semEfeito(antes: string) {
  expect(o.st.calls.filter((c) => ESCRITAS.includes(c.path))).toEqual([]);
  expect(
    o.st.calls.filter(
      (c) => c.path.startsWith("/rest/v1/") && c.method !== "GET" && !c.path.includes("/rpc/"),
    ),
  ).toEqual([]);
  expect(JSON.stringify(o.st.linhas)).toBe(antes);
  expect(setCookies).toEqual([]);
}
function linha(p: Partial<(typeof o.st.linhas)[number]>) {
  const agora = Date.now();
  const l = {
    id: `c0000000-0000-4000-8000-${String(o.st.linhas.length + 1).padStart(12, "0")}`,
    organization_id: ORG_A,
    actor_user_id: U.G1,
    target_user_id: U.C1,
    auth_session_id: null as string | null,
    status: "pending",
    requested_at: new Date(agora).toISOString(),
    started_at: null as string | null,
    ended_at: null as string | null,
    expires_at: new Date(agora + 30 * 60_000).toISOString() as string | null,
    legado: false,
    ...p,
  };
  o.st.linhas.push(l);
  return l;
}
let passed = 0;
const run = (fn: () => Promise<void>) => async () => {
  await fn();
  passed++;
};

beforeEach(() => {
  o = criarOraculo();
  cookies = new Map();
  setCookies = [];
  process.env.ENTRAR_COMO_LIDERES = "on";
  process.env.SUPABASE_URL = BASE;
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_sintetica";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_sintetica";
});

type Entrada = { auditId: string; session: { access_token: string; refresh_token: string } };
/** Entrada de líder completa (pré-condição dos testes de volta/fim/guarda). */
async function entrar(ator: string = U.G1, alvo: string = U.C1) {
  login(ator);
  const r = (await lider({ data: { targetUserId: alvo } })) as Entrada;
  o.st.calls = [];
  setCookies = [];
  return r;
}

// §9: 15 negativos de start, cada um com ator/alvo próprios e motivo esperado.
const NEG: {
  label: string;
  ator: string | null;
  alvo: string;
  msg: string | RegExp;
  prep?: () => void;
}[] = [
  { label: "gestor → corretor de outra equipe", ator: U.G1, alvo: U.C3, msg: M.negado },
  { label: "gestor → corretor de outra imobiliária", ator: U.G1, alvo: U.CB, msg: M.negado },
  { label: "TL → TL", ator: U.TL1, alvo: U.TL2, msg: M.negado },
  { label: "gestor → TL", ator: U.G1, alvo: U.TL1, msg: M.negado },
  { label: "gestor → admin", ator: U.G1, alvo: U.ADM, msg: M.negado },
  { label: "gestor → administrador principal", ator: U.G1, alvo: U.SA, msg: M.negado },
  { label: "gestor → corretor inativo", ator: U.G1, alvo: U.CI, msg: M.negado },
  { label: "ator corretor → corretor", ator: U.C3, alvo: U.C1, msg: M.negado },
  { label: "ator admin → corretor", ator: U.ADM, alvo: U.C1, msg: M.negado },
  { label: "ator administrador principal → corretor", ator: U.SA, alvo: U.C1, msg: M.negado },
  { label: "ator financeiro → corretor", ator: U.FIN, alvo: U.C1, msg: M.negado },
  { label: "sem login → corretor", ator: null, alvo: U.C1, msg: /Unauthorized/ },
  {
    label: "chave desligada → corretor da equipe",
    ator: U.G1,
    alvo: U.C1,
    msg: M.desligado,
    prep: () => (process.env.ENTRAR_COMO_LIDERES = "off"),
  },
  {
    label: "ator já dentro de um entrar como → corretor",
    ator: U.TL1,
    alvo: U.C2,
    msg: M.emSessao,
    prep: () => {
      const sid = o.st.tokens.get(req!.headers.get("authorization")!.slice(7))!.sid;
      linha({ actor_user_id: U.G1, target_user_id: U.TL1, auth_session_id: sid, status: "active" });
    },
  },
  { label: "ator → si mesmo", ator: U.G1, alvo: U.G1, msg: M.siMesmo },
];
const GUARDED: { name: string; fn: Fn; data: unknown }[] = [
  {
    name: "create",
    fn: users.createUser as Fn,
    data: {
      nome: "Pessoa Sintética",
      email: "x@example.invalid",
      telefone: "11900000000",
      role: "corretor",
    },
  },
  {
    name: "update",
    fn: users.updateUser as Fn,
    data: {
      userId: U.C2,
      cpf: null,
      creci: null,
      nome: "Pessoa Sintética",
      email: "x@example.invalid",
      telefone: "11900000000",
    },
  },
  {
    name: "reset de senha",
    fn: users.resetUserPassword as Fn,
    data: { userId: U.C2, password: "sintetica123" },
  },
  { name: "ativar/desativar", fn: users.setUserActive as Fn, data: { userId: U.C2, ativo: false } },
  {
    name: "papel",
    fn: users.setUserRole as Fn,
    data: { userId: U.C2, role: "corretor", grant: true },
  },
];

describe("F3 — rota real, TOTAL=33", () => {
  for (const [ator, alvo, label] of [
    [U.G1, U.C1, "gestor → corretor da própria equipe"],
    [U.TL1, U.C2, "TL → corretor da própria equipe"],
  ] as const) {
    it(
      `PERMITE start: ${label}`,
      run(async () => {
        login(ator);
        const r = (await lider({
          data: { targetUserId: alvo, orgId: "adulterado" },
        })) as Entrada & {
          target: { id: string };
          tokenHash?: string;
        };
        const p = (path: string) => o.st.calls.filter((c) => c.path === path);
        expect(p("/rest/v1/rpc/impersonation_pode_entrar")[0].body).toEqual({
          _ator: ator,
          _alvo: alvo,
        });
        expect(p("/rest/v1/rpc/impersonation_reservar")[0].body).toEqual({
          _ator: ator,
          _alvo: alvo,
        });
        // Reserva ANTES do link; link ANTES do consumo no servidor; bind ANTES de qualquer token sair.
        const ordem = o.st.calls.map((c) => c.path);
        const at = (s: string) => ordem.indexOf(s);
        expect(at("/rest/v1/rpc/impersonation_reservar")).toBeLessThan(
          at("/auth/v1/admin/generate_link"),
        );
        expect(at("/auth/v1/admin/generate_link")).toBeLessThan(at("/auth/v1/verify"));
        expect(at("/auth/v1/verify")).toBeLessThan(at("/rest/v1/rpc/impersonation_vincular"));
        expect(p("/auth/v1/admin/generate_link")[0].body).toMatchObject({ email: emailDe(alvo) });
        expect(p("/auth/v1/verify")[0].apikey).toBe("sb_publishable_sintetica");
        const emit = o.st.emitidos.at(-1)!;
        expect(emit.user).toBe(alvo);
        const l = o.st.linhas.find((x) => x.id === r.auditId)!;
        expect(l).toMatchObject({
          organization_id: ORG_A,
          actor_user_id: ator,
          target_user_id: alvo,
          status: "active",
          auth_session_id: emit.sid,
        });
        expect(Date.parse(l.expires_at!) - Date.parse(l.requested_at)).toBe(30 * 60_000);
        expect(r.session).toEqual({ access_token: emit.access, refresh_token: emit.refresh });
        expect(r.tokenHash).toBeUndefined();
        expect(r.target.id).toBe(alvo);
        // Cookie da prova: __Host-, HttpOnly, Secure, SameSite=Strict, Path=/; no banco só sha256(segredo).
        expect(setCookies).toHaveLength(1);
        const ck = setCookies[0];
        expect(ck.name).toBe(route.cookieRetorno(r.auditId)); // um cookie POR entrada
        expect(ck.name.startsWith("__Host-")).toBe(true);
        expect(ck.opts).toMatchObject({
          httpOnly: true,
          secure: true,
          sameSite: "strict",
          path: "/",
        });
        expect(ck.opts.domain).toBeUndefined();
        const [sessao, segredo] = ck.value.split(".");
        expect(sessao).toBe(r.auditId);
        expect(p("/rest/v1/rpc/impersonation_vincular")[0].body).toEqual({
          _sessao: r.auditId,
          _sid: emit.sid,
          _alvo: alvo,
          _prova: o.prova(segredo),
        });
        expect(JSON.stringify(o.st.calls)).not.toContain(segredo);
      }),
    );
  }
  for (const c of NEG) {
    it(
      `NEGA start: ${c.label}`,
      run(async () => {
        login(c.ator);
        c.prep?.();
        const antes = JSON.stringify(o.st.linhas);
        await expect(lider({ data: { targetUserId: c.alvo } })).rejects.toThrow(c.msg);
        semEfeito(antes);
        if (c.msg === M.desligado)
          expect(o.st.calls.filter((x) => x.path.startsWith("/rest/"))).toEqual([]);
      }),
    );
  }

  it(
    "PERMITE plataforma no contexto, chave desligada: caminho anterior, sem prazo e sem RPC nova",
    run(async () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
      login(U.PLAT);
      const r = (await start({ data: { targetUserId: U.C1 } })) as {
        auditId: string;
        tokenHash: string;
      };
      expect(r.tokenHash).toMatch(new RegExp(`^hash-${U.C1}-`));
      expect(o.st.calls.some((c) => c.path.includes("/rpc/impersonation_"))).toBe(false);
      expect(o.st.linhas.find((x) => x.id === r.auditId)).toMatchObject({
        organization_id: ORG_A,
        actor_user_id: U.PLAT,
        status: "pending",
        expires_at: null,
      });
      expect(setCookies).toEqual([]);
    }),
  );
  it(
    "NEGA plataforma sem contexto de imobiliária",
    run(async () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
      o.st.platformContext = false;
      login(U.PLAT);
      const antes = JSON.stringify(o.st.linhas);
      await expect(start({ data: { targetUserId: U.C1 } })).rejects.toThrow(/Painel da Plataforma/);
      semEfeito(antes);
    }),
  );

  it(
    "PERMITE finalize da plataforma pelo próprio alvo e vincula o session_id",
    run(async () => {
      const l = linha({ actor_user_id: U.PLAT, expires_at: null });
      const t = login(U.C1)!;
      await expect(finalize({ data: { auditId: l.id } })).resolves.toEqual({ ok: true });
      expect(l).toMatchObject({ status: "active", auth_session_id: t.sid });
    }),
  );
  it(
    "NEGA finalize de outro alvo sem efeito",
    run(async () => {
      const l = linha({ actor_user_id: U.PLAT, expires_at: null });
      login(U.C2);
      const antes = JSON.stringify(o.st.linhas);
      await expect(finalize({ data: { auditId: l.id } })).rejects.toThrow(/inválida ou expirada/);
      semEfeito(antes);
      expect(l.status).toBe("pending");
    }),
  );
  it(
    "NEGA finalize de linha de líder vencida (30 min): vence no servidor e não ativa",
    run(async () => {
      const l = linha({ expires_at: new Date(Date.now() - 1).toISOString() });
      login(U.C1);
      await expect(finalize({ data: { auditId: l.id } })).rejects.toThrow(/inválida ou expirada/);
      expect(o.st.calls.filter((c) => ESCRITAS.includes(c.path))).toEqual([]);
      expect(o.st.calls.some((c) => c.method === "PATCH")).toBe(false);
      expect(o.st.calls.some((c) => c.path === "/rest/v1/rpc/impersonation_expirar")).toBe(true);
      expect(l).toMatchObject({ status: "expired", auth_session_id: null });
    }),
  );

  it(
    "PERMITE voltar sem senha no prazo: só pela prova do cookie, link do PRÓPRIO ator",
    run(async () => {
      const r = await entrar(U.TL1, U.C2);
      const sid = o.st.linhas.find((x) => x.id === r.auditId)!.auth_session_id!;
      req = pedido({ "sec-fetch-site": "same-origin" }); // sem JWT: não depende da sessão do alvo
      const v = (await voltar({ data: { auditId: r.auditId } })) as { tokenHash: string };
      expect(v.tokenHash).toMatch(new RegExp(`^hash-${U.TL1}-`));
      expect(
        o.st.calls.filter((c) => c.path === "/auth/v1/admin/generate_link").map((c) => c.body),
      ).toEqual([expect.objectContaining({ email: emailDe(U.TL1) })]);
      expect(o.st.linhas.find((x) => x.id === r.auditId)!.status).toBe("ended");
      expect(o.st.authSessions.has(sid)).toBe(false);
      expect(cookies.has(route.cookieRetorno(r.auditId))).toBe(false);
    }),
  );
  it(
    "PERMITE voltar depois de vencer (auth.sessions apagada, JWT do alvo recusado); status fica expired; sem replay",
    run(async () => {
      const r = await entrar();
      const prova = cookies.get(route.cookieRetorno(r.auditId))!;
      const l = o.st.linhas.find((x) => x.id === r.auditId)!;
      l.expires_at = new Date(Date.now() - 1).toISOString();
      login(U.G1);
      await expect(lider({ data: { targetUserId: U.CI } })).rejects.toThrow(M.negado); // roda o vencimento
      expect(l.status).toBe("expired");
      // O token do alvo não passa mais no middleware real (getClaims HS256 → getUser → sessão sumiu).
      comToken(r.session.access_token);
      await expect(end({ data: { auditId: r.auditId } })).rejects.toThrow(/Unauthorized/);
      const v = (await voltar({ data: { auditId: r.auditId } })) as { tokenHash: string };
      expect(v.tokenHash).toMatch(new RegExp(`^hash-${U.G1}-`));
      expect(l.status).toBe("expired");
      // Replay da mesma prova: recusado, sem novo link.
      cookies.set(route.cookieRetorno(r.auditId), prova);
      o.st.calls = [];
      await expect(voltar({ data: { auditId: r.auditId } })).rejects.toThrow(M.voltar);
      expect(o.st.calls.some((c) => c.path === "/auth/v1/admin/generate_link")).toBe(false);
    }),
  );
  it(
    "PERMITE end só pela sessão vinculada do alvo",
    run(async () => {
      const r = await entrar();
      comToken(r.session.access_token);
      await expect(end({ data: { auditId: r.auditId } })).resolves.toEqual({ ok: true });
      expect(o.st.linhas.find((x) => x.id === r.auditId)!.status).toBe("ended");
    }),
  );
  it(
    "nenhum aviso/e-mail em entrar, end e voltar (só generate_link da Admin API, que não envia)",
    run(async () => {
      login(U.G1);
      const r = (await lider({ data: { targetUserId: U.C1 } })) as Entrada;
      comToken(r.session.access_token);
      await end({ data: { auditId: r.auditId } });
      req = pedido({});
      await voltar({ data: { auditId: r.auditId } });
      const paths = o.st.calls.map((c) => c.path);
      expect(
        paths.filter((p) =>
          /otp|magiclink|recover|invite|send|notif|aviso|push|whats|mail/i.test(p),
        ),
      ).toEqual([]);
      expect(paths.filter((p) => p === "/auth/v1/admin/generate_link")).toHaveLength(2);
      expect(paths.every((p) => p.startsWith("/rest/v1/") || p.startsWith("/auth/v1/"))).toBe(true);
    }),
  );

  for (const c of GUARDED) {
    it(
      `NEGA admin-users ${c.name} dentro do entrar como`,
      run(async () => {
        const r = await entrar();
        comToken(r.session.access_token);
        const antes = JSON.stringify(o.st.linhas);
        await expect(c.fn({ data: c.data })).rejects.toThrow("Volte para a sua conta");
        semEfeito(antes);
        expect(o.st.calls.map((x) => x.path)).toEqual([
          "/auth/v1/user",
          "/rest/v1/operational_impersonation_sessions",
        ]);
      }),
    );
  }

  it(
    "cobertura fechada POR FUNÇÃO: guarda nas privilegiadas, exceções justificadas uma a uma",
    run(async () => {
      const root = join(process.cwd(), "src");
      const arquivos = (readdirSync(root, { recursive: true }) as string[])
        .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
        .map((f) => [f.replace(/\\/g, "/"), readFileSync(join(root, f), "utf8")] as const)
        .filter(([, s]) => s.includes("createServerFn("));
      const achadas = new Map<string, { admin: boolean; guarda: boolean; agir: boolean }>();
      for (const [f, s] of arquivos) {
        const total = s.split("createServerFn(").length - 1;
        const partes = s.split(/(?=^export const \w+ = createServerFn\()/m);
        expect(partes.length - 1, `${f}: server function fora do padrão "export const"`).toBe(
          total,
        );
        const usaAdmin = /supabaseAdmin|client\.server/.test(s);
        for (const p of partes.slice(1)) {
          const nome = /^export const (\w+)/.exec(p)![1];
          // Corpo em bloco (`=> {`) ou em expressão (`=>\n  chamada(...)`); expressão nunca tem guarda.
          const h =
            /\.handler\(async \([^)]*\)(?::[^=]+)? =>(?: \{\n\s*([^\n]*)|\s*\n| \w+\()/.exec(p);
          expect(h, `${f}#${nome}: handler fora do padrão`).not.toBeNull();
          const primeira = h![1]?.trim() ?? "";
          achadas.set(`${f}#${nome}`, {
            admin: usaAdmin,
            guarda: primeira === "await assertNotImpersonating(context);",
            agir: primeira === "await assertSessaoPodeAgir(context);",
          });
        }
      }
      const G = "guarda";
      // Uso normal (o líder pode agir, D7) COM efeito do servidor antes da escrita com JWT (Storage,
      // service_role, envio externo, IA): a 1ª linha confere que a sessão pode agir ANTES do 1º efeito.
      const AGIR = "agir";
      // Uso normal SEM efeito irreversível do servidor: só lê/gera URL assinada de leitura, ou grava só
      // pelo JWT (RPC/tabela), que o banco recusa e audita na F2 quando a sessão não está vigente.
      const NORMAL =
        "uso normal sem efeito irreversível do servidor: leitura/URL assinada ou escrita só pelo JWT (F2 recusa e audita)";
      const PUBLICO = "rota pública sem JWT de usuário: token próprio validado no servidor";
      const CICLO = "ciclo da própria entrada: o alvo encerra/volta (bloquear prenderia a sessão)";
      const lista = (arq: string, nomes: string[], why: string) =>
        Object.fromEntries(nomes.map((n) => [`lib/${arq}#${n}`, why]));
      const ESPERADO: Record<string, string> = {
        ...lista(
          "admin-users.functions.ts",
          [
            "createUser",
            "resetUserPassword",
            "updateUser",
            "setUserActive",
            "setUserRole",
            "listAgencyRoles",
            "listLastSignIns",
          ],
          G,
        ),
        ...lista("agency-profile.functions.ts", ["uploadAgencyLogo"], G),
        // Contrato do corretor v2 (main, #572/#576): só leem pelo JWT a RPC contratos_corretores_listar,
        // depois de conferir nível admin; nenhuma escrita nem efeito do servidor.
        ...lista("admin-users.functions.ts", ["listUserContracts"], NORMAL),
        ...lista("contrato-avisos.functions.ts", ["listContractDeadlineAlerts"], NORMAL),
        // F4 (t_49e02a31): quais linhas mostram o botão do líder; só lê a regra única do banco.
        ...lista("user-impersonation.functions.ts", ["alvosEntrarComoLider"], G),
        ...lista(
          "org-invites.functions.ts",
          ["listOrgInvites", "createOrgInvite", "resendOrgInvite", "cancelOrgInvite"],
          G,
        ),
        ...lista("org-invites.functions.ts", ["readOrgInviteClaim", "acceptOrgInvite"], PUBLICO),
        ...lista(
          "platform-groups.functions.ts",
          ["painelGruposFn", "criarGrupoFn", "renomearGrupoFn", "definirGrupoDaImobiliariaFn"],
          G,
        ),
        ...lista(
          "platform-organizations.functions.ts",
          [
            "getOrganizationXmlFeed",
            "saveOrganizationXmlFeed",
            "testOrganizationXmlFeed",
            "getPlatformAccess",
            "listPlatformOrganizations",
            "getPlatformOrganizationsPanel",
            "setPlatformOrganizationTest",
            "createPlatformOrganization",
            "updatePlatformOrganization",
            "setPlatformOrganizationStatus",
            "setPlatformOrganizationModule",
            "invitePlatformOrganizationAdmin",
          ],
          G,
        ),
        ...lista(
          "platform-units.functions.ts",
          ["unidadesDaPessoaFn", "liberarSegundaUnidadeFn", "retirarSegundaUnidadeFn"],
          G,
        ),
        ...lista(
          "platform-users.functions.ts",
          [
            "listPlatformUsersFn",
            "platformResetPasswordFn",
            "platformSetActiveFn",
            "platformSetRoleFn",
            "platformUpdateUserFn",
          ],
          G,
        ),
        ...lista("team.functions.ts", ["listCorretoresDisponiveis", "listGestores"], G),
        ...lista(
          "user-impersonation.functions.ts",
          ["startOperationalImpersonation"],
          "plataforma, caminho anterior: o gatilho do banco (F1) recusa cadeia",
        ),
        ...lista(
          "user-impersonation.functions.ts",
          ["iniciarEntradaLider"],
          "guarda dentro do handler, depois da chave e do vencimento e antes da reserva/link (conferido abaixo)",
        ),
        ...lista(
          "user-impersonation.functions.ts",
          [
            "finalizeOperationalImpersonation",
            "endOperationalImpersonation",
            "restoreOperationalImpersonation",
          ],
          CICLO,
        ),
        ...lista(
          "user-impersonation.functions.ts",
          ["voltarDaEntradaLider"],
          "sem JWT por desenho: prova one-shot do cookie __Host- + Origin; devolve só o ator",
        ),
        ...lista(
          "user-impersonation.functions.ts",
          ["encerrarEntradasInterrompidas"],
          "F3c: sem JWT por desenho (aba recarregada já é o líder); só consome provas one-shot dos cookies __Host- da própria origem + Origin; não emite link nem token",
        ),
        ...lista("leads-form.functions.ts", ["lerFormularioLead", "enviarFormularioLead"], PUBLICO),
        ...lista("link-acompanhamento.functions.ts", ["lerAcompanhamento"], PUBLICO),
        ...lista(
          "locacao-links.functions.ts",
          [
            "lerLinkLocacao",
            "salvarLinkLocacao",
            "prepararArquivoLinkLocacao",
            "registrarArquivoLinkLocacao",
            "enviarLinkLocacao",
          ],
          PUBLICO,
        ),
        ...lista(
          "locacao-pre-links.functions.ts",
          [
            "lerLinkPreLocacao",
            "salvarLinkPreLocacao",
            "prepararArquivoLinkPreLocacao",
            "registrarArquivoLinkPreLocacao",
            "enviarLinkPreLocacao",
          ],
          PUBLICO,
        ),
        ...lista(
          "proposta-compra.functions.ts",
          ["lerPropostaLink", "assinarPropostaLink"],
          PUBLICO,
        ),
        ...lista(
          "wiki-max/videos.functions.ts",
          ["linkDoVideoWiki"],
          "só gera URL assinada de vídeo da Wiki; não lê o usuário nem grava nada",
        ),
        ...lista("ajuda-max-locacao-sugestoes.functions.ts", ["registrarEnvioLocacao"], AGIR),
        ...lista("ajuda-max-locacao-sugestoes.functions.ts", ["linkDoPrintLocacao"], NORMAL),
        ...lista("ajuda-max-locacao.functions.ts", ["perguntarAjudaMaxLocacao"], AGIR),
        ...lista("ajuda-sugestoes.functions.ts", ["criarChamado", "responderChamado"], AGIR),
        ...lista("ajuda-sugestoes.functions.ts", ["linkDoPrint"], NORMAL),
        ...lista("captacao-notifications.functions.ts", ["notifyCaptureTransition"], AGIR),
        ...lista(
          "captacao-remover-documento.functions.ts",
          ["removerDocumentoCaptacao", "removerProprietarioCaptacao", "limparArquivoSubstituido"],
          AGIR,
        ),
        ...lista("excluir-venda.functions.ts", ["excluirVenda"], AGIR),
        ...lista("home-banners.functions.ts", ["prepararEnvioBanner"], AGIR),
        ...lista(
          "home-banners.functions.ts",
          ["bannersDoInicio", "bannersCadastro", "salvarBanner", "ativarBanner", "excluirBanner"],
          NORMAL,
        ),
        ...lista("leads-ia-envio.functions.ts", ["enviarMensagemIa"], AGIR),
        ...lista("leads-ia.functions.ts", ["responderComoCliente"], AGIR),
        ...lista("locacao-avisos.functions.ts", ["enviarAvisosLocacao"], AGIR),
        ...lista("locacao-envio.functions.ts", ["registrarEnvioLocacao"], AGIR),
        ...lista(
          "locacao-envio.functions.ts",
          ["descartarEnvioLocacao"],
          "só drena a reserva do próprio selo (upload que falhou); não registra, não lê nem emite acesso",
        ),
        ...lista(
          "locacao-finais.functions.ts",
          ["prepararFinalLocacao", "registrarFinalLocacao", "enviarFinalLocacao"],
          AGIR,
        ),
        ...lista("locacao-finais.functions.ts", ["linkFinalLocacao"], NORMAL),
        ...lista("locacao-ia.functions.ts", ["lerDocumentoLocacao"], AGIR),
        ...lista("locacao-links.functions.ts", ["emitirLinkLocacao"], NORMAL),
        ...lista("locacao-pre-links.functions.ts", ["emitirLinkPreLocacao"], NORMAL),
        ...lista(
          "locacao.functions.ts",
          [
            "prepararEnvioDocumentoLocacao",
            "prepararEnvioMinutaLocacao",
            "prepararEnvioAnexoLocacao",
          ],
          AGIR,
        ),
        ...lista(
          "locacao.functions.ts",
          [
            "linkMinutaLocacao",
            "linkAnexoLocacao",
            "linkDocumentoLocacao",
            "baixarPacoteAdministradora",
          ],
          NORMAL,
        ),
        ...lista("oportunidades-contato.functions.ts", ["contatoDoEncaixe"], NORMAL),
        ...lista("oportunidades-encaixes.functions.ts", ["encaixesDoMural"], NORMAL),
        ...lista("owner-feedback.functions.ts", ["suggestOwnerRecommendation"], AGIR),
        ...lista("photo-notifications.functions.ts", ["notifyPhotoSession"], AGIR),
        ...lista("proposta-compra.functions.ts", ["enviarProposta"], AGIR),
        ...lista(
          "sale-notifications.functions.ts",
          ["notifySaleStatusChange", "notifySaleComment"],
          AGIR,
        ),
      };
      const comAdmin = [...achadas]
        .filter(([, v]) => v.admin)
        .map(([k]) => k)
        .sort();
      expect(comAdmin).toEqual(Object.keys(ESPERADO).sort()); // fechada: função nova exige classificação
      for (const [k, why] of Object.entries(ESPERADO)) {
        if (why !== G && why !== AGIR)
          expect(why.length, `${k}: exceção sem justificativa`).toBeGreaterThan(30);
        expect(achadas.get(k)!.guarda, k).toBe(why === G);
        expect(achadas.get(k)!.agir, k).toBe(why === AGIR);
      }
      const src = readFileSync(join(root, "lib/user-impersonation.functions.ts"), "utf8");
      const corpo = src.slice(
        src.indexOf("export const iniciarEntradaLider"),
        src.indexOf("function mesmaOrigem"),
      );
      expect(corpo.indexOf("await assertNotImpersonating(context)")).toBeGreaterThan(0);
      expect(corpo.indexOf("await assertNotImpersonating(context)")).toBeLessThan(
        corpo.indexOf('"impersonation_reservar"'),
      );
    }),
  );

  it("rodou exatamente 17+2+2+1+2+1+1+5+1+1=33", () => {
    expect(NEG).toHaveLength(15);
    expect(GUARDED).toHaveLength(5);
    passed++;
    expect(passed).toBe(33);
  });
});
