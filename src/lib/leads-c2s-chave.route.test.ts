/**
 * t_15752e22 (F4a): chave do C2S por imobiliária. ROTA REAL /api/leads/c2s/$token (modelo-rota-real do kit):
 *  - handler POST do arquivo real, receberLeadC2s real e supabase-js REAL; só o `fetch` é falso e registra cada chamada
 *    (banco PostgREST e API do C2S). Nenhuma chamada real ao C2S. Chaves SINTÉTICAS obviamente falsas.
 *  - Escolha da chave: própria → usa; servidor (Única) → usa a global; nenhuma → NÃO busca (400, como hoje).
 *  - Org B nunca usa a chave da A nem a global. Server functions: subscribe 1x por ação com o mesmo hook_url,
 *    erro do C2S sem vazar segredo (varredura de logs, erros e respostas).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://exemplo-teste.supabase.co";
const C2S = "https://api.contact2sale.com/integration";
type Chamada = { url: string; auth: string | null; corpo: unknown };
let chamadas: Chamada[] = [];
let escolha: unknown = { fonte: "nenhuma" };
let respostaGet: () => { status: number; body: unknown } = () => ({ status: 200, body: {} });
let respostaSub: (acao: string) => number = () => 200;

const LEAD_COMPLETO = {
  data: {
    id: "c2s-1",
    attributes: {
      created_at: "2026-12-16T10:00:00-03:00",
      customer: { name: "Cliente Ficticio", phone: "5515999990123", email: "c@example.com" },
    },
  },
};
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const h = new Headers(init?.headers);
  const corpoTxt = init?.body ? String(init.body) : null;
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.startsWith(C2S)) {
    const corpo = corpoTxt ? JSON.parse(corpoTxt) : null;
    chamadas.push({ url, auth: h.get("authorization"), corpo });
    if (url.endsWith("/api/subscribe"))
      return json(respostaSub((corpo as { hook_action: string }).hook_action), { success: true });
    const r = respostaGet();
    return json(r.status, r.body);
  }
  if (!url.startsWith(URL_SB)) throw new Error(`rede fora do teste: ${url}`);
  const caminho = url.slice(URL_SB.length);
  chamadas.push({ url: caminho, auth: null, corpo: corpoTxt ? JSON.parse(corpoTxt) : null });
  if (caminho.startsWith("/rest/v1/rpc/lead_c2s_chave_obter")) return json(200, escolha);
  if (caminho.startsWith("/rest/v1/rpc/lead_c2s_receber")) return json(200, { r: "ok" });
  return json(404, {});
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

const ENV_ANTES = { ...process.env };
process.env.SUPABASE_URL = URL_SB;
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_teste_ficticio";
delete process.env.LEADS_IA_ENVIO_REAL;
afterAll(() => {
  process.env = ENV_ANTES;
});

const { Route } = await import("@/routes/api/leads/c2s.$token");
const { gerarLinkEAssinarC2s, gravarChaveC2s, removerChaveC2s, assinarAcao } =
  await import("@/lib/leads-c2s-chave.server");
type Handler = (ctx: { request: Request; params: { token: string } }) => Promise<Response>;
const handlers = (Route.options as unknown as { server: { handlers: Record<string, Handler> } })
  .server.handlers;

const TOKEN_A = "A".repeat(43);
const TOKEN_B = "B".repeat(43);
const CHAVE_A = "CHAVE-FALSA-SINTETICA-ORG-A-0001";
const CHAVE_B = "CHAVE-FALSA-SINTETICA-ORG-B-0001";
const CHAVE_GLOBAL = "CHAVE-FALSA-GLOBAL-DO-SERVIDOR-01";
const SO_ID = { data: { id: "c2s-1" } };
const post = (token: string) =>
  handlers.POST({
    request: new Request(`https://app/api/leads/c2s/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(SO_ID),
    }),
    params: { token },
  });
const getsC2s = () => chamadas.filter((c) => c.url.startsWith(`${C2S}/leads/`));

let logs: string[] = [];
beforeEach(() => {
  chamadas = [];
  logs = [];
  escolha = { fonte: "nenhuma" };
  respostaGet = () => ({ status: 200, body: LEAD_COMPLETO });
  respostaSub = () => 200;
  process.env.C2S_API_TOKEN = CHAVE_GLOBAL;
  for (const m of ["log", "error", "warn", "info"] as const)
    vi.spyOn(console, m).mockImplementation(
      (...a: unknown[]) => void logs.push(a.map(String).join(" ")),
    );
});

describe("GET /leads/:id — escolha da chave pela imobiliária dona do token", () => {
  it("chave própria da org A → busca com a chave da A (nunca a global)", async () => {
    escolha = { fonte: "propria", chave: CHAVE_A };
    const res = await post(TOKEN_A);
    expect(res.status).toBe(200);
    const g = getsC2s();
    expect(g).toHaveLength(1);
    expect(g[0].auth).toBe(`Bearer ${CHAVE_A}`);
    expect(g[0].url).toBe(`${C2S}/leads/c2s-1`);
  });
  it("org B com chave própria usa a da B; lead só da B jamais é buscado com a chave da A", async () => {
    escolha = { fonte: "propria", chave: CHAVE_B };
    await post(TOKEN_B);
    expect(getsC2s().map((c) => c.auth)).toEqual([`Bearer ${CHAVE_B}`]);
    expect(JSON.stringify(chamadas)).not.toContain(CHAVE_A);
  });
  it("o token da URL é o que escolhe: a RPC recebe o token da requisição", async () => {
    escolha = { fonte: "propria", chave: CHAVE_B };
    await post(TOKEN_B);
    const obter = chamadas.filter((c) => c.url.startsWith("/rest/v1/rpc/lead_c2s_chave_obter"));
    expect(obter).toHaveLength(1);
    expect((obter[0].corpo as { _token: string })._token).toBe(TOKEN_B);
  });
  it("org com a marca do servidor e sem chave própria (Única) → usa a global, como hoje", async () => {
    escolha = { fonte: "servidor" };
    const res = await post(TOKEN_A);
    expect(res.status).toBe(200);
    expect(getsC2s().map((c) => c.auth)).toEqual([`Bearer ${CHAVE_GLOBAL}`]);
  });
  it("org sem chave própria e sem a marca → NÃO busca; responde 400 invalido, mesmo com a global configurada", async () => {
    escolha = { fonte: "nenhuma" };
    const res = await post(TOKEN_B);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ r: "invalido" });
    expect(getsC2s()).toHaveLength(0);
    expect(chamadas.some((c) => c.url.startsWith("/rest/v1/rpc/lead_c2s_receber"))).toBe(false);
  });
  it("fonte servidor mas sem C2S_API_TOKEN no servidor → não busca (400)", async () => {
    delete process.env.C2S_API_TOKEN;
    escolha = { fonte: "servidor" };
    expect((await post(TOKEN_A)).status).toBe(400);
    expect(getsC2s()).toHaveLength(0);
  });
  it("erro ao consultar o banco pela chave → não busca com chave nenhuma (400)", async () => {
    escolha = null;
    expect((await post(TOKEN_A)).status).toBe(400);
    expect(getsC2s()).toHaveLength(0);
  });
  it("C2S devolve 401 com a chave própria → 503 (reenvio), sem vazar a chave", async () => {
    escolha = { fonte: "propria", chave: CHAVE_A };
    respostaGet = () => ({ status: 401, body: { error: "x" } });
    const res = await post(TOKEN_A);
    expect(res.status).toBe(503);
    expect(JSON.stringify([logs, await res.text()])).not.toContain(CHAVE_A);
  });
  it("lead que já vem completo no corpo não gasta chamada ao C2S", async () => {
    escolha = { fonte: "propria", chave: CHAVE_A };
    const res = await handlers.POST({
      request: new Request("https://app/x", {
        method: "POST",
        body: JSON.stringify(LEAD_COMPLETO),
      }),
      params: { token: TOKEN_A },
    });
    expect(res.status).toBe(200);
    expect(getsC2s()).toHaveLength(0);
  });
  it("logs da rota não contêm nenhuma chave", async () => {
    escolha = { fonte: "propria", chave: CHAVE_A };
    await post(TOKEN_A);
    expect(logs.join("\n")).not.toContain("CHAVE-FALSA");
  });
});

// ---------------------------------------------------------------- server functions (dependências injetadas)
type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { code: string } | null }>;
function montar(opts: { admin?: boolean; status?: unknown; chave?: string | null } = {}) {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const usuario = {
    rpc: async (fn: string) =>
      fn === "lead_c2s_chave_autorizar" && opts.admin !== false
        ? { data: "org-a", error: null }
        : { data: null, error: { code: "42501" } },
  };
  const admin = {
    rpc: (async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "lead_c2s_chave_status")
        return { data: opts.status ?? { configurada: true, link_ativo: false }, error: null };
      if (fn === "lead_c2s_chave_da_org")
        return { data: opts.chave === undefined ? CHAVE_A : opts.chave, error: null };
      if (fn === "lead_c2s_chave_remover") return { data: true, error: null };
      return { data: null, error: null };
    }) as Rpc,
  };
  return {
    rpcs,
    deps: {
      usuario,
      admin,
      userId: "u1",
      fetchFn: fetchFalso as unknown as typeof fetch,
      origem: "https://app.exemplo.test/",
      requestId: "req-1",
    },
  };
}
const subs = () => chamadas.filter((c) => c.url === `${C2S}/api/subscribe`);

describe("gerar link e assinar eventos", () => {
  it("assina 1x por ação, com a chave da org e o MESMO hook_url do link devolvido", async () => {
    const { deps, rpcs } = montar();
    const r = await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false });
    const s = subs();
    expect(s.map((c) => (c.corpo as { hook_action: string }).hook_action)).toEqual([
      "on_create_lead",
      "on_update_lead",
      "on_close_lead",
    ]);
    expect(new Set(s.map((c) => (c.corpo as { hook_url: string }).hook_url))).toEqual(
      new Set([r.link]),
    );
    expect(s.every((c) => c.auth === `Bearer ${CHAVE_A}`)).toBe(true);
    expect(r.link).toMatch(/^https:\/\/app\.exemplo\.test\/api\/leads\/c2s\/[A-Za-z0-9_-]{43}$/);
    expect(r.assinadas).toHaveLength(3);
    expect(r.faltaram).toEqual([]);
    const def = rpcs.find((x) => x.fn === "lead_c2s_token_definir")!;
    expect(def.args._hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rpcs)).not.toContain(r.link.split("/").pop()!); // o banco só recebe o hash
    expect(JSON.stringify(rpcs)).not.toContain(CHAVE_A.slice(0, 20) + "x"); // sanidade
  });
  it("sem acompanhar → só on_create_lead", async () => {
    const { deps } = montar();
    await gerarLinkEAssinarC2s(deps, { acompanhar: false, confirmarRotacao: false });
    expect(subs().map((c) => (c.corpo as { hook_action: string }).hook_action)).toEqual([
      "on_create_lead",
    ]);
  });
  it("link ativo sem confirmar a rotação → recusa e não chama o C2S", async () => {
    const { deps } = montar({ status: { configurada: true, link_ativo: true } });
    await expect(
      gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false }),
    ).rejects.toMatchObject({ codigo: "confirmar_rotacao" });
    expect(subs()).toHaveLength(0);
  });
  it("link ativo com confirmação → rotaciona e assina", async () => {
    const { deps } = montar({ status: { configurada: true, link_ativo: true } });
    const r = await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: true });
    expect(r.assinadas).toHaveLength(3);
  });
  it("sem chave cadastrada → erro em português, C2S não é chamado", async () => {
    const { deps } = montar({ status: { configurada: false, link_ativo: false } });
    await expect(
      gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false }),
    ).rejects.toMatchObject({ codigo: "sem_chave" });
    expect(subs()).toHaveLength(0);
  });
  it("quem não é admin → sem_permissao, nada é chamado", async () => {
    const { deps, rpcs } = montar({ admin: false });
    await expect(
      gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: true }),
    ).rejects.toMatchObject({ codigo: "sem_permissao" });
    await expect(gravarChaveC2s(deps, CHAVE_A)).rejects.toMatchObject({ codigo: "sem_permissao" });
    await expect(removerChaveC2s(deps)).rejects.toMatchObject({ codigo: "sem_permissao" });
    expect(subs()).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });
  it("C2S recusa a chave (403) → chave_invalida, link NÃO é gravado, sem vazar a chave", async () => {
    respostaSub = () => 403;
    const { deps, rpcs } = montar();
    const e = await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false }).catch(
      (x) => x,
    );
    expect(e.codigo).toBe("chave_invalida");
    expect(String(e.message)).not.toContain(CHAVE_A);
    expect(subs()).toHaveLength(1);
    expect(rpcs.some((x) => x.fn === "lead_c2s_token_definir")).toBe(false);
    const reg = rpcs.find((x) => x.fn === "lead_c2s_assinatura_registrar")!;
    expect(reg.args._resultado).toBe("chave_invalida");
    expect(JSON.stringify([logs, rpcs, e.message])).not.toContain(CHAVE_A);
  });
  it("C2S fora do ar na 1ª chamada → c2s_falhou e nada gravado pela metade", async () => {
    respostaSub = () => 500;
    const { deps, rpcs } = montar();
    await expect(
      gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false }),
    ).rejects.toMatchObject({ codigo: "c2s_falhou" });
    expect(rpcs.some((x) => x.fn === "lead_c2s_token_definir")).toBe(false);
  });
  it("timeout/erro de rede → c2s_falhou, sem vazar", async () => {
    const { deps } = montar();
    deps.fetchFn = (async () => {
      throw new Error(`falha ${CHAVE_A}`);
    }) as unknown as typeof fetch;
    const e = await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false }).catch(
      (x) => x,
    );
    expect(e.codigo).toBe("c2s_falhou");
    expect(String(e.message)).not.toContain(CHAVE_A);
    expect(logs.join("\n")).not.toContain(CHAVE_A);
  });
  it("falha só na 2ª ação → parcial: grava o hash (o C2S já aponta para o link novo) e informa o que faltou", async () => {
    respostaSub = (a) => (a === "on_update_lead" ? 500 : 200);
    const { deps, rpcs } = montar();
    const r = await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false });
    expect(r.assinadas).toEqual(["on_create_lead"]);
    expect(r.faltaram).toEqual(["on_update_lead", "on_close_lead"]);
    expect(rpcs.some((x) => x.fn === "lead_c2s_token_definir")).toBe(true);
    expect(rpcs.find((x) => x.fn === "lead_c2s_assinatura_registrar")!.args._resultado).toBe(
      "parcial",
    );
  });
  it("log estruturado: operação, requisição, org, resultado e duração; sem chave nem link", async () => {
    const { deps } = montar();
    const r = await gerarLinkEAssinarC2s(deps, { acompanhar: true, confirmarRotacao: false });
    const l = logs.find((x) => x.includes("leads_c2s_chave"))!;
    expect(JSON.parse(l)).toMatchObject({
      operacao: "gerar_link_e_assinar",
      req: "req-1",
      org: "org-a",
      resultado: "ok",
    });
    expect(l).toContain('"ms"');
    expect(logs.join("\n")).not.toContain(CHAVE_A);
    expect(logs.join("\n")).not.toContain(r.link);
  });
  it("assinarAcao: 401 e 403 viram chave_invalida; 4xx/5xx viram falhou", async () => {
    const f = (s: number) =>
      (async () => new Response("{}", { status: s })) as unknown as typeof fetch;
    expect(await assinarAcao(f(401), CHAVE_A, "on_create_lead", "https://x")).toBe(
      "chave_invalida",
    );
    expect(await assinarAcao(f(403), CHAVE_A, "on_create_lead", "https://x")).toBe(
      "chave_invalida",
    );
    expect(await assinarAcao(f(422), CHAVE_A, "on_create_lead", "https://x")).toBe("falhou");
    expect(await assinarAcao(f(200), CHAVE_A, "on_create_lead", "https://x")).toBe("ok");
  });
});

describe("gravar e remover a chave (server function)", () => {
  it("admin grava: valor vai só ao banco (service_role) e não aparece em log nem retorno", async () => {
    const { deps, rpcs } = montar();
    const r = await gravarChaveC2s(deps, `  ${CHAVE_A}  `);
    expect(r).toEqual({ ok: true });
    expect(rpcs[0]).toMatchObject({
      fn: "lead_c2s_chave_gravar",
      args: { _org: "org-a", _actor: "u1", _valor: CHAVE_A },
    });
    expect(logs.join("\n")).not.toContain(CHAVE_A);
  });
  it("valor curto ou com espaço é recusado sem chamar o banco", async () => {
    const { deps, rpcs } = montar();
    await expect(gravarChaveC2s(deps, "curta")).rejects.toMatchObject({ codigo: "valor_invalido" });
    await expect(gravarChaveC2s(deps, "com espaco no meio da chave 12345")).rejects.toMatchObject({
      codigo: "valor_invalido",
    });
    expect(rpcs).toHaveLength(0);
  });
  it("erro do banco ao gravar → mensagem genérica sem o valor", async () => {
    const { deps } = montar();
    deps.admin.rpc = (async () => ({
      data: null,
      error: { code: "XX000", message: CHAVE_A },
    })) as Rpc;
    const e = await gravarChaveC2s(deps, CHAVE_A).catch((x) => x);
    expect(e.codigo).toBe("erro");
    expect(String(e.message)).not.toContain(CHAVE_A);
    expect(logs.join("\n")).not.toContain(CHAVE_A);
  });
  it("admin remove pelo ator validado", async () => {
    const { deps, rpcs } = montar();
    expect(await removerChaveC2s(deps)).toEqual({ removida: true });
    expect(rpcs[0]).toMatchObject({
      fn: "lead_c2s_chave_remover",
      args: { _org: "org-a", _actor: "u1" },
    });
  });
});
