// @vitest-environment jsdom
// Tela real DadosContrato (seção "Prazo e vencimento") — t_0ee44044.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { DadosContrato } from "./LocacaoDocumentacao";
import type { LocacaoDetalhe } from "@/lib/locacao";

const d = { garantia: "caucao", imovelTipo: "casa" } as unknown as LocacaoDetalhe;

function secaoPrazo(valores: Record<string, string>, onChange = vi.fn()) {
  render(<DadosContrato d={d} editavel valores={valores} origem={{}} onChange={onChange} />);
  const titulo = screen.getByText("Prazo e vencimento");
  const card = titulo.closest("[class*='rounded']") as HTMLElement;
  return { card, onChange };
}
afterEach(cleanup);

describe("DadosContrato — seção Prazo e vencimento", () => {
  it("não mostra Início do contrato", () => {
    const { card } = secaoPrazo({ inicio: "2027-01-01" });
    expect(within(card).queryByText(/Início do contrato/i)).toBeNull();
    expect(screen.queryByLabelText(/Início do contrato/i)).toBeNull();
  });
  it("Sim grava isencao_multa_meses = 12", () => {
    const { card, onChange } = secaoPrazo({});
    fireEvent.click(within(card).getByRole("button", { name: "Sim" }));
    expect(onChange).toHaveBeenCalledWith("isencao_multa_meses", "12");
  });
  it("Não grava vazio", () => {
    const { card, onChange } = secaoPrazo({ isencao_multa_meses: "12" });
    fireEvent.click(within(card).getByRole("button", { name: "Não" }));
    expect(onChange).toHaveBeenCalledWith("isencao_multa_meses", "");
  });
  it("botão 10 grava dia_vencimento = 10", () => {
    const { card, onChange } = secaoPrazo({});
    fireEvent.click(within(card).getByRole("button", { name: "10" }));
    expect(onChange).toHaveBeenCalledWith("dia_vencimento", "10");
  });
  it("dia_vencimento 8 abre em Outro com o número", () => {
    const { card } = secaoPrazo({ dia_vencimento: "8" });
    expect(within(card).getByRole("button", { name: "Outro" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect((within(card).getByLabelText(/Qual dia/) as HTMLInputElement).value).toBe("8");
  });
});
