// @vitest-environment jsdom
// t_1700b91e — comprovante do depósito e termo da caução no Pós-assinatura (componente REAL; só a rede é simulada).
// Dados fictícios. TOTAL = 6 (conferido no afterAll).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  anexarDocumento: vi.fn(async () => "doc-novo"),
  abrirDocumento: vi.fn(async () => undefined),
  removerDocumento: vi.fn(async () => undefined),
}));
vi.mock("@/lib/locacao-db", () => db);

import { LocacaoCaucaoPos } from "./LocacaoCaucaoPos";
import { ITENS_CAUCAO_POS, lerDetalhe } from "@/lib/locacao";

const C1 = "Comprovante do depósito da caução";
const C2 = "Termo de caução assinado pelo locatário";
let total = 0;
const rodar = async (fn: () => Promise<unknown>) => {
  await fn();
};
const det = (garantia: string, docs: { id: string; item: string; nome_arquivo: string }[] = []) =>
  lerDetalhe({
    id: "loc-1",
    garantia,
    etapa: "pos_assinatura",
    ficha: {},
    candidato: {},
    documentos: docs,
  });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
afterAll(() => expect(total).toBe(6));

describe("LocacaoCaucaoPos", () => {
  it("a lista fixa tem os 2 itens", () => {
    total++;
    expect([...ITENS_CAUCAO_POS]).toEqual([C1, C2]);
  });
  it("garantia caução: mostra os 2 itens e anexa o comprovante", () => {
    total++;
    render(<LocacaoCaucaoPos d={det("caucao")} busy={false} rodar={rodar} editavel />);
    expect(screen.getAllByTestId("locacao-caucao-pos-item")).toHaveLength(2);
    const arq = new File(["x"], "comp.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText(`Anexar ${C1}`), { target: { files: [arq] } });
    expect(db.anexarDocumento).toHaveBeenCalledWith("loc-1", C1, arq);
  });
  it("garantia que não é caução: não mostra nada", () => {
    total++;
    const { container } = render(
      <LocacaoCaucaoPos d={det("fiador")} busy={false} rodar={rodar} editavel />,
    );
    expect(container.innerHTML).toBe("");
  });
  it("documento já anexado aparece e pode ser removido", () => {
    total++;
    render(
      <LocacaoCaucaoPos
        d={det("caucao", [{ id: "d1", item: C2, nome_arquivo: "termo.pdf" }])}
        busy={false}
        rodar={rodar}
        editavel
      />,
    );
    expect(screen.getByText("termo.pdf")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Remover termo.pdf"));
    expect(db.removerDocumento).toHaveBeenCalledWith("d1", "loc-1");
  });
  it("sem permissão de editar: lista, mas não anexa nem remove", () => {
    total++;
    render(
      <LocacaoCaucaoPos
        d={det("caucao", [{ id: "d1", item: C1, nome_arquivo: "comp.pdf" }])}
        busy={false}
        rodar={rodar}
        editavel={false}
      />,
    );
    expect(screen.getByText("comp.pdf")).toBeTruthy();
    expect(screen.queryByLabelText(`Anexar ${C1}`)).toBeNull();
    expect(screen.queryByLabelText("Remover comp.pdf")).toBeNull();
  });
  it("a Documentação não cobra os 2 itens no fallback da lista da caução", async () => {
    total++;
    const { itensDaGarantiaNaDocumentacao } = await import("@/lib/locacao");
    expect(itensDaGarantiaNaDocumentacao("caucao", { caucao: [C1, C2, "Outro item"] })).toEqual([
      "Outro item",
    ]);
    expect(itensDaGarantiaNaDocumentacao("fiador", { fiador: ["RG do fiador"] })).toEqual([
      "RG do fiador",
    ]);
  });
});
