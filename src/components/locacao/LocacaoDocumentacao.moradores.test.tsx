// @vitest-environment jsdom
// Seção Moradores na Documentação (t_b6bfb842): sem textarea; texto antigo só como referência.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { DadosContrato } from "./LocacaoDocumentacao";
import type { LocacaoDetalhe } from "@/lib/locacao";

const d = { garantia: "caucao", imovelTipo: "casa" } as unknown as LocacaoDetalhe;
afterEach(cleanup);

describe("DadosContrato — Moradores", () => {
  it("locação nova: não há textarea de moradores; só a referência vazia", () => {
    render(<DadosContrato d={d} editavel valores={{}} origem={{}} onChange={vi.fn()} />);
    expect(document.querySelector("textarea")).toBeNull();
    expect(screen.getByTestId("moradores-referencia").textContent).toContain("Nenhum morador");
  });
  it("locação antiga: o texto livre continua visível, sem editar nem apagar", () => {
    const onChange = vi.fn();
    render(
      <DadosContrato
        d={d}
        editavel
        valores={{ moradores: "Fulano — CPF 123" }}
        origem={{}}
        onChange={onChange}
      />,
    );
    expect(document.querySelector("textarea")).toBeNull();
    expect(screen.getByTestId("moradores-referencia").textContent).toContain("Fulano — CPF 123");
    expect(onChange).not.toHaveBeenCalled();
  });
});
