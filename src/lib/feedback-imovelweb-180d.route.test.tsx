// @vitest-environment jsdom
/**
 * F3 (t_5b6cc20a, SPEC t_0bc8ce51 §5/§7/§12): cartão do Imovelweb no Feedback MAX com "Últimos 180 dias" e
 * "Total no Imovelweb". Modelo do kit `fabrica/kit-testes/modelo-rota-real.test.ts`:
 *   - a TELA é a real (FeedbackPage de src/routes/_authenticated/feedback.tsx, com Review, histórico etc.);
 *   - o supabase-js é o real (createClient); só o `fetch` é falso e registra cada chamada com o JWT;
 *   - o "banco" falso devolve por JWT o que a RLS de produção devolve (portal_snap_read / portal_runs_admin_read,
 *     provadas na suíte SQL da F1, N=31). Aqui se prova o que a TELA faz com o que recebe.
 * N = 22 da spec = 10 células de acesso (§7) + 12 regras (§12 F3). Mais 1 da flag de contatos (decisão de Denis
 * 11/12, nº 3, posterior à spec: "constante pronta e testada nos dois estados"), 1 do ajuste de Denis 12/12
 * (t_19d86a81: nenhum texto de falha/desatualização, variantes 4+23 sem número parcial) e 1 sentinela que confere
 * o total (como no modelo do kit) = 25 its. Os 22 da spec não foram fundidos nem cortados.
 * Ajuste 12/12 (t_19d86a81): R8, R9, R10 e a matriz §7 deixaram de esperar a faixa/aviso; a tela não lê mais
 * portal_collection_runs nem chama server function de sinal de coleta.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = { url: string; auth: string | null };
const st = vi.hoisted(() => ({
  uid: null as string | null,
  roles: [] as string[],
  client: null as unknown,
  pendentes: [] as Promise<unknown>[],
}));
let chamadas: Chamada[] = [];

const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const U = {
  admin: "a0000000-0000-4000-8000-000000000001",
  gestorLider: "a0000000-0000-4000-8000-000000000002",
  gestorSemVinculo: "a0000000-0000-4000-8000-000000000003",
  dono: "a0000000-0000-4000-8000-000000000004",
  outroCorretor: "a0000000-0000-4000-8000-000000000005",
  contratos: "a0000000-0000-4000-8000-000000000006",
  locacao: "a0000000-0000-4000-8000-000000000007",
  vistoria: "a0000000-0000-4000-8000-000000000008",
  adminOrgB: "b0000000-0000-4000-8000-000000000001",
};
const ORG_DE: Record<string, string> = Object.fromEntries(
  Object.values(U).map((id) => [id, id.startsWith("b") ? ORG_B : ORG_A]),
);
const LIDERADOS: Record<string, string[]> = { [U.gestorLider]: [U.dono] };
const ADMINS = new Set([U.admin, U.adminOrgB]);

const COD = "630601001-12"; // anúncio fictício do corretor dono
const COD_OUTRO = "630601002-34"; // anúncio fictício do outro corretor
type Linha = Record<string, unknown> & { broker_id: string; org: string; portal: string };
let snapshots: Linha[] = [];
let runs: Array<Record<string, unknown> & { org: string }> = [];

const base30 = {
  window_kind: "last30",
  window_from: "2026-11-08",
  window_to: "2026-12-07",
  impressions: 1840,
  views: 55,
  contacts: 2,
  error: null,
};
const novas = {
  views_180d: 416,
  impressions_180d: 9000,
  contacts_180d: 7,
  window_180_from: "2026-06-11",
  window_180_to: "2026-12-08",
  error_180d: null,
  views_total: 1231,
  impressions_total: 20000,
  contacts_total: 21,
  error_total: null,
};
const iw = (p: Record<string, unknown> = {}): Linha => ({
  portal: "imovelweb",
  collected_on: "2026-12-08",
  listing_code: COD,
  broker_id: U.dono,
  org: ORG_A,
  ...base30,
  ...novas,
  ...p,
});
const zap = (): Linha => ({
  portal: "zap",
  collected_on: "2026-12-08",
  listing_code: COD,
  broker_id: U.dono,
  org: ORG_A,
  window_kind: "cumulative",
  window_from: null,
  window_to: null,
  impressions: null,
  views: 777,
  contacts: 9,
  error: null,
});

/** RLS de produção (portal_snap_read + org_isolation), igual à matriz §7 provada na F1. */
function rlsSnapshots(uid: string | null): Linha[] {
  if (!uid) return [];
  const org = ORG_DE[uid];
  return snapshots.filter(
    (r) =>
      r.org === org &&
      (r.broker_id === uid || ADMINS.has(uid) || (LIDERADOS[uid] ?? []).includes(r.broker_id)),
  );
}

/** Filtros do PostgREST que a tela usa (eq/gte/lt/like), aplicados como o banco aplicaria. */
function filtrar<T extends Record<string, unknown>>(rows: T[], url: string): T[] {
  const ps = new URL(url).searchParams;
  let out = rows;
  for (const [col, v] of ps.entries()) {
    if (["select", "order", "limit", "offset"].includes(col)) continue;
    const [op, ...resto] = v.split(".");
    const alvo = resto.join(".");
    const val = (r: T) => String(r[col === "organization_id" ? "org" : col] ?? "");
    if (op === "eq") out = out.filter((r) => val(r) === alvo);
    else if (op === "gte") out = out.filter((r) => val(r) >= alvo);
    else if (op === "lt") out = out.filter((r) => val(r) < alvo);
    else if (op === "like") out = out.filter((r) => val(r).startsWith(alvo.replace(/[%*]$/, "")));
    else throw new Error(`filtro não simulado: ${col}=${v}`);
  }
  const ordem = ps.get("order");
  if (ordem?.startsWith("collected_on.desc"))
    out = [...out].sort((a, b) => String(b.collected_on).localeCompare(String(a.collected_on)));
  const lim = Number(ps.get("limit") ?? "0");
  return lim ? out.slice(0, lim) : out;
}
const SERVICO = "sb_secret_teste_ficticio"; // chave de servidor fictícia (supabaseAdmin da server function)
let xmlAtivo: string[] = []; // códigos de venda ativos no XML (feedback_xml_base)

/** Geração do caso atual: um cliente de um caso anterior (tela já desmontada, efeito em voo) não entra no
 * registro de chamadas deste caso. Sem isso a matriz §7 lia o JWT do papel anterior de forma intermitente
 * (falhava também na main). Chamadas do cliente do caso atual — com qualquer JWT — continuam registradas. */
let geracao = 0;
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit, g?: number) => {
  const url = String(input instanceof Request ? input.url : input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const jwt = headers.get("authorization");
  const caminho = url.slice(URL_SB.length);
  if (g === undefined || g === geracao) chamadas.push({ url: caminho, auth: jwt });
  const servico = Boolean(jwt?.includes(SERVICO));
  const uid = servico ? null : (jwt?.split(".")[1] ?? null);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (caminho.startsWith("/rest/v1/portal_listing_snapshots")) {
    const sel = new URL(url).searchParams.get("select") ?? "";
    const cols = sel.split(",");
    return json(
      200,
      filtrar(rlsSnapshots(uid), url).map((r) =>
        Object.fromEntries(cols.map((c) => [c, r[c] ?? null])),
      ),
    );
  }
  if (caminho.startsWith("/rest/v1/portal_collection_runs")) {
    // portal_runs_admin_read: só administração da própria imobiliária; o servidor (service_role) lê tudo
    // e filtra pela imobiliária que pediu.
    const vis = servico
      ? runs
      : uid && ADMINS.has(uid)
        ? runs.filter((r) => r.org === ORG_DE[uid])
        : [];
    return json(
      200,
      filtrar(vis, url).map(({ org: _o, ...r }) => r),
    );
  }
  if (caminho.startsWith("/rest/v1/rpc/current_org_id")) return json(200, uid ? ORG_DE[uid] : null);
  if (caminho.startsWith("/rest/v1/rpc/owner_feedback_enabled")) return json(200, Boolean(uid));
  if (caminho.startsWith("/rest/v1/rpc/feedback_xml_base") && xmlAtivo.length)
    return json(
      200,
      uid
        ? xmlAtivo.map((code) => ({
            code,
            code_key: code,
            broker_id: U.dono,
            corretor_xml: null,
          }))
        : [],
    );
  if (caminho.startsWith("/rest/v1/rpc/")) return json(404, { code: "PGRST202", message: "x" });
  return json(200, []);
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- módulos de ambiente (não são a regra)
// createServerFn do kit: roda o validador e o handler REAIS; o contexto é o que requireSupabaseAuth monta em
// produção ({ supabase do usuário, userId }). Sem login = o middleware real lança antes do handler.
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
        async (arg?: { data?: unknown }) => {
          if (!st.uid) throw new Error("Unauthorized: No authorization header provided");
          const p = Promise.resolve(
            h({
              data: validar(arg?.data),
              context: { supabase: st.client, userId: st.uid, claims: { sub: st.uid } },
            }),
          );
          st.pendentes.push(p.catch(() => {}));
          return p;
        },
    };
    return b;
  },
}));
// supabaseAdmin da server function: supabase-js REAL com chave de servidor fictícia (o fetch falso lê tudo).
vi.mock("@/integrations/supabase/client.server", async () => {
  const { createClient: cc } = await import("@supabase/supabase-js");
  return {
    supabaseAdmin: cc("https://exemplo-teste.supabase.co", "sb_secret_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: { Authorization: "Bearer sb_secret_teste_ficticio" },
        fetch: (...a: Parameters<typeof fetch>) => globalThis.fetch(...a),
      },
    }),
  };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    useSearch: () => ({}),
  }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  redirect: (x: unknown) => Object.assign(new Error("redirect"), { destino: x }),
}));
// Cliente do usuário: supabase-js REAL, chave pública fictícia, JWT de quem está logado.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => Reflect.get(st.client as object, k, st.client) }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: st.uid ? { id: st.uid } : null,
    hasAny: (r: string[]) => r.some((x) => st.roles.includes(x)),
  }),
}));

function loginComo(uid: string | null, roles: string[]) {
  st.uid = uid;
  st.roles = roles;
  const g = geracao;
  st.client = createClient(URL_SB, "sb_publishable_teste_ficticio", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: uid ? { Authorization: `Bearer cabecalho.${uid}.assinatura` } : {},
      fetch: ((i: RequestInfo | URL, init?: RequestInit) =>
        fetchFalso(i, init, g)) as unknown as typeof fetch,
    },
  }) as SupabaseClient;
}

// Rota REAL, importada depois dos vi.mock.
const { Route } = await import("@/routes/_authenticated/feedback");
const og = await import("@/lib/owner-feedback");
const Pagina = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;
const beforeLoad = (Route as unknown as { options: { beforeLoad: () => Promise<void> } }).options
  .beforeLoad;

/** Abre a tela e o anúncio; devolve o cartão do Imovelweb (ou null se o anúncio não aparece). */
async function abrirCartao(codigo = COD): Promise<HTMLElement | null> {
  render(<Pagina />);
  await waitFor(() => expect(screen.queryByLabelText("Carregando imóveis")).toBeNull());
  const botao = screen.queryAllByRole("button").find((b) => b.textContent?.includes(codigo));
  if (!botao) return null;
  fireEvent.click(botao);
  await screen.findByText(`Imóvel ${codigo}`, { exact: false });
  const card = screen.getAllByText("Imovelweb").find((e) => e.className.includes("font-medium"));
  return (card?.parentElement as HTMLElement) ?? null;
}

let executados = 0;
const N_SPEC = 22; // 10 células da §7 + 12 regras da §12 F3
const N_30D = 7; // t_bb5100d2: C1–C7 (30 dias quando não há 180d/total)
const TOTAL_ESPERADO =
  N_SPEC + 1 /* flag de contatos */ + 1 /* ajuste 12/12 */ + N_30D + 1; /* sentinela */
/** Qualquer texto de falha de coleta, conexão/sessão ou dado desatualizado (ajuste de Denis 12/12). */
const PROIBIDO =
  /sem atualiza|desatualiz|atualizad|falh|erro|conex|sess[aã]o|chrome|vnc|9224|ocultad|resolvendo|vencid|antig|HTTP \d|mais de \d+ dias/i;
const MSG_TECNICA = "Imovelweb: sessão caiu no Chrome 9224; Denis precisa entrar pelo VNC";
/** Nenhuma leitura de portal_collection_runs (nem com JWT, nem pelo servidor) em nenhum papel. */
const leuRuns = () => chamadas.some((x) => x.url.startsWith("/rest/v1/portal_collection_runs"));
beforeEach(() => {
  geracao++;
  chamadas = [];
  snapshots = [
    iw(),
    zap(),
    iw({ listing_code: COD_OUTRO, broker_id: U.outroCorretor, views_180d: 999, views_total: 5555 }),
  ];
  runs = [
    { org: ORG_A, portal: "imovelweb", collected_on: "2026-12-08", status: "ok", message: null },
  ];
  xmlAtivo = [];
  // Só o relógio (Date) é fixado: 12/12/2026 12:00 em São Paulo.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
});
/** Desmonta a tela e espera as server functions em andamento (não deixa chamada de um caso vazar no outro). */
async function limpar() {
  cleanup();
  await Promise.all(st.pendentes.splice(0));
}
afterEach(async () => {
  await limpar();
  vi.useRealTimers();
});

// ---------------------------------------------------------------- matriz §7 (10 papéis)
type Cel = { papel: string; uid: string | null; roles: string[]; espera: "vê" | "não vê" };
const MATRIZ: Cel[] = [
  { papel: "admin", uid: U.admin, roles: ["admin"], espera: "vê" },
  { papel: "gestor/TL do liderado", uid: U.gestorLider, roles: ["gestor"], espera: "vê" },
  {
    papel: "gestor/TL sem vínculo",
    uid: U.gestorSemVinculo,
    roles: ["team_leader"],
    espera: "não vê",
  },
  { papel: "corretor dono", uid: U.dono, roles: ["corretor"], espera: "vê" },
  { papel: "outro corretor", uid: U.outroCorretor, roles: ["corretor"], espera: "não vê" },
  { papel: "contratos", uid: U.contratos, roles: ["juridico"], espera: "não vê" },
  { papel: "corretor da locação", uid: U.locacao, roles: ["locacao"], espera: "não vê" },
  { papel: "vistoria", uid: U.vistoria, roles: ["staff"], espera: "não vê" },
  {
    papel: "outra imobiliária (admin da org B)",
    uid: U.adminOrgB,
    roles: ["admin"],
    espera: "não vê",
  },
];

describe("Feedback MAX — cartão Imovelweb 180 dias/total × matriz de acesso (§7)", () => {
  for (const c of MATRIZ) {
    it(`${c.espera === "vê" ? "VÊ" : "NÃO VÊ"}: ${c.papel}`, async () => {
      executados++;
      loginComo(c.uid, c.roles);
      const card = await abrirCartao();
      // A leitura foi feita com o JWT de quem age (nunca service_role) e pediu as colunas novas.
      const leitura = chamadas.find((x) => x.url.startsWith("/rest/v1/portal_listing_snapshots"));
      expect(leitura?.auth).toContain(c.uid!);
      expect(leitura?.url).toContain("views_180d");
      if (c.espera === "vê") {
        expect(card).not.toBeNull();
        expect(within(card!).getByText("416")).toBeTruthy();
        expect(within(card!).getByText("1.231")).toBeTruthy();
      } else {
        expect(card).toBeNull();
        expect(screen.queryByText("416")).toBeNull();
        expect(screen.queryByText("1.231")).toBeNull();
        expect(screen.queryByText("Últimos 180 dias")).toBeNull();
      }
      // Ajuste 12/12: a tela não pede a situação das coletas para nenhum papel (nem admin) e não mostra aviso.
      await new Promise((r) => setTimeout(r, 0));
      expect(leuRuns()).toBe(false);
      if (card) expect(card.textContent).not.toMatch(PROIBIDO);
    });
  }

  it("NÃO VÊ: sem login (guarda da rota redireciona; tela não lê nada)", async () => {
    executados++;
    loginComo(null, []);
    await expect(beforeLoad()).rejects.toThrow("redirect");
    render(<Pagina />);
    expect(screen.queryByText("Últimos 180 dias")).toBeNull();
    expect(chamadas.some((x) => x.url.startsWith("/rest/v1/portal_listing_snapshots"))).toBe(false);
    expect(leuRuns()).toBe(false);
  });
});

describe("Feedback MAX — regras do cartão Imovelweb (§12 F3)", () => {
  it("R1 mostra os 180 dias (visualizações), nunca o número de 30 dias no lugar", async () => {
    executados++;
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const col = within(card).getByText("Últimos 180 dias").parentElement!;
    expect(within(col).getByText("416")).toBeTruthy();
    expect(within(col).getByText("visualizações")).toBeTruthy();
    expect(within(card).queryByText("55")).toBeNull();
  });

  it("R2 mostra o total no Imovelweb", async () => {
    executados++;
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const col = within(card).getByText("Total no Imovelweb").parentElement!;
    expect(within(col).getByText("1.231")).toBeTruthy();
  });

  it("R3 rótulos exatos; nunca 'desde a publicação' nem 'últimos 30 dias' no cartão", async () => {
    executados++;
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const rotulos = within(card)
      .getByTestId("imovelweb-janelas")
      .querySelectorAll(".text-xs.text-muted-foreground");
    expect(rotulos[0].textContent).toBe("Últimos 180 dias");
    expect(card.textContent).toContain("Total no Imovelweb");
    expect(card.textContent).not.toMatch(/desde a publica/i);
    expect(card.textContent).not.toMatch(/30 dias/);
  });

  it("R4 data da coleta 'Coletado em dd/mm/aaaa'", async () => {
    executados++;
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    expect(card.textContent).toContain("Coletado em 08/12/2026");
  });

  it("R5 180d nulo → 'sem dado' por extenso e o total continua", async () => {
    executados++;
    snapshots = [iw({ views_180d: null, impressions_180d: null, contacts_180d: null }), zap()];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const c180 = within(card).getByText("Últimos 180 dias").parentElement!;
    expect(within(c180).getByText("sem dado")).toBeTruthy();
    expect(within(c180).queryByText("55")).toBeNull();
    expect(
      within(within(card).getByText("Total no Imovelweb").parentElement!).getByText("1.231"),
    ).toBeTruthy();
  });

  // Ajuste t_bb5100d2 (decisão MAX Tecnologia, pedido t_ef437712): a linha antiga com 30 dias válido deixou de
  // ser "—" nos dois; agora mostra UMA coluna com rótulo próprio "Últimos 30 dias" — nunca o 30 dias DENTRO das
  // colunas 180d/total (regra 3 da SPEC continua). Sem nenhum número (nem 30 dias) segue "—" sem rodapé.
  it("R6 linha antiga (colunas novas nulas) → só a coluna 'Últimos 30 dias', nunca o 30 dias no lugar do 180d; sem número nenhum → '—'; uma só ausente segue com a outra", async () => {
    executados++;
    const antiga = Object.fromEntries(Object.keys(novas).map((k) => [k, null]));
    snapshots = [iw(antiga), zap()];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const janelas = within(card).getByTestId("imovelweb-janelas");
    expect(janelas.textContent).not.toMatch(/180 dias|Total no Imovelweb|—|sem dado/);
    expect(
      within(within(janelas).getByText("Últimos 30 dias").parentElement!).getByText("55"),
    ).toBeTruthy();
    expect(janelas.textContent).toContain("Coletado em 08/12/2026");
    expect(janelas.textContent).not.toMatch(PROIBIDO);
    // Linha antiga sem nenhum número (nem 30 dias): "—" nos dois, sem rodapé.
    await limpar();
    snapshots = [iw({ ...antiga, views: null, contacts: null, impressions: null }), zap()];
    const card0 = (await abrirCartao())!;
    const j0 = within(card0).getByTestId("imovelweb-janelas");
    expect(within(j0).getAllByText("—")).toHaveLength(2);
    expect(j0.textContent).not.toMatch(/Coletado em|30 dias/);
    // Controle: só o 180d ausente → o total da janela válida continua (e nunca o 30 dias no lugar).
    await limpar();
    snapshots = [iw({ views_180d: null, impressions_180d: null, contacts_180d: null }), zap()];
    const card2 = (await abrirCartao())!;
    const j2 = within(card2).getByTestId("imovelweb-janelas");
    expect(within(j2).getByText("1.231")).toBeTruthy();
    expect(within(j2).getByText("sem dado")).toBeTruthy();
    expect(within(j2).queryByText("—")).toBeNull();
    expect(j2.textContent).toContain("Coletado em 08/12/2026");
    expect(j2.textContent).not.toMatch(/\b55\b/);
  });

  it("R7 error_180d afeta só o 180d (total e data seguem)", async () => {
    executados++;
    snapshots = [
      iw({ views_180d: null, impressions_180d: null, contacts_180d: null, error_180d: "HTTP 500" }),
      zap(),
    ];
    loginComo(U.admin, ["admin"]);
    const card = (await abrirCartao())!;
    expect(
      within(within(card).getByText("Últimos 180 dias").parentElement!).getByText("sem dado"),
    ).toBeTruthy();
    expect(within(card).getByText("1.231")).toBeTruthy();
    expect(card.textContent).toContain("Coletado em 08/12/2026");
    expect(card.textContent).not.toMatch(PROIBIDO); // nem o "HTTP 500" para o admin
    // E o erro só do total também não derruba o 180d (cada número é independente).
    await limpar();
    snapshots = [
      iw({
        views_total: null,
        impressions_total: null,
        contacts_total: null,
        error_total: "HTTP 500",
      }),
    ];
    const card2 = (await abrirCartao())!;
    expect(within(card2).getByText("416")).toBeTruthy();
    expect(
      within(within(card2).getByText("Total no Imovelweb").parentElement!).getByText("sem dado"),
    ).toBeTruthy();
    // Defesa além do CHECK da F1: número que viesse junto com error_180d também vira "sem dado".
    const [l] = og.groupByListing([iw({ error_180d: "HTTP 500" }) as never]);
    expect(l.lines[0].janelas!.d180.views).toBeNull();
    expect(l.lines[0].janelas!.total.views).toBe(1231);
  });

  it("R8 coleta failed (sem snapshot novo) → admin, gestor e corretor veem os números com 'Coletado em', sem aviso; volta com ok", async () => {
    executados++;
    // Estado real: portal_mark_failed grava só portal_collection_runs; o último snapshot bom é o de 08/12.
    const falhou = () => {
      snapshots = [iw({ collected_on: "2026-12-08" }), zap()];
      runs = [
        {
          org: ORG_A,
          portal: "imovelweb",
          collected_on: "2026-12-08",
          status: "ok",
          message: null,
        },
        {
          org: ORG_A,
          portal: "imovelweb",
          collected_on: "2026-12-11",
          status: "failed",
          message: MSG_TECNICA,
        },
      ];
    };
    for (const [uid, roles] of [
      [U.admin, ["admin"]],
      [U.gestorLider, ["gestor"]],
      [U.dono, ["corretor"]],
    ] as const) {
      await limpar();
      falhou();
      loginComo(uid, [...roles]);
      const card = (await abrirCartao())!;
      expect(within(card).getByText("416")).toBeTruthy();
      expect(within(card).getByText("1.231")).toBeTruthy();
      expect(card.textContent).toContain("Coletado em 08/12/2026");
      expect(within(card).queryByRole("status")).toBeNull();
      expect(card.textContent).not.toMatch(PROIBIDO);
      expect(document.body.textContent).not.toMatch(/Chrome|VNC|9224/);
      expect(leuRuns()).toBe(false);
    }
    // Recuperação: a coleta seguinte (12/12) grava snapshot → números novos com a data nova.
    await limpar();
    falhou();
    snapshots = [iw({ collected_on: "2026-12-12", views_180d: 430, views_total: 1250 }), zap()];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    expect(within(card).getByText("430")).toBeTruthy();
    expect(card.textContent).toContain("Coletado em 12/12/2026");
  });

  it("R9 dado antigo: a data diz de quando é (sem aviso); só leitura antiga ou soma de variantes com datas diferentes → '—', nunca número parcial", async () => {
    executados++;
    snapshots = [iw({ collected_on: "2026-12-03" })]; // 9 dias antes de 12/12
    loginComo(U.dono, ["corretor"]);
    let card = (await abrirCartao())!;
    expect(within(card).getByText("416")).toBeTruthy();
    expect(card.textContent).toContain("Coletado em 03/12/2026");
    expect(card.textContent).not.toMatch(PROIBIDO);
    // Anúncio ativo no XML com a última leitura do Imovelweb há 23 dias (fora do recorte de 22 da tela):
    // o cartão aparece com "—" nos dois números, sem texto. O fetch respeita gte/lt.
    await limpar();
    xmlAtivo = [COD];
    snapshots = [iw({ collected_on: "2026-11-19" }), zap()];
    card = (await abrirCartao())!;
    const vencido = within(card.parentElement!).getByTestId("imovelweb-vencido");
    expect(within(vencido).getAllByText("—")).toHaveLength(2);
    expect(vencido.textContent).not.toMatch(/416|1\.231|Coletado em/);
    expect(vencido.textContent).not.toMatch(PROIBIDO);
    // A leitura antiga não entra em texto/PDF: a prévia ao proprietário segue só com o ZAP.
    const texto = screen.getByText("Prévia do que o proprietário recebe").parentElement!
      .textContent!;
    expect(texto).not.toMatch(/Imovelweb/);
    // Positivo: duas variantes válidas, lidas há 7 e há 4 dias (a mais antiga dentro dos 8 dias) → a soma
    // completa (416+120=536 / 1.231+224=1.455) com a data MAIS ANTIGA no "Coletado em", sem aviso.
    await limpar();
    xmlAtivo = [];
    snapshots = [
      iw({ collected_on: "2026-12-05" }),
      iw({
        collected_on: "2026-12-08",
        listing_code: "630601001x12",
        views_180d: 120,
        views_total: 224,
      }),
    ];
    card = (await abrirCartao())!;
    expect(
      within(within(card).getByText("Últimos 180 dias").parentElement!).getByText("536"),
    ).toBeTruthy();
    expect(
      within(within(card).getByText("Total no Imovelweb").parentElement!).getByText("1.455"),
    ).toBeTruthy();
    expect(card.textContent).toContain("Coletado em 05/12/2026");
    expect(card.textContent).not.toMatch(/Coletado em 08\/12/);
    expect(within(card).queryByText("—")).toBeNull();
    expect(card.textContent).not.toMatch(PROIBIDO);
    // Dois códigos variantes do mesmo imóvel, um lido há 9 dias e outro há 4: a mais antiga passou dos 8 dias,
    // a soma (416+120=536) não é confiável → "—", sem "Coletado em" e sem aviso.
    await limpar();
    xmlAtivo = [];
    snapshots = [
      iw({ collected_on: "2026-12-03" }),
      iw({
        collected_on: "2026-12-08",
        listing_code: "630601001x12",
        views_180d: 120,
        views_total: 224,
      }),
    ];
    card = (await abrirCartao())!;
    expect(within(card).getAllByText("—")).toHaveLength(2);
    expect(card.textContent).not.toMatch(/416|1\.231|536|1\.455|120|224|Coletado em/);
    expect(card.textContent).not.toMatch(PROIBIDO);
    // Controle: só a variante de 4 dias → números normais.
    await limpar();
    snapshots = [iw({ collected_on: "2026-12-08" })];
    card = (await abrirCartao())!;
    expect(within(card).getByText("416")).toBeTruthy();
    expect(within(card).getByText("1.231")).toBeTruthy();
    expect(card.textContent).toContain("Coletado em 08/12/2026");
    // A leitura antiga da variante (23 dias) não aparece como segundo cartão.
    await limpar();
    snapshots = [
      iw({ collected_on: "2026-12-08" }),
      iw({
        collected_on: "2026-11-19",
        listing_code: "630601001x12",
        views_180d: 120,
        views_total: 224,
      }),
    ];
    card = (await abrirCartao())!;
    expect(within(card).getAllByText("—")).toHaveLength(2);
    expect(screen.queryByTestId("imovelweb-vencido")).toBeNull();
  });

  it("R10 ninguém vê motivo técnico nem aviso (admin incluído); coleta com erro em tudo → '—'", async () => {
    executados++;
    for (const [uid, roles] of [
      [U.dono, ["corretor"]],
      [U.admin, ["admin"]],
    ] as const) {
      await limpar();
      snapshots = [
        iw({ collected_on: "2026-12-01" }),
        iw({
          collected_on: "2026-12-11",
          error: "HTTP 401",
          views: null,
          contacts: null,
          impressions: null,
          views_180d: null,
          views_total: null,
          error_180d: "HTTP 401",
          error_total: "HTTP 401",
        }),
      ];
      runs = [
        {
          org: ORG_A,
          portal: "imovelweb",
          collected_on: "2026-12-11",
          status: "failed",
          message: MSG_TECNICA,
        },
      ];
      loginComo(uid, [...roles]);
      const card = (await abrirCartao())!;
      expect(within(card).getAllByText("—")).toHaveLength(2);
      // Nunca o número antigo (01/12) no lugar do que falhou.
      expect(card.textContent).not.toMatch(/416|1\.231|Coletado em/);
      expect(card.textContent).not.toMatch(PROIBIDO);
      expect(document.body.textContent).not.toMatch(/Chrome|VNC|9224|401/);
      expect(leuRuns()).toBe(false);
    }
  });

  it("R11 texto ao proprietário (e PDF) seguem com os 30 dias — regressão", async () => {
    executados++;
    loginComo(U.dono, ["corretor"]);
    await abrirCartao();
    const previa = screen.getByText("Prévia do que o proprietário recebe").parentElement!;
    const texto = previa.querySelector("pre")!.textContent!;
    expect(texto).toContain(
      "Imovelweb (últimos 30 dias (08/11/2026 a 07/12/2026)): 55 visualizações e 2 contatos",
    );
    expect(texto).not.toMatch(/416|1\.231|180 dias|Total no Imovelweb/);
    // Mesmo listing com as janelas novas: o PDF usa só os 30 dias (texto não muda com/sem as colunas).
    const [comNovas] = og.groupByListing([iw() as never]);
    const [semNovas] = og.groupByListing([
      Object.fromEntries(Object.entries(iw()).filter(([k]) => !(k in novas))) as never,
    ]);
    const msg = (l: typeof comNovas) => og.ownerMessage({ listing: l, recommendation: "x" });
    expect(msg(comNovas)).toBe(msg(semNovas));
    const { buildOwnerFeedbackPdf } = await import("@/lib/owner-feedback-pdf");
    const pdf = (l: typeof comNovas) =>
      buildOwnerFeedbackPdf({
        listing: l,
        brokerName: "Corretor Fictício",
        ownerName: "",
        recommendation: "x",
        issuedAt: new Date("2026-12-12T12:00:00Z"),
      }).then((b) =>
        Buffer.from(b)
          .toString("latin1")
          .replace(/\/(CreationDate|ModDate) \([^)]*\)/g, ""),
      );
    expect(await pdf(comNovas)).toBe(await pdf(semNovas));
  });

  it("R12 histórico de leituras e outros portais inalterados; 390 px: colunas empilham, sem botão novo", async () => {
    executados++;
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    // Outros portais: mesmo bloco de antes (ZAP acumulado).
    const zapCard = screen.getAllByText("ZAP, OLX e VivaReal")[0].parentElement!;
    expect(zapCard.textContent).toContain("777 visualizações · 9 contatos");
    expect(zapCard.textContent).toContain("desde a publicação");
    expect(within(zapCard).queryByText("Últimos 180 dias")).toBeNull();
    // Histórico de leituras: a leitura dele continua só com as colunas de 30 dias.
    const ehHist = (c: Chamada) =>
      c.url.startsWith("/rest/v1/portal_listing_snapshots") && c.url.includes("listing_code=like");
    await waitFor(() => expect(chamadas.some(ehHist)).toBe(true));
    const hist = chamadas.filter(ehHist);
    for (const h of hist) expect(h.url).not.toMatch(/180d|_total/);
    // Celular: 1 coluna por padrão; 2 colunas só acima de 420 px (maquete). Nada clicável novo no cartão.
    const grade = within(card).getByTestId("imovelweb-janelas").firstElementChild!;
    expect(grade.className).toContain("grid-cols-1");
    expect(grade.className).toContain("min-[421px]:grid-cols-2");
    expect(card.querySelectorAll("button,a,input,select")).toHaveLength(0);
  });
});

describe("Feedback MAX — flag de contatos 180d/total (decisão de Denis 11/12, nº 3)", () => {
  it("desligada na tela; quando ligada, mostra contatos ao lado das visualizações", async () => {
    executados++;
    expect(og.IMOVELWEB_CONTATOS_JANELAS).toBe(false);
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    expect(card.textContent).not.toMatch(/contatos/);
    const j = og.groupByListing([iw() as never])[0].lines[0].janelas!;
    const ligado = og.cartaoImovelweb(j, { contatos: true, coletadoEm: "2026-12-08" });
    expect(ligado.colunas.map((c) => c.detalhe)).toEqual([
      "visualizações · 7 contatos",
      "visualizações · 21 contatos",
    ]);
  });

  it("ajuste 12/12: nenhum texto de falha/desatualização para admin, gestor e corretor; variantes 4+23 sem número parcial", async () => {
    executados++;
    for (const [uid, roles] of [
      [U.admin, ["admin"]],
      [U.gestorLider, ["gestor"]],
      [U.dono, ["corretor"]],
    ] as const) {
      await limpar();
      // Variante de 4 dias (416/1.231) + outra só lida há 23 dias (120/224) + falha registrada na coleta.
      snapshots = [
        iw({ collected_on: "2026-12-08" }),
        iw({
          collected_on: "2026-11-19",
          listing_code: "630601001x12",
          views_180d: 120,
          views_total: 224,
        }),
        zap(),
      ];
      runs = [
        {
          org: ORG_A,
          portal: "imovelweb",
          collected_on: "2026-12-11",
          status: "failed",
          message: MSG_TECNICA,
        },
      ];
      loginComo(uid, [...roles]);
      const card = (await abrirCartao())!;
      await new Promise((r) => setTimeout(r, 0));
      // Sem número parcial como atual: nem 416/1.231 sozinhos, nem a soma, nem o antigo; sem "Coletado em".
      expect(within(card).getAllByText("—")).toHaveLength(2);
      expect(card.textContent).not.toMatch(/416|1\.231|536|1\.455|120|224|Coletado em/);
      // Nenhum texto de falha, conexão, sessão ou desatualização — no cartão e na tela inteira do anúncio.
      expect(card.textContent).not.toMatch(PROIBIDO);
      expect(within(card).queryByRole("status")).toBeNull();
      expect(card.querySelector("[class*=amber]")).toBeNull();
      expect(document.body.textContent).not.toMatch(
        /Sem atualização|Chrome|VNC|Estamos resolvendo/,
      );
      expect(leuRuns()).toBe(false);
    }
  });
});

// ---------------------------------------------------------------- t_bb5100d2: 30 dias quando não há 180d/total
// Decisão MAX Tecnologia (pedido t_ef437712): leitura mais recente sem 180d e sem total, mas com 30 dias válido
// → UMA coluna "Últimos 30 dias" (visualizações · contatos) + "Coletado em". Nunca nas colunas 180d/total.
const SEM_NOVAS = Object.fromEntries(Object.keys(novas).map((k) => [k, null]));
/** Leitura feita pela janela "Conecte seus portais": só 30 dias (fictício: 153 visualizações, 5 contatos). */
const so30 = (p: Record<string, unknown> = {}) =>
  iw({ ...SEM_NOVAS, collected_on: "2026-12-12", views: 153, contacts: 5, ...p });
const rotulosDe = (card: HTMLElement) =>
  [
    ...within(card)
      .getByTestId("imovelweb-janelas")
      .querySelectorAll(".text-xs.text-muted-foreground"),
  ]
    .map((e) => e.textContent)
    .filter((t) => !t?.startsWith("Coletado em") && !t?.startsWith("visualiza"));

describe("Feedback MAX — cartão Imovelweb com os 30 dias quando não há 180d/total (t_bb5100d2)", () => {
  it("C1 só 30 dias → 'Últimos 30 dias' 153 · 5 contatos e 'Coletado em'; quem não vê o anúncio não vê o número", async () => {
    executados++;
    snapshots = [so30(), zap()];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const janelas = within(card).getByTestId("imovelweb-janelas");
    expect(rotulosDe(card)).toEqual(["Últimos 30 dias"]);
    const col = within(janelas).getByText("Últimos 30 dias").parentElement!;
    expect(within(col).getByText("153")).toBeTruthy();
    expect(within(col).getByText("visualizações · 5 contatos")).toBeTruthy();
    expect(janelas.textContent).toContain("Coletado em 12/12/2026");
    expect(janelas.textContent).not.toMatch(/180 dias|Total no Imovelweb|—|sem dado/);
    expect(janelas.textContent).not.toMatch(PROIBIDO);
    // Rodapé só com a data (a frase do total não se aplica ao número de 30 dias).
    expect(janelas.textContent).not.toMatch(/tudo o que o Imovelweb guarda/);
    // Negativos da matriz (mesma RLS da §7): outro corretor, outra imobiliária e sem login não veem o 153.
    for (const [uid, roles] of [
      [U.outroCorretor, ["corretor"]],
      [U.adminOrgB, ["admin"]],
    ] as const) {
      await limpar();
      snapshots = [so30(), zap()];
      loginComo(uid, [...roles]);
      expect(await abrirCartao()).toBeNull();
      expect(screen.queryByText("Últimos 30 dias")).toBeNull();
      expect(screen.queryByText("153")).toBeNull();
    }
    await limpar();
    geracao++; // registro limpo: só as chamadas do subcaso sem login
    chamadas = [];
    loginComo(null, []);
    await expect(beforeLoad()).rejects.toThrow("redirect");
    render(<Pagina />);
    expect(screen.queryByText("Últimos 30 dias")).toBeNull();
    expect(chamadas.some((x) => x.url.startsWith("/rest/v1/portal_listing_snapshots"))).toBe(false);
    // Na dúvida, "—": número de período desconhecido nunca recebe o rótulo de 30 dias.
    await limpar();
    snapshots = [so30({ window_kind: "unknown", window_from: null, window_to: null }), zap()];
    loginComo(U.dono, ["corretor"]);
    const card2 = (await abrirCartao())!;
    expect(within(card2).getAllByText("—")).toHaveLength(2);
    expect(within(card2).getByTestId("imovelweb-janelas").textContent).not.toMatch(/153|30 dias/);
  });

  it("C2 com 180d e total → igual a hoje (2 colunas), sem coluna de 30 dias", async () => {
    executados++;
    snapshots = [iw({ collected_on: "2026-12-12", views: 153, contacts: 5 }), zap()];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    expect(rotulosDe(card)).toEqual(["Últimos 180 dias", "Total no Imovelweb"]);
    expect(within(card).getByText("416")).toBeTruthy();
    expect(within(card).getByText("1.231")).toBeTruthy();
    const janelas = within(card).getByTestId("imovelweb-janelas");
    expect(janelas.textContent).not.toMatch(/30 dias|153/);
    expect(janelas.textContent).toContain("Coletado em 12/12/2026");
  });

  it("C3 só 180d (total nulo) → igual a hoje ('sem dado' no total), sem os 30 dias", async () => {
    executados++;
    snapshots = [
      so30({
        views_180d: 416,
        contacts_180d: 7,
        window_180_from: "2026-06-15",
        window_180_to: "2026-12-12",
      }),
      zap(),
    ];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    expect(rotulosDe(card)).toEqual(["Últimos 180 dias", "Total no Imovelweb"]);
    expect(
      within(within(card).getByText("Últimos 180 dias").parentElement!).getByText("416"),
    ).toBeTruthy();
    expect(
      within(within(card).getByText("Total no Imovelweb").parentElement!).getByText("sem dado"),
    ).toBeTruthy();
    expect(within(card).getByTestId("imovelweb-janelas").textContent).not.toMatch(/30 dias|153/);
    // E só o total (180d nulo): também sem os 30 dias.
    await limpar();
    snapshots = [so30({ views_total: 1231, contacts_total: 21 }), zap()];
    const card2 = (await abrirCartao())!;
    expect(rotulosDe(card2)).toEqual(["Últimos 180 dias", "Total no Imovelweb"]);
    expect(within(card2).getByText("1.231")).toBeTruthy();
    expect(within(card2).getByTestId("imovelweb-janelas").textContent).not.toMatch(/30 dias|153/);
  });

  it("C4 leitura mais recente com erro → '—' (nem o 30 dias dela, nem o de leitura anterior)", async () => {
    executados++;
    snapshots = [
      so30({ collected_on: "2026-12-10" }),
      so30({
        collected_on: "2026-12-12",
        error: "HTTP 401",
        views: null,
        contacts: null,
        impressions: null,
      }),
      zap(),
    ];
    loginComo(U.admin, ["admin"]);
    const card = (await abrirCartao())!;
    const janelas = within(card).getByTestId("imovelweb-janelas");
    expect(within(janelas).getAllByText("—")).toHaveLength(2);
    expect(janelas.textContent).not.toMatch(/153|30 dias|Coletado em/);
    expect(janelas.textContent).not.toMatch(PROIBIDO);
    // Defesa: número que viesse junto com `error` também não aparece.
    const [l] = og.groupByListing([so30({ error: "HTTP 500" }) as never]);
    const c = og.cartaoImovelweb(l.lines[0].janelas!, { hoje: "2026-12-12" });
    expect(c.colunas.map((x) => x.valor)).toEqual(["—", "—"]);
    expect(c.rodape).toBeNull();
  });

  it("C5 incompleto (variante só lida há 23 dias) e imovelwebVencido → '—', sem o 30 dias", async () => {
    executados++;
    snapshots = [
      so30(),
      so30({ collected_on: "2026-11-19", listing_code: "630601001x12", views: 40 }),
      zap(),
    ];
    loginComo(U.dono, ["corretor"]);
    const card = (await abrirCartao())!;
    const janelas = within(card).getByTestId("imovelweb-janelas");
    expect(within(janelas).getAllByText("—")).toHaveLength(2);
    expect(janelas.textContent).not.toMatch(/153|193|40|30 dias|Coletado em/);
    // Anúncio ativo no XML só com leitura de 30 dias de 23 dias atrás (fora do recorte) → "—".
    await limpar();
    xmlAtivo = [COD];
    snapshots = [so30({ collected_on: "2026-11-19" }), zap()];
    const card2 = (await abrirCartao())!;
    const vencido = within(card2.parentElement!).getByTestId("imovelweb-vencido");
    expect(within(vencido).getAllByText("—")).toHaveLength(2);
    expect(vencido.textContent).not.toMatch(/153|30 dias|Coletado em/);
  });

  it("C6 variantes do mesmo dia (ou até 8 dias) somam os 30 dias; mais de 8 dias ou uma com erro → '—'", async () => {
    executados++;
    const varX = (p: Record<string, unknown> = {}) =>
      so30({ listing_code: "630601001x12", views: 47, contacts: 1, ...p });
    snapshots = [so30({ views: 106, contacts: 4 }), varX(), zap()];
    loginComo(U.dono, ["corretor"]);
    let card = (await abrirCartao())!;
    let janelas = within(card).getByTestId("imovelweb-janelas");
    expect(within(janelas).getByText("153")).toBeTruthy();
    expect(within(janelas).getByText("visualizações · 5 contatos")).toBeTruthy();
    expect(janelas.textContent).toContain("Coletado em 12/12/2026");
    // 4 e 7 dias (mais antiga dentro dos 8): soma com a data MAIS ANTIGA.
    await limpar();
    snapshots = [
      so30({ collected_on: "2026-12-05", views: 106, contacts: 4 }),
      varX({ collected_on: "2026-12-08" }),
    ];
    card = (await abrirCartao())!;
    janelas = within(card).getByTestId("imovelweb-janelas");
    expect(within(janelas).getByText("153")).toBeTruthy();
    expect(janelas.textContent).toContain("Coletado em 05/12/2026");
    // 9 e 4 dias: soma não confiável → "—".
    await limpar();
    snapshots = [
      so30({ collected_on: "2026-12-03", views: 106, contacts: 4 }),
      varX({ collected_on: "2026-12-08" }),
    ];
    card = (await abrirCartao())!;
    janelas = within(card).getByTestId("imovelweb-janelas");
    expect(within(janelas).getAllByText("—")).toHaveLength(2);
    expect(janelas.textContent).not.toMatch(/153|106|47|30 dias|Coletado em/);
    // Uma variante com erro no mesmo dia: nunca meio número (nem 106 sozinho).
    await limpar();
    snapshots = [
      so30({ views: 106, contacts: 4 }),
      varX({ error: "HTTP 500", views: null, contacts: null, impressions: null }),
    ];
    card = (await abrirCartao())!;
    janelas = within(card).getByTestId("imovelweb-janelas");
    expect(within(janelas).getAllByText("—")).toHaveLength(2);
    expect(janelas.textContent).not.toMatch(/153|106|47|30 dias/);
  });

  it("C7 texto e PDF ao proprietário inalterados (regressão)", async () => {
    executados++;
    snapshots = [so30(), zap()];
    loginComo(U.dono, ["corretor"]);
    await abrirCartao();
    const texto = screen
      .getByText("Prévia do que o proprietário recebe")
      .parentElement!.querySelector("pre")!.textContent!;
    expect(texto).toContain(
      "Imovelweb (últimos 30 dias (08/11/2026 a 07/12/2026)): 153 visualizações e 5 contatos",
    );
    const [l] = og.groupByListing([so30() as never]);
    const semD30 = {
      ...l,
      lines: l.lines.map((x) => ({ ...x, janelas: x.janelas && { ...x.janelas, d30: undefined } })),
    };
    const msg = (x: typeof l) => og.ownerMessage({ listing: x, recommendation: "x" });
    expect(msg(l)).toBe(msg(semD30));
    const { buildOwnerFeedbackPdf } = await import("@/lib/owner-feedback-pdf");
    const pdf = (x: typeof l) =>
      buildOwnerFeedbackPdf({
        listing: x,
        brokerName: "Corretor Fictício",
        ownerName: "",
        recommendation: "x",
        issuedAt: new Date("2026-12-12T12:00:00Z"),
      }).then((b) =>
        Buffer.from(b)
          .toString("latin1")
          .replace(/\/(CreationDate|ModDate) \([^)]*\)/g, ""),
      );
    expect(await pdf(l)).toBe(await pdf(semD30));
  });

  it("rodou exatamente o total esperado (22 da spec + 1 flag + 1 ajuste 12/12 + 7 de t_bb5100d2 + esta sentinela = 32)", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
