// @vitest-environment jsdom
/**
 * Nota do imóvel — F4 (t_57f2fbb5, SPEC t_cdf9952f §13-F4): selo na lista "Minhas captações".
 * Adaptado de kit-testes/modelo-rota-real.test.ts: a ROTA REAL /minha-carreira (guarda beforeLoad + tela inteira)
 * com o supabase-js real; só a rede é fictícia. O "banco" fictício reproduz o contrato aprovado da F3
 * (nota_imovel_dados: 20 colunas, só as captações em que exclusive_can_view é verdadeiro — captor, gestor/TL líder,
 * admin da org) e de minhas_captacoes (só as captações em que a pessoa é captor, na org da sessão).
 * O cálculo é o calcularNota REAL da F1 (sem mock). Dados 100% fictícios: só ids, códigos e "tipo — bairro".
 *
 * N = 18 exatos = 17 da SPEC §13-F4 (5 faixas + provisória + sem nota + RPC falha + carregando sem salto +
 * 1 toque + nota fora da lista + Chrome 390 px + uma única chamada + 4 negativos da matriz) + 1 sem anúncio (t_4e14c8ed).
 * O total é conferido no afterAll (falha o arquivo se algum teste for pulado ou acrescentado).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import path from "node:path";
import type { NotaImovelDados } from "@/lib/nota-imovel";
import type { MinhaCaptacao } from "@/lib/minha-carreira";

type Sessao = { userId: string; org: string; papeis: string[] };
type Chamada = { path: string; body: Record<string, unknown>; uid: string | null };

const st = vi.hoisted(() => ({
  sessao: null as null | { userId: string; org: string; papeis: string[] },
  calls: [] as { path: string; body: Record<string, unknown>; uid: string | null }[],
  /** Quantas próximas chamadas a nota_imovel_dados falham (404 = função ainda não publicada). */
  falhasNota: 0,
  /** Segura a resposta de nota_imovel_dados até liberar (estado "carregando"). */
  segurar: null as null | Promise<void>,
  /** Simula vazamento do servidor: linhas a mais devolvidas pela RPC (a tela tem de ignorar). */
  extrasNota: [] as unknown[],
  navegou: [] as { to: string; search?: unknown; params?: unknown }[],
  /** Módulo Feedback ao proprietário ligado (owner_feedback_enabled). */
  feedbackLigado: true,
  /** Anúncios com números dos portais (portal_listing_snapshots), por responsável. */
  anuncios: [] as Record<string, unknown>[],
  banco: null as unknown as (
    rota: string,
    body: Record<string, unknown>,
  ) => {
    status: number;
    body: unknown;
  },
}));

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const BASE = "https://exemplo-teste.supabase.co";
  const fetchDaRede = async (input: RequestInfo | URL, init?: RequestInit) => {
    const caminho = String(input instanceof Request ? input.url : input).slice(BASE.length);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    st.calls.push({ path: caminho, body, uid: st.sessao?.userId ?? null });
    const rota = caminho.startsWith("/rest/v1/rpc/")
      ? caminho.slice("/rest/v1/rpc/".length).split("?")[0]
      : caminho.split("?")[0];
    if (rota === "nota_imovel_dados" && st.segurar) await st.segurar;
    const r = st.banco(rota, { ...body, __url: caminho });
    return new Response(r.status === 204 ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  };
  return {
    supabase: createClient(BASE, "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchDaRede as typeof fetch },
    }),
  };
});
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useAuth: () => ({
    user: st.sessao ? { id: st.sessao.userId } : null,
    session: st.sessao ? { user: { id: st.sessao.userId } } : null,
    roles: st.sessao?.papeis ?? [],
    hasRole: (r: string) => (st.sessao?.papeis ?? []).includes(r),
    hasAny: (rs: string[]) => rs.some((r) => (st.sessao?.papeis ?? []).includes(r)),
    loading: false,
  }),
  PapeisRestritos: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@tanstack/react-router", async (original) => {
  const real = await original<Record<string, unknown>>();
  const { createElement: h } = await import("react");
  return {
    ...real,
    createFileRoute: (rota: string) => (options: Record<string, unknown>) => ({
      options,
      // O Feedback recebe o search da última navegação (o toque no selo); a carreira, a aba de pendências.
      useSearch: () =>
        rota.includes("feedback") ? (st.navegou.at(-1)?.search ?? {}) : { aba: "pendencias" },
    }),
    redirect: (opts: unknown) => opts,
    useNavigate: () => () => Promise.resolve(),
    Link: ({
      to,
      search,
      children,
      params,
      ...resto
    }: {
      to: string;
      search?: Record<string, string>;
      params?: unknown;
      children?: ReactNode;
    }) =>
      h(
        "a",
        {
          ...resto,
          href: `${to}${search ? `?${new URLSearchParams(search)}` : ""}`,
          onClick: (e: { preventDefault: () => void }) => {
            e.preventDefault();
            st.navegou.push({ to, search, params });
          },
        },
        children,
      ),
  };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { supabase } = await import("@/integrations/supabase/client");
const { Route } = await import("./minha-carreira");
const { Route: RotaFeedback } = await import("./feedback");

const opcoes = (
  Route as unknown as {
    options: { beforeLoad: (a: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;

// ---------------------------------------------------------------- pessoas e captações fictícias
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const CORRETOR = "c1000000-0000-4000-8000-000000000001"; // captor das captações da equipe X
const OUTRO = "c2000000-0000-4000-8000-000000000002"; // outro corretor da mesma org (equipe Y)
const GESTOR = "d1000000-0000-4000-8000-000000000001"; // líder da equipe X, sem captação própria
const ADMIN = "ad000000-0000-4000-8000-000000000001"; // admin puro da org A
const CORRETOR_B = "cb000000-0000-4000-8000-000000000001"; // corretor da outra imobiliária
const LIDERADOS: Record<string, string[]> = { [GESTOR]: [CORRETOR] };
const ORG_DE: Record<string, string> = {
  [CORRETOR]: A,
  [OUTRO]: A,
  [GESTOR]: A,
  [ADMIN]: A,
  [CORRETOR_B]: B,
};
const SESSOES: Record<string, Sessao> = {
  corretor: { userId: CORRETOR, org: A, papeis: ["corretor"] },
  outro: { userId: OUTRO, org: A, papeis: ["corretor"] },
  gestor: { userId: GESTOR, org: A, papeis: ["gestor"] },
  admin: { userId: ADMIN, org: A, papeis: ["admin"] },
  corretorB: { userId: CORRETOR_B, org: B, papeis: ["corretor"] },
};

const id = (n: number) => `ca000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Captacao = MinhaCaptacao & { captor: string; org: string };
function cap(n: number, captor: string, over: Partial<Captacao> = {}): Captacao {
  return {
    capture_id: id(n),
    imovel: `Apartamento — Bairro Fictício ${n}`,
    status: "aprovada",
    listing_code: `90000${n}-1`,
    coletado_em: null,
    views: 80,
    contacts: 1,
    parado: false,
    vence_em: null,
    dias_restantes: 100,
    captor,
    org: ORG_DE[captor],
    ...over,
  };
}
/** Linha de nota_imovel_dados (as 20 colunas da F3) com padrões neutros. */
function nota(n: number, over: Partial<NotaImovelDados> = {}): NotaImovelDados {
  return {
    capture_id: id(n),
    status: "aprovada",
    imovel: `Apartamento — Bairro Fictício ${n}`,
    signed_on: "2026-11-01",
    dias_gestao: 30,
    prazo_contrato_dias: 365,
    leads30: 0,
    contatos_portal30: 0,
    contatos_portal_confirmado: false,
    visitas30: 0,
    propostas30: 0,
    plano_pontos_feitos_vencidos: 0,
    plano_pontos_vencidos: 0,
    plano_acoes_vencidas: 0,
    plano_acoes_feitas_vencidas: 0,
    plano_essenciais_atrasadas: 0,
    t3_posicao_preco: null,
    t3_em: null,
    t5_posicionamento: null,
    t5_em: null,
    ...over,
  };
}
/** Leitura do ZAP de um anúncio fictício (portal_listing_snapshots, colunas do SNAPSHOT_SELECT). */
function anuncio(codigo: string, responsavel: string, views: number): Record<string, unknown> {
  return {
    portal: "zap",
    collected_on: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10),
    listing_code: codigo,
    broker_id: responsavel,
    window_kind: "cumulative",
    window_from: null,
    window_to: null,
    impressions: null,
    views,
    contacts: 3,
    error: null,
  };
}
const resp = (t3: number, t5: number) => ({
  t3_posicao_preco: t3,
  t3_em: "2026-12-01T12:00:00Z",
  t5_posicionamento: t5,
  t5_em: "2026-12-01T12:00:00Z",
});

let captacoes: Captacao[] = [];
let notas: (NotaImovelDados & { captor: string; org: string })[] = [];
function com(n: number, captor: string, over: Partial<NotaImovelDados> = {}) {
  return { ...nota(n, over), captor, org: ORG_DE[captor] };
}
/** exclusive_can_view da F3: captor, gestor/TL líder do captor, admin/super_admin da org. */
function podeVer(s: Sessao, captor: string, org: string) {
  if (org !== s.org) return false;
  if (captor === s.userId) return true;
  if (s.papeis.some((p) => p === "admin" || p === "super_admin")) return true;
  return (LIDERADOS[s.userId] ?? []).includes(captor);
}
st.banco = (rota, _body) => {
  const s = st.sessao as Sessao | null;
  const ok = (body: unknown) => ({ status: 200, body });
  if (rota === "nota_imovel_dados") {
    if (!s) return { status: 401, body: { code: "42501", message: "permission denied" } };
    if (st.falhasNota > 0) {
      st.falhasNota--;
      return { status: 404, body: { code: "PGRST202", message: "Could not find the function" } };
    }
    const visiveis = notas
      .filter((r) => podeVer(s, r.captor, r.org))
      .map(({ captor: _c, org: _o, ...r }) => r);
    return ok([...visiveis, ...st.extrasNota]);
  }
  if (rota === "minhas_captacoes") {
    if (!s) return { status: 401, body: { code: "42501", message: "permission denied" } };
    return ok(
      captacoes
        .filter((c) => c.captor === s.userId && c.org === s.org)
        .map(({ captor: _c, org: _o, ...c }) => c),
    );
  }
  if (rota === "exclusive_capture_enabled") return ok(Boolean(s));
  // Guarda real do Feedback (owner-feedback-module): só abre com o módulo ligado na imobiliária.
  if (rota === "owner_feedback_enabled") return ok(Boolean(s) && st.feedbackLigado);
  if (rota === "/rest/v1/portal_listing_snapshots") {
    // RLS portal_snap_read: só os anúncios do responsável (captor), na org da sessão. A leitura antiga só do
    // Imovelweb (portal=eq.imovelweb) volta vazia: os anúncios fictícios são do ZAP.
    if (!s || String(_body.__url ?? "").includes("portal=eq.imovelweb")) return ok([]);
    return ok(st.anuncios.filter((a) => a.broker_id === s.userId && ORG_DE[a.broker_id] === s.org));
  }
  if (rota === "current_org_id") return ok(s?.org ?? null);
  if (rota.startsWith("/rest/v1/")) return ok([]);
  return ok([]); // demais blocos da tela (pendências, oportunidades, vouchers...) vazios
};

// ---------------------------------------------------------------- helpers
const getSession = vi.spyOn(supabase.auth, "getSession");
const ctx = () => ({
  context: {
    auth: {
      getAccess: async () =>
        st.sessao
          ? {
              roles: st.sessao.papeis,
              userId: st.sessao.userId,
              organizationId: st.sessao.org,
              error: false,
            }
          : null,
    },
  },
});
async function abrir(s: Sessao | null) {
  st.sessao = s;
  getSession.mockResolvedValue({
    data: { session: s ? ({ user: { id: s.userId } } as never) : null },
    error: null,
  } as never);
  await opcoes.beforeLoad(ctx());
  return render(createElement(opcoes.component));
}
const chamadasNota = () =>
  st.calls.filter((c) => c.path.startsWith("/rest/v1/rpc/nota_imovel_dados"));
const lista = () => screen.findByTestId("minhas-captacoes");
const selos = () =>
  document.querySelectorAll("[data-testid^='nota-selo-']:not([data-testid^='nota-selo-reserva'])");
async function notasProntas() {
  await lista();
  await waitFor(() => expect(chamadasNota().length).toBeGreaterThan(0));
  await waitFor(() =>
    expect(document.querySelector("[data-testid^='nota-selo-reserva']")).toBeNull(),
  );
}

let executados = 0;
beforeEach(() => {
  st.calls = [];
  st.falhasNota = 0;
  st.segurar = null;
  st.extrasNota = [];
  st.navegou = [];
  st.feedbackLigado = true;
  st.anuncios = [];
  captacoes = [];
  notas = [];
});
afterEach(() => cleanup());
afterAll(() => {
  // Fail-closed: nenhum teste pulado nem acrescentado (N da SPEC §13-F4).
  expect(executados).toBe(18);
});

// ---------------------------------------------------------------- 5 faixas
const FAIXAS: {
  faixa: string;
  nome: string;
  total: string;
  cor: string;
  over: Partial<NotaImovelDados>;
}[] = [
  {
    // T1=5 (proposta + 4 visitas), T2=5 (30 dias), T3=5, T4=5 (nada venceu), T5=4 → 24
    faixa: "alta",
    nome: "Alta",
    total: "24",
    cor: "rgb(17, 138, 62)",
    over: { propostas30: 1, visitas30: 4, dias_gestao: 30, ...resp(5, 4) },
  },
  {
    // T1=3 (visita), T2=3 (100 dias), T3=3, T4=4 (70%), T5=3 → 16
    faixa: "boa",
    nome: "Boa",
    total: "16",
    cor: "rgb(77, 143, 32)",
    over: {
      visitas30: 1,
      dias_gestao: 100,
      plano_pontos_feitos_vencidos: 70,
      plano_pontos_vencidos: 100,
      ...resp(3, 3),
    },
  },
  {
    // T1=2 (contatos sem visita), T2=2 (150 dias), T3=2, T4=3 (50%), T5=3 → 12
    faixa: "media",
    nome: "Média",
    total: "12",
    cor: "rgb(217, 164, 0)",
    over: {
      contatos_portal30: 3,
      dias_gestao: 150,
      plano_pontos_feitos_vencidos: 50,
      plano_pontos_vencidos: 100,
      ...resp(2, 3),
    },
  },
  {
    // T1=1, T2=1 (200 dias), T3=2, T4=2 (30%), T5=2 → 8
    faixa: "baixa",
    nome: "Baixa",
    total: "8",
    cor: "rgb(201, 95, 18)",
    over: {
      dias_gestao: 200,
      plano_pontos_feitos_vencidos: 30,
      plano_pontos_vencidos: 100,
      ...resp(2, 2),
    },
  },
  {
    // T1=1, T2=1, T3=1, T4=1 (10%), T5=1 → 5
    faixa: "baixissima",
    nome: "Baixíssima",
    total: "5",
    cor: "rgb(198, 40, 40)",
    over: {
      dias_gestao: 200,
      plano_pontos_feitos_vencidos: 10,
      plano_pontos_vencidos: 100,
      ...resp(1, 1),
    },
  },
];

describe("F4 — selo na lista Minhas captações (rota real /minha-carreira)", () => {
  for (const f of FAIXAS) {
    it(`faixa ${f.nome}: selo "${f.total} · ${f.nome}" com a cor da faixa`, async () => {
      executados++;
      captacoes = [cap(1, CORRETOR)];
      notas = [com(1, CORRETOR, f.over)];
      await abrir(SESSOES.corretor);
      await notasProntas();
      const selo = await screen.findByTestId(`nota-selo-${id(1)}`);
      expect(selo.textContent).toBe(`${f.total} · ${f.nome}`);
      expect(selo.getAttribute("data-faixa")).toBe(f.faixa);
      expect(selo.getAttribute("data-provisoria")).toBe("false");
      expect(selo.style.backgroundColor).toBe(f.cor);
      expect(selo.style.backgroundImage).toBe("");
      expect(selo.getAttribute("aria-label")).toContain(`Nota ${f.total} · ${f.nome}`);
    });
  }

  it('provisória: selo listrado com "9 a 16" e a palavra provisória', async () => {
    executados++;
    // Caso A da maquete: T1=3, T2=3, T4=1, faltam T3 e T5 → 9 a 16.
    captacoes = [cap(1, CORRETOR)];
    notas = [
      com(1, CORRETOR, {
        visitas30: 1,
        dias_gestao: 100,
        plano_pontos_feitos_vencidos: 10,
        plano_pontos_vencidos: 100,
      }),
    ];
    await abrir(SESSOES.corretor);
    await notasProntas();
    const selo = await screen.findByTestId(`nota-selo-${id(1)}`);
    expect(selo.textContent).toBe("9 a 16 · provisória");
    expect(selo.getAttribute("data-provisoria")).toBe("true");
    expect(selo.style.backgroundImage).toContain("repeating-linear-gradient");
    expect(selo.getAttribute("aria-label")).toContain("faltam suas respostas");
  });

  it("sem nota: captação não assinada (fora da RPC ou sem assinatura) fica sem selo", async () => {
    executados++;
    captacoes = [
      cap(1, CORRETOR, { status: "enviada" }), // a F3 não devolve: não assinada
      cap(2, CORRETOR), // aprovada, mas a RPC veio sem data de assinatura
      cap(3, CORRETOR), // controle: assinada, tem selo
    ];
    notas = [
      com(2, CORRETOR, { signed_on: null, dias_gestao: null }),
      com(3, CORRETOR, { ...resp(3, 3) }),
    ];
    await abrir(SESSOES.corretor);
    await notasProntas();
    const ul = await lista();
    expect(within(ul).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByTestId(`nota-selo-${id(1)}`)).toBeNull();
    expect(screen.queryByTestId(`nota-selo-${id(2)}`)).toBeNull();
    expect(screen.getByTestId(`nota-selo-${id(3)}`)).toBeTruthy();
    expect(selos()).toHaveLength(1);
    expect(ul.textContent).not.toMatch(/Nota disponível|erro/i);
  });

  it('RPC falha: lista intacta, linha discreta e "Tentar de novo" que traz o selo', async () => {
    executados++;
    captacoes = [cap(1, CORRETOR), cap(2, CORRETOR, { listing_code: null })];
    notas = [com(1, CORRETOR, resp(3, 3))];
    st.falhasNota = 1; // função ainda não publicada (404 PGRST202)
    await abrir(SESSOES.corretor);
    const aviso = await screen.findByTestId("nota-erro");
    expect(aviso.textContent).toContain("Não consegui calcular a nota agora.");
    const botao = within(aviso).getByRole("button", { name: "Tentar de novo" });
    expect(botao.className).toContain("min-h-11");
    expect(botao.className).not.toMatch(/destructive/);
    expect(aviso.className).not.toMatch(/destructive|red/);
    // A lista continua inteira, sem selo e sem reserva pendurada.
    const ul = await lista();
    expect(within(ul).getAllByRole("listitem")).toHaveLength(2);
    expect(ul.textContent).toContain("Bairro Fictício 1");
    expect(ul.textContent).toContain("Bairro Fictício 2");
    expect(selos()).toHaveLength(0);
    expect(document.querySelector("[data-testid^='nota-selo-reserva']")).toBeNull();
    fireEvent.click(botao);
    await waitFor(() => expect(screen.queryByTestId("nota-erro")).toBeNull());
    // T1=1 (sem consulta), T2=5 (30 dias), T3=3, T4=5 (nada venceu), T5=3 → 17
    expect((await screen.findByTestId(`nota-selo-${id(1)}`)).textContent).toBe("17 · Boa");
    expect(chamadasNota()).toHaveLength(2);
  });

  it("carregando: espaço do selo reservado com o mesmo tamanho (sem salto)", async () => {
    executados++;
    // Devolução 1: minhas_captacoes mostra como "vendida" a aprovada assinada com venda ligada, e a F3 ainda
    // devolve a nota dela (status aprovada, sem finalização). Essa linha também reserva o espaço.
    captacoes = [
      cap(1, CORRETOR),
      cap(2, CORRETOR, { status: "rascunho" }),
      cap(3, CORRETOR, { status: "vendida" }),
      cap(4, CORRETOR, { status: "finalizada" }),
    ];
    notas = [com(1, CORRETOR, resp(3, 3)), com(3, CORRETOR, resp(2, 2))];
    let liberar: () => void = () => {};
    st.segurar = new Promise<void>((ok) => (liberar = ok));
    await abrir(SESSOES.corretor);
    const reserva = await screen.findByTestId(`nota-selo-reserva-${id(1)}`);
    // Rascunho e finalizada nunca têm nota (a F3 não devolve): não reservam espaço.
    expect(screen.queryByTestId(`nota-selo-reserva-${id(2)}`)).toBeNull();
    expect(screen.queryByTestId(`nota-selo-reserva-${id(4)}`)).toBeNull();
    const reservaVendida = screen.getByTestId(`nota-selo-reserva-${id(3)}`);
    const liVendida = reservaVendida.closest("li")!;
    expect(liVendida.firstElementChild).toBe(reservaVendida);
    const tamanho = (e: Element) =>
      e.className
        .split(/\s+/)
        .filter((c) => /^(h|w)-\[|^shrink-0$/.test(c))
        .sort();
    const antes = tamanho(reserva);
    expect(antes).toEqual(["h-[52px]", "shrink-0", "w-[76px]"]);
    const li = reserva.closest("li")!;
    expect(li.firstElementChild).toBe(reserva);
    liberar();
    const selo = await screen.findByTestId(`nota-selo-${id(1)}`);
    expect(tamanho(selo)).toEqual(antes);
    expect(selo.closest("li")).toBe(li);
    expect(li.firstElementChild).toBe(selo);
    // A vendida ganha o selo no mesmo lugar e com o mesmo tamanho da reserva.
    const seloVendida = await screen.findByTestId(`nota-selo-${id(3)}`);
    expect(tamanho(seloVendida)).toEqual(antes);
    expect(liVendida.firstElementChild).toBe(seloVendida);
    expect(screen.queryByTestId(`nota-selo-${id(4)}`)).toBeNull();
  });

  it("1 toque no selo abre o detalhe do imóvel certo no Feedback (guarda real ligada)", async () => {
    executados++;
    captacoes = [
      cap(1, CORRETOR, { listing_code: "900001-1" }),
      cap(2, CORRETOR, { listing_code: "900002-1" }),
    ];
    notas = [com(1, CORRETOR, resp(3, 3)), com(2, CORRETOR, resp(2, 2))];
    // Dois anúncios do corretor com números dos portais; o toque tem de abrir o do selo tocado (900002-1).
    st.anuncios = [anuncio("900001-1", CORRETOR, 111), anuncio("900002-1", CORRETOR, 222)];
    // Controles (devolução 1), cada um tem de reprovar este teste: NOTA_FIXTURE_ANTIGA=1 (fixture antiga: módulo
    // desligado e sem anúncio), =guarda (só o módulo desligado) e =anuncio (só sem o anúncio).
    const controle = process.env.NOTA_FIXTURE_ANTIGA;
    if (controle === "1" || controle === "guarda") st.feedbackLigado = false;
    if (controle === "1" || controle === "anuncio") st.anuncios = [];
    await abrir(SESSOES.corretor);
    await notasProntas();
    fireEvent.click(await screen.findByTestId(`nota-selo-${id(2)}`));
    expect(st.navegou).toEqual([{ to: "/feedback", search: { codigo: "900002-1" } }]);
    cleanup();
    // Destino: a ROTA REAL do Feedback, com a guarda verdadeira (owner_feedback_enabled) e o ?codigo= do toque.
    const destino = (
      RotaFeedback as unknown as {
        options: {
          validateSearch: (r: Record<string, unknown>) => unknown;
          beforeLoad: () => Promise<void>;
          component: () => ReactNode;
        };
      }
    ).options;
    expect(destino.validateSearch({ codigo: "900002-1" })).toEqual({ codigo: "900002-1" });
    await destino.beforeLoad(); // reprova (redirect) se o módulo estiver desligado
    render(createElement(destino.component));
    // Sem nenhum toque a mais: o detalhe do imóvel tocado já está aberto (título + números dele).
    const titulo = await screen.findByRole(
      "heading",
      { level: 1, name: /Imóvel 900002-1/ },
      {
        timeout: 4000,
      },
    );
    expect(titulo.textContent).not.toContain("900001-1");
    expect(screen.queryByText("Feedback ao proprietário")).toBeNull(); // não ficou na lista
    await waitFor(() => expect(document.body.textContent).toContain("222"));
    expect(st.calls.some((c) => c.path.startsWith("/rest/v1/rpc/owner_feedback_enabled"))).toBe(
      true,
    );
  });

  it("sem anúncio ligado (t_4e14c8ed): orientação visível na linha e 1 toque no selo abre a própria captação", async () => {
    executados++;
    captacoes = [
      cap(1, CORRETOR, { listing_code: null }), // sem anúncio, com nota
      cap(2, CORRETOR, { listing_code: "900002-1" }), // controle: com anúncio → Feedback, sem a dica
      cap(3, CORRETOR, { listing_code: null, status: "enviada" }), // sem nota: sem selo e sem dica
    ];
    notas = [com(1, CORRETOR, resp(3, 3)), com(2, CORRETOR, resp(2, 2))];
    await abrir(SESSOES.corretor);
    await notasProntas();
    // O texto está NA TELA (não só no aria-label), na linha de texto do imóvel, junto de "Sem anúncio ligado".
    const dica = screen.getByTestId(`nota-dica-${id(1)}`);
    expect(dica.textContent).toBe(" · toque na nota para ver o detalhe");
    expect(dica.closest("p")!.textContent).toMatch(
      /^Sem anúncio ligado.* · toque na nota para ver o detalhe$/,
    );
    expect(dica.closest("[aria-hidden], .sr-only")).toBeNull();
    expect(screen.queryByTestId(`nota-dica-${id(2)}`)).toBeNull();
    expect(screen.queryByTestId(`nota-dica-${id(3)}`)).toBeNull();
    expect(screen.queryByTestId(`nota-selo-${id(3)}`)).toBeNull();
    // O selo sem anúncio é um link (mesma caixa 76×52) para /exclusividades/$id; o com anúncio segue no Feedback.
    const selo = screen.getByTestId(`nota-selo-${id(1)}`);
    expect(selo.tagName).toBe("A");
    expect(selo.className).toContain("h-[52px]");
    expect(selo.className).toContain("w-[76px]");
    expect(selo.getAttribute("aria-label")).toContain("ver o detalhe na captação");
    fireEvent.click(selo);
    fireEvent.click(screen.getByTestId(`nota-selo-${id(2)}`));
    expect(st.navegou).toEqual([
      { to: "/exclusividades/$id", search: undefined, params: { id: id(1) } },
      { to: "/feedback", search: { codigo: "900002-1" }, params: undefined },
    ]);
  });

  it("nota de captação fora da lista do corretor é ignorada", async () => {
    executados++;
    captacoes = [cap(1, CORRETOR)];
    notas = [com(1, CORRETOR, resp(3, 3))];
    // O servidor (por engano) manda também uma captação que não é dele e uma linha sem id.
    st.extrasNota = [nota(77, resp(5, 4)), { ...nota(78), capture_id: null }];
    await abrir(SESSOES.corretor);
    await notasProntas();
    expect(selos()).toHaveLength(1);
    expect(screen.getByTestId(`nota-selo-${id(1)}`)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(id(77));
    expect(within(await lista()).getAllByRole("listitem")).toHaveLength(1);
  });

  it("Chrome real a 390 px: sem rolagem lateral, alvos ≥ 44 px, sem salto e 1 toque até o Feedback", async () => {
    executados++;
    const r = await medirNoChrome390();
    console.log("medida Chrome 390px (dados fictícios):", JSON.stringify(r));
    expect(r.erro ?? null).toBeNull();
    expect(r.errosPagina).toEqual([]);
    expect(r.externas).toEqual([]);
    expect(r.viewport).toBe(390);
    expect(r.dentroDoAppShell).toBe(true);
    expect(Object.keys(r.estados).sort()).toEqual(["carregando", "erro", "selos"]);
    for (const [nome, m] of Object.entries(r.estados))
      expect({ nome, rolagem: m.rolagemHorizontal }).toEqual({ nome, rolagem: false });
    expect(r.selos).toEqual(["24 · Alta", "9 a 16 · provisória", "12 · Média", "19 · Boa"]);
    // Os 4 selos são links (t_4e14c8ed item 5): 3 com anúncio abrem o Feedback; o da linha 3, sem anúncio,
    // abre a própria captação. Todos com alvo ≥ 44 px (r.menores vazio).
    expect(r.alvos.filter((a) => a.texto.startsWith("Nota"))).toHaveLength(4);
    expect(r.alvos.some((a) => a.texto === "Tentar de novo")).toBe(true);
    expect(r.menores).toEqual([]);
    // Sem salto: a reserva e o selo ocupam o mesmo lugar; o texto do imóvel não se mexe.
    expect(r.salto).toEqual({ caixa: 0, texto: 0 });
    // Também na linha da vendida (devolução 1).
    expect(r.saltoVendida).toEqual({ caixa: 0, texto: 0 });
    expect(r.toquesAteFeedback).toBe(1);
    expect(r.destino).toBe("/feedback?codigo=900001-1");
    // Guarda real ligada e anúncio fornecido: o detalhe do imóvel tocado abre (não só a URL).
    expect(r.detalhe).toBe("Imóvel 900001-1");
    // No `vite dev` o StrictMode do React repete os efeitos ao montar (igual para todas as chamadas da tela).
    // A contagem exata (=1) é a do teste "uma única chamada" acima; aqui: nota junto de minhas_captacoes,
    // nunca uma por captação (3 selos).
    expect(r.chamadasNota).toBeGreaterThanOrEqual(1);
    expect(r.chamadasNota).toBe(r.chamadasCaps);
    expect(r.prints.length).toBe(5);
  }, 300_000);

  it("uma única chamada a nota_imovel_dados para a lista inteira (sem parâmetro)", async () => {
    executados++;
    captacoes = [cap(1, CORRETOR), cap(2, CORRETOR), cap(3, CORRETOR, { parado: true })];
    notas = [com(1, CORRETOR), com(2, CORRETOR), com(3, CORRETOR)];
    await abrir(SESSOES.corretor);
    await notasProntas();
    expect(selos()).toHaveLength(3);
    // Trocar o filtro não busca de novo.
    fireEvent.click(screen.getByRole("button", { name: /Só paradas/ }));
    await waitFor(() =>
      expect(within(screen.getByTestId("minhas-captacoes")).getAllByRole("listitem")).toHaveLength(
        1,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Todas" }));
    await waitFor(() => expect(selos()).toHaveLength(3));
    const c = chamadasNota();
    expect(c).toHaveLength(1);
    expect(c[0].body).toEqual({});
    expect(c[0].uid).toBe(CORRETOR);
    // Ao lado de minhas_captacoes (também 1 vez).
    expect(st.calls.filter((x) => x.path.startsWith("/rest/v1/rpc/minhas_captacoes"))).toHaveLength(
      1,
    );
  });

  // ---------------------------------------------------------------- 4 negativos da matriz §9
  it("NÃO VÊ: admin ou gestor sem captação própria fica sem selo (lista dele é fase 2)", async () => {
    executados++;
    captacoes = [cap(1, CORRETOR)];
    notas = [com(1, CORRETOR, resp(5, 4))];
    // Gestor líder do captor: a RPC devolve a captação da equipe, mas a lista dele está vazia.
    await abrir(SESSOES.gestor);
    await waitFor(() => expect(chamadasNota()).toHaveLength(1));
    await screen.findByText("Cadastre sua primeira captação exclusiva.");
    await new Promise((r) => setTimeout(r, 50));
    expect(selos()).toHaveLength(0);
    expect(document.body.innerHTML).not.toContain(id(1));
    expect(chamadasNota()[0].uid).toBe(GESTOR);
    cleanup();
    // Admin puro: a guarda real manda para Minha imobiliária; a tela nem monta.
    st.calls = [];
    await expect(abrir(SESSOES.admin)).rejects.toEqual({ to: "/minha-imobiliaria" });
    expect(chamadasNota()).toHaveLength(0);
  });

  it("NÃO VÊ: outro corretor da mesma imobiliária não recebe o selo do colega", async () => {
    executados++;
    captacoes = [cap(1, CORRETOR), cap(2, OUTRO)];
    notas = [com(1, CORRETOR, resp(5, 4)), com(2, OUTRO, resp(1, 1))];
    await abrir(SESSOES.outro);
    await notasProntas();
    expect(selos()).toHaveLength(1);
    expect(screen.getByTestId(`nota-selo-${id(2)}`).textContent).toBe("13 · Média");
    expect(screen.queryByTestId(`nota-selo-${id(1)}`)).toBeNull();
    expect(document.body.innerHTML).not.toContain(id(1));
    expect(chamadasNota()[0].uid).toBe(OUTRO);
  });

  it("NÃO VÊ: outra imobiliária não recebe selo de captação da org A", async () => {
    executados++;
    captacoes = [cap(1, CORRETOR), cap(9, CORRETOR_B)];
    notas = [com(1, CORRETOR, resp(5, 4)), com(9, CORRETOR_B, resp(2, 2))];
    await abrir(SESSOES.corretorB);
    await notasProntas();
    expect(selos()).toHaveLength(1);
    expect(screen.getByTestId(`nota-selo-${id(9)}`)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(id(1));
    expect(chamadasNota()[0].uid).toBe(CORRETOR_B);
  });

  it("NÃO VÊ: sem login a rota exige entrar e não chama a nota", async () => {
    executados++;
    captacoes = [cap(1, CORRETOR)];
    notas = [com(1, CORRETOR, resp(5, 4))];
    await expect(abrir(null)).rejects.toEqual({ to: "/dashboard" });
    expect(chamadasNota()).toHaveLength(0);
    expect(document.querySelector("[data-testid='minhas-captacoes']")).toBeNull();
  });
});

// =====================================================================================================
// Chrome real a 390 px: banco fictício local (mesmo contrato acima) + `vite dev` do repositório + layout
// autenticado real (AppShell) + e2e/nota-selo-390/medir.mjs (DevTools Protocol). Rede externa bloqueada.
// Molde aprovado: contratos-corretores-percentual.route.test.tsx.
// =====================================================================================================
type Medida = {
  erro?: string;
  errosPagina: string[];
  externas: string[];
  viewport: number;
  dentroDoAppShell: boolean;
  estados: Record<string, { rolagemHorizontal: boolean }>;
  alvos: { estado: string; texto: string; altura: number; largura: number }[];
  menores: { estado: string; texto: string; altura: number; largura: number }[];
  selos: string[];
  salto: { caixa: number; texto: number };
  saltoVendida: { caixa: number; texto: number };
  detalhe: string;
  toquesAteFeedback: number;
  destino: string;
  prints: string[];
  chamadasNota: number;
  chamadasCaps: number;
};
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function uidDoAuth(auth: string | undefined): string | null {
  const partes = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}
async function medirNoChrome390(): Promise<Medida> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const eu = SESSOES.corretor;
  const capsVivas = [
    cap(1, CORRETOR, { listing_code: "900001-1" }),
    cap(2, CORRETOR, { listing_code: "900002-1", parado: true }),
    cap(3, CORRETOR, {
      listing_code: null,
      imovel: "Casa térrea — Bairro Fictício com nome bem comprido 3",
    }),
    cap(4, CORRETOR, { status: "rascunho", listing_code: null }),
    // Aprovada assinada com venda ligada: minhas_captacoes mostra "vendida"; a F3 ainda devolve a nota.
    cap(5, CORRETOR, { status: "vendida", listing_code: "900005-1" }),
  ].map(({ captor: _c, org: _o, ...c }) => c);
  const notasVivas = [
    nota(1, { propostas30: 1, visitas30: 4, ...resp(5, 4) }),
    nota(2, {
      visitas30: 1,
      dias_gestao: 100,
      plano_pontos_feitos_vencidos: 10,
      plano_pontos_vencidos: 100,
    }),
    nota(3, {
      contatos_portal30: 3,
      dias_gestao: 150,
      plano_pontos_feitos_vencidos: 50,
      plano_pontos_vencidos: 100,
      ...resp(2, 3),
    }),
    nota(5, { visitas30: 1, ...resp(3, 3) }),
  ];
  // Anúncio do 1º selo com números do ZAP (o Feedback abre o detalhe dele).
  const anuncioVivo = anuncio("900001-1", CORRETOR, 333);
  let cenario = "lento";
  let chamadasNotaVivas = 0;
  let chamadasCapsVivas = 0;
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (req, res) => {
    let bruto = "";
    for await (const parte of req) bruto += String(parte);
    void bruto;
    const envia = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", ...cors });
      res.end(body === undefined || status === 204 ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    if (url.startsWith("/__cenario")) {
      cenario = new URL(url, "http://x").searchParams.get("c") ?? cenario;
      chamadasNotaVivas = 0;
      chamadasCapsVivas = 0;
      return envia(200, { cenario });
    }
    if (url.startsWith("/__chamadas"))
      return envia(200, { nota: chamadasNotaVivas, caps: chamadasCapsVivas });
    const logado = uidDoAuth(req.headers.authorization) === eu.userId;
    const objeto = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    if (url.startsWith("/auth/v1/user")) {
      if (!logado) return envia(401, { msg: "invalid jwt" });
      return envia(200, {
        id: eu.userId,
        aud: "authenticated",
        role: "authenticated",
        email: "corretor@example.test",
        app_metadata: {},
        user_metadata: { full_name: "Corretor Fictício" },
      });
    }
    if (url.startsWith("/auth/v1/")) return envia(200, {});
    if (url.startsWith("/rest/v1/user_roles"))
      return envia(
        200,
        logado ? [{ role: "corretor", organization_id: A, user_id: eu.userId }] : [],
      );
    // "Complete seu cadastro" (perfil e foto) não é desta fatia: sem a leitura do perfil com foto o porteiro libera
    // a tela (mesmo recurso do e2e/feedback-imovelweb-390/mock-supabase.mjs).
    if (url.startsWith("/rest/v1/profiles") && url.includes("avatar_url"))
      return envia(500, { message: "fora do escopo da prova" });
    if (url.startsWith("/rest/v1/profiles")) {
      const p = logado
        ? {
            id: eu.userId,
            ativo: true,
            nome: "Corretor Fictício",
            telefone: null,
            avatar_url: null,
            organization_id: A,
          }
        : null;
      return objeto
        ? p
          ? envia(200, p)
          : envia(406, { code: "PGRST116" })
        : envia(200, p ? [p] : []);
    }
    if (url.startsWith("/rest/v1/rpc/")) {
      const rpc = url.slice("/rest/v1/rpc/".length).split("?")[0];
      if (!logado) return envia(401, { code: "42501", message: "permission denied" });
      if (rpc === "nota_imovel_dados") {
        chamadasNotaVivas++;
        if (cenario === "falha")
          return envia(404, { code: "PGRST202", message: "Could not find the function" });
        if (cenario === "lento") await new Promise((r) => setTimeout(r, 2500));
        return envia(200, notasVivas);
      }
      if (rpc === "minhas_captacoes") {
        chamadasCapsVivas++;
        return envia(200, capsVivas);
      }
      if (rpc === "exclusive_capture_enabled") return envia(200, true);
      // Guarda real do Feedback ligada (devolução 1).
      if (rpc === "owner_feedback_enabled") return envia(200, true);
      if (rpc === "is_platform_super_admin") return envia(200, false);
      if (rpc === "current_org_id") return envia(200, A);
      if (rpc === "ficha_minha_situacao") return envia(200, { aplica: false });
      return envia(200, []);
    }
    if (url.startsWith("/rest/v1/portal_listing_snapshots"))
      return envia(200, logado && !url.includes("portal=eq.imovelweb") ? [anuncioVivo] : []);
    return objeto ? envia(406, { code: "PGRST116" }) : envia(200, []);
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
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sessao = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: eu.userId, exp, role: "authenticated" })}.assinatura-ficticia`,
    refresh_token: "refresh-ficticio",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: eu.userId,
      aud: "authenticated",
      role: "authenticated",
      email: "corretor@example.test",
      app_metadata: {},
      user_metadata: { full_name: "Corretor Fictício" },
      created_at: "2026-12-01T00:00:00Z",
    },
  };
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: urlBanco,
    SUPABASE_URL: urlBanco,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    NODE_ENV: "development",
  };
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
    { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 180000;
    for (;;) {
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/minha-carreira`, (r) => {
          r.resume();
          pronto((r.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/nota-selo-390/medir.mjs")], {
        cwd: raiz,
        env: {
          ...process.env,
          APP: app,
          MOCK: urlBanco,
          SESSAO: JSON.stringify(sessao),
          OUT_DIR: process.env.NOTA_SELO_PRINTS ?? "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () =>
        o.includes("MEDIDA_NOTA ") ? ok(o) : falha(new Error((o + e).slice(-1500))),
      );
    });
    return JSON.parse(saida.slice(saida.indexOf("MEDIDA_NOTA ") + 12).split("\n")[0]) as Medida;
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}
