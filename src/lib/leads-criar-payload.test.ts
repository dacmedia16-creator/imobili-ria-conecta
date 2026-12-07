// t_b9bc4578 (D-e, devolução do revisor): o payload REAL de rpc("lead_criar") — corretor/team leader
// não envia a chave `_responsavel_id`; o gestor mantém o contrato de produção (escolhido ou null).
import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn(async () => ({ data: "lead-novo", error: null })));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import { criarLead } from "@/lib/leads-db";
import type { NovoLeadForm } from "@/lib/leads";

const form = (p: Partial<NovoLeadForm> = {}): NovoLeadForm =>
  ({
    nome: " Cliente Ficticio ",
    telefone: "15900000001",
    email: "",
    origem: "manual",
    mensagem: "",
    captureId: "",
    responsavelId: "",
    ...p,
  }) as NovoLeadForm;

const payload = () => {
  expect(rpc).toHaveBeenCalledTimes(1);
  const [nome, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
  expect(nome).toBe("lead_criar");
  return args;
};

afterEach(() => rpc.mockClear());

describe("criarLead — payload do rpc lead_criar", () => {
  it("não-gestor (comResponsavel=false): a chave _responsavel_id NÃO existe no payload", async () => {
    await expect(criarLead(form(), { comResponsavel: false })).resolves.toBe("lead-novo");
    const a = payload();
    expect(Object.prototype.hasOwnProperty.call(a, "_responsavel_id")).toBe(false);
    expect(a._nome).toBe("Cliente Ficticio");
  });

  it("não-gestor: mesmo que o form traga responsável, a chave não vai", async () => {
    await criarLead(form({ responsavelId: "p-outro" }), { comResponsavel: false });
    expect("_responsavel_id" in payload()).toBe(false);
  });

  it("gestor com responsável escolhido: envia _responsavel_id = escolhido", async () => {
    await criarLead(form({ responsavelId: "p-outro" }));
    expect(payload()._responsavel_id).toBe("p-outro");
  });

  it("gestor em distribuição automática: envia _responsavel_id = null (contrato de produção)", async () => {
    await criarLead(form());
    const a = payload();
    expect("_responsavel_id" in a).toBe(true);
    expect(a._responsavel_id).toBeNull();
  });
});
