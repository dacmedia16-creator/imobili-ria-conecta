// @vitest-environment jsdom
/**
 * Tela Usuários REAL (rota admin.usuarios) com os dois diálogos — devolução 1 do t_fc156fd5.
 * Só a rede é falsa: o cliente Supabase do navegador e as server functions viram dublês que
 * registram o PAYLOAD enviado, para provar o que a tela manda (e o que ela NÃO manda).
 * R1–R13 = 13 células. Dados 100% sintéticos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const h = vi.hoisted(() => {
  const ALVO = "c0000000-0000-4000-8000-000000000020";
  const NOVO = "d0000000-0000-4000-8000-000000000001";
  return {
    ALVO,
    NOVO,
    perfis: [] as Record<string, unknown>[],
    papeis: [] as { user_id: string; role: string }[],
    contratos: [] as Record<string, unknown>[],
    listarModo: "ok" as "ok" | "pendente" | "erro",
    /** Leitura de perfis (lista): "pendente" segura até liberarPerfis(). */
    perfisModo: "ok" as "ok" | "pendente" | "erro",
    perfisChamadas: 0,
    /** Leitura dos papéis pelo servidor: "erro" derruba também a consulta alternativa. */
    papeisModo: "ok" as "ok" | "erro",
    papeisChamadas: 0,
    liberarPerfis: [] as (() => void)[],
    listarChamadas: 0,
    updatePayloads: [] as Record<string, unknown>[],
    createPayloads: [] as Record<string, unknown>[],
    updateResposta: { ok: true, contratoNaoSalvo: false } as Record<string, unknown>,
    createResposta: null as null | Record<string, unknown>,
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
function consulta(tabela: string) {
  if (tabela === "profiles") h.perfisChamadas++;
  const modo = tabela === "profiles" ? h.perfisModo : tabela === "user_roles" ? h.papeisModo : "ok";
  const rows =
    tabela === "profiles"
      ? h.perfis
      : tabela === "organization_members"
        ? h.perfis.map((p) => ({ user_id: p.id, participa_sessenta: false }))
        : [];
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "in", "neq"]) b[m] = () => b;
  b.then = (ok: (v: unknown) => unknown) => {
    if (modo === "erro")
      return Promise.resolve({ data: null, error: { message: "falha sintética" } }).then(ok);
    if (modo === "pendente")
      return new Promise((res) =>
        h.liberarPerfis.push(() => res({ data: rows, error: null })),
      ).then(ok);
    return Promise.resolve({ data: rows, error: null }).then(ok);
  };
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
  listUserContracts: async () => {
    h.listarChamadas++;
    if (h.listarModo === "pendente") return new Promise(() => {});
    if (h.listarModo === "erro") throw new Error("falha sintética");
    return h.contratos;
  },
  listAgencyRoles: async () => {
    h.papeisChamadas++;
    if (h.papeisModo === "erro") throw new Error("falha sintética");
    return h.papeis;
  },
  listLastSignIns: async () => ({}),
  createUser: async ({ data }: { data: Record<string, unknown> }) => {
    h.createPayloads.push(data);
    h.perfis.push({ id: h.NOVO, nome: data.nome, email: data.email, telefone: data.telefone });
    h.papeis.push({ user_id: h.NOVO, role: String(data.role) });
    return h.createResposta ?? { id: h.NOVO, email: data.email, contratoNaoSalvo: false };
  },
  updateUser: async ({ data }: { data: Record<string, unknown> }) => {
    h.updatePayloads.push(data);
    return h.updateResposta;
  },
  resetUserPassword: vi.fn(),
  setUserActive: vi.fn(),
  setUserRole: vi.fn(),
}));

// jsdom não tem ResizeObserver (usado pelo Switch do Radix no diálogo de edição).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "./admin.usuarios";

const EU = "c0000000-0000-4000-8000-000000000002";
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
const cartaoDoAlvo = async () =>
  (await screen.findByText("Corretor Ficticio")).closest(".rounded-xl") as HTMLElement;
async function abrirEdicao() {
  fireEvent.click(within(await cartaoDoAlvo()).getByRole("button", { name: /Editar dados/ }));
  return screen.findByRole("dialog");
}
const salvar = (dlg: HTMLElement) =>
  fireEvent.click(within(dlg).getByRole("button", { name: "Salvar" }));

let executadas = 0;
const cell = (nome: string, f: () => Promise<void>) =>
  it(nome, async () => {
    executadas++;
    await f();
  });
beforeEach(() => {
  h.perfis = [
    { id: EU, nome: "Eu Mesmo", email: "eu@exemplo.invalid", telefone: "11900000000", ativo: true },
    {
      id: h.ALVO,
      nome: "Corretor Ficticio",
      email: "alvo@exemplo.invalid",
      telefone: "11911111111",
      ativo: true,
    },
  ];
  h.papeis = [
    { user_id: EU, role: "admin" },
    { user_id: h.ALVO, role: "corretor" },
  ];
  h.contratos = [
    { user_id: h.ALVO, data_contrato: "2025-09-01", prazo_meses: 12, pendente: false },
  ];
  h.listarModo = "ok";
  h.listarChamadas = 0;
  h.perfisModo = "ok";
  h.perfisChamadas = 0;
  h.liberarPerfis = [];
  h.papeisModo = "ok";
  h.papeisChamadas = 0;
  h.updatePayloads = [];
  h.createPayloads = [];
  h.updateResposta = { ok: true, contratoNaoSalvo: false };
  h.createResposta = null;
});
afterEach(cleanup);
/** Admin cria pessoa; login criado, contrato não salvo. Devolve o aviso fixo. */
async function criarComContratoNaoSalvo() {
  fireEvent.click(await screen.findByRole("button", { name: /Novo usuário/ }));
  const dlg = await screen.findByRole("dialog");
  fireEvent.change(within(dlg).getByLabelText("Nome completo"), {
    target: { value: "Nova Pessoa" },
  });
  fireEvent.change(within(dlg).getByLabelText("E-mail"), {
    target: { value: "nova@exemplo.invalid" },
  });
  fireEvent.change(within(dlg).getByLabelText(/Telefone/), { target: { value: "11933334444" } });
  fireEvent.change(within(dlg).getByLabelText(/Data do contrato/), {
    target: { value: "15/03/2026" },
  });
  fireEvent.click(within(dlg).getByRole("button", { name: "12 meses" }));
  h.createResposta = { id: h.NOVO, email: "nova@exemplo.invalid", contratoNaoSalvo: true };
  fireEvent.click(within(dlg).getByRole("button", { name: "Criar usuário" }));
  await waitFor(() => expect(h.createPayloads).toHaveLength(1));
  return screen.findByTestId("contrato-nao-salvo");
}

describe("tela Usuários real — contrato (13 células)", () => {
  cell("R1 admin edita só o telefone: payload sem chave de contrato", async () => {
    montar(["admin"]);
    const dlg = await abrirEdicao();
    expect(await within(dlg).findByDisplayValue("01/09/2025")).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(/Telefone/), { target: { value: "11922223333" } });
    salvar(dlg);
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect(h.updatePayloads[0].telefone).toBe("11922223333");
    expect("dataContrato" in h.updatePayloads[0]).toBe(false);
    expect("prazoMeses" in h.updatePayloads[0]).toBe(false);
  });
  cell("R2 leitura de contrato pendente não atrasa lista nem edição", async () => {
    h.listarModo = "pendente";
    montar(["admin"]);
    const dlg = await abrirEdicao();
    expect(within(dlg).getByText("Carregando o contrato…")).toBeTruthy();
    expect(within(dlg).queryByLabelText(/Data do contrato/)).toBeNull();
    salvar(dlg);
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect("dataContrato" in h.updatePayloads[0]).toBe(false);
  });
  cell("R3 erro na leitura: contrato fechado com Tentar de novo; outros dados salvam", async () => {
    h.listarModo = "erro";
    montar(["admin"]);
    const dlg = await abrirEdicao();
    expect(within(dlg).getByRole("alert").textContent).toContain(
      "Não foi possível carregar o contrato",
    );
    expect(within(dlg).queryByLabelText(/Data do contrato/)).toBeNull();
    h.listarModo = "ok";
    const antes = h.listarChamadas;
    fireEvent.click(within(dlg).getByRole("button", { name: "Tentar de novo" }));
    expect(await within(dlg).findByDisplayValue("01/09/2025")).toBeTruthy();
    expect(h.listarChamadas).toBe(antes + 1);
    salvar(dlg);
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect("dataContrato" in h.updatePayloads[0]).toBe(false);
  });
  cell("R4 admin muda o prazo; contrato não salvo = aviso e diálogo aberto", async () => {
    h.updateResposta = { ok: true, contratoNaoSalvo: true };
    montar(["admin"]);
    const dlg = await abrirEdicao();
    await within(dlg).findByDisplayValue("01/09/2025");
    fireEvent.click(within(dlg).getByRole("button", { name: "24 meses" }));
    salvar(dlg);
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect(h.updatePayloads[0]).toMatchObject({ dataContrato: "2025-09-01", prazoMeses: 24 });
    expect(
      (await within(dlg).findByText(/Os outros dados foram salvos, mas o contrato não/))
        .textContent,
    ).toContain("Salvar");
    expect(screen.getByRole("dialog")).toBe(dlg);
  });
  cell("R5 super_admin só com data: diz o que falta; vazio pode deixar para depois", async () => {
    h.papeis[0].role = "super_admin";
    montar(["super_admin"]);
    fireEvent.click(await screen.findByRole("button", { name: /Novo usuário/ }));
    const dlg = await screen.findByRole("dialog");
    const criar = within(dlg).getByRole("button", { name: "Criar usuário" }) as HTMLButtonElement;
    expect(within(dlg).getByText(/Pode deixar para depois/)).toBeTruthy();
    expect(criar.disabled).toBe(false);
    fireEvent.change(within(dlg).getByLabelText(/Data do contrato/), {
      target: { value: "15/03/2026" },
    });
    expect(within(dlg).getByRole("alert").textContent).toContain("Falta o prazo do contrato");
    expect(criar.disabled).toBe(true);
    fireEvent.change(within(dlg).getByLabelText(/Data do contrato/), { target: { value: "" } });
    expect(within(dlg).queryByRole("alert")).toBeNull();
    expect(criar.disabled).toBe(false);
  });
  cell("R6 admin: login criado e contrato não salvo → Completar agora abre a pessoa", async () => {
    montar(["admin"]);
    fireEvent.click(await screen.findByRole("button", { name: /Novo usuário/ }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.change(within(dlg).getByLabelText("Nome completo"), {
      target: { value: "Nova Pessoa" },
    });
    fireEvent.change(within(dlg).getByLabelText("E-mail"), {
      target: { value: "nova@exemplo.invalid" },
    });
    fireEvent.change(within(dlg).getByLabelText(/Telefone/), { target: { value: "11933334444" } });
    fireEvent.change(within(dlg).getByLabelText(/Data do contrato/), {
      target: { value: "15/03/2026" },
    });
    fireEvent.click(within(dlg).getByRole("button", { name: "12 meses" }));
    h.createResposta = { id: h.NOVO, email: "nova@exemplo.invalid", contratoNaoSalvo: true };
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar usuário" }));
    await waitFor(() => expect(h.createPayloads).toHaveLength(1));
    expect(h.createPayloads[0]).toMatchObject({ dataContrato: "2026-03-15", prazoMeses: 12 });
    const aviso = await screen.findByTestId("contrato-nao-salvo");
    expect(aviso.textContent).toContain("mas o contrato não foi salvo");
    fireEvent.click(within(aviso).getByRole("button", { name: "Completar agora" }));
    const edicao = await screen.findByRole("dialog");
    expect(within(edicao).getByText("Editar dados do usuário")).toBeTruthy();
    expect((within(edicao).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
      "Nova Pessoa",
    );
    expect(within(edicao).getByLabelText(/Data do contrato/)).toBeTruthy();
  });
  cell(
    "R7 gestor: contrato não salvo → orienta a diretoria, sem Completar e sem leitura",
    async () => {
      h.papeis[0].role = "gestor";
      montar(["gestor"]);
      fireEvent.click(await screen.findByRole("button", { name: /Novo corretor/ }));
      const dlg = await screen.findByRole("dialog");
      fireEvent.change(within(dlg).getByLabelText("Nome completo"), {
        target: { value: "Nova Pessoa" },
      });
      fireEvent.change(within(dlg).getByLabelText("E-mail"), {
        target: { value: "nova@exemplo.invalid" },
      });
      fireEvent.change(within(dlg).getByLabelText(/Telefone/), {
        target: { value: "11933334444" },
      });
      fireEvent.change(within(dlg).getByLabelText(/Data do contrato/), {
        target: { value: "15/03/2026" },
      });
      fireEvent.click(within(dlg).getByRole("button", { name: "6 meses" }));
      h.createResposta = { id: h.NOVO, email: "nova@exemplo.invalid", contratoNaoSalvo: true };
      fireEvent.click(within(dlg).getByRole("button", { name: "Criar usuário" }));
      const aviso = await screen.findByTestId("contrato-nao-salvo");
      expect(aviso.textContent).toContain("Avise a diretoria");
      expect(within(aviso).queryByRole("button", { name: "Completar agora" })).toBeNull();
      expect(aviso.textContent).not.toMatch(/\d{2}\/\d{2}\/\d{4}|meses/);
      expect(h.listarChamadas).toBe(0);
    },
  );
  cell("R8 gestor edita corretor: sem campos de contrato e sem leitura", async () => {
    h.papeis[0].role = "gestor";
    montar(["gestor"]);
    const dlg = await abrirEdicao();
    expect(within(dlg).queryByLabelText(/Data do contrato/)).toBeNull();
    expect(within(dlg).queryByText(/contrato/i)).toBeNull();
    salvar(dlg);
    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect("dataContrato" in h.updatePayloads[0]).toBe(false);
    expect(h.listarChamadas).toBe(0);
  });
  cell(
    "R9 pendente (linha da F1 com data vazia) intocado: aviso neutro e nada enviado",
    async () => {
      h.contratos = [{ user_id: h.ALVO, data_contrato: null, prazo_meses: null, pendente: true }];
      montar(["admin"]);
      const dlg = await abrirEdicao();
      expect(
        await within(dlg).findByText(/Contrato pendente: informe a data e o prazo/),
      ).toBeTruthy();
      expect(within(dlg).queryByRole("alert")).toBeNull();
      const salvarBtn = within(dlg).getByRole("button", { name: "Salvar" }) as HTMLButtonElement;
      expect(salvarBtn.disabled).toBe(false);
      salvar(dlg);
      await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
      expect("dataContrato" in h.updatePayloads[0]).toBe(false);
      expect("prazoMeses" in h.updatePayloads[0]).toBe(false);
    },
  );
  cell("R10 recarga de perfis pendente: aviso fica, 'Abrindo a edição…', nada abre", async () => {
    montar(["admin"]);
    await screen.findByText("Corretor Ficticio");
    h.perfisModo = "pendente";
    const aviso = await criarComContratoNaoSalvo();
    fireEvent.click(within(aviso).getByRole("button", { name: "Completar agora" }));
    expect(await within(aviso).findByText("Abrindo a edição…")).toBeTruthy();
    expect(screen.getByTestId("contrato-nao-salvo")).toBe(aviso);
    expect(
      (within(aviso).getByRole("button", { name: "Abrindo…" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Libera as leituras seguradas: abre a pessoa criada e só então o aviso some.
    h.perfisModo = "ok";
    h.liberarPerfis.forEach((f) => f());
    const edicao = await screen.findByRole("dialog");
    expect((within(edicao).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
      "Nova Pessoa",
    );
    expect(screen.queryByTestId("contrato-nao-salvo")).toBeNull();
    expect(h.createPayloads).toHaveLength(1);
  });
  cell("R11 recarga de perfis falha: aviso fica com 'Tentar de novo', sem diálogo", async () => {
    montar(["admin"]);
    await screen.findByText("Corretor Ficticio");
    h.perfisModo = "erro";
    const aviso = await criarComContratoNaoSalvo();
    fireEvent.click(within(aviso).getByRole("button", { name: "Completar agora" }));
    expect(await within(aviso).findByText(/Não deu para abrir a edição/)).toBeTruthy();
    expect(within(aviso).getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    expect(screen.getByTestId("contrato-nao-salvo")).toBe(aviso);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.createPayloads).toHaveLength(1);
  });
  cell(
    "R12 falha e depois retry bem-sucedido: abre a pessoa certa, sem recriar login",
    async () => {
      montar(["admin"]);
      await screen.findByText("Corretor Ficticio");
      h.perfisModo = "erro";
      const aviso = await criarComContratoNaoSalvo();
      fireEvent.click(within(aviso).getByRole("button", { name: "Completar agora" }));
      const retry = await within(aviso).findByRole("button", { name: "Tentar de novo" });
      h.perfisModo = "ok";
      const antes = h.perfisChamadas;
      fireEvent.click(retry);
      const edicao = await screen.findByRole("dialog");
      expect(within(edicao).getByText("Editar dados do usuário")).toBeTruthy();
      expect((within(edicao).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
        "Nova Pessoa",
      );
      expect((within(edicao).getByLabelText("E-mail") as HTMLInputElement).value).toBe(
        "nova@exemplo.invalid",
      );
      expect(h.perfisChamadas).toBeGreaterThan(antes);
      expect(screen.queryByTestId("contrato-nao-salvo")).toBeNull();
      expect(h.createPayloads).toHaveLength(1);
    },
  );
  cell(
    "R13 perfil volta mas papéis indisponíveis: aviso fica com 'Tentar de novo'; retry abre a pessoa certa",
    async () => {
      montar(["admin"]);
      await screen.findByText("Corretor Ficticio");
      // Perfis voltam (a pessoa aparece), mas a leitura dos papéis e a alternativa falham.
      h.papeisModo = "erro";
      const aviso = await criarComContratoNaoSalvo();
      expect(await screen.findByText("Nova Pessoa")).toBeTruthy();
      const antes = h.papeisChamadas;
      fireEvent.click(within(aviso).getByRole("button", { name: "Completar agora" }));
      await waitFor(() => expect(h.papeisChamadas).toBeGreaterThan(antes));
      const retry = await within(aviso).findByRole("button", { name: "Tentar de novo" });
      expect((retry as HTMLButtonElement).disabled).toBe(false);
      expect(within(aviso).getByText(/Não deu para abrir a edição/)).toBeTruthy();
      expect(screen.getByTestId("contrato-nao-salvo")).toBe(aviso);
      expect(screen.queryByRole("dialog")).toBeNull();
      // Leitura restabelecida: abre a pessoa criada, sem novo cadastro.
      h.papeisModo = "ok";
      fireEvent.click(retry);
      const edicao = await screen.findByRole("dialog");
      expect((within(edicao).getByLabelText("Nome completo") as HTMLInputElement).value).toBe(
        "Nova Pessoa",
      );
      expect((within(edicao).getByLabelText("E-mail") as HTMLInputElement).value).toBe(
        "nova@exemplo.invalid",
      );
      expect(screen.queryByTestId("contrato-nao-salvo")).toBeNull();
      expect(h.createPayloads).toHaveLength(1);
    },
  );
  it("total de células", () => expect(executadas).toBe(13));
});
