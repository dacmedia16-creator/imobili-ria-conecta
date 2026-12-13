// @vitest-environment jsdom
// t_d0b4389b (SPEC t_6845499e §9.2): a CrmPagina REAL passa o funil da aba aberta ao "+ Novo lead" e, ao salvar,
// troca para a aba do funil criado e recarrega a lista. 5 testes. O diálogo é trocado por um registrador de props
// (o próprio diálogo é provado em NovoLeadDialog.funil.test.tsx).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import type { Funil } from "@/lib/crm";

const st = vi.hoisted(() => ({
  ultimo: null as null | { funilInicial?: Funil; onCreated: (f: Funil) => void },
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u-1" },
    roles: ["gestor"],
    hasAny: (rs: string[]) => rs.includes("gestor"),
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));
const crm = vi.hoisted(() => ({ listarLeadsCrm: vi.fn(async (): Promise<unknown[]> => []) }));
vi.mock("@/lib/crm-db", () => ({
  listarLeadsCrm: crm.listarLeadsCrm,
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
  NovoLeadDialog: (p: { funilInicial?: Funil; onCreated: (f: Funil) => void }) => {
    st.ultimo = p;
    return <div data-testid="novo-lead-dialog" data-funil={p.funilInicial ?? "(sem prop)"} />;
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { CrmPagina } from "@/components/crm/CrmPagina";

afterEach(() => {
  cleanup();
  st.ultimo = null;
  crm.listarLeadsCrm.mockClear();
});

const funilDoDialogo = () => screen.getByTestId("novo-lead-dialog").dataset.funil;
const aba = (nome: RegExp) => screen.getByRole("tab", { name: nome });
async function abrir() {
  render(<CrmPagina />);
  await waitFor(() => expect(crm.listarLeadsCrm).toHaveBeenCalled());
}
// Radix Tabs troca de aba no mouseDown (botão esquerdo).
const tocar = (t: HTMLElement) => fireEvent.mouseDown(t, { button: 0, ctrlKey: false });

describe("CrmPagina — funil do '+ Novo lead' segue a aba (t_d0b4389b)", () => {
  it("1. aba Venda (inicial) -> funilInicial 'venda'", async () => {
    await abrir();
    expect(aba(/Funil de Venda/).getAttribute("aria-selected")).toBe("true");
    expect(funilDoDialogo()).toBe("venda");
  });

  it("2. tocar a aba Captação -> funilInicial 'captacao'", async () => {
    await abrir();
    tocar(aba(/Funil de Captação/));
    await waitFor(() => expect(funilDoDialogo()).toBe("captacao"));
  });

  it("3. tocar a aba Locação -> funilInicial 'locacao'", async () => {
    await abrir();
    tocar(aba(/Funil de Locação/));
    await waitFor(() => expect(funilDoDialogo()).toBe("locacao"));
  });

  it("4. aba 'Minha fila do dia' -> funilInicial 'venda'", async () => {
    await abrir();
    tocar(aba(/Funil de Locação/));
    await waitFor(() => expect(funilDoDialogo()).toBe("locacao"));
    tocar(aba(/Minha fila do dia/));
    await waitFor(() =>
      expect(aba(/Minha fila do dia/).getAttribute("aria-selected")).toBe("true"),
    );
    expect(funilDoDialogo()).toBe("venda");
  });

  it("5. onCreated('locacao') troca para a aba Locação e chama listarLeadsCrm de novo", async () => {
    await abrir();
    const antes = crm.listarLeadsCrm.mock.calls.length;
    expect(aba(/Funil de Locação/).getAttribute("aria-selected")).toBe("false");
    await act(async () => st.ultimo!.onCreated("locacao"));
    await waitFor(() => expect(aba(/Funil de Locação/).getAttribute("aria-selected")).toBe("true"));
    expect(crm.listarLeadsCrm.mock.calls.length).toBe(antes + 1);
  });
});
