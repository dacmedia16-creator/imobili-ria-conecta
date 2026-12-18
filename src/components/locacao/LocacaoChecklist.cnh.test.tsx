// @vitest-environment jsdom
// t_cf31351f — cartão "Documentos por parte": item dispensado não conta como faltando. Componente REAL + lerDetalhe.
// Dados 100% fictícios. TOTAL = 3 (conferido no afterAll).
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChecklistPartes } from "./LocacaoChecklist";
import { lerDetalhe } from "@/lib/locacao";

type It = { item: string; entregue: boolean; dispensado?: string | null; obrigatorio?: boolean };
function montar(itens: It[]) {
  const d = lerDetalhe({
    id: "loc-1",
    garantia: "seguro_fianca",
    etapa: "documentacao",
    ficha: {},
    candidato: {},
    checklist: itens.map((i) => i.item),
    faltando: itens.filter((i) => !i.entregue && !i.dispensado).map((i) => i.item),
    partes: [
      {
        parte: "locatario",
        grupo: "locatario",
        rotulo: "Locatário",
        itens: itens.map((i) => ({ obrigatorio: true, dispensado: null, ...i })),
      },
    ],
    documentos: [],
  });
  return render(<ChecklistPartes d={d} />);
}
const li = (item: string) =>
  screen.getAllByRole("listitem").find((el) => el.textContent?.includes(item)) as HTMLElement;

let feitos = 0;
beforeEach(() => {
  feitos += 1;
});
afterEach(cleanup);
afterAll(() => expect(feitos).toBe(3));

describe("ChecklistPartes real — dispensado não conta como falta", () => {
  it("(a) CPF dispensado por CNH: parte 'ok', sem 'falta 1', texto de dispensa e ícone de ok", () => {
    montar([
      { item: "RG/CNH do locatário", entregue: true },
      { item: "CPF do locatário", entregue: false, dispensado: "cnh" },
    ]);
    const card = screen.getByTestId("locacao-checklist-partes");
    expect(within(card).getByText("ok")).toBeTruthy();
    expect(within(card).queryByText("falta 1")).toBeNull();
    const l = li("CPF do locatário");
    expect(l.textContent).toContain("dispensado: CNH já anexada");
    expect(within(l).queryByLabelText("falta")).toBeNull();
    expect(within(l).getByLabelText("dispensado")).toBeTruthy();
  });

  it("(b) CNH separada dispensada por RG+CPF", () => {
    montar([
      { item: "RG do locatário", entregue: true },
      { item: "CPF do locatário", entregue: true },
      { item: "CNH do locatário", entregue: false, dispensado: "rg_cpf" },
    ]);
    const l = li("CNH do locatário");
    expect(l.textContent).toContain("dispensado: RG e CPF já anexados");
    expect(within(l).queryByLabelText("falta")).toBeNull();
    expect(screen.getByText("ok")).toBeTruthy();
  });

  it("(c) controle sem dispensa: continua 'falta 1'", () => {
    montar([
      { item: "RG/CNH do locatário", entregue: true },
      { item: "CPF do locatário", entregue: false },
    ]);
    expect(screen.getByText("falta 1")).toBeTruthy();
    expect(within(li("CPF do locatário")).getByLabelText("falta")).toBeTruthy();
  });
});
