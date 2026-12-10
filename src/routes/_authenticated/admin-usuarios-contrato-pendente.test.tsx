// @vitest-environment jsdom
/**
 * F3 contrato do corretor (t_1252835a): aviso de pendentes na tela Usuários REAL.
 * SPEC t_c22fe848 §10 F3 — 6 testes: faixa com N certo para super_admin e admin (2); some em 0 (1);
 * gestor e team leader sem faixa e SEM chamar a leitura (2); "Ver só os pendentes" filtra e
 * "Completar" abre a edição da pessoa certa (1). Total 6.
 * Só a rede é falsa (mesmo molde da suíte F2 admin-usuarios-contrato-rota.test.tsx): o cliente
 * Supabase do navegador e as server functions viram dublês que contam as chamadas e guardam o
 * payload. Dados 100% sintéticos.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const h = vi.hoisted(() => ({
  perfis: [] as Record<string, unknown>[],
  papeis: [] as { user_id: string; role: string }[],
  equipes: [] as Record<string, unknown>[],
  membros: [] as { membro_id: string; team_id: string }[],
  contratos: [] as {
    user_id: string;
    data_contrato: string | null;
    prazo_meses: number | null;
    pendente: boolean;
  }[],
  listarChamadas: 0,
  updatePayloads: [] as Record<string, unknown>[],
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (o: unknown) => o,
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (f: unknown) => f,
  createServerFn: () => ({}),
  createMiddleware: () => ({ server: (f: unknown) => f }),
}));
function consulta(tabela: string) {
  const rows =
    tabela === "profiles"
      ? h.perfis
      : tabela === "organization_members"
        ? h.perfis.map((p) => ({ user_id: p.id, participa_sessenta: false }))
        : tabela === "teams"
          ? h.equipes
          : tabela === "team_members"
            ? h.membros
            : [];
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "in", "neq"]) b[m] = () => b;
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
  return b;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => consulta(t),
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  },
}));
vi.mock("@/lib/exclusive-captures-db", () => ({ profileRegistrations: async () => [] }));
vi.mock("@/lib/data-nascimento-db", () => ({
  infoNascimentoDoUsuario: async () => ({ data: null, comemora: true }),
  salvarDataNascimentoDoUsuario: async () => undefined,
}));
vi.mock("@/lib/user-impersonation.functions", () => ({
  startOperationalImpersonation: vi.fn(),
  finalizeOperationalImpersonation: vi.fn(),
  restoreOperationalImpersonation: vi.fn(),
  // "Entrar como" de líderes (F1–F6): createServerFn é mock aqui, então as novas exportações vêm declaradas.
  MSG_LIDER: {
    negado: "x",
    desligado: "x",
    emSessao: "x",
    siMesmo: "x",
    unidade: "x",
    ocupado: "x",
    falha: "x",
    voltar: "x",
  },
  ALVOS_MAX_PEDIDO: 200,
  alvosEntrarComoLider: vi.fn(async () => ({ ligado: false, alvos: [], falha: false })),
  iniciarEntradaLider: vi.fn(),
  voltarDaEntradaLider: vi.fn(),
  encerrarEntradasInterrompidas: vi.fn(async () => ({})),
  endOperationalImpersonation: vi.fn(),
}));
// F3 v2 (t_64a1823a): avisos de prazo têm leitura própria; aqui sem avisos (fora do escopo deste teste).
vi.mock("@/lib/contrato-avisos.functions", () => ({
  listContractDeadlineAlerts: async () => ({ hoje: "2026-12-09", linhas: [] }),
}));
vi.mock("@/lib/admin-users.functions", () => ({
  // Leitura restrita da F2 (contratos_corretores_listar). Conta as chamadas: gestor/TL = 0.
  listUserContracts: async () => {
    h.listarChamadas++;
    return h.contratos.map((c) => ({ ...c }));
  },
  listAgencyRoles: async () => h.papeis,
  listLastSignIns: async () => ({}),
  createUser: vi.fn(),
  updateUser: async ({ data }: { data: Record<string, unknown> }) => {
    h.updatePayloads.push(data);
    // O banco grava o contrato: a pessoa deixa de ser pendente na próxima leitura.
    if (data.dataContrato && data.prazoMeses) {
      const c = h.contratos.find((x) => x.user_id === data.userId);
      if (c)
        Object.assign(c, {
          data_contrato: data.dataContrato,
          prazo_meses: data.prazoMeses,
          pendente: false,
        });
    }
    return { ok: true, contratoNaoSalvo: false };
  },
  resetUserPassword: vi.fn(),
  setUserActive: vi.fn(),
  setUserRole: vi.fn(),
}));

// jsdom não tem ResizeObserver (Switch do Radix no diálogo de edição).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "./admin.usuarios";

const EU = "c0000000-0000-4000-8000-000000000002";
const COR_PEND = "c0000000-0000-4000-8000-000000000031";
const GES_PEND = "c0000000-0000-4000-8000-000000000032";
const TL_PEND = "c0000000-0000-4000-8000-000000000033";
const COR_OK = "c0000000-0000-4000-8000-000000000034";
const EQUIPE = "e0000000-0000-4000-8000-000000000001";

const pessoa = (id: string, nome: string) => ({
  id,
  nome,
  email: `${id.slice(-2)}@exemplo.invalid`,
  telefone: "11900000000",
  ativo: true,
});
const linha = (user_id: string, pendente: boolean) => ({
  user_id,
  data_contrato: pendente ? null : "2025-09-01",
  prazo_meses: pendente ? null : 12,
  pendente,
});

function montar(roles: string[]) {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const auth = {
    session: null,
    user: { id: EU },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
    platformAdmin: false,
    platformContext: null,
    impersonation: null,
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(Pagina)),
  );
}
const cartao = async (nome: string) =>
  (await screen.findByText(nome)).closest(".rounded-xl") as HTMLElement;
const selos = () => screen.queryAllByTestId("selo-contrato-pendente");
const nomesNaLista = () =>
  ["Carla Ficticia", "Elisa Amostra", "Diego Teste", "Bruno Modelo"].filter(
    (n) => screen.queryByText(n) !== null,
  );

let executadas = 0;
const TOTAL = 6;
const cell = (nome: string, f: () => Promise<void>) =>
  it(nome, async () => {
    executadas++;
    await f();
  });

beforeEach(() => {
  h.perfis = [
    pessoa(EU, "Eu Mesmo"),
    pessoa(COR_PEND, "Carla Ficticia"),
    pessoa(GES_PEND, "Elisa Amostra"),
    pessoa(TL_PEND, "Diego Teste"),
    pessoa(COR_OK, "Bruno Modelo"),
  ];
  h.papeis = [
    { user_id: EU, role: "admin" },
    { user_id: COR_PEND, role: "corretor" },
    { user_id: GES_PEND, role: "gestor" },
    { user_id: TL_PEND, role: "team_leader" },
    { user_id: COR_OK, role: "corretor" },
  ];
  h.equipes = [];
  h.membros = [];
  // O que a leitura da F2 devolve: só corretor/gestor/TL ativos da imobiliária atual.
  h.contratos = [
    linha(COR_PEND, true),
    linha(GES_PEND, true),
    linha(TL_PEND, true),
    linha(COR_OK, false),
  ];
  h.listarChamadas = 0;
  h.updatePayloads = [];
});
afterEach(cleanup);
afterAll(() => expect(executadas).toBe(TOTAL));

/** Faixa com o número certo e selo só em quem está pendente (corretor, gestor e TL). */
async function confereFaixa(n: number, pendentes: string[], completos: string[]) {
  const faixa = await screen.findByTestId("faixa-contrato-pendente");
  expect(within(faixa).getByTestId("faixa-contrato-total").textContent).toBe(
    n === 1 ? "1 corretor sem data de contrato" : `${n} corretores sem data de contrato`,
  );
  expect(within(faixa).getByRole("button", { name: "Ver só os pendentes" })).toBeTruthy();
  for (const nome of pendentes) {
    const c = await cartao(nome);
    expect(within(c).getByTestId("selo-contrato-pendente").textContent).toBe("Contrato pendente");
    expect(within(c).getByRole("button", { name: `Completar contrato de ${nome}` })).toBeTruthy();
  }
  for (const nome of completos) {
    const c = await cartao(nome);
    expect(within(c).queryByTestId("selo-contrato-pendente")).toBeNull();
    expect(within(c).queryByRole("button", { name: /Completar/ })).toBeNull();
  }
  expect(selos()).toHaveLength(pendentes.length);
}

/** Gestor/TL: lista carregada, nenhum dado de contrato e a leitura nunca chamada. */
async function confereSemContrato(visivel: string) {
  await cartao(visivel);
  // Dá tempo a qualquer efeito atrasado antes de afirmar a ausência.
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByTestId("faixa-contrato-pendente")).toBeNull();
  expect(screen.queryByText(/sem data de contrato/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Ver só os pendentes" })).toBeNull();
  expect(selos()).toHaveLength(0);
  expect(screen.queryByRole("button", { name: /Completar/ })).toBeNull();
  expect(screen.queryByText(/Não foi possível carregar os contratos/)).toBeNull();
  expect(h.listarChamadas).toBe(0);
}

describe("tela Usuários real — aviso de contrato pendente (F3, 6 testes)", () => {
  cell(
    "P1 super_admin: faixa com N=3 (corretor, gestor e TL) e selo só nos pendentes",
    async () => {
      h.papeis[0].role = "super_admin";
      montar(["super_admin"]);
      await confereFaixa(3, ["Carla Ficticia", "Elisa Amostra", "Diego Teste"], ["Bruno Modelo"]);
      expect(h.listarChamadas).toBe(1);
    },
  );

  cell("P2 admin: faixa com N=2 vindo da leitura (no singular quando N=1)", async () => {
    h.contratos = [
      linha(COR_PEND, true),
      linha(GES_PEND, false),
      linha(TL_PEND, true),
      linha(COR_OK, false),
    ];
    montar(["admin"]);
    await confereFaixa(2, ["Carla Ficticia", "Diego Teste"], ["Elisa Amostra", "Bruno Modelo"]);
    cleanup();
    h.contratos = [
      linha(COR_PEND, true),
      linha(GES_PEND, false),
      linha(TL_PEND, false),
      linha(COR_OK, false),
    ];
    montar(["admin"]);
    await confereFaixa(1, ["Carla Ficticia"], ["Elisa Amostra", "Diego Teste", "Bruno Modelo"]);
  });

  cell("P3 some em 0: completar o último pendente tira faixa, filtro e selo", async () => {
    h.contratos = [linha(COR_PEND, true), linha(COR_OK, false)];
    montar(["admin"]);
    await confereFaixa(1, ["Carla Ficticia"], ["Bruno Modelo"]);
    // Com o filtro ligado, a lista mostra só a pendente…
    fireEvent.click(screen.getByRole("button", { name: "Ver só os pendentes" }));
    await waitFor(() => expect(screen.queryByText("Bruno Modelo")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Completar contrato de Carla Ficticia" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.change(await within(dlg).findByLabelText(/Data do contrato/), {
      target: { value: "15/03/2026" },
    });
    fireEvent.click(within(dlg).getByRole("button", { name: "12 meses" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    // …e ao chegar a zero a faixa some sozinha e a lista volta a mostrar todos.
    await waitFor(() => expect(screen.queryByTestId("faixa-contrato-pendente")).toBeNull());
    expect(screen.queryByText(/sem data de contrato/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Ver só os pendentes" })).toBeNull();
    expect(selos()).toHaveLength(0);
    expect(await screen.findByText("Bruno Modelo")).toBeTruthy();
    expect(screen.getByText("Carla Ficticia")).toBeTruthy();
    expect(h.listarChamadas).toBe(2);
  });

  cell("P4 gestor: sem faixa, sem selo, sem Completar e a leitura nem é chamada", async () => {
    h.papeis[0].role = "gestor";
    montar(["gestor"]);
    // Gestor vê os corretores da imobiliária (inclusive a pendente).
    await confereSemContrato("Carla Ficticia");
  });

  cell("P5 team leader: sem faixa, sem selo, sem Completar e a leitura nem é chamada", async () => {
    h.papeis[0].role = "team_leader";
    h.equipes = [{ id: EQUIPE, nome: "Equipe Alfa", lider_id: EU, parent_team_id: null }];
    h.membros = [{ membro_id: COR_PEND, team_id: EQUIPE }];
    montar(["team_leader"]);
    // TL vê a pendente da própria equipe.
    await confereSemContrato("Carla Ficticia");
  });

  cell("P6 'Ver só os pendentes' filtra e 'Completar' abre a edição da pessoa certa", async () => {
    montar(["admin"]);
    await confereFaixa(3, ["Carla Ficticia", "Elisa Amostra", "Diego Teste"], ["Bruno Modelo"]);
    expect(nomesNaLista()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Ver só os pendentes" }));
    await waitFor(() =>
      expect(nomesNaLista().sort()).toEqual(["Carla Ficticia", "Diego Teste", "Elisa Amostra"]),
    );
    expect(
      screen.getByRole("button", { name: "Ver só os pendentes" }).getAttribute("aria-pressed"),
    ).toBe("true");
    // Completar na SEGUNDA pendente (não a primeira): abre a edição dela, cursor na data.
    fireEvent.click(screen.getByRole("button", { name: "Completar contrato de Diego Teste" }));
    const dlg = await screen.findByRole("dialog");
    expect((within(dlg).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
      "Diego Teste",
    );
    const data = await within(dlg).findByLabelText(/Data do contrato/);
    await waitFor(() => expect(document.activeElement).toBe(data));
    fireEvent.change(data, { target: { value: "01/02/2026" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "24 meses" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect(h.updatePayloads[0]).toMatchObject({
      userId: TL_PEND,
      dataContrato: "2026-02-01",
      prazoMeses: 24,
    });
    // Voltar a "Todos" mostra a lista inteira; a faixa segue com os 2 que faltam.
    await waitFor(() =>
      expect(screen.getByTestId("faixa-contrato-total").textContent).toBe(
        "2 corretores sem data de contrato",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    await waitFor(() => expect(nomesNaLista()).toHaveLength(4));
  });
});
