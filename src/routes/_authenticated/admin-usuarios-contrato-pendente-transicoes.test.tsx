// @vitest-environment jsdom
/**
 * F3 contrato do corretor (t_1252835a), devolução 1 do revisor: transições na tela Usuários REAL,
 * sem recarregar a página. Complementa os 6 testes da SPEC §10 (admin-usuarios-contrato-pendente).
 * T1 desativar o último pendente: faixa, filtro, selo e Completar somem juntos.
 * T2 reativar: a pessoa volta a contar (faixa, selo e Completar voltam).
 * T3 mudar papel: ganhar "Corretor" entra na conta; perder sai.
 * T4 papéis indisponíveis: Completar não abre edição sem o bloco de contrato; "Tentar de novo"
 *    abre a pessoa certa com o bloco e o cursor na data.
 * T5 leitura de contrato atrasada: Completar abre, mostra "Carregando o contrato…" e o cursor vai
 *    para a data assim que o campo monta, sem novo toque.
 * Só a rede é falsa: a leitura restrita da F2 é um oráculo que calcula a pendência a partir do
 * estado sintético (ativo + papel corretor/gestor/TL + sem contrato), como o banco. Dados sintéticos.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const h = vi.hoisted(() => ({
  perfis: [] as { id: string; nome: string; email: string; telefone: string; ativo: boolean }[],
  papeis: [] as { user_id: string; role: string }[],
  salvos: {} as Record<string, { data_contrato: string; prazo_meses: number }>,
  listarChamadas: 0,
  papeisFalham: false,
  /** Quando definido, a próxima leitura de contratos espera esta promessa. */
  segurarContratos: null as Promise<void> | null,
  /** Quando definido, a próxima leitura de perfis fotografa o estado e espera esta promessa. */
  segurarPerfis: null as Promise<void> | null,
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
  const falha = tabela === "user_roles" && h.papeisFalham;
  const rows =
    tabela === "profiles"
      ? h.perfis.map((p) => ({ ...p }))
      : tabela === "organization_members"
        ? h.perfis.map((p) => ({ user_id: p.id, participa_sessenta: false }))
        : tabela === "user_roles"
          ? h.papeis.map((p) => ({ ...p }))
          : [];
  const espera = tabela === "profiles" ? h.segurarPerfis : null;
  if (espera) h.segurarPerfis = null;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "in", "neq"]) b[m] = () => b;
  // Com espera: a resposta é a fotografia do momento da consulta, entregue só quando soltar.
  b.then = (ok: (v: unknown) => unknown) =>
    (espera ?? Promise.resolve())
      .then(() =>
        falha ? { data: null, error: { message: "falha sintética" } } : { data: rows, error: null },
      )
      .then(ok);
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
const ELEGIVEIS = ["corretor", "gestor", "team_leader"];
// F3 v2 (t_64a1823a): avisos de prazo têm leitura própria; aqui sem avisos (fora do escopo deste teste).
vi.mock("@/lib/contrato-avisos.functions", () => ({
  listContractDeadlineAlerts: async () => ({ hoje: "2026-12-09", linhas: [] }),
}));
vi.mock("@/lib/admin-users.functions", () => ({
  // Oráculo da leitura restrita da F2: ativos com papel de contrato; pendente = sem contrato salvo.
  listUserContracts: async () => {
    h.listarChamadas++;
    const espera = h.segurarContratos;
    h.segurarContratos = null;
    const linhas = h.perfis
      .filter((p) => p.ativo)
      .filter((p) => h.papeis.some((r) => r.user_id === p.id && ELEGIVEIS.includes(r.role)))
      .map((p) => {
        const s = h.salvos[p.id];
        return {
          user_id: p.id,
          data_contrato: s?.data_contrato ?? null,
          prazo_meses: s?.prazo_meses ?? null,
          pendente: !s,
        };
      });
    if (espera) await espera;
    return linhas;
  },
  listAgencyRoles: async () => {
    if (h.papeisFalham) throw new Error("falha sintética");
    return h.papeis.map((p) => ({ ...p }));
  },
  listLastSignIns: async () => ({}),
  createUser: vi.fn(),
  updateUser: async () => ({ ok: true, contratoNaoSalvo: false }),
  resetUserPassword: vi.fn(),
  setUserActive: async ({ data }: { data: { userId: string; ativo: boolean } }) => {
    const p = h.perfis.find((x) => x.id === data.userId);
    if (p) p.ativo = data.ativo;
    return { ok: true };
  },
  setUserRole: async ({ data }: { data: { userId: string; role: string; grant: boolean } }) => {
    h.papeis = h.papeis.filter((r) => !(r.user_id === data.userId && r.role === data.role));
    if (data.grant) h.papeis.push({ user_id: data.userId, role: data.role });
    return { ok: true };
  },
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "./admin.usuarios";

const EU = "c0000000-0000-4000-8000-000000000002";
const CARLA = "c0000000-0000-4000-8000-000000000041";
const DIEGO = "c0000000-0000-4000-8000-000000000042";
const BRUNO = "c0000000-0000-4000-8000-000000000043";
const FABIO = "c0000000-0000-4000-8000-000000000044";

const pessoa = (id: string, nome: string, ativo = true) => ({
  id,
  nome,
  email: `${id.slice(-2)}@exemplo.invalid`,
  telefone: "11900000000",
  ativo,
});

function montar() {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const roles = ["admin"];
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
const totalFaixa = () => screen.queryByTestId("faixa-contrato-total")?.textContent ?? null;
const selos = () => screen.queryAllByTestId("selo-contrato-pendente");
const completar = (nome: string) =>
  screen.queryByRole("button", { name: `Completar contrato de ${nome}` });

/** Estado "pendência = 0": nada de faixa, filtro, selo ou Completar. */
function confereZero() {
  expect(screen.queryByTestId("faixa-contrato-pendente")).toBeNull();
  expect(screen.queryByText(/sem data de contrato/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Ver só os pendentes" })).toBeNull();
  expect(selos()).toHaveLength(0);
  expect(screen.queryByRole("button", { name: /^Completar contrato/ })).toBeNull();
}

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
    pessoa(CARLA, "Carla Ficticia"),
    pessoa(DIEGO, "Diego Teste"),
    pessoa(BRUNO, "Bruno Modelo"),
    pessoa(FABIO, "Fabio Juridico"),
  ];
  h.papeis = [
    { user_id: EU, role: "admin" },
    { user_id: CARLA, role: "corretor" },
    { user_id: DIEGO, role: "team_leader" },
    { user_id: BRUNO, role: "corretor" },
    { user_id: FABIO, role: "juridico" },
  ];
  // Bruno já tem contrato; Carla e Diego estão pendentes; Fábio (jurídico) não conta.
  h.salvos = { [BRUNO]: { data_contrato: "2025-09-01", prazo_meses: 12 } };
  h.listarChamadas = 0;
  h.papeisFalham = false;
  h.segurarContratos = null;
  h.segurarPerfis = null;
});
afterEach(cleanup);
afterAll(() => expect(executadas).toBe(TOTAL));

async function desativar(nome: string) {
  const c = await cartao(nome);
  fireEvent.click(within(c).getByRole("button", { name: "Desativar" }));
  const dlg = await screen.findByTestId("confirmar-desativar");
  fireEvent.click(within(dlg).getByRole("button", { name: "Desativar" }));
}

describe("tela Usuários real — pendência de contrato acompanha as mudanças (F3 devolução 1)", () => {
  cell("T1 desativar até o último pendente: faixa, filtro, selo e Completar somem", async () => {
    montar();
    await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
    fireEvent.click(screen.getByRole("button", { name: "Ver só os pendentes" }));
    await waitFor(() => expect(screen.queryByText("Bruno Modelo")).toBeNull());

    await desativar("Carla Ficticia");
    await waitFor(() => expect(totalFaixa()).toBe("1 corretor sem data de contrato"));
    // Carla inativa: sai do filtro de pendentes, sem selo e sem Completar.
    expect(screen.queryByText("Carla Ficticia")).toBeNull();
    expect(completar("Carla Ficticia")).toBeNull();
    expect(selos()).toHaveLength(1);
    expect(completar("Diego Teste")).toBeTruthy();

    await desativar("Diego Teste");
    await waitFor(() => expect(screen.queryByTestId("faixa-contrato-pendente")).toBeNull());
    confereZero();
    // Filtro solto sozinho: a lista volta a mostrar quem está ativo.
    expect(await screen.findByText("Bruno Modelo")).toBeTruthy();
    // Releu o contrato depois de cada desativação (1 inicial + 2), sem recarregar a página.
    await waitFor(() => expect(h.listarChamadas).toBe(3));
    confereZero();
  });

  cell("T2 reativar: a pessoa volta a contar, com selo e Completar", async () => {
    h.perfis.find((p) => p.id === CARLA)!.ativo = false;
    montar();
    await waitFor(() => expect(totalFaixa()).toBe("1 corretor sem data de contrato"));
    expect(completar("Carla Ficticia")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Mostrar 1 inativo/ }));
    const c = await cartao("Carla Ficticia");
    expect(within(c).queryByTestId("selo-contrato-pendente")).toBeNull();
    fireEvent.click(within(c).getByRole("button", { name: "Ativar" }));
    await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
    const c2 = await cartao("Carla Ficticia");
    expect(within(c2).getByTestId("selo-contrato-pendente")).toBeTruthy();
    expect(completar("Carla Ficticia")).toBeTruthy();
    expect(h.listarChamadas).toBe(2);
  });

  cell("T3 mudar papel: ganhar Corretor entra na conta; perder sai", async () => {
    montar();
    await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
    const f = await cartao("Fabio Juridico");
    expect(within(f).queryByTestId("selo-contrato-pendente")).toBeNull();
    fireEvent.click(within(f).getByRole("button", { name: "Editar papéis" }));
    fireEvent.click(
      within(await cartao("Fabio Juridico")).getByRole("button", { name: "Corretor" }),
    );
    await waitFor(() => expect(totalFaixa()).toBe("3 corretores sem data de contrato"));
    expect(
      within(await cartao("Fabio Juridico")).getByTestId("selo-contrato-pendente"),
    ).toBeTruthy();
    expect(completar("Fabio Juridico")).toBeTruthy();

    // Carla perde o papel Corretor (fica só Jurídico): sai da conta na hora.
    const c = await cartao("Carla Ficticia");
    fireEvent.click(within(c).getByRole("button", { name: "Editar papéis" }));
    fireEvent.click(
      within(await cartao("Carla Ficticia")).getByRole("button", { name: "Jurídico" }),
    );
    await waitFor(() => expect(h.listarChamadas).toBe(3));
    fireEvent.click(
      within(await cartao("Carla Ficticia")).getByRole("button", { name: "Corretor" }),
    );
    await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
    const c2 = await cartao("Carla Ficticia");
    expect(within(c2).queryByTestId("selo-contrato-pendente")).toBeNull();
    expect(completar("Carla Ficticia")).toBeNull();
    await waitFor(() => expect(h.listarChamadas).toBe(4));
  });

  cell(
    "T4 papéis indisponíveis: Completar não abre sem o bloco de contrato; Tentar de novo abre certo",
    async () => {
      h.papeisFalham = true;
      montar();
      // Perfis e contratos chegaram; papéis não.
      await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
      fireEvent.click(completar("Diego Teste")!);
      const aviso = await screen.findByTestId("completar-falhou");
      expect(aviso.textContent).toMatch(/Não foi possível abrir o contrato/);
      // Nenhuma edição aberta (nem sem o bloco de contrato).
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.getElementById("eu-contrato-data")).toBeNull();

      h.papeisFalham = false;
      fireEvent.click(within(aviso).getByRole("button", { name: "Tentar de novo" }));
      const dlg = await screen.findByRole("dialog");
      expect((within(dlg).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
        "Diego Teste",
      );
      const data = await within(dlg).findByLabelText(/Data do contrato/);
      await waitFor(() => expect(document.activeElement).toBe(data));
      expect(screen.queryByTestId("completar-falhou")).toBeNull();
    },
  );

  cell(
    "T5 leitura de contrato atrasada: o cursor vai para a data quando o campo monta",
    async () => {
      montar();
      await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
      // Uma desativação dispara a releitura do contrato, que fica presa.
      let soltar: () => void = () => {};
      h.segurarContratos = new Promise<void>((r) => {
        soltar = r;
      });
      await desativar("Carla Ficticia");
      await waitFor(() => expect(h.listarChamadas).toBe(2));
      // Mesmo com a leitura pendente, a lista já tirou Carla da conta.
      await waitFor(() => expect(totalFaixa()).toBe("1 corretor sem data de contrato"));
      fireEvent.click(completar("Diego Teste")!);
      const dlg = await screen.findByRole("dialog");
      expect(within(dlg).getByText("Carregando o contrato…")).toBeTruthy();
      expect(document.getElementById("eu-contrato-data")).toBeNull();
      await act(async () => {
        soltar();
      });
      const data = await within(dlg).findByLabelText(/Data do contrato/);
      await waitFor(() => expect(document.activeElement).toBe(data));
      expect((within(dlg).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
        "Diego Teste",
      );
    },
  );

  cell(
    "T6 lista antiga chegando por último não derruba a pendência de quem foi reativado",
    async () => {
      montar();
      await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
      // Desativa Diego: sobra Carla.
      await desativar("Diego Teste");
      await waitFor(() => expect(totalFaixa()).toBe("1 corretor sem data de contrato"));
      fireEvent.click(await screen.findByRole("button", { name: /Mostrar 1 inativo/ }));
      await cartao("Diego Teste");

      // Desativa Carla, mas a lista dessa recarga fica presa (fotografia: Diego e Carla inativos).
      let soltarAntiga: () => void = () => {};
      h.segurarPerfis = new Promise<void>((r) => {
        soltarAntiga = r;
      });
      await desativar("Carla Ficticia");
      await waitFor(() => expect(h.listarChamadas).toBe(3));

      // Reativa Diego e Carla: as leituras novas assentam com 2 pendentes.
      fireEvent.click(within(await cartao("Diego Teste")).getByRole("button", { name: "Ativar" }));
      await waitFor(() => expect(h.listarChamadas).toBe(4));
      fireEvent.click(
        within(await cartao("Carla Ficticia")).getByRole("button", { name: "Ativar" }),
      );
      await waitFor(() => expect(totalFaixa()).toBe("2 corretores sem data de contrato"));
      await waitFor(() => expect(completar("Diego Teste")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Ver só os pendentes" }));
      const antes = await cartao("Diego Teste");
      expect(within(antes).getByTestId("selo-contrato-pendente")).toBeTruthy();

      // Solta a lista antiga por último: nada muda.
      await act(async () => {
        soltarAntiga();
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(totalFaixa()).toBe("2 corretores sem data de contrato");
      const depois = await cartao("Diego Teste");
      expect(within(depois).getByTestId("selo-contrato-pendente")).toBeTruthy();
      expect(completar("Diego Teste")).toBeTruthy();
      expect(completar("Carla Ficticia")).toBeTruthy();
      expect(selos()).toHaveLength(2);
      expect(screen.queryByText("Bruno Modelo")).toBeNull();
      // Backend: Diego segue ativo.
      expect(h.perfis.find((p) => p.id === DIEGO)!.ativo).toBe(true);
    },
  );
});
