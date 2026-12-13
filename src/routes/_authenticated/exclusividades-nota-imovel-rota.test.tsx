// @vitest-environment jsdom
/**
 * Nota do imóvel na tela da própria captação (cartão t_4e14c8ed, item 5 aprovado por Denis em 13/12).
 * Modelo do kit `fabrica/kit-testes/modelo-rota-real.test.ts`:
 *   - a TELA é a real (ExclusiveDetail de src/routes/_authenticated/exclusividades.$id.tsx → NotaImovelCard);
 *   - o supabase-js é o real (createClient); só o `fetch` é falso e responde por JWT o que o banco responderia:
 *     exclusive_captures (RLS exclusive_can_view: captor, admin/super_admin e gestor/TL líder do captor, só na
 *     própria org), nota_imovel_dados (mesma regra, só aprovada e assinada) e nota_imovel_responder (só
 *     captor/admin/super_admin; sem login = 42501).
 * A captação NÃO tem anúncio ligado (caso real que motivou o item: selo "9 a 16" sem onde ver o detalhe).
 * Dados 100% fictícios; nada pessoal é impresso.
 *
 * TOTAL = 7 = 6 da matriz (dono vê e responde · gestor líder vê só leitura · admin responde · gestor/TL fora da
 *         equipe não vê · outra imobiliária não vê · sem login não entra) + 1 não assinada ("Nota disponível
 *         depois da assinatura"); conferido no afterAll.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- fixtures (fictícias)
const URL_SB = "https://exemplo-teste.supabase.co";
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const U = {
  dono: "a0000000-0000-4000-8000-000000000005",
  gestorLider: "a0000000-0000-4000-8000-000000000003",
  gestorNaoLider: "a0000000-0000-4000-8000-000000000004",
  tlNaoLider: "a0000000-0000-4000-8000-000000000007",
  outroCorretor: "a0000000-0000-4000-8000-000000000006",
  admin: "a0000000-0000-4000-8000-000000000001",
  adminOrgB: "b0000000-0000-4000-8000-000000000001",
};
const PAPEIS: Record<string, string[]> = {
  [U.dono]: ["corretor"],
  [U.gestorLider]: ["gestor"],
  [U.gestorNaoLider]: ["gestor"],
  [U.tlNaoLider]: ["team_leader"],
  [U.outroCorretor]: ["corretor"],
  [U.admin]: ["admin"],
  [U.adminOrgB]: ["admin"],
};
const ORG_DE = (uid: string) => (uid.startsWith("b") ? ORG_B : ORG_A);
const CAP = "c0000000-0000-4000-8000-0000000000c1";
/** exclusive_can_view(CAP, uid): captor, admin da org A e o gestor líder do captor. */
const podeVer = (uid: string | null) =>
  !!uid && ORG_DE(uid) === ORG_A && [U.dono, U.admin, U.gestorLider].includes(uid);
const podeGravar = (uid: string | null) =>
  !!uid && ORG_DE(uid) === ORG_A && [U.dono, U.admin].includes(uid);

type Dados = Record<string, unknown>;
const NOTA_BASE: Dados = {
  capture_id: CAP,
  status: "aprovada",
  imovel: "Casa — Bairro Fictício",
  signed_on: "2026-09-03",
  dias_gestao: 100, // T2 = 3
  prazo_contrato_dias: 180,
  leads30: 0,
  contatos_portal30: 0,
  contatos_portal_confirmado: false,
  visitas30: 1, // T1 = 3
  propostas30: 0,
  plano_pontos_feitos_vencidos: 10, // 10% → T4 = 1
  plano_pontos_vencidos: 100,
  plano_acoes_vencidas: 10,
  plano_acoes_feitas_vencidas: 1,
  plano_essenciais_atrasadas: 0,
  t3_posicao_preco: null,
  t3_em: null,
  t5_posicionamento: null,
  t5_em: null,
};
function captacao(assinada: boolean): Dados {
  return {
    id: CAP,
    organization_id: ORG_A,
    unit_id: null,
    captor_id: U.dono,
    broker_name: "Corretor Fictício",
    broker_cpf: "",
    broker_creci: "",
    template: "campolim",
    status: assinada ? "aprovada" : "enviada",
    manual: false,
    archived_at: null,
    discarded_at: null,
    finalizada_at: null,
    signed_on: assinada ? "2026-09-03" : null,
    created_on_sp: "2026-09-01",
    created_at: "2026-09-01T12:00:00Z",
    updated_at: "2026-09-01T12:00:00Z",
    form_data: {
      proprietario_1: { nome_completo: "Proprietário Fictício" },
      imovel: { tipo_imovel: "Casa", bairro: "Bairro Fictício", municipio: "Sorocaba" },
    },
  };
}

// ---------------------------------------------------------------- "banco" falso (única parte simulada)
const st = vi.hoisted(() => ({
  uid: null as string | null,
  roles: [] as string[],
  client: null as unknown,
}));
let nota: Dados = { ...NOTA_BASE };
let assinada = true;
type Chamada = { caminho: string; corpo: Record<string, unknown> | null; uid: string | null };
let chamadas: Chamada[] = [];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (uid: string) =>
  `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.assinatura-ficticia`;
function subDe(auth: string | null): string | null {
  const p = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (p.length !== 3) return null;
  try {
    return (JSON.parse(Buffer.from(p[1], "base64url").toString()).sub as string) ?? null;
  } catch {
    return null;
  }
}
const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function banco(
  url: string,
  auth: string | null,
  corpo: Record<string, unknown> | null,
  accept: string,
) {
  const u = new URL(url);
  const caminho = u.pathname;
  const uid = subDe(auth);
  chamadas.push({ caminho, corpo, uid });
  const negado = () => json(401, { code: "42501", message: "permission denied" });
  const objeto = accept.includes("vnd.pgrst.object");
  if (caminho === "/rest/v1/rpc/current_org_id") return json(200, uid ? ORG_DE(uid) : null);
  if (caminho === "/rest/v1/rpc/exclusive_capture_enabled") return json(200, Boolean(uid));
  if (caminho === "/rest/v1/rpc/exclusive_venda_da_captacao")
    return json(200, { pode_virar: false, venda: null });
  if (caminho === "/rest/v1/rpc/nota_imovel_dados") {
    if (!uid) return negado();
    const filtro = corpo?._capture;
    // A F3 só devolve captação aprovada e assinada, visível a quem pede, na org da sessão.
    return json(200, podeVer(uid) && assinada && (!filtro || filtro === CAP) ? [{ ...nota }] : []);
  }
  if (caminho === "/rest/v1/rpc/nota_imovel_responder") {
    if (!podeGravar(uid) || corpo?._capture !== CAP) return negado();
    const agora = new Date().toISOString();
    if (corpo?._t3 != null) nota = { ...nota, t3_posicao_preco: corpo._t3, t3_em: agora };
    if (corpo?._t5 != null) nota = { ...nota, t5_posicionamento: corpo._t5, t5_em: agora };
    return json(204, undefined);
  }
  if (caminho === "/rest/v1/exclusive_captures") {
    // RLS exclusive_captures_read = exclusive_can_view.
    const linha = captacao(assinada);
    const linhas = podeVer(uid) && u.searchParams.get("id") === `eq.${CAP}` ? [linha] : [];
    const sel = u.searchParams.get("select");
    const proj =
      sel && sel !== "*"
        ? linhas.map((l) => Object.fromEntries(sel.split(",").map((c) => [c, l[c] ?? null])))
        : linhas;
    if (objeto)
      return proj.length ? json(200, proj[0]) : json(406, { code: "PGRST116", message: "0 rows" });
    return json(200, proj);
  }
  if (caminho.startsWith("/rest/v1/rpc/")) return json(200, []);
  if (objeto) return json(406, { code: "PGRST116", message: "0 rows" });
  return json(200, []);
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  let corpo: Record<string, unknown> | null = null;
  try {
    corpo = init?.body ? JSON.parse(String(init.body)) : null;
  } catch {
    corpo = null;
  }
  if (!url.startsWith(URL_SB)) return json(404, {});
  return banco(url, headers.get("authorization"), corpo, headers.get("accept") ?? "");
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- módulos de ambiente (não são a regra)
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    useParams: () => ({ id: CAP }),
  }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (x: unknown) => Object.assign(new Error("redirect"), { destino: x }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => Reflect.get(st.client as object, k, st.client) }),
}));
vi.mock("@/lib/exclusive-captures-ai.functions", () => ({
  extractCaptureDocument: vi.fn(),
  extractSignedContract: vi.fn(),
}));
vi.mock("@/lib/captacao-remover-documento.functions", () => ({
  limparArquivoSubstituido: vi.fn(),
  removerDocumentoCaptacao: vi.fn(),
  removerProprietarioCaptacao: vi.fn(),
}));
vi.mock("@/lib/captacao-notifications.functions", () => ({
  notifyCaptureTransition: vi.fn(async () => ({})),
}));
vi.mock("sonner", () => {
  const t = () => undefined;
  return {
    toast: Object.assign(t, { success: t, error: t, warning: t, info: t }),
    Toaster: () => null,
  };
});

function loginComo(uid: string | null) {
  st.uid = uid;
  st.roles = uid ? PAPEIS[uid] : [];
  st.client = createClient(URL_SB, "sb_publishable_teste_ficticio", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: uid ? { Authorization: `Bearer ${tokenDe(uid)}` } : {},
      fetch: fetchFalso as unknown as typeof fetch,
    },
  }) as SupabaseClient;
}

// Rota REAL, importada depois dos vi.mock (com um cliente sem login já criado: há módulos que o tocam ao carregar).
loginComo(null);
const { AuthContextParaTeste } = await import("@/lib/auth");
const { Route } = await import("./exclusividades.$id");
const opcoes = (
  Route as unknown as {
    options: { component: () => ReactNode; beforeLoad: () => Promise<void> };
  }
).options;

function montar(uid: string) {
  loginComo(uid);
  const roles = PAPEIS[uid];
  const auth = {
    session: null,
    user: { id: uid },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(opcoes.component)),
  );
}
/** Abre a captação e espera a tela assentar; devolve o card da nota (ou null). */
async function abrirCaptacao(uid: string): Promise<HTMLElement | null> {
  montar(uid);
  await waitFor(() => expect(screen.queryByLabelText("Carregando captação")).toBeNull(), {
    timeout: 8000,
  });
  // Assentou: ou a captação abriu (título) ou caiu em "não encontrada".
  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { level: 1, name: /Captação exclusiva/ }) ??
        screen.queryByRole("button", { name: /Voltar para exclusividades/ }) ??
        screen.queryByRole("link", { name: /Voltar para exclusividades/ }) ??
        screen.queryByText("Voltar para exclusividades"),
    ).not.toBeNull(),
  );
  const card = screen.queryByTestId("nota-imovel");
  if (card) await waitFor(() => expect(within(card).queryByRole("status")).toBeNull());
  return card;
}
const leiturasNota = () => chamadas.filter((c) => c.caminho === "/rest/v1/rpc/nota_imovel_dados");
const respostas = () => chamadas.filter((c) => c.caminho === "/rest/v1/rpc/nota_imovel_responder");
const topico = (card: HTMLElement, k: string) =>
  card.querySelector(`[data-topico="${k}"]`) as HTMLElement;

let executados = 0;
const TOTAL_ESPERADO = 7;
beforeEach(() => {
  chamadas = [];
  nota = { ...NOTA_BASE };
  assinada = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
afterAll(() => {
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe("Nota do imóvel na captação /exclusividades/$id (t_4e14c8ed item 5) — captação sem anúncio", () => {
  it("M1 corretor dono VÊ a nota na captação sem anúncio e RESPONDE T3 em 1 toque", async () => {
    executados++;
    const card = (await abrirCaptacao(U.dono))!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Só para você e a gestão — não vai para o proprietário");
    expect(within(card).getByTestId("nota-imovel-selo").textContent).toContain("9 a 16");
    expect(card.textContent).toContain("Nota provisória: faltam 2 respostas suas.");
    expect(leiturasNota().at(-1)).toMatchObject({ uid: U.dono, corpo: { _capture: CAP } });
    fireEvent.click(within(topico(card, "t3")).getByRole("button", { name: "No mercado" }));
    await waitFor(() => expect(respostas()).toHaveLength(1));
    expect(respostas()[0]).toMatchObject({ uid: U.dono, corpo: { _capture: CAP, _t3: 3 } });
    await waitFor(() => expect(topico(card, "t3").textContent).toContain("respondido em 12/12"));
    expect(nota.t3_posicao_preco).toBe(3);
  });
  it("M2 gestor líder da equipe VÊ só leitura: sem botões, 'do corretor'", async () => {
    executados++;
    const card = (await abrirCaptacao(U.gestorLider))!;
    expect(card).not.toBeNull();
    expect(within(card).getByTestId("nota-imovel-selo").textContent).toContain("9 a 16");
    expect(within(card).queryByRole("button", { name: "No mercado" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Na minha área de atuação" })).toBeNull();
    expect(card.textContent).toContain("Nota provisória: faltam 2 respostas do corretor.");
    expect(card.textContent).not.toMatch(/sua resposta|respostas? suas?\b/);
    // E o banco recusa a gravação por fora da tela.
    const r = await (st.client as SupabaseClient).rpc("nota_imovel_responder", {
      _capture: CAP,
      _t3: 1,
    });
    expect(r.error?.code).toBe("42501");
    expect(nota.t3_posicao_preco).toBeNull();
  });
  it("M3 admin da imobiliária VÊ e pode responder (botões presentes, texto 'sua')", async () => {
    executados++;
    const card = (await abrirCaptacao(U.admin))!;
    expect(card).not.toBeNull();
    expect(within(topico(card, "t5")).getAllByRole("button")).toHaveLength(4);
    expect(card.textContent).toContain("Falta a sua resposta (1 toque)");
  });
  it("M4 NÃO VÊ: gestor e TL fora da equipe e outro corretor — a captação não abre e a nota não aparece", async () => {
    executados++;
    for (const uid of [U.gestorNaoLider, U.tlNaoLider, U.outroCorretor]) {
      cleanup();
      chamadas = [];
      const card = await abrirCaptacao(uid);
      expect(card).toBeNull();
      expect(document.body.textContent).not.toMatch(
        /Nota do imóvel|não vai para o proprietário|9 a 16/,
      );
      // Pedido direto ao banco: 0 linhas (exclusive_can_view).
      const r = await (st.client as SupabaseClient).rpc("nota_imovel_dados", { _capture: CAP });
      expect(r.data).toEqual([]);
    }
  });
  it("M5 NÃO VÊ: outra imobiliária (admin da org B) — sem nota e sem gravar", async () => {
    executados++;
    const card = await abrirCaptacao(U.adminOrgB);
    expect(card).toBeNull();
    expect(document.body.textContent).not.toMatch(/Nota do imóvel|9 a 16/);
    const r = await (st.client as SupabaseClient).rpc("nota_imovel_dados", { _capture: CAP });
    expect(r.data).toEqual([]);
    const w = await (st.client as SupabaseClient).rpc("nota_imovel_responder", {
      _capture: CAP,
      _t5: 4,
    });
    expect(w.error?.code).toBe("42501");
    expect(nota.t5_posicionamento).toBeNull();
  });
  it("M6 NÃO VÊ: sem login a guarda real da rota manda embora e a nota não é lida", async () => {
    executados++;
    loginComo(null);
    await expect(opcoes.beforeLoad()).rejects.toThrow("redirect");
    expect(leiturasNota()).toHaveLength(0);
    const r = await (st.client as SupabaseClient).rpc("nota_imovel_dados", { _capture: CAP });
    expect(r.error?.code).toBe("42501");
  });
  it("M7 captação ainda não assinada: o card diz 'Nota disponível depois da assinatura'", async () => {
    executados++;
    assinada = false;
    const card = (await abrirCaptacao(U.dono))!;
    expect(card).not.toBeNull();
    expect(within(card).getByTestId("nota-vazia").textContent).toBe(
      "Nota disponível depois da assinatura",
    );
    expect(within(card).queryByTestId("nota-imovel-selo")).toBeNull();
  });
});
