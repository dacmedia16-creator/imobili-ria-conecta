// Upload de documentos da captação (t_b22c3c45): foto de iPhone (HEIC, type vazio) e imagem grande passam; erros claros.
// Dados fictícios. O helper de conversão/redução é mockado aqui (o jsdom não decodifica imagem).
import { beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.fn();
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    storage: { from: () => ({ upload: (...a: unknown[]) => upload(...a) }) },
  },
}));
vi.mock("./storage-org", () => ({
  storageOrganizationPath: async (rel: string) => `org-ficticia/${rel}`,
}));
const heic = vi.fn();
vi.mock("heic2any", () => ({ default: (...a: unknown[]) => heic(...a) }));

import {
  uploadCaptureDocument,
  uploadOutroDocumento,
  anexarAssinadoPapel,
} from "./exclusive-captures-db";

const CAP = "11111111-1111-4111-8111-111111111111";
const MB = 1024 * 1024;
const fake = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
  rpc.mockReset().mockResolvedValue({ error: null });
  heic.mockReset().mockResolvedValue(new Blob([new Uint8Array(500)], { type: "image/jpeg" }));
});

describe("upload da captação › foto de iPhone", () => {
  it("(falhava antes) HEIC com type vazio sobe convertido: .jpg e image/jpeg", async () => {
    const f = fake("IMG_0001.HEIC", "");
    const path = await uploadCaptureDocument(CAP, "rg", 1, f);
    expect(path).toMatch(/\.jpg$/);
    expect(upload.mock.calls[0][2]).toEqual({ upsert: false, contentType: "image/jpeg" });
    expect(rpc.mock.calls[0][1]._file_name).toBe("IMG_0001.jpg");
  });
  it("HEIF com mime image/heif também", async () => {
    const path = await uploadCaptureDocument(CAP, "cpf", 1, fake("a.heif", "image/heif"));
    expect(path).toMatch(/\.jpg$/);
  });
  it("outros documentos: HEIC converte e registra .jpg", async () => {
    const path = await uploadOutroDocumento(CAP, fake("planta.heic", ""), "Planta");
    expect(path).toMatch(/\.jpg$/);
    expect(rpc.mock.calls[0][1]._file_name).toBe("planta.jpg");
  });
  it("falha da conversão vira mensagem clara e nada sobe", async () => {
    heic.mockRejectedValueOnce(new Error("ERR_LIBHEIF"));
    await expect(uploadCaptureDocument(CAP, "rg", 1, fake("a.heic", ""))).rejects.toThrow(
      /converter a foto/i,
    );
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("upload da captação › erros claros", () => {
  it("Word recusado com o texto de formato", async () => {
    const w = fake(
      "a.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    await expect(uploadCaptureDocument(CAP, "rg", 1, w)).rejects.toThrow(
      "Formato não aceito — envie PDF ou foto (JPG/PNG)",
    );
    await expect(uploadOutroDocumento(CAP, w, "x")).rejects.toThrow(/Formato não aceito/);
  });
  it("PDF de 20 MB: arquivo grande demais (não existe compressor de PDF)", async () => {
    await expect(
      uploadCaptureDocument(CAP, "rg", 1, fake("a.pdf", "application/pdf", 20 * MB)),
    ).rejects.toThrow("Arquivo grande demais (máx. 16 MB)");
    expect(upload).not.toHaveBeenCalled();
  });
  it("arquivo vazio recusado", async () => {
    await expect(
      uploadCaptureDocument(CAP, "rg", 1, fake("a.pdf", "application/pdf", 0)),
    ).rejects.toThrow(/vazio/i);
  });
  it("contrato gerado/assinado (não manual) segue PDF; manual aceita foto", async () => {
    await expect(
      uploadCaptureDocument(CAP, "assinado", 0, fake("a.jpg", "image/jpeg")),
    ).rejects.toThrow("Contrato deve ser PDF");
    await expect(uploadCaptureDocument(CAP, "gerado", 0, fake("a.heic", ""))).rejects.toThrow(
      "Contrato deve ser PDF",
    );
    const p = await uploadCaptureDocument(CAP, "assinado", 0, fake("a.jpg", "image/jpeg"), {
      manual: true,
    });
    expect(p).toMatch(/\.jpg$/);
  });
  it("assinado no papel: PDF obrigatório, mensagem cita PDF e 16 MB", async () => {
    await expect(
      anexarAssinadoPapel(CAP, fake("a.jpg", "image/jpeg"), "2026-12-05"),
    ).rejects.toThrow(/PDF.*16 MB/);
    await expect(
      anexarAssinadoPapel(CAP, fake("a.pdf", "application/pdf", 20 * MB), "2026-12-05"),
    ).rejects.toThrow("Arquivo grande demais (máx. 16 MB)");
    expect(upload).not.toHaveBeenCalled();
    const path = await anexarAssinadoPapel(CAP, fake("a.pdf", "application/pdf"), "2026-12-05");
    expect(path).toMatch(/\.pdf$/);
  });
});
