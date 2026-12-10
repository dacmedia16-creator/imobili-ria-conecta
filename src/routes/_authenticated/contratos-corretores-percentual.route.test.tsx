// @vitest-environment jsdom
/**
 * Contrato do corretor v2 — F2 TELA (cartão t_070d6985; SPEC t_3fcef02a §5, §6, §9 e §10 "F2").
 * Adaptado de kit-testes/modelo-rota-real.test.ts: rota REAL (/contratos-corretores: guarda + tela + diálogo) e
 * supabase-js REAL; só o fetch é fictício. O "banco" fictício reproduz o contrato da F1 publicada
 * (20270328160000):
 *   - contratos_corretores_listar: guarda staff/admin/super_admin da organização da sessão; por pessoa percentual,
 *     prazo_final, sem_percentual, sem_prazo_final; `pendencias` da organização inteira;
 *   - contrato_corretor_percentual_salvar: guarda admin/super_admin; alvo da mesma organização com papel de
 *     contrato; 40/45 sem prazo; 60/70 com prazo opcional; prazo ≥ início; senão 42501/22023 sem efeito;
 *   - contrato_corretor_salvar (início, migration 20270328170000): mesma guarda; só a data basta (meses nulos =
 *     mantém os que existiam; nunca inventa); meses sem data ou fora de 1..120 = 22023; início depois do
 *     prazo final gravado = 22023; percentual e prazo final ficam como estão.
 * A organização vem SEMPRE da sessão, nunca do corpo. Dados 100% sintéticos; nenhuma saída com dado pessoal.
 *
 * Matriz de ações da SPEC §6 (P pode · N não), um teste por célula: 3 ações (listar/filtrar, gravar
 * percentual/prazo, gravar início) × 10 papéis (super_admin, admin, staff, gestor, TL, coordenador, corretor,
 * corretor de outra imobiliária, admin só da outra imobiliária com sessão nesta, sem login) = 30, mais as 3 ações
 * do admin da outra imobiliária (vê e grava só a dela) = 33.
 * A jornada a 390 px roda no Google Chrome real, na rota viva servida pelo `vite dev` (AppShell real).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import path from "node:path";

type Pessoa = {
  user_id: string;
  nome: string;
  data_contrato: string | null;
  prazo_meses: number | null;
  percentual: number | null;
  prazo_final: string | null;
  papel: string; // corretor | gestor | team_leader | estagiario (sem papel de contrato)
};
type Org = { nome: string; pessoas: Pessoa[] };
type Sessao = { userId: string; org: string | null; papeis: Record<string, string[]> };
type Resp = { status: number; body: unknown };

const state = vi.hoisted(() => ({
  sessao: null as null | { userId: string; org: string | null; papeis: Record<string, string[]> },
  orgs: {} as Record<string, unknown>,
  calls: [] as { path: string; body: Record<string, unknown>; org: string | null }[],
  falhaListar: null as null | { status: number; body: unknown },
  falhaSalvar: [] as { status: number; body: unknown }[],
  falhaInicio: [] as { status: number; body: unknown }[],
  corpoListar: null as null | ((b: Record<string, unknown>) => unknown),
}));

const CONTRATO = ["corretor", "gestor", "team_leader"];
const temPrazo = (p: number | null) => p === 60 || p === 70;
function erro(status: number, code: string): Resp {
  return { status, body: { code, message: "mensagem interna do servidor", details: null } };
}
/** O "banco" da F1. `s` = sessão (organização efetiva e papéis por organização). */
function banco(rota: string, body: Record<string, unknown>, s: Sessao | null): Resp {
  const org = s?.org ?? null;
  const papeis = org && s ? (s.papeis[org] ?? []) : [];
  const editor = !!s && !!org && papeis.some((r) => ["admin", "super_admin"].includes(r));
  if (rota === "contratos_corretores_listar") {
    if (state.falhaListar) return state.falhaListar;
    if (!s || !org || !papeis.some((r) => ["staff", "admin", "super_admin"].includes(r)))
      return erro(403, "42501");
    const o = state.orgs[org] as Org;
    const pessoas = o.pessoas.filter((p) => CONTRATO.includes(p.papel)); // estagiário fora
    const linha = (p: Pessoa) => ({
      user_id: p.user_id,
      nome: p.nome,
      equipes: [],
      data_contrato: p.data_contrato,
      prazo_meses: p.prazo_meses,
      tempo_de_casa_meses: null,
      proxima_renovacao: null,
      pendente: !p.data_contrato,
      percentual: p.percentual,
      prazo_final: p.prazo_final,
      aviso_prazo: null,
      sem_percentual: p.percentual === null,
      sem_prazo_final: temPrazo(p.percentual) && p.prazo_final === null,
      sem_data_inicio: !p.data_contrato,
    });
    const corpo = {
      hoje: "2026-12-09",
      imobiliaria: o.nome,
      equipes_opcoes: [],
      total_pendentes: pessoas.filter((p) => !p.data_contrato).length,
      pendencias: {
        sem_percentual: pessoas.filter((p) => p.percentual === null).length,
        sem_prazo_final: pessoas.filter((p) => temPrazo(p.percentual) && !p.prazo_final).length,
        sem_data_inicio: pessoas.filter((p) => !p.data_contrato).length,
      },
      avisos: { aviso_60: 0, aviso_30: 0, vencido: 0 },
      corretores: pessoas
        .filter((p) => !body._so_pendentes || !p.data_contrato)
        .map(linha)
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    };
    return { status: 200, body: state.corpoListar ? state.corpoListar(corpo) : corpo };
  }
  if (rota === "contrato_corretor_percentual_salvar") {
    const falha = state.falhaSalvar.shift();
    if (falha) return falha;
    if (!editor) return erro(403, "42501");
    const alvo = (state.orgs[org!] as Org).pessoas.find((p) => p.user_id === body._user);
    if (!alvo || !CONTRATO.includes(alvo.papel)) return erro(403, "42501");
    const pct = body._percentual as number;
    const prazo = (body._prazo_final ?? null) as string | null;
    if (![40, 45, 60, 70].includes(pct)) return erro(400, "22023");
    if (!temPrazo(pct) && prazo !== null) return erro(400, "22023");
    if (prazo && alvo.data_contrato && prazo < alvo.data_contrato) return erro(400, "22023");
    alvo.percentual = pct;
    alvo.prazo_final = prazo;
    return { status: 204, body: null };
  }
  if (rota === "contrato_corretor_salvar") {
    const falha = state.falhaInicio.shift();
    if (falha) return falha;
    if (!editor) return erro(403, "42501");
    const alvo = (state.orgs[org!] as Org).pessoas.find((p) => p.user_id === body._user);
    if (!alvo || !CONTRATO.includes(alvo.papel)) return erro(403, "42501");
    const data = body._data as string | null;
    const meses = (body._prazo ?? null) as number | null;
    if (!data) return erro(400, "22023");
    if (meses !== null && (meses < 1 || meses > 120)) return erro(400, "22023");
    if (alvo.prazo_final && data > alvo.prazo_final) return erro(400, "22023");
    alvo.data_contrato = data;
    alvo.prazo_meses = meses ?? alvo.prazo_meses;
    return { status: 204, body: null };
  }
  return { status: 404, body: { code: "PGRST202", message: "sem rota" } };
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchDaRede = async (input: RequestInfo | URL, init?: RequestInit) => {
    const caminho = String(input instanceof Request ? input.url : input).slice(
      "https://exemplo-teste.supabase.co".length,
    );
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    state.calls.push({ path: caminho, body, org: state.sessao?.org ?? null });
    const rota = caminho.startsWith("/rest/v1/rpc/")
      ? caminho.slice("/rest/v1/rpc/".length).split("?")[0]
      : caminho;
    const r = banco(rota, body, state.sessao as Sessao | null);
    return new Response(r.status === 204 ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  };
  return {
    supabase: createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: { Authorization: "Bearer cabecalho.usuario-ficticio.assinatura" },
        fetch: fetchDaRede as typeof fetch,
      },
    }),
  };
});
vi.mock("@/lib/auth", () => ({
  ROLE_LABEL: { super_admin: "Administrador principal", admin: "Administrador", staff: "Staff" },
  useAuth: () => {
    const s = state.sessao;
    return {
      roles: s && s.org ? (s.papeis[s.org] ?? []) : [],
      session: s ? { user: { id: s.userId } } : null,
      user: s ? { user_metadata: { full_name: "Emissor Fictício" } } : null,
      loading: false,
    };
  },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: (opts: unknown) => opts,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
import { Route } from "./contratos-corretores";

const options = (
  Route as unknown as {
    options: { beforeLoad: (args: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const P = (
  user_id: string,
  nome: string,
  data_contrato: string | null,
  percentual: number | null,
  prazo_final: string | null,
  papel = "corretor",
): Pessoa => ({
  user_id,
  nome,
  data_contrato,
  prazo_meses: data_contrato ? 12 : null,
  percentual,
  prazo_final,
  papel,
});
function fixtures(): Record<string, Org> {
  return {
    [A]: {
      nome: "Imobiliária Fictícia A",
      pessoas: [
        P("a1", "Pessoa Setenta", "2026-03-01", 70, "2027-06-30"),
        P("a2", "Pessoa Sem Percentual", null, null, null),
        P("a3", "Pessoa Sessenta", "2025-12-09", 60, null, "gestor"),
        P("a4", "Pessoa Quarenta e Cinco", "2024-01-10", 45, null, "team_leader"),
        P("a5", "Pessoa Estagiária", null, null, null, "estagiario"),
        P("a6", "Pessoa Sem Início", null, 70, "2027-06-30"),
        P("a7", "Pessoa Nova", "2026-11-02", null, null),
      ],
    },
    [B]: {
      nome: "Imobiliária Fictícia B",
      pessoas: [P("b1", "Pessoa somente da B", "2026-02-01", null, null)],
    },
  };
}
const NOMES_A = [
  "Pessoa Nova",
  "Pessoa Quarenta e Cinco",
  "Pessoa Sem Início",
  "Pessoa Sem Percentual",
  "Pessoa Sessenta",
  "Pessoa Setenta",
];
const pessoa = (org: string, id: string) =>
  (state.orgs[org] as Org).pessoas.find((p) => p.user_id === id)!;
const chamadas = (rpc: string) =>
  state.calls.filter((c) => c.path.startsWith(`/rest/v1/rpc/${rpc}`));
const leituras = () => chamadas("contratos_corretores_listar");
const escritasPct = () => chamadas("contrato_corretor_percentual_salvar");
const escritasInicio = () => chamadas("contrato_corretor_salvar");
const escritas = () => [...escritasPct(), ...escritasInicio()];
const ctx = () => ({
  context: {
    auth: {
      getAccess: async () => {
        const s = state.sessao;
        if (!s) return null;
        return {
          roles: s.org ? (s.papeis[s.org] ?? []) : [],
          userId: s.userId,
          organizationId: s.org,
          error: false,
        };
      },
    },
  },
});
async function abrir(s: Sessao) {
  state.sessao = s;
  await options.beforeLoad(ctx());
  render(createElement(options.component));
  await waitFor(() => expect(leituras().length).toBeGreaterThan(0));
  await screen.findAllByText(s.org === B ? "Pessoa somente da B" : "Pessoa Setenta");
}
const dialogo = () => screen.getByTestId("editar-percentual");
const botaoEditar = (id: string) => screen.queryByTestId(`editar-${id}`);
async function abrirEdicao(id: string) {
  fireEvent.click(botaoEditar(id)!);
  return within(await screen.findByTestId("editar-percentual"));
}
function digitarPrazo(texto: string) {
  const el = within(dialogo()).getByLabelText("Prazo final") as HTMLInputElement;
  fireEvent.change(el, { target: { value: texto } });
  return el;
}
const salvar = (d: ReturnType<typeof within>, rotulo = "Salvar") =>
  fireEvent.click(d.getByRole("button", { name: rotulo }));
/** Início = só a data (sem prazo em meses: o diálogo nem oferece meses). */
function preencherInicio(d: ReturnType<typeof within>, data: string) {
  fireEvent.change(d.getByLabelText("Data de início"), { target: { value: data } });
}
const nomesNosCartoes = () =>
  Array.from(document.querySelectorAll("[data-contratos-cards] article strong")).map(
    (n) => n.textContent,
  );
const pressionado = (d: ReturnType<typeof within>, p: number) =>
  d.getByTestId(`pct-${p}`).getAttribute("aria-pressed");
const contagens = () =>
  ["Sem percentual", "60/70 sem prazo", "Sem data de início"].map(
    (r) =>
      Array.from(document.querySelectorAll("button"))
        .map((b) => b.textContent ?? "")
        // Só conta rótulo COM número: sem leitura a tela não pode mostrar contagem nenhuma.
        .find((t) => t.startsWith(r) && /\(\d+\)$/.test(t)) ?? null,
  );

const S = {
  superA: { userId: "u-sa", org: A, papeis: { [A]: ["super_admin"] } },
  adminA: { userId: "u-ad", org: A, papeis: { [A]: ["admin"] } },
  staffA: { userId: "u-st", org: A, papeis: { [A]: ["staff"] } },
  gestorA: { userId: "u-ge", org: A, papeis: { [A]: ["gestor"] } },
  tlA: { userId: "u-tl", org: A, papeis: { [A]: ["team_leader"] } },
  coordA: { userId: "u-co", org: A, papeis: { [A]: ["coordenador"] } },
  corretorA: { userId: "u-cA", org: A, papeis: { [A]: ["corretor"] } },
  corretorB: { userId: "u-cB", org: B, papeis: { [B]: ["corretor"] } },
  adminB: { userId: "u-aB", org: B, papeis: { [B]: ["admin"] } },
  adminSoBemA: { userId: "u-x", org: A, papeis: { [B]: ["admin"] } },
} satisfies Record<string, Sessao>;

beforeEach(() => {
  state.sessao = null;
  state.orgs = fixtures();
  state.calls = [];
  state.falhaListar = null;
  state.falhaSalvar = [];
  state.falhaInicio = [];
  state.corpoListar = null;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T15:00:00Z")); // 09/12/2026 12:00 em São Paulo
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let executados = 0;
type Papel = { nome: string; s: Sessao | null; listar: boolean; gravar: boolean; destino: string };
const PAPEIS: Papel[] = [
  { nome: "super_admin", s: S.superA, listar: true, gravar: true, destino: "" },
  { nome: "admin", s: S.adminA, listar: true, gravar: true, destino: "" },
  { nome: "staff", s: S.staffA, listar: true, gravar: false, destino: "" },
  { nome: "gestor", s: S.gestorA, listar: false, gravar: false, destino: "/dashboard" },
  { nome: "team_leader", s: S.tlA, listar: false, gravar: false, destino: "/dashboard" },
  { nome: "coordenador", s: S.coordA, listar: false, gravar: false, destino: "/dashboard" },
  { nome: "corretor", s: S.corretorA, listar: false, gravar: false, destino: "/dashboard" },
  {
    nome: "corretor de outra imobiliária",
    s: S.corretorB,
    listar: false,
    gravar: false,
    destino: "/dashboard",
  },
  {
    nome: "admin só da outra imobiliária, sessão nesta",
    s: S.adminSoBemA,
    listar: false,
    gravar: false,
    destino: "/dashboard",
  },
  { nome: "sem login", s: null, listar: false, gravar: false, destino: "/auth" },
];
const MATRIZ = PAPEIS.length * 3 + 3; // 30 células + 3 do admin da outra imobiliária
const COMPORTAMENTOS = 22;
const JORNADA = 1;
const TOTAL_ESPERADO = MATRIZ + COMPORTAMENTOS + JORNADA + 1; // +1 = reconciliação → 57

/** Papel barrado na guarda: nem a leitura nem qualquer gravação saem; nenhum dado na tela; banco intacto. */
async function barrado(p: Papel) {
  state.sessao = p.s;
  await expect(options.beforeLoad(ctx())).rejects.toMatchObject({ to: p.destino });
  render(createElement(options.component)); // mesmo montando o componente (atalho)
  await act(async () => {});
  expect(document.body.textContent).not.toContain("Pessoa");
  expect(document.querySelectorAll("[data-testid^='editar-']")).toHaveLength(0);
}

describe("F2 matriz — Listar/filtrar (SPEC §6)", () => {
  for (const p of PAPEIS) {
    it(`${p.listar ? "P" : "N"} listar: ${p.nome}`, async () => {
      executados++;
      if (!p.listar) {
        await barrado(p);
        expect(leituras()).toHaveLength(0);
        expect(contagens()).toEqual([null, null, null]);
        return;
      }
      await abrir(p.s!);
      expect(leituras()).toHaveLength(1);
      expect(leituras()[0].org).toBe(A);
      expect(leituras()[0].body).not.toHaveProperty("_org");
      expect([...new Set(nomesNosCartoes())].sort()).toEqual(NOMES_A);
      expect(document.body.textContent).not.toMatch(/Pessoa Estagiária|Pessoa somente da B/);
      expect(contagens()).toEqual([
        "Sem percentual (2)",
        "60/70 sem prazo (1)",
        "Sem data de início (2)",
      ]);
      expect(escritas()).toHaveLength(0);
    });
  }
  it("P listar: admin da outra imobiliária vê só a própria (contagens dela)", async () => {
    executados++;
    await abrir(S.adminB);
    expect(leituras()[0].org).toBe(B);
    expect(nomesNosCartoes()).toEqual(["Pessoa somente da B"]);
    expect(document.body.textContent).not.toMatch(/Pessoa Setenta|Pessoa Sem Percentual/);
    expect(contagens()).toEqual([
      "Sem percentual (1)",
      "60/70 sem prazo (0)",
      "Sem data de início (0)",
    ]);
  });
});

describe("F2 matriz — Gravar percentual/prazo final (SPEC §6)", () => {
  for (const p of PAPEIS) {
    it(`${p.gravar ? "P" : "N"} gravar percentual: ${p.nome}`, async () => {
      executados++;
      if (p.gravar) {
        await abrir(p.s!);
        const d = await abrirEdicao("a7");
        fireEvent.click(d.getByTestId("pct-40"));
        salvar(d);
        await screen.findByText("Contrato de Pessoa Nova salvo.");
        expect(escritasPct()).toHaveLength(1);
        expect(escritasPct()[0]).toMatchObject({ org: A });
        expect(escritasPct()[0].body).toEqual({ _user: "a7", _percentual: 40, _prazo_final: null });
        expect(escritasInicio()).toHaveLength(0); // início não é tocado
        expect(pessoa(A, "a7")).toMatchObject({
          percentual: 40,
          prazo_final: null,
          data_contrato: "2026-11-02",
        });
        await waitFor(() => expect(leituras()).toHaveLength(2)); // relê do banco
        await screen.findByRole("button", { name: "Sem percentual (1)" });
        return;
      }
      if (p.listar) {
        await abrir(p.s!); // staff: lê tudo, sem nenhum controle de edição
        expect(screen.getAllByText("70%").length).toBeGreaterThan(0);
        expect(screen.getAllByText("30/06/2027").length).toBeGreaterThan(0);
        expect(document.querySelectorAll("[data-testid^='editar-']")).toHaveLength(0);
        expect(screen.queryByRole("button", { name: /^(Completar|Editar)/ })).toBeNull();
        expect(screen.queryByTestId("pct-40")).toBeNull();
      } else {
        await barrado(p);
      }
      expect(escritasPct()).toHaveLength(0);
      expect(state.orgs).toEqual(fixtures()); // banco intacto
    });
  }
  it("P gravar percentual: admin da outra imobiliária grava só a própria; A fica intacta", async () => {
    executados++;
    await abrir(S.adminB);
    expect(botaoEditar("a2")).toBeNull();
    const d = await abrirEdicao("b1");
    fireEvent.click(d.getByTestId("pct-45"));
    salvar(d);
    await screen.findByText("Contrato de Pessoa somente da B salvo.");
    expect(escritasPct()[0]).toMatchObject({ org: B, body: { _user: "b1", _percentual: 45 } });
    expect(escritasPct()[0].body).not.toHaveProperty("_org");
    expect(state.orgs[A]).toEqual(fixtures()[A]);
  });
});

describe("F2 matriz — Gravar data de início (SPEC §6/§9)", () => {
  for (const p of PAPEIS) {
    it(`${p.gravar ? "P" : "N"} gravar início: ${p.nome}`, async () => {
      executados++;
      if (p.gravar) {
        await abrir(p.s!);
        expect(contagens()[2]).toBe("Sem data de início (2)");
        // Começa sem início, já com 70% e prazo final: completa só o início.
        const d = await abrirEdicao("a6");
        expect(d.getByTestId("falta-inicio").textContent).toMatch(/Falta a data de início/);
        expect(pressionado(d, 70)).toBe("true");
        // Só a data: nenhum campo/botão de prazo em meses (adendo à SPEC, 09/12/2026).
        expect(d.queryByRole("button", { name: /meses/ })).toBeNull();
        expect(d.queryByText(/Prazo do contrato/)).toBeNull();
        preencherInicio(d, "01/03/2026");
        salvar(d);
        await screen.findByText("Contrato de Pessoa Sem Início salvo.");
        expect(escritasInicio()).toHaveLength(1);
        expect(escritasInicio()[0]).toMatchObject({ org: A });
        expect(escritasInicio()[0].body).toEqual({
          _user: "a6",
          _data: "2026-03-01",
          _prazo: null,
        });
        expect(escritasPct()).toHaveLength(0);
        // Sai da lista "Sem data de início" sem perder percentual nem prazo final.
        expect(pessoa(A, "a6")).toMatchObject({
          data_contrato: "2026-03-01",
          prazo_meses: null, // nunca inventa meses
          percentual: 70,
          prazo_final: "2027-06-30",
        });
        const filtro = await screen.findByRole("button", { name: "Sem data de início (1)" });
        fireEvent.click(filtro);
        await waitFor(() => expect(nomesNosCartoes()).toEqual(["Pessoa Sem Percentual"]));
        return;
      }
      if (p.listar) {
        await abrir(p.s!);
        expect(screen.queryByLabelText("Data de início")).toBeNull();
        expect(screen.queryByRole("button", { name: /Mudar início|Completar/ })).toBeNull();
      } else {
        await barrado(p);
      }
      expect(escritasInicio()).toHaveLength(0);
      expect(state.orgs).toEqual(fixtures());
    });
  }
  it("P gravar início: admin da outra imobiliária muda o início só da própria (Mudar início)", async () => {
    executados++;
    await abrir(S.adminB);
    const d = await abrirEdicao("b1");
    expect(d.queryByLabelText("Data de início")).toBeNull(); // já tem início: fica fechado
    fireEvent.click(d.getByRole("button", { name: "Mudar início" }));
    fireEvent.change(d.getByLabelText("Data de início"), { target: { value: "01/01/2026" } });
    salvar(d);
    await screen.findByText("Contrato de Pessoa somente da B salvo.");
    expect(escritasInicio()[0]).toMatchObject({
      org: B,
      body: { _user: "b1", _data: "2026-01-01", _prazo: null },
    });
    // Mudar só a data mantém os meses que já existiam (a fixture tem 12).
    expect(pessoa(B, "b1")).toMatchObject({ data_contrato: "2026-01-01", prazo_meses: 12 });
    expect(state.orgs[A]).toEqual(fixtures()[A]);
  });
});

describe("F2 comportamento da edição", () => {
  it("percentual começa vazio: nenhum dos 4 marcado, aviso 'Falta escolher' e Salvar desligado", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a7");
    for (const p of [40, 45, 60, 70]) expect(pressionado(d, p)).toBe("false");
    expect(d.getByTestId("falta-percentual").textContent).toBe("Falta escolher o percentual.");
    expect(d.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    salvar(d);
    expect(escritas()).toHaveLength(0);
  });
  it("só existem 4 opções (40/45/60/70); nada de texto livre", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a7");
    const grupo = d.getByRole("group", { name: "Percentual" });
    expect(Array.from(grupo.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
      "40%",
      "45%",
      "60%",
      "70%",
    ]);
    expect(within(grupo).queryByRole("textbox")).toBeNull();
    expect(within(grupo).queryByRole("spinbutton")).toBeNull();
  });
  it("percentual fora da lista vindo do banco (50) é erro de leitura com Tentar de novo, nunca lista", async () => {
    executados++;
    state.corpoListar = (c) => {
      const r = structuredClone(c) as {
        corretores: {
          percentual: number | null;
          sem_percentual: boolean;
          sem_prazo_final: boolean;
        }[];
      };
      // 50 com as marcas coerentes (tem percentual, sem prazo): só a lista 40/45/60/70 pode recusar.
      Object.assign(r.corretores[0], {
        percentual: 50,
        sem_percentual: false,
        sem_prazo_final: false,
      });
      return r;
    };
    state.sessao = S.adminA;
    render(createElement(options.component));
    await screen.findByText("Não consegui carregar os contratos.");
    expect(document.body.textContent).not.toContain("Pessoa");
    state.corpoListar = null;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findAllByText("Pessoa Setenta");
    expect(leituras()).toHaveLength(2);
  });
  it("40% e 45% não mostram o campo de prazo; 60% e 70% mostram", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a7");
    for (const p of [40, 45]) {
      fireEvent.click(d.getByTestId(`pct-${p}`));
      expect(d.queryByLabelText("Prazo final")).toBeNull();
      expect(d.queryByRole("button", { name: "Abrir calendário: prazo final" })).toBeNull();
      expect(d.getByTestId("sem-prazo-final").textContent).toBe(`${p}%: contrato sem prazo final.`);
    }
    for (const p of [60, 70]) {
      fireEvent.click(d.getByTestId(`pct-${p}`));
      expect(d.getByLabelText("Prazo final")).toBeTruthy();
      expect(d.getByRole("button", { name: "Abrir calendário: prazo final" })).toBeTruthy();
      expect(d.getByTestId("falta-prazo").textContent).toContain(`Falta o prazo final (${p}%)`);
    }
  });
  it("60% sem prazo salva (pendência) e entra no filtro '60/70 sem prazo'", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a7");
    fireEvent.click(d.getByTestId("pct-60"));
    salvar(d);
    await screen.findByText("Contrato de Pessoa Nova salvo.");
    expect(escritasPct()[0].body).toEqual({ _user: "a7", _percentual: 60, _prazo_final: null });
    const filtro = await screen.findByRole("button", { name: "60/70 sem prazo (2)" });
    fireEvent.click(filtro);
    expect(filtro.getAttribute("aria-pressed")).toBe("true");
    expect(new Set(nomesNosCartoes())).toEqual(new Set(["Pessoa Nova", "Pessoa Sessenta"]));
  });
  it("trocar 70% → 40% pede confirmação; Cancelar não grava; Apagar e salvar grava sem prazo", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a1");
    expect(pressionado(d, 70)).toBe("true");
    expect((d.getByLabelText("Prazo final") as HTMLInputElement).value).toBe("30/06/2027");
    fireEvent.click(d.getByTestId("pct-40"));
    salvar(d);
    const conf = within(await screen.findByTestId("confirmar-apagar-prazo"));
    expect(conf.getByText(/O prazo final será apagado/)).toBeTruthy();
    fireEvent.click(conf.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByTestId("confirmar-apagar-prazo")).toBeNull());
    expect(escritas()).toHaveLength(0);
    expect(pessoa(A, "a1").prazo_final).toBe("2027-06-30");
    salvar(within(dialogo()));
    fireEvent.click(
      within(await screen.findByTestId("confirmar-apagar-prazo")).getByRole("button", {
        name: "Apagar e salvar",
      }),
    );
    await screen.findByText("Contrato de Pessoa Setenta salvo.");
    expect(escritasPct()).toHaveLength(1);
    expect(escritasPct()[0].body).toEqual({ _user: "a1", _percentual: 40, _prazo_final: null });
    expect(pessoa(A, "a1")).toMatchObject({ percentual: 40, prazo_final: null });
  });
  it("controle: trocar 70% → 60% mantém o prazo sem pedir confirmação", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a1");
    fireEvent.click(d.getByTestId("pct-60"));
    salvar(d);
    await screen.findByText("Contrato de Pessoa Setenta salvo.");
    expect(screen.queryByTestId("confirmar-apagar-prazo")).toBeNull();
    expect(escritasPct()[0].body).toEqual({
      _user: "a1",
      _percentual: 60,
      _prazo_final: "2027-06-30",
    });
  });
  it("prazo final antes do início avisa e não grava; no dia do início é aceito", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a3"); // início 09/12/2025
    digitarPrazo("08122025");
    expect(d.getByRole("alert").textContent).toContain("no dia do início ou depois (09/12/2025)");
    expect(d.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    expect(escritas()).toHaveLength(0);
    digitarPrazo("09122025");
    expect(d.queryByRole("alert")).toBeNull();
    salvar(d);
    await screen.findByText("Contrato de Pessoa Sessenta salvo.");
    expect(escritasPct()[0].body).toEqual({
      _user: "a3",
      _percentual: 60,
      _prazo_final: "2025-12-09",
    });
  });
  it("data que não existe (31/02) e data incompleta não gravam", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a3");
    digitarPrazo("31022027");
    expect(d.getByRole("alert").textContent).toMatch(/Confira o prazo final/);
    expect(d.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    digitarPrazo("3112");
    expect(d.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    expect(escritas()).toHaveLength(0);
  });
  it("virada de mês/ano: 29/02 só existe em ano bissexto", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a3");
    digitarPrazo("29022027");
    expect(d.getByRole("alert")).toBeTruthy();
    digitarPrazo("29022028");
    expect(d.queryByRole("alert")).toBeNull();
    salvar(d);
    await screen.findByText("Contrato de Pessoa Sessenta salvo.");
    expect(escritasPct()[0].body._prazo_final).toBe("2028-02-29");
  });
  it("calendário do prazo: dias antes do início ficam desligados; tocar no dia preenche e grava", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a7"); // início 02/11/2026
    fireEvent.click(d.getByTestId("pct-70"));
    fireEvent.click(d.getByRole("button", { name: "Abrir calendário: prazo final" }));
    const cal = within(d.getByRole("group", { name: "Calendário: prazo final" }));
    expect(cal.getByText(/dezembro de 2026/i)).toBeTruthy(); // abre no mês de hoje (SP)
    fireEvent.click(cal.getByRole("button", { name: "Mês anterior" }));
    expect(
      (cal.getByRole("button", { name: "Prazo 01/11/2026" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (cal.getByRole("button", { name: "Prazo 02/11/2026" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    fireEvent.click(cal.getByRole("button", { name: "Prazo 30/11/2026" }));
    expect((d.getByLabelText("Prazo final") as HTMLInputElement).value).toBe("30/11/2026");
    expect(d.queryByRole("group", { name: "Calendário: prazo final" })).toBeNull();
    salvar(d);
    await screen.findByText("Contrato de Pessoa Nova salvo.");
    expect(escritasPct()[0].body).toEqual({
      _user: "a7",
      _percentual: 70,
      _prazo_final: "2026-11-30",
    });
  });
  it("novo início depois do prazo final já gravado avisa e não grava nada", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a1"); // prazo final 30/06/2027
    fireEvent.click(d.getByRole("button", { name: "Mudar início" }));
    fireEvent.change(d.getByLabelText("Data de início"), { target: { value: "01/07/2027" } });
    expect(d.getByRole("alert").textContent).toContain("no dia do início ou depois (01/07/2027)");
    expect(d.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    salvar(d);
    expect(escritas()).toHaveLength(0);
  });
  it("filtro 'Sem percentual' usa a contagem do banco e mostra só quem falta", async () => {
    executados++;
    await abrir(S.adminA);
    const filtro = screen.getByRole("button", { name: "Sem percentual (2)" });
    fireEvent.click(filtro);
    expect(nomesNosCartoes().sort()).toEqual(["Pessoa Nova", "Pessoa Sem Percentual"]);
    expect(botaoEditar("a7")?.textContent).toBe("Completar");
    expect(screen.getByTestId("folha-meta").textContent).toContain("Sem percentual");
    fireEvent.click(filtro);
    expect(nomesNosCartoes()).toHaveLength(6);
  });
  it("filtro vazio oferece Limpar filtros, que desliga os filtros de completar", async () => {
    executados++;
    for (const p of (state.orgs[A] as Org).pessoas) if (p.percentual === null) p.percentual = 45;
    await abrir(S.adminA);
    const filtro = screen.getByRole("button", { name: "Sem percentual (0)" });
    fireEvent.click(filtro);
    await screen.findByText("Nenhum contrato neste período");
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    expect(filtro.getAttribute("aria-pressed")).toBe("false");
    expect(nomesNosCartoes()).toHaveLength(6);
  });
  it("erro de rede/500: o texto manda tocar em 'Salvar de novo' e esse botão existe e grava", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [
      { status: 500, body: { code: "XX000", message: "mensagem interna do servidor" } },
    ];
    const d = await abrirEdicao("a7");
    fireEvent.click(d.getByTestId("pct-45"));
    salvar(d);
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "Não consegui salvar. Confira a internet e toque em Salvar de novo.",
    );
    expect(document.body.textContent).not.toContain("mensagem interna do servidor");
    expect(d.queryByRole("button", { name: "Salvar" })).toBeNull();
    salvar(d, "Salvar de novo"); // pelo rótulo que o texto cita
    await screen.findByText("Contrato de Pessoa Nova salvo.");
    expect(escritasPct()).toHaveLength(2);
    expect(pessoa(A, "a7").percentual).toBe(45);
  });
  it("recusa de regra (22023): texto fixo com a saída 'Salvar de novo', nada muda", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [erro(400, "22023")];
    const d = await abrirEdicao("a3");
    digitarPrazo("31122027");
    salvar(d);
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "O banco não aceitou estes dados. Confira o início, o percentual e o prazo final e toque em Salvar de novo.",
    );
    expect(d.getByRole("button", { name: "Salvar de novo" })).toBeTruthy();
    expect(pessoa(A, "a3").prazo_final).toBeNull();
  });
  it("recusa de permissão (42501): diz para tocar em Fechar e pedir a um administrador; não grava nem relê", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [erro(403, "42501")]; // papel removido no meio
    const d = await abrirEdicao("a7");
    fireEvent.click(d.getByTestId("pct-45"));
    salvar(d);
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "Você não tem permissão para editar este contrato. Toque em Fechar e peça a um administrador da imobiliária.",
    );
    expect(document.body.textContent).not.toContain("mensagem interna do servidor");
    // Salvar fica desligado (tentar de novo não resolve); trocar o percentual não religa.
    expect(d.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(d.getByTestId("pct-40"));
    salvar(d);
    expect(escritasPct()).toHaveLength(1);
    expect(pessoa(A, "a7").percentual).toBeNull();
    const fechar = d.getAllByRole("button", { name: "Fechar" });
    fireEvent.click(fechar[fechar.length - 1]); // o botão do rodapé
    await waitFor(() => expect(screen.queryByTestId("editar-percentual")).toBeNull());
    expect(screen.queryByTestId("salvo")).toBeNull();
    expect(leituras()).toHaveLength(1);
  });
  it("gravação em duas partes: início salvo e percentual não → avisa e 'Salvar de novo' manda só o que faltou", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [
      { status: 500, body: { code: "XX000", message: "mensagem interna do servidor" } },
    ];
    const d = await abrirEdicao("a2"); // sem início e sem percentual
    preencherInicio(d, "05/05/2026");
    fireEvent.click(d.getByTestId("pct-45"));
    salvar(d);
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "O início foi salvo, mas o percentual não. Não consegui salvar. Confira a internet e toque em Salvar de novo.",
    );
    expect(pessoa(A, "a2")).toMatchObject({ data_contrato: "2026-05-05", percentual: null });
    salvar(d, "Salvar de novo");
    await screen.findByText("Contrato de Pessoa Sem Percentual salvo.");
    expect(escritasInicio()).toHaveLength(1);
    expect(escritasPct()).toHaveLength(2);
    expect(pessoa(A, "a2")).toMatchObject({
      data_contrato: "2026-05-05",
      prazo_meses: null,
      percentual: 45,
    });
    await screen.findByRole("button", { name: "Sem data de início (1)" });
  });
  it("retentativa compara com o GRAVADO: início salvo, percentual falha, devolver o início ao antigo grava o antigo", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [
      { status: 500, body: { code: "XX000", message: "mensagem interna do servidor" } },
    ];
    const d = await abrirEdicao("a7"); // início 02/11/2026, sem percentual
    fireEvent.click(d.getByRole("button", { name: "Mudar início" }));
    preencherInicio(d, "10/11/2026");
    fireEvent.click(d.getByTestId("pct-45"));
    salvar(d);
    expect((await d.findByTestId("erro-salvar")).textContent).toMatch(
      /^O início foi salvo, mas o percentual não\./,
    );
    expect(pessoa(A, "a7").data_contrato).toBe("2026-11-10");
    expect(d.getByText("Início: 10/11/2026")).toBeTruthy(); // o diálogo mostra o que está gravado
    // Volta o início ao valor da abertura: difere do GRAVADO (10/11), então precisa ir ao banco.
    preencherInicio(d, "02/11/2026");
    // Mexer num campo apaga o aviso: o botão volta a ser "Salvar" (o texto que citava "Salvar de novo" sumiu).
    expect(d.queryByTestId("erro-salvar")).toBeNull();
    salvar(d);
    await screen.findByText("Contrato de Pessoa Nova salvo.");
    expect(escritasInicio().map((c) => c.body._data)).toEqual(["2026-11-10", "2026-11-02"]);
    expect(escritasPct()).toHaveLength(2);
    // Estado final = o que a tela confirmou.
    expect(pessoa(A, "a7")).toMatchObject({ data_contrato: "2026-11-02", percentual: 45 });
  });
  it("retentativa no sentido inverso: prazo salvo antes, início falha, devolver o prazo ao antigo grava o antigo", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaInicio = [
      { status: 500, body: { code: "XX000", message: "mensagem interna do servidor" } },
    ];
    const d = await abrirEdicao("a1"); // início 01/03/2026, 70%, prazo 30/06/2027
    // Início novo depois do prazo gravado → o prazo novo vai primeiro.
    fireEvent.click(d.getByRole("button", { name: "Mudar início" }));
    preencherInicio(d, "01/08/2027");
    digitarPrazo("31122028");
    salvar(d);
    expect((await d.findByTestId("erro-salvar")).textContent).toMatch(
      /^O percentual foi salvo, mas o início não\./,
    );
    expect(pessoa(A, "a1")).toMatchObject({
      data_contrato: "2026-03-01",
      prazo_final: "2028-12-31",
    });
    // Desiste do início novo e devolve o prazo ao da abertura: difere do GRAVADO (31/12/2028).
    preencherInicio(d, "01/03/2026");
    digitarPrazo("30062027");
    expect(d.queryByTestId("erro-salvar")).toBeNull();
    salvar(d);
    await screen.findByText("Contrato de Pessoa Setenta salvo.");
    expect(escritasPct().map((c) => c.body._prazo_final)).toEqual(["2028-12-31", "2027-06-30"]);
    expect(escritasInicio()).toHaveLength(1); // só a tentativa que falhou; o início não mudou
    expect(pessoa(A, "a1")).toMatchObject({
      data_contrato: "2026-03-01",
      percentual: 70,
      prazo_final: "2027-06-30",
    });
  });
  it("resposta de leitura sem as contagens da F1 é erro, nunca lista com contagem inventada", async () => {
    executados++;
    state.corpoListar = (c) => ({ ...(c as object), pendencias: undefined });
    state.sessao = S.adminA;
    render(createElement(options.component));
    await screen.findByText("Não consegui carregar os contratos.");
    expect(screen.queryByRole("button", { name: /Sem percentual \(/ })).toBeNull();
  });
  it("estagiário fica fora: não aparece na lista, nas contagens nem tem botão", async () => {
    executados++;
    await abrir(S.adminA);
    expect(document.body.textContent).not.toContain("Pessoa Estagiária");
    expect(botaoEditar("a5")).toBeNull();
    expect(contagens()).toEqual([
      "Sem percentual (2)",
      "60/70 sem prazo (1)",
      "Sem data de início (2)",
    ]);
  });
});

describe("F2 jornada no celular (Chrome real, 390 px, rota viva)", () => {
  it("caminho comum em 3 toques; prazo digitado e pelo calendário; só o início em 3 toques; confirmação 70→40", async () => {
    executados++;
    const r = await jornadaNoChrome390();
    console.log(
      "medida Chrome 390px (dados fictícios):",
      JSON.stringify({ ...r, alvos: r.alvos?.length, escritas: r.escritas.length }),
    );
    expect(r.erro ?? null).toBeNull();
    expect(r.errosPagina).toEqual([]);
    expect(r.externas).toEqual([]);
    expect(r.viewport).toBe(390);
    expect(r.dentroDoAppShell).toBe(true);
    for (const [nome, m] of Object.entries(r.estados))
      expect({ nome, rolagem: m.rolagemHorizontal }).toEqual({ nome, rolagem: false });
    expect(Object.keys(r.estados).sort()).toEqual(
      [
        "calendario",
        "confirmacao",
        "dialogoComum",
        "dialogoInicio",
        "dialogoPrazo",
        "dialogoSoInicio",
        "lista",
      ].sort(),
    );
    expect(r.alvos.length).toBeGreaterThanOrEqual(40);
    expect(r.menores).toEqual([]);
    // Toques contados de verdade (cada toque é um touchStart/touchEnd; o foco no campo conta).
    expect(r.toques).toEqual({
      comum: 3,
      prazoDigitado: 3,
      prazoCalendario: 5,
      soInicio: 3,
      confirmacao: 4,
    });
    expect(r.escritas).toEqual([
      { rpc: "pct", body: { _user: "a2", _percentual: 45, _prazo_final: null } },
      { rpc: "pct", body: { _user: "a3", _percentual: 60, _prazo_final: "2027-12-31" } },
      { rpc: "pct", body: { _user: "a7", _percentual: 70, _prazo_final: r.prazoCalendario } },
      // Só o início, sem prazo em meses (nunca inventa).
      { rpc: "inicio", body: { _user: "a6", _data: "2026-03-01", _prazo: null } },
      { rpc: "pct", body: { _user: "a1", _percentual: 40, _prazo_final: null } },
    ]);
    expect(r.prazoCalendario).toMatch(/^\d{4}-\d{2}-28$/);
    expect(r.contagemDepois).toEqual(["Sem percentual (0)", "60/70 sem prazo (0)"]);
  }, 300_000);
});

describe("F2 reconciliação", () => {
  it("TOTAL reconcilia matriz, comportamentos e jornada", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
    expect(TOTAL_ESPERADO).toBe(57);
  });
});

// =====================================================================================================
// Jornada no Chrome real a 390 px: banco fictício local (o mesmo `banco` acima, por JWT) + `vite dev` do
// repositório + e2e/contratos-percentual-390/jornada.mjs (DevTools Protocol). Rede externa bloqueada.
// =====================================================================================================
type Medida = { rolagemHorizontal: boolean };
type Jornada = {
  erro?: string;
  errosPagina: string[];
  externas: string[];
  viewport: number;
  dentroDoAppShell: boolean;
  estados: Record<string, Medida>;
  alvos: { estado: string; texto: string; altura: number; largura: number }[];
  menores: { estado: string; texto: string; altura: number; largura: number }[];
  toques: Record<string, number>;
  prazoCalendario: string;
  contagemDepois: string[];
  escritas: { rpc: string; body: Record<string, unknown> }[];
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
async function jornadaNoChrome390(): Promise<Jornada> {
  vi.useRealTimers();
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const sessaoAdmin: Sessao = {
    userId: "a0000000-0000-4000-8000-0000000000ad",
    org: A,
    papeis: { [A]: ["admin"] },
  };
  const escritasVivas: { rpc: string; body: Record<string, unknown> }[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const RPCS: Record<string, string> = {
    contratos_corretores_listar: "",
    contrato_corretor_percentual_salvar: "pct",
    contrato_corretor_salvar: "inicio",
  };
  const servidor = http.createServer(async (req, res) => {
    let bruto = "";
    for await (const parte of req) bruto += String(parte);
    const envia = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", ...cors });
      res.end(body === undefined || status === 204 ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    const uid = uidDoAuth(req.headers.authorization);
    const s = uid === sessaoAdmin.userId ? sessaoAdmin : null;
    const objeto = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    if (url.startsWith("/auth/v1/user")) {
      if (!s) return envia(401, { msg: "invalid jwt" });
      return envia(200, {
        id: s.userId,
        aud: "authenticated",
        role: "authenticated",
        email: "admin@example.test",
        app_metadata: {},
        user_metadata: { full_name: "Admin Fictício" },
      });
    }
    if (url.startsWith("/auth/v1/")) return envia(200, {});
    if (url.startsWith("/rest/v1/user_roles"))
      return envia(
        200,
        (s ? s.papeis[A] : []).map((role) => ({ role, organization_id: A })),
      );
    if (url.startsWith("/rest/v1/profiles")) {
      const p = s
        ? {
            id: s.userId,
            ativo: true,
            nome: "Admin Fictício",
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
      const corpo = bruto ? (JSON.parse(bruto) as Record<string, unknown>) : {};
      if (!s) return envia(401, { code: "42501", message: "permission denied" });
      if (rpc in RPCS) {
        if (RPCS[rpc]) escritasVivas.push({ rpc: RPCS[rpc], body: corpo });
        const r = banco(rpc, corpo, s);
        return envia(r.status, r.body);
      }
      if (rpc === "is_platform_super_admin") return envia(200, false);
      if (rpc === "current_org_id") return envia(200, A);
      if (rpc === "ficha_minha_situacao") return envia(200, { aplica: false });
      return envia(200, null);
    }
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
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: sessaoAdmin.userId, exp, role: "authenticated" })}.assinatura-ficticia`,
    refresh_token: "refresh-ficticio",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: sessaoAdmin.userId,
      aud: "authenticated",
      role: "authenticated",
      email: "admin@example.test",
      app_metadata: {},
      user_metadata: { full_name: "Admin Fictício" },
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
        const q = http.get(`${app}/contratos-corretores`, (r) => {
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
      const p = spawn(
        process.execPath,
        [path.join(raiz, "e2e/contratos-percentual-390/jornada.mjs")],
        {
          cwd: raiz,
          env: { ...process.env, APP: app, SESSAO: JSON.stringify(sessao) },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () =>
        o.includes("MEDIDA_PCT ") ? ok(o) : falha(new Error((o + e).slice(-1500))),
      );
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_PCT ") + 11).split("\n")[0]);
    return { ...json, escritas: escritasVivas };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}
