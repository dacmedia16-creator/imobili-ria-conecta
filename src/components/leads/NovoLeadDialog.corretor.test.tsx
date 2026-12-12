// @vitest-environment jsdom
// t_b9bc4578 (SPEC t_92b7bda0, D-e): para corretor/TL o diálogo "Novo lead" não tem Responsável nem Imóvel de interesse,
// mostra "O lead fica com você." e não envia responsável nem captação. Para o gestor (e sem a prop, como na LeadsPagina)
// tudo continua como antes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const criarLead = vi.hoisted(() => vi.fn(async () => "lead-novo"));
vi.mock("@/lib/leads-db", () => ({ criarLead }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { NovoLeadDialog } from "@/components/leads/NovoLeadDialog";
import type { CapturaOpcao, Pessoa } from "@/lib/leads";

const pessoas = [{ id: "p-outro", nome: "Pessoa Ficticia" }] as unknown as Pessoa[];
const capturas = [
  { id: "cap-1", tipo: "Casa", bairro: "Centro", captador: "Captador Ficticio" },
] as unknown as CapturaOpcao[];

afterEach(() => {
  cleanup();
  criarLead.mockClear();
});

function abrir(gestor?: boolean) {
  const props = { open: true, onOpenChange: () => {}, pessoas, capturas, onCreated: () => {} };
  return render(
    gestor === undefined ? (
      <NovoLeadDialog {...props} />
    ) : (
      <NovoLeadDialog {...props} gestor={gestor} />
    ),
  );
}

describe("NovoLeadDialog para corretor e team leader (gestor=false)", () => {
  it("não mostra Responsável, nem 'Distribuição automática', nem Imóvel de interesse; mostra 'O lead fica com você.'", () => {
    abrir(false);
    expect(document.getElementById("lead-resp")).toBeNull();
    expect(screen.queryByText(/Distribuição automática/)).toBeNull();
    expect(document.getElementById("lead-imovel")).toBeNull();
    expect(screen.getByText("O lead fica com você.")).toBeTruthy();
  });

  it("ao cadastrar, criarLead recebe responsável e captação vazios", async () => {
    abrir(false);
    fireEvent.change(document.getElementById("lead-nome")!, {
      target: { value: "Cliente Ficticio" },
    });
    fireEvent.change(document.getElementById("lead-tel")!, { target: { value: "15900000001" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar" }));
    await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
    const f = (
      criarLead.mock.calls[0] as unknown as [{ responsavelId: string; captureId: string }]
    )[0];
    expect(f.responsavelId).toBe("");
    expect(f.captureId).toBe("");
    // Sem a chave no payload RPC (provado em src/lib/leads-criar-payload.test.ts).
    expect(
      (criarLead.mock.calls[0] as unknown as [unknown, { comResponsavel?: boolean }])[1],
    ).toEqual({ comResponsavel: false });
  });
});

describe("NovoLeadDialog para gestor (comportamento de antes)", () => {
  for (const [nome, g] of [
    ["gestor=true", true],
    ["sem a prop (LeadsPagina)", undefined],
  ] as const) {
    // t_d0b4389b (adendo 6 de Denis, 12/12): a opção vazia do Responsável virou "Fica comigo" (sem rodízio).
    it(`${nome}: Responsável com 'Fica comigo' e Imóvel de interesse aparecem`, () => {
      abrir(g);
      expect(document.getElementById("lead-resp")).not.toBeNull();
      expect(screen.getByRole("option", { name: "Fica comigo" })).toBeTruthy();
      expect(screen.queryByText(/Distribuição automática/)).toBeNull();
      expect(document.getElementById("lead-imovel")).not.toBeNull();
      expect(screen.queryByText("O lead fica com você.")).toBeNull();
    });
  }

  it("gestor escolhe responsável e ele vai para criarLead", async () => {
    abrir(true);
    fireEvent.change(document.getElementById("lead-nome")!, {
      target: { value: "Cliente Ficticio" },
    });
    fireEvent.change(document.getElementById("lead-tel")!, { target: { value: "15900000002" } });
    fireEvent.change(document.getElementById("lead-resp")!, { target: { value: "p-outro" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar" }));
    await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
    expect(
      (criarLead.mock.calls[0] as unknown as [{ responsavelId: string }])[0].responsavelId,
    ).toBe("p-outro");
    // Gestor: contrato de produção (sem opções => envia _responsavel_id).
    expect((criarLead.mock.calls[0] as unknown[])[1]).toBeUndefined();
  });
});
