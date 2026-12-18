// @vitest-environment jsdom
// t_d4dc2208 — LocacaoDocumentacao REAL com o item "Formulário do proprietário (dados bancários p/ repasse)".
// Só a camada de rede (locacao-db) e os widgets laterais são simulados; a lista, o formulário e o botão "anexar" são reais.
// Dados 100% fictícios. TOTAL = 3 (conferido no afterAll).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  anexarDocumento: vi.fn(async () => undefined),
  abrirDocumento: vi.fn(async () => undefined),
  enviarDocumentacao: vi.fn(async () => undefined),
  lerDocumentoIa: vi.fn(async () => ({ status: "ok", preenchidos: 0 })),
  removerDocumento: vi.fn(async () => undefined),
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

const ITEM = "Formulário do proprietário (dados bancários p/ repasse)";
const OUTRO = "Matrícula do imóvel";
const ctx = lerContexto({
  usuario_id: "u1",
  papeis: [],
  admin: false,
  gerencia: false,
  config: {},
});

function detalhe(docs: { id: string; item: string; nome_arquivo: string }[], entregue: boolean) {
  return lerDetalhe({
    id: "loc-1",
    garantia: "caucao",
    etapa: "documentacao",
    ficha: { cep: "18035-120", locatario_pessoa: "pf" },
    candidato: {},
    checklist: [ITEM, OUTRO],
    faltando: [],
    partes: [
      {
        parte: "proprietario",
        grupo: "proprietario",
        rotulo: "Proprietário",
        itens: [
          { item: ITEM, obrigatorio: true, entregue },
          { item: OUTRO, obrigatorio: true, entregue: false },
        ],
      },
    ],
    documentos: docs,
  });
}

function montar(docs: { id: string; item: string; nome_arquivo: string }[], entregue = false) {
  return render(
    <LocacaoDocumentacao
      d={detalhe(docs, entregue)}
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
afterAll(() => expect(feitos).toBe(3));

describe("LocacaoDocumentacao real — item de dados bancários", () => {
  it("sem arquivo: o item não tem 'anexar' (mostra o formulário); o outro item do proprietário tem", async () => {
    db.lerDadosBancarios.mockResolvedValue(null);
    montar([]);
    await screen.findByTestId("locacao-dados-bancarios-form");
    expect(within(linha(ITEM)).queryByText(/anexar/i)).toBeNull();
    expect(within(linha(ITEM)).getByTestId("locacao-dados-bancarios-form")).toBeTruthy();
    expect(within(linha(OUTRO)).getByText(/anexar/i)).toBeTruthy();
    expect(linha(ITEM).textContent).toContain("⬜");
  });

  it("arquivo antigo do item: o nome do arquivo continua listado, com 'Preencher os dados' ao lado", async () => {
    db.lerDadosBancarios.mockResolvedValue(null);
    montar([{ id: "d1", item: ITEM, nome_arquivo: "formulario-antigo.pdf" }], true);
    const l = linha(ITEM);
    await within(l).findByRole("button", { name: "Preencher os dados" });
    expect(within(l).getByText(/formulario-antigo\.pdf/)).toBeTruthy();
    expect(within(l).queryByText(/anexar/i)).toBeNull();
    expect(l.textContent).toContain("📄");
    expect(screen.queryByTestId("locacao-dados-bancarios-form")).toBeNull();
  });

  it("salvar pelo formulário real: o ícone do item passa a 📄 e aparece o resumo", async () => {
    db.lerDadosBancarios.mockResolvedValue(null);
    db.salvarDadosBancarios.mockResolvedValue({ ok: true });
    montar([]);
    await screen.findByTestId("locacao-dados-bancarios-form");
    fireEvent.change(screen.getByLabelText("Titular da conta"), {
      target: { value: "Titular Fictício" },
    });
    fireEvent.change(screen.getByLabelText("CPF/CNPJ do titular"), {
      target: { value: "123.456.789-09" },
    });
    fireEvent.change(screen.getByLabelText("Banco"), { target: { value: "341 - Itaú" } });
    fireEvent.change(screen.getByLabelText("Agência"), { target: { value: "1234" } });
    fireEvent.change(screen.getByLabelText("Conta com dígito"), { target: { value: "56789-0" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar dados bancários" }));
    await waitFor(() => expect(db.salvarDadosBancarios).toHaveBeenCalledTimes(1));
    await within(linha(ITEM)).findByTestId("locacao-dados-bancarios-resumo");
    await waitFor(() => expect(linha(ITEM).textContent).toContain("📄"));
    expect(within(linha(ITEM)).queryByText(/anexar/i)).toBeNull();
  });
});
