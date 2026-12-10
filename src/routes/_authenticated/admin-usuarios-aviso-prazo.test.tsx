// @vitest-environment jsdom
/**
 * F3 v2 contrato do corretor (t_64a1823a): avisos de vencimento do prazo final na tela Usuários REAL.
 * SPEC t_3fcef02a §10 F3: faixa só com 60/70 com prazo; 40/45/sem prazo nunca; 30 × 31 dias; vencido;
 * gestor/TL/corretor não veem e a leitura nem é chamada. 1º aviso 60 dias, 2º 30 dias, vermelho vencido.
 * Só a rede é falsa (mesmo molde de admin-usuarios-contrato-pendente.test.tsx). Dados sintéticos.
 * Total = 12, conferido no fim.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const h = vi.hoisted(() => ({
  perfis: [] as Record<string, unknown>[],
  papeis: [] as { user_id: string; role: string }[],
  linhas: [] as { user_id: string; percentual: number; prazo_final: string }[],
  avisosChamadas: 0,
  avisosModo: "ok" as "ok" | "erro" | "pendente",
  /** Resposta controlada: em "pendente", a leitura fica parada até o teste chamar soltar(ok). */
  soltar: null as null | ((ok: boolean) => void),
  equipes: [] as Record<string, unknown>[],
  membros: [] as { membro_id: string; team_id: string }[],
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
// Leitura dos avisos (a rota real e sua matriz estão em src/lib/contrato-avisos.route.test.ts).
vi.mock("@/lib/contrato-avisos.functions", () => ({
  listContractDeadlineAlerts: async () => {
    h.avisosChamadas++;
    if (h.avisosModo === "pendente")
      await new Promise<void>((resolve, reject) => {
        h.soltar = (ok) => (ok ? resolve() : reject(new Error("falha sintética")));
      });
    else if (h.avisosModo === "erro") throw new Error("falha sintética");
    return { hoje: "2026-12-09", linhas: h.linhas.map((l) => ({ ...l })) };
  },
}));
vi.mock("@/lib/admin-users.functions", () => ({
  listUserContracts: async () => [],
  listAgencyRoles: async () => h.papeis,
  listLastSignIns: async () => ({}),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  resetUserPassword: vi.fn(),
  setUserActive: vi.fn(),
  setUserRole: vi.fn(),
}));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "./admin.usuarios";

const EU = "c0000000-0000-4000-8000-000000000002";
const P = (n: number) => `c0000000-0000-4000-8000-0000000000${n}`;
const V30 = P(41); // 70% vence em 30 dias (08/01/2027)
const V31 = P(42); // 60% vence em 31 dias (09/01/2027) = 1º aviso
const V60 = P(43); // 70% vence em 60 dias (07/02/2027) = 1º aviso
const V61 = P(44); // 60% vence em 61 dias = sem aviso
const VENC = P(45); // 70% venceu ontem = vermelho
const C40 = P(46); // 40% sem prazo
const S60 = P(47); // 60% sem prazo final
const INAT = P(48); // 70% vencido, mas desativado
const EQUIPE = "e0000000-0000-4000-8000-000000000001";
const NOMES: Record<string, string> = {
  [V30]: "Ana Trinta",
  [V31]: "Beto Trintaeum",
  [V60]: "Caio Sessenta",
  [V61]: "Dora Longe",
  [VENC]: "Eva Vencida",
  [C40]: "Fabio Quarenta",
  [S60]: "Gil Semprazo",
  [INAT]: "Hugo Inativo",
};
const pessoa = (id: string, nome: string, ativo = true) => ({
  id,
  nome,
  email: `${id.slice(-2)}@exemplo.invalid`,
  telefone: "11900000000",
  ativo,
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
const seloDe = async (id: string) => {
  const cartao = (await screen.findByText(NOMES[id])).closest(".rounded-xl") as HTMLElement;
  return cartao.querySelector("[data-testid=selo-aviso-prazo]") as HTMLElement | null;
};
const texto = (testid: string) => screen.queryByTestId(testid)?.textContent ?? null;
/** Primeiro elemento (o próprio ou ancestral) com aria-busy="true", ou null. */
const ancestralOcupado = (el: Element) => el.closest('[aria-busy="true"]');

let executadas = 0;
const TOTAL = 12;
const cell = (nome: string, f: () => Promise<void>) =>
  it(nome, async () => {
    executadas++;
    await f();
  });

beforeEach(() => {
  // Hoje = 09/12/2026 às 12h em São Paulo (15h UTC).
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-09T15:00:00Z"));
  h.perfis = [
    pessoa(EU, "Eu Mesmo"),
    ...Object.entries(NOMES).map(([id, nome]) => pessoa(id, nome, id !== INAT)),
  ];
  h.papeis = [
    { user_id: EU, role: "admin" },
    ...Object.keys(NOMES).map((id) => ({ user_id: id, role: "corretor" })),
  ];
  // O que a leitura devolve: só 60/70 com prazo preenchido (40 e 60 sem prazo não vêm).
  h.linhas = [
    { user_id: V30, percentual: 70, prazo_final: "2027-01-08" },
    { user_id: V31, percentual: 60, prazo_final: "2027-01-09" },
    { user_id: V60, percentual: 70, prazo_final: "2027-02-07" },
    { user_id: V61, percentual: 60, prazo_final: "2027-02-08" },
    { user_id: VENC, percentual: 70, prazo_final: "2026-12-08" },
    { user_id: INAT, percentual: 70, prazo_final: "2026-11-01" },
  ];
  h.avisosChamadas = 0;
  h.avisosModo = "ok";
  h.soltar = null;
  // Equipe liderada por EU com todos os corretores: gestor/TL enxergam as pessoas na lista.
  h.equipes = [{ id: EQUIPE, nome: "Equipe Ficticia", lider_id: EU, parent_team_id: null }];
  h.membros = Object.keys(NOMES).map((id) => ({ membro_id: id, team_id: EQUIPE }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
afterAll(() => expect(executadas).toBe(TOTAL));

async function conferirVisao() {
  expect(await screen.findByTestId("faixa-aviso-prazo")).toBeTruthy();
  expect(texto("faixa-aviso-vencido")).toMatch(/1 contrato vencido/);
  expect(texto("faixa-aviso-30")).toMatch(/1 contrato vence em até 30 dias/);
  expect(texto("faixa-aviso-60")).toMatch(/2 contratos vencem em 31 a 60 dias/);
  expect((await seloDe(VENC))?.dataset.aviso).toBe("vencido");
  expect((await seloDe(VENC))?.textContent).toBe("Contrato vencido em 08/12/2026");
  expect((await seloDe(VENC))?.className).toMatch(/bg-red-600/);
  expect((await seloDe(V30))?.dataset.aviso).toBe("aviso_30");
  expect((await seloDe(V30))?.textContent).toBe("Contrato vence em 30 dias (08/01)");
  expect((await seloDe(V31))?.dataset.aviso).toBe("aviso_60");
  expect((await seloDe(V60))?.dataset.aviso).toBe("aviso_60");
}

describe("F3 v2 — avisos de prazo final na tela Usuários", () => {
  cell("super_admin vê faixa e selos: vencido, 2º aviso (30) e 1º aviso (31 e 60)", async () => {
    montar(["super_admin"]);
    await conferirVisao();
  });
  cell("admin vê faixa e selos", async () => {
    montar(["admin"]);
    await conferirVisao();
    expect(h.avisosChamadas).toBe(1);
  });
  cell("61 dias, 40% e 60% sem prazo final nunca têm selo", async () => {
    montar(["admin"]);
    await screen.findByTestId("faixa-aviso-prazo");
    for (const id of [V61, C40, S60]) expect(await seloDe(id)).toBeNull();
    expect(screen.getAllByTestId("selo-aviso-prazo")).toHaveLength(4);
  });
  cell("desativado não entra na faixa nem ganha selo", async () => {
    montar(["admin"]);
    await screen.findByTestId("faixa-aviso-prazo");
    fireEvent.click(await screen.findByRole("button", { name: /inativo/i }));
    expect(await seloDe(INAT)).toBeNull();
    expect(texto("faixa-aviso-vencido")).toMatch(/^● 1 contrato vencido/);
  });
  cell("sem nenhum 60/70 perto do fim: sem faixa", async () => {
    h.linhas = [{ user_id: V61, percentual: 60, prazo_final: "2027-02-08" }];
    montar(["admin"]);
    await screen.findByText(NOMES[V61]);
    await waitFor(() => expect(h.avisosChamadas).toBe(1));
    expect(screen.queryByTestId("faixa-aviso-prazo")).toBeNull();
    expect(screen.queryAllByTestId("selo-aviso-prazo")).toHaveLength(0);
  });
  for (const papel of ["gestor", "team_leader"])
    cell(`${papel}: sem faixa, sem selo e a leitura nem é chamada`, async () => {
      montar([papel]);
      await screen.findByText(NOMES[VENC]);
      await act(async () => {});
      expect(screen.queryByTestId("faixa-aviso-prazo")).toBeNull();
      expect(screen.queryAllByTestId("selo-aviso-prazo")).toHaveLength(0);
      expect(h.avisosChamadas).toBe(0);
    });
  cell("corretor e staff nem entram na tela Usuários (guarda da rota)", async () => {
    const beforeLoad = (
      Route as unknown as {
        options: { beforeLoad: (a: { context: unknown }) => Promise<unknown> };
      }
    ).options.beforeLoad;
    for (const roles of [["corretor"], ["staff"]]) {
      const context = { auth: { getAccess: async () => ({ roles, error: null }) } };
      await expect(beforeLoad({ context })).rejects.toMatchObject({ to: "/dashboard" });
    }
    expect(h.avisosChamadas).toBe(0);
  });
  cell(
    "erro na leitura: aviso com Tentar de novo (nunca 'sem aviso'); lista continua",
    async () => {
      h.avisosModo = "erro";
      montar(["admin"]);
      expect(
        await screen.findByText(/Não foi possível conferir os prazos dos contratos/),
      ).toBeTruthy();
      expect(screen.queryByTestId("faixa-aviso-prazo")).toBeNull();
      expect(screen.queryAllByTestId("selo-aviso-prazo")).toHaveLength(0);
      expect(screen.getByText(NOMES[V30])).toBeTruthy();
      h.avisosModo = "ok";
      fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
      expect(await screen.findByTestId("faixa-aviso-prazo")).toBeTruthy();
      expect(screen.queryByText(/Não foi possível conferir os prazos/)).toBeNull();
    },
  );
  for (const desfecho of ["sucesso", "nova falha"] as const)
    cell(
      `Tentar de novo com resposta atrasada (${desfecho}): espera visível e anunciada, um toque só`,
      async () => {
        h.avisosModo = "erro";
        montar(["admin"]);
        await screen.findByText(/Não foi possível conferir os prazos dos contratos/);
        expect(h.avisosChamadas).toBe(1);
        const alertaDoErro = screen.getByTestId("error-state");
        h.avisosModo = "pendente";
        fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
        await waitFor(() => expect(h.avisosChamadas).toBe(2));
        // Enquanto espera: o aviso continua na tela, numa região anunciável, com progresso e botão travado.
        const alerta = screen.getByTestId("error-state");
        expect(alerta.getAttribute("role")).toBe("alert");
        expect(alerta.textContent).toMatch(/Conferindo os prazos de novo/);
        // A região viva é a mesma já montada no erro e nenhum ancestral está ocupado
        // (aria-busy=true deixaria o leitor de tela adiar o anúncio até o fim da consulta).
        expect(alerta).toBe(alertaDoErro);
        expect(ancestralOcupado(alerta)).toBeNull();
        const botao = screen.getByRole("button", { name: /Carregando/ }) as HTMLButtonElement;
        expect(botao.disabled).toBe(true);
        fireEvent.click(botao);
        await act(async () => {});
        expect(h.avisosChamadas).toBe(2); // o segundo toque não dispara outra leitura
        expect(screen.getByText(NOMES[V30])).toBeTruthy(); // a lista continua, sem recarregar
        expect(screen.queryByTestId("faixa-aviso-prazo")).toBeNull();
        await act(async () => {
          h.soltar?.(desfecho === "sucesso");
        });
        if (desfecho === "sucesso") {
          expect(await screen.findByTestId("faixa-aviso-prazo")).toBeTruthy();
          expect(screen.getAllByTestId("selo-aviso-prazo")).toHaveLength(4);
          expect(screen.queryByTestId("error-state")).toBeNull();
        } else {
          const b = await screen.findByRole("button", { name: /Tentar de novo/ });
          expect((b as HTMLButtonElement).disabled).toBe(false);
          expect(
            screen.getByText(/Não foi possível conferir os prazos dos contratos/),
          ).toBeTruthy();
          expect(ancestralOcupado(screen.getByTestId("error-state"))).toBeNull();
          expect(screen.queryByText(/Conferindo os prazos de novo/)).toBeNull();
          expect(screen.queryAllByTestId("selo-aviso-prazo")).toHaveLength(0);
        }
        expect(screen.getByText(NOMES[V30])).toBeTruthy();
        expect(h.avisosChamadas).toBe(2);
      },
    );
  cell("virada do dia em São Paulo (não em UTC) sem recarregar a tela", async () => {
    // 23:30 de 09/12 em SP = 02:30 UTC de 10/12. Prazo 09/12: ainda "vence hoje".
    vi.setSystemTime(new Date("2026-12-10T02:30:00Z"));
    h.linhas = [{ user_id: V30, percentual: 70, prazo_final: "2026-12-09" }];
    montar(["admin"]);
    await screen.findByTestId("faixa-aviso-prazo");
    expect((await seloDe(V30))?.textContent).toBe("Contrato vence hoje");
    expect(screen.queryByTestId("faixa-aviso-vencido")).toBeNull();
    // 00:00 de 10/12 em SP: vencido (vermelho), mesma tela, sem nova leitura.
    await act(async () => {
      vi.setSystemTime(new Date("2026-12-10T03:00:00Z"));
      vi.advanceTimersByTime(60_000);
    });
    expect((await seloDe(V30))?.dataset.aviso).toBe("vencido");
    expect(texto("faixa-aviso-vencido")).toMatch(/1 contrato vencido/);
    expect(h.avisosChamadas).toBe(1);
  });
});
