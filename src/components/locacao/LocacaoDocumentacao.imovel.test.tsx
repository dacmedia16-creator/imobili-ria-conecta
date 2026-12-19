// @vitest-environment jsdom
// t_c88381bb — tela real DadosContrato (Imóvel locado): vaga detalhada e botão "Anexar foto da conta".
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { DadosContrato } from "./LocacaoDocumentacao";
import type { LocacaoDetalhe } from "@/lib/locacao";

const d = { garantia: "caucao", imovelTipo: "casa" } as unknown as LocacaoDetalhe;
function abrir(valores: Record<string, string>, onChange = vi.fn()) {
  render(
    <DadosContrato
      d={d}
      editavel
      valores={valores}
      origem={{}}
      onChange={onChange}
      anexos={{ itens: new Set<string>(), onAnexar: vi.fn() }}
    />,
  );
  return onChange;
}
afterEach(cleanup);

describe("DadosContrato — Imóvel locado", () => {
  it("Coberta e Rotativa gravam os valores fechados", () => {
    const onChange = abrir({ imv_vagas: "uma" });
    fireEvent.click(screen.getByTestId("vaga-cobertura-coberta"));
    fireEvent.click(screen.getByTestId("vaga-uso-rotativa"));
    expect(onChange).toHaveBeenCalledWith("imv_vaga_cobertura", "coberta");
    expect(onChange).toHaveBeenCalledWith("imv_vaga_uso", "rotativa");
  });
  it("sem vaga não mostra o detalhe", () => {
    abrir({ imv_vagas: "não possui" });
    expect(screen.queryByTestId("vaga-detalhe")).toBeNull();
  });
  it("foto da conta aparece só para a conta com código", () => {
    abrir({ imv_energia: "123456", imv_agua: "não possui", imv_gas: "incluída no condomínio" });
    expect(screen.getByTestId("foto-conta-Foto da conta de energia")).toBeTruthy();
    expect(screen.queryByTestId("foto-conta-Foto da conta de água")).toBeNull();
    expect(screen.queryByTestId("foto-conta-Foto da conta de gás")).toBeNull();
    expect(screen.getAllByText("Anexar foto da conta")).toHaveLength(1);
  });
});
