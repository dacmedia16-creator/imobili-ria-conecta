// @vitest-environment jsdom
// Helper compartilhado de upload (t_b22c3c45). Dados fictícios. heic2any e canvas são mockados (jsdom não decodifica).
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const heic = vi.fn();
vi.mock("heic2any", () => ({ default: (...a: unknown[]) => heic(...a) }));

import {
  prepararArquivoParaUpload,
  precisaPreparar,
  tipoDoArquivo,
  MSG_FORMATO,
  MSG_VAZIO,
  MSG_HEIC_FALHOU,
  MSG_IMAGEM_FALHOU,
} from "./upload-documento";

const MB = 1024 * 1024;
const fake = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });

let canvasSizes: number[]; // bytes que cada tentativa de toBlob devolve
let desenhos: Array<{ w: number; h: number; q: number }>;

beforeEach(() => {
  heic.mockReset().mockResolvedValue(new Blob([new Uint8Array(500)], { type: "image/jpeg" }));
  desenhos = [];
  canvasSizes = [1000];
  const bitmap = { width: 4000, height: 3000, close: vi.fn() };
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
  const ctx = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
    _t?: string,
    q?: number,
  ) {
    desenhos.push({ w: this.width, h: this.height, q: q ?? 0 });
    const n = canvasSizes[Math.min(desenhos.length - 1, canvasSizes.length - 1)];
    cb(new Blob([new Uint8Array(n)], { type: "image/jpeg" }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("tipoDoArquivo / precisaPreparar", () => {
  it("mime vazio cai na extensão; mime desconhecido não", () => {
    expect(tipoDoArquivo(fake("a.HEIC", ""))).toBe("heic");
    expect(tipoDoArquivo(fake("a.heif", "application/octet-stream"))).toBe("heic");
    expect(tipoDoArquivo(fake("a.jpeg", ""))).toBe("jpeg");
    expect(tipoDoArquivo(fake("a.pdf", ""))).toBe("pdf");
    expect(tipoDoArquivo(fake("a.docx", ""))).toBeNull();
    expect(tipoDoArquivo(fake("a.jpg", "application/msword"))).toBeNull();
    expect(tipoDoArquivo(fake("semextensao", ""))).toBeNull();
  });
  it("só HEIC e imagem acima do limite precisam de preparo", () => {
    expect(precisaPreparar(fake("a.heic", ""))).toBe(true);
    expect(precisaPreparar(fake("a.jpg", "image/jpeg", 20 * MB))).toBe(true);
    expect(precisaPreparar(fake("a.jpg", "image/jpeg", 1 * MB))).toBe(false);
    expect(precisaPreparar(fake("a.pdf", "application/pdf", 20 * MB))).toBe(false);
  });
});

describe("prepararArquivoParaUpload › HEIC", () => {
  it("(falhava antes) HEIC com type vazio vira JPG image/jpeg", async () => {
    const r = await prepararArquivoParaUpload(fake("IMG_1.HEIC", ""));
    expect(r.ext).toBe("jpg");
    expect(r.contentType).toBe("image/jpeg");
    expect(r.file.name).toBe("IMG_1.jpg");
    expect(r.file.type).toBe("image/jpeg");
    expect(heic).toHaveBeenCalledTimes(1);
  });
  it("lib falha ou devolve vazio: mensagem clara", async () => {
    heic.mockRejectedValueOnce(new Error("ERR_LIBHEIF format not supported"));
    await expect(prepararArquivoParaUpload(fake("a.heic", ""))).rejects.toThrow(MSG_HEIC_FALHOU);
    heic.mockResolvedValueOnce(new Blob([]));
    await expect(prepararArquivoParaUpload(fake("a.heic", ""))).rejects.toThrow(MSG_HEIC_FALHOU);
  });
  it("HEIC convertido ainda grande é reduzido", async () => {
    heic.mockResolvedValueOnce(new Blob([new Uint8Array(20 * MB)]));
    canvasSizes = [2 * MB];
    const r = await prepararArquivoParaUpload(fake("a.heif", "image/heif"), { maxBytes: 16 * MB });
    expect(r.file.size).toBe(2 * MB);
    expect(r.ext).toBe("jpg");
  });
});

describe("prepararArquivoParaUpload › redução", () => {
  it("(falhava antes) imagem de 20 MB é reduzida: lado maior 2400, qualidade 0.82", async () => {
    const r = await prepararArquivoParaUpload(fake("scan.png", "image/png", 20 * MB));
    expect(desenhos[0]).toEqual({ w: 2400, h: 1800, q: 0.82 });
    expect(r.ext).toBe("jpg");
    expect(r.file.name).toBe("scan.jpg");
    expect(r.contentType).toBe("image/jpeg");
  });
  it("usa imageOrientation from-image (EXIF)", async () => {
    await prepararArquivoParaUpload(fake("a.jpg", "image/jpeg", 20 * MB));
    expect(createImageBitmap).toHaveBeenCalledWith(expect.anything(), {
      imageOrientation: "from-image",
    });
  });
  it("tenta de novo mais leve até caber; se nunca couber, 'grande demais'", async () => {
    canvasSizes = [20 * MB, 17 * MB, 3 * MB];
    const r = await prepararArquivoParaUpload(fake("a.jpg", "image/jpeg", 30 * MB));
    expect(desenhos.length).toBe(3);
    expect(desenhos[2].w).toBe(1400);
    expect(r.file.size).toBe(3 * MB);
    desenhos.length = 0;
    canvasSizes = [20 * MB];
    await expect(prepararArquivoParaUpload(fake("a.jpg", "image/jpeg", 30 * MB))).rejects.toThrow(
      "Arquivo grande demais (máx. 16 MB)",
    );
  });
  it("falha do canvas/decodificação: mensagem clara, nunca silêncio", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("decode")));
    await expect(prepararArquivoParaUpload(fake("a.jpg", "image/jpeg", 20 * MB))).rejects.toThrow(
      MSG_IMAGEM_FALHOU,
    );
  });
  it("imagem dentro do limite passa sem tocar no canvas", async () => {
    const f = fake("a.jpg", "image/jpeg", 1 * MB);
    const r = await prepararArquivoParaUpload(f);
    expect(r.file).toBe(f);
    expect(desenhos.length).toBe(0);
    expect(heic).not.toHaveBeenCalled();
  });
  it("jpg sem mime sobe com image/jpeg", async () => {
    const r = await prepararArquivoParaUpload(fake("a.jpg", ""));
    expect(r.file.type).toBe("image/jpeg");
    expect(r.ext).toBe("jpg");
  });
  it("o limite vem do parâmetro e aparece na mensagem", async () => {
    await expect(
      prepararArquivoParaUpload(fake("a.pdf", "application/pdf", 6 * MB), { maxBytes: 5 * MB }),
    ).rejects.toThrow("Arquivo grande demais (máx. 5 MB)");
  });
});

describe("prepararArquivoParaUpload › PDF, vazio e formatos", () => {
  it("PDF grande demais: só mensagem (sem compressor)", async () => {
    await expect(
      prepararArquivoParaUpload(fake("a.pdf", "application/pdf", 20 * MB)),
    ).rejects.toThrow("Arquivo grande demais (máx. 16 MB)");
    expect(desenhos.length).toBe(0);
  });
  it("PDF válido passa; PDF sem mime vira application/pdf", async () => {
    const r = await prepararArquivoParaUpload(fake("a.pdf", ""));
    expect(r.ext).toBe("pdf");
    expect(r.file.type).toBe("application/pdf");
  });
  it("vazio, Word e formato fora da lista", async () => {
    await expect(prepararArquivoParaUpload(fake("a.pdf", "application/pdf", 0))).rejects.toThrow(
      MSG_VAZIO,
    );
    await expect(prepararArquivoParaUpload(fake("a.docx", "application/msword"))).rejects.toThrow(
      "Formato não aceito — envie PDF ou foto (JPG/PNG)",
    );
    await expect(prepararArquivoParaUpload(fake("a.gif", "image/gif"))).rejects.toThrow(
      MSG_FORMATO,
    );
  });
  it("só PDF (aceitaImagem=false): foto e HEIC recusadas com o texto passado, sem converter", async () => {
    const o = { aceitaImagem: false, mensagemFormato: "Contrato deve ser PDF" };
    await expect(prepararArquivoParaUpload(fake("a.jpg", "image/jpeg"), o)).rejects.toThrow(
      "Contrato deve ser PDF",
    );
    await expect(prepararArquivoParaUpload(fake("a.heic", ""), o)).rejects.toThrow(
      "Contrato deve ser PDF",
    );
    expect(heic).not.toHaveBeenCalled();
  });
  it("aceitaPdf=false recusa PDF", async () => {
    await expect(
      prepararArquivoParaUpload(fake("a.pdf", "application/pdf"), { aceitaPdf: false }),
    ).rejects.toThrow(MSG_FORMATO);
  });
});

describe("mensagens chegam inteiras à tela (errorMessage/toast.error dos chamadores)", () => {
  it("nenhuma é trocada pela frase genérica", async () => {
    const { errorMessage } = await import("./errors");
    for (const m of [
      MSG_FORMATO,
      MSG_VAZIO,
      MSG_HEIC_FALHOU,
      MSG_IMAGEM_FALHOU,
      "Arquivo grande demais (máx. 16 MB)",
      "Contrato deve ser PDF",
    ])
      expect(errorMessage(new Error(m), "Ação não concluída")).toBe(m);
  });
});
