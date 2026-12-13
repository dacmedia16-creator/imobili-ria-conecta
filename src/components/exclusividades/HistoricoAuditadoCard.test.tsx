// @vitest-environment jsdom
// "Histórico auditado" da captação abre recolhido (t_21945a5e, Denis 13/12).
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HistoricoAuditadoCard, textoRegistros } from "./HistoricoAuditadoCard";

afterEach(cleanup);

function montar(total = 3) {
  return render(
    <HistoricoAuditadoCard total={total}>
      {Array.from({ length: total }, (_, i) => (
        <div key={i}>Registro fictício {i + 1}</div>
      ))}
    </HistoricoAuditadoCard>,
  );
}

describe("HistoricoAuditadoCard", () => {
  it("abre recolhido e mostra a contagem no cabeçalho", () => {
    montar(3);
    const botao = screen.getByRole("button", { name: /Histórico auditado \(3 registros\)/ });
    expect(botao.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Registro fictício 1")).toBeNull();
  });

  it("expande ao clicar e recolhe no segundo clique", () => {
    montar(2);
    const botao = screen.getByRole("button", { name: /Histórico auditado/ });
    fireEvent.click(botao);
    expect(botao.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Registro fictício 1")).toBeTruthy();
    expect(screen.getByText("Registro fictício 2")).toBeTruthy();
    expect(document.getElementById(botao.getAttribute("aria-controls")!)).not.toBeNull();
    fireEvent.click(botao);
    expect(botao.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Registro fictício 1")).toBeNull();
  });

  it("singular e plural da contagem", () => {
    expect(textoRegistros(0)).toBe("0 registros");
    expect(textoRegistros(1)).toBe("1 registro");
    expect(textoRegistros(12)).toBe("12 registros");
  });

  it("a tela da captação usa o card recolhível no lugar do card fixo", () => {
    const rota = readFileSync(
      resolve(__dirname, "../../routes/_authenticated/exclusividades.$id.tsx"),
      "utf8",
    );
    expect(rota).toContain("<HistoricoAuditadoCard total={history.length}>");
    expect(rota).not.toContain("<CardTitle>Histórico auditado</CardTitle>");
  });
});
