/**
 * F2 "Ações de divulgação" (SPEC t_68259b16 §8 casos 19 e 20, cartão t_a080a254) — ROTA REAL da IA
 * (suggestOwnerRecommendation, src/lib/owner-feedback.functions.ts) pelo modelo do kit
 * `fabrica/kit-testes/modelo-rota-real.test.ts`:
 *   - server function e validador REAIS; supabase-js REAL (createClient); só o `fetch` é falso e registra cada
 *     chamada com o JWT de quem age;
 *   - o "banco" falso devolve, por JWT, o que a RLS de produção devolve em listing_paid_traffic_entries
 *     (owner_feedback_can_edit: R/G/A da imobiliária A veem; outro corretor e outra imobiliária, nada) e
 *     respeita o `select` pedido (coluna fora do select não vem), como o PostgREST.
 * Total: 2 its (19 e 20); a matriz R/G/A/O/X fica dentro do 19, com o total conferido no afterAll.
 * Dados sintéticos; sentinelas de investimento (98765,43) e observação ("NOTA-INTERNA-XYZ").
 */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = { url: string; metodo: string; auth: string | null };
let chamadas: Chamada[] = [];
let geminiCorpos: string[] = [];

const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const U = {
  R: "a0000000-0000-4000-8000-000000000001", // corretor responsável
  G: "a0000000-0000-4000-8000-000000000002", // gestor/TL dele
  A: "a0000000-0000-4000-8000-000000000003", // admin da imobiliária
  O: "a0000000-0000-4000-8000-000000000004", // outro corretor
  X: "b0000000-0000-4000-8000-000000000001", // outra imobiliária
  V: "a0000000-0000-4000-8000-000000000005", // só Locação, sem R/G/A
};
const PODE = new Set([U.R, U.G, U.A]); // owner_feedback_can_edit(listing_code) = true
const COD = "630601001-12";
const LINHAS_BANCO = [
  {
    id: "p1",
    listing_code: COD,
    code_key: COD,
    org: ORG_A,
    canal: "panfletagem",
    canal_descricao: null,
    inicio: "2026-12-01",
    fim: "2026-12-07",
    visualizacoes: 500,
    contatos: 3,
    investimento: 98765.43,
    observacao: "NOTA-INTERNA-XYZ",
    created_at: "2026-12-08T12:00:00Z",
  },
  {
    id: "p2",
    listing_code: COD,
    code_key: COD,
    org: ORG_A,
    canal: "meta",
    canal_descricao: null,
    inicio: "2026-12-01",
    fim: "2026-12-07",
    visualizacoes: 1200,
    contatos: 3,
    investimento: 98765.43,
    observacao: "NOTA-INTERNA-XYZ",
    created_at: "2026-12-08T12:00:00Z",
  },
];

let linhasAtuais: Array<
  Omit<(typeof LINHAS_BANCO)[number], "canal_descricao"> & { canal_descricao: string | null }
> = LINHAS_BANCO;
let falharPagina = false;
const subDoJwt = (jwt: string | null) => jwt?.split(".")[1] ?? null;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    geminiCorpos.push(String(init?.body ?? ""));
    return json(200, {
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              { text: "A panfletagem trouxe contatos e seguimos acompanhando os interessados." },
            ],
          },
        },
      ],
    });
  }
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const jwt = headers.get("authorization");
  const caminho = url.slice(URL_SB.length);
  chamadas.push({ url: caminho, metodo: init?.method ?? "GET", auth: jwt });
  const uid = subDoJwt(jwt);
  if (caminho.startsWith("/rest/v1/portal_listing_snapshots")) return json(200, []);
  if (caminho.startsWith("/rest/v1/listing_paid_traffic_entries")) {
    const sp = new URL(url).searchParams;
    const cols = (sp.get("select") ?? "").split(",");
    const key = (sp.get("code_key") ?? "").replace(/^eq\./, "");
    const vis = uid && PODE.has(uid) ? linhasAtuais.filter((r) => r.code_key === key) : [];
    const inicio = Number(sp.get("offset") ?? 0);
    const limite = Number(sp.get("limit") ?? vis.length);
    if (falharPagina && inicio > 0)
      return json(503, { code: "PGRST503", message: "falha sintética" });
    return json(
      200,
      vis
        .slice(inicio, inicio + limite)
        .map((r) =>
          Object.fromEntries(cols.map((c) => [c, (r as Record<string, unknown>)[c] ?? null])),
        ),
    );
  }
  return json(404, { code: "PGRST202", message: "não simulado" });
});
vi.stubGlobal("fetch", fetchFalso);
vi.stubEnv("GEMINI_API_KEY", "chave-ficticia-de-teste");
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

let contextoAtual: { supabase: unknown; userId: string; claims: Record<string, unknown> } | null =
  null;
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    const b = {
      middleware: () => b,
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data: unknown }) => {
          if (!contextoAtual) throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validar(data), context: contextoAtual });
        },
    };
    return b;
  },
}));

function loginComo(userId: string | null) {
  if (!userId) return (contextoAtual = null);
  const jwt = `cabecalho.${userId}.assinatura`;
  contextoAtual = {
    userId,
    claims: { sub: userId, role: "authenticated" },
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: { Authorization: `Bearer ${jwt}` },
        fetch: fetchFalso as unknown as typeof fetch,
      },
    }),
  };
}

const { suggestOwnerRecommendation } = await import("@/lib/owner-feedback.functions");
const { PAID_SELECT_OWNER } = await import("@/lib/paid-traffic");
const chamar = suggestOwnerRecommendation as unknown as (a: {
  data: unknown;
}) => Promise<{ ok: boolean; text?: string; error?: string }>;
const DADOS = { code: COD, periodo: { de: "2026-12-01", ate: "2026-12-31" } };

const MATRIZ: Array<{ papel: string; uid: string; ve: boolean }> = [
  { papel: "R corretor responsável", uid: U.R, ve: true },
  { papel: "G gestor/TL dele", uid: U.G, ve: true },
  { papel: "A admin da imobiliária", uid: U.A, ve: true },
  { papel: "O outro corretor", uid: U.O, ve: false },
  { papel: "X outra imobiliária", uid: U.X, ve: false },
  { papel: "V só Locação", uid: U.V, ve: false },
];
let celulas = 0;
let executados = 0;
afterAll(() => {
  expect(executados).toBe(2);
  expect(celulas).toBe(MATRIZ.length);
});
beforeEach(() => {
  chamadas = [];
  geminiCorpos = [];
  linhasAtuais = LINHAS_BANCO;
  falharPagina = false;
});

describe("Ações de divulgação — rota real da IA (kit modelo-rota-real)", () => {
  it("§8.19 rota real pede só PAID_SELECT_OWNER e manda à IA uma linha por ação, sem investimento/observação (matriz R/G/A vê; O/X não)", async () => {
    executados++;
    for (const l of MATRIZ) {
      chamadas = [];
      geminiCorpos = [];
      loginComo(l.uid);
      const r = await chamar({ data: DADOS });
      const leitura = chamadas.filter((c) =>
        c.url.startsWith("/rest/v1/listing_paid_traffic_entries"),
      );
      expect(leitura, l.papel).toHaveLength(1);
      const sp = new URL(URL_SB + leitura[0].url).searchParams;
      expect(sp.get("select"), l.papel).toBe(PAID_SELECT_OWNER);
      expect(sp.get("select"), l.papel).not.toMatch(/investimento|observacao/);
      expect(sp.get("code_key"), l.papel).toBe(`eq.${COD}`);
      expect(leitura[0].metodo).toBe("GET"); // só leitura
      // Cliente do usuário (JWT de quem age), não service_role.
      expect(leitura[0].auth, l.papel).toContain(l.uid);
      if (l.ve) {
        expect(r.ok, l.papel).toBe(true);
        expect(geminiCorpos, l.papel).toHaveLength(1);
        const prompt = JSON.parse(geminiCorpos[0]).contents[0].parts[0].text as string;
        expect(prompt).toContain(
          "- Panfletagem (01/12 a 07/12): 500 panfletos entregues, 3 contatos",
        );
        expect(prompt).toContain("- Meta Ads (01/12 a 07/12): 1.200 visualizações, 3 contatos");
        expect(geminiCorpos[0]).not.toMatch(/98765|98\.765|NOTA-INTERNA|investimento"/);
        const sistema = JSON.parse(geminiCorpos[0]).systemInstruction.parts[0].text as string;
        expect(sistema).toContain("ações de divulgação");
      } else {
        // RLS não entrega nada: sem número para analisar, a IA nem é chamada.
        expect(r, l.papel).toEqual({
          ok: false,
          error: "Sem números confirmados para a IA analisar.",
        });
        expect(geminiCorpos, l.papel).toHaveLength(0);
      }
      celulas++;
    }
    // A resposta HTTP aplica offset/limit: a última ação, além da primeira página,
    // precisa chegar ao prompt; uma ação que cruza o fim do relatório não entra.
    linhasAtuais = [
      { ...LINHAS_BANCO[0], id: "fora", inicio: "2026-12-30", fim: "2027-01-01", contatos: 999 },
      ...Array.from({ length: 500 }, (_, i) => ({
        ...LINHAS_BANCO[0],
        id: `acao-${String(i).padStart(3, "0")}`,
        contatos: 1,
      })),
      {
        ...LINHAS_BANCO[0],
        id: "ultima",
        canal: "outro",
        canal_descricao: "MarcoFinalXYZ",
        contatos: 7,
      },
    ];
    loginComo(U.R);
    chamadas = [];
    geminiCorpos = [];
    expect((await chamar({ data: DADOS })).ok).toBe(true);
    const paginas = chamadas.filter((c) =>
      c.url.startsWith("/rest/v1/listing_paid_traffic_entries"),
    );
    expect(paginas.length).toBeGreaterThan(1);
    expect(geminiCorpos).toHaveLength(1);
    const prompt = JSON.parse(geminiCorpos[0]).contents[0].parts[0].text as string;
    expect(prompt).toContain("MarcoFinalXYZ (01/12 a 07/12): 500 pessoas alcançadas, 7 contatos");
    expect((prompt.match(/500 panfletos entregues, 1 contato/g) ?? []).length).toBe(500);
    expect((prompt.match(/pessoas alcançadas, 7 contatos/g) ?? []).length).toBe(1);
    expect(prompt).not.toContain("999 contatos");
    // Uma página indisponível não pode enviar à IA um resumo parcial como se estivesse completo.
    falharPagina = true;
    chamadas = [];
    geminiCorpos = [];
    const erro = await chamar({ data: DADOS });
    expect(erro.ok).toBe(false);
    expect(erro.error).toMatch(/ações de divulgação|números/i);
    expect(geminiCorpos).toHaveLength(0);
  });

  it("§8.20 mesma rota sem login: recusa e nada é chamado (banco nem IA)", async () => {
    executados++;
    loginComo(null);
    await expect(chamar({ data: DADOS })).rejects.toThrow(/Unauthorized/);
    expect(chamadas).toHaveLength(0);
    expect(geminiCorpos).toHaveLength(0);
  });
});
