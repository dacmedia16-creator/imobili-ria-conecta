// @vitest-environment jsdom
// t_2fd50925 — FichaAbertura REAL (renda na caução e matrícula do fiador): 1, 2 e 3 arquivos, limite, remover e o botão volta.
// Só as funções de locacao-db (rede) e os widgets laterais são simulados; o componente, o AnexoMultiplo e o botão de remover são os reais.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  anexarDocumento: vi.fn(async () => undefined),
  removerDocumento: vi.fn(async () => undefined),
  salvarPreAnalise: vi.fn(async () => undefined),
  abrirDocumento: vi.fn(async () => undefined),
  corretoresLocacao: vi.fn(async () => []),
  definirImovelTipo: vi.fn(async () => undefined),
  enviarPreAnalise: vi.fn(async () => undefined),
}));
vi.mock("@/lib/locacao-db", () => db);
vi.mock("./LocacaoArquivoAcoes", () => ({ LocacaoArquivoAcoes: () => null }));
vi.mock("@/components/locacao/LocacaoPreLinks", () => ({
  LocacaoPreLinks: () => null,
  preLinksProntos: () => true,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { FichaAbertura } from "./LocacaoFicha";
import { lerContexto, lerDetalhe } from "@/lib/locacao";

const ITEM_RENDA = "Comprovante de renda do locatário";
const ITEM_MAT = "Matrícula do imóvel do fiador";
const ctx = lerContexto({
  usuario_id: "u1",
  papeis: [],
  admin: false,
  gerencia: false,
  config: {
    documentos: { locatario: [ITEM_RENDA], fiador: ["Documento pessoal do fiador", ITEM_MAT] },
  },
});
type Doc = { id: string; item: string; nome_arquivo: string };
const doc = (item: string, n: number): Doc => ({
  id: `doc-${item.slice(0, 3)}-${n}`,
  item,
  nome_arquivo: `arquivo-${n}.pdf`,
});

function detalhe(garantia: "caucao" | "fiador", docs: Doc[]) {
  return lerDetalhe({
    id: "loc-1",
    garantia,
    etapa: "pre_analise",
    pre_renda_tipo: "holerites",
    pre_renda_dispensada: false,
    ficha: {
      cep: "18035-120",
      locatario_pessoa: "pf",
      fiador_pessoa: "pf",
      fiador: { matricula: "123" },
    },
    candidato: {},
    documentos: docs,
  });
}

// Mantém a lista de documentos como o servidor faria: remover tira da lista e a ficha renderiza de novo.
function Pagina({ garantia, iniciais }: { garantia: "caucao" | "fiador"; iniciais: Doc[] }) {
  const [docs, setDocs] = useState(iniciais);
  db.removerDocumento.mockImplementation(async (id: string) => {
    setDocs((x) => x.filter((y) => y.id !== id));
  });
  return (
    <FichaAbertura
      d={detalhe(garantia, docs)}
      ctx={ctx}
      busy={false}
      rodar={async (fn) => {
        await fn();
      }}
      editavel
      aConfirmar={null}
      aviso={null}
    />
  );
}
const docsDe = (item: string, n: number) => Array.from({ length: n }, (_, i) => doc(item, i + 1));
const CAMPOS = [
  {
    nome: "renda",
    garantia: "caucao" as const,
    item: ITEM_RENDA,
    testid: "ficha-renda",
    remover: /Remover arquivo do comprovante de renda/,
  },
  {
    nome: "matrícula",
    garantia: "fiador" as const,
    item: ITEM_MAT,
    testid: "ficha-matricula",
    remover: /Remover matrícula/,
  },
];

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe.each(CAMPOS)("FichaAbertura real — $nome", ({ garantia, item, testid, remover }) => {
  const botao = () => screen.queryByTestId(`${testid}-botao`);
  it("0 arquivos: botão grande 'Anexar PDF ou imagem'; o input nativo fica escondido", () => {
    render(<Pagina garantia={garantia} iniciais={[]} />);
    expect(botao()?.textContent).toBe("Anexar PDF ou imagem");
    expect(botao()?.className).toContain("h-11");
    expect(botao()?.className).toContain("w-full");
    expect(screen.getByTestId(`${testid}-input`).className).toContain("sr-only");
  });
  it.each([1, 2])("%i arquivo(s): lista + '+ Incluir outro arquivo'", (n) => {
    render(<Pagina garantia={garantia} iniciais={docsDe(item, n)} />);
    expect(screen.getAllByRole("button", { name: remover })).toHaveLength(n);
    expect(botao()?.textContent).toBe("+ Incluir outro arquivo");
    expect(screen.queryByTestId(`${testid}-limite`)).toBeNull();
  });
  it("3 arquivos: o botão some e aparece 'Limite de 3 arquivos atingido.'", () => {
    render(<Pagina garantia={garantia} iniciais={docsDe(item, 3)} />);
    expect(botao()).toBeNull();
    expect(screen.getByTestId(`${testid}-limite`).textContent).toBe(
      "Limite de 3 arquivos atingido.",
    );
  });
  it("remover pelo botão real chama removerDocumento e o botão volta", async () => {
    render(<Pagina garantia={garantia} iniciais={docsDe(item, 3)} />);
    fireEvent.click(screen.getAllByRole("button", { name: remover })[1]);
    await waitFor(() => expect(botao()).not.toBeNull());
    expect(db.removerDocumento).toHaveBeenCalledWith("doc-" + item.slice(0, 3) + "-2", "loc-1");
    expect(botao()?.textContent).toBe("+ Incluir outro arquivo");
    expect(screen.queryByTestId(`${testid}-limite`)).toBeNull();
    expect(screen.getAllByRole("button", { name: remover })).toHaveLength(2);
  });
  it("escolher um arquivo chama anexarDocumento no item certo", async () => {
    render(<Pagina garantia={garantia} iniciais={docsDe(item, 1)} />);
    const f = new File(["x"], "novo.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId(`${testid}-input`), { target: { files: [f] } });
    await waitFor(() => expect(db.anexarDocumento).toHaveBeenCalledWith("loc-1", item, f));
  });
  it("só os arquivos do próprio item entram na contagem", () => {
    const outro = garantia === "caucao" ? "Outro documento" : "Documento pessoal do fiador";
    render(<Pagina garantia={garantia} iniciais={[...docsDe(item, 2), ...docsDe(outro, 3)]} />);
    expect(botao()?.textContent).toBe("+ Incluir outro arquivo");
    const secao = screen.getByTestId(`${testid}-botao`).closest("div")!.parentElement!;
    expect(within(secao).getAllByRole("button", { name: remover })).toHaveLength(2);
  });
});
