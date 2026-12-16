// @vitest-environment jsdom
// t_f5201c46: na lista (LeadsPagina real) o gestor vê o selo do bolsão; o lead do bolsão não tem prazo
// e não quebra com responsavel_id nulo. Corretor (modo "meus") nunca recebe esse lead do servidor e, se
// chegasse, não veria o selo.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const st = vi.hoisted(() => ({
  roles: ["gestor"] as string[],
  leads: [] as unknown[],
  user: { id: "u-1" },
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: st.user,
    roles: st.roles,
    hasAny: (rs: string[]) => rs.some((r) => st.roles.includes(r)),
  }),
}));
vi.mock("@/lib/leads-db", () => ({
  listarLeads: vi.fn(async () => st.leads),
  contarPainelLeads: vi.fn(async () => null),
  carregarOpcoes: vi.fn(async () => ({ responsaveis: [], capturas: [] })),
  listarMotivos: vi.fn(async () => []),
  lerConfig: vi.fn(async () => ({ c2s_acompanhar: true })),
}));
vi.mock("@/lib/leads-reativo-db", () => ({
  idsNoReativo: vi.fn(async () => new Set<string>()),
  idsReativacao: vi.fn(async () => new Set<string>()),
}));
vi.mock("@/components/leads/LeadDetalhe", () => ({ LeadDetalhe: () => null }));
vi.mock("@/components/leads/LeadsBanco", () => ({ LeadsBanco: () => null }));
vi.mock("@/components/leads/LeadsConfigDialog", () => ({ LeadsConfigDialog: () => null }));
vi.mock("@/components/leads/SimuladorLeadsDialog", () => ({ SimuladorLeadsDialog: () => null }));
vi.mock("@/components/leads/NovoLeadDialog", () => ({ NovoLeadDialog: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LeadsPagina } from "@/components/leads/LeadsPagina";

const t = new Date().toISOString();
const base = {
  funil: "venda",
  origem: "c2s",
  mensagem: null,
  etapa: "novo",
  etapa_em: t,
  responsavel_id: null,
  atribuido_em: null,
  created_at: t,
  updated_at: t,
  aceito_em: null,
  ultima_interacao_em: null,
  no_banco_desde: null,
  simulado: false,
  contato_liberado: false,
  sem_prazo: true,
};
afterEach(() => {
  cleanup();
  st.roles = ["gestor"];
});

describe("LeadsPagina — selo do bolsão (t_f5201c46)", () => {
  it("gestor vê os dois selos, sem prazo, sem quebrar com responsavel_id nulo", async () => {
    st.leads = [
      { ...base, id: "a", nome: "Lead Bolsao", c2s_sem_dono: "bolsao" },
      { ...base, id: "b", nome: "Lead SemCadastro", c2s_sem_dono: "sem_cadastro" },
      { ...base, id: "c", nome: "Lead Normal", c2s_sem_dono: null },
    ];
    render(<LeadsPagina modo="painel" />);
    expect(await screen.findByText("No bolsão (C2S) — sem corretor")).toBeTruthy();
    expect(screen.getByText("Corretor do C2S sem cadastro no Hub")).toBeTruthy();
    expect(screen.getAllByTestId("lead-linha")).toHaveLength(3);
    expect(screen.queryByText(/Aceitar em|vencido/)).toBeNull();
  });
  it("corretor não vê o selo", async () => {
    st.roles = ["corretor"];
    st.leads = [{ ...base, id: "a", nome: "Lead Bolsao", c2s_sem_dono: "bolsao" }];
    render(<LeadsPagina modo="meus" />);
    await waitFor(() => expect(screen.getAllByTestId("lead-linha")).toHaveLength(1));
    expect(screen.queryByText(/bolsão/)).toBeNull();
  });
});
