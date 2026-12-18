// @vitest-environment jsdom
// Etiqueta e filtro "Imobiliária" (E2b): 3 imobiliárias (menu simples), 42 (busca + "mais usadas") e celular.
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EtiquetaImobiliaria, FiltroImobiliaria } from "./FiltroImobiliaria";
import {
  adaptarPaginaUnificada,
  maisUsadas,
  parseEstadoUnificada,
  registrarUsoImobiliaria,
  textoContadorUnificada,
  lerUsoImobiliarias,
} from "@/lib/vendas-unificada";

afterEach(cleanup);

const imobs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `org-${i + 1}`,
    sigla: `UE${i + 1}`,
    nome: `Imobiliária Exemplo ${String(i + 1).padStart(2, "0")}`,
  }));

function abrir(n: number, uso: Record<string, number> = {}, valor = "todas") {
  const onChange = vi.fn();
  render(createElement(FiltroImobiliaria, { imobiliarias: imobs(n), valor, onChange, uso }));
  fireEvent.click(screen.getByTestId("filtro-imobiliaria"));
  return onChange;
}

describe("FiltroImobiliaria", () => {
  it("3 imobiliárias: sem caixa de busca e sem 'Mais usadas'", () => {
    abrir(3, { "org-2": 5 });
    expect(screen.queryByLabelText("Buscar imobiliária")).toBeNull();
    expect(screen.queryByText("Mais usadas por você")).toBeNull();
    expect(screen.getByText("Todas as imobiliárias")).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(4);
  });

  it("8 imobiliárias ainda é menu simples; 9 ganha busca", () => {
    abrir(8);
    expect(screen.queryByLabelText("Buscar imobiliária")).toBeNull();
    cleanup();
    abrir(9);
    expect(screen.getByLabelText("Buscar imobiliária")).toBeTruthy();
  });

  it("42 imobiliárias: busca por sigla e por nome, 'Mais usadas' no topo, 'Nenhuma' quando não acha", () => {
    const onChange = abrir(42, { "org-7": 9, "org-3": 2 });
    expect(screen.getByText("Mais usadas por você")).toBeTruthy();
    expect(screen.getByText("Todas (42)")).toBeTruthy();
    const caixa = screen.getByLabelText("Buscar imobiliária");
    fireEvent.change(caixa, { target: { value: "ue17" } });
    expect(screen.queryByText("Mais usadas por você")).toBeNull();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.change(caixa, { target: { value: "Exemplo 40" } });
    fireEvent.click(screen.getAllByRole("option")[0]);
    expect(onChange).toHaveBeenCalledWith("org-40");
    cleanup();
    abrir(42);
    fireEvent.change(screen.getByLabelText("Buscar imobiliária"), { target: { value: "zzz" } });
    expect(screen.getByText("Nenhuma imobiliária encontrada")).toBeTruthy();
  });

  it("escolher 'Todas as imobiliárias' devolve 'todas'; item marcado fica aria-selected", () => {
    const onChange = abrir(3, {}, "org-2");
    expect(screen.getByRole("option", { name: /UE2/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByText("Todas as imobiliárias"));
    expect(onChange).toHaveBeenCalledWith("todas");
  });

  it("celular (390 px): botão e itens sem largura fixa que force rolagem lateral", () => {
    abrir(42);
    const botao = screen.getByTestId("filtro-imobiliaria");
    expect(botao.className).toContain("md:w-56");
    expect(botao.className).not.toMatch(/(^|\s)w-\d/);
    const painel = screen.getByRole("listbox").parentElement as HTMLElement;
    expect(painel.className).toContain("calc(100vw-2rem)");
    for (const o of screen.getAllByRole("option")) expect(o.className).toContain("min-h-11");
  });

  it("texto da tela só usa 'imobiliária' (nunca unidade/tenant/contexto)", () => {
    abrir(42, { "org-1": 1 });
    expect(document.body.textContent).not.toMatch(/unidade|tenant|contexto/i);
  });
});

describe("EtiquetaImobiliaria", () => {
  it("mostra a sigla, nome completo no title e cor estável por imobiliária", () => {
    render(
      createElement(EtiquetaImobiliaria, {
        id: "org-1",
        sigla: "UE1",
        nome: "Imobiliária Exemplo 01",
      }),
    );
    const e = screen.getByTestId("etiqueta-imobiliaria");
    expect(e.textContent).toBe("UE1");
    expect(e.getAttribute("title")).toBe("Imobiliária Exemplo 01");
    cleanup();
    render(createElement(EtiquetaImobiliaria, { id: "org-1", sigla: "UE1" }));
    expect(screen.getByTestId("etiqueta-imobiliaria").className).toBe(e.className);
  });
});

describe("regras puras da lista multiunidade", () => {
  it("estado só vale ligado com 2+ imobiliárias; formato estranho = desligada", () => {
    const lista = [
      { organization_id: "a", sigla: "X1", nome: "A" },
      { organization_id: "b", sigla: "X2", nome: "B" },
    ];
    expect(parseEstadoUnificada({ ligada: true, imobiliarias: lista }).ativa).toBe(true);
    expect(parseEstadoUnificada({ ligada: false, imobiliarias: lista }).ativa).toBe(false);
    expect(parseEstadoUnificada({ ligada: true, imobiliarias: lista.slice(0, 1) }).ativa).toBe(
      false,
    );
    expect(parseEstadoUnificada(null).ativa).toBe(false);
    expect(parseEstadoUnificada({ ligada: "sim", imobiliarias: lista }).ativa).toBe(false);
  });

  it("contador: total, 'mais de' quando limitado e complemento por imobiliária", () => {
    expect(
      textoContadorUnificada({
        total: 1,
        limitado: false,
        totalImobiliarias: 3,
        siglaFiltrada: null,
      }),
    ).toEqual({
      principal: "1 venda encontrada",
      complemento: "· somando as 3 imobiliárias",
    });
    expect(
      textoContadorUnificada({
        total: 1000,
        limitado: true,
        totalImobiliarias: 3,
        siglaFiltrada: "UE3",
      }),
    ).toEqual({
      principal: "mais de 1000 vendas encontradas",
      complemento: "· só UE3",
    });
  });

  it("página: cursor, nomes resolvidos e total limitado vêm da RPC", () => {
    const p = adaptarPaginaUnificada({
      rows: [
        { id: "1", corretores: [{ id: "c", nome: "Ana" }], lideres: [{ id: "l", nome: "Bia" }] },
      ],
      proximo_cursor: { updated_at: "2026-01-01", id: "1" },
      total_count: 7,
      total_limitado: true,
      total_valor: "10",
    });
    expect(p.proximoCursor).toEqual({ updated_at: "2026-01-01", id: "1" });
    expect(p.rows[0].corretores_nomes).toEqual(["Ana"]);
    expect(p.rows[0].lideres_nomes).toEqual(["Bia"]);
    expect(p.total_limitado).toBe(true);
    expect(adaptarPaginaUnificada({ rows: [], proximo_cursor: null }).proximoCursor).toBeNull();
  });

  it("'mais usadas': guarda só contagem local e ordena por uso", () => {
    registrarUsoImobiliaria(window.localStorage, "org-2");
    registrarUsoImobiliaria(window.localStorage, "org-2");
    registrarUsoImobiliaria(window.localStorage, "org-1");
    const uso = lerUsoImobiliarias(window.localStorage);
    expect(maisUsadas(imobs(5), uso).map((i) => i.id)).toEqual(["org-2", "org-1"]);
    window.localStorage.clear();
  });
});
