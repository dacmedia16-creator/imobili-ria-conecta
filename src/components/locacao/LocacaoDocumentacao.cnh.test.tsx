// @vitest-environment jsdom
// t_cf31351f — CNH anexada dispensa CPF/RG; RG + CPF dispensam a CNH. Componente REAL; só a rede é simulada.
// Dados 100% fictícios. TOTAL = 6 (conferido no afterAll).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  anexarDocumento: vi.fn(async () => undefined),
  abrirDocumento: vi.fn(async () => undefined),
  enviarDocumentacao: vi.fn(async () => undefined),
  lerDocumentoIa: vi.fn(async () => ({ status: "ok", preenchidos: 0 })),
  removerDocumento: vi.fn(async () => undefined),
  marcarDocumentoCnh: vi.fn(async () => undefined),
  salvarContrato: vi.fn(async () => undefined),
  lerDadosBancarios: vi.fn(),
  salvarDadosBancarios: vi.fn(),
}));
vi.mock("@/lib/locacao-db", () => db);
vi.mock("./LocacaoLinks", () => ({ LocacaoLinks: () => null }));
vi.mock("./LocacaoMoradores", () => ({ LocacaoMoradores: () => null }));
vi.mock("./LocacaoArquivoAcoes", () => ({ LocacaoArquivoAcoes: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { LocacaoDocumentacao } from "./LocacaoDocumentacao";
import { lerContexto, lerDetalhe } from "@/lib/locacao";

const RC = "RG/CNH do locatário";
const CP = "CPF do locatário";
const CN = "CNH do locatário";
const ctx = lerContexto({
  usuario_id: "u1",
  papeis: [],
  admin: false,
  gerencia: false,
  config: {},
});

type Doc = {
  id: string;
  item: string;
  nome_arquivo: string;
  e_cnh?: boolean;
  e_cnh_origem?: string;
};
function montar(
  docs: Doc[],
  itens: { item: string; entregue: boolean; dispensado?: string | null }[],
) {
  const d = lerDetalhe({
    id: "loc-1",
    garantia: "seguro_fianca",
    etapa: "documentacao",
    ficha: { cep: "18035-120", locatario_pessoa: "pf" },
    candidato: {},
    checklist: itens.map((i) => i.item),
    faltando: [],
    partes: [
      {
        parte: "locatario",
        grupo: "locatario",
        rotulo: "Locatário",
        itens: itens.map((i) => ({ obrigatorio: true, dispensado: null, ...i })),
      },
    ],
    documentos: docs,
  });
  return render(
    <LocacaoDocumentacao
      d={d}
      ctx={ctx}
      busy={false}
      rodar={async (fn) => {
        await fn();
      }}
      recarregar={async () => {}}
      editavel
      aviso={() => null}
    />,
  );
}
const linha = (item: string) =>
  screen
    .getAllByTestId("locacao-doc-item")
    .find((el) => el.textContent?.includes(item)) as HTMLElement;

let feitos = 0;
beforeEach(() => {
  vi.clearAllMocks();
  feitos += 1;
});
afterEach(cleanup);
afterAll(() => expect(feitos).toBe(6));

describe("LocacaoDocumentacao real — CNH dispensa CPF/RG", () => {
  it("CNH anexada: o CPF mostra 'dispensado: CNH já anexada', ✅ e ainda aceita anexo", () => {
    montar(
      [{ id: "d1", item: RC, nome_arquivo: "cnh.pdf", e_cnh: true, e_cnh_origem: "ia" }],
      [
        { item: RC, entregue: true },
        { item: CP, entregue: false, dispensado: "cnh" },
      ],
    );
    const l = linha(CP);
    expect(l.textContent).toContain("dispensado: CNH já anexada");
    expect(l.textContent).toContain("✅");
    expect(within(l).getByText(/anexar/i)).toBeTruthy();
  });

  it("RG anexado (não CNH): o CPF segue cobrado, sem texto de dispensa", () => {
    montar(
      [{ id: "d1", item: RC, nome_arquivo: "rg.pdf" }],
      [
        { item: RC, entregue: true },
        { item: CP, entregue: false },
      ],
    );
    expect(linha(CP).textContent).not.toContain("dispensado");
    expect(linha(CP).textContent).toContain("⬜");
  });

  it("RG + CPF anexados: a CNH separada mostra 'dispensado: RG e CPF já anexados'", () => {
    montar(
      [
        { id: "d1", item: "RG do locatário", nome_arquivo: "rg.pdf" },
        { id: "d2", item: CP, nome_arquivo: "cpf.pdf" },
      ],
      [
        { item: "RG do locatário", entregue: true },
        { item: CP, entregue: true },
        { item: CN, entregue: false, dispensado: "rg_cpf" },
      ],
    );
    expect(linha(CN).textContent).toContain("dispensado: RG e CPF já anexados");
  });

  it("controle 'é CNH': aparece só no RG/CNH e chama a RPC com a marca nova", async () => {
    montar(
      [{ id: "d1", item: RC, nome_arquivo: "rg.pdf" }],
      [
        { item: RC, entregue: true },
        { item: CP, entregue: false },
      ],
    );
    expect(within(linha(CP)).queryByLabelText(/É CNH/)).toBeNull();
    fireEvent.click(within(linha(RC)).getByLabelText("É CNH: rg.pdf"));
    await waitFor(() => expect(db.marcarDocumentoCnh).toHaveBeenCalledWith("d1", true, "loc-1"));
  });

  it("controle 'é CNH' marcado pode ser desmarcado (volta a cobrar o CPF no banco)", async () => {
    montar(
      [{ id: "d1", item: RC, nome_arquivo: "cnh.pdf", e_cnh: true, e_cnh_origem: "manual" }],
      [
        { item: RC, entregue: true },
        { item: CP, entregue: false, dispensado: "cnh" },
      ],
    );
    const caixa = within(linha(RC)).getByLabelText("É CNH: cnh.pdf") as HTMLInputElement;
    expect(caixa.checked).toBe(true);
    fireEvent.click(caixa);
    await waitFor(() => expect(db.marcarDocumentoCnh).toHaveBeenCalledWith("d1", false, "loc-1"));
  });

  it("item com anexo próprio não mostra 'dispensado' (o anexo vale)", () => {
    montar(
      [
        { id: "d1", item: RC, nome_arquivo: "cnh.pdf", e_cnh: true },
        { id: "d2", item: CP, nome_arquivo: "cpf.pdf" },
      ],
      [
        { item: RC, entregue: true },
        { item: CP, entregue: true, dispensado: "cnh" },
      ],
    );
    expect(linha(CP).textContent).not.toContain("dispensado");
    expect(linha(CP).textContent).toContain("📄");
  });
});
