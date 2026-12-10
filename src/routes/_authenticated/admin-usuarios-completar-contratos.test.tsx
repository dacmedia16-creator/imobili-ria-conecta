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
 * Comportamentos = 3 + 3 da devolução 2 (desativar e trocar papel com a lista aberta revalidam lista, filtro e
 * contagens; resposta antiga que chega depois da nova é descartada) + 1 da devolução 3 (gravar/retirar o prazo
 * final em Completar faz a faixa e o selo da F3 entrarem e saírem na mesma montagem) = 7. Reconciliação = 1.
 * TOTAL = 20.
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
  avisosLidos: 0,
  inativos: new Set<string>(),
  semPapel: new Set<string>(),
  /** Leituras da lista seguradas: a resposta é montada NA HORA da chamada e só sai quando a promessa resolve. */
  segurar: [] as Promise<void>[],
}));
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const temPrazo = (p: number | null) => p === 60 || p === 70;

function rpcFicticia(rpc: string, body: Record<string, unknown>) {
  const erro = (status: number, code: string) => ({
    status,
    body: { code, message: "mensagem interna do servidor" },
  });
  // Só pessoas ativas e com papel de contrato contam (como a F1: perfil ativo + corretor/gestor/TL).
  const pessoas = (h.bancos[h.org] ?? []).filter(
    (p) => !h.inativos.has(p.user_id) && !h.semPapel.has(p.user_id),
  );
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
    alvo.prazo_meses = (body._prazo as number | null) ?? alvo.prazo_meses; // meses nulos = mantém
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
      const espera = rpc === "contratos_corretores_listar" ? h.segurar.shift() : undefined;
      if (espera) await espera;
    } else if (caminho.startsWith("/rest/v1/profiles")) {
      const lista = [{ user_id: h.eu, nome: "Eu Mesmo" }, ...(h.bancos[h.org] ?? [])];
      r = {
        status: 200,
        body: lista.map((p) => ({
          id: p.user_id,
          nome: p.nome,
          email: `${p.user_id}@exemplo.invalid`,
          telefone: "11900000000",
          ativo: !h.inativos.has(p.user_id),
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
          ...(h.bancos[h.org] ?? [])
            .filter((p) => !h.semPapel.has(p.user_id))
            .map((p) => ({ user_id: p.user_id, role: "corretor" })),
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
// F3 (#575, integrada nesta branch): a faixa de vencimento lê pela server function própria. Aqui ela lê o MESMO
// banco fictício (60/70 com prazo final, pessoa ativa e com papel), para provar que gravar em Completar atualiza
// a faixa e o selo na mesma montagem (devolução 3). Conta as leituras.
vi.mock("@/lib/contrato-avisos.functions", () => ({
  listContractDeadlineAlerts: async () => {
    h.avisosLidos++;
    return {
      hoje: "2026-12-09",
      linhas: (h.bancos[h.org] ?? [])
        .filter((p) => !h.inativos.has(p.user_id) && !h.semPapel.has(p.user_id))
        .filter((p) => (p.percentual === 60 || p.percentual === 70) && p.prazo_final)
        .map((p) => ({ user_id: p.user_id, percentual: p.percentual, prazo_final: p.prazo_final })),
    };
  },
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
    (h.bancos[h.org] ?? [])
      .filter((p) => !h.semPapel.has(p.user_id))
      .map((p) => ({ user_id: p.user_id, role: "corretor" })),
  listLastSignIns: async () => ({}),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  resetUserPassword: vi.fn(),
  setUserActive: async ({ data }: { data: { userId: string; ativo: boolean } }) => {
    if (data.ativo) h.inativos.delete(data.userId);
    else h.inativos.add(data.userId);
    return { ok: true };
  },
  setUserRole: async ({ data }: { data: { userId: string; role: string; grant: boolean } }) => {
    if (data.role === "corretor") {
      if (data.grant) h.semPapel.delete(data.userId);
      else h.semPapel.add(data.userId);
    }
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
import { hojeSaoPaulo } from "@/lib/contrato-aviso-prazo";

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
const TOTAL = 20;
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
  h.avisosLidos = 0;
  h.inativos = new Set();
  h.semPapel = new Set();
  h.segurar = [];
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
      expect(d.queryByRole("button", { name: /meses/ })).toBeNull(); // início sem prazo em meses
      fireEvent.change(d.getByLabelText("Data de início"), { target: { value: "15/03/2026" } });
      fireEvent.click(d.getByTestId("pct-45"));
      fireEvent.click(d.getByRole("button", { name: "Salvar" }));
      await screen.findByText("Contrato de Carla Ficticia salvo.");
      expect(escritas().map((c) => [c.rpc, c.body])).toEqual([
        [
          "contrato_corretor_salvar",
          { _user: "c0000000-0000-4000-8000-000000000031", _data: "2026-03-15", _prazo: null },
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
      fireEvent.change(d.getByLabelText("Data de início"), { target: { value: "01/02/2026" } });
      fireEvent.click(d.getByRole("button", { name: "Salvar" }));
      await screen.findByText("Contrato de Diego Teste salvo.");
      expect(escritas().map((c) => c.rpc)).toEqual(["contrato_corretor_salvar"]);
      expect(h.bancos[A].find((p) => p.nome === "Diego Teste")).toMatchObject({
        data_contrato: "2026-02-01",
        prazo_meses: null, // nunca inventa meses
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

/** Cartão da pessoa na LISTA DE USUÁRIOS (fora do bloco Completar). */
const cartaoUsuario = async (nome: string) => {
  const lista = (await screen.findByText("Lista de usuários")).closest(
    ".rounded-xl",
  ) as HTMLElement;
  return (await within(lista).findByText(nome)).closest(".rounded-xl") as HTMLElement;
};
async function desativar(nome: string) {
  fireEvent.click(within(await cartaoUsuario(nome)).getByRole("button", { name: "Desativar" }));
  const dlg = await screen.findByTestId("confirmar-desativar");
  fireEvent.click(within(dlg).getByRole("button", { name: "Desativar" }));
}

describe("Usuários → Completar contratos: mudanças na lista de Usuários (devolução 2)", () => {
  cell(
    "desativar com a lista aberta: some do Completar e das contagens, sem fechar o painel; reativar volta",
    async () => {
      await entrar(["admin"]);
      await abrirBloco();
      fireEvent.click(await screen.findByRole("button", { name: "Sem percentual (1)" }));
      await waitFor(() => expect(nomes()).toEqual(["Carla Ficticia"]));
      await desativar("Carla Ficticia");
      await waitFor(() =>
        expect(filtros()).toEqual([
          "Sem percentual (0)",
          "60/70 sem prazo (1)",
          "Sem data de início (1)",
        ]),
      );
      expect(
        screen.queryByRole("button", { name: "Completar o contrato de Carla Ficticia" }),
      ).toBeNull();
      expect(screen.getByTestId("ninguem-pendente")).toBeTruthy(); // filtro segue ligado, vazio
      expect(leiturasV2()).toHaveLength(2);
      expect(escritas()).toHaveLength(0);
      // Volta à elegibilidade: Ativar relê e ela reaparece com Completar.
      fireEvent.click(await screen.findByRole("button", { name: /Mostrar 1 inativo/ }));
      fireEvent.click(
        within(await cartaoUsuario("Carla Ficticia")).getByRole("button", { name: "Ativar" }),
      );
      await screen.findByRole("button", { name: "Completar o contrato de Carla Ficticia" });
      expect(filtros()[0]).toBe("Sem percentual (1)");
    },
  );
  cell(
    "trocar papel com a lista aberta: perder Corretor tira do Completar e das contagens",
    async () => {
      await entrar(["admin"]);
      await abrirBloco();
      await waitFor(() => expect(nomes()).toContain("Diego Teste"));
      const c = await cartaoUsuario("Diego Teste");
      fireEvent.click(within(c).getByRole("button", { name: "Editar papéis" }));
      fireEvent.click(
        within(await cartaoUsuario("Diego Teste")).getByRole("button", { name: "Corretor" }),
      );
      await waitFor(() =>
        expect(filtros()).toEqual([
          "Sem percentual (1)",
          "60/70 sem prazo (1)",
          "Sem data de início (1)",
        ]),
      );
      expect(nomes()).not.toContain("Diego Teste");
      expect(leiturasV2().length).toBeGreaterThanOrEqual(2);
    },
  );
  cell(
    "resposta antiga que chega depois da nova é descartada (não ressuscita quem saiu)",
    async () => {
      await entrar(["admin"]);
      await abrirBloco();
      await waitFor(() => expect(nomes()).toContain("Carla Ficticia"));
      let soltar!: () => void;
      h.segurar = [new Promise<void>((r) => (soltar = r))];
      await desativar("Carla Ficticia"); // leitura 2: montada sem Carla, segurada
      await waitFor(() => expect(leiturasV2()).toHaveLength(2));
      await desativar("Diego Teste"); // leitura 3: sem Carla e sem Diego, volta logo
      await waitFor(() =>
        expect(filtros()).toEqual([
          "Sem percentual (0)",
          "60/70 sem prazo (1)",
          "Sem data de início (0)",
        ]),
      );
      expect(nomes()).toEqual(["Elisa Amostra"]);
      await act(async () => {
        soltar(); // a leitura 2 (que ainda tinha Diego) chega por último
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(nomes()).toEqual(["Elisa Amostra"]);
      expect(filtros()[2]).toBe("Sem data de início (0)");
      expect(leiturasV2()).toHaveLength(3);
    },
  );
});

/** dd/mm/aaaa de hoje (São Paulo, o mesmo relógio do hook da F3) + n dias. */
function diaMais(n: number) {
  const d = new Date(`${hojeSaoPaulo()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  const iso = d.toISOString().slice(0, 10);
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}
const seloDe = async (nome: string) =>
  within(await cartaoUsuario(nome)).queryByTestId("selo-aviso-prazo");

describe("Usuários → Completar contratos: avisos da F3 na mesma tela (devolução 3)", () => {
  cell(
    "gravar prazo final de 20 dias em Completar faz a faixa e o selo entrarem; retirar o prazo faz sair (sem recarregar a tela)",
    async () => {
      await entrar(["admin"]);
      const b = await abrirBloco();
      await waitFor(() => expect(nomes()).toContain("Diego Teste"));
      // Diego: 70% com prazo longe → sem aviso no começo.
      await waitFor(() => expect(h.avisosLidos).toBeGreaterThan(0));
      expect(screen.queryByTestId("faixa-aviso-prazo")).toBeNull();
      expect(await seloDe("Diego Teste")).toBeNull();
      const lidosAntes = h.avisosLidos;

      fireEvent.click(b.getByRole("button", { name: "Completar o contrato de Diego Teste" }));
      let d = within(await screen.findByTestId("editar-percentual"));
      fireEvent.change(d.getByLabelText("Prazo final"), { target: { value: diaMais(20) } });
      fireEvent.click(d.getByRole("button", { name: "Salvar" }));
      await screen.findByText("Contrato de Diego Teste salvo.");
      // Entra: faixa "vence em até 30 dias" e selo no cartão do Diego, na mesma montagem.
      await waitFor(() =>
        expect(screen.getByTestId("faixa-aviso-30").textContent).toMatch(
          /1 contrato vence em até 30 dias/,
        ),
      );
      await waitFor(async () =>
        expect((await seloDe("Diego Teste"))?.getAttribute("data-aviso")).toBe("aviso_30"),
      );
      expect(h.avisosLidos).toBeGreaterThan(lidosAntes);

      // Sai: retirar o prazo final (70% sem prazo vira pendência, não aviso).
      fireEvent.click(
        within(screen.getByTestId("completar-contratos")).getByRole("button", {
          name: "Completar o contrato de Diego Teste",
        }),
      );
      d = within(await screen.findByTestId("editar-percentual"));
      fireEvent.change(d.getByLabelText("Prazo final"), { target: { value: "" } });
      fireEvent.click(d.getByRole("button", { name: "Salvar" }));
      await screen.findByText("Contrato de Diego Teste salvo.");
      await waitFor(() => expect(screen.queryByTestId("faixa-aviso-prazo")).toBeNull());
      await waitFor(async () => expect(await seloDe("Diego Teste")).toBeNull());
      expect(h.bancos[A].find((p) => p.nome === "Diego Teste")).toMatchObject({
        percentual: 70,
        prazo_final: null,
      });
    },
  );
});

describe("Usuários → Completar contratos: reconciliação", () => {
  it("TOTAL = 8 listar + 4 gravar + 7 comportamentos + 1 reconciliação = 20", () => {
    executadas++;
    expect(executadas).toBe(TOTAL);
  });
});
