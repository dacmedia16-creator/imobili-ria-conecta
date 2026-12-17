// Upload de documentos da esteira de vendas (t_466f3a28). Dados fictícios; heic2any mockado (jsdom não decodifica).
import { beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: (b: string) => ({ upload: (...a: unknown[]) => upload(b, ...a) }) },
  },
}));
vi.mock("@/lib/storage-org", () => ({
  storageOrganizationPath: async (rel: string) => `org-ficticia/${rel}`,
}));
const heic = vi.fn();
vi.mock("heic2any", () => ({ default: (...a: unknown[]) => heic(...a) }));

import { ACCEPT_DOCUMENTO_VENDA, enviarArquivoVenda } from "./vendas-documento-upload";

const MB = 1024 * 1024;
const fake = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });
const DIR = "venda-1/comprador/rg";

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
  heic.mockReset().mockResolvedValue(new Blob([new Uint8Array(500)], { type: "image/jpeg" }));
});

describe("upload da esteira de vendas", () => {
  it("(falhava antes) HEIC com type vazio sobe convertido: .jpg e image/jpeg", async () => {
    const r = await enviarArquivoVenda(DIR, fake("IMG_1.HEIC", ""));
    expect(r.path).toMatch(/^org-ficticia\/venda-1\/comprador\/rg\/.+\.jpg$/);
    expect(r.fileName).toBe("IMG_1.jpg");
    const [bucket, path, file, opts] = upload.mock.calls[0];
    expect(bucket).toBe("sale-documents");
    expect(path).toBe(r.path);
    expect((file as File).type).toBe("image/jpeg");
    expect(opts).toMatchObject({ contentType: "image/jpeg", upsert: false });
  });
  it("HEIF e webp aceitos; PDF e PNG seguem iguais", async () => {
    expect((await enviarArquivoVenda(DIR, fake("a.heif", "image/heif"))).path).toMatch(/\.jpg$/);
    expect((await enviarArquivoVenda(DIR, fake("a.webp", "image/webp"))).path).toMatch(/\.webp$/);
    expect((await enviarArquivoVenda(DIR, fake("a.png", "image/png"))).path).toMatch(/\.png$/);
    const p = await enviarArquivoVenda(DIR, fake("a.pdf", "application/pdf"));
    expect(p.path).toMatch(/\.pdf$/);
    expect(upload.mock.calls[3][3]).toMatchObject({ contentType: "application/pdf" });
  });
  it("formato não aceito: mensagem clara e nada sobe", async () => {
    await expect(enviarArquivoVenda(DIR, fake("a.docx", "application/msword"))).rejects.toThrow(
      "Formato não aceito — envie PDF ou foto (JPG/PNG)",
    );
    await expect(enviarArquivoVenda(DIR, fake("a.zip", ""))).rejects.toThrow("Formato não aceito");
    expect(upload).not.toHaveBeenCalled();
  });
  it("PDF acima de 16 MB: mensagem de tamanho e nada sobe", async () => {
    await expect(
      enviarArquivoVenda(DIR, fake("a.pdf", "application/pdf", 16 * MB + 1)),
    ).rejects.toThrow("Arquivo grande demais (máx. 16 MB)");
    expect(upload).not.toHaveBeenCalled();
  });
  it("erro do storage sobe como está (a tela traduz e mostra toast)", async () => {
    upload.mockResolvedValue({ error: { message: "boom", statusCode: "500" } });
    await expect(enviarArquivoVenda(DIR, fake("a.png", "image/png"))).rejects.toMatchObject({
      message: "boom",
    });
  });
  it("accept alinhado com a captação", () => {
    expect(ACCEPT_DOCUMENTO_VENDA).toBe(".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif");
  });
});
