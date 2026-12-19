// @vitest-environment jsdom
// t_23222cf1 — anexo antigo "Certidão de casamento do fiador (se casado)" aparece sob o item novo
// "Comprovante de estado civil do fiador" na Documentação e na Conferência. Componentes REAIS; só a rede é simulada.
// Dados 100% fictícios. TOTAL = 3 (conferido no afterAll).
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/locacao-db", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  const stub: Record<string, unknown> = {};
  for (const k of Object.keys(real)) stub[k] = vi.fn(async () => undefined);
  return stub;
});
vi.mock("./LocacaoLinks", () => ({ LocacaoLinks: () => null }));
vi.mock("./LocacaoMoradores", () => ({ LocacaoMoradores: () => null }));
vi.mock("./LocacaoArquivoAcoes", () => ({ LocacaoArquivoAcoes: () => null }));
vi.mock("@/lib/locacao-avisos.functions", () => ({ enviarAvisosLocacao: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { LocacaoDocumentacao } from "./LocacaoDocumentacao";
import { DecisaoGestora } from "./LocacaoDetalhe";
import { lerContexto, lerDetalhe } from "@/lib/locacao";
import { CERTIDAO_FIADOR_ANTIGA, COMPROVANTE_EC } from "@/lib/locacao-comprovante-ec";

const ctx = lerContexto({ usuario_id: "u1", papeis: [], admin: true, gerencia: true, config: {} });
const NOVO = COMPROVANTE_EC.fiador;

function detalhe(etapa: string) {
  return lerDetalhe({
    id: "loc-1",
    garantia: "fiador",
    etapa,
    ficha: { cep: "18035-120", locatario_pessoa: "pf", fiador_pessoa: "pf" },
    candidato: { nome: "Fulana de Teste" },
    checklist: [NOVO],
    faltando: [],
    partes: [
      {
        parte: "fiador",
        grupo: "fiador",
        rotulo: "Fiador",
        itens: [{ item: NOVO, obrigatorio: true, entregue: true, dispensado: null }],
      },
    ],
    documentos: [{ id: "d1", item: CERTIDAO_FIADOR_ANTIGA, nome_arquivo: "certidao-antiga.pdf" }],
  });
}
const rodar = async (fn: () => Promise<unknown>) => {
  await fn();
};

let feitos = 0;
beforeEach(() => {
  feitos += 1;
});
afterEach(cleanup);
afterAll(() => expect(feitos).toBe(3));

describe("anexo antigo da certidão do fiador sob o item novo", () => {
  it("Documentação: 📄 no item novo e a ajuda aparece", () => {
    render(
      <LocacaoDocumentacao
        d={detalhe("documentacao")}
        ctx={ctx}
        busy={false}
        rodar={rodar}
        recarregar={async () => {}}
        editavel
        aviso={() => null}
      />,
    );
    const linha = screen
      .getAllByTestId("locacao-doc-item")
      .find((el) => el.textContent?.includes(NOVO)) as HTMLElement;
    expect(linha.textContent).toContain("📄");
    expect(within(linha).getByTestId("locacao-doc-ajuda-comprovante-ec").textContent).toContain(
      "Solteiro: certidão de nascimento",
    );
  });

  it("Conferência (setor de contratos): mostra 📄 e o nome do arquivo antigo", () => {
    render(<DecisaoGestora d={detalhe("conferencia")} ctx={ctx} busy={false} rodar={rodar} />);
    const anexo = screen.getByTestId("locacao-gestora-anexo");
    expect(anexo.textContent).toContain("certidao-antiga.pdf");
    expect(document.body.textContent).toContain("📄");
    expect(document.body.textContent).not.toContain("❌ " + NOVO);
  });

  it("controle: sem nenhum anexo o item segue ❌", () => {
    const d = lerDetalhe({
      id: "loc-1",
      garantia: "fiador",
      etapa: "conferencia",
      ficha: { locatario_pessoa: "pf", fiador_pessoa: "pf" },
      candidato: { nome: "Fulana de Teste" },
      checklist: [NOVO],
      faltando: [NOVO],
      partes: [],
      documentos: [],
    });
    render(<DecisaoGestora d={d} ctx={ctx} busy={false} rodar={rodar} />);
    expect(screen.queryByTestId("locacao-gestora-anexo")).toBeNull();
    expect(document.body.textContent).toContain("❌");
  });
});
