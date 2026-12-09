/**
 * F1 de Oportunidades (t_628585d9, SPEC t_041fa6ab §6 e §7): rota REAL encaixesDoMural × matriz do
 * selo "💡 Pode servir — sem faixa de valor". Feito a partir de fabrica/kit-testes/modelo-rota-real.test.ts:
 *   - a server function é a do arquivo real (oportunidades-encaixes.functions.ts);
 *   - o supabase-js é o de verdade (createClient) para o cliente do usuário E para o service_role;
 *     só o `fetch` é falso e registra cada chamada;
 *   - o "banco" falso responde como o real: opportunity_viewer pelo JWT de quem chama (org + staff),
 *     e as tabelas só devolvem linhas da organização pedida no filtro `organization_id=eq.`.
 * Total esperado: 12 (as 12 células da SPEC §7 F1), conferido no afterAll. Dados fictícios.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
const CHAVE_SERVICO = "sb_secret_teste_ficticio";
type Chamada = { url: string; metodo: string; auth: string | null; apikey: string | null };
let chamadas: Chamada[] = [];

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  if (!url.startsWith(URL_SB)) throw new Error("rede externa não permitida no teste");
  const caminho = decodeURIComponent(url.slice(URL_SB.length));
  chamadas.push({
    url: caminho,
    metodo: init?.method ?? "GET",
    auth: headers.get("authorization"),
    apikey: headers.get("apikey"),
  });
  const r = bancoFalso(caminho, headers.get("authorization"), headers.get("apikey"));
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- createServerFn: guarda + handler reais
// Revisão 1: a guarda NÃO é simulada. createServerFn roda, em ordem, os middlewares que a ROTA
// registrou em .middleware([...]) — aqui o requireSupabaseAuth de verdade, que lê o cabeçalho do
// pedido (getRequest), confere o JWT (getClaims → /auth/v1/user na rede falsa) e monta o contexto.
// Se a rota deixar de registrar a guarda, o handler roda sem contexto e o teste sem login quebra.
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
// service_role real (supabase-js), mesma rede falsa.
vi.mock("@/integrations/supabase/client.server", async () => {
  const { createClient: cc } = await import("@supabase/supabase-js");
  return {
    supabaseAdmin: cc(URL_SB, CHAVE_SERVICO, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** Pedido HTTP de quem chama: com JWT fictício (HS256, sem segredo real) ou sem cabeçalho. */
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
  pedidoAtual = new Request(`${URL_SB}/_serverFn/encaixesDoMural`, { method: "POST", headers });
}
const subDoJwt = (auth: string | null) => {
  const p = auth?.replace(/^Bearer\s+/i, "").split(".")[1];
  if (!p) return null;
  try {
    return (JSON.parse(Buffer.from(p, "base64url").toString()) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
};

const { encaixesDoMural } = await import("@/lib/oportunidades-encaixes.functions");
type Resultado = {
  grupo: Record<string, { id: string; nivel: string }[]>;
  equipe: Record<string, { id: string; nivel: string; [k: string]: unknown }[]>;
};
const chamar = encaixesDoMural as unknown as () => Promise<Resultado>;

// ---------------------------------------------------------------- dados fictícios
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const U = {
  autorProcura: "a0000000-0000-4000-8000-000000000001",
  autorOferta: "a0000000-0000-4000-8000-000000000002",
  donoCaptacao: "a0000000-0000-4000-8000-000000000003",
  gestor: "a0000000-0000-4000-8000-000000000004",
  admin: "a0000000-0000-4000-8000-000000000005",
  tl: "a0000000-0000-4000-8000-000000000006",
  corretorFora: "a0000000-0000-4000-8000-000000000007",
  contratos: "a0000000-0000-4000-8000-000000000008",
  vistoria: "a0000000-0000-4000-8000-000000000009",
  outraImob: "b0000000-0000-4000-8000-000000000001",
};
// O que opportunity_viewer devolve para cada JWT (staff = opportunity_is_staff no banco).
const VIEWER: Record<string, { org_id: string; is_staff: boolean }> = {
  [U.autorProcura]: { org_id: ORG_A, is_staff: false },
  [U.autorOferta]: { org_id: ORG_A, is_staff: false },
  [U.donoCaptacao]: { org_id: ORG_A, is_staff: false },
  [U.gestor]: { org_id: ORG_A, is_staff: true },
  [U.admin]: { org_id: ORG_A, is_staff: true },
  [U.tl]: { org_id: ORG_A, is_staff: true },
  [U.corretorFora]: { org_id: ORG_A, is_staff: false },
  [U.contratos]: { org_id: ORG_A, is_staff: false },
  [U.vistoria]: { org_id: ORG_A, is_staff: false },
  [U.outraImob]: { org_id: ORG_B, is_staff: false },
};
const P = "c0000000-0000-4000-8000-000000000001";
const O = "c0000000-0000-4000-8000-000000000002";
const C = "d0000000-0000-4000-8000-000000000003";
const PB = "e0000000-0000-4000-8000-000000000001";
const OB = "e0000000-0000-4000-8000-000000000002";
const haUmaHora = () => new Date(Date.now() - 3_600_000).toISOString();

const linhas = (): Record<string, Record<string, unknown>[]> => ({
  opportunity_posts: [
    // Procura SEM teto, bairro específico, 3 quartos (org A).
    {
      organization_id: ORG_A,
      id: P,
      kind: "procura",
      tipo: "Casa",
      finalidade: "Venda",
      bairro: "Mangal",
      valor_min: null,
      valor_max: null,
      valor: null,
      corretor: "Ana Fictícia",
      texto: "Alguém com casa 3 quartos no Mangal?",
      posted_at: haUmaHora(),
      author_profile_id: U.autorProcura,
    },
    {
      organization_id: ORG_A,
      id: O,
      kind: "oferta",
      tipo: "Casa",
      finalidade: "Venda",
      bairro: "Mangal",
      valor_min: null,
      valor_max: null,
      valor: "1100000",
      corretor: "Bruno Fictício",
      texto: "Casa à venda no Mangal, 3 dorms",
      posted_at: haUmaHora(),
      author_profile_id: U.autorOferta,
    },
    // Org B: mesmo par, outra imobiliária (o usuário de B vê os da B, nunca os da A).
    {
      organization_id: ORG_B,
      id: PB,
      kind: "procura",
      tipo: "Casa",
      finalidade: "Venda",
      bairro: "Mangal",
      valor_min: null,
      valor_max: null,
      valor: null,
      corretor: "Gil Fictício",
      texto: "Casa 3 quartos no Mangal?",
      posted_at: haUmaHora(),
      author_profile_id: U.outraImob, // controle: vê o par da PRÓPRIA org
    },
    {
      organization_id: ORG_B,
      id: OB,
      kind: "oferta",
      tipo: "Casa",
      finalidade: "Venda",
      bairro: "Mangal",
      valor_min: null,
      valor_max: null,
      valor: "900000",
      corretor: "Hugo Fictício",
      texto: "Casa 3 dorms no Mangal",
      posted_at: haUmaHora(),
      author_profile_id: "b0000000-0000-4000-8000-000000000008",
    },
  ],
  exclusive_captures: [
    {
      organization_id: ORG_A,
      id: C,
      captor_id: U.donoCaptacao,
      broker_name: "Caio Fictício",
      tipo_imovel: "Casa",
      bairro: "Mangal",
      municipio: "Sorocaba",
      valor_imovel: "1.100.000,00",
      quartos: "3",
    },
  ],
  opportunity_hidden_pairs: [],
  profiles: [],
});

/** Banco falso: viewer pelo JWT; tabelas só com service_role e filtradas por organization_id. */
function bancoFalso(caminho: string, auth: string | null, apikey: string | null) {
  // GoTrue: getClaims com HS256 confere o token aqui (o middleware real chama).
  if (caminho.startsWith("/auth/v1/user")) {
    const sub = subDoJwt(auth);
    return sub && VIEWER[sub]
      ? { status: 200, body: { id: sub, aud: "authenticated", role: "authenticated" } }
      : { status: 401, body: { code: 401, msg: "invalid JWT" } };
  }
  if (caminho.startsWith("/rest/v1/rpc/opportunity_viewer")) {
    const v = VIEWER[subDoJwt(auth) ?? ""];
    return { status: 200, body: v ? [v] : [] };
  }
  const m = caminho.match(/^\/rest\/v1\/(\w+)\?(.*)$/);
  if (m) {
    if (apikey !== CHAVE_SERVICO) return { status: 401, body: { code: "42501" } };
    const org = new URLSearchParams(m[2]).get("organization_id")?.replace(/^eq\./, "");
    if (!org) return { status: 400, body: { message: "sem filtro de organização" } };
    const corpo = (linhas()[m[1]] ?? [])
      .filter((l) => l.organization_id === org)
      .map(({ organization_id: _o, ...resto }) => resto);
    return { status: 200, body: corpo };
  }
  return { status: 404, body: {} };
}

// ---------------------------------------------------------------- matriz do selo 💡 (SPEC §6)
type Linha = { papel: string; uid: string | null; espera: "vê" | "não vê" | "erro" };
const MATRIZ: Linha[] = [
  { papel: "autor da procura", uid: U.autorProcura, espera: "vê" },
  { papel: "autor da oferta", uid: U.autorOferta, espera: "vê" },
  { papel: "dono da captação", uid: U.donoCaptacao, espera: "vê" },
  { papel: "gestor", uid: U.gestor, espera: "vê" },
  { papel: "admin", uid: U.admin, espera: "vê" },
  { papel: "TL/coordenador", uid: U.tl, espera: "vê" },
  { papel: "corretor não envolvido", uid: U.corretorFora, espera: "não vê" },
  { papel: "contratos", uid: U.contratos, espera: "não vê" },
  { papel: "vistoria", uid: U.vistoria, espera: "não vê" },
  { papel: "corretor de outra imobiliária", uid: U.outraImob, espera: "não vê" },
  { papel: "sem login", uid: null, espera: "erro" },
];
const TOTAL_ESPERADO = MATRIZ.length + 1; // 11 células + "o corpo traz nivel" = 12
let executados = 0;
afterAll(() => expect(executados).toBe(TOTAL_ESPERADO));

beforeEach(() => {
  chamadas = [];
  fetchFalso.mockClear();
});

/** Ids de pares da org A que aparecem no resultado (qualquer chave ou alvo). */
const idsDaOrgA = (r: Resultado) =>
  [
    ...Object.keys(r.grupo),
    ...Object.values(r.grupo).flatMap((l) => l.map((x) => x.id)),
    ...Object.keys(r.equipe),
    ...Object.values(r.equipe).flatMap((l) => l.map((x) => x.id)),
  ].filter((id) => [P, O, C].includes(id));

describe("encaixesDoMural — rota real × matriz do selo 💡 sem faixa de valor", () => {
  for (const l of MATRIZ) {
    it(`${l.espera.toUpperCase()}: ${l.papel}`, async () => {
      executados++;
      loginComo(l.uid);
      if (l.espera === "erro") {
        // A rota registrou a guarda de login REAL (mesmo objeto exportado pelo middleware).
        const { requireSupabaseAuth } = await import("@/integrations/supabase/auth-middleware");
        expect(registrados).toContain(requireSupabaseAuth);
        await expect(chamar()).rejects.toThrow(/Unauthorized: No authorization header/);
        expect(chamadas).toHaveLength(0); // zero leituras: nem Auth, nem RPC, nem tabelas
        expect(fetchFalso).not.toHaveBeenCalled();
        return;
      }
      const r = await chamar();
      // opportunity_viewer foi chamado com o JWT de QUEM AGE (não service_role).
      const viewer = chamadas.find((c) => c.url.startsWith("/rest/v1/rpc/opportunity_viewer"));
      expect(subDoJwt(viewer?.auth ?? null)).toBe(l.uid);
      if (l.espera === "vê") {
        const quem = l.uid!;
        if (quem !== U.donoCaptacao) {
          expect(r.grupo[P]).toEqual([{ id: O, nivel: "sem_valor" }]);
          expect(r.grupo[O]).toEqual([{ id: P, nivel: "sem_valor" }]);
        } else expect(r.grupo).toEqual({});
        if (quem !== U.autorOferta)
          expect(r.equipe[P]?.map((c) => [c.id, c.nivel])).toEqual([[C, "sem_valor"]]);
        else expect(r.equipe).toEqual({});
      } else {
        expect(idsDaOrgA(r)).toEqual([]); // efeito ausente: nenhum par da org A devolvido
        if (l.uid === U.outraImob) {
          // As leituras de service_role foram TODAS filtradas pela org B.
          const tabelas = chamadas.filter((c) => c.apikey === CHAVE_SERVICO);
          expect(tabelas.length).toBeGreaterThan(0);
          expect(tabelas.every((c) => c.url.includes(`organization_id=eq.${ORG_B}`))).toBe(true);
          expect(r.grupo[PB]).toEqual([{ id: OB, nivel: "sem_valor" }]);
        } else expect(r).toEqual({ grupo: {}, equipe: {} });
      }
    });
  }

  it("o corpo traz `nivel` em cada par (e nenhum captor_id nem autor)", async () => {
    executados++;
    loginComo(U.gestor);
    const r = await chamar();
    const pares = [...Object.values(r.grupo).flat(), ...Object.values(r.equipe).flat()];
    expect(pares.length).toBe(3);
    expect(pares.every((x) => x.nivel === "sem_valor" || x.nivel === "completo")).toBe(true);
    const json = JSON.stringify(r);
    expect(json).not.toContain("captor_id");
    expect(json).not.toContain("author_profile_id");
    expect(json).not.toContain(U.donoCaptacao);
  });
});
