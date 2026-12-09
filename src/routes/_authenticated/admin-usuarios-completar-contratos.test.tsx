// @vitest-environment jsdom
/**
 * Contrato do corretor v2 — F2 (t_070d6985; SPEC t_3fcef02a §5 item 1): "Completar contratos" dentro da tela
 * Usuários REAL (admin.usuarios.tsx: guarda + página + bloco + diálogo). O cliente Supabase é o supabase-js REAL
 * (createClient); só o fetch é fictício e reproduz a F1 publicada (20270328160000): listar (staff/admin/
 * super_admin da organização da sessão), salvar percentual e salvar início (admin/super_admin; alvo da mesma
 * organização com papel de contrato). A organização vem da sessão, nunca do corpo. As server functions da tela
 * (lista de usuários, papéis) são dublês, como nas suítes F3 desta tela. Dados 100% sintéticos.
 *
 * Matriz (SPEC §6) para este acesso, um teste por célula: Listar — super_admin P, admin P, admin da outra
 * imobiliária P (só a dela), gestor N, team leader N, staff N (a tela Usuários já era só da diretoria e
 * liderança), corretor N, sem login N = 8. Gravar — super_admin P, admin P, gestor N, team leader N = 4.
 * Comportamentos = 3. Reconciliação = 1. TOTAL = 16.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

type Pessoa = {
  user_id: string;
  nome: string;
  data_contrato: string | null;
  prazo_meses: number | null;
  percentual: number | null;
  prazo_final: string | null;
};
const h = vi.hoisted(() => ({
  org: "" as string,
  roles: [] as string[],
  eu: "" as string,
  bancos: {} as Record<string, Pessoa[]>,
  chamadas: [] as { rpc: string; body: Record<string, unknown>; org: string }[],
  falhaListar: 0,
  listUserContracts: 0,
}));
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const temPrazo = (p: number | null) => p === 60 || p === 70;

function rpcFicticia(rpc: string, body: Record<string, unknown>) {
  const erro = (status: number, code: string) => ({
    status,
    body: { code, message: "mensagem interna do servidor" },
  });
  const pessoas = h.bancos[h.org] ?? [];
  const leitor = h.roles.some((r) => ["staff", "admin", "super_admin"].includes(r));
  const editor = h.roles.some((r) => ["admin", "super_admin"].includes(r));
  if (rpc === "contratos_corretores_listar") {
    if (h.falhaListar > 0) {
      h.falhaListar--;
      return { status: 500, body: { code: "XX000", message: "mensagem interna do servidor" } };
    }
    if (!leitor) return erro(403, "42501");
    return {
      status: 200,
      body: {
        hoje: "2026-12-09",
        imobiliaria: "Imobiliária Fictícia",
        equipes_opcoes: [],
        total_pendentes: pessoas.filter((p) => !p.data_contrato).length,
        pendencias: {
          sem_percentual: pessoas.filter((p) => p.percentual === null).length,
          sem_prazo_final: pessoas.filter((p) => temPrazo(p.percentual) && !p.prazo_final).length,
          sem_data_inicio: pessoas.filter((p) => !p.data_contrato).length,
        },
        avisos: { aviso_60: 0, aviso_30: 0, vencido: 0 },
        corretores: pessoas.map((p) => ({
          ...p,
          equipes: [],
          tempo_de_casa_meses: null,
          proxima_renovacao: null,
          pendente: !p.data_contrato,
          aviso_prazo: null,
          sem_percentual: p.percentual === null,
          sem_prazo_final: temPrazo(p.percentual) && !p.prazo_final,
          sem_data_inicio: !p.data_contrato,
        })),
      },
    };
  }
  const alvo = pessoas.find((p) => p.user_id === body._user);
  if (rpc === "contrato_corretor_percentual_salvar") {
    if (!editor || !alvo) return erro(403, "42501");
    alvo.percentual = body._percentual as number;
    alvo.prazo_final = (body._prazo_final as string | null) ?? null;
    return { status: 204, body: null };
  }
  if (rpc === "contrato_corretor_salvar") {
    if (!editor || !alvo) return erro(403, "42501");
    alvo.data_contrato = body._data as string;
    alvo.prazo_meses = body._prazo as number;
    return { status: 204, body: null };
  }
  return { status: 200, body: null };
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchDaRede = async (input: RequestInfo | URL, init?: RequestInit) => {
    const caminho = String(input instanceof Request ? input.url : input).slice(
      "https://exemplo-teste.supabase.co".length,
    );
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    let r: { status: number; body: unknown };
    if (caminho.startsWith("/rest/v1/rpc/")) {
      const rpc = caminho.slice("/rest/v1/rpc/".length).split("?")[0];
      h.chamadas.push({ rpc, body, org: h.org });
      r = rpcFicticia(rpc, body);
    } else if (caminho.startsWith("/rest/v1/profiles")) {
      const lista = [{ user_id: h.eu, nome: "Eu Mesmo" }, ...(h.bancos[h.org] ?? [])];
      r = {
        status: 200,
        body: lista.map((p) => ({
          id: p.user_id,
          nome: p.nome,
          email: `${p.user_id}@exemplo.invalid`,
          telefone: "11900000000",
          ativo: true,
        })),
      };
    } else if (caminho.startsWith("/rest/v1/organization_members")) {
      r = {
        status: 200,
        body: (h.bancos[h.org] ?? []).map((p) => ({
          user_id: p.user_id,
          participa_sessenta: false,
        })),
      };
    } else if (caminho.startsWith("/rest/v1/user_roles")) {
      r = {
        status: 200,
        body: [
          ...h.roles.map((role) => ({ user_id: h.eu, role })),
          ...(h.bancos[h.org] ?? []).map((p) => ({ user_id: p.user_id, role: "corretor" })),
        ],
      };
    } else r = { status: 200, body: [] };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  };
  return {
    supabase: createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchDaRede as typeof fetch },
    }),
  };
});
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
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/exclusive-captures-db", () => ({ profileRegistrations: async () => [] }));
vi.mock("@/lib/data-nascimento-db", () => ({
  infoNascimentoDoUsuario: async () => ({ data: null, comemora: true }),
  salvarDataNascimentoDoUsuario: async () => undefined,
}));
vi.mock("@/lib/user-impersonation.functions", () => ({
  startOperationalImpersonation: vi.fn(),
  finalizeOperationalImpersonation: vi.fn(),
  restoreOperationalImpersonation: vi.fn(),
}));
vi.mock("@/lib/admin-users.functions", () => ({
  // Leitura v1 da faixa "sem data de contrato" (só diretoria). Conta as chamadas para provar a releitura.
  listUserContracts: async () => {
    h.listUserContracts++;
    return (h.bancos[h.org] ?? []).map((p) => ({
      user_id: p.user_id,
      data_contrato: p.data_contrato,
      prazo_meses: p.prazo_meses,
      pendente: !p.data_contrato,
    }));
  },
  listAgencyRoles: async () =>
    (h.bancos[h.org] ?? []).map((p) => ({ user_id: p.user_id, role: "corretor" })),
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

const opcoes = (
  Route as unknown as {
    options: { beforeLoad: (a: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;
const P = (
  user_id: string,
  nome: string,
  data_contrato: string | null,
  percentual: number | null,
  prazo_final: string | null,
): Pessoa => ({
  user_id,
  nome,
  data_contrato,
  prazo_meses: data_contrato ? 12 : null,
  percentual,
  prazo_final,
});
function fixtures(): Record<string, Pessoa[]> {
  return {
    [A]: [
      P("c0000000-0000-4000-8000-000000000031", "Carla Ficticia", null, null, null),
      P("c0000000-0000-4000-8000-000000000032", "Elisa Amostra", "2025-01-10", 60, null),
      P("c0000000-0000-4000-8000-000000000033", "Diego Teste", null, 70, "2027-06-30"),
      P("c0000000-0000-4000-8000-000000000034", "Bruno Modelo", "2024-05-02", 45, null),
    ],
    [B]: [
      P("c0000000-0000-4000-8000-0000000000b1", "Pessoa somente da B", "2026-02-01", null, null),
    ],
  };
}
const leiturasV2 = () => h.chamadas.filter((c) => c.rpc === "contratos_corretores_listar");
const escritas = () => h.chamadas.filter((c) => c.rpc !== "contratos_corretores_listar");

async function entrar(roles: string[] | null, org = A) {
  h.org = org;
  h.roles = roles ?? [];
  const access = roles ? { roles, userId: h.eu, organizationId: org, error: false } : null;
  await opcoes.beforeLoad({ context: { auth: { getAccess: async () => access } } });
  const auth = {
    session: null,
    user: { id: h.eu },
    roles,
    loading: false,
    hasRole: (r: string) => (roles ?? []).includes(r),
    hasAny: (rs: string[]) => rs.some((r) => (roles ?? []).includes(r)),
    platformAdmin: false,
    platformContext: null,
    impersonation: null,
  } as never;
  render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(opcoes.component)),
  );
}
const bloco = () => screen.queryByTestId("completar-contratos");
async function abrirBloco() {
  fireEvent.click(await screen.findByRole("button", { name: "Ver lista" }));
  return within(await screen.findByTestId("completar-contratos"));
}
const filtros = () =>
  Array.from(
    screen.getByRole("group", { name: "Pendências do contrato" }).querySelectorAll("button"),
  ).map((b) => b.textContent);
const nomes = () =>
  Array.from(screen.queryByTestId("lista-completar")?.querySelectorAll("strong") ?? []).map(
    (n) => n.textContent,
  );

let executadas = 0;
const TOTAL = 16;
const cell = (nome: string, f: () => Promise<void>) =>
  it(nome, async () => {
    executadas++;
    await f();
  });

beforeEach(() => {
  h.eu = "c0000000-0000-4000-8000-000000000002";
  h.bancos = fixtures();
  h.chamadas = [];
  h.falhaListar = 0;
  h.listUserContracts = 0;
});
afterEach(cleanup);

/** Papel que abre Usuários mas não edita contrato: sem bloco, sem leitura v2, sem escrita. */
async function semBloco(roles: string[]) {
  await entrar(roles);
  // Página carregada (o TL só vê a própria equipe, então não espera nome de pessoa).
  await screen.findByText("Lista de usuários");
  await waitFor(() => expect(screen.queryByText(/Carregando/i)).toBeNull());
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(bloco()).toBeNull();
  expect(screen.queryByRole("button", { name: "Ver lista" })).toBeNull();
  expect(leiturasV2()).toHaveLength(0);
  expect(escritas()).toHaveLength(0);
  expect(h.bancos).toEqual(fixtures());
}
/** Papel barrado na guarda da rota: nem a tela abre. */
async function barrado(roles: string[] | null, destino: string) {
  await expect(entrar(roles)).rejects.toMatchObject({ to: destino });
  expect(h.chamadas).toHaveLength(0);
  expect(h.bancos).toEqual(fixtures());
}

describe("Usuários → Completar contratos: Listar (SPEC §6)", () => {
  for (const papel of ["super_admin", "admin"]) {
    cell(`P listar: ${papel} vê as 3 contagens e quem falta completar`, async () => {
      await entrar([papel]);
      expect(leiturasV2()).toHaveLength(0); // fechado: nada é lido até abrir
      await abrirBloco();
      await waitFor(() =>
        expect(filtros()).toEqual([
          "Sem percentual (1)",
          "60/70 sem prazo (1)",
          "Sem data de início (2)",
        ]),
      );
      expect(leiturasV2()).toHaveLength(1);
      expect(leiturasV2()[0].body).not.toHaveProperty("_org");
      expect(nomes().sort()).toEqual(["Carla Ficticia", "Diego Teste", "Elisa Amostra"]);
      expect(escritas()).toHaveLength(0);
    });
  }
  cell("P listar: admin da outra imobiliária vê só a própria", async () => {
    await entrar(["admin"], B);
    await abrirBloco();
    await waitFor(() => expect(nomes()).toEqual(["Pessoa somente da B"]));
    expect(leiturasV2()[0].org).toBe(B);
    expect(document.body.textContent).not.toMatch(/Carla Ficticia|Diego Teste/);
  });
  cell("N listar: gestor abre Usuários, mas não vê o bloco nem lê contratos", () =>
    semBloco(["gestor"]),
  );
  cell("N listar: team leader abre Usuários, mas não vê o bloco nem lê contratos", () =>
    semBloco(["team_leader"]),
  );
  cell("N listar: staff não abre Usuários (sem leitura nem escrita)", () =>
    barrado(["staff"], "/dashboard"),
  );
  cell("N listar: corretor não abre Usuários (sem leitura nem escrita)", () =>
    barrado(["corretor"], "/dashboard"),
  );
  cell("N listar: sem login vai para /auth (sem leitura nem escrita)", () =>
    barrado(null, "/auth"),
  );
});

describe("Usuários → Completar contratos: Gravar (SPEC §6)", () => {
  for (const papel of ["super_admin", "admin"]) {
    cell(`P gravar: ${papel} completa início e percentual de quem não tem nada`, async () => {
      await entrar([papel]);
      const b = await abrirBloco();
      await waitFor(() => expect(nomes()).toContain("Carla Ficticia"));
      const antesV1 = h.listUserContracts;
      fireEvent.click(b.getByRole("button", { name: "Completar o contrato de Carla Ficticia" }));
      const d = within(await screen.findByTestId("editar-percentual"));
      fireEvent.change(d.getByLabelText(/Data do contrato/), { target: { value: "15/03/2026" } });
      fireEvent.click(d.getByRole("button", { name: "12 meses" }));
      fireEvent.click(d.getByTestId("pct-45"));
      fireEvent.click(d.getByRole("button", { name: "Salvar" }));
      await screen.findByText("Contrato de Carla Ficticia salvo.");
      expect(escritas().map((c) => [c.rpc, c.body])).toEqual([
        [
          "contrato_corretor_salvar",
          { _user: "c0000000-0000-4000-8000-000000000031", _data: "2026-03-15", _prazo: 12 },
        ],
        [
          "contrato_corretor_percentual_salvar",
          { _user: "c0000000-0000-4000-8000-000000000031", _percentual: 45, _prazo_final: null },
        ],
      ]);
      // Sai das listas, contagens relidas do banco e a faixa v1 de Usuários também é relida.
      await waitFor(() =>
        expect(filtros()).toEqual([
          "Sem percentual (0)",
          "60/70 sem prazo (1)",
          "Sem data de início (1)",
        ]),
      );
      expect(nomes()).not.toContain("Carla Ficticia");
      await waitFor(() => expect(h.listUserContracts).toBeGreaterThan(antesV1));
    });
  }
  cell("N gravar: gestor não tem como abrir a edição do contrato", () => semBloco(["gestor"]));
  cell("N gravar: team leader não tem como abrir a edição do contrato", () =>
    semBloco(["team_leader"]),
  );
});

describe("Usuários → Completar contratos: comportamento", () => {
  cell(
    "filtro 'Sem data de início' mostra só quem não tem início; tocar de novo volta",
    async () => {
      await entrar(["admin"]);
      await abrirBloco();
      const f = await screen.findByRole("button", { name: "Sem data de início (2)" });
      fireEvent.click(f);
      expect(f.getAttribute("aria-pressed")).toBe("true");
      expect(nomes().sort()).toEqual(["Carla Ficticia", "Diego Teste"]);
      fireEvent.click(f);
      expect(nomes()).toHaveLength(3);
    },
  );
  cell(
    "completar só o início de quem já tem 70% e prazo: sai da lista sem perder nada",
    async () => {
      await entrar(["admin"]);
      const b = await abrirBloco();
      fireEvent.click(await screen.findByRole("button", { name: "Sem data de início (2)" }));
      fireEvent.click(b.getByRole("button", { name: "Completar o contrato de Diego Teste" }));
      const d = within(await screen.findByTestId("editar-percentual"));
      expect(d.getByTestId("pct-70").getAttribute("aria-pressed")).toBe("true");
      fireEvent.change(d.getByLabelText(/Data do contrato/), { target: { value: "01/02/2026" } });
      fireEvent.click(d.getByRole("button", { name: "12 meses" }));
      fireEvent.click(d.getByRole("button", { name: "Salvar" }));
      await screen.findByText("Contrato de Diego Teste salvo.");
      expect(escritas().map((c) => c.rpc)).toEqual(["contrato_corretor_salvar"]);
      expect(h.bancos[A].find((p) => p.nome === "Diego Teste")).toMatchObject({
        data_contrato: "2026-02-01",
        percentual: 70,
        prazo_final: "2027-06-30",
      });
      await screen.findByRole("button", { name: "Sem data de início (1)" });
      await waitFor(() => expect(nomes()).toEqual(["Carla Ficticia"]));
    },
  );
  cell(
    "erro de leitura mostra 'Tentar de novo' (nunca lista vazia) e a nova tentativa funciona",
    async () => {
      h.falhaListar = 1;
      await entrar(["admin"]);
      await abrirBloco();
      await screen.findByText("Não consegui carregar os contratos.");
      expect(screen.queryByTestId("ninguem-pendente")).toBeNull();
      expect(document.body.textContent).not.toContain("mensagem interna do servidor");
      fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
      await screen.findByRole("button", { name: "Sem percentual (1)" });
      expect(leiturasV2()).toHaveLength(2);
    },
  );
});

describe("Usuários → Completar contratos: reconciliação", () => {
  it("TOTAL = 8 listar + 4 gravar + 3 comportamentos + 1 reconciliação = 16", () => {
    executadas++;
    expect(executadas).toBe(TOTAL);
  });
});
