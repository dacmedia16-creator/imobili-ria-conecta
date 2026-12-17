// Preparo de arquivo para upload de documento (t_b22c3c45). Compartilhado: captação hoje, vendas depois (cartão B).
// No navegador: descobre o tipo (mime OU extensão), converte HEIC/HEIF -> JPEG, reduz imagem grande até caber e
// devolve erro com texto claro em português. PDF grande demais NÃO é comprimido: só mensagem.
// A conversão acontece ANTES de validar o tamanho; o arquivo devolvido já traz nome/extensão/mime finais.

export const MAX_BYTES_PADRAO = 16 * 1024 * 1024;
export const MSG_FORMATO = "Formato não aceito — envie PDF ou foto (JPG/PNG)";
export const MSG_VAZIO = "Arquivo vazio — escolha outro arquivo";
export const MSG_HEIC_FALHOU =
  "Não foi possível converter a foto (HEIC). Envie em JPG ou tire um print da foto e tente de novo";
export const MSG_IMAGEM_FALHOU =
  "Não foi possível reduzir a foto. Envie em JPG/PNG menor e tente de novo";

export type TipoDocumento = "pdf" | "jpeg" | "png" | "webp" | "heic";
export type ArquivoPreparado = {
  file: File;
  ext: "pdf" | "jpg" | "png" | "webp";
  contentType: string;
};
export type OpcoesPreparo = {
  maxBytes?: number;
  /** Aceita PDF (padrão: sim). */
  aceitaPdf?: boolean;
  /** Aceita foto (padrão: sim). false = só PDF. */
  aceitaImagem?: boolean;
  /** Texto quando o formato não é aceito (padrão: MSG_FORMATO). */
  mensagemFormato?: string;
};

const POR_MIME: Record<string, TipoDocumento> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/pjpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heic",
  "image/heic-sequence": "heic",
  "image/heif-sequence": "heic",
};
const POR_EXTENSAO: Record<string, TipoDocumento> = {
  pdf: "pdf",
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  webp: "webp",
  heic: "heic",
  heif: "heic",
};

export function limiteMB(maxBytes: number): string {
  const mb = maxBytes / (1024 * 1024);
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(1).replace(".", ",");
}
export const msgGrande = (maxBytes: number) =>
  `Arquivo grande demais (máx. ${limiteMB(maxBytes)} MB)`;

/** Tipo real: pelo mime; se vier vazio/genérico, pela extensão. null = formato não aceito. */
export function tipoDoArquivo(file: { name: string; type: string }): TipoDocumento | null {
  const mime = (file.type || "").toLowerCase().split(";")[0].trim();
  if (POR_MIME[mime]) return POR_MIME[mime];
  if (mime && mime !== "application/octet-stream") return null;
  const ext = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toLowerCase() : "";
  return POR_EXTENSAO[ext] ?? null;
}

/** true = a foto vai ser convertida/reduzida (a tela pode mostrar "Convertendo foto…"). */
export function precisaPreparar(
  file: { name: string; type: string; size: number },
  maxBytes = MAX_BYTES_PADRAO,
): boolean {
  const t = tipoDoArquivo(file);
  return t === "heic" || ((t === "jpeg" || t === "png" || t === "webp") && file.size > maxBytes);
}

const trocaExt = (nome: string, ext: string) => {
  const base = nome.includes(".") ? nome.slice(0, nome.lastIndexOf(".")) : nome;
  return `${base || "documento"}.${ext}`;
};

async function converterHeic(file: File): Promise<Blob> {
  try {
    const { default: heic2any } = await import("heic2any");
    const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.82 });
    const blob = Array.isArray(out) ? out[0] : out;
    if (!blob || blob.size === 0) throw new Error("vazio");
    return blob;
  } catch {
    throw new Error(MSG_HEIC_FALHOU);
  }
}

async function jpegReduzido(blob: Blob, ladoMax: number, qualidade: number): Promise<Blob> {
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    const k = Math.min(1, ladoMax / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("sem canvas");
    ctx.fillStyle = "#ffffff"; // PNG/WEBP transparente não pode virar preto no JPEG
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    const out = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", qualidade));
    if (!out || out.size === 0) throw new Error("sem saída");
    return out;
  } finally {
    bmp.close?.();
  }
}

// Do mais fiel ao mais leve; para na primeira que couber.
const TENTATIVAS: Array<[number, number]> = [
  [2400, 0.82],
  [1800, 0.72],
  [1400, 0.62],
];

export async function prepararArquivoParaUpload(
  file: File,
  opts: OpcoesPreparo = {},
): Promise<ArquivoPreparado> {
  const maxBytes = opts.maxBytes ?? MAX_BYTES_PADRAO;
  const aceitaPdf = opts.aceitaPdf ?? true;
  const aceitaImagem = opts.aceitaImagem ?? true;
  const msgFormato = opts.mensagemFormato ?? MSG_FORMATO;
  if (file.size === 0) throw new Error(MSG_VAZIO);
  const tipo = tipoDoArquivo(file);
  if (!tipo || (tipo === "pdf" && !aceitaPdf) || (tipo !== "pdf" && !aceitaImagem))
    throw new Error(msgFormato);

  if (tipo === "pdf") {
    if (file.size > maxBytes) throw new Error(msgGrande(maxBytes));
    const f =
      file.type === "application/pdf"
        ? file
        : new File([file], file.name, { type: "application/pdf" });
    return { file: f, ext: "pdf", contentType: "application/pdf" };
  }

  let blob: Blob = file;
  if (tipo === "heic") blob = await converterHeic(file);
  const tipoFinal = tipo === "heic" ? "jpeg" : tipo;

  if (blob.size > maxBytes) {
    let achou: Blob | null = null;
    try {
      for (const [lado, q] of TENTATIVAS) {
        const b = await jpegReduzido(blob, lado, q);
        if (b.size <= maxBytes) {
          achou = b;
          break;
        }
      }
    } catch {
      throw new Error(MSG_IMAGEM_FALHOU);
    }
    if (!achou) throw new Error(msgGrande(maxBytes));
    return {
      file: new File([achou], trocaExt(file.name, "jpg"), { type: "image/jpeg" }),
      ext: "jpg",
      contentType: "image/jpeg",
    };
  }

  const ext = tipoFinal === "jpeg" ? "jpg" : tipoFinal;
  const contentType = `image/${tipoFinal}`;
  const nome = tipo === "heic" ? trocaExt(file.name, "jpg") : file.name;
  const f =
    tipo === "heic" || file.type !== contentType
      ? new File([blob], nome, { type: contentType })
      : file;
  return { file: f, ext, contentType };
}
