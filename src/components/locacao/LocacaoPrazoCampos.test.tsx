// @vitest-environment jsdom
// Tela real dos campos de Prazo e vencimento (t_0ee44044): botões, "Outro" e isenção Sim/Não.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { DiaVencimentoCampo, IsencaoMultaCampo } from "./LocacaoPrazoCampos";

let ultimo = "";
function Dia({ inicial = "", editavel = true }: { inicial?: string; editavel?: boolean }) {
  const [v, setV] = useState(inicial);
  ultimo = v;
  return (
    <DiaVencimentoCampo
      valor={v}
      editavel={editavel}
      onChange={(x) => {
        ultimo = x;
        setV(x);
      }}
    />
  );
}
function Isen({ inicial = "" }: { inicial?: string }) {
  const [v, setV] = useState(inicial);
  ultimo = v;
  return (
    <IsencaoMultaCampo
      valor={v}
      editavel
      onChange={(x) => {
        ultimo = x;
        setV(x);
      }}
    />
  );
}
afterEach(() => {
  cleanup();
  ultimo = "";
});

describe("dia de vencimento", () => {
  it("botão grava o dia", () => {
    render(<Dia />);
    for (const d of ["5", "10", "15", "20", "25"]) {
      fireEvent.click(screen.getByRole("button", { name: d }));
      expect(ultimo).toBe(d);
    }
    expect(screen.queryByLabelText(/Qual dia/)).toBeNull();
  });
  it("Outro abre o campo; 29 é barrado com mensagem; 8 vale", () => {
    render(<Dia />);
    fireEvent.click(screen.getByRole("button", { name: "Outro" }));
    const campo = screen.getByLabelText(/Qual dia/);
    fireEvent.change(campo, { target: { value: "29" } });
    expect(screen.getByText("Digite um dia de 1 a 28.")).toBeTruthy();
    fireEvent.change(campo, { target: { value: "8" } });
    expect(ultimo).toBe("8");
    expect(screen.queryByText("Digite um dia de 1 a 28.")).toBeNull();
  });
  it("valor antigo 8 abre em Outro com o número", () => {
    render(<Dia inicial="8" />);
    expect((screen.getByLabelText(/Qual dia/) as HTMLInputElement).value).toBe("8");
    expect(screen.getByRole("button", { name: "Outro" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("somente leitura: botões desabilitados", () => {
    render(<Dia inicial="10" editavel={false} />);
    expect((screen.getByRole("button", { name: "15" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("isenção da multa rescisória", () => {
  it("Sim mostra o campo já com 12; Não esconde e grava vazio", () => {
    render(<Isen />);
    expect(screen.queryByLabelText(/Isenção após quantos meses/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sim" }));
    expect((screen.getByLabelText(/Isenção após quantos meses/) as HTMLInputElement).value).toBe(
      "12",
    );
    expect(ultimo).toBe("12");
    fireEvent.click(screen.getByRole("button", { name: "Não" }));
    expect(ultimo).toBe("");
    expect(screen.queryByLabelText(/Isenção após quantos meses/)).toBeNull();
  });
  it("valor salvo 6 abre em Sim com 6 e editável", () => {
    render(<Isen inicial="6" />);
    const campo = screen.getByLabelText(/Isenção após quantos meses/) as HTMLInputElement;
    expect(campo.value).toBe("6");
    fireEvent.change(campo, { target: { value: "9" } });
    expect(ultimo).toBe("9");
  });
});
