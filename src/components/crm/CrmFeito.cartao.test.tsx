// @vitest-environment jsdom
// t_cdad291d (SPEC t_cdb7bcae, fatia B): "✅ Feito" e "✏️ Editar" no cartão do quadro (CrmQuadro) e na fila do dia.
// T6 (cartão: botões, clique não abre o lead, não arrasta, Enter não abre; negativos) e T7 (fila: Feito/Editar no
// lugar de "Remarcar"). T10: a barra de tarefas do cartão continua lá.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";

const st = vi.hoisted(() => ({
  roles: ["corretor"] as string[],
  user: { id: "u-1" },
  hoje: "2026-12-07",
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: st.user,
    roles: st.roles,
    hasAny: (rs: string[]) => rs.some((r) => st.roles.includes(r)),
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
  useNavigate: () => vi.fn(),
  redirect: vi.fn(),
}));
const db = vi.hoisted(() => ({
  listarLeadsCrm: vi.fn(async (): Promise<unknown[]> => []),
  registrarContatoFeito: vi.fn(async () => undefined),
  salvarProximo: vi.fn(async () => undefined),
}));
vi.mock("@/lib/crm-db", () => ({
  listarLeadsCrm: db.listarLeadsCrm,
  registrarContatoFeito: db.registrarContatoFeito,
  salvarProximo: db.salvarProximo,
  moverLead: vi.fn(),
  converterVenda: vi.fn(),
  converterCaptacao: vi.fn(),
  resumoTarefas: vi.fn(async () => []),
  statusVendas: vi.fn(async () => new Map()),
  definirFunil: vi.fn(),
}));
vi.mock("@/lib/leads-db", () => ({
  carregarOpcoes: vi.fn(async () => ({ responsaveis: [], capturas: [] })),
  listarMotivos: vi.fn(async () => []),
  lerConfig: vi.fn(async () => ({})),
}));
vi.mock("@/lib/leads-reativo-db", () => ({ idsNoReativo: vi.fn(async () => new Set<string>()) }));
vi.mock("@/lib/exclusive-captures-db", () => ({
  exclusiveEnabled: vi.fn(async () => false),
  listUnits: vi.fn(async () => []),
}));
// Painel do lead: só um marcador para saber se o lead foi aberto.
vi.mock("@/components/leads/LeadDetalhe", () => ({
  LeadDetalhe: (p: { lead: { id: string } | null }) =>
    p.lead ? <div data-testid="painel">painel {p.lead.id}</div> : null,
}));
vi.mock("@/components/leads/NovoLeadDialog", () => ({ NovoLeadDialog: () => null }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/crm", async (orig) => {
  const m = await orig<typeof import("@/lib/crm")>();
  return { ...m, hojeSP: () => st.hoje };
});

import { CrmPagina } from "@/components/crm/CrmPagina";
import { CrmQuadro } from "@/components/crm/CrmQuadro";
import type { Lead } from "@/lib/leads";
import type { ResumoTarefas } from "@/lib/crm-tarefas";

const lead = (p: Partial<Lead> = {}): Lead =>
  ({
    id: "L1",
    nome: "Cliente Exemplo",
    origem: "manual",
    funil: "venda",
    etapa: "novo",
    responsavel_id: "u-1",
    aceito_em: "2026-12-01T10:00:00Z",
    proximo_contato_em: "2026-12-05",
    proximo_contato_motivo: "ligar",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...p,
  }) as Lead;

beforeEach(() => {
  st.roles = ["corretor"];
  st.user = { id: "u-1" };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  db.listarLeadsCrm.mockResolvedValue([]);
});

// ---------------------------------------------------------------------------------------------
// CrmQuadro isolado: o cartão em si.
// ---------------------------------------------------------------------------------------------
function quadro(l: Lead, opts: { pode?: boolean; tarefas?: Map<string, ResumoTarefas> } = {}) {
  const cb = {
    onOpen: vi.fn(),
    onSoltar: vi.fn(),
    onFeito: vi.fn(),
    onEditar: vi.fn(),
  };
  const pode = opts.pode ?? true;
  render(
    <CrmQuadro
      funil="venda"
      leads={[l]}
      hoje={st.hoje}
      nomeDe={() => "Pessoa"}
      mostrarDono={false}
      podeArrastar={() => pode}
      podeContato={() => pode}
      onSoltar={cb.onSoltar}
      onOpen={cb.onOpen}
      onFeito={cb.onFeito}
      onEditar={cb.onEditar}
      tarefas={opts.tarefas}
    />,
  );
  // O quadro desenha o celular e o computador (CSS esconde um): pega o cartão do computador (último).
  const cartoes = screen.getAllByTestId("crm-cartao");
  return { ...cb, cartao: cartoes[cartoes.length - 1] };
}

describe("T6 cartão do quadro: Feito e Editar", () => {
  it("botões presentes, lado a lado, com altura mínima de 44 px (min-h-11)", () => {
    const { cartao } = quadro(lead());
    const feito = within(cartao).getByRole("button", { name: "✅ Feito" });
    const editar = within(cartao).getByRole("button", { name: "✏️ Editar" });
    expect(feito.parentElement).toBe(editar.parentElement);
    expect(feito.className).toContain("min-h-11");
    expect(editar.className).toContain("min-h-11");
  });

  it("clicar em Feito chama onFeito e NÃO abre o lead; idem Editar", () => {
    const c = quadro(lead());
    fireEvent.click(within(c.cartao).getByRole("button", { name: "✅ Feito" }));
    expect(c.onFeito).toHaveBeenCalledTimes(1);
    expect(c.onFeito.mock.calls[0][0].id).toBe("L1");
    fireEvent.click(within(c.cartao).getByRole("button", { name: "✏️ Editar" }));
    expect(c.onEditar).toHaveBeenCalledTimes(1);
    expect(c.onOpen).not.toHaveBeenCalled();
    // Controle: clicar no corpo do cartão continua abrindo o lead.
    fireEvent.click(within(c.cartao).getByText("Cliente Exemplo"));
    expect(c.onOpen).toHaveBeenCalledTimes(1);
  });

  it("mouse/toque apertado no botão e arrastado NÃO inicia o arrasto (controle: no corpo, inicia)", async () => {
    const c = quadro(lead());
    const arrastar = (alvo: Element) => {
      fireEvent.mouseDown(alvo, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerDown(alvo, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.mouseMove(document, { clientX: 60, clientY: 60 });
    };
    arrastar(within(c.cartao).getByRole("button", { name: "✅ Feito" }));
    expect(c.cartao.className).not.toContain("opacity-40");
    fireEvent.mouseUp(document, { clientX: 60, clientY: 60 });
    arrastar(within(c.cartao).getByRole("button", { name: "✏️ Editar" }));
    expect(c.cartao.className).not.toContain("opacity-40");
    fireEvent.mouseUp(document, { clientX: 60, clientY: 60 });
    // Controle positivo: o mesmo gesto no nome do lead pega o cartão (prova que o teste enxerga o arrasto).
    arrastar(within(c.cartao).getByText("Cliente Exemplo"));
    expect(c.cartao.className).toContain("opacity-40");
    fireEvent.mouseUp(document, { clientX: 60, clientY: 60 });
    expect(c.onOpen).not.toHaveBeenCalled();
    // Depois de soltar, o dnd-kit põe no window uma trava que engole o próximo clique e a tira num
    // setTimeout de 50 ms (@dnd-kit/core AbstractPointerSensor.detach). Espera ela sair para não vazar
    // para o próximo teste.
    await new Promise((r) => setTimeout(r, 80));
  });

  it("Enter e Espaço dentro do botão não abrem o lead nem pegam o cartão (controle: Enter no cartão abre)", () => {
    const c = quadro(lead());
    const feito = within(c.cartao).getByRole("button", { name: "✅ Feito" });
    fireEvent.keyDown(feito, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(feito, { key: " ", code: "Space" });
    expect(c.onOpen).not.toHaveBeenCalled();
    expect(c.cartao.className).not.toContain("opacity-40");
    fireEvent.keyDown(c.cartao, { key: "Enter", code: "Enter" });
    expect(c.onOpen).toHaveBeenCalledTimes(1);
  });

  it("lead sem próximo contato: só 'Definir próximo contato' (sem Feito)", () => {
    const c = quadro(lead({ proximo_contato_em: null, proximo_contato_motivo: null }));
    expect(within(c.cartao).queryByRole("button", { name: "✅ Feito" })).toBeNull();
    expect(within(c.cartao).queryByRole("button", { name: "✏️ Editar" })).toBeNull();
    fireEvent.click(within(c.cartao).getByRole("button", { name: "Definir próximo contato" }));
    expect(c.onEditar).toHaveBeenCalledTimes(1);
    expect(c.onOpen).not.toHaveBeenCalled();
  });

  it("sem permissão (podeContato=false): nenhum botão", () => {
    const c = quadro(lead(), { pode: false });
    expect(within(c.cartao).queryAllByRole("button")).toHaveLength(0);
  });

  it("T10: a barra de tarefas continua no cartão com os botões", () => {
    const t = new Map<string, ResumoTarefas>([
      ["L1", { lead_id: "L1", total: 3, concluidas: 1, proximo_prazo: null }],
    ]);
    const c = quadro(lead(), { tarefas: t });
    const barra = within(c.cartao).getByTestId("crm-card-progresso");
    expect(barra.getAttribute("data-tipo")).toBe("tarefas");
    expect(within(c.cartao).getByRole("button", { name: "✅ Feito" })).toBeTruthy();
  });

  it("o cartão flutuante do arrasto (DragOverlay) não leva botões: só o cartão parado tem", () => {
    const c = quadro(lead());
    // 2 cartões (celular + computador), 1 Feito em cada; nenhum fora deles.
    expect(screen.getAllByRole("button", { name: "✅ Feito" })).toHaveLength(
      screen.getAllByTestId("crm-cartao").length,
    );
    expect(c.cartao).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
// CrmPagina com o quadro REAL: quem vê os botões e o que eles abrem.
// ---------------------------------------------------------------------------------------------
async function pagina(leads: Lead[], roles = ["corretor"]) {
  st.roles = roles;
  db.listarLeadsCrm.mockResolvedValue(leads);
  render(<CrmPagina />);
  await screen.findAllByText(leads[0].nome);
  const cartoes = screen.getAllByTestId("crm-cartao");
  return cartoes[cartoes.length - 1];
}

describe("T6 página: cartão real abre os diálogos certos", () => {
  it("Feito no cartão abre 'Como foi?' e NÃO abre o painel do lead; salvar grava 1 vez e fecha", async () => {
    const cartao = await pagina([lead()]);
    fireEvent.click(within(cartao).getByRole("button", { name: "✅ Feito" }));
    expect(await screen.findByText("Como foi?")).toBeTruthy();
    expect(screen.queryByTestId("painel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Não atendeu" }));
    fireEvent.change(screen.getByPlaceholderText(/confirmar a visita/), {
      target: { value: "tentar de novo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(db.registrarContatoFeito).toHaveBeenCalledTimes(1));
    expect(db.registrarContatoFeito).toHaveBeenCalledWith("L1", {
      resultado: "nao_atendeu",
      obs: "",
      data: "2026-12-08",
      motivo: "tentar de novo",
      vistoEm: "2026-12-05",
    });
    await waitFor(() => expect(screen.queryByText("Como foi?")).toBeNull());
    // Recarregou a lista (onDone) e o painel continua fechado.
    expect(db.listarLeadsCrm.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByTestId("painel")).toBeNull();
  });

  it("Editar no cartão abre o diálogo de próximo contato de hoje com o motivo atual, sem abrir o painel", async () => {
    const cartao = await pagina([lead()]);
    fireEvent.click(within(cartao).getByRole("button", { name: "✏️ Editar" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("Próximo contato")).toBeTruthy();
    expect((within(dlg).getByPlaceholderText(/confirmar a visita/) as HTMLInputElement).value).toBe(
      "ligar",
    );
    expect(screen.queryByTestId("painel")).toBeNull();
  });

  it("gestor no próprio lead aberto vê os dois botões", async () => {
    const cartao = await pagina([lead()], ["gestor"]);
    expect(within(cartao).getByRole("button", { name: "✅ Feito" })).toBeTruthy();
    expect(within(cartao).getByRole("button", { name: "✏️ Editar" })).toBeTruthy();
  });

  const negativos: Array<[string, Partial<Lead>, string[]]> = [
    ["lead aguardando meu aceite (corretor)", { aceito_em: null }, ["corretor"]],
    ["lead ganho (corretor)", { etapa: "ganho" }, ["corretor"]],
    ["lead perdido (corretor)", { etapa: "perdido" }, ["corretor"]],
    ["lead de outro responsável (corretor)", { responsavel_id: "u-2" }, ["corretor"]],
    ["gestor em lead ganho (encerrado)", { etapa: "ganho" }, ["gestor"]],
    ["gestor em lead perdido (encerrado)", { etapa: "perdido" }, ["gestor"]],
  ];
  for (const [nome, p, roles] of negativos) {
    it(`negativo — ${nome}: cartão sem Feito, Editar ou Definir`, async () => {
      const cartao = await pagina([lead(p)], roles);
      expect(within(cartao).queryByRole("button", { name: "✅ Feito" })).toBeNull();
      expect(within(cartao).queryByRole("button", { name: /Editar/ })).toBeNull();
      expect(within(cartao).queryByRole("button", { name: "Definir próximo contato" })).toBeNull();
    });
  }
});

// ---------------------------------------------------------------------------------------------
// T7 fila do dia.
// ---------------------------------------------------------------------------------------------
async function abrirFila(leads: Lead[], roles = ["corretor"]) {
  st.roles = roles;
  db.listarLeadsCrm.mockResolvedValue(leads);
  render(<CrmPagina />);
  const aba = await screen.findByRole("tab", { name: /Minha fila do dia/ });
  fireEvent.mouseDown(aba, { button: 0 });
  fireEvent.click(aba);
  await screen.findByTestId("fila-titulo");
  await screen.findAllByText(leads[0].nome);
}
const linhaDe = (nome: string) =>
  screen.getByRole("button", { name: `Abrir lead ${nome}` }).closest("li") as HTMLElement;

describe("T7 fila do dia: [Feito][Editar] no lugar de 'Remarcar'", () => {
  it("atrasado e para hoje: Feito + Editar + Abrir; 'Remarcar' não existe mais", async () => {
    await abrirFila([
      lead({ id: "L1", nome: "Cliente Atrasado", proximo_contato_em: "2026-12-05" }),
      lead({ id: "L2", nome: "Cliente Hoje", proximo_contato_em: "2026-12-07" }),
    ]);
    for (const nome of ["Cliente Atrasado", "Cliente Hoje"]) {
      const li = linhaDe(nome);
      const feito = within(li).getByRole("button", { name: "✅ Feito" });
      const editar = within(li).getByRole("button", { name: "✏️ Editar" });
      expect(feito.parentElement).toBe(editar.parentElement);
      expect(within(li).getByRole("button", { name: "Abrir" })).toBeTruthy();
    }
    expect(screen.queryByText(/Remarcar/)).toBeNull();
  });

  it("Feito na fila abre 'Como foi?' (sem abrir o painel); Editar abre o diálogo de próximo contato", async () => {
    await abrirFila([lead({ nome: "Cliente Atrasado" })]);
    fireEvent.click(within(linhaDe("Cliente Atrasado")).getByRole("button", { name: "✅ Feito" }));
    expect(await screen.findByText("Como foi?")).toBeTruthy();
    expect(screen.queryByTestId("painel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByText("Como foi?")).toBeNull());
    fireEvent.click(within(linhaDe("Cliente Atrasado")).getByRole("button", { name: "✏️ Editar" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("Próximo contato")).toBeTruthy();
  });

  it("sem próximo contato: só 'Definir próximo contato' + Abrir", async () => {
    await abrirFila([
      lead({ nome: "Cliente Sem", proximo_contato_em: null, proximo_contato_motivo: null }),
    ]);
    const li = linhaDe("Cliente Sem");
    expect(within(li).getByRole("button", { name: "Definir próximo contato" })).toBeTruthy();
    expect(within(li).queryByRole("button", { name: "✅ Feito" })).toBeNull();
    expect(within(li).queryByRole("button", { name: "✏️ Editar" })).toBeNull();
  });

  it("negativo — aguardando meu aceite: só 'Abrir e aceitar'", async () => {
    await abrirFila([lead({ nome: "Cliente Aceite", aceito_em: null })]);
    const li = linhaDe("Cliente Aceite");
    expect(within(li).getByRole("button", { name: "Abrir e aceitar" })).toBeTruthy();
    expect(within(li).queryByRole("button", { name: "✅ Feito" })).toBeNull();
    expect(within(li).queryByRole("button", { name: /Editar/ })).toBeNull();
  });
});
