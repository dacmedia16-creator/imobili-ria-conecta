// @vitest-environment jsdom
// t_f5201c46 (C2S acompanhar F3): selo "No bolsão (C2S)" só para gestor/admin; aviso na troca manual de dono
// só para lead C2S com a chave ligada (avisa, sem travar); chave desligada = comportamento de sempre.
// Componente REAL; só a rede (leads-db) é simulada. Lead do bolsão tem responsavel_id nulo (não pode quebrar).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const db = vi.hoisted(() => ({ atribuirLead: vi.fn(async () => {}) }));
vi.mock("@/lib/leads-db", () => ({
  aceitarLead: vi.fn(),
  anotarLead: vi.fn(),
  arquivarLead: vi.fn(),
  atribuirLead: db.atribuirLead,
  desarquivarLead: vi.fn(),
  listarEventos: vi.fn(async () => []),
  mudarEtapa: vi.fn(),
  registrarLigacao: vi.fn(),
}));
vi.mock("@/components/leads/LeadConversaIa", () => ({ LeadConversaIa: () => null }));
vi.mock("@/components/leads/LeadTarefas", () => ({ LeadTarefas: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LeadDetalhe } from "@/components/leads/LeadDetalhe";
import {
  AVISO_TROCA_DONO_C2S,
  avisarTrocaDonoC2s,
  seloC2sSemDono,
  type Lead,
  type LeadConfig,
  type Pessoa,
} from "@/lib/leads";

const pessoas = [
  { id: "p-1", nome: "Corretor Ficticio" },
  { id: "p-2", nome: "Outro Ficticio" },
] as unknown as Pessoa[];
const agora = "2026-12-13T12:00:00.000Z";
const lead = (p: Partial<Lead> = {}): Lead =>
  ({
    id: "lead-1",
    nome: "Cliente Ficticio",
    telefone: null,
    email: null,
    origem: "c2s",
    mensagem: null,
    etapa: "novo",
    etapa_em: agora,
    responsavel_id: "p-1",
    atribuido_em: agora,
    capture_id: null,
    captador_id: null,
    motivo_perda_id: null,
    motivo_perda_obs: null,
    created_at: agora,
    updated_at: agora,
    aceito_em: agora,
    ultima_interacao_em: null,
    no_banco_desde: null,
    simulado: false,
    contato_liberado: true,
    imovel_interesse: null,
    ...p,
  }) as Lead;
const cfg = (ligada: boolean | undefined) => ({ c2s_acompanhar: ligada }) as unknown as LeadConfig;

function monta(l: Lead, c: LeadConfig, gestor = true) {
  return render(
    <LeadDetalhe
      lead={l}
      gestor={gestor}
      userId="u-1"
      config={c}
      pessoas={pessoas}
      capturas={[]}
      motivos={[]}
      onClose={() => {}}
      onChanged={() => {}}
    />,
  );
}
async function atribuir() {
  fireEvent.change(screen.getByLabelText("Responsável"), { target: { value: "p-2" } });
  fireEvent.click(screen.getByRole("button", { name: "Atribuir" }));
}

beforeEach(() => db.atribuirLead.mockClear());
afterEach(cleanup);

describe("selo do bolsão (gestor/admin)", () => {
  it("1. bolsão, sem responsável: gestor vê o selo e a tela não quebra", () => {
    monta(lead({ responsavel_id: null, c2s_sem_dono: "bolsao" }), cfg(true));
    expect(screen.getByText("No bolsão (C2S) — sem corretor")).toBeTruthy();
    expect(screen.getByText("Sem responsável")).toBeTruthy();
  });
  it("2. sem_cadastro: selo próprio", () => {
    monta(lead({ responsavel_id: null, c2s_sem_dono: "sem_cadastro" }), cfg(true));
    expect(screen.getByText("Corretor do C2S sem cadastro no Hub")).toBeTruthy();
    expect(screen.queryByText("No bolsão (C2S) — sem corretor")).toBeNull();
  });
  it("3. sem marca: sem selo; sem prazo e sem botão de aceite no bolsão", () => {
    monta(lead({ responsavel_id: null, c2s_sem_dono: null }), cfg(true));
    expect(screen.queryByText(/bolsão|sem cadastro no Hub/)).toBeNull();
    cleanup();
    monta(lead({ responsavel_id: null, c2s_sem_dono: "bolsao", aceito_em: null }), cfg(true));
    expect(screen.queryByRole("button", { name: /aceitar/i })).toBeNull();
    expect(screen.queryByText(/Aceitar em|vencido/)).toBeNull();
  });
  it("4. quem não é gestor não vê o selo (helper)", () => {
    expect(seloC2sSemDono({ c2s_sem_dono: "bolsao" }, false)).toBeNull();
    expect(seloC2sSemDono({ c2s_sem_dono: "bolsao" }, true)).toBe("No bolsão (C2S) — sem corretor");
    expect(seloC2sSemDono({ c2s_sem_dono: undefined }, true)).toBeNull();
    monta(lead({ responsavel_id: null, c2s_sem_dono: "bolsao" }), cfg(true), false);
    expect(screen.queryByText(/bolsão/)).toBeNull();
  });
});

describe("aviso na troca manual de dono", () => {
  it("5. lead C2S + chave ligada: mostra o aviso e só atribui ao confirmar", async () => {
    monta(lead(), cfg(true));
    await atribuir();
    expect((await screen.findByTestId("aviso-troca-c2s")).textContent).toBe(AVISO_TROCA_DONO_C2S);
    expect(db.atribuirLead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Atribuir mesmo assim" }));
    await waitFor(() => expect(db.atribuirLead).toHaveBeenCalledWith("lead-1", "p-2"));
  });
  it("6. avisa sem travar: cancelar não atribui e o botão continua disponível", async () => {
    monta(lead(), cfg(true));
    await atribuir();
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(db.atribuirLead).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Atribuir" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
  it("7. chave desligada (ou ausente): sem aviso, atribui direto", async () => {
    for (const c of [cfg(false), cfg(undefined)]) {
      db.atribuirLead.mockClear();
      monta(lead(), c);
      await atribuir();
      await waitFor(() => expect(db.atribuirLead).toHaveBeenCalledWith("lead-1", "p-2"));
      expect(screen.queryByTestId("aviso-troca-c2s")).toBeNull();
      cleanup();
    }
  });
  it("8. lead que não é do C2S, mesmo com a chave ligada: sem aviso", async () => {
    monta(lead({ origem: "manual" }), cfg(true));
    await atribuir();
    await waitFor(() => expect(db.atribuirLead).toHaveBeenCalled());
    expect(screen.queryByTestId("aviso-troca-c2s")).toBeNull();
  });
  it("9. regra pura", () => {
    expect(avisarTrocaDonoC2s({ origem: "c2s" }, { c2s_acompanhar: true })).toBe(true);
    expect(avisarTrocaDonoC2s({ origem: "c2s" }, { c2s_acompanhar: false })).toBe(false);
    expect(avisarTrocaDonoC2s({ origem: "grupo_olx" }, { c2s_acompanhar: true })).toBe(false);
  });
});
