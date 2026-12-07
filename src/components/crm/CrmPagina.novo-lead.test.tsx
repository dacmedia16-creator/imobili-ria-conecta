// @vitest-environment jsdom
// t_b9bc4578 (SPEC t_92b7bda0, Denis 07/12): corretor e team leader também veem "Novo lead" no CRM (topo e estado vazio
// da fila) e o diálogo abre no modo "o lead fica com você" (gestor=false). Admin/gestor/super_admin: como antes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const st = vi.hoisted(() => ({
  roles: ["corretor"] as string[],
  user: { id: "u-1" },
  dialogo: [] as Array<{ gestor?: boolean }>,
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
}));
vi.mock("@/lib/crm-db", () => ({
  listarLeadsCrm: vi.fn(async () => []),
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
vi.mock("@/components/leads/LeadDetalhe", () => ({ LeadDetalhe: () => null }));
vi.mock("@/components/crm/CrmMoverDialog", () => ({ CrmMoverDialog: () => null }));
vi.mock("@/components/crm/CrmQuadro", () => ({ CrmQuadro: () => null }));
vi.mock("@/components/leads/NovoLeadDialog", () => ({
  NovoLeadDialog: (p: { gestor?: boolean }) => {
    st.dialogo.push(p);
    return <div data-testid="novo-lead-dialog" data-gestor={String(p.gestor)} />;
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { CrmPagina } from "@/components/crm/CrmPagina";

afterEach(() => {
  cleanup();
  st.dialogo = [];
});

async function abrir(roles: string[]) {
  st.roles = roles;
  render(<CrmPagina />);
  // Estado vazio da fila (a aba Fila do dia é a do botão do estado vazio; os dois "Novo lead" aparecem quando pode).
  await waitFor(() => expect(screen.queryByText(/Carregando/i)).toBeNull());
}

describe("CRM: botão 'Novo lead' por papel (t_b9bc4578)", () => {
  for (const papel of ["corretor", "team_leader"]) {
    it(`${papel}: vê o botão do topo e o diálogo vem no modo 'não gestor'`, async () => {
      await abrir([papel]);
      expect(screen.getAllByRole("button", { name: /Novo lead/ }).length).toBeGreaterThanOrEqual(1);
      const d = screen.getByTestId("novo-lead-dialog");
      expect(d.dataset.gestor).toBe("false");
    });
  }

  for (const papel of ["admin", "gestor", "super_admin"]) {
    it(`${papel}: vê o botão e o diálogo continua no modo gestor`, async () => {
      await abrir([papel]);
      expect(screen.getAllByRole("button", { name: /Novo lead/ }).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByTestId("novo-lead-dialog").dataset.gestor).toBe("true");
    });
  }

  it("quem acumula corretor + gestor usa o modo gestor", async () => {
    await abrir(["corretor", "gestor"]);
    expect(screen.getByTestId("novo-lead-dialog").dataset.gestor).toBe("true");
  });

  for (const papel of ["financeiro", "staff", "fotografo", "locacao"]) {
    it(`${papel}: NÃO vê o botão nem o diálogo`, async () => {
      await abrir([papel]);
      expect(screen.queryByRole("button", { name: /Novo lead/ })).toBeNull();
      expect(screen.queryByTestId("novo-lead-dialog")).toBeNull();
    });
  }
});
