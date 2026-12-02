/**
 * Nome padrão dos arquivos de contrato (t_33900b4d, Denis 02/12/2026). Mesma regra da Clicksign
 * (nomeDocumentoClicksign: tira caracteres inválidos e omite trechos vazios).
 *  - Captação exclusiva: "Representação Exclusiva – Cliente – Corretor" (Cliente = 1º proprietário).
 *  - PDF completo da captação: o mesmo nome + " – Completo".
 * Vale para downloads daqui para frente; o file_name gravado no banco não muda.
 */
import {
  captureOwnerList,
  nomeDocumentoClicksign,
  TITULO_CONTRATO_CAPTACAO,
} from "../../supabase/functions/_shared/clicksign.ts";
import type { CaptureDocument, CaptureForm } from "./exclusive-captures";

const clienteDaCaptacao = (form: CaptureForm | null | undefined) =>
  captureOwnerList(form as unknown as Record<string, unknown>)[0]?.nome_completo;

const extensao = (fileName: string) => {
  const m = /\.([a-z0-9]{1,5})$/i.exec(fileName);
  return m ? m[1].toLowerCase() : "pdf";
};

/** "Representação Exclusiva – Cliente – Corretor.<ext>" */
export function nomeContratoCaptacao(
  form: CaptureForm | null | undefined,
  corretor: string | null | undefined,
  ext = "pdf",
): string {
  return nomeDocumentoClicksign(TITULO_CONTRATO_CAPTACAO, [clienteDaCaptacao(form), corretor], ext)
    .filename;
}

/** Nome do download: contrato gerado/assinado no padrão; demais documentos com o nome original. */
export function nomeDownloadCaptacao(
  doc: Pick<CaptureDocument, "kind" | "file_name">,
  form: CaptureForm | null | undefined,
  corretor: string | null | undefined,
): string {
  if (doc.kind !== "gerado" && doc.kind !== "assinado") return doc.file_name;
  return nomeContratoCaptacao(form, corretor, extensao(doc.file_name));
}

/** "Representação Exclusiva – Cliente – Corretor – Completo.pdf" */
export function nomePdfCompletoCaptacao(
  form: CaptureForm | null | undefined,
  corretor: string | null | undefined,
): string {
  return nomeDocumentoClicksign(
    TITULO_CONTRATO_CAPTACAO,
    [clienteDaCaptacao(form), corretor, "Completo"],
    "pdf",
  ).filename;
}
