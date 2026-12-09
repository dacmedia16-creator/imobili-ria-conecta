// Regressões da revisão 4 do PR #557 (revogação Auth durável, decisão #3417) (FORA do TOTAL=33 da rota). Mesmo molde da rota real:
// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. Handlers, validadores, middleware de auth e
// supabase-js REAIS; só a rede (fetch) é simulada pelo oráculo com estado (user-impersonation.oraculo.ts),
// cujas respostas dependem dos argumentos enviados. IDs, nomes e e-mails sintéticos.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
type Fn = (a?: { data?: unknown }) => Promise<unknown>;
const lider = route.iniciarEntradaLider as Fn;
const voltar = route.voltarDaEntradaLider as Fn;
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

const SEM_DADO = /eyJ|refresh-|hash-|@example|sintética interna|detalhe interno/;

/** O "cron" do banco (impersonation-revogar, 1 min): a mesma RPC, sem sessão = todas as intenções abertas. */
async function cron() {
  const r = await o.fetchFalso(`${BASE}/rest/v1/rpc/impersonation_revogar_reconciliar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  return (await r.json()) as {
    ok: boolean;
    revogadas: number;
    abertas: number;
    sem_confirmacao: number;
  };
}
/** Estado efetivo no Auth: o GoTrue aceita o access token? (/auth/v1/user exige a sessão viva). */
async function authAceita(access: string) {
  const r = await o.fetchFalso(`${BASE}/auth/v1/user`, {
    headers: { authorization: `Bearer ${access}` },
  });
  return r.status === 200;
}
/** Reserva "envelhece" (o reconciliador só age em pending com 2 min ou mais). */
const envelhecer = (l: { requested_at: string }) =>
  (l.requested_at = new Date(Date.now() - 3 * 60_000).toISOString());
/** Commit ATRASADO do Auth: o GoTrue confirma agora uma sessão com a marca da intenção (decisão #3433). */
const sessaoTardia = (sessao: string) => {
  const v = o.st.revogacao.get(sessao)!;
  return o.emitir(v.alvo, `entrar-como/${v.marca}`);
};

// ───────────── Revisão 4 (escalonamento #3417, decisão MAX Principal): revogação Auth DURÁVEL.
describe("F3 revisão 4 — revogação durável no Auth (fora do TOTAL=33)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("R6 intenção durável gravada ANTES da sessão Auth e marca no User-Agent do verifyOtp", async () => {
    login(U.G1);
    const r = (await lider({ data: { targetUserId: U.C1 } })) as Entrada;
    const ordem = o.st.calls.map((c) => c.path);
    const at = (s: string) => ordem.indexOf(s);
    expect(at("/rest/v1/rpc/impersonation_reservar")).toBeLessThan(
      at("/rest/v1/rpc/impersonation_revogar_registrar"),
    );
    expect(at("/rest/v1/rpc/impersonation_revogar_registrar")).toBeLessThan(
      at("/auth/v1/admin/generate_link"),
    );
    const v = o.st.revogacao.get(r.auditId)!;
    expect(v).toMatchObject({ alvo: U.C1, concluido: false });
    const nova = o.st.emitidos.at(-1)!;
    expect(o.st.userAgents.get(nova.sid)).toBe(`entrar-como/${v.marca}`);
    // O cron não toca a sessão legitimamente vinculada (active no prazo): o "como" segue funcionando.
    await cron();
    expect(await authAceita(r.session.access_token)).toBe(true);
    expect(v.concluido).toBe(false);
  });

  it("R6b logout indisponível e bind recusado: reconciliador revoga NO AUTH na hora, reserva failed, login independente fica, sem tokens/cookie", async () => {
    const normal = o.emitir(U.C1);
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    // A reconciliação imediata acontece depois do cancelamento; a reserva já "envelheceu" (2 min).
    o.st.antesDe = {
      path: "/rest/v1/rpc/impersonation_revogar_reconciliar",
      f: () => envelhecer(o.st.linhas.at(-1)!),
    };
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.negado);
    expect(SEM_DADO.test(e.message)).toBe(false);
    expect(erro).not.toHaveBeenCalled();
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const nova = o.st.emitidos.filter((x) => x.user === U.C1).at(-1)!;
    const l = o.st.linhas.at(-1)!;
    expect(l).toMatchObject({ status: "failed", auth_session_id: null });
    // Estado EFETIVO no Auth: a sessão nova não existe e o token dela é recusado pelo GoTrue.
    expect(o.st.authSessions.has(nova.sid)).toBe(false);
    expect(await authAceita(nova.access)).toBe(false);
    // Login independente do corretor preservado.
    expect(await authAceita(normal.access)).toBe(true);
    // Revogação confirmada nesta leitura: a intenção recebe o marcador (só auditoria, #3433).
    expect(o.st.revogacao.get(l.id)).toMatchObject({ concluido: true });
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, revogadas: 0, sem_confirmacao: 0 });
  });

  it("R6c logout, cancelamento e reconciliação imediata indisponíveis: nada entregue; o cron revoga depois, com retentativa, e só conclui com o Auth confirmado", async () => {
    const normal = o.emitir(U.C1);
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    o.st.falhas.cancelar = true;
    o.st.falhas.reconciliar = true;
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.negado);
    expect(erro.mock.calls).toEqual([["[entrar-como] compensacao_pendente_reconciliador"]]);
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const nova = o.st.emitidos.filter((x) => x.user === U.C1).at(-1)!;
    const l = o.st.linhas.at(-1)!;
    const v = o.st.revogacao.get(l.id)!;
    // Nada foi gravado depois da sessão Auth (sem sid na linha): a intenção prévia é o rastro.
    expect(l).toMatchObject({ status: "pending", auth_session_id: null });
    expect(await authAceita(nova.access)).toBe(true);
    o.st.falhas = {};
    // 1ª rodada do cron: pending recente (start poderia estar em andamento) → não age, segue aberta.
    expect(await cron()).toMatchObject({ revogadas: 0, abertas: 1 });
    expect(await authAceita(nova.access)).toBe(true);
    // 2ª rodada (reserva com 2 min+): revoga a sessão marcada, mas a linha ainda não é terminal → aberta.
    envelhecer(l);
    expect(await cron()).toMatchObject({ revogadas: 1, abertas: 1 });
    expect(await authAceita(nova.access)).toBe(false);
    expect(v.concluido).toBe(false);
    // Vencimento da reserva (cruzamento): a próxima rodada confirma no Auth e conclui.
    l.expires_at = new Date(Date.now() - 1).toISOString();
    login(U.G1);
    await lider({ data: { targetUserId: U.CI } }).catch(() => undefined); // expirar em toda chamada
    expect(l.status).toBe("expired");
    // Linha terminal e Auth relido sem sessão marcada: marcador de conclusão (sem prazo, #3433).
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, sem_confirmacao: 0 });
    // 2 tentativas contadas (a rodada com a reserva recente só adia, não conta).
    expect(v).toMatchObject({ concluido: true, tentativas: 2 });
    expect(await authAceita(normal.access)).toBe(true);
  });

  it("R6d cruzamento: a reserva vence ANTES da compensação; logout falha; o reconciliador ainda revoga a sessão nova", async () => {
    const normal = o.emitir(U.C1);
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    // O cron da F1 vence a reserva no meio (antes do cancelamento da compensação).
    o.st.antesDe = {
      path: "/rest/v1/rpc/impersonation_cancelar_reserva",
      f: () => {
        const l = o.st.linhas.at(-1)!;
        envelhecer(l);
        l.expires_at = new Date(Date.now() - 1).toISOString();
        void o.fetchFalso(`${BASE}/rest/v1/rpc/impersonation_expirar`, { method: "POST" });
      },
    };
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(lider({ data: { targetUserId: U.C1 } })).rejects.toThrow(M.negado);
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const nova = o.st.emitidos.filter((x) => x.user === U.C1).at(-1)!;
    const l = o.st.linhas.at(-1)!;
    expect(l.status).toBe("expired");
    expect(await authAceita(nova.access)).toBe(false);
    expect(await authAceita(normal.access)).toBe(true);
    expect(o.st.revogacao.get(l.id)).toMatchObject({ concluido: true });
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, revogadas: 0 });
  });

  it("R6e intenção não gravada: nenhum link, nenhuma sessão Auth, reserva cancelada, mensagem fixa", async () => {
    login(U.G1);
    o.st.falhas.registrar_intencao = true;
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.falha);
    expect(SEM_DADO.test(e.message)).toBe(false);
    expect(o.st.calls.some((c) => c.path === "/auth/v1/admin/generate_link")).toBe(false);
    expect(o.st.calls.some((c) => c.path === "/auth/v1/verify")).toBe(false);
    expect(o.st.emitidos.filter((x) => x.user === U.C1)).toEqual([]);
    expect(o.st.linhas.at(-1)).toMatchObject({ status: "failed", auth_session_id: null });
    expect(setCookies).toEqual([]);
  });

  it("R6f volta normal: depois do retorno (ended) o cron conclui a intenção sem tocar o login independente", async () => {
    const normal = o.emitir(U.C1);
    const r = await entrar(U.G1, U.C1);
    req = pedido({});
    await voltar({ data: { auditId: r.auditId } });
    expect(await authAceita(r.session.access_token)).toBe(false);
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, sem_confirmacao: 0 });
    expect(o.st.revogacao.get(r.auditId)).toMatchObject({ concluido: true });
    expect(await authAceita(normal.access)).toBe(true);
  });

  it("R6g controle chave OFF e plataforma: sem intenção, sem reconciliador", async () => {
    process.env.ENTRAR_COMO_LIDERES = "off";
    login(U.G1);
    await expect(lider({ data: { targetUserId: U.C1 } })).rejects.toThrow(M.desligado);
    expect(o.st.calls.some((c) => c.path.includes("impersonation_revogar"))).toBe(false);
    expect(o.st.revogacao.size).toBe(0);
  });
});

// ───────────── Decisão #3433 (escalonamento após #3424): PRESERVAR A RECUPERAÇÃO — varredura permanente,
// sem prazo como garantia. Concluir a intenção é só marcador; a cobertura nunca é desligada.
describe("F3 decisão #3433 — emissão Auth em trânsito e varredura permanente (fora do TOTAL=33)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("R7 emissão em trânsito durante o vencimento: cron com reserva terminal e sem sessão só põe o marcador; a sessão que chega depois é revogada assim mesmo", async () => {
    const normal = o.emitir(U.C1);
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    // Enquanto o verifyOtp "está no GoTrue" (antes de a sessão existir), a reserva vence e o cron roda.
    let noMeio: { ok: boolean; abertas: number; sem_confirmacao: number } | null = null;
    o.st.antesDe = {
      path: "/auth/v1/verify",
      f: () => {
        const l = o.st.linhas.at(-1)!;
        envelhecer(l);
        l.expires_at = new Date(Date.now() - 1).toISOString();
        void o.fetchFalso(`${BASE}/rest/v1/rpc/impersonation_expirar`, { method: "POST" });
        void cron().then((r) => (noMeio = r));
      },
    };
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect([M.negado, M.falha]).toContain(e.message);
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const l = o.st.linhas.at(-1)!;
    const v = o.st.revogacao.get(l.id)!;
    // No meio: reserva já terminal, nenhuma sessão marcada visível → só o MARCADOR de conclusão.
    expect(noMeio).toMatchObject({ ok: true, abertas: 0 });
    expect(l.status).toBe("expired");
    expect(v.concluido).toBe(true);
    // A sessão nasceu depois (commit do GoTrue em trânsito): a varredura permanente a revoga no Auth,
    // mesmo com a intenção já concluída.
    const nova = o.st.emitidos.filter((x) => x.user === U.C1).at(-1)!;
    expect(o.st.userAgents.get(nova.sid)).toBe(`entrar-como/${v.marca}`);
    await cron();
    expect(o.st.authSessions.has(nova.sid)).toBe(false);
    expect(await authAceita(nova.access)).toBe(false);
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, revogadas: 0, sem_confirmacao: 0 });
    expect(await authAceita(normal.access)).toBe(true);
  });

  it("R8 sessão marcada criada DEPOIS de a intenção ser concluída (commit atrasado do Auth): o reconciliador a revoga; login independente e outra marca intactos", async () => {
    const normal = o.emitir(U.C1);
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    o.st.antesDe = {
      path: "/rest/v1/rpc/impersonation_revogar_reconciliar",
      f: () => envelhecer(o.st.linhas.at(-1)!),
    };
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(lider({ data: { targetUserId: U.C1 } })).rejects.toThrow(M.negado);
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const l = o.st.linhas.at(-1)!;
    const v = o.st.revogacao.get(l.id)!;
    expect(v.concluido).toBe(true);
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, revogadas: 0 });
    const antes = v.tentativas;
    // Uma sessão com a marca aparece agora (concluída há tempo): o cron a revoga.
    const tardia = sessaoTardia(l.id);
    expect(await authAceita(tardia.access)).toBe(true);
    // Controles: mesma marca em OUTRO usuário e marca de outra intenção concluída não são tocadas.
    const outra = o.emitir(U.C2, `entrar-como/${v.marca}`);
    expect(await cron()).toMatchObject({ ok: true, abertas: 0, revogadas: 1, sem_confirmacao: 0 });
    expect(await authAceita(tardia.access)).toBe(false);
    expect(o.st.authSessions.has(tardia.sid)).toBe(false);
    // Chamada imediata (com a sessão) também cobre a intenção concluída.
    const tardia2 = sessaoTardia(l.id);
    const r = await o.fetchFalso(`${BASE}/rest/v1/rpc/impersonation_revogar_reconciliar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ _sessao: l.id }),
    });
    expect(await r.json()).toMatchObject({ ok: true, revogadas: 1 });
    expect(await authAceita(tardia2.access)).toBe(false);
    // Concluir é só marcador: continua concluída, tentativas somam, nada mais é tocado.
    expect(v).toMatchObject({ concluido: true, tentativas: antes + 2 });
    expect(await authAceita(normal.access)).toBe(true);
    expect(o.st.authSessions.has(outra.sid)).toBe(true);
  });

  it("R7b emissão lenta (generateLink termina mais de 60 s depois do registro): aborta SEM verifyOtp, nada entregue, nenhuma sessão Auth", async () => {
    login(U.G1);
    let agora = Date.now();
    const real = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    o.st.antesDe = {
      path: "/auth/v1/admin/generate_link",
      f: () => {
        agora = real() + 61_000;
      },
    };
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.falha);
    expect(o.st.calls.some((c) => c.path === "/auth/v1/verify")).toBe(false);
    expect(o.st.emitidos.filter((x) => x.user === U.C1)).toEqual([]);
    expect(setCookies).toEqual([]);
    const l = o.st.linhas.at(-1)!;
    expect(l).toMatchObject({ status: "failed", auth_session_id: null });
    // A intenção existe (rastro permanente): se o token "vazado" virar sessão algum dia, a varredura revoga.
    expect(o.st.revogacao.has(l.id)).toBe(true);
    const tardia = sessaoTardia(l.id);
    expect(await cron()).toMatchObject({ revogadas: 1 });
    expect(await authAceita(tardia.access)).toBe(false);
  });

  it("R7c controle: emissão rápida (até 60 s) segue o fluxo normal e entrega a sessão", async () => {
    login(U.G1);
    let agora = Date.now();
    const real = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    o.st.antesDe = {
      path: "/auth/v1/admin/generate_link",
      f: () => {
        agora = real() + 59_000;
      },
    };
    const r = (await lider({ data: { targetUserId: U.C1 } })) as Entrada;
    expect(typeof r.session.access_token).toBe("string");
    expect(o.st.calls.some((c) => c.path === "/auth/v1/verify")).toBe(true);
  });
});
