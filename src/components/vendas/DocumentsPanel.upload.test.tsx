// @vitest-environment jsdom
// Esteira de vendas (t_466f3a28): o painel REAL de documentos aceita foto de iPhone (HEIC) e avisa por toast.
// Dados fictícios; só rede/storage/IA mockados. heic2any mockado (jsdom não decodifica imagem).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const upload = vi.fn();
const rpc = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    error: (m: string) => toastError(m),
    success: (m: string) => toastSuccess(m),
    warning: vi.fn(),
  },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ insert: async () => ({ error: null }) }),
    storage: { from: () => ({ upload: (...a: unknown[]) => upload(...a) }) },
  },
}));
vi.mock("@/lib/storage-org", () => ({
  storageOrganizationPath: async (rel: string) => `org-ficticia/${rel}`,
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("@/lib/documents.functions", () => ({
  extractDocument: vi.fn(),
  applySaleExtractions: vi.fn(),
}));
vi.mock("@/lib/sale-participantes", () => ({ buscarResponsaveisDaVenda: async () => [] }));
vi.mock("@/components/documentos/VisualizadorDocumento", () => ({
  VisualizadorDocumento: () => null,
}));
const heic = vi.fn();
vi.mock("heic2any", () => ({ default: (...a: unknown[]) => heic(...a) }));

import { DocumentsPanel } from "./DocumentsPanel";

const fake = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });

function montar(extra: Record<string, unknown> = {}) {
  return render(
    <DocumentsPanel
      saleId="venda-1"
      saleStatus={"documentacao" as never}
      docs={[]}
      parties={{}}
      editable
      canModerate={false}
      canUseAi={false}
      canManageContratos={false}
      canUploadCertidoes
      canManageCertidaoDrafts
      canDownloadAll={false}
      onChange={() => {}}
      activeParte={"comprador_1" as never}
      {...(extra as object)}
    />,
  );
}
const inputsArquivo = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLInputElement>('input[type="file"]'));

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
  rpc.mockReset().mockResolvedValue({ data: "id-1", error: null });
  toastError.mockReset();
  toastSuccess.mockReset();
  heic.mockReset().mockResolvedValue(new Blob([new Uint8Array(500)], { type: "image/jpeg" }));
});
afterEach(cleanup);

describe("DocumentsPanel › upload da esteira de vendas", () => {
  it("(falhava antes) inputs aceitam .heic/.heif/.webp", () => {
    const { container } = montar();
    const inputs = inputsArquivo(container);
    expect(inputs.length).toBeGreaterThan(0);
    for (const i of inputs) expect(i.accept).toBe(".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif");
  });

  it("(falhava antes) foto HEIC sem type sobe convertida: .jpg, image/jpeg e nome no banco", async () => {
    const { container } = montar();
    fireEvent.change(inputsArquivo(container)[0], {
      target: { files: [fake("IMG_0007.HEIC", "")] },
    });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("insert_sale_document", expect.anything()),
    );
    const [path, file, opts] = upload.mock.calls[0];
    expect(path).toMatch(/\.jpg$/);
    expect((file as File).type).toBe("image/jpeg");
    expect(opts).toMatchObject({ contentType: "image/jpeg" });
    const args = rpc.mock.calls.find((c) => c[0] === "insert_sale_document")![1];
    expect(args._file_name).toBe("IMG_0007.jpg");
    expect(args._storage_path).toBe(path);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("formato inválido: toast com a mensagem clara e nada sobe nem grava", async () => {
    const { container } = montar();
    fireEvent.change(inputsArquivo(container)[0], {
      target: { files: [fake("planilha.xlsx", "application/vnd.ms-excel")] },
    });
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Formato não aceito — envie PDF ou foto (JPG/PNG)"),
    );
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith("insert_sale_document", expect.anything());
  });

  it("PDF grande demais: toast com o limite", async () => {
    const { container } = montar();
    fireEvent.change(inputsArquivo(container)[0], {
      target: { files: [fake("a.pdf", "application/pdf", 16 * 1024 * 1024 + 1)] },
    });
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Arquivo grande demais (máx. 16 MB)"),
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it("certidão do jurídico (2º caminho de upload) também converte HEIC e avisa erro", async () => {
    const { container } = montar({ activeParte: "juridico" });
    const inputs = inputsArquivo(container);
    expect(inputs.length).toBeGreaterThan(0);
    fireEvent.change(inputs[inputs.length - 1], { target: { files: [fake("cert.heic", "")] } });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("insert_sale_document", expect.anything()),
    );
    expect(upload.mock.calls[0][0]).toMatch(/juridico\/certidao_juridico\/.+\.jpg$/);
    const args = rpc.mock.calls.find((c) => c[0] === "insert_sale_document")![1];
    expect(args._file_name).toBe("cert.jpg");

    upload.mockClear();
    // após o sucesso a linha da certidão é recriada: buscar o input de novo
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Certidão enviada"));
    const novos = inputsArquivo(container);
    fireEvent.change(novos[novos.length - 1], { target: { files: [fake("x.exe", "")] } });
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Formato não aceito — envie PDF ou foto (JPG/PNG)"),
    );
    expect(upload).not.toHaveBeenCalled();
  });
});
