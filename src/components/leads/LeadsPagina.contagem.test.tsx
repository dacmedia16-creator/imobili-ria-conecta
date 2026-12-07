// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import type { ContagemPainel, Lead } from "@/lib/leads";

// t_2cffae73: tela do Painel de leads com a contagem do banco (cartões) e o aviso de limite da lista.
const st = vi.hoisted(() => ({
  lista: [] as unknown[],
  contagem: null as unknown,
  roles: ["admin"] as string[],
  chamadas: [] as unknown[],
  user: { id: "u-admin" }, // mesmo objeto em todo render (como o AuthProvider real)
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: st.user,
    roles: st.roles,
    hasAny: (rs: string[]) => rs.some((r) => st.roles.includes(r)),
  }),
}));
vi.mock("@/lib/leads-db", () => ({
  listarLeads: vi.fn(async (o: { arquivados?: boolean }) => (o.arquivados ? [] : st.lista)),
  contarPainelLeads: vi.fn(async (o: unknown) => {
    st.chamadas.push(o);
    return st.contagem;
  }),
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
vi.mock("@/components/leads/NovoLeadDialog", () => ({ NovoLeadDialog: () => null }));
vi.mock("@/components/leads/SimuladorLeadsDialog", () => ({ SimuladorLeadsDialog: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LeadsPagina } from "@/components/leads/LeadsPagina";
import { lerContagemPainel } from "@/lib/leads";

const agora = new Date().toISOString();
const lista500 = Array.from(
  { length: 500 },
  (_, i) =>
    ({
      id: `l${i}`,
      nome: `Lead ficticio ${i}`,
      origem: "manual",
      etapa: i < 380 ? "novo" : i < 400 ? "ganho" : "perdido",
      etapa_em: agora,
      responsavel_id: "r",
      created_at: agora,
      updated_at: agora,
      no_banco_desde: null,
      arquivado_em: null,
      simulado: true,
    }) as unknown as Lead,
);

const contagem = (abertos: number, ganhos: number, perdidos: number, noBanco: number) =>
  lerContagemPainel({
    total: abertos + ganhos + perdidos,
    abertos,
    ganhos,
    perdidos,
    sem_responsavel: 0,
    no_banco: noBanco,
    taxa_ganho: ganhos + perdidos ? Math.round((100 * ganhos) / (ganhos + perdidos)) : null,
    por_etapa: {},
  }) as ContagemPainel;

const valorDo = (rotulo: string) => {
  const el = screen.getByText(rotulo);
  return el.closest("div.rounded-xl")?.textContent ?? "";
};

afterEach(() => {
  cleanup();
  st.chamadas = [];
  st.roles = ["admin"];
});

describe("Painel de leads: cartões do banco e aviso de limite", () => {
  it("cartões mostram o número do banco, não o tamanho da lista; aviso acima do teto (2000, t_e203fd2f)", async () => {
    st.lista = lista500;
    st.contagem = contagem(2700, 50, 120, 12);
    render(<LeadsPagina modo="painel" />);
    await waitFor(() => expect(screen.getAllByTestId("lead-linha").length).toBeGreaterThan(0));
    expect(valorDo("Total")).toContain("2870");
    expect(valorDo("Em aberto")).toContain("2700");
    expect(valorDo("Ganhos")).toContain("50");
    expect(screen.getByTestId("aviso-limite-lista").textContent).toContain(
      "Mostrando os 2000 mais recentes de 2.882.",
    );
    expect(screen.getByTestId("cartao-no-banco").textContent).toContain("No banco: 12");
    expect(st.chamadas).toEqual([{}]);
  });

  it("sem aviso quando N <= 500; sem a função no banco volta à lista e sem aviso", async () => {
    st.lista = lista500.slice(0, 40);
    st.contagem = contagem(30, 5, 5, 0);
    render(<LeadsPagina modo="painel" />);
    await waitFor(() => expect(screen.getAllByTestId("lead-linha").length).toBeGreaterThan(0));
    expect(screen.queryByTestId("aviso-limite-lista")).toBeNull();
    cleanup();

    st.lista = lista500;
    st.contagem = null; // função ausente
    render(<LeadsPagina modo="painel" />);
    await waitFor(() => expect(screen.getAllByTestId("lead-linha").length).toBeGreaterThan(0));
    expect(valorDo("Total")).toContain("500");
    expect(valorDo("Em aberto")).toContain("380");
    expect(screen.queryByTestId("aviso-limite-lista")).toBeNull();
  });

  it("Team Leader (não gestor) não vê o contador No banco; Meus leads pede só os próprios", async () => {
    st.roles = ["team_leader"];
    st.lista = lista500.slice(0, 10);
    st.contagem = contagem(10, 0, 0, 4);
    render(<LeadsPagina modo="painel" />);
    await waitFor(() => expect(screen.getAllByTestId("lead-linha").length).toBeGreaterThan(0));
    expect(screen.queryByTestId("cartao-no-banco")).toBeNull();
    cleanup();

    st.roles = ["corretor"];
    render(<LeadsPagina modo="meus" />);
    await waitFor(() => expect(st.chamadas).toContainEqual({ responsavel: "u-admin" }));
  });
});
