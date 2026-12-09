// Regressões da revisão 2 do PR #557 (FORA do TOTAL=33 da rota). Mesmo molde da rota real:
// Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. Handlers, validadores, middleware de auth e
// supabase-js REAIS; só a rede (fetch) é simulada pelo oráculo com estado (user-impersonation.oraculo.ts),
// cujas respostas dependem dos argumentos enviados. IDs, nomes e e-mails sintéticos.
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

describe("F3 revisão 2 — regressões (fora do TOTAL=33)", () => {
  it("R1 entradas sobrepostas no mesmo navegador: cada uma com a sua prova; voltar encerra só a pedida, em qualquer ordem, inclusive depois de vencer", async () => {
    const a = await entrar(U.G1, U.C1);
    const b = await entrar(U.TL1, U.C2);
    const ca = route.cookieRetorno(a.auditId);
    const cb = route.cookieRetorno(b.auditId);
    expect(ca).not.toBe(cb);
    expect(cookies.has(ca) && cookies.has(cb)).toBe(true);
    const provaA = cookies.get(ca);
    // Volta da 2ª primeiro (ordem inversa à da entrada): só B termina; a prova de A segue intacta.
    req = pedido({});
    const vb = (await voltar({ data: { auditId: b.auditId } })) as { tokenHash: string };
    expect(vb.tokenHash).toMatch(new RegExp(`^hash-${U.TL1}-`));
    expect(o.st.linhas.find((x) => x.id === b.auditId)!.status).toBe("ended");
    expect(o.st.linhas.find((x) => x.id === a.auditId)!.status).toBe("active");
    expect(cookies.get(ca)).toBe(provaA);
    expect(o.st.retorno.get(a.auditId)!.consumido).toBe(false);
    // Pedir a volta de A com só a prova de B (já consumida) não acha prova e não toca em A.
    cookies.delete(ca);
    await expect(voltar({ data: { auditId: a.auditId } })).rejects.toThrow(M.voltar);
    expect(o.st.retorno.get(a.auditId)!.consumido).toBe(false);
    cookies.set(ca, provaA!);
    // Cookie de B reapresentado com o id de A: recusado (prova é da entrada, não do navegador).
    cookies.set(cb, provaA!);
    await expect(voltar({ data: { auditId: b.auditId } })).rejects.toThrow(M.voltar);
    expect(o.st.retorno.get(a.auditId)!.consumido).toBe(false);
    // A vence (30 min) e ainda volta sem senha, para o PRÓPRIO ator.
    const la = o.st.linhas.find((x) => x.id === a.auditId)!;
    la.expires_at = new Date(Date.now() - 1).toISOString();
    o.st.calls = [];
    const va = (await voltar({ data: { auditId: a.auditId } })) as { tokenHash: string };
    expect(va.tokenHash).toMatch(new RegExp(`^hash-${U.G1}-`));
    expect(la.status).toBe("expired");
    expect(o.st.retorno.get(a.auditId)!.consumido).toBe(true);
    expect(cookies.has(ca)).toBe(false);
  });

  it("R1b mesmo líder não abre 2ª entrada sobreposta: recusa antes do link e não toca na prova da 1ª", async () => {
    o.st.pode.add(`${U.G1}>${U.C2}`);
    const a = await entrar(U.G1, U.C1);
    const provaA = cookies.get(route.cookieRetorno(a.auditId));
    login(U.G1);
    o.st.calls = [];
    await expect(lider({ data: { targetUserId: U.C2 } })).rejects.toThrow(M.emSessao);
    expect(o.st.calls.some((c) => c.path === "/auth/v1/admin/generate_link")).toBe(false);
    expect(setCookies).toEqual([]);
    expect(cookies.get(route.cookieRetorno(a.auditId))).toBe(provaA);
  });

  const falhas: {
    nome: string;
    prep: () => void;
    linha: string;
    sessaoAuthViva: boolean;
    msg: string;
  }[] = [
    {
      nome: "emissão do link falha",
      prep: () => (o.st.falhas.generate_link = true),
      linha: "failed",
      sessaoAuthViva: false,
      msg: M.falha,
    },
    {
      nome: "consumo do OTP falha",
      prep: () => (o.st.falhas.verify = true),
      linha: "failed",
      sessaoAuthViva: false,
      msg: M.falha,
    },
    {
      nome: "bind recusado (líder perdeu a equipe entre as etapas)",
      prep: () => (o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`),
      linha: "failed",
      sessaoAuthViva: false,
      msg: M.negado,
    },
    {
      nome: "bind gravado e confirmação perdida",
      prep: () => (o.st.falhas.vincular_resposta_perdida = true),
      linha: "ended",
      sessaoAuthViva: false,
      msg: M.falha,
    },
  ];
  for (const f of falhas) {
    it(`R2 compensação: ${f.nome} → linha ${f.linha}, sessão nova revogada, login normal preservado, sem tokens/cookie`, async () => {
      const normal = o.emitir(U.C1); // login independente do corretor, aberto antes
      login(U.G1);
      f.prep();
      const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const e = await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x);
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toBe(f.msg);
      const l = o.st.linhas.at(-1)!;
      expect(l).toMatchObject({ actor_user_id: U.G1, target_user_id: U.C1, status: f.linha });
      for (const em of o.st.emitidos.filter((x) => x.user === U.C1))
        expect(o.st.authSessions.has(em.sid)).toBe(f.sessaoAuthViva);
      expect(o.st.authSessions.get(normal.sid)).toBe(U.C1);
      expect(setCookies).toEqual([]);
      expect(erro).not.toHaveBeenCalled(); // compensação confirmada: nada a registrar
      erro.mockRestore();
      // O alvo fica livre para nova tentativa logo em seguida.
      o.st.falhas = {};
      o.st.revogarEntreEtapas = null;
      o.st.pode.add(`${U.G1}>${U.C1}`);
      await expect(lider({ data: { targetUserId: U.C1 } })).resolves.toMatchObject({});
    });
  }

  it("R2b revogação, estacionamento do sid e cancelamento indisponíveis: resposta fixa, nada entregue, só código fixo no log; vencimento fecha a reserva", async () => {
    // Revisão 3: com o logout falhando, o caminho normal é estacionar o sid (R5 do revisao3.test.ts).
    // Aqui TUDO falha, inclusive o estacionamento — o pior caso continua sem entrega e com log fixo.
    login(U.G1);
    o.st.revogarEntreEtapas = `${U.G1}>${U.C1}`;
    o.st.falhas.logout = true;
    o.st.falhas.estacionar = true;
    o.st.falhas.cancelar = true;
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = (await lider({ data: { targetUserId: U.C1 } }).catch((x: Error) => x)) as Error;
    expect(e.message).toBe(M.negado);
    expect(SEM_DADO.test(e.message)).toBe(false);
    expect(erro.mock.calls).toEqual([["[entrar-como] compensacao_nao_confirmada"]]);
    erro.mockRestore();
    expect(o.st.calls.filter((c) => c.path === "/auth/v1/logout")).toHaveLength(2);
    expect(setCookies).toEqual([]);
    const l = o.st.linhas.at(-1)!;
    expect(l).toMatchObject({ status: "pending", auth_session_id: null });
    // Recuperação: o vencimento do servidor fecha a reserva órfã na 1ª chamada após o prazo.
    l.expires_at = new Date(Date.now() - 1).toISOString();
    o.st.falhas = {};
    login(U.G1);
    await lider({ data: { targetUserId: U.CI } }).catch(() => undefined);
    expect(l.status).toBe("expired");
  });

  it("R3 excluirVenda com sessão de entrar como ENCERRADA: recusa antes do Storage; arquivo e venda preservados", async () => {
    const r = await entrar(U.G1, U.C1);
    const v = venda(U.C1);
    comToken(r.session.access_token);
    await end({ data: { auditId: r.auditId } }); // encerrada; o JWT ainda passa até o exp
    o.st.calls = [];
    await expect(excluir({ data: { saleId: v.id } })).rejects.toThrow(MSG_SESSAO_ENCERRADA);
    expect(storage()).toEqual([]);
    expect(o.st.arquivos.has(v.caminho)).toBe(true);
    expect(o.st.vendas.has(v.id)).toBe(true);
  });

  it("R3b excluirVenda na FRONTEIRA do prazo (menos de 1 min): recusa antes do Storage; nada muda", async () => {
    const r = await entrar(U.G1, U.C1);
    const v = venda(U.C1);
    o.st.linhas.find((x) => x.id === r.auditId)!.expires_at = new Date(
      Date.now() + 30_000,
    ).toISOString();
    comToken(r.session.access_token);
    o.st.calls = [];
    await expect(excluir({ data: { saleId: v.id } })).rejects.toThrow(MSG_SESSAO_ENCERRADA);
    expect(storage()).toEqual([]);
    expect(o.st.arquivos.has(v.caminho)).toBe(true);
    expect(o.st.vendas.has(v.id)).toBe(true);
  });

  it("R3c controle: dentro do entrar como vigente o líder exclui normalmente (arquivo e venda saem)", async () => {
    const r = await entrar(U.G1, U.C1);
    const v = venda(U.C1);
    comToken(r.session.access_token);
    await expect(excluir({ data: { saleId: v.id } })).resolves.toEqual({ arquivosRemovidos: 1 });
    expect(o.st.arquivos.has(v.caminho)).toBe(false);
    expect(o.st.vendas.has(v.id)).toBe(false);
  });

  for (const chave of ["on", "off"]) {
    it(`R3d controle: corretor na própria conta (chave ${chave}) exclui normalmente, sem consulta extra com a chave desligada`, async () => {
      process.env.ENTRAR_COMO_LIDERES = chave;
      const v = venda(U.C1);
      login(U.C1);
      await expect(excluir({ data: { saleId: v.id } })).resolves.toEqual({ arquivosRemovidos: 1 });
      expect(o.st.arquivos.has(v.caminho)).toBe(false);
      expect(o.st.vendas.has(v.id)).toBe(false);
      const leu = o.st.calls.some((c) => c.path === "/rest/v1/operational_impersonation_sessions");
      expect(leu).toBe(chave === "on");
    });
  }
});
