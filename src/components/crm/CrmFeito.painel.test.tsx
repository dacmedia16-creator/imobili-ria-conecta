// @vitest-environment jsdom
// t_32c9eb41 (revisão 1): com o painel REAL do lead (LeadDetalhe) aberto, salvar "✅ Feito" tem de atualizar a
// linha do tempo SEM fechar/reabrir: os 2 eventos novos aparecem e a observação aparece UMA vez só; as notas dos
// outros tipos de evento continuam aparecendo.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import type { Lead, LeadEvento } from "@/lib/leads";

const st = vi.hoisted(() => ({ roles: ["corretor"] as string[], user: { id: "u-1" } }));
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
  listarEventos: vi.fn(async (): Promise<unknown[]> => []),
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
  listarEventos: db.listarEventos,
  aceitarLead: vi.fn(),
  anotarLead: vi.fn(),
  arquivarLead: vi.fn(),
  atribuirLead: vi.fn(),
  desarquivarLead: vi.fn(),
  mudarEtapa: vi.fn(),
  registrarLigacao: vi.fn(),
}));
vi.mock("@/lib/leads-reativo-db", () => ({ idsNoReativo: vi.fn(async () => new Set<string>()) }));
vi.mock("@/lib/exclusive-captures-db", () => ({
  exclusiveEnabled: vi.fn(async () => false),
  listUnits: vi.fn(async () => []),
}));
// Fora do assunto deste teste (têm rede própria): tarefas e conversa IA do painel.
vi.mock("@/components/leads/LeadTarefas", () => ({ LeadTarefas: () => null }));
vi.mock("@/components/leads/LeadConversaIa", () => ({ LeadConversaIa: () => null }));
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
  return { ...m, hojeSP: () => "2026-12-07" };
});

import { CrmPagina } from "@/components/crm/CrmPagina";

const lead = (p: Partial<Lead> = {}): Lead =>
  ({
    id: "L1",
    nome: "Cliente Exemplo",
    origem: "manual",
    funil: "venda",
    etapa: "em_atendimento",
    etapa_em: "2026-12-01T10:00:00Z",
    responsavel_id: "u-1",
    aceito_em: "2026-12-01T10:00:00Z",
    proximo_contato_em: "2026-12-05",
    proximo_contato_motivo: "ligar",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...p,
  }) as Lead;

const ev = (id: string, p: Partial<LeadEvento>): LeadEvento =>
  ({
    id,
    lead_id: "L1",
    tipo: "nota",
    de: null,
    para: null,
    nota: null,
    autor_id: "u-1",
    created_at: "2026-12-02T10:00:00Z",
    ...p,
  }) as LeadEvento;

const ANTES = [
  ev("e1", { tipo: "nota", nota: "Anotacao antiga do corretor" }),
  ev("e2", { tipo: "ligacao", nota: "Ligou e pediu retorno" }),
];
const NOVOS = [
  ev("e3", {
    tipo: "contato_feito",
    para: "falei",
    nota: "pediu para voltar na sexta",
    created_at: "2026-12-07T12:00:00Z",
  }),
  ev("e4", { tipo: "proximo_contato", para: "2026-12-08", created_at: "2026-12-07T12:00:00Z" }),
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Feito com o painel real aberto (sem fechar/reabrir)", () => {
  it("após salvar, a linha do tempo mostra os 2 eventos novos, a observação 1 vez e preserva as outras notas", async () => {
    db.listarLeadsCrm.mockResolvedValue([lead()]);
    db.listarEventos.mockResolvedValue(ANTES);
    render(<CrmPagina />);
    fireEvent.click((await screen.findAllByTestId("abrir-L1"))[0]);
    expect(await screen.findByText("Anotacao antiga do corretor")).toBeTruthy();
    expect(db.listarEventos).toHaveBeenCalledTimes(1);

    // O banco já gravou: a próxima leitura traz os eventos novos e o lead com a data nova.
    db.listarEventos.mockResolvedValue([...ANTES, ...NOVOS]);
    db.listarLeadsCrm.mockResolvedValue([
      lead({ proximo_contato_em: "2026-12-08", proximo_contato_motivo: "ligar de novo" }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "✅ Feito" }));
    fireEvent.click(await screen.findByRole("button", { name: "Falei com o cliente" }));
    fireEvent.change(screen.getByPlaceholderText(/voltar na sexta/), {
      target: { value: "pediu para voltar na sexta" },
    });
    fireEvent.change(screen.getByPlaceholderText(/confirmar a visita/), {
      target: { value: "ligar de novo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(db.registrarContatoFeito).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText("Como foi?")).toBeNull());

    // Mesmo painel, sem reabrir: a linha do tempo foi relida e mostra os dois eventos.
    const linha = await screen.findByText(/^Contato feito: Falei com o cliente/);
    expect(linha.textContent).toBe(
      "Contato feito: Falei com o cliente — pediu para voltar na sexta",
    );
    expect(screen.getByText("Próximo contato: 08/12/2026")).toBeTruthy();
    expect(db.listarEventos).toHaveBeenCalledTimes(2);
    // Observação uma única vez em toda a tela.
    expect(screen.getAllByText(/pediu para voltar na sexta/)).toHaveLength(1);
    // Notas dos outros tipos continuam aparecendo (linha separada).
    expect(screen.getByText("Anotacao antiga do corretor")).toBeTruthy();
    expect(screen.getByText("Ligou e pediu retorno")).toBeTruthy();
    const tempo = screen.getByText("Linha do tempo").parentElement!;
    expect(within(tempo).getAllByRole("listitem")).toHaveLength(4);
  });
});
