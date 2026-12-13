import {
  captureOwners,
  ownerDocumentsComplete,
  propertyDocumentsMissing,
  type Capture,
  type CaptureDocument,
} from "@/lib/exclusive-captures";

/**
 * Aviso informativo da Visão de gestão (captação aprovada): mesmos rótulos de documento de
 * missingRequirements da main. Não altera regra de envio, documentos exigidos nem status.
 */
export function documentosNaoAnexados(capture: Capture, docs: CaptureDocument[]): string[] {
  const dono = captureOwners(capture.form_data).flatMap((_, i) =>
    ownerDocumentsComplete(docs, i + 1) ? [] : [`Proprietário ${i + 1}: RG e CPF ou CNH`],
  );
  return [...dono, ...propertyDocumentsMissing(docs)];
}
