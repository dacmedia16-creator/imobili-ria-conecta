/**
 * Contrato do corretor v2 — F4 (spec t_3fcef02a §6, §7 e §10 F4): prévia da planilha, SEM GRAVAR.
 * Molde do kit (modelo-rota-real.test.ts) + guarda de login real (lição t_628585d9): a server function é
 * a do arquivo real, com validador real; o middleware requireSupabaseAuth REAL roda (getRequest → JWT →
 * /auth/v1/user na rede falsa); supabase-js real; só o fetch é falso. O "banco" falso tem estado por
 * imobiliária e registra cada pedido, para provar que nada foi escrito.
 *
 * TOTAL = 39 = 15 (matriz "Prévia" por papel/escopo: super_admin, plataforma em "Entrar como", admin,
 *   staff, gestor, team leader, corretor, coordenador, super_admin de outra imobiliária, sem login,
 *   super_admin com PERFIL desativado (vínculo e papel mantidos), multiunidade com a sessão na unidade
 *   onde é corretor, multiunidade com a sessão na unidade onde é super_admin, plataforma FORA do
 *   contexto, plataforma em contexto com o banco discordando da unidade)
 *   + 10 (regras F4: não grava nada; CRECI antes do nome; nome sem acento; várias pessoas no cadastro;
 *   mesma pessoa em 2 linhas; CRECI/nome repetidos; inativo/outra org/plataforma/estagiário fora; já tem
 *   data; saída só com contagens; duas linhas/uma pessoa x uma linha/duas pessoas x ausência real)
 *   + 9 (falha fechada: banco discordando da unidade (current_org_id nulo/outra), leitura do cadastro com erro, papéis com erro, validador recusa lixo, guarda
 *   registrada é a real, leitura COMPLETA por cursor com teto do PostgREST e 150+ pessoas (alvo e contrato
 *   depois da 1ª página e do 1º lote), falha só numa página posterior = erro sem contagem, cadastro que
 *   muda no meio da leitura com total igual = erro (perfis, vínculos e contratos), cadastro estável lido
 *   duas vezes = mesmo resultado)
 *   + 4 (leitor da planilha: aba dez/26 com estagiários à direita; ZIP deflate e bomba recusada;
 *   datas/CRECI do Excel; fronteiras de serial 0/1904, 59/60/61/1900 até a contagem)
 *   + 1 (conferência do total).
 */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { zipStore } from "@/lib/xlsx-simples";

const URL_SB = "https://exemplo-teste.supabase.co";
const CHAVE_SERVICO = "sb_secret_teste_ficticio";
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = {
  super_admin: id(1),
  admin: id(2),
  staff: id(3),
  gestor: id(4),
  team_leader: id(5),
  corretor: id(6),
  coordenador: id(7),
  super_b: id(8),
  plataforma: id(9),
  // alvos do cadastro (sintéticos)
  cor1: id(20), // CRECI 111111
  cor2: id(21), // só nome "Joao da Silva" (sem CRECI no cadastro)
  ges1: id(22), // gestor, CRECI 222222
  tl1: id(23), // team leader, nome "Maria Souza" (homônima)
  tl2: id(24), // corretor, nome "Maria Souza" (homônima)
  inativo: id(25), // CRECI 333333, perfil inativo
  saiu: id(26), // CRECI 444444, vínculo inativo
  estag: id(27), // papel staff (estagiário não tem papel de contrato), CRECI 555555
  plat_cor: id(28), // admin da plataforma com papel corretor, CRECI 666666
  super_inativo: id(10), // super_admin de A com PERFIL desativado (vínculo e papel mantidos)
  multi: id(11), // multiunidade: corretor em A, super_admin em B
  b_cor: id(29), // corretor da OUTRA imobiliária, CRECI 777777
  comData: id(30), // CRECI 888888, já tem data no sistema
  cor3: id(31), // CRECI 999999, casado por duas linhas
} as const;

type Row = Record<string, unknown>;
type Db = {
  organizations: Row[];
  organization_members: Row[];
  user_roles: Row[];
  platform_admins: Row[];
  profiles: Row[];
  corretor_contratos: Row[];
};
let db: Db;
let plataformaCtx = true;
let falhaTabela: string | null = null;
/** 0 = falha em todo pedido à tabela; 1 = só em página POSTERIOR (com cursor `gt.`) do cadastro. */
let falhaDesde = 0;
/** Quem está logado (os pedidos da guarda filtram por ele e nunca recebem a falha de página posterior). */
let logado: string | null = null;
/** Servidor que devolve cada página FORA de ordem (ignora o order): o cursor anda errado e repete chave. */
let desordenar = false;
/** Pedidos já feitos por tabela (para falhaDesde e para mudar o cadastro no meio da leitura). */
let porTabela: Record<string, number> = {};
/** Chamado antes de responder a cada pedido de tabela: muda o cadastro NO MEIO da leitura. */
let antesDoPedido: ((tabela: string, url: URL) => void) | null = null;
/** Teto de linhas por resposta (max-rows do PostgREST). */
let teto = 1000;
/** Unidade escolhida na sessão (multiunidade). */
let sessao: Record<string, string> = {};
/** Força a resposta de current_org_id (banco discordando). undefined = canônico. */
let canonForcado: string | null | undefined = undefined;
let pedidos: {
  metodo: string;
  caminho: string;
  busca: string;
  chave: string | null;
  sub: string | null;
}[] = [];

function semente(): Db {
  const m = (u: string, org: string, ativo = true) => ({ user_id: u, organization_id: org, ativo });
  let papelN = 0;
  const r = (u: string, org: string, role: string) => ({
    id: `e0000000-0000-4000-8000-${String(++papelN).padStart(12, "0")}`,
    user_id: u,
    organization_id: org,
    role,
  });
  const p = (u: string, org: string, nome: string, creci: string | null, ativo = true) => ({
    id: u,
    organization_id: org,
    nome,
    creci,
    ativo,
    telefone: "11999990000",
  });
  return {
    organizations: [
      { id: A, status: "ativa" },
      { id: B, status: "ativa" },
    ],
    organization_members: [
      ...[U.super_admin, U.admin, U.staff, U.gestor, U.team_leader, U.corretor, U.coordenador].map(
        (u) => m(u, A),
      ),
      ...[
        U.cor1,
        U.cor2,
        U.ges1,
        U.tl1,
        U.tl2,
        U.inativo,
        U.estag,
        U.plat_cor,
        U.comData,
        U.cor3,
      ].map((u) => m(u, A)),
      m(U.saiu, A, false),
      m(U.super_b, B),
      m(U.b_cor, B),
      m(U.super_inativo, A),
      m(U.multi, A),
      m(U.multi, B),
    ],
    user_roles: [
      r(U.super_admin, A, "super_admin"),
      r(U.admin, A, "admin"),
      r(U.staff, A, "staff"),
      r(U.gestor, A, "gestor"),
      r(U.team_leader, A, "team_leader"),
      r(U.corretor, A, "corretor"),
      r(U.coordenador, A, "coordenador"),
      r(U.super_b, B, "super_admin"),
      r(U.cor1, A, "corretor"),
      r(U.cor2, A, "corretor"),
      r(U.ges1, A, "gestor"),
      r(U.tl1, A, "team_leader"),
      r(U.tl2, A, "corretor"),
      r(U.inativo, A, "corretor"),
      r(U.saiu, A, "corretor"),
      r(U.estag, A, "staff"),
      r(U.plat_cor, A, "corretor"),
      r(U.b_cor, B, "corretor"),
      r(U.comData, A, "corretor"),
      r(U.cor3, A, "corretor"),
      r(U.super_inativo, A, "super_admin"),
      r(U.multi, A, "corretor"),
      r(U.multi, B, "super_admin"),
    ],
    platform_admins: [{ user_id: U.plataforma }, { user_id: U.plat_cor }],
    profiles: [
      p(U.super_admin, A, "Super Ficticio", null),
      p(U.admin, A, "Admin Ficticio", null),
      p(U.staff, A, "Staff Ficticio", null),
      p(U.coordenador, A, "Coord Ficticio", null),
      p(U.super_b, B, "Super B Ficticio", null),
      p(U.plataforma, A, "Plataforma Ator", null),
      p(U.super_inativo, A, "Super Inativo", null, false),
      p(U.multi, A, "Multi Ficticio", "101010"),
      p(U.gestor, A, "Gestor Ficticio", null),
      p(U.team_leader, A, "Lider Ficticio", null),
      p(U.corretor, A, "Corretor Logado", null),
      p(U.cor1, A, "Ana Pereira", "111111-F"),
      p(U.cor2, A, "João da Silva", null),
      p(U.ges1, A, "Gestor Dois", "222222"),
      p(U.tl1, A, "Maria Souza", null),
      p(U.tl2, A, "MARIA SOUZA", null),
      p(U.inativo, A, "Inativo Ficticio", "333333", false),
      p(U.saiu, A, "Saiu Ficticio", "444444"),
      p(U.estag, A, "Estagiario Ficticio", "555555"),
      p(U.plat_cor, A, "Plataforma Ficticia", "666666"),
      p(U.b_cor, B, "Outra Imobiliaria", "777777"),
      p(U.comData, A, "Com Data", "888888"),
      p(U.cor3, A, "Duas Linhas", "999999"),
    ],
    corretor_contratos: [
      { organization_id: A, user_id: U.comData, data_contrato: "2024-03-01", prazo_meses: 12 },
      { organization_id: B, user_id: U.b_cor, data_contrato: "2023-01-01", prazo_meses: 12 },
    ],
  };
}

// ---------------------------------------------------------------- PostgREST/GoTrue falsos
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const subDoJwt = (auth: string | null) => {
  const p = auth?.replace(/^Bearer\s+/i, "").split(".")[1];
  if (!p) return null;
  try {
    return (JSON.parse(Buffer.from(p, "base64url").toString()) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
};
function filtrar(url: URL, linhas: Row[]) {
  let saida = [...linhas];
  url.searchParams.forEach((v, k) => {
    if (["select", "order", "limit", "offset"].includes(k)) return;
    const [op, ...resto] = v.split(".");
    const val = resto.join(".");
    if (op === "eq") saida = saida.filter((r) => String(r[k]) === val);
    else if (op === "gt") saida = saida.filter((r) => String(r[k]) > val);
    else if (op === "in") {
      const lista = val
        .replace(/^\(|\)$/g, "")
        .split(",")
        .map((x) => x.replace(/^"|"$/g, ""));
      saida = saida.filter((r) => lista.includes(String(r[k])));
    } else throw new Error(`filtro não suportado: ${k}`);
  });
  const ordem = url.searchParams.get("order");
  if (ordem)
    for (const o of ordem.split(",").reverse()) {
      const col = o.split(".")[0];
      saida.sort((a, b) => String(a[col]).localeCompare(String(b[col])));
    }
  const cols = url.searchParams.get("select");
  if (cols && cols !== "*") {
    const lista = cols.split(",");
    saida = saida.map((r) => Object.fromEntries(lista.map((c) => [c, r[c]])));
  }
  return saida;
}
/** current_org_id() canônico: perfil ATIVO + vínculo ativo em org ativa; multiunidade = unidade da sessão. */
const orgDoAtor = (uid: string): string | null => {
  if (canonForcado !== undefined) return canonForcado;
  if (uid === U.plataforma && plataformaCtx) return A;
  if (!db.profiles.some((p) => p.id === uid && p.ativo === true)) return null;
  const orgs = [
    ...new Set(
      db.organization_members
        .filter((m) => m.user_id === uid && m.ativo)
        .map((m) => String(m.organization_id)),
    ),
  ].filter((o) => db.organizations.some((x) => x.id === o && x.status === "ativa"));
  if (orgs.length === 1) return orgs[0];
  return orgs.includes(sessao[uid]) ? sessao[uid] : null;
};
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new globalThis.URL(String(input instanceof Request ? input.url : input));
  if (url.origin !== URL_SB) throw new Error("Rede real proibida");
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : {}));
  const metodo = init.method ?? "GET";
  const sub = subDoJwt(headers.get("authorization"));
  const chave = headers.get("apikey");
  pedidos.push({ metodo, caminho: url.pathname, busca: url.search, chave, sub });
  if (url.pathname === "/auth/v1/user") {
    return sub && Object.values(U).includes(sub as never)
      ? json({ id: sub, aud: "authenticated", role: "authenticated" })
      : json({ code: 401, msg: "invalid JWT" }, 401);
  }
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(.+)$/);
  if (rpc) {
    if (rpc[1] === "platform_current_org")
      return json(sub === U.plataforma && plataformaCtx ? { organization_id: A } : null);
    if (rpc[1] === "current_org_id") return json(sub ? orgDoAtor(sub) : null);
    return json({ code: "PGRST202", message: "rpc desconhecida" }, 404);
  }
  const t = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
  if (t && t[1] in db) {
    if (chave !== CHAVE_SERVICO) return json({ code: "42501" }, 401);
    if (metodo !== "GET") return json({ code: "proibido_nesta_suite" }, 405);
    porTabela[t[1]] = (porTabela[t[1]] ?? 0) + 1;
    antesDoPedido?.(t[1], url);
    const todas = filtrar(url, db[t[1] as keyof Db]);
    const ini = Number(url.searchParams.get("offset") ?? 0);
    const valores = [...url.searchParams.values()];
    const posterior = valores.some((v) => v.startsWith("gt.")) && !valores.includes(`eq.${logado}`);
    if (falhaTabela === t[1] && (falhaDesde === 0 || posterior))
      return json({ code: "XX000", message: "falha simulada" }, 500);
    const lim = Math.min(Number(url.searchParams.get("limit") ?? 1e9), teto);
    const pagina = todas.slice(ini, ini + lim);
    if (desordenar && lim > 1) pagina.reverse();
    const r = json(pagina);
    if (/count=exact/.test(headers.get("prefer") ?? ""))
      r.headers.set(
        "content-range",
        pagina.length ? `${ini}-${ini + pagina.length - 1}/${todas.length}` : `*/${todas.length}`,
      );
    return r;
  }
  return json({ code: "PGRST205" }, 404);
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- createServerFn: guarda + handler reais
type Mw = {
  __server: (a: { next: (x?: { context?: unknown }) => unknown; context: unknown }) => unknown;
};
const registrados: unknown[] = [];
let pedidoAtual: Request | null = null;
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => pedidoAtual }));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: Mw["__server"]) => ({ __server: f }) }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    let mws: Mw[] = [];
    const b = {
      middleware: (lista: Mw[]) => ((mws = lista), registrados.push(...lista), b),
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const rodar = async (i: number, context: unknown): Promise<unknown> =>
            i === mws.length
              ? h({ data: validar(data), context })
              : mws[i].__server({
                  context,
                  next: (x) => rodar(i + 1, { ...(context as object), ...(x?.context as object) }),
                });
          return rodar(0, undefined);
        },
    };
    return b;
  },
}));
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_teste_ficticio");
afterAll(() => vi.unstubAllEnvs());
vi.mock("@/integrations/supabase/client.server", async () => {
  const { createClient: cc } = await import("@supabase/supabase-js");
  return {
    supabaseAdmin: cc(URL_SB, CHAVE_SERVICO, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});
void createClient;

function loginComo(userId: string | null) {
  logado = userId;
  const headers = new Headers();
  if (userId) {
    const payload = {
      sub: userId,
      role: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    headers.set(
      "authorization",
      `Bearer ${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.assinatura`,
    );
  }
  pedidoAtual = new Request(`${URL_SB}/_serverFn/previa`, { method: "POST", headers });
}

const { previaPlanilhaContratos, SEM_PERMISSAO_PREVIA, ERRO_LEITURA_PREVIA } =
  await import("@/lib/contrato-planilha.functions");
const planilha = await import("@/lib/contrato-planilha");
type Previa = import("@/lib/contrato-planilha").Previa;
const chamar = previaPlanilhaContratos as unknown as (a: { data: unknown }) => Promise<Previa>;

// Linhas da planilha (sintéticas, já extraídas). CRECI só dígitos, como a tela envia.
const L = (
  linha: number,
  nome: string,
  creci: string | null,
  data: string | null = "2024-05-10",
) => ({
  linha,
  nome,
  creci,
  data,
});
const LINHAS = [
  L(13, "Ana P.", "111111"), // casa por CRECI (nome diferente)
  L(14, "Joao da Silva", null), // casa por nome (sem acento)
  L(15, "Gestor Dois", "222222"), // gestor casa por CRECI
  L(16, "Maria Souza", null), // ambíguo: duas no cadastro
  L(17, "Inativo Ficticio", "333333"), // sem par: perfil inativo
  L(18, "Saiu Ficticio", "444444"), // sem par: vínculo inativo
  L(19, "Estagiario Ficticio", "555555"), // sem par: sem papel de contrato
  L(20, "Plataforma Ficticia", "666666"), // sem par: admin da plataforma
  L(21, "Outra Imobiliaria", "777777"), // sem par: outra imobiliária
  L(22, "Com Data", "888888"), // casa, mas já tem data
  L(23, "Duas Linhas", "999999"), // mesma pessoa em 2 linhas → ambíguo
  L(24, "Duas Linhas B", "999999", null), // idem + sem data + CRECI repetido
  L(25, "Ninguem Igual", "123123"), // sem par
  L(26, "ninguém igual", null), // nome repetido (sem acento/minúsculas)
];

const MATRIZ: {
  papel: string;
  uid: string | null;
  ctx?: boolean;
  sessao?: string;
  canon?: string | null;
  espera: "permite" | "nega" | "so_b";
}[] = [
  {
    papel: "super_admin (Administrador principal) da imobiliária",
    uid: U.super_admin,
    espera: "permite",
  },
  { papel: "plataforma em Entrar como", uid: U.plataforma, ctx: true, espera: "permite" },
  { papel: "admin", uid: U.admin, espera: "nega" },
  { papel: "staff", uid: U.staff, espera: "nega" },
  { papel: "gestor", uid: U.gestor, espera: "nega" },
  { papel: "team_leader", uid: U.team_leader, espera: "nega" },
  { papel: "corretor", uid: U.corretor, espera: "nega" },
  { papel: "coordenador", uid: U.coordenador, espera: "nega" },
  {
    papel: "super_admin de OUTRA imobiliária (não vê o cadastro de A)",
    uid: U.super_b,
    espera: "so_b",
  },
  { papel: "sem login", uid: null, espera: "nega" },
  {
    papel: "super_admin com PERFIL desativado (vínculo e papel mantidos)",
    uid: U.super_inativo,
    espera: "nega",
  },
  {
    papel: "multiunidade com a sessão em A (onde é só corretor)",
    uid: U.multi,
    sessao: A,
    espera: "nega",
  },
  {
    papel: "multiunidade com a sessão em B (onde é super_admin): só o cadastro de B",
    uid: U.multi,
    sessao: B,
    espera: "so_b",
  },
  {
    papel: "plataforma FORA do contexto Entrar como",
    uid: U.plataforma,
    ctx: false,
    espera: "nega",
  },
  {
    papel: "plataforma em contexto A, mas o banco (current_org_id) diz B",
    uid: U.plataforma,
    ctx: true,
    canon: B,
    espera: "nega",
  },
];
const TOTAL_ESPERADO = 39;
let executados = 0;

const escritas = () =>
  pedidos.filter((p) => p.metodo !== "GET" && !p.caminho.startsWith("/rest/v1/rpc/"));
const rpcs = () =>
  pedidos.filter((p) => p.caminho.startsWith("/rest/v1/rpc/")).map((p) => p.caminho.slice(13));

beforeEach(() => {
  db = semente();
  plataformaCtx = true;
  falhaTabela = null;
  falhaDesde = 0;
  porTabela = {};
  antesDoPedido = null;
  desordenar = false;
  teto = 1000;
  sessao = {};
  canonForcado = undefined;
  pedidos = [];
});

describe("previaPlanilhaContratos — matriz da spec §6 (Prévia: só super_admin)", () => {
  for (const l of MATRIZ) {
    it(`${l.espera === "permite" ? "PERMITE" : "NEGA"}: ${l.papel}`, async () => {
      executados++;
      plataformaCtx = l.ctx ?? false;
      if (l.sessao && l.uid) sessao = { [l.uid]: l.sessao };
      canonForcado = l.canon;
      loginComo(l.uid);
      const antes = JSON.stringify(db);
      const p = chamar({ data: { linhas: LINHAS } });
      if (l.espera === "so_b") {
        const r = await p;
        // Só o cadastro da imobiliária dele (B): casa o corretor de B; ninguém de A aparece.
        expect(r.adm_total).toBe(1);
        expect(r.casa_creci).toBe(1);
        expect(r.pendencias.some((x) => x.linha === 21)).toBe(false);
        for (const linha of [13, 14, 15, 16, 22])
          expect(r.pendencias.find((x) => x.linha === linha)?.motivos).toContain("sem_par");
        const leituras = pedidos.filter((x) =>
          /organization_members|corretor_contratos/.test(x.caminho),
        );
        expect(leituras.length).toBeGreaterThan(0);
        // Toda leitura por imobiliária usa B (a dele); nenhuma pede A.
        for (const x of pedidos.filter((q) => q.busca.includes("organization_id=eq.")))
          expect(x.busca).toContain(`organization_id=eq.${B}`);
      } else if (l.espera === "permite") {
        const r = await p;
        expect(r.linhas_com_nome).toBe(LINHAS.length);
        expect(r.casa_creci).toBe(3);
        // Cadastro lido SÓ da imobiliária A: o corretor de B (CRECI 777777) não casa.
        expect(r.pendencias.find((x) => x.linha === 21)?.motivos).toContain("sem_par");
      } else {
        await expect(p).rejects.toThrow(
          l.uid === null
            ? /Unauthorized/
            : l.uid === U.super_b
              ? SEM_PERMISSAO_PREVIA
              : SEM_PERMISSAO_PREVIA,
        );
        // Negado não lê o cadastro: nenhum contrato, nenhum nome/CRECI de perfil, nenhum vínculo da org.
        expect(pedidos.some((x) => /corretor_contratos/.test(x.caminho))).toBe(false);
        expect(
          pedidos.some((x) => x.caminho.endsWith("/profiles") && /nome|creci/.test(x.busca)),
        ).toBe(false);
        expect(
          pedidos.some(
            (x) =>
              x.caminho.endsWith("/organization_members") &&
              x.busca.includes("organization_id=eq."),
          ),
        ).toBe(false);
      }
      expect(JSON.stringify(db)).toBe(antes);
      expect(escritas()).toHaveLength(0);
    });
  }
});

describe("previaPlanilhaContratos — regras da F4 (§7 e §10)", () => {
  async function previa() {
    loginComo(U.super_admin);
    plataformaCtx = false;
    return chamar({ data: { linhas: LINHAS } });
  }

  it("não grava nada: só GET em tabelas, RPCs só de leitura de escopo, banco idêntico", async () => {
    executados++;
    const antes = JSON.stringify(db);
    const contagem = Object.fromEntries(Object.entries(db).map(([k, v]) => [k, v.length]));
    await previa();
    expect(escritas()).toHaveLength(0);
    expect(
      pedidos.filter(
        (p) =>
          p.metodo !== "GET" &&
          !p.caminho.startsWith("/rest/v1/rpc/") &&
          p.caminho !== "/auth/v1/user",
      ),
    ).toHaveLength(0);
    expect(new Set(rpcs())).toEqual(new Set(["platform_current_org", "current_org_id"]));
    expect(Object.fromEntries(Object.entries(db).map(([k, v]) => [k, v.length]))).toEqual(contagem);
    expect(JSON.stringify(db)).toBe(antes);
  });

  it("casa primeiro por CRECI (só dígitos), mesmo com nome diferente", async () => {
    executados++;
    const r = await previa();
    expect(r.pendencias.some((x) => x.linha === 13)).toBe(false);
    expect(r.casa_creci).toBe(3); // linhas 13, 15 e 22
  });

  it("sem CRECI no cadastro, casa pelo nome sem acento e minúsculas", async () => {
    executados++;
    const r = await previa();
    expect(r.casa_nome).toBe(1); // linha 14 = "João da Silva"
    expect(r.pendencias.some((x) => x.linha === 14)).toBe(false);
  });

  it("nome com duas pessoas no cadastro = várias pessoas (team leader + corretor homônimos)", async () => {
    executados++;
    const r = await previa();
    expect(r.pendencias.find((x) => x.linha === 16)?.motivos).toEqual(["varios_candidatos"]);
    expect(r.varios_candidatos).toBe(1);
  });

  it("mesma pessoa do cadastro em duas linhas: as duas ficam 'mesma pessoa', nenhuma pronta", async () => {
    executados++;
    const r = await previa();
    expect(r.pendencias.find((x) => x.linha === 23)?.motivos).toEqual([
      "creci_repetido",
      "mesma_pessoa",
    ]);
    expect(r.pendencias.find((x) => x.linha === 24)?.motivos).toEqual([
      "sem_data_valida",
      "creci_repetido",
      "mesma_pessoa",
    ]);
    expect(r.mesma_pessoa).toBe(2);
  });

  it("CRECI e nome repetidos na planilha são sinalizados (contagem de valores e linhas)", async () => {
    executados++;
    const r = await previa();
    expect(r.creci_repetido).toEqual({ valores: 1, linhas: 2 });
    expect(r.nome_repetido).toEqual({ valores: 1, linhas: 2 });
    expect(r.pendencias.find((x) => x.linha === 26)?.motivos).toEqual(["nome_repetido", "sem_par"]);
  });

  it("fora do cruzamento: inativo, desligado, estagiário/sem papel de contrato, plataforma e outra imobiliária", async () => {
    executados++;
    const r = await previa();
    for (const linha of [17, 18, 19, 20, 21])
      expect(r.pendencias.find((x) => x.linha === linha)?.motivos).toEqual(["sem_par"]);
    // Cadastro considerado: cor1, cor2, ges1, tl1, tl2, comData, cor3 + gestor, TL e corretor logados
    // + multi (corretor em A) = 11.
    expect(r.adm_total).toBe(11);
  });

  it("quem já tem data no sistema não entra como pronto (F5 não sobrescreve)", async () => {
    executados++;
    const r = await previa();
    expect(r.ja_tem_data).toBe(1);
    expect(r.prontas).toBe(3); // linhas 13, 14 e 15
    expect(r.sem_par).toBe(7);
    // tl1/tl2 (homônimas) e cor3 (2 linhas) foram apontadas, mas sem linha única: não estão "fora".
    expect(r.adm_sem_vinculo_unico).toBe(3);
    expect(r.adm_sem_linha).toBe(4); // gestor, TL e corretor logados + multi
    expect(r.com_data_valida + r.sem_data_valida).toBe(LINHAS.length);
  });

  it("a resposta só tem contagens e números de linha: nenhum nome, CRECI, telefone ou id do cadastro", async () => {
    executados++;
    const r = await previa();
    const texto = JSON.stringify(r);
    for (const p of db.profiles) {
      expect(texto).not.toContain(String(p.nome));
      expect(texto).not.toContain(String(p.id));
      if (p.creci) expect(texto).not.toContain(String(p.creci).replace(/\D/g, ""));
    }
    expect(texto).not.toMatch(/11999990000|Ana|Maria|Joao/);
    expect(Object.keys(r.pendencias[0]).sort()).toEqual(["linha", "motivos"]);
  });
});

describe("cruzamento — ambiguidade x ausência (função pura, mesma da rota)", () => {
  it("duas linhas/uma pessoa, uma linha/duas pessoas e ausência real dão contagens distintas", () => {
    executados++;
    const P = (id: string, nome: string, creci: string | null) => ({
      id,
      nome,
      creci,
      data_contrato: null,
    });
    // a) duas linhas apontando para a ÚNICA pessoa do cadastro
    const a = planilha.cruzarPlanilha(
      [L(2, "Linha Um", "111111"), L(3, "Linha Dois", "111111")],
      [P("p1", "Pessoa", "111111")],
    );
    expect(a).toMatchObject({
      adm_total: 1,
      mesma_pessoa: 2,
      varios_candidatos: 0,
      sem_par: 0,
      adm_sem_linha: 0,
      adm_sem_vinculo_unico: 1,
      prontas: 0,
    });
    expect(a.pendencias.map((x) => x.motivos.at(-1))).toEqual(["mesma_pessoa", "mesma_pessoa"]);
    // b) uma linha com duas pessoas possíveis
    const b = planilha.cruzarPlanilha(
      [L(2, "Homonimo", null)],
      [P("h1", "Homonimo", null), P("h2", "HOMÔNIMO", null)],
    );
    expect(b).toMatchObject({
      varios_candidatos: 1,
      mesma_pessoa: 0,
      sem_par: 0,
      adm_sem_linha: 0,
      adm_sem_vinculo_unico: 2,
    });
    expect(b.pendencias[0].motivos).toEqual(["varios_candidatos"]);
    // c) ausência real: ninguém com o CRECI/nome; a pessoa do cadastro fica de fato fora da planilha
    const c = planilha.cruzarPlanilha([L(2, "Outra", "222222")], [P("p1", "Pessoa", "111111")]);
    expect(c).toMatchObject({
      sem_par: 1,
      varios_candidatos: 0,
      mesma_pessoa: 0,
      adm_sem_linha: 1,
      adm_sem_vinculo_unico: 0,
    });
    expect(c.pendencias[0].motivos).toEqual(["sem_par"]);
    expect(planilha.MOTIVO_TEXTO.mesma_pessoa).not.toBe(planilha.MOTIVO_TEXTO.varios_candidatos);
  });
});

describe("previaPlanilhaContratos — falha fechada", () => {
  it("leitura COMPLETA: teto de 2 linhas por resposta e 150 pessoas a mais = mesmo resultado; alvo e contrato depois da 1ª página e do 1º lote", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    const extra = Array.from({ length: 150 }, (_, i) => id(1000 + i));
    for (const [i, u] of extra.entries()) {
      db.organization_members.push({ user_id: u, organization_id: A, ativo: true });
      db.user_roles.push({
        id: `e1000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        user_id: u,
        organization_id: A,
        role: "corretor",
      });
      db.profiles.push({
        id: u,
        organization_id: A,
        nome: `Extra ${i}`,
        creci: String(500000 + i),
        ativo: true,
      });
    }
    const ultimo = extra[extra.length - 1];
    // Mais contratos antes dele (pessoas fora da planilha), para o dele cair numa página posterior.
    for (const u of extra.slice(0, 4))
      db.corretor_contratos.push({
        organization_id: A,
        user_id: u,
        data_contrato: "2021-01-01",
        prazo_meses: 12,
      });
    db.corretor_contratos.push({
      organization_id: A,
      user_id: ultimo,
      data_contrato: "2022-02-02",
      prazo_meses: 12,
    });
    const linhas = [...LINHAS, L(40, "Extra 149", "500149"), L(41, "Extra 148", "500148")];
    const cheio = await chamar({ data: { linhas } });
    teto = 2;
    pedidos = [];
    const paginado = await chamar({ data: { linhas } });
    expect(paginado).toEqual(cheio);
    expect(paginado.adm_total).toBe(161);
    expect(paginado.ja_tem_data).toBe(2); // comData + o último extra (contrato no fim da tabela)
    expect(paginado.pendencias.some((x) => x.linha === 40 || x.linha === 41)).toBe(false);
    expect(paginado.prontas).toBe(4); // 13, 14, 15 e 41
    // Houve páginas posteriores e mais de um lote de perfis.
    const perfis = pedidos.filter((x) => x.caminho.endsWith("/profiles") && /nome/.test(x.busca));
    // Páginas posteriores por CURSOR (chave > última lida), nunca por posição (offset).
    expect(pedidos.some((x) => /offset=/.test(x.busca))).toBe(false);
    expect(perfis.some((x) => /id=gt\./.test(x.busca))).toBe(true);
    const lotes = new Set(
      perfis.map((x) => new URLSearchParams(x.busca).getAll("id").find((v) => v.startsWith("in."))),
    );
    expect(lotes.size).toBe(2);
    expect(
      pedidos.some(
        (x) => x.caminho.endsWith("/corretor_contratos") && /user_id=gt\./.test(x.busca),
      ),
    ).toBe(true);
    expect(escritas()).toHaveLength(0);
  });

  it("banco discordando: current_org_id nulo ou de outra unidade para super_admin ativo de unidade única = nega sem ler o cadastro", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    for (const canon of [null, B]) {
      canonForcado = canon;
      pedidos = [];
      await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow(SEM_PERMISSAO_PREVIA);
      expect(pedidos.some((x) => /corretor_contratos/.test(x.caminho))).toBe(false);
    }
    // Segunda barreira: mesmo se o banco devolvesse A, perfil desativado não passa.
    loginComo(U.super_inativo);
    canonForcado = A;
    pedidos = [];
    await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow(SEM_PERMISSAO_PREVIA);
    expect(pedidos.some((x) => /corretor_contratos/.test(x.caminho))).toBe(false);
    expect(escritas()).toHaveLength(0);
  });

  it("cadastro que MUDA no meio da leitura com o total igual (troca de ativos entre páginas) = erro com 'Tentar de novo', nunca resumo errado; depois de estável, o terceiro intacto casa", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    teto = 2;
    // Regressão da revisão 2 (comentário 3471): o "Corretor Logado" nunca muda e casa pelo nome.
    const dado = { data: { linhas: [L(2, "Corretor Logado", null)] } };
    const antes = await chamar(dado);
    expect(antes).toMatchObject({ casa_nome: 1, sem_par: 0 });
    const cenarios: [string, (t: string, u: URL) => boolean, () => void][] = [
      [
        "perfis: um antes do corte desativa e um depois ativa (total igual)",
        (t, u) => t === "profiles" && /nome/.test(u.search) && /gt\./.test(u.search),
        () => {
          db.profiles.find((p) => p.id === U.gestor)!.ativo = false;
          db.profiles.find((p) => p.id === U.inativo)!.ativo = true;
        },
      ],
      [
        "vínculos: um sai e outro volta entre páginas (total igual)",
        (t, u) => t === "organization_members" && /gt\./.test(u.search),
        () => {
          db.organization_members.find((m) => m.user_id === U.admin)!.ativo = false;
          db.organization_members.find((m) => m.user_id === U.saiu)!.ativo = true;
        },
      ],
      [
        "contratos: alguém ganha data entre a 1ª e a 2ª leitura",
        (t) => t === "corretor_contratos" && porTabela.corretor_contratos > 2,
        () => {
          db.corretor_contratos.push({
            organization_id: A,
            user_id: U.corretor,
            data_contrato: "2025-01-01",
            prazo_meses: 12,
          });
        },
      ],
    ];
    for (const [nome, quando, mudar] of cenarios) {
      db = semente();
      porTabela = {};
      let mudou = false;
      antesDoPedido = (t, u) => {
        if (!mudou && quando(t, u)) {
          mudou = true;
          mudar();
        }
      };
      pedidos = [];
      await expect(chamar(dado), nome).rejects.toThrow(ERRO_LEITURA_PREVIA);
      expect(mudou, nome).toBe(true);
      expect(escritas(), nome).toHaveLength(0);
    }
    // Cadastro estável de novo: "Tentar de novo" dá o resultado certo (o intacto casa pelo nome).
    antesDoPedido = null;
    db = semente();
    db.profiles.find((p) => p.id === U.gestor)!.ativo = false;
    db.profiles.find((p) => p.id === U.inativo)!.ativo = true;
    const depois = await chamar(dado);
    expect(depois).toMatchObject({ casa_nome: 1, sem_par: 0, adm_total: antes.adm_total });
  });

  it("cadastro estável com teto de 2 por página: lê duas vezes, as leituras batem e o resultado é o mesmo da leitura sem teto", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    const cheio = await chamar({ data: { linhas: LINHAS } });
    teto = 2;
    porTabela = {};
    pedidos = [];
    const paginado = await chamar({ data: { linhas: LINHAS } });
    expect(paginado).toEqual(cheio);
    // Cada tabela do cadastro foi lida por inteiro duas vezes (leitura + conferência), por cursor.
    const leituraInicial = (t: string) =>
      pedidos.filter((x) => x.caminho.endsWith(`/${t}`) && !/gt\./.test(x.busca)).length;
    expect(leituraInicial("corretor_contratos")).toBe(2);
    expect(leituraInicial("platform_admins")).toBe(2);
    expect(escritas()).toHaveLength(0);
  });

  it("falha só numa página POSTERIOR (cadastro, perfis ou contratos) = erro, nunca contagem parcial", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    teto = 2;
    for (const tabela of ["corretor_contratos", "organization_members", "user_roles", "profiles"]) {
      falhaTabela = tabela;
      falhaDesde = 1;
      pedidos = [];
      if (tabela === "corretor_contratos")
        db.corretor_contratos.push(
          { organization_id: A, user_id: U.cor1, data_contrato: "2020-01-01", prazo_meses: 12 },
          { organization_id: A, user_id: U.cor2, data_contrato: "2020-01-01", prazo_meses: 12 },
        );
      await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow(ERRO_LEITURA_PREVIA);
      // A 1ª página da tabela foi lida com sucesso; a falha veio numa página posterior (cursor).
      const daTabela = pedidos.filter((x) => x.caminho.endsWith(`/${tabela}`));
      expect(daTabela.some((x) => !/gt\./.test(x.busca))).toBe(true);
      expect(daTabela.some((x) => /gt\./.test(x.busca))).toBe(true);
    }
    // Servidor que ignora a ordem: chave repetida/fora de ordem entre páginas = erro, nunca soma.
    falhaTabela = null;
    db = semente();
    desordenar = true;
    await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow(ERRO_LEITURA_PREVIA);
    expect(escritas()).toHaveLength(0);
  });

  it("erro ao ler o cadastro vira erro (nunca 'ninguém no cadastro')", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    falhaTabela = "profiles";
    await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow(ERRO_LEITURA_PREVIA);
    falhaTabela = "corretor_contratos";
    await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow(ERRO_LEITURA_PREVIA);
    expect(escritas()).toHaveLength(0);
  });

  it("erro ao ler os papéis de quem chama nega antes de ler o cadastro", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    falhaTabela = "user_roles";
    await expect(chamar({ data: { linhas: LINHAS } })).rejects.toThrow();
    expect(pedidos.some((x) => /corretor_contratos/.test(x.caminho))).toBe(false);
    expect(pedidos.some((x) => x.caminho.endsWith("/profiles") && /nome|creci/.test(x.busca))).toBe(
      false,
    );
  });

  it("validador real recusa entrada fora do formato, sem tocar o banco", async () => {
    executados++;
    loginComo(U.super_admin);
    plataformaCtx = false;
    for (const ruim of [
      { linhas: [] },
      { linhas: [L(1, "x", "12a")] },
      { linhas: [L(1, "x", null, "10/05/2024")] },
      { linhas: [{ ...L(1, "x", null), extra_org: B, linha: 0 }] },
    ]) {
      pedidos = [];
      await expect(chamar({ data: ruim })).rejects.toThrow();
      expect(pedidos.filter((p) => p.caminho.startsWith("/rest/"))).toHaveLength(0);
    }
  });

  it("a rota registrou a guarda de login real", async () => {
    executados++;
    const { requireSupabaseAuth } = await import("@/integrations/supabase/auth-middleware");
    expect(registrados).toContain(requireSupabaseAuth);
  });
});

// ---------------------------------------------------------------- leitor da planilha (.xlsx)
const enc = new TextEncoder();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
type Cel = string | number | null;
function xlsx(
  abas: { nome: string; linhas: Record<number, Record<string, Cel>> }[],
  data1904 = false,
) {
  const ss: string[] = [];
  const idx = (s: string) => (ss.includes(s) ? ss.indexOf(s) : ss.push(s) - 1);
  const sheets = abas.map((a) => {
    const rows = Object.entries(a.linhas)
      .map(
        ([r, cols]) =>
          `<row r="${r}">${Object.entries(cols)
            .map(([c, v]) =>
              v === null
                ? `<c r="${c}${r}" s="1"/>`
                : typeof v === "number"
                  ? `<c r="${c}${r}" s="2"><v>${v}</v></c>`
                  : `<c r="${c}${r}" t="s"><v>${idx(v)}</v></c>`,
            )
            .join("")}</row>`,
      )
      .join("");
    return `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  });
  const wb = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${data1904 ? '<workbookPr date1904="1"/>' : "<workbookPr/>"}<sheets>${abas.map((a, i) => `<sheet name="${esc(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`;
  const sst = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${ss.map((s) => `<si><r><t>${esc(s.slice(0, 2))}</t></r><r><t xml:space="preserve">${esc(s.slice(2))}</t></r></si>`).join("")}</sst>`;
  return [
    { nome: "xl/workbook.xml", dados: enc.encode(wb) },
    { nome: "xl/_rels/workbook.xml.rels", dados: enc.encode(rels) },
    { nome: "xl/sharedStrings.xml", dados: enc.encode(sst) },
    ...sheets.map((s, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: enc.encode(s) })),
    { nome: "xl/media/image1.png", dados: new Uint8Array([1, 2, 3]) },
  ];
}
/** Mesmo ZIP, mas com as partes comprimidas (deflate), como o Excel grava. */
async function zipDeflate(arqs: { nome: string; dados: Uint8Array }[], declarado?: number) {
  const base = zipStore(arqs);
  // Recomprime cada entrada e remonta o ZIP com método 8 (diretório central recalculado).
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let off = 0;
  for (const a of arqs) {
    const comp = new Uint8Array(
      await new Response(
        new Blob([a.dados as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw")),
      ).arrayBuffer(),
    );
    const nome = enc.encode(a.nome);
    const loc = new DataView(new ArrayBuffer(30));
    loc.setUint32(0, 0x04034b50, true);
    loc.setUint16(8, 8, true);
    loc.setUint32(18, comp.length, true);
    loc.setUint32(22, declarado ?? a.dados.length, true);
    loc.setUint16(26, nome.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(10, 8, true);
    cen.setUint32(20, comp.length, true);
    cen.setUint32(24, declarado ?? a.dados.length, true);
    cen.setUint16(28, nome.length, true);
    cen.setUint32(42, off, true);
    partes.push(new Uint8Array(loc.buffer), nome, comp);
    central.push(new Uint8Array(cen.buffer), nome);
    off += 30 + nome.length + comp.length;
  }
  const tamCentral = central.reduce((s, p) => s + p.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, arqs.length, true);
  fim.setUint16(10, arqs.length, true);
  fim.setUint32(12, tamCentral, true);
  fim.setUint32(16, off, true);
  const tudo = [...partes, ...central, new Uint8Array(fim.buffer)];
  const out = new Uint8Array(tudo.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const t of tudo) out.set(t, (p += t.length) - t.length);
  expect(base.length).toBeGreaterThan(0);
  return out;
}

// Aba dez/26 como a real: título, bloco do topo, cabeçalho na linha 12, estagiários em F–H.
const DEZ = {
  nome: "dezembro26",
  linhas: {
    1: { B: "CORRETORES + ESTAGIÁRIOS 2026", F: "CONTRATADOS EM DEZEMBRO 2026" },
    3: { B: "TOPO", C: 123.4 },
    12: {
      A: "DATA DE ENTRADA",
      B: "NOME",
      C: "CRECI",
      D: " DATA DE CANCELAMENTO ",
      F: "DATA DE ENTRADA",
      G: "NOME",
      H: "CRECI",
    },
    13: { A: 45292, B: "Ana  Pereira ", C: 111111, F: 45300, G: "Estagiaria Um" },
    14: { A: "10/05/2024", B: "Bruno", C: "222222-F", G: "Estagiario Dois" },
    15: { A: "31/02/2024", B: "Carla", C: " 333333-F" },
    16: { A: null, B: "Davi", C: "0000" },
    17: { A: 45292, B: null, C: 999 },
  } as Record<number, Record<string, Cel>>,
};

describe("leitor da planilha (.xlsx sem dependência nova)", () => {
  it("lê só A–C abaixo do cabeçalho da aba dezembro26; estagiários à direita e título ficam fora", async () => {
    executados++;
    const pasta = await planilha.lerXlsx(zipStore(xlsx([{ nome: "novembro26", linhas: {} }, DEZ])));
    expect(pasta.abas.map((a) => a.nome)).toEqual(["novembro26", "dezembro26"]);
    const ls = planilha.extrairCorretores(pasta.abas[1], pasta.data1904);
    expect(ls).toEqual([
      { linha: 13, nome: "Ana Pereira", creci: "111111", data: "2024-01-01" },
      { linha: 14, nome: "Bruno", creci: "222222", data: "2024-05-10" },
      { linha: 15, nome: "Carla", creci: "333333", data: null },
      { linha: 16, nome: "Davi", creci: null, data: null },
    ]);
    expect(() => planilha.extrairCorretores(pasta.abas[0], false)).toThrow(planilha.ERRO_CABECALHO);
  });

  it("lê ZIP com deflate (como o Excel grava) e recusa arquivo que não é planilha", async () => {
    executados++;
    const pasta = await planilha.lerXlsx(await zipDeflate(xlsx([DEZ])));
    expect(planilha.extrairCorretores(pasta.abas[0], false)).toHaveLength(4);
    await expect(planilha.lerXlsx(enc.encode("nao sou zip".repeat(5)))).rejects.toBeInstanceOf(
      planilha.PlanilhaInvalida,
    );
    // Bomba de ZIP: parte que descompacta em 8 MB declarando 1 KB é recusada (para no 1º excesso).
    const bomba = await zipDeflate(
      [
        ...xlsx([DEZ]).slice(0, 3),
        { nome: "xl/worksheets/sheet1.xml", dados: new Uint8Array(8 << 20) },
      ],
      1024,
    );
    expect(bomba.length).toBeLessThan(100_000);
    await expect(planilha.lerXlsx(bomba)).rejects.toBeInstanceOf(planilha.PlanilhaInvalida);
  });

  it("datas do Excel (1900 e 1904), CRECI numérico '123456.0' e texto com sufixo", () => {
    executados++;
    const num = (v: string) => ({ tipo: "numero" as const, valor: v });
    expect(planilha.dataDaCelula(num("43831"), false)).toBe("2020-01-01");
    expect(planilha.dataDaCelula(num("46281"), false)).toBe("2026-09-16");
    expect(planilha.dataDaCelula(num("0"), false)).toBeNull();
    expect(planilha.dataDaCelula(num("1"), false)).toBe("1900-01-01");
    expect(planilha.dataDaCelula(num("59"), false)).toBe("1900-02-28");
    expect(planilha.dataDaCelula(num("60"), false)).toBeNull(); // falso 29/02/1900 do Excel
    expect(planilha.dataDaCelula(num("61"), false)).toBe("1900-03-01");
    expect(planilha.dataDaCelula(num("0"), true)).toBe("1904-01-01");
    expect(planilha.dataDaCelula(num("-1"), true)).toBeNull();
    expect(planilha.dataDaCelula(num("45657.99"), false)).toBe("2024-12-31");
    expect(planilha.dataDaCelula(num("42369"), true)).toBe("2020-01-01");
    expect(planilha.dataDaCelula({ tipo: "texto", valor: "29/02/2023" }, false)).toBeNull();
    expect(planilha.normalizarCreci("123456.0")).toBe("123456");
    expect(planilha.normalizarCreci(" 123456-F")).toBe("123456");
    expect(planilha.normalizarCreci("000")).toBeNull();
    expect(planilha.normalizarNome("  JOÃO  da Sílva ")).toBe("joao da silva");
  });
});

describe("leitor — fronteiras de data até a contagem", () => {
  it("serial 60/1900 vira 'sem data válida' e 0/1904 vira data válida na contagem da prévia", async () => {
    executados++;
    const aba = (a: number) => ({
      nome: "dezembro26",
      linhas: {
        12: { A: "DATA DE ENTRADA", B: "NOME", C: "CRECI" },
        13: { A: a, B: "Pessoa Serial", C: 111111 },
        14: { A: 61, B: "Pessoa Controle", C: 222222 },
      } as Record<number, Record<string, Cel>>,
    });
    const p1900 = await planilha.lerXlsx(zipStore(xlsx([aba(60)], false)));
    const l1900 = planilha.extrairCorretores(p1900.abas[0], p1900.data1904);
    expect(l1900.map((l) => l.data)).toEqual([null, "1900-03-01"]);
    const r1900 = planilha.cruzarPlanilha(l1900, []);
    expect([r1900.sem_data_valida, r1900.com_data_valida]).toEqual([1, 1]);
    expect(r1900.pendencias.find((x) => x.linha === 13)?.motivos).toContain("sem_data_valida");

    const p1904 = await planilha.lerXlsx(zipStore(xlsx([aba(0)], true)));
    expect(p1904.data1904).toBe(true);
    const l1904 = planilha.extrairCorretores(p1904.abas[0], p1904.data1904);
    expect(l1904.map((l) => l.data)).toEqual(["1904-01-01", "1904-03-02"]);
    const r1904 = planilha.cruzarPlanilha(l1904, []);
    expect([r1904.sem_data_valida, r1904.com_data_valida]).toEqual([0, 2]);
  });
});

describe("conferência", () => {
  it("rodou exatamente o total esperado", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
