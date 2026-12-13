// @vitest-environment jsdom
/**
 * Nota do imóvel F5 (cartão t_350d6855, SPEC t_cdf9952f §7/§8/§9/§13-F5): detalhe no Feedback do imóvel, respostas
 * T3/T5 e prova de que nada vai ao proprietário. Modelo do kit `fabrica/kit-testes/modelo-rota-real.test.ts`:
 *   - a TELA é a real (FeedbackPage de src/routes/_authenticated/feedback.tsx → Review → NotaImovelCard);
 *   - o supabase-js é o real (createClient); só o `fetch` é falso e responde por JWT o que o banco responderia
 *     (exclusive_can_view da F2/F3: captor, admin/super_admin e gestor/TL líder do captor, só na própria org;
 *     nota_imovel_responder grava só captor/admin/super_admin; sem login = 42501);
 *   - C7 abre a ROTA VIVA /feedback no Google Chrome a 390 px (vite dev + AppShell real, rede externa bloqueada),
 *     mede os alvos com getBoundingClientRect e grava o print do PR (NOTA_PRINT=1).
 * Dados 100% fictícios; nada pessoal é impresso.
 *
 * TOTAL = 28 = 24 da SPEC §13-F5 (9 de papel + 5 de tópico + 7 de comportamento + 3 de PDF/proprietário)
 *            + 3 de ajustes de texto (t_4e14c8ed: A1 gestor, A2 dono, A3 T4 arredondado)
 *            + 1 sentinela que confere o total.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- fixtures (fictícias)
const URL_SB = "https://exemplo-teste.supabase.co";
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const U = {
  admin: "a0000000-0000-4000-8000-000000000001",
  superAdmin: "a0000000-0000-4000-8000-000000000002",
  gestorLider: "a0000000-0000-4000-8000-000000000003",
  gestorNaoLider: "a0000000-0000-4000-8000-000000000004",
  dono: "a0000000-0000-4000-8000-000000000005",
  outroCorretor: "a0000000-0000-4000-8000-000000000006",
  adminOrgB: "b0000000-0000-4000-8000-000000000001",
};
const PAPEIS: Record<string, string[]> = {
  [U.admin]: ["admin"],
  [U.superAdmin]: ["super_admin"],
  [U.gestorLider]: ["gestor"],
  [U.gestorNaoLider]: ["team_leader"],
  [U.dono]: ["corretor"],
  [U.outroCorretor]: ["corretor"],
  [U.adminOrgB]: ["admin"],
};
const ORG_DE = (uid: string) => (uid.startsWith("b") ? ORG_B : ORG_A);
const CAP = "c0000000-0000-4000-8000-0000000000c1";
const COD = "630601001-12";

/** exclusive_can_view(CAP, uid) das fixtures: captor, admin/super_admin da org A e o gestor líder do captor. */
const podeVer = (uid: string | null) =>
  !!uid && [U.dono, U.admin, U.superAdmin, U.gestorLider].includes(uid);
/** nota_imovel_responder: só captor, admin ou super_admin (gestor/TL não grava). */
const podeGravar = (uid: string | null) => !!uid && [U.dono, U.admin, U.superAdmin].includes(uid);

type Dados = Record<string, unknown>;
const DADOS_BASE: Dados = {
  capture_id: CAP,
  status: "aprovada",
  imovel: "Casa — Bairro Fictício",
  signed_on: "2026-09-03",
  dias_gestao: 100, // T2 = 3
  prazo_contrato_dias: 180,
  leads30: 0,
  contatos_portal30: 2, // T1 = 2 (consultas sem visita), portais sem período confirmado
  contatos_portal_confirmado: false,
  visitas30: 0,
  propostas30: 0,
  plano_pontos_feitos_vencidos: 10, // 10 de 25 = 40% → T4 = 2
  plano_pontos_vencidos: 25,
  plano_acoes_vencidas: 12,
  plano_acoes_feitas_vencidas: 5,
  plano_essenciais_atrasadas: 2,
  t3_posicao_preco: null,
  t3_em: null,
  t5_posicionamento: null,
  t5_em: null,
};

// ---------------------------------------------------------------- "banco" falso (única parte simulada)
const st = vi.hoisted(() => ({
  uid: null as string | null,
  roles: [] as string[],
  client: null as unknown,
}));
let dados: Dados = { ...DADOS_BASE };
let modo = { falhaLeitura: false, falhaResponder: false, falhaCaptor: false };
type Chamada = {
  caminho: string;
  metodo: string;
  corpo: Record<string, unknown> | null;
  uid: string | null;
};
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

/** Responde como o PostgREST/RLS de produção para estas fixtures (usado pelo jsdom e pelo servidor do C7). */
function banco(
  url: string,
  metodo: string,
  auth: string | null,
  corpo: Record<string, unknown> | null,
  accept = "",
) {
  const u = new URL(url);
  const caminho = u.pathname;
  const uid = subDe(auth);
  chamadas.push({ caminho, metodo, corpo, uid });
  const negado = () => json(401, { code: "42501", message: "permission denied" });
  if (caminho === "/rest/v1/rpc/current_org_id") return json(200, uid ? ORG_DE(uid) : null);
  if (caminho === "/rest/v1/rpc/owner_feedback_enabled") return json(200, Boolean(uid));
  if (caminho === "/rest/v1/rpc/owner_feedback_can_edit") return json(200, false);
  if (caminho === "/rest/v1/rpc/exclusive_plan_view") return json(200, []);
  if (caminho === "/rest/v1/rpc/owner_feedback_captacao") {
    const ok = podeVer(uid) && ORG_DE(uid!) === ORG_A && String(corpo?._code) === COD;
    return json(
      200,
      ok
        ? {
            capture_id: CAP,
            link_status: "ativo",
            listing_code: COD,
            tipo: "Casa",
            bairro: "Bairro Fictício",
            proprietario: "Proprietário Fictício",
            creci: null,
            corretor: "Corretor Fictício",
            codigo_atual: null,
          }
        : null,
    );
  }
  if (caminho === "/rest/v1/rpc/nota_imovel_dados") {
    if (!uid) return negado();
    if (modo.falhaLeitura) return json(500, { code: "XX000", message: "falha simulada" });
    const visivel = podeVer(uid) && ORG_DE(uid) === ORG_A;
    const filtro = corpo?._capture;
    return json(200, visivel && (!filtro || filtro === CAP) ? [{ ...dados }] : []);
  }
  if (caminho === "/rest/v1/rpc/nota_imovel_responder") {
    if (!uid || !podeGravar(uid) || ORG_DE(uid) !== ORG_A || corpo?._capture !== CAP)
      return negado();
    if (modo.falhaResponder) return json(500, { code: "XX000", message: "falha simulada" });
    const agora = new Date().toISOString();
    if (corpo?._t3 != null) dados = { ...dados, t3_posicao_preco: corpo._t3, t3_em: agora };
    if (corpo?._t5 != null) dados = { ...dados, t5_posicionamento: corpo._t5, t5_em: agora };
    return json(204, undefined);
  }
  if (caminho === "/rest/v1/exclusive_captures") {
    // Falha simulada SÓ na leitura de quem é o captor (a nota e o resto da tela seguem normais).
    if (modo.falhaCaptor && u.searchParams.get("select") === "captor_id")
      return json(500, { code: "XX000", message: "falha simulada" });
    const linhas =
      podeVer(uid) && u.searchParams.get("id") === `eq.${CAP}`
        ? [{ captor_id: U.dono, p1: "Proprietário Fictício", p2: null, tem_p2: null, extras: null }]
        : [];
    if (accept.includes("vnd.pgrst.object"))
      return linhas.length
        ? json(200, linhas[0])
        : json(406, { code: "PGRST116", message: "0 rows" });
    return json(200, linhas);
  }
  if (caminho === "/rest/v1/portal_listing_snapshots") {
    if (!uid) return json(200, []);
    // Pior caso de propósito: o anúncio abre para qualquer pessoa da org (a nota não pode depender disso).
    // A outra imobiliária tem um anúncio PRÓPRIO com o mesmo código (mesmo code_key, outra org).
    const sel = (u.searchParams.get("select") ?? "").split(",");
    if (u.searchParams.get("portal") === "eq.imovelweb") return json(200, []);
    const linha: Dados = {
      portal: "zap",
      collected_on: "2026-12-08",
      listing_code: COD,
      broker_id: ORG_DE(uid) === ORG_A ? U.dono : U.adminOrgB,
      window_kind: "last30",
      window_from: "2026-11-08",
      window_to: "2026-12-07",
      impressions: null,
      views: 120,
      contacts: 2,
      error: null,
    };
    return json(200, [Object.fromEntries(sel.map((c) => [c, linha[c] ?? null]))]);
  }
  if (caminho === "/rest/v1/user_roles")
    return json(
      200,
      uid
        ? (PAPEIS[uid] ?? []).map((role) => ({ role, organization_id: ORG_DE(uid), user_id: uid }))
        : [],
    );
  if (caminho.startsWith("/rest/v1/rpc/")) return null; // cada ambiente decide (404 no jsdom; layout no Chrome)
  if (accept.includes("vnd.pgrst.object"))
    return json(406, { code: "PGRST116", message: "0 rows" });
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
  return (
    banco(
      url,
      init?.method ?? "GET",
      headers.get("authorization"),
      corpo,
      headers.get("accept") ?? "",
    ) ?? json(404, { code: "PGRST202", message: "x" })
  );
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- módulos de ambiente (não são a regra)
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    const b = {
      middleware: () => b,
      validator: () => b,
      inputValidator: () => b,
      handler: () => async () => {
        throw new Error("server function não usada nesta suíte");
      },
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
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
vi.mock("@/integrations/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => Reflect.get(st.client as object, k, st.client) }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: st.uid ? { id: st.uid } : null,
    hasAny: (r: string[]) => r.some((x) => st.roles.includes(x)),
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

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

// Rota REAL, importada depois dos vi.mock.
const { Route } = await import("@/routes/_authenticated/feedback");
const NI = await import("@/lib/nota-imovel");
const Pagina = (Route as unknown as { options: { component: React.ComponentType } }).options
  .component;
const beforeLoad = (Route as unknown as { options: { beforeLoad: () => Promise<void> } }).options
  .beforeLoad;

/** Abre a tela e o imóvel; espera a nota terminar de carregar. Devolve o card (ou null). */
async function abrirImovel(): Promise<HTMLElement | null> {
  render(<Pagina />);
  await waitFor(() => expect(screen.queryByLabelText("Carregando imóveis")).toBeNull());
  const botao = await waitFor(() => {
    const b = screen.queryAllByRole("button").find((x) => x.textContent?.includes(COD));
    expect(b).toBeTruthy();
    return b!;
  });
  fireEvent.click(botao);
  await screen.findByText(`Imóvel ${COD}`, { exact: false });
  // Espera a captação ser resolvida (a faixa "Ligado à captação" ou o aviso "não está ligado").
  await waitFor(() =>
    expect(screen.queryByText(/Ligado à captação|ainda não está ligado/)).not.toBeNull(),
  );
  const card = screen.queryByTestId("nota-imovel");
  if (card) await waitFor(() => expect(within(card).queryByRole("status")).toBeNull());
  return card;
}
const topico = (card: HTMLElement, k: string) =>
  card.querySelector(`[data-topico="${k}"]`) as HTMLElement;
const selo = (card: HTMLElement) => within(card).getByTestId("nota-imovel-selo");
const opcao = (card: HTMLElement, k: "t3" | "t5", texto: string) =>
  within(topico(card, k)).getByRole("button", { name: texto });
const respostas = () => chamadas.filter((c) => c.caminho === "/rest/v1/rpc/nota_imovel_responder");
const leiturasNota = () => chamadas.filter((c) => c.caminho === "/rest/v1/rpc/nota_imovel_dados");

beforeEach(() => {
  chamadas = [];
  dados = { ...DADOS_BASE };
  modo = { falhaLeitura: false, falhaResponder: false, falhaCaptor: false };
  // Só o relógio (Date) é fixado: 12/12/2026 12:00 em São Paulo.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

let executados = 0;
const N_SPEC = 24; // 9 de papel + 5 de tópico + 7 de comportamento + 3 de PDF/proprietário
const N_AJUSTES = 3; // t_4e14c8ed: A1 gestor "do corretor", A2 dono "sua", A3 T4 arredondado
const TOTAL_ESPERADO = N_SPEC + N_AJUSTES + 1; // + sentinela

// ================================================================ 9 de papel (§9 / §13-F5)
async function veNota(uid: string) {
  loginComo(uid);
  const card = await abrirImovel();
  expect(card).not.toBeNull();
  expect(card!.textContent).toContain("Só para você e a gestão — não vai para o proprietário");
  expect(selo(card!).textContent).toContain("9 a 16");
  // Leitura com o JWT de quem age (nunca service_role), filtrada pela captação.
  expect(leiturasNota().at(-1)).toMatchObject({ uid, corpo: { _capture: CAP } });
  return card!;
}
async function respondeT3(uid: string) {
  loginComo(uid);
  const card = (await abrirImovel())!;
  fireEvent.click(opcao(card, "t3", "No mercado"));
  await waitFor(() => expect(respostas()).toHaveLength(1));
  expect(respostas()[0]).toMatchObject({ uid, corpo: { _capture: CAP, _t3: 3 } });
  await waitFor(() => expect(selo(card).textContent).toContain("11 a 14"));
  expect(dados.t3_posicao_preco).toBe(3);
}

describe("Nota do imóvel F5 — papéis (§9)", () => {
  it("P1 corretor dono VÊ o detalhe", async () => {
    executados++;
    await veNota(U.dono);
  });
  it("P2 corretor dono RESPONDE (grava T3 pela RPC com o JWT dele)", async () => {
    executados++;
    await respondeT3(U.dono);
  });
  it("P3 admin VÊ o detalhe", async () => {
    executados++;
    await veNota(U.admin);
  });
  it("P4 admin RESPONDE (e super_admin também)", async () => {
    executados++;
    await respondeT3(U.admin);
    cleanup();
    chamadas = [];
    dados = { ...DADOS_BASE };
    await respondeT3(U.superAdmin);
  });
  it("P5 gestor líder do captor VÊ o detalhe", async () => {
    executados++;
    await veNota(U.gestorLider);
  });
  it("P6 gestor líder NÃO tem botão de resposta (só leitura, 'O corretor ainda não respondeu')", async () => {
    executados++;
    const card = await veNota(U.gestorLider);
    for (const o of [...NI.OPCOES_T3, ...NI.OPCOES_T5])
      expect(within(card).queryByRole("button", { name: o.texto })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Atualizar" })).toBeNull();
    expect(within(topico(card, "t3")).getByText("O corretor ainda não respondeu")).toBeTruthy();
    expect(within(topico(card, "t5")).getByText("O corretor ainda não respondeu")).toBeTruthy();
    // Com resposta gravada: mostra a data, mas sem "Atualizar".
    cleanup();
    dados = { ...DADOS_BASE, t3_posicao_preco: 2, t3_em: "2026-12-01T13:00:00Z" };
    loginComo(U.gestorLider);
    const c2 = (await abrirImovel())!;
    expect(topico(c2, "t3").textContent).toContain("respondido em 01/12");
    expect(within(c2).queryByRole("button", { name: "Atualizar" })).toBeNull();
    expect(respostas()).toHaveLength(0);
    // E o banco recusa se a gestão tentasse gravar por fora da tela (42501, nada gravado).
    const r = await (st.client as SupabaseClient).rpc("nota_imovel_responder", {
      _capture: CAP,
      _t3: 1,
    });
    expect(r.error?.code).toBe("42501");
    expect(dados.t3_posicao_preco).toBe(2);
  });
  it("P7 outro corretor e gestor/TL NÃO líder: o card não aparece (anúncio aberto, nota fora)", async () => {
    executados++;
    for (const uid of [U.outroCorretor, U.gestorNaoLider]) {
      cleanup();
      chamadas = [];
      loginComo(uid);
      const card = await abrirImovel();
      expect(card).toBeNull();
      expect(document.body.textContent).not.toMatch(
        /Nota do imóvel|não vai para o proprietário|9 a 16/,
      );
      // Mesmo pedindo direto, o banco não devolve a captação (0 linhas).
      const r = await (st.client as SupabaseClient).rpc("nota_imovel_dados", { _capture: CAP });
      expect(r.data).toEqual([]);
    }
  });
  it("P8 sem login: a rota exige login e nada da nota é lido", async () => {
    executados++;
    loginComo(null);
    await expect(beforeLoad()).rejects.toThrow("redirect");
    render(<Pagina />);
    expect(screen.queryByTestId("nota-imovel")).toBeNull();
    expect(leiturasNota()).toHaveLength(0);
    const r = await (st.client as SupabaseClient).rpc("nota_imovel_dados", { _capture: CAP });
    expect(r.error?.code).toBe("42501");
  });
  it("P9 outra imobiliária (admin da org B, mesmo código de anúncio): o card não aparece", async () => {
    executados++;
    loginComo(U.adminOrgB);
    const card = await abrirImovel();
    expect(card).toBeNull();
    expect(document.body.textContent).not.toMatch(/Nota do imóvel|9 a 16/);
    const r = await (st.client as SupabaseClient).rpc("nota_imovel_dados", { _capture: CAP });
    expect(r.data).toEqual([]);
    const w = await (st.client as SupabaseClient).rpc("nota_imovel_responder", {
      _capture: CAP,
      _t5: 4,
    });
    expect(w.error?.code).toBe("42501");
    expect(dados.t5_posicionamento).toBeNull();
  });
});

// ================================================================ 5 de tópico
describe("Nota do imóvel F5 — cada tópico com nota, frase simples e origem", () => {
  it("T1 consultas e visitas: nota, frase e origem; frase de limitação só com portal não confirmado", async () => {
    executados++;
    loginComo(U.dono);
    let card = (await abrirImovel())!;
    let t = topico(card, "t1");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("2 / 5");
    expect(t.textContent).toContain("Consultas sem visita");
    expect(t.querySelector("[data-origem]")!.textContent).toContain(
      NI.T1_ORIGEM_PORTAL_NAO_CONFIRMADO,
    );
    expect(t.querySelector("[data-origem]")!.textContent).toContain(
      "2 consultas · 0 visitas · 0 propostas",
    );
    expect(t.textContent).toContain(NI.T1_LIMITACAO);
    // Confirmado (30 dias) → sem a frase; com leads ligados → origem "Contatos ligados à captação".
    cleanup();
    dados = { ...DADOS_BASE, contatos_portal_confirmado: true };
    card = (await abrirImovel())!;
    t = topico(card, "t1");
    expect(t.textContent).toContain(NI.T1_ORIGEM_PORTAL_CONFIRMADO);
    expect(t.textContent).not.toContain(NI.T1_LIMITACAO);
    cleanup();
    dados = { ...DADOS_BASE, leads30: 1, visitas30: 1 };
    card = (await abrirImovel())!;
    t = topico(card, "t1");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("3 / 5");
    expect(t.textContent).toContain(NI.T1_ORIGEM_LEADS);
    expect(t.textContent).toContain("1 consulta · 1 visita · 0 propostas");
    expect(t.textContent).not.toContain(NI.T1_LIMITACAO);
  });
  it("T2 tempo da gestão: nota, dias e data da assinatura", async () => {
    executados++;
    loginComo(U.dono);
    const t = topico((await abrirImovel())!, "t2");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("3 / 5");
    expect(t.textContent).toContain("91 a 120 dias (prazo médio RE/MAX) — 100 dias");
    expect(t.querySelector("[data-origem]")!.textContent).toContain(
      "Data da assinatura da exclusividade (03/09/2026)",
    );
  });
  it("T3 posição do preço: sem resposta pergunta; com resposta mostra a escolha, 'respondido em DD/MM' (SP) e Atualizar", async () => {
    executados++;
    loginComo(U.dono);
    let t = topico((await abrirImovel())!, "t3");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("? / 5");
    expect(t.textContent).toContain("Onde está o preço do imóvel?");
    expect(t.querySelector("[data-origem]")!.textContent).toContain("Falta a sua resposta");
    expect(
      within(t)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(NI.OPCOES_T3.map((o) => o.texto));
    // Respondido às 23h30 de 09/12 em São Paulo (02h30 de 10/12 em UTC) → "09/12"; não expira.
    cleanup();
    dados = { ...DADOS_BASE, t3_posicao_preco: 2, t3_em: "2026-12-10T02:30:00Z" };
    t = topico((await abrirImovel())!, "t3");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("2 / 5");
    expect(t.textContent).toContain("Entre o otimista e o mercado");
    expect(t.querySelector("[data-origem]")!.textContent).toContain("Resposta do corretor");
    expect(t.textContent).toContain("respondido em 09/12");
    expect(within(t).queryByRole("button", { name: "No mercado" })).toBeNull();
    fireEvent.click(within(t).getByRole("button", { name: "Atualizar" }));
    expect(
      within(t)
        .getByRole("button", { name: "Entre o otimista e o mercado" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
  it("T4 plano de marketing: % (1 casa), nota, pontos vencidos e essenciais atrasadas", async () => {
    executados++;
    loginComo(U.dono);
    const t = topico((await abrirImovel())!, "t4");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("2 / 5");
    expect(t.textContent).toContain("40,0% — Acima de 20% até 40% — aumentar as ações");
    expect(t.querySelector("[data-origem]")!.textContent).toContain(
      "Plano de marketing (só ações já vencidas, peso 3/2/1): 10 de 25 pontos · 2 essenciais atrasadas",
    );
  });
  it("T5 posicionamento: sem resposta pergunta (4 opções); com resposta mostra a escolha e a origem", async () => {
    executados++;
    loginComo(U.dono);
    let t = topico((await abrirImovel())!, "t5");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("? / 4");
    expect(t.textContent).toContain("Onde fica o imóvel em relação à sua área?");
    expect(within(t).getAllByRole("button")).toHaveLength(4);
    cleanup();
    dados = { ...DADOS_BASE, t5_posicionamento: 3, t5_em: "2026-11-30T12:00:00Z" };
    t = topico((await abrirImovel())!, "t5");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("3 / 4");
    expect(t.textContent).toContain("Bairro vizinho (área secundária)");
    expect(t.querySelector("[data-origem]")!.textContent).toContain("Resposta do corretor");
    expect(t.textContent).toContain("respondido em 30/11");
  });
});

// ================================================================ 7 de comportamento
describe("Nota do imóvel F5 — comportamento", () => {
  it("B1 provisória: faixa '9 a 16' listrada, 'faltam 2 respostas'; completa vira nota única sem listrado; sem assinatura = vazio", async () => {
    executados++;
    loginComo(U.dono);
    let card = (await abrirImovel())!;
    const s = selo(card);
    expect(s.dataset.provisoria).toBe("sim");
    expect(s.dataset.faixa).toBe("baixa");
    expect(s.getAttribute("style")).toContain("repeating-linear-gradient");
    expect(card.textContent).toContain("faltam 2 respostas suas");
    cleanup();
    dados = {
      ...DADOS_BASE,
      t3_posicao_preco: 3,
      t3_em: "2026-12-01T12:00:00Z",
      t5_posicionamento: 4,
      t5_em: "2026-12-01T12:00:00Z",
    };
    card = (await abrirImovel())!;
    expect(selo(card).dataset.provisoria).toBe("nao");
    expect(selo(card).textContent).toBe("14Média");
    expect(selo(card).getAttribute("style") ?? "").not.toContain("gradient");
    // Captação sem assinatura: a RPC não a devolve → "Nota disponível depois da assinatura".
    cleanup();
    dados = { ...DADOS_BASE, signed_on: null, dias_gestao: null };
    card = (await abrirImovel())!;
    expect(within(card).getByTestId("nota-vazia").textContent).toBe(
      "Nota disponível depois da assinatura",
    );
    expect(within(card).queryByTestId("nota-imovel-selo")).toBeNull();
  });
  it("B2 responder T3 em 1 toque salva e atualiza total e selo na hora", async () => {
    executados++;
    loginComo(U.dono);
    const card = (await abrirImovel())!;
    fireEvent.click(opcao(card, "t3", "Abaixo do competitivo"));
    // Na hora (antes da resposta do banco) o total já mudou.
    expect(selo(card).textContent).toContain("13 a 16");
    await waitFor(() => expect(respostas()).toHaveLength(1));
    expect(respostas()[0].corpo).toEqual({ _capture: CAP, _t3: 5 });
    await waitFor(() => expect(topico(card, "t3").textContent).toContain("respondido em 12/12"));
    expect(selo(card).dataset.faixa).toBe("media");
    expect(topico(card, "t3").querySelector("[data-nota]")!.textContent).toBe("5 / 5");
    expect(dados.t3_posicao_preco).toBe(5);
  });
  it("B3 responder T5 em 1 toque salva e atualiza total e selo", async () => {
    executados++;
    loginComo(U.dono);
    const card = (await abrirImovel())!;
    fireEvent.click(opcao(card, "t5", "Na minha área de atuação"));
    expect(selo(card).textContent).toContain("12 a 16");
    await waitFor(() => expect(respostas()).toHaveLength(1));
    expect(respostas()[0].corpo).toEqual({ _capture: CAP, _t5: 4 });
    await waitFor(() => expect(topico(card, "t5").textContent).toContain("respondido em 12/12"));
    expect(card.textContent).toContain("falta 1 resposta sua");
    expect(dados.t5_posicionamento).toBe(4);
  });
  it("B4 erro ao salvar: volta o total, mantém a escolha marcada, 'Não salvou. Tentar de novo'; tentar de novo grava; erro ao confirmar o captor não trava o dono", async () => {
    executados++;
    loginComo(U.dono);
    modo.falhaResponder = true;
    const card = (await abrirImovel())!;
    fireEvent.click(opcao(card, "t3", "No mercado"));
    const alerta = await within(card).findByRole("alert");
    expect(alerta.textContent).toContain("Não salvou. Tentar de novo");
    expect(selo(card).textContent).toContain("9 a 16"); // voltou ao estado anterior
    expect(opcao(card, "t3", "No mercado").getAttribute("aria-pressed")).toBe("true"); // escolha mantida
    expect(dados.t3_posicao_preco).toBeNull();
    modo.falhaResponder = false;
    fireEvent.click(within(alerta).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(within(card).queryByRole("alert")).toBeNull());
    expect(respostas()).toHaveLength(2);
    expect(respostas()[1].corpo).toEqual({ _capture: CAP, _t3: 3 });
    expect(selo(card).textContent).toContain("11 a 14");
    expect(dados.t3_posicao_preco).toBe(3);
    // Erro de LEITURA: frase discreta + "Tentar de novo" (o resto do Feedback segue).
    cleanup();
    modo.falhaLeitura = true;
    const c2 = (await abrirImovel())!;
    expect(c2.textContent).toContain("Não consegui calcular a nota agora.");
    expect(screen.getByText("Revisar e enviar")).toBeTruthy();
    modo.falhaLeitura = false;
    fireEvent.click(within(c2).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() =>
      expect(within(c2).getByTestId("nota-imovel-selo").textContent).toContain("11 a 14"),
    );
    // Erro SÓ ao confirmar quem é o captor (nota válida, dono logado): não vira "modo gestor" sem saída.
    cleanup();
    dados = { ...DADOS_BASE };
    const gravadasAntes = respostas().length;
    modo.falhaCaptor = true;
    loginComo(U.dono);
    const c3 = (await abrirImovel())!;
    const aviso = await within(c3).findByTestId("nota-confirmar-erro");
    expect(aviso.textContent).toContain("Não consegui confirmar se você pode responder.");
    expect(c3.textContent).not.toContain("O corretor ainda não respondeu");
    for (const o of [...NI.OPCOES_T3, ...NI.OPCOES_T5])
      expect(within(c3).queryByRole("button", { name: o.texto })).toBeNull(); // sem gravar até confirmar
    expect(respostas()).toHaveLength(gravadasAntes);
    modo.falhaCaptor = false;
    fireEvent.click(within(aviso).getByRole("button", { name: "Tentar de novo" }));
    // Mesmo card (sem remontar): as opções do dono voltam e 1 toque grava.
    await waitFor(() => expect(opcao(c3, "t3", "No mercado")).toBeTruthy());
    expect(c3.isConnected).toBe(true);
    expect(within(c3).queryByTestId("nota-confirmar-erro")).toBeNull();
    fireEvent.click(opcao(c3, "t3", "No mercado"));
    await waitFor(() => expect(respostas()).toHaveLength(gravadasAntes + 1));
    expect(respostas().at(-1)).toMatchObject({ uid: U.dono, corpo: { _capture: CAP, _t3: 3 } });
    // Gestor com a mesma falha: também sem botões; depois de confirmar, segue só leitura (P6).
    cleanup();
    dados = { ...DADOS_BASE };
    modo.falhaCaptor = true;
    loginComo(U.gestorLider);
    const c4 = (await abrirImovel())!;
    const aviso4 = await within(c4).findByTestId("nota-confirmar-erro");
    for (const o of [...NI.OPCOES_T3, ...NI.OPCOES_T5])
      expect(within(c4).queryByRole("button", { name: o.texto })).toBeNull();
    modo.falhaCaptor = false;
    fireEvent.click(within(aviso4).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(within(c4).queryByTestId("nota-confirmar-erro")).toBeNull());
    await waitFor(() =>
      expect(within(topico(c4, "t3")).getByText("O corretor ainda não respondeu")).toBeTruthy(),
    );
    for (const o of [...NI.OPCOES_T3, ...NI.OPCOES_T5])
      expect(within(c4).queryByRole("button", { name: o.texto })).toBeNull();
    expect(respostas()).toHaveLength(gravadasAntes + 1);
  });
  it("B5 plano anômalo (valores enormes) abre sem travar e avisa que o % é arredondado", async () => {
    executados++;
    dados = {
      ...DADOS_BASE,
      plano_pontos_feitos_vencidos: 99_999_999,
      plano_pontos_vencidos: 100_000_000,
      plano_acoes_vencidas: 557,
      plano_acoes_feitas_vencidas: 556,
      plano_essenciais_atrasadas: 1,
    };
    loginComo(U.dono);
    const inicio = performance.now();
    const card = (await abrirImovel())!;
    const t = topico(card, "t4");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("5 / 5");
    expect(t.textContent).toContain("100,0% (arredondado; a nota usa o valor exato)");
    expect(t.textContent).toContain("99.999.999 de 100.000.000 pontos");
    expect(performance.now() - inicio).toBeLessThan(10_000);
  });
  it("B6 próximos passos: no máximo 3, na ordem de urgência", async () => {
    executados++;
    loginComo(U.dono);
    const card = (await abrirImovel())!;
    const passos = within(within(card).getByTestId("nota-passos")).getAllByRole("listitem");
    expect(passos.map((p) => p.textContent)).toEqual([
      "Colocar o plano em dia: 2 ações essenciais atrasadas.",
      "Responda a posição do preço (ou ligue o Estudo de Mercado) para fechar a nota.",
      "Responda onde fica o imóvel em relação à sua área para fechar a nota.",
    ]);
    // Com mais de 3 regras ativas (renovação + plano + visitas + preço), mostra só as 3 primeiras.
    cleanup();
    dados = {
      ...DADOS_BASE,
      dias_gestao: 200,
      visitas30: 1,
      t3_posicao_preco: 1,
      t3_em: "2026-12-01T12:00:00Z",
    };
    const c2 = (await abrirImovel())!;
    const p2 = within(within(c2).getByTestId("nota-passos")).getAllByRole("listitem");
    expect(p2).toHaveLength(3);
    expect(p2[0].textContent).toContain("mais de 180 dias");
  });
  it("B7 Chrome 390 px na rota viva: sem rolagem lateral, alvos ≥ 44 px e 1 toque responde (print no PR)", async () => {
    executados++;
    const m = await medirNoChrome390();
    expect(m.erro).toBeUndefined();
    expect(m.caminho).toBe("/feedback");
    expect(m.viewport).toBe(390);
    expect(m.rolagemHorizontal).toBe(false);
    expect(m.cardDentroDaTela).toBe(true);
    expect(m.alvos.length).toBeGreaterThanOrEqual(9); // 5 opções de T3 + 4 de T5
    for (const a of m.alvos) {
      expect(a.altura, a.texto).toBeGreaterThanOrEqual(44);
      expect(a.direita, a.texto).toBeLessThanOrEqual(390);
      expect(a.livreParaToque, a.texto).toBe(true);
    }
    expect(m.depoisDoToque.selo).toContain("11 a 14");
    expect(m.depoisDoToque.respondido).toBe(true);
    expect(m.depoisDoToque.rolagemHorizontal).toBe(false);
    expect(m.errosPagina).toEqual([]);
  }, 420_000);
});

// ================================================================ 3 de ajustes de texto (t_4e14c8ed)
describe("Nota do imóvel — ajustes de texto (t_4e14c8ed)", () => {
  /** Textos "sua/suas" de resposta pendente: o gestor que só lê não pode ver nenhum deles. */
  const RESPOSTA_SUA = /sua resposta|respostas? suas?\b/;
  it("A1 gestor líder (não pode responder) lê 'do corretor' na origem de T3/T5 e na provisória, nunca 'sua/suas'; falha ao confirmar mantém 'Sem resposta ainda'", async () => {
    executados++;
    const card = await veNota(U.gestorLider);
    for (const k of ["t3", "t5"])
      expect(topico(card, k).querySelector("[data-origem]")!.textContent).toBe(
        "De onde veio: Falta a resposta do corretor",
      );
    expect(card.textContent).toContain("Nota provisória: faltam 2 respostas do corretor.");
    expect(card.textContent).not.toMatch(RESPOSTA_SUA);
    // Com uma resposta gravada: singular "falta 1 resposta do corretor".
    cleanup();
    dados = { ...DADOS_BASE, t3_posicao_preco: 2, t3_em: "2026-12-01T13:00:00Z" };
    loginComo(U.gestorLider);
    const c2 = (await abrirImovel())!;
    expect(c2.textContent).toContain("Nota provisória: falta 1 resposta do corretor.");
    expect(topico(c2, "t5").querySelector("[data-origem]")!.textContent).toContain(
      "Falta a resposta do corretor",
    );
    expect(c2.textContent).not.toMatch(RESPOSTA_SUA);
    // Caso `confirmar` (não deu para saber quem é o captor): continua "Sem resposta ainda", como antes.
    cleanup();
    dados = { ...DADOS_BASE };
    modo.falhaCaptor = true;
    loginComo(U.gestorLider);
    const c3 = (await abrirImovel())!;
    await within(c3).findByTestId("nota-confirmar-erro");
    expect(topico(c3, "t3").querySelector("[data-origem]")!.textContent).toBe(
      "De onde veio: Sem resposta ainda",
    );
    expect(c3.textContent).not.toContain("do corretor");
  });
  it("A2 dono e admin que respondem continuam lendo 'sua/suas' (e nunca 'do corretor')", async () => {
    executados++;
    for (const uid of [U.dono, U.admin]) {
      cleanup();
      dados = { ...DADOS_BASE };
      const card = await veNota(uid);
      for (const k of ["t3", "t5"])
        expect(topico(card, k).querySelector("[data-origem]")!.textContent).toBe(
          "De onde veio: Falta a sua resposta (1 toque)",
        );
      expect(card.textContent).toContain("Nota provisória: faltam 2 respostas suas.");
      expect(card.textContent).not.toContain("do corretor");
    }
    // Singular para o dono.
    cleanup();
    dados = { ...DADOS_BASE, t5_posicionamento: 4, t5_em: "2026-12-01T13:00:00Z" };
    loginComo(U.dono);
    expect((await abrirImovel())!.textContent).toContain("Nota provisória: falta 1 resposta sua.");
  });
  it("A3 T4 perto do corte: 20,01% aparece '20,0% (arredondado; a nota usa o valor exato)' com nota 2; 20,00% exato fica sem aviso e nota 1", async () => {
    executados++;
    dados = { ...DADOS_BASE, plano_pontos_feitos_vencidos: 2001, plano_pontos_vencidos: 10000 };
    loginComo(U.dono);
    let t = topico((await abrirImovel())!, "t4");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("2 / 5");
    expect(t.querySelector("p")!.textContent).toBe(
      "20,0% (arredondado; a nota usa o valor exato) — Acima de 20% até 40% — aumentar as ações",
    );
    // Controle: o mesmo "20,0%" sem arredondar recebe nota 1 e não traz o aviso.
    cleanup();
    dados = { ...DADOS_BASE, plano_pontos_feitos_vencidos: 2000, plano_pontos_vencidos: 10000 };
    t = topico((await abrirImovel())!, "t4");
    expect(t.querySelector("[data-nota]")!.textContent).toBe("1 / 5");
    expect(t.querySelector("p")!.textContent).toBe("20,0% — Até 20% — aumentar muito as ações");
  });
});

// ================================================================ 3 de PDF/proprietário
/** Lê o texto de um PDF com o pdftotext (o CI instala poppler-utils). */
async function textoDoPdf(bytes: Uint8Array): Promise<string> {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const path = await import("node:path");
  const os = await import("node:os");
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "nota-pdf-"));
  try {
    const arq = path.join(pasta, "f.pdf");
    writeFileSync(arq, bytes);
    return execFileSync("pdftotext", ["-enc", "UTF-8", arq, "-"], { encoding: "utf8" });
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}
/** Toca em "Baixar PDF" da tela e devolve os bytes que o navegador baixaria. */
async function baixarPdfDaTela(): Promise<Uint8Array> {
  let blob: Blob | null = null;
  const criar = vi.fn((b: Blob) => ((blob = b), "blob:ficticio"));
  Object.assign(URL, { createObjectURL: criar, revokeObjectURL: vi.fn() });
  const clique = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  fireEvent.click(screen.getByRole("button", { name: /Baixar PDF/ }));
  await waitFor(() => expect(criar).toHaveBeenCalled(), { timeout: 15_000 });
  clique.mockRestore();
  return await new Promise<Uint8Array>((ok, falha) => {
    const fr = new FileReader();
    fr.onload = () => ok(new Uint8Array(fr.result as ArrayBuffer));
    fr.onerror = () => falha(fr.error);
    fr.readAsArrayBuffer(blob!);
  });
}
/** Tudo que é texto da nota (cabeçalho, faixa, pontos, tópicos, opções e passos possíveis). */
function textosDaNota(card: HTMLElement): (string | RegExp)[] {
  return [
    "Nota do imóvel",
    "não vai para o proprietário",
    /\b\d+ a \d+\b.*(Baixa|Média|Boa|Alta)/,
    /\/ ?24|de 24/,
    /\b[0-9?] \/ [45]\b/,
    "pontos",
    "Tempo da gestão",
    "Posição do preço",
    "Posicionamento",
    "Consultas e visitas",
    "Baixíssima",
    "faixa",
    ...NI.OPCOES_T3.map((o) => o.texto),
    ...NI.OPCOES_T5.map((o) => o.texto),
    ...within(within(card).getByTestId("nota-passos"))
      .getAllByRole("listitem")
      .map((p) => p.textContent!),
    "Colocar o plano em dia",
    "fechar a nota",
    NI.T1_LIMITACAO,
  ];
}
const contem = (txt: string, x: string | RegExp) =>
  typeof x === "string" ? txt.includes(x) : x.test(txt);

describe("Nota do imóvel F5 — nada vai ao proprietário (PDF, imports, mensagem)", () => {
  it("D1 o PDF do mesmo imóvel (botão Baixar PDF da tela) não contém 'Nota do imóvel', faixa nem pontos — e é igual sem a nota", async () => {
    executados++;
    dados = {
      ...DADOS_BASE,
      t3_posicao_preco: 3,
      t3_em: "2026-12-01T12:00:00Z",
      t5_posicionamento: 4,
      t5_em: "2026-12-01T12:00:00Z",
    };
    loginComo(U.dono);
    const card = (await abrirImovel())!;
    expect(selo(card).textContent).toBe("14Média"); // a nota está na tela
    const proibidos = textosDaNota(card);
    const comNota = await textoDoPdf(await baixarPdfDaTela());
    expect(comNota).toContain(COD); // é o PDF do imóvel aberto
    for (const p of proibidos) expect(contem(comNota, p), String(p)).toBe(false);
    expect(comNota).not.toMatch(/\b14\b.*Média|Média.*\b14\b/);
    // Controle: o mesmo imóvel com a nota indisponível gera o MESMO texto de PDF.
    cleanup();
    modo.falhaLeitura = true;
    await abrirImovel();
    const semNota = await textoDoPdf(await baixarPdfDaTela());
    expect(comNota).toBe(semNota);
  }, 60_000);
  it("D2 grafo de imports: owner-feedback-pdf/module/actions não chegam a nota-imovel nem NotaImovelCard", async () => {
    executados++;
    const { readFileSync, existsSync } = await import("node:fs");
    const path = await import("node:path");
    const raiz = process.cwd();
    const resolver = (de: string, esp: string): string | null => {
      const base = esp.startsWith("@/")
        ? path.join(raiz, "src", esp.slice(2))
        : esp.startsWith(".")
          ? path.resolve(path.dirname(de), esp)
          : null;
      if (!base) return null; // pacote externo
      for (const c of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, "index.ts"),
        path.join(base, "index.tsx"),
      ])
        if (existsSync(c) && !c.endsWith("/")) {
          try {
            readFileSync(c, "utf8");
            return c;
          } catch {
            /* pasta */
          }
        }
      return null;
    };
    const visitados = new Set<string>();
    const fila = [
      "owner-feedback-pdf.ts",
      "owner-feedback-module.ts",
      "owner-feedback-actions.ts",
    ].map((f) => path.join(raiz, "src/lib", f));
    for (const f of fila) expect(existsSync(f), f).toBe(true);
    while (fila.length) {
      const f = fila.shift()!;
      if (visitados.has(f)) continue;
      visitados.add(f);
      const src = readFileSync(f, "utf8");
      const esps = [
        ...src.matchAll(
          // import/export … from "x" · import "x" (só efeito) · import("x") (dinâmico)
          /(?:import|export)[^'";]*?from\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
        ),
      ].map((m) => m[1] ?? m[2] ?? m[3]);
      for (const e of esps) {
        expect(e, `${path.relative(raiz, f)} importa ${e}`).not.toMatch(
          /nota-imovel|NotaImovelCard/,
        );
        const r = resolver(f, e);
        if (r) fila.push(r);
      }
    }
    const nomes = [...visitados].map((v) => path.relative(raiz, v));
    expect(nomes.some((n) => /nota-imovel|NotaImovelCard/.test(n))).toBe(false);
    expect(nomes.length).toBeGreaterThanOrEqual(3);
    // Controle de que o detector enxerga um import real: o card importa o módulo da nota.
    const card = readFileSync(
      path.join(raiz, "src/components/feedback/NotaImovelCard.tsx"),
      "utf8",
    );
    expect(card).toMatch(/from "@\/lib\/nota-imovel"/);
  });
  it("D3 a mensagem pronta, a recomendação e o link do WhatsApp não contêm texto da nota (antes e depois de responder)", async () => {
    executados++;
    loginComo(U.dono);
    const card = (await abrirImovel())!;
    const conferir = () => {
      const pre = screen
        .getByText("Prévia do que o proprietário recebe")
        .parentElement!.querySelector("pre")!.textContent!;
      const rec =
        (screen.getByRole("textbox", { name: "" }) as HTMLTextAreaElement | null)?.value ?? "";
      const link = decodeURIComponent(
        (screen.getByRole("link", { name: /Enviar pelo meu WhatsApp/ }) as HTMLAnchorElement).href,
      );
      expect(pre).toContain(COD);
      for (const p of textosDaNota(card))
        for (const [onde, txt] of [
          ["mensagem", pre],
          ["recomendação", rec],
          ["WhatsApp", link],
        ] as const)
          expect(contem(txt, p), `${onde}: ${String(p)}`).toBe(false);
      return pre;
    };
    const antes = conferir();
    fireEvent.click(opcao(card, "t3", "No mercado"));
    await waitFor(() => expect(respostas()).toHaveLength(1));
    fireEvent.click(opcao(card, "t5", "Outra cidade"));
    await waitFor(() => expect(respostas()).toHaveLength(2));
    await waitFor(() => expect(selo(card).textContent).toBe("11Média"));
    const depois = conferir();
    expect(depois).toBe(antes); // responder a nota não muda nada do que vai ao proprietário
  });

  it("rodou exatamente o total esperado (24 da spec + 3 ajustes + esta sentinela = 28)", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});

// ================================================================ Chrome 390 px (rota viva)
type Alvo = {
  texto: string;
  altura: number;
  largura: number;
  direita: number;
  livreParaToque: boolean;
};
type Medida = {
  erro?: string;
  caminho: string;
  viewport: number;
  rolagemHorizontal: boolean;
  cardDentroDaTela: boolean;
  alvos: Alvo[];
  depoisDoToque: { selo: string; respondido: boolean; rolagemHorizontal: boolean };
  errosPagina: string[];
};
/** Mesmo do molde e2e/entrar-como-390: layout autenticado precisa destas RPCs com valor neutro. */
const RPC_LAYOUT: Record<string, unknown> = {
  exclusive_profile_registration: [],
  mt_2b_org_auth_users: [],
  is_platform_super_admin: false,
  exclusive_capture_enabled: true,
  ficha_minha_situacao: { aplica: false },
};
async function medirNoChrome390(): Promise<Medida> {
  const http = await import("node:http");
  const path = await import("node:path");
  const { mkdirSync } = await import("node:fs");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  vi.useRealTimers();
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (rq, rs) => {
    const partes: Buffer[] = [];
    for await (const p of rq) partes.push(p as Buffer);
    if (rq.method === "OPTIONS") {
      rs.writeHead(204, cors);
      return rs.end();
    }
    const url = `${URL_SB}${rq.url ?? "/"}`;
    const caminho = (rq.url ?? "/").split("?")[0];
    let corpo: Record<string, unknown> | null = null;
    try {
      corpo = partes.length ? JSON.parse(Buffer.concat(partes).toString("utf8")) : null;
    } catch {
      corpo = null;
    }
    const auth = typeof rq.headers.authorization === "string" ? rq.headers.authorization : null;
    let resp: Response | null;
    if (caminho === "/auth/v1/user") {
      const uid = subDe(auth);
      resp = uid
        ? json(200, {
            id: uid,
            aud: "authenticated",
            role: "authenticated",
            email: "corretor@example.test",
            app_metadata: {},
            user_metadata: {},
          })
        : json(401, { msg: "invalid jwt" });
    } else if (caminho.startsWith("/auth/v1/")) resp = json(200, {});
    else if (caminho.startsWith("/rest/v1/rpc/") && caminho.slice(13) in RPC_LAYOUT)
      resp = json(200, RPC_LAYOUT[caminho.slice(13)]);
    else
      resp =
        banco(url, rq.method ?? "GET", auth, corpo, String(rq.headers.accept ?? "")) ??
        json(200, null);
    const texto = await resp.text();
    rs.writeHead(resp.status, { "content-type": "application/json", ...cors });
    rs.end(texto);
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  const urlBanco = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const app = `http://127.0.0.1:${livre}`;
  const vite = spawn(
    process.execPath,
    [
      path.join(raiz, "node_modules/vite/bin/vite.js"),
      "dev",
      "--port",
      String(livre),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    {
      cwd: raiz,
      env: {
        ...process.env,
        VITE_SUPABASE_URL: urlBanco,
        SUPABASE_URL: urlBanco,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
        SUPABASE_SERVICE_ROLE_KEY: "sb_secret_teste_ficticio",
        NODE_ENV: "development",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 240_000;
    for (;;) {
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/feedback`, (s) => {
          s.resume();
          pronto((s.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60_000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    const sessao = {
      access_token: tokenDe(U.dono),
      refresh_token: "refresh-ficticio",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: {
        id: U.dono,
        email: "corretor@example.test",
        aud: "authenticated",
        role: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    };
    const pastaPrint = path.join(raiz, "docs/prints/nota-imovel-f5");
    const print = process.env.NOTA_PRINT === "1" ? path.join(pastaPrint, "nota-390.png") : "";
    if (print) mkdirSync(pastaPrint, { recursive: true });
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/nota-imovel-390/medir.mjs")], {
        cwd: raiz,
        env: {
          ...process.env,
          APP: app,
          SESSAO: JSON.stringify(sessao),
          CODIGO: COD,
          PRINT: print,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      p.stdout.on("data", (b) => (out += String(b)));
      p.stderr.on("data", (b) => (err += String(b)));
      p.on("exit", () => (out.includes("MEDIDA_NOTA ") ? ok(out) : falha(new Error(out + err))));
    });
    return JSON.parse(saida.slice(saida.indexOf("MEDIDA_NOTA ") + 12).split("\n")[0]) as Medida;
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
    await act(async () => {});
  }
}
