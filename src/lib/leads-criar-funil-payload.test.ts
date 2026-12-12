// t_d0b4389b (SPEC t_6845499e §9.2 + adendo de Denis 12/12): payload REAL do db.rpc("lead_criar") com o funil.
// Só o cliente supabase é simulado. 4 testes = 3 da SPEC + 1 do adendo (mensagem do erro "sem dono").
import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() =>
  vi.fn(async (..._a: unknown[]): Promise<{ data: unknown; error: unknown }> => ({
    data: "lead-novo",
    error: null,
  })),
);
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import { criarLead } from "@/lib/leads-db";
import type { NovoLeadForm } from "@/lib/leads";

const form = (p: Partial<NovoLeadForm> = {}): NovoLeadForm => ({
  nome: "Cliente Ficticio",
  telefone: "15900000001",
  email: "",
  origem: "manual",
  mensagem: "",
  captureId: "",
  responsavelId: "",
  ...p,
});
const payload = () => {
  expect(rpc).toHaveBeenCalledTimes(1);
  const [nome, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
  expect(nome).toBe("lead_criar");
  return args;
};

afterEach(() => {
  rpc.mockReset();
  rpc.mockImplementation(async () => ({ data: "lead-novo", error: null }));
});

describe("criarLead — _funil no payload (t_d0b4389b)", () => {
  it("1. form sem funil -> _funil: 'venda' (chave sempre presente)", async () => {
    await criarLead(form());
    const a = payload();
    expect(Object.prototype.hasOwnProperty.call(a, "_funil")).toBe(true);
    expect(a._funil).toBe("venda");
  });

  it("2. funil 'locacao' -> _funil: 'locacao'", async () => {
    await criarLead(form({ funil: "locacao" }));
    expect(payload()._funil).toBe("locacao");
  });

  it("3. corretor/TL (comResponsavel=false): _funil presente e a chave _responsavel_id AUSENTE", async () => {
    await criarLead(form({ funil: "captacao", responsavelId: "p-outro" }), {
      comResponsavel: false,
    });
    const a = payload();
    expect(a._funil).toBe("captacao");
    expect(Object.prototype.hasOwnProperty.call(a, "_responsavel_id")).toBe(false);
  });

  it("4. adendo: banco recusa lead sem dono -> mensagem clara 'Escolha o corretor responsável.'", async () => {
    rpc.mockImplementation(async () => ({
      data: null,
      error: { message: "Escolha o corretor responsavel", code: "22023" },
    }));
    await expect(criarLead(form({ funil: "captacao" }))).rejects.toThrow(
      "Escolha o corretor responsável.",
    );
  });
});
