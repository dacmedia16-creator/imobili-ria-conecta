/**
 * Contrato do corretor v2 — F4 (spec t_3fcef02a §6, §7 e §10 F4): prévia da planilha, SEM GRAVAR.
 * Molde do kit (modelo-rota-real.test.ts) + guarda de login real (lição t_628585d9): a server function é
 * a do arquivo real, com validador real; o middleware requireSupabaseAuth REAL roda (getRequest → JWT →
 * /auth/v1/user na rede falsa); supabase-js real; só o fetch é falso. O "banco" falso tem estado por
 * imobiliária e registra cada pedido, para provar que nada foi escrito.
 *
 * TOTAL = 27 = 10 (matriz "Prévia" por papel: super_admin, plataforma em "Entrar como", admin, staff,
 *   gestor, team leader, corretor, coordenador, super_admin de outra imobiliária, sem login)
 *   + 9 (regras F4: não grava nada; CRECI antes do nome; nome sem acento; ambíguo no cadastro; mesma
 *   pessoa em 2 linhas; CRECI/nome repetidos; inativo/outra org/plataforma/estagiário fora; já tem data;
 *   saída só com contagens)
 *   + 4 (falha fechada: leitura do cadastro com erro, papéis com erro, validador recusa lixo, guarda
 *   registrada é a real)
 *   + 3 (leitor da planilha: aba dez/26 com estagiários à direita; ZIP deflate; datas/CRECI do Excel)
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
let pedidos: {
  metodo: string;
  caminho: string;
  busca: string;
  chave: string | null;
  sub: string | null;
}[] = [];

function semente(): Db {
  const m = (u: string, org: string, ativo = true) => ({ user_id: u, organization_id: org, ativo });
  const r = (u: string, org: string, role: string) => ({ user_id: u, organization_id: org, role });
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
    ],
    platform_admins: [{ user_id: U.plataforma }, { user_id: U.plat_cor }],
    profiles: [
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
  let saida = linhas;
  url.searchParams.forEach((v, k) => {
    if (["select", "order", "limit", "offset"].includes(k)) return;
    const [op, ...resto] = v.split(".");
    const val = resto.join(".");
    if (op === "eq") saida = saida.filter((r) => String(r[k]) === val);
    else if (op === "in") {
      const lista = val
        .replace(/^\(|\)$/g, "")
        .split(",")
        .map((x) => x.replace(/^"|"$/g, ""));
      saida = saida.filter((r) => lista.includes(String(r[k])));
    } else throw new Error(`filtro não suportado: ${k}`);
  });
  const cols = url.searchParams.get("select");
  if (cols && cols !== "*") {
    const lista = cols.split(",");
    saida = saida.map((r) => Object.fromEntries(lista.map((c) => [c, r[c]])));
  }
  return saida;
}
const orgDoAtor = (uid: string) => {
  if (uid === U.plataforma) return plataformaCtx ? A : null;
  return (db.organization_members.find((m) => m.user_id === uid && m.ativo)?.organization_id ??
    null) as string | null;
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
    if (falhaTabela === t[1]) return json({ code: "XX000", message: "falha simulada" }, 500);
    return json(filtrar(url, db[t[1] as keyof Db]));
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
];
const TOTAL_ESPERADO = 27;
let executados = 0;

const escritas = () =>
  pedidos.filter((p) => p.metodo !== "GET" && !p.caminho.startsWith("/rest/v1/rpc/"));
const rpcs = () =>
  pedidos.filter((p) => p.caminho.startsWith("/rest/v1/rpc/")).map((p) => p.caminho.slice(13));

beforeEach(() => {
  db = semente();
  plataformaCtx = true;
  falhaTabela = null;
  pedidos = [];
});

describe("previaPlanilhaContratos — matriz da spec §6 (Prévia: só super_admin)", () => {
  for (const l of MATRIZ) {
    it(`${l.espera === "permite" ? "PERMITE" : "NEGA"}: ${l.papel}`, async () => {
      executados++;
      plataformaCtx = l.ctx ?? false;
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
        // Negado não lê o cadastro: nenhuma leitura de perfis/contratos.
        expect(pedidos.some((x) => /profiles|corretor_contratos/.test(x.caminho))).toBe(false);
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
    expect(new Set(rpcs())).toEqual(new Set(["platform_current_org"]));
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

  it("nome com duas pessoas no cadastro é ambíguo (team leader + corretor homônimos)", async () => {
    executados++;
    const r = await previa();
    expect(r.pendencias.find((x) => x.linha === 16)?.motivos).toEqual(["ambiguo"]);
  });

  it("mesma pessoa do cadastro em duas linhas: as duas ficam ambíguas, nenhuma pronta", async () => {
    executados++;
    const r = await previa();
    expect(r.pendencias.find((x) => x.linha === 23)?.motivos).toEqual([
      "creci_repetido",
      "ambiguo",
    ]);
    expect(r.pendencias.find((x) => x.linha === 24)?.motivos).toEqual([
      "sem_data_valida",
      "creci_repetido",
      "ambiguo",
    ]);
    expect(r.ambiguo).toBe(3);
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
    // Cadastro considerado: cor1, cor2, ges1, tl1, tl2, comData, cor3 + gestor, TL e corretor logados = 10.
    expect(r.adm_total).toBe(10);
  });

  it("quem já tem data no sistema não entra como pronto (F5 não sobrescreve)", async () => {
    executados++;
    const r = await previa();
    expect(r.ja_tem_data).toBe(1);
    expect(r.prontas).toBe(3); // linhas 13, 14 e 15
    expect(r.sem_par).toBe(7);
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

describe("previaPlanilhaContratos — falha fechada", () => {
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
    expect(pedidos.some((x) => /profiles|corretor_contratos/.test(x.caminho))).toBe(false);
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
async function zipDeflate(arqs: { nome: string; dados: Uint8Array }[]) {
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
    loc.setUint32(22, a.dados.length, true);
    loc.setUint16(26, nome.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(10, 8, true);
    cen.setUint32(20, comp.length, true);
    cen.setUint32(24, a.dados.length, true);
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
  });

  it("datas do Excel (1900 e 1904), CRECI numérico '123456.0' e texto com sufixo", () => {
    executados++;
    const num = (v: string) => ({ tipo: "numero" as const, valor: v });
    expect(planilha.dataDaCelula(num("43831"), false)).toBe("2020-01-01");
    expect(planilha.dataDaCelula(num("46281"), false)).toBe("2026-09-16");
    expect(planilha.dataDaCelula(num("0"), false)).toBeNull();
    expect(planilha.dataDaCelula(num("42369"), true)).toBe("2020-01-01");
    expect(planilha.dataDaCelula({ tipo: "texto", valor: "29/02/2023" }, false)).toBeNull();
    expect(planilha.normalizarCreci("123456.0")).toBe("123456");
    expect(planilha.normalizarCreci(" 123456-F")).toBe("123456");
    expect(planilha.normalizarCreci("000")).toBeNull();
    expect(planilha.normalizarNome("  JOÃO  da Sílva ")).toBe("joao da silva");
  });
});

describe("conferência", () => {
  it("rodou exatamente o total esperado", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
