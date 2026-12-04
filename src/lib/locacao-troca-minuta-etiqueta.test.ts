// @vitest-environment jsdom
// t_4110c949 — devolução do revisor (1ª rodada, item 2): a minuta gerada antes de uma troca SÓ de modelo
// (Porto → Pottencial, caução dinheiro → imóvel) aparece no histórico do quadro Minuta com a etiqueta
// "gerada com a garantia anterior (…)". Antes da correção a etiqueta só aparecia quando a garantia mudava.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { MinutaArquivos } from "@/components/locacao/LocacaoMinutaArquivos";
import { lerDetalhe, type LocacaoDetalhe } from "@/lib/locacao";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/locacao-db", () => ({
  guardarMinuta: vi.fn(),
  registrarAndamento: vi.fn(),
  resolverAndamento: vi.fn(),
  linkArquivoLocacao: vi.fn(),
}));

afterEach(cleanup);
// jsdom não tem matchMedia (usado pelos componentes visuais).
window.matchMedia = vi.fn().mockImplementation((q: string) => ({
  matches: false,
  media: q,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

// Formato devolvido por locacao_detalhe depois da troca (combinacao_anterior vem do histórico de trocas).
const detalhe = (garantia: string, minutas: Record<string, unknown>[]): LocacaoDetalhe =>
  lerDetalhe({
    id: "loc-1",
    etapa: "minuta",
    situacao: "ativa",
    garantia,
    tipo: "residencial",
    minuta: { estado: "elaborando" },
    minutas,
  });

const tela = (d: LocacaoDetalhe) =>
  render(
    createElement(MinutaArquivos, {
      d,
      contratos: true,
      busy: false,
      recarregar: async () => {},
      aviso: (_t, c) => c,
    }),
  );

const etiquetas = () =>
  screen.queryAllByTestId("locacao-minuta-anterior").map((e) => e.textContent);

describe("etiqueta da minuta anterior no histórico (troca só de modelo)", () => {
  it("Porto → Pottencial: v1 (Porto) com a etiqueta; v2 (depois da troca) sem", () => {
    tela(
      detalhe("seguro_fianca", [
        {
          id: "m2",
          versao: 2,
          origem: "gerada",
          nome_arquivo: "v2.pdf",
          garantia_na_geracao: "seguro_fianca",
        },
        {
          id: "m1",
          versao: 1,
          origem: "gerada",
          nome_arquivo: "v1.pdf",
          garantia_na_geracao: "seguro_fianca",
          combinacao_anterior: "Seguro-fiança (Porto)",
        },
      ]),
    );
    expect(etiquetas()).toEqual(["gerada com a garantia anterior (Seguro-fiança (Porto))"]);
    const v1 = screen.getByText(/v1\.pdf/).closest("li");
    expect(v1?.textContent).toContain("gerada com a garantia anterior (Seguro-fiança (Porto))");
  });
  it("caução dinheiro → imóvel: v1 com a etiqueta", () => {
    tela(
      detalhe("caucao", [
        {
          id: "m1",
          versao: 1,
          origem: "anexo",
          nome_arquivo: "v1.pdf",
          garantia_na_geracao: "caucao",
          combinacao_anterior: "Caução (dinheiro)",
        },
      ]),
    );
    expect(etiquetas()).toEqual(["gerada com a garantia anterior (Caução (dinheiro))"]);
  });
  it("sem troca: nenhuma etiqueta", () => {
    tela(
      detalhe("seguro_fianca", [
        {
          id: "m1",
          versao: 1,
          origem: "gerada",
          nome_arquivo: "v1.pdf",
          garantia_na_geracao: "seguro_fianca",
        },
      ]),
    );
    expect(etiquetas()).toEqual([]);
  });
});
