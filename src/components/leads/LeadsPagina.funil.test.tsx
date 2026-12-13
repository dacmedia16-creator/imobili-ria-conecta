// @vitest-environment jsdom
// t_d0b4389b (SPEC t_6845499e §9.2): a tela Leads abre o "+ Novo lead" sem funilInicial (o diálogo usa Venda).
// Monta a LeadsPagina REAL (modo painel, gestor); o diálogo é trocado por um registrador de props. 1 teste.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import React from "react";

const st = vi.hoisted(() => ({
  props: [] as Array<Record<string, unknown>>,
  user: { id: "u-gestor" },
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: st.user,
    roles: ["gestor"],
    hasAny: (rs: string[]) => rs.includes("gestor"),
  }),
}));
const db = vi.hoisted(() => ({ listarLeads: vi.fn(async () => []) }));
vi.mock("@/lib/leads-db", () => ({
  listarLeads: db.listarLeads,
  contarPainelLeads: vi.fn(async () => null),
  carregarOpcoes: vi.fn(async () => ({ responsaveis: [], capturas: [] })),
  listarMotivos: vi.fn(async () => []),
  lerConfig: vi.fn(async () => ({})),
}));
vi.mock("@/lib/leads-reativo-db", () => ({
  idsNoReativo: vi.fn(async () => new Set<string>()),
  idsReativacao: vi.fn(async () => new Set<string>()),
}));
vi.mock("@/components/leads/LeadDetalhe", () => ({ LeadDetalhe: () => null }));
vi.mock("@/components/leads/LeadsBanco", () => ({ LeadsBanco: () => null }));
vi.mock("@/components/leads/LeadsConfigDialog", () => ({ LeadsConfigDialog: () => null }));
vi.mock("@/components/leads/SimuladorLeadsDialog", () => ({ SimuladorLeadsDialog: () => null }));
vi.mock("@/components/leads/NovoLeadDialog", () => ({
  NovoLeadDialog: (p: Record<string, unknown>) => {
    st.props.push(p);
    return null;
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LeadsPagina } from "@/components/leads/LeadsPagina";

afterEach(() => {
  cleanup();
  st.props = [];
});

describe("LeadsPagina — '+ Novo lead' sem funilInicial (t_d0b4389b)", () => {
  it("1. o diálogo recebe props sem funilInicial (padrão Venda) e onCreated(funil) recarrega a lista", async () => {
    render(<LeadsPagina modo="painel" />);
    await waitFor(() => expect(st.props.length).toBeGreaterThan(0));
    await waitFor(() => expect(db.listarLeads).toHaveBeenCalled());
    const p = st.props[st.props.length - 1];
    expect("funilInicial" in p).toBe(false);
    const antes = db.listarLeads.mock.calls.length;
    (p.onCreated as (f: string) => void)("locacao");
    await waitFor(() => expect(db.listarLeads.mock.calls.length).toBeGreaterThan(antes));
  });
});
