// @vitest-environment jsdom
/**
 * Contrato do corretor v2 — F2 TELA (cartão t_070d6985; SPEC t_3fcef02a §5, §6, §9 e §10 "F2").
 * Adaptado de kit-testes/modelo-rota-real.test.ts: rota REAL (/contratos-corretores: guarda + tela + diálogo) e
 * supabase-js REAL; só o fetch é fictício. O "banco" fictício reproduz o contrato da F1 publicada
 * (20270328160000): contratos_corretores_listar (guarda staff/admin/super_admin da organização da sessão, campos
 * percentual/prazo_final/sem_percentual/sem_prazo_final e contagens `pendencias` da organização inteira) e
 * contrato_corretor_percentual_salvar (guarda admin/super_admin da organização da sessão; alvo da mesma organização
 * com papel de contrato; 40/45 sem prazo; 60/70 com prazo opcional; prazo ≥ início; senão 42501/22023 sem efeito).
 * A organização vem SEMPRE da sessão, nunca do corpo. Dados 100% sintéticos; nenhuma saída com dado pessoal.
 *
 * Matriz de ações da SPEC §6 (P pode · N não): Listar/filtrar P super_admin, admin, staff; Gravar P super_admin,
 * admin. N: gestor, TL, coordenador, corretor, outra organização, sem login. Um teste por célula abaixo.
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

const state = vi.hoisted(() => ({
  sessao: null as null | { userId: string; org: string | null; papeis: Record<string, string[]> },
  orgs: {} as Record<string, unknown>,
  calls: [] as { path: string; body: Record<string, unknown>; org: string | null }[],
  falhaListar: null as null | { status: number; body: unknown },
  falhaSalvar: [] as { status: number; body: unknown }[],
  corpoListar: null as null | ((b: Record<string, unknown>) => unknown),
}));

const CONTRATO = ["corretor", "gestor", "team_leader"];
const temPrazo = (p: number | null) => p === 60 || p === 70;
function erro(status: number, code: string) {
  return { status, body: { code, message: "mensagem interna do servidor", details: null } };
}
/** O "banco" da F1. `s` = sessão (organização efetiva e papéis por organização). */
function banco(
  rota: string,
  body: Record<string, unknown>,
  s: Sessao | null,
): { status: number; body: unknown } {
  const org = s?.org ?? null;
  const papeis = org && s ? (s.papeis[org] ?? []) : [];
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
    if (!s || !org || !papeis.some((r) => ["admin", "super_admin"].includes(r)))
      return erro(403, "42501");
    const o = state.orgs[org] as Org;
    const alvo = o.pessoas.find((p) => p.user_id === body._user);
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
function fixtures(): Record<string, Org> {
  return {
    [A]: {
      nome: "Imobiliária Fictícia A",
      pessoas: [
        {
          user_id: "a1",
          nome: "Pessoa Setenta",
          data_contrato: "2026-03-01",
          prazo_meses: 12,
          percentual: 70,
          prazo_final: "2027-06-30",
          papel: "corretor",
        },
        {
          user_id: "a2",
          nome: "Pessoa Sem Percentual",
          data_contrato: null,
          prazo_meses: null,
          percentual: null,
          prazo_final: null,
          papel: "corretor",
        },
        {
          user_id: "a3",
          nome: "Pessoa Sessenta",
          data_contrato: "2025-12-09",
          prazo_meses: 12,
          percentual: 60,
          prazo_final: null,
          papel: "gestor",
        },
        {
          user_id: "a4",
          nome: "Pessoa Quarenta e Cinco",
          data_contrato: "2024-01-10",
          prazo_meses: 12,
          percentual: 45,
          prazo_final: null,
          papel: "team_leader",
        },
        {
          user_id: "a5",
          nome: "Pessoa Estagiária",
          data_contrato: null,
          prazo_meses: null,
          percentual: null,
          prazo_final: null,
          papel: "estagiario",
        },
      ],
    },
    [B]: {
      nome: "Imobiliária Fictícia B",
      pessoas: [
        {
          user_id: "b1",
          nome: "Pessoa somente da B",
          data_contrato: "2026-02-01",
          prazo_meses: 12,
          percentual: null,
          prazo_final: null,
          papel: "corretor",
        },
      ],
    },
  };
}
const pessoa = (org: string, id: string) =>
  (state.orgs[org] as Org).pessoas.find((p) => p.user_id === id)!;
const chamadas = (rpc: string) =>
  state.calls.filter((c) => c.path.startsWith(`/rest/v1/rpc/${rpc}`));
const leituras = () => chamadas("contratos_corretores_listar");
const escritas = () => chamadas("contrato_corretor_percentual_salvar");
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
const nomesNosCartoes = () =>
  Array.from(document.querySelectorAll("[data-contratos-cards] article strong")).map(
    (n) => n.textContent,
  );
const pressionado = (d: ReturnType<typeof within>, p: number) =>
  d.getByTestId(`pct-${p}`).getAttribute("aria-pressed");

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
// Matriz (SPEC §6): 3 positivos (super_admin, admin, staff só lê) + 7 negativos de rota + 4 células extras
// (outra imobiliária, recusa 42501 do banco, estagiário fora, gestor/TL com contrato) = 14.
// Comportamentos = 15; jornada 390 px = 1; reconciliação = 1. TOTAL = 31.
const NEGADOS: [string, Sessao | null, string][] = [
  ["gestor", S.gestorA, "/dashboard"],
  ["team_leader", S.tlA, "/dashboard"],
  ["coordenador", S.coordA, "/dashboard"],
  ["corretor", S.corretorA, "/dashboard"],
  ["corretor de outra imobiliária", S.corretorB, "/dashboard"],
  ["admin só da outra imobiliária, sessão nesta", S.adminSoBemA, "/dashboard"],
  ["sem login", null, "/auth"],
];
const MATRIZ = 3 + NEGADOS.length + 4;
const COMPORTAMENTOS = 15;
const JORNADA = 1;
const TOTAL_ESPERADO = MATRIZ + COMPORTAMENTOS + JORNADA + 1; // +1 = reconciliação

describe("F2 contrato do corretor v2 — matriz de acesso (listar/filtrar e gravar)", () => {
  it("P listar + P gravar: super_admin escolhe 45% para quem está sem percentual", async () => {
    executados++;
    await abrir(S.superA);
    const d = await abrirEdicao("a2");
    fireEvent.click(d.getByTestId("pct-45"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Sem Percentual salvo.");
    expect(escritas()).toHaveLength(1);
    expect(escritas()[0].body).toEqual({ _user: "a2", _percentual: 45, _prazo_final: null });
    expect(escritas()[0].body).not.toHaveProperty("_org");
    expect(pessoa(A, "a2").percentual).toBe(45);
    // Relê do banco: lista e contagem atualizadas, sem recarregar a página.
    await waitFor(() => expect(leituras()).toHaveLength(2));
    await screen.findByRole("button", { name: "Sem percentual (0)" });
  });
  it("P listar + P gravar: admin escolhe 60% com prazo final digitado só com números", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a2");
    fireEvent.click(d.getByTestId("pct-60"));
    expect(digitarPrazo("31122027").value).toBe("31/12/2027");
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Sem Percentual salvo.");
    expect(escritas()[0].body).toEqual({
      _user: "a2",
      _percentual: 60,
      _prazo_final: "2027-12-31",
    });
    expect(pessoa(A, "a2")).toMatchObject({ percentual: 60, prazo_final: "2027-12-31" });
  });
  it("P listar, N gravar: staff vê percentual, prazo e contagens, mas nenhum botão de edição", async () => {
    executados++;
    await abrir(S.staffA);
    expect(screen.getByRole("button", { name: "Sem percentual (1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "60/70 sem prazo (1)" })).toBeTruthy();
    expect(screen.getAllByText("70%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("30/06/2027").length).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-testid^='editar-']")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Completar|Editar/ })).toBeNull();
    expect(escritas()).toHaveLength(0);
  });
  for (const [papel, s, destino] of NEGADOS) {
    it(`N listar, N gravar: ${papel} não abre a tela e não consulta nem grava`, async () => {
      executados++;
      state.sessao = s;
      await expect(options.beforeLoad(ctx())).rejects.toMatchObject({ to: destino });
      // Mesmo montando o componente (atalho), sem papel nada é lido nem gravado.
      render(createElement(options.component));
      await act(async () => {});
      expect(leituras()).toHaveLength(0);
      expect(escritas()).toHaveLength(0);
      expect(document.body.textContent).not.toContain("Pessoa");
      expect(screen.queryByTestId("filtros-completar")?.textContent ?? "").not.toMatch(/\(\d+\)/);
    });
  }
  it("outra imobiliária: admin B vê e grava só a própria; nada de A aparece e o corpo não leva organização", async () => {
    executados++;
    await abrir(S.adminB);
    expect(document.body.textContent).not.toMatch(/Pessoa Setenta|Pessoa Sem Percentual/);
    expect(botaoEditar("a2")).toBeNull();
    const d = await abrirEdicao("b1");
    fireEvent.click(d.getByTestId("pct-40"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa somente da B salvo.");
    expect(escritas()[0]).toMatchObject({ org: B, body: { _user: "b1", _percentual: 40 } });
    expect(escritas()[0].body).not.toHaveProperty("_org");
    expect(pessoa(A, "a2").percentual).toBeNull(); // A intacta
  });
  it("banco recusa (42501: papel removido no meio): texto fixo, nada muda e o diálogo continua para tentar de novo", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [erro(403, "42501")];
    const d = await abrirEdicao("a2");
    fireEvent.click(d.getByTestId("pct-45"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "Você não tem permissão para editar este contrato.",
    );
    expect(document.body.textContent).not.toContain("mensagem interna do servidor");
    expect(pessoa(A, "a2").percentual).toBeNull();
    expect(screen.queryByTestId("salvo")).toBeNull();
    expect(leituras()).toHaveLength(1);
  });
  it("estagiário fica fora: não aparece na lista, nas contagens nem tem botão", async () => {
    executados++;
    await abrir(S.adminA);
    expect(document.body.textContent).not.toContain("Pessoa Estagiária");
    expect(botaoEditar("a5")).toBeNull();
    expect(screen.getByRole("button", { name: "Sem percentual (1)" })).toBeTruthy();
  });
  it("gestor e team leader COM contrato aparecem para o admin e podem ser completados", async () => {
    executados++;
    await abrir(S.adminA);
    expect(botaoEditar("a3")?.textContent).toBe("Completar"); // 60% sem prazo = pendência
    expect(botaoEditar("a4")?.textContent).toBe("Editar percentual");
  });
});

describe("F2 contrato do corretor v2 — comportamento da edição", () => {
  it("percentual começa vazio: nenhum dos 4 marcado, aviso 'Falta escolher' e Salvar desligado", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a2");
    for (const p of [40, 45, 60, 70]) expect(pressionado(d, p)).toBe("false");
    expect(d.getByTestId("falta-percentual").textContent).toBe("Falta escolher o percentual.");
    expect(d.getByTestId("salvar-percentual").hasAttribute("disabled")).toBe(true);
    fireEvent.click(d.getByTestId("salvar-percentual"));
    expect(escritas()).toHaveLength(0);
  });
  it("só existem 4 opções (40/45/60/70); nada de texto livre", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a2");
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
      const r = structuredClone(c) as { corretores: { percentual: number | null }[] };
      r.corretores[0].percentual = 50;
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
    const d = await abrirEdicao("a2");
    for (const p of [40, 45]) {
      fireEvent.click(d.getByTestId(`pct-${p}`));
      expect(d.queryByLabelText("Prazo final")).toBeNull();
      expect(d.getByTestId("sem-prazo-final").textContent).toBe(`${p}%: contrato sem prazo final.`);
    }
    for (const p of [60, 70]) {
      fireEvent.click(d.getByTestId(`pct-${p}`));
      expect(d.getByLabelText("Prazo final")).toBeTruthy();
      expect(d.getByTestId("falta-prazo").textContent).toContain(`Falta o prazo final (${p}%)`);
    }
  });
  it("60% sem prazo salva (pendência) e entra no filtro '60/70 sem prazo'", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a2");
    fireEvent.click(d.getByTestId("pct-60"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Sem Percentual salvo.");
    expect(escritas()[0].body).toEqual({ _user: "a2", _percentual: 60, _prazo_final: null });
    const filtro = await screen.findByRole("button", { name: "60/70 sem prazo (2)" });
    fireEvent.click(filtro);
    expect(filtro.getAttribute("aria-pressed")).toBe("true");
    expect(new Set(nomesNosCartoes())).toEqual(
      new Set(["Pessoa Sem Percentual", "Pessoa Sessenta"]),
    );
  });
  it("trocar 70% → 40% pede confirmação; Cancelar não grava; confirmar grava sem prazo", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a1");
    expect(pressionado(d, 70)).toBe("true");
    expect((d.getByLabelText("Prazo final") as HTMLInputElement).value).toBe("30/06/2027");
    fireEvent.click(d.getByTestId("pct-40"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    const conf = within(await screen.findByTestId("confirmar-apagar-prazo"));
    expect(conf.getByText(/O prazo final será apagado/)).toBeTruthy();
    fireEvent.click(conf.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByTestId("confirmar-apagar-prazo")).toBeNull());
    expect(escritas()).toHaveLength(0);
    expect(pessoa(A, "a1").prazo_final).toBe("2027-06-30");
    fireEvent.click(within(dialogo()).getByTestId("salvar-percentual"));
    fireEvent.click(
      within(await screen.findByTestId("confirmar-apagar-prazo")).getByRole("button", {
        name: "Apagar e salvar",
      }),
    );
    await screen.findByText("Contrato de Pessoa Setenta salvo.");
    expect(escritas()).toHaveLength(1);
    expect(escritas()[0].body).toEqual({ _user: "a1", _percentual: 40, _prazo_final: null });
    expect(pessoa(A, "a1")).toMatchObject({ percentual: 40, prazo_final: null });
  });
  it("controle: trocar 70% → 60% mantém o prazo sem pedir confirmação", async () => {
    executados++;
    await abrir(S.adminA);
    const d = await abrirEdicao("a1");
    fireEvent.click(d.getByTestId("pct-60"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Setenta salvo.");
    expect(screen.queryByTestId("confirmar-apagar-prazo")).toBeNull();
    expect(escritas()[0].body).toEqual({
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
    expect(d.getByTestId("salvar-percentual").hasAttribute("disabled")).toBe(true);
    expect(escritas()).toHaveLength(0);
    digitarPrazo("09122025");
    expect(d.queryByRole("alert")).toBeNull();
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Sessenta salvo.");
    expect(escritas()[0].body).toEqual({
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
    expect(d.getByTestId("salvar-percentual").hasAttribute("disabled")).toBe(true);
    digitarPrazo("3112");
    expect(d.getByTestId("salvar-percentual").hasAttribute("disabled")).toBe(true);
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
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Sessenta salvo.");
    expect(escritas()[0].body._prazo_final).toBe("2028-02-29");
  });
  it("filtro 'Sem percentual' usa a contagem do banco e mostra só quem falta", async () => {
    executados++;
    await abrir(S.adminA);
    const filtro = screen.getByRole("button", { name: "Sem percentual (1)" });
    fireEvent.click(filtro);
    expect(nomesNosCartoes()).toEqual(["Pessoa Sem Percentual"]);
    expect(botaoEditar("a2")?.textContent).toBe("Completar");
    expect(screen.getByTestId("folha-meta").textContent).toContain("Sem percentual");
    fireEvent.click(filtro);
    expect(nomesNosCartoes()).toHaveLength(4);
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
    expect(nomesNosCartoes()).toHaveLength(4);
  });
  it("erro ao salvar (rede/500) mostra texto fixo e Salvar de novo grava", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [
      { status: 500, body: { code: "XX000", message: "mensagem interna do servidor" } },
    ];
    const d = await abrirEdicao("a2");
    fireEvent.click(d.getByTestId("pct-45"));
    fireEvent.click(d.getByTestId("salvar-percentual"));
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "Não consegui salvar. Confira a internet e toque em Salvar de novo.",
    );
    expect(document.body.textContent).not.toContain("mensagem interna do servidor");
    fireEvent.click(d.getByTestId("salvar-percentual"));
    await screen.findByText("Contrato de Pessoa Sem Percentual salvo.");
    expect(escritas()).toHaveLength(2);
    expect(pessoa(A, "a2").percentual).toBe(45);
  });
  it("recusa de regra (22023) explica sem repetir o servidor e não muda nada", async () => {
    executados++;
    await abrir(S.adminA);
    state.falhaSalvar = [erro(400, "22023")];
    const d = await abrirEdicao("a3");
    digitarPrazo("31122027");
    fireEvent.click(d.getByTestId("salvar-percentual"));
    expect((await d.findByTestId("erro-salvar")).textContent).toBe(
      "O banco não aceitou estes dados. Confira o percentual e o prazo final.",
    );
    expect(pessoa(A, "a3").prazo_final).toBeNull();
  });
  it("resposta de leitura sem as contagens da F1 é erro, nunca lista com contagem inventada", async () => {
    executados++;
    state.corpoListar = (c) => ({ ...(c as object), pendencias: undefined });
    state.sessao = S.adminA;
    render(createElement(options.component));
    await screen.findByText("Não consegui carregar os contratos.");
    expect(screen.queryByRole("button", { name: /Sem percentual \(/ })).toBeNull();
  });
});

describe("F2 jornada no celular (Chrome real, 390 px, rota viva)", () => {
  it("admin completa 70% + prazo em poucos toques; sem rolagem lateral e alvos ≥ 44 px", async () => {
    executados++;
    const r = await jornadaNoChrome390();
    console.log(
      "medida Chrome 390px (dados fictícios):",
      JSON.stringify({ ...r, alvos: r.alvos.length, menores: r.menores }),
    );
    expect(r.erro ?? null).toBeNull();
    expect(r.errosPagina).toEqual([]);
    expect(r.externas).toEqual([]);
    expect(r.viewport).toBe(390);
    expect(r.dentroDoAppShell).toBe(true);
    for (const m of [r.lista, r.dialogoAberto, r.dialogoPrazo])
      expect(m.rolagemHorizontal).toBe(false);
    expect(r.alvos.length).toBeGreaterThanOrEqual(8);
    expect(r.menores).toEqual([]);
    // Toques do corretor/admin: Completar → 70% → (digita) → Salvar = 3 toques.
    expect(r.toques).toBe(3);
    expect(r.escritas).toEqual([{ _user: "a2", _percentual: 70, _prazo_final: "2027-12-31" }]);
    expect(r.salvoVisivel).toBe(true);
    expect(r.contagemDepois).toBe("Sem percentual (0)");
  }, 300_000);
});

describe("F2 reconciliação", () => {
  it("TOTAL reconcilia matriz, comportamentos e jornada", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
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
  lista: Medida;
  dialogoAberto: Medida;
  dialogoPrazo: Medida;
  alvos: { texto: string; altura: number; largura: number }[];
  menores: { texto: string; altura: number; largura: number }[];
  toques: number;
  salvoVisivel: boolean;
  contagemDepois: string;
  escritas: Record<string, unknown>[];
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
  const escritasVivas: Record<string, unknown>[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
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
      if (rpc === "contratos_corretores_listar" || rpc === "contrato_corretor_percentual_salvar") {
        if (rpc === "contrato_corretor_percentual_salvar") escritasVivas.push(corpo);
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
          env: { ...process.env, APP: app, SESSAO: JSON.stringify(sessao), ALVO: "a2" },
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
