// Regressões da revisão 3 do PR #557 (FORA do TOTAL=33 da rota). Mesmo molde da rota real:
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

const excluir = (await import("@/lib/excluir-venda.functions")).excluirVenda as Fn;
const { MSG_SESSAO_ENCERRADA } = await import("@/lib/impersonation-guard");
const SEM_DADO = /eyJ|refresh-|hash-|@example|sintética interna|detalhe interno/;

function venda(dono: string) {
  const id = `b0000000-0000-4000-8000-${String(o.st.vendas.size + 1).padStart(12, "0")}`;
  const caminho = `${ORG_A}/${id}/contrato.pdf`;
  o.st.vendas.set(id, { id, corretor_id: dono, status: "rascunho", organization_id: ORG_A });
  o.st.docs.set(id, [caminho]);
  o.st.arquivos.add(caminho);
  return { id, caminho };
}
const storage = () => o.st.calls.filter((c) => c.path.startsWith("/storage/"));

// ───────────── Revisão 3 (comentário #3410): FORA do TOTAL=33. Itens 1 e 2 da decisão do MAX Principal.
describe("F3 revisão 3 — regressões (fora do TOTAL=33)", () => {
  afterEach(() => vi.restoreAllMocks());
  // Item 1: o direito do líder deixa de valer DURANTE a exclusão (depois da guarda, antes da escrita).
  const mudancas: { nome: string; aplicar: (auditId: string) => void }[] = [
    { nome: "líder perde a equipe", aplicar: () => o.st.pode.delete(`${U.G1}>${U.C1}`) },
    {
      nome: "sessão encerrada em paralelo",
      aplicar: (id) =>
        Object.assign(
          o.st.linhas.find((x) => x.id === id)!,
          {
            status: "ended",
            ended_at: new Date().toISOString(),
          },
        ),
    },
    {
      nome: "prazo vence no meio",
      aplicar: (id) =>
        (o.st.linhas.find((x) => x.id === id)!.expires_at = new Date(Date.now() - 1).toISOString()),
    },
  ];
  for (const m of mudancas) {
    it(`R4 excluirVenda — ${m.nome} entre a guarda e a escrita: banco recusa, arquivo E venda preservados, Storage intocado`, async () => {
      const r = await entrar(U.G1, U.C1);
      const v = venda(U.C1);
      comToken(r.session.access_token);
      // A guarda passa (sessão vigente); o estado muda na 1ª chamada seguinte (leitura da venda).
      o.st.antesDe = { path: "/rest/v1/sales", f: () => m.aplicar(r.auditId) };
      o.st.calls = [];
      const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const e = (await excluir({ data: { saleId: v.id } }).catch((x: Error) => x)) as Error;
      erro.mockRestore();
      expect(e).toBeInstanceOf(Error);
      expect(SEM_DADO.test(e.message)).toBe(false);
      expect(o.st.arquivos.has(v.caminho)).toBe(true);
      expect(o.st.vendas.has(v.id)).toBe(true);
      expect(storage().filter((c) => c.method === "DELETE")).toEqual([]);
    });
  }

  it("R4b controle: entrar como vigente exclui venda e arquivo (venda primeiro, depois Storage)", async () => {
    const r = await entrar(U.G1, U.C1);
    const v = venda(U.C1);
    comToken(r.session.access_token);
    o.st.calls = [];
    await expect(excluir({ data: { saleId: v.id } })).resolves.toEqual({ arquivosRemovidos: 1 });
    expect(o.st.vendas.has(v.id)).toBe(false);
    expect(o.st.arquivos.has(v.caminho)).toBe(false);
    const ordem = o.st.calls
      .filter(
        (c) =>
          (c.path === "/rest/v1/sales" && c.method === "DELETE") || c.path.startsWith("/storage/"),
      )
      .map((c) => (c.path === "/rest/v1/sales" ? "venda" : "storage"));
    expect(ordem[0]).toBe("venda");
  });

  it("R4c Storage falha depois da venda excluída (entrar como): mensagem fixa, sem dado interno", async () => {
    const r = await entrar(U.G1, U.C1);
    const v = venda(U.C1);
    comToken(r.session.access_token);
    o.st.falhas.storage_remove = true;
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await excluir({ data: { saleId: v.id } }).catch((x: Error) => x)) as Error;
    erro.mockRestore();
    expect(e.message).toMatch(/venda foi excluída/);
    expect(SEM_DADO.test(e.message)).toBe(false);
    expect(o.st.vendas.has(v.id)).toBe(false);
  });

  for (const chave of ["on", "off"]) {
    it(`R4d controle: conta normal (chave ${chave}) mantém a ordem anterior (Storage antes da venda)`, async () => {
      process.env.ENTRAR_COMO_LIDERES = chave;
      const v = venda(U.C1);
      login(U.C1);
      o.st.calls = [];
      await expect(excluir({ data: { saleId: v.id } })).resolves.toEqual({ arquivosRemovidos: 1 });
      const primeiro = o.st.calls.find(
        (c) =>
          (c.path === "/rest/v1/sales" && c.method === "DELETE") ||
          c.path.startsWith("/storage/v1/object/sale-documents"),
      );
      expect(primeiro?.path).toBe("/storage/v1/object/sale-documents");
    });
  }

  // Item 2 (revisão 4, #3417): bind NÃO persistiu e o logout falhou nas 2 tentativas. Sem "estacionar":
  // a intenção durável (gravada antes da sessão Auth) e o reconciliador revogam; ver revisao4.test.ts.
  it("R5 logout indisponível e bind recusado: reserva failed e a sessão Auth NOVA revogada pelo reconciliador (intenção prévia); login normal do corretor fica", async () => {
    const normal = o.emitir(U.C1);
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.negado);
    // Reserva já 'failed': a reconciliação imediata revoga e confirma no Auth; nada pendente no log.
    expect(erro).not.toHaveBeenCalled();
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const nova = o.st.emitidos.filter((x) => x.user === U.C1).at(-1)!;
    const l = o.st.linhas.at(-1)!;
    expect(l).toMatchObject({ status: "failed", auth_session_id: null });
    expect(o.st.authSessions.has(nova.sid)).toBe(false);
    // Revogada e conferida no Auth; a intenção só conclui depois da janela do OTP (#3424).
    expect(o.st.revogacao.get(l.id)).toMatchObject({ concluido: false });
    o.st.revogacao.get(l.id)!.otpVence = Date.now() - 3 * 60_000;
    // O token da sessão revogada não age: o middleware real recusa (GoTrue: session_not_found).
    const v = venda(U.C1);
    comToken(nova.access);
    o.st.falhas = {};
    await expect(excluir({ data: { saleId: v.id } })).rejects.toThrow();
    expect(o.st.arquivos.has(v.caminho) && o.st.vendas.has(v.id)).toBe(true);
    // Login independente do corretor preservado; janela do OTP passada, o cron conclui sem revogar mais nada.
    const rc = await o.fetchFalso(`${BASE}/rest/v1/rpc/impersonation_revogar_reconciliar`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(await rc.json()).toMatchObject({ ok: true, revogadas: 0, abertas: 0 });
    expect(o.st.revogacao.get(l.id)).toMatchObject({ concluido: true });
    expect(o.st.authSessions.get(normal.sid)).toBe(U.C1);
  });

  it("R5b logout E reconciliação imediata indisponíveis: nada entregue, intenção segue aberta para o cron, código fixo no log", async () => {
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    o.st.falhas.reconciliar = true;
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.negado);
    expect(erro.mock.calls).toEqual([["[entrar-como] compensacao_pendente_reconciliador"]]);
    erro.mockRestore();
    expect(setCookies).toEqual([]);
    const l = o.st.linhas.at(-1)!;
    expect(o.st.revogacao.get(l.id)).toMatchObject({ concluido: false });
  });

  it("R5c controle: logout funciona → sessão nova revogada, reserva failed, sem pendência no reconciliador", async () => {
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(lider({ data: { targetUserId: U.C1 } })).rejects.toThrow(M.negado);
    expect(erro).not.toHaveBeenCalled();
    erro.mockRestore();
    const nova = o.st.emitidos.filter((x) => x.user === U.C1).at(-1)!;
    expect(o.st.authSessions.has(nova.sid)).toBe(false);
    expect(o.st.linhas.at(-1)).toMatchObject({ status: "failed", auth_session_id: null });
  });
});
