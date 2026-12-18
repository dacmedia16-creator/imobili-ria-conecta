// @vitest-environment jsdom
// "+ Incluir outro arquivo" (t_2fd50925): 1, 2 e 3 arquivos, remoção, botão volta; renda e matrícula independentes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { AnexoMultiplo } from "./AnexoMultiplo";
import { MAX_ARQUIVOS_DOC, MAX_ARQUIVOS_RENDA } from "@/lib/locacao";

// Mesma ligação das telas: a lista mostra o que foi anexado, com remover; o botão vem do componente real.
function Campo({ testid, inicial = [] }: { testid: string; inicial?: string[] }) {
  const [lista, setLista] = useState<string[]>(inicial);
  return (
    <section data-testid={`${testid}-secao`}>
      {lista.map((n, i) => (
        <div key={`${n}-${i}`}>
          <span>{n}</span>
          <button
            type="button"
            aria-label={`remover ${n}`}
            onClick={() => setLista(lista.filter((_, j) => j !== i))}
          >
            remover
          </button>
        </div>
      ))}
      <AnexoMultiplo
        testid={testid}
        total={lista.length}
        onArquivo={(f) => setLista([...lista, f.name])}
      />
    </section>
  );
}
const enviar = (testid: string, nome: string) =>
  fireEvent.change(screen.getByTestId(`${testid}-input`), {
    target: { files: [new File(["x"], nome, { type: "application/pdf" })] },
  });
afterEach(cleanup);

describe("AnexoMultiplo", () => {
  it("o limite é 3 e a renda usa o mesmo número", () => {
    expect(MAX_ARQUIVOS_DOC).toBe(3);
    expect(MAX_ARQUIVOS_RENDA).toBe(3);
  });
  it("sem arquivo: botão grande 'Anexar PDF ou imagem', input escondido, altura de toque 44px", () => {
    render(<Campo testid="r" />);
    const b = screen.getByTestId("r-botao");
    expect(b.textContent).toBe("Anexar PDF ou imagem");
    expect(b.className).toMatch(/h-11/);
    expect(b.className).toMatch(/w-full/);
    expect(screen.getByTestId("r-input").className).toMatch(/sr-only/);
  });
  it("1 arquivo: lista + '+ Incluir outro arquivo'", () => {
    render(<Campo testid="r" />);
    enviar("r", "a.pdf");
    expect(screen.getByText("a.pdf")).toBeTruthy();
    expect(screen.getByTestId("r-botao").textContent).toBe("+ Incluir outro arquivo");
  });
  it("2 arquivos: continua oferecendo incluir", () => {
    render(<Campo testid="r" />);
    enviar("r", "a.pdf");
    enviar("r", "b.pdf");
    expect(screen.getByTestId("r-botao").textContent).toBe("+ Incluir outro arquivo");
    expect(screen.queryByTestId("r-limite")).toBeNull();
  });
  it("3 arquivos: botão some e aparece 'Limite de 3 arquivos atingido.'", () => {
    render(<Campo testid="r" />);
    ["a.pdf", "b.pdf", "c.pdf"].forEach((n) => enviar("r", n));
    expect(screen.queryByTestId("r-botao")).toBeNull();
    expect(screen.queryByTestId("r-input")).toBeNull();
    expect(screen.getByTestId("r-limite").textContent).toBe("Limite de 3 arquivos atingido.");
  });
  it("remover um dos 3: o botão volta", () => {
    render(<Campo testid="r" inicial={["a.pdf", "b.pdf", "c.pdf"]} />);
    expect(screen.queryByTestId("r-botao")).toBeNull();
    fireEvent.click(screen.getByLabelText("remover b.pdf"));
    expect(screen.queryByText("b.pdf")).toBeNull();
    expect(screen.getByTestId("r-botao").textContent).toBe("+ Incluir outro arquivo");
    expect(screen.queryByTestId("r-limite")).toBeNull();
  });
  it("o botão aciona o input de arquivo", () => {
    render(<Campo testid="r" />);
    const click = vi.spyOn(screen.getByTestId("r-input") as HTMLInputElement, "click");
    fireEvent.click(screen.getByTestId("r-botao"));
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("renda e matrícula têm contador próprio: 3 numa não trava a outra", () => {
    render(
      <>
        <Campo testid="renda" inicial={["r1.pdf", "r2.pdf", "r3.pdf"]} />
        <Campo testid="mat" inicial={["m1.pdf"]} />
      </>,
    );
    expect(screen.getByTestId("renda-limite")).toBeTruthy();
    expect(screen.getByTestId("mat-botao").textContent).toBe("+ Incluir outro arquivo");
    enviar("mat", "m2.pdf");
    expect(screen.getByTestId("mat-botao")).toBeTruthy();
    expect(screen.getByTestId("renda-secao").textContent).not.toMatch(/m1\.pdf|m2\.pdf/);
    expect(screen.getByTestId("mat-secao").textContent).not.toMatch(/r1\.pdf/);
  });
  it("desabilitado (ex.: tipo de renda não escolhido): botão e input desligados", () => {
    render(<AnexoMultiplo testid="d" total={0} disabled onArquivo={() => {}} />);
    expect((screen.getByTestId("d-botao") as HTMLButtonElement).disabled).toBe(true);
  });
});
