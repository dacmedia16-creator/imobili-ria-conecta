/**
 * "Outros documentos" da captação exclusiva (t_33900b4d): certidão, procuração, planta, habite-se…
 *
 * - Tipo `outros` na mesma tabela exclusive_documents; cada arquivo ocupa uma vaga (owner_index
 *   -1..-10), então nenhum substitui o anterior e o banco garante o limite de 10.
 * - Descrição curta obrigatória (1 a 80 caracteres), mostrada no cartão e como título no PDF completo.
 * - Envia e remove só quem edita a captação (rascunho/devolvida): mesma regra dos outros documentos.
 *   O banco confere de novo (exclusive_register_outro / exclusive_remove_document).
 */
import type { CaptureDocument } from "./exclusive-captures";

export const OUTROS_MAX = 10;
export const OUTROS_DESCRICAO_MAX = 80;

/** Mensagem de erro da descrição, ou null se estiver boa. */
export function descricaoOutroErro(descricao: string): string | null {
  const d = descricao.trim();
  if (!d) return "Descreva o documento (ex.: Certidão de ônus reais).";
  if (d.length > OUTROS_DESCRICAO_MAX)
    return `A descrição pode ter até ${OUTROS_DESCRICAO_MAX} caracteres.`;
  return null;
}

export function podeEnviarOutro(p: { editable: boolean; busy: boolean; total: number }): boolean {
  return p.editable && !p.busy && p.total < OUTROS_MAX;
}

export function podeRemoverOutro(p: { editable: boolean; busy: boolean }): boolean {
  return p.editable && !p.busy;
}

const quando = (d: CaptureDocument) => (d.created_at ? Date.parse(d.created_at) : 0);

/** Só os "outros", na ordem de envio (empate: vaga menor primeiro). */
export function outrosDocumentos(docs: CaptureDocument[]): CaptureDocument[] {
  return docs
    .filter((d) => d.kind === "outros")
    .sort((a, b) => quando(a) - quando(b) || b.owner_index - a.owner_index);
}
