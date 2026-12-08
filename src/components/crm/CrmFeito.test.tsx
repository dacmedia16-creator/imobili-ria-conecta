// @vitest-environment jsdom
// t_32c9eb41 (SPEC t_cdb7bcae, fatia A): "✅ Feito" + "✏️ Editar data/motivo" no painel do lead e o diálogo "Como foi?".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
// O detalhe do lead mostra só o bloco do CRM que a página monta (o painel real).
vi.mock("@/components/leads/LeadDetalhe", () => ({
  LeadDetalhe: (p: { lead: { id: string } | null; crm?: React.ReactNode }) =>
    p.lead ? <div data-testid="painel">{p.crm}</div> : null,
}));
// O quadro vira uma lista de botões "abrir" (o cartão real é da fatia B).
vi.mock("@/components/crm/CrmQuadro", () => ({
  CrmQuadro: (p: { leads: { id: string }[]; onOpen: (l: unknown) => void }) => (
    <div>
      {p.leads.map((l) => (
        <button key={l.id} data-testid={`abrir-${l.id}`} onClick={() => p.onOpen(l)}>
          abrir
        </button>
      ))}
    </div>
  ),
}));
vi.mock("@/components/leads/NovoLeadDialog", () => ({ NovoLeadDialog: () => null }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/crm", async (orig) => {
  const m = await orig<typeof import("@/lib/crm")>();
  return { ...m, hojeSP: () => st.hoje };
});

import { CrmPagina } from "@/components/crm/CrmPagina";
import { CrmFeitoDialog } from "@/components/crm/CrmFeitoDialog";
import type { Lead } from "@/lib/leads";

const lead = (p: Partial<Lead> = {}): Lead =>
  ({
    id: "L1",
    nome: "Cliente Exemplo",
    origem: "manual",
    funil: "venda",
    etapa: "em_atendimento",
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

async function abrirPainel(l: Lead, roles = ["corretor"]) {
  st.roles = roles;
  db.listarLeadsCrm.mockResolvedValue([l]);
  render(<CrmPagina />);
  const b = await screen.findAllByTestId(`abrir-${l.id}`);
  fireEvent.click(b[0]);
  return screen.findByTestId("painel");
}

describe("T4 painel do lead: Feito e Editar lado a lado", () => {
  it("responsável com aceite vê '✅ Feito' e '✏️ Editar data/motivo' no mesmo grupo; 'Remarcar' sumiu", async () => {
    const p = await abrirPainel(lead());
    const feito = within(p).getByRole("button", { name: "✅ Feito" });
    const editar = within(p).getByRole("button", { name: "✏️ Editar data/motivo" });
    expect(feito.parentElement).toBe(editar.parentElement);
    expect(within(p).queryByText(/Remarcar/)).toBeNull();
    expect(within(p).queryByRole("button", { name: "Definir próximo contato" })).toBeNull();
  });

  it("sem próximo contato: só 'Definir próximo contato' (sem Feito nem Editar)", async () => {
    const p = await abrirPainel(lead({ proximo_contato_em: null, proximo_contato_motivo: null }));
    expect(within(p).getByRole("button", { name: "Definir próximo contato" })).toBeTruthy();
    expect(within(p).queryByRole("button", { name: "✅ Feito" })).toBeNull();
    expect(within(p).queryByRole("button", { name: /Editar data/ })).toBeNull();
  });

  it("gestor no próprio lead aberto também vê os dois", async () => {
    const p = await abrirPainel(lead(), ["gestor"]);
    expect(within(p).getByRole("button", { name: "✅ Feito" })).toBeTruthy();
    expect(within(p).getByRole("button", { name: "✏️ Editar data/motivo" })).toBeTruthy();
  });

  it("clicar em Feito abre 'Como foi?'; clicar em Editar abre o diálogo de próximo contato de hoje", async () => {
    const p = await abrirPainel(lead());
    fireEvent.click(within(p).getByRole("button", { name: "✅ Feito" }));
    expect(await screen.findByText("Como foi?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByText("Como foi?")).toBeNull());
    fireEvent.click(within(p).getByRole("button", { name: "✏️ Editar data/motivo" }));
    // Diálogo existente (crm_proximo_contato): título "Próximo contato" com o motivo atual preenchido.
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("Próximo contato")).toBeTruthy();
    expect((within(dlg).getByPlaceholderText(/confirmar a visita/) as HTMLInputElement).value).toBe(
      "ligar",
    );
  });
});

describe("T5 negativo: quem NÃO vê os botões", () => {
  const casos: Array<[string, Partial<Lead>, string[]]> = [
    ["lead aguardando meu aceite", { aceito_em: null, etapa: "novo" }, ["corretor"]],
    ["lead ganho (corretor)", { etapa: "ganho" }, ["corretor"]],
    ["lead perdido (corretor)", { etapa: "perdido" }, ["corretor"]],
    ["lead de outro responsável (corretor)", { responsavel_id: "u-2" }, ["corretor"]],
    ["gestor em lead ganho (aberta=false)", { etapa: "ganho" }, ["gestor"]],
  ];
  for (const [nome, p, roles] of casos) {
    it(`${nome}: nem Feito, nem Editar, nem Definir`, async () => {
      const painel = await abrirPainel(lead(p), roles);
      expect(within(painel).queryByRole("button", { name: "✅ Feito" })).toBeNull();
      expect(within(painel).queryByRole("button", { name: /Editar data/ })).toBeNull();
      expect(within(painel).queryByRole("button", { name: "Definir próximo contato" })).toBeNull();
    });
  }
});

function dialogo(l: Lead = lead(), onDone = vi.fn(), onClose = vi.fn()) {
  render(<CrmFeitoDialog lead={l} onClose={onClose} onDone={onDone} />);
  return { onDone, onClose, salvar: () => screen.getByRole("button", { name: "Salvar" }) };
}
const resultado = (nome: string) => fireEvent.click(screen.getByRole("button", { name: nome }));
const data = () => screen.getByLabelText("Data do próximo contato") as HTMLInputElement;
const motivo = () => screen.getByPlaceholderText(/confirmar a visita/) as HTMLInputElement;

describe("T2 diálogo: Salvar só com resultado + data + motivo", () => {
  it("negativo: sem resultado", () => {
    const d = dialogo();
    fireEvent.change(motivo(), { target: { value: "ligar" } });
    expect((d.salvar() as HTMLButtonElement).disabled).toBe(true);
  });
  it("negativo: sem data", () => {
    const d = dialogo();
    resultado("Falei com o cliente");
    fireEvent.change(motivo(), { target: { value: "ligar" } });
    fireEvent.change(data(), { target: { value: "" } });
    expect((d.salvar() as HTMLButtonElement).disabled).toBe(true);
  });
  it("negativo: sem motivo", () => {
    const d = dialogo();
    resultado("Não atendeu");
    fireEvent.change(motivo(), { target: { value: "   " } });
    expect((d.salvar() as HTMLButtonElement).disabled).toBe(true);
  });
  it("positivo: com os três habilita; 3 resultados, um marcado por vez", () => {
    const d = dialogo();
    resultado("Mandei mensagem");
    fireEvent.change(motivo(), { target: { value: "ligar" } });
    expect((d.salvar() as HTMLButtonElement).disabled).toBe(false);
    const marcados = ["Falei com o cliente", "Não atendeu", "Mandei mensagem"].filter(
      (n) => screen.getByRole("button", { name: n }).getAttribute("aria-pressed") === "true",
    );
    expect(marcados).toEqual(["Mandei mensagem"]);
  });
  it("sem sugestão (venda em atendimento): data padrão = amanhã", () => {
    dialogo(lead({ etapa: "em_atendimento" }));
    expect(data().value).toBe("2026-12-08");
  });
});

describe("T3 sugestão do novo próximo contato", () => {
  it("venda em Proposta: hoje+7 e atalhos 7/10/15; clicar 10 dias muda a data", () => {
    dialogo(lead({ etapa: "proposta" }));
    expect(data().value).toBe("2026-12-14");
    const at = screen.getByTestId("crm-feito-atalhos");
    expect(
      within(at)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["7 dias", "10 dias", "15 dias"]);
    fireEvent.click(within(at).getByRole("button", { name: "10 dias" }));
    expect(data().value).toBe("2026-12-17");
  });
  it("captação em Acompanhamento: +7 e motivo sugerido", () => {
    dialogo(lead({ funil: "captacao", etapa: "acompanhamento" as Lead["etapa"] }));
    expect(data().value).toBe("2026-12-14");
    expect(motivo().value).toBe("Perguntar como está a procura pelo imóvel");
    expect(screen.getByTestId("crm-feito-sugestao-acompanhamento")).toBeTruthy();
  });
});

describe("T8 salvar: sucesso, erro do banco e clique duplo", () => {
  it("sucesso: chama registrarContatoFeito com a data vista, recarrega (onDone) e fecha", async () => {
    const d = dialogo();
    resultado("Falei com o cliente");
    fireEvent.change(screen.getByPlaceholderText(/voltar na sexta/), { target: { value: "obs" } });
    fireEvent.change(motivo(), { target: { value: "ligar de novo" } });
    fireEvent.click(d.salvar());
    await waitFor(() => expect(d.onDone).toHaveBeenCalledTimes(1));
    expect(d.onClose).toHaveBeenCalledTimes(1);
    expect(db.registrarContatoFeito).toHaveBeenCalledWith("L1", {
      resultado: "falei",
      obs: "obs",
      data: "2026-12-08",
      motivo: "ligar de novo",
      vistoEm: "2026-12-05",
    });
    expect(toast.success).toHaveBeenCalledWith("Contato registrado.");
  });

  it("erro do banco: toast com a mensagem, NÃO recarrega nem fecha", async () => {
    db.registrarContatoFeito.mockRejectedValueOnce(new Error("Lead encerrado"));
    const d = dialogo();
    resultado("Não atendeu");
    fireEvent.change(motivo(), { target: { value: "x" } });
    fireEvent.click(d.salvar());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Lead encerrado"));
    expect(d.onDone).not.toHaveBeenCalled();
    expect(d.onClose).not.toHaveBeenCalled();
  });

  it("aba antiga ('já foi alterado'): toast e recarrega a tela", async () => {
    db.registrarContatoFeito.mockRejectedValueOnce(
      new Error("Este contato já foi alterado. Atualizei a tela."),
    );
    const d = dialogo();
    resultado("Não atendeu");
    fireEvent.change(motivo(), { target: { value: "x" } });
    fireEvent.click(d.salvar());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Este contato já foi alterado. Atualizei a tela."),
    );
    expect(d.onDone).toHaveBeenCalledTimes(1);
    expect(d.onClose).toHaveBeenCalledTimes(1);
  });

  it("clique duplo = 1 chamada ao banco", async () => {
    let solta: () => void = () => undefined;
    db.registrarContatoFeito.mockImplementationOnce(
      () => new Promise<undefined>((r) => (solta = () => r(undefined))),
    );
    const d = dialogo();
    resultado("Falei com o cliente");
    fireEvent.change(motivo(), { target: { value: "x" } });
    const b = d.salvar();
    fireEvent.click(b);
    fireEvent.click(b);
    fireEvent.click(b);
    await act(async () => solta());
    await waitFor(() => expect(d.onDone).toHaveBeenCalledTimes(1));
    expect(db.registrarContatoFeito).toHaveBeenCalledTimes(1);
  });
});
