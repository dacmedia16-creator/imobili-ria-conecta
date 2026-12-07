// @vitest-environment jsdom
// t_bfdac791 (resposta 3 de Denis, opção A; D-h): contato repetido de lead do PRÓPRIO corretor/TL -> "Você já tem esse lead",
// o diálogo fecha e a tela abre o lead existente (id que o banco mandou no hint). Lead de outro dono -> frase genérica,
// diálogo continua aberto e nada é aberto. Aqui o cliente Supabase é simulado: o erro passa pelo criarLead REAL.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { NovoLeadDialog } from "@/components/leads/NovoLeadDialog";
import { criarLead } from "@/lib/leads-db";
import { LeadJaSeuErro, leadJaSeuId, mensagemErroLead, type NovoLeadForm } from "@/lib/leads";

const ID = "3f1c2a9e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const ERRO_SEU = { message: "Voce ja tem esse lead", code: "PT409", hint: ID, details: null };
const ERRO_GENERICO = {
  message: "Já existe um lead com esse contato. Fale com o gestor.",
  code: "PT409",
  hint: null,
  details: null,
};

afterEach(() => {
  cleanup();
  rpc.mockReset();
  Object.values(toast).forEach((f) => f.mockClear());
});

function abrir(gestor: boolean) {
  const onOpenChange = vi.fn();
  const onCreated = vi.fn();
  const onLeadExistente = vi.fn();
  render(
    <NovoLeadDialog
      open
      onOpenChange={onOpenChange}
      pessoas={[]}
      capturas={[]}
      onCreated={onCreated}
      gestor={gestor}
      onLeadExistente={onLeadExistente}
    />,
  );
  fireEvent.change(document.getElementById("lead-nome")!, {
    target: { value: "Cliente Ficticio" },
  });
  fireEvent.change(document.getElementById("lead-tel")!, { target: { value: "15900000001" } });
  fireEvent.click(screen.getByRole("button", { name: "Cadastrar" }));
  return { onOpenChange, onCreated, onLeadExistente };
}

describe("Novo lead (corretor/TL): contato repetido", () => {
  it("lead do PRÓPRIO autor: 'Você já tem esse lead', fecha o diálogo e abre o lead do hint", async () => {
    rpc.mockResolvedValue({ data: null, error: ERRO_SEU });
    const h = abrir(false);
    await waitFor(() => expect(h.onLeadExistente).toHaveBeenCalledTimes(1));
    expect(h.onLeadExistente).toHaveBeenCalledWith(ID);
    expect(h.onOpenChange).toHaveBeenCalledWith(false);
    expect(toast.info).toHaveBeenCalledWith("Você já tem esse lead");
    expect(toast.error).not.toHaveBeenCalled();
    expect(h.onCreated).not.toHaveBeenCalled();
    // payload continua sem _responsavel_id para corretor/TL
    const [nome, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(nome).toBe("lead_criar");
    expect("_responsavel_id" in args).toBe(false);
  });

  it("lead de OUTRO dono: frase genérica, diálogo fica aberto e nada é aberto", async () => {
    rpc.mockResolvedValue({ data: null, error: ERRO_GENERICO });
    const h = abrir(false);
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith(
      "Já existe um lead com esse contato. Fale com o gestor.",
    );
    expect(h.onLeadExistente).not.toHaveBeenCalled();
    expect(h.onOpenChange).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    const args = (rpc.mock.calls[0] as [string, Record<string, unknown>])[1];
    expect("_responsavel_id" in args).toBe(false);
  });
});

describe("criarLead / leadJaSeuId: o id só sai do erro 'Voce ja tem esse lead'", () => {
  const f = {
    nome: "Cliente Ficticio",
    telefone: "15900000001",
    email: "",
    origem: "manual",
    mensagem: "",
    captureId: "",
    responsavelId: "",
  } as NovoLeadForm;

  it("erro do próprio autor vira LeadJaSeuErro com o id do hint", async () => {
    rpc.mockResolvedValue({ data: null, error: ERRO_SEU });
    const e = await criarLead(f, { comResponsavel: false }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LeadJaSeuErro);
    expect((e as LeadJaSeuErro).leadId).toBe(ID);
    expect((e as Error).message).toBe("Você já tem esse lead");
  });

  it("erro genérico vira Error comum (sem id)", async () => {
    rpc.mockResolvedValue({ data: null, error: ERRO_GENERICO });
    const e = await criarLead(f, { comResponsavel: false }).catch((x: unknown) => x);
    expect(e).not.toBeInstanceOf(LeadJaSeuErro);
    expect((e as Error).message).toBe("Já existe um lead com esse contato. Fale com o gestor.");
  });

  it("hint ausente ou que não é uuid: não abre nada (cai na mensagem)", () => {
    expect(leadJaSeuId({ message: "Voce ja tem esse lead", hint: null })).toBeNull();
    expect(leadJaSeuId({ message: "Voce ja tem esse lead", hint: "nao-e-uuid" })).toBeNull();
    expect(leadJaSeuId({ message: ERRO_GENERICO.message, hint: ID })).toBeNull();
    expect(leadJaSeuId({ message: "Voce ja tem esse lead", hint: ` ${ID} ` })).toBe(ID);
  });

  it("mensagemErroLead mapeia a frase do banco para 'Você já tem esse lead'", () => {
    expect(mensagemErroLead("Voce ja tem esse lead")).toBe("Você já tem esse lead");
  });
});
