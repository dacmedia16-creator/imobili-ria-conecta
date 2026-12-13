// t_4ee24958 (SPEC t_b1ce3e9a, D4/D6): payload REAL do db.rpc("lead_criar") com o imóvel de interesse em texto.
// Só o cliente supabase é simulado. 4 testes: texto aparado (gestor); vazio/espaços -> null; corretor (sem
// _responsavel_id) também manda; _capture_id vai null quando o diálogo manda captureId "".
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
  imovelInteresse: "",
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

describe("criarLead — _imovel_interesse no payload (t_4ee24958)", () => {
  it("1. gestor: texto aparado em _imovel_interesse", async () => {
    await criarLead(form({ imovelInteresse: "  Casa Ficticia cod 123  ", funil: "captacao" }));
    const a = payload();
    expect(a._imovel_interesse).toBe("Casa Ficticia cod 123");
    expect(a._funil).toBe("captacao");
  });

  it("2. vazio ou só espaços -> _imovel_interesse: null (chave sempre presente)", async () => {
    for (const v of ["", "   "]) {
      await criarLead(form({ imovelInteresse: v }));
      const a = payload();
      expect(Object.prototype.hasOwnProperty.call(a, "_imovel_interesse")).toBe(true);
      expect(a._imovel_interesse).toBeNull();
      rpc.mockClear();
    }
  });

  it("3. corretor/TL (comResponsavel=false): _imovel_interesse enviado e _responsavel_id AUSENTE", async () => {
    await criarLead(form({ imovelInteresse: " https://exemplo.test/a/1 ", funil: "locacao" }), {
      comResponsavel: false,
    });
    const a = payload();
    expect(a._imovel_interesse).toBe("https://exemplo.test/a/1");
    expect(Object.prototype.hasOwnProperty.call(a, "_responsavel_id")).toBe(false);
  });

  it('4. captureId vazio (o diálogo sempre manda "") -> _capture_id: null', async () => {
    await criarLead(form({ imovelInteresse: "Apto Ficticio" }));
    expect(payload()._capture_id).toBeNull();
  });
});
