/**
 * Ficha da captação (FASE 2 item 19 — t_7fcda931): em que passo resolver cada pendência e quais
 * passos estão completos. SÓ TELA: as listas de pendência continuam vindo de `missingRequirements`
 * / `manualPendencies` (mesmas regras de antes); aqui só se escolhe o passo do link e o ✓.
 */
import { ROTULO_PASSO_MANUAL_ENVIO } from "./captacao-textos-proprio";

export type PassoCaptacao = "documentos" | "dados" | "dossie" | "revisao" | "assinado" | "contrato";

export type PendenciaCaptacao = { texto: string; passo: PassoCaptacao };

/**
 * Cadastro manual (contrato já assinado no papel) — t_f5d57861: o contrato vem primeiro, depois os
 * documentos (lidos pela IA), a conferência do que foi lido, o Plano de Marketing e o envio.
 */
export const PASSOS_MANUAL = [
  { key: "contrato", label: "Contrato assinado" },
  { key: "documentos", label: "Documentos" },
  { key: "dados", label: "Conferência dos dados" },
  { key: "dossie", label: "Plano de Marketing" },
  { key: "revisao", label: ROTULO_PASSO_MANUAL_ENVIO },
] as const;

// Rótulos comuns aos dois fluxos e formato antigo da manual (RG + CPF).
const DOCUMENTO = /RG (?:e|\+) CPF ou CNH|^Matrícula|^IPTU|Comprovante de residência/i;
// Dados que o leitor tira do próprio contrato (mesmos textos de manualPendencies).
const DO_CONTRATO =
  /^Data de assinatura do contrato$|^Nome do proprietário$|^Endereço do imóvel|^Prazo da exclusividade em dias$/;

/**
 * Passo onde a pessoa resolve a pendência (mesmos textos de exclusive-captures.ts).
 * `temContrato` só pesa no manual: sem o contrato anexado, os dados que saem dele apontam para o
 * passo do contrato (o leitor preenche ao anexar). Padrão = true (chamadores antigos não mudam).
 */
export function passoDaPendencia(
  texto: string,
  manual: boolean,
  { temContrato = true }: { temContrato?: boolean } = {},
): PassoCaptacao {
  if (/^Plano de Marketing/i.test(texto)) return "dossie";
  if (DOCUMENTO.test(texto)) return "documentos";
  if (manual) {
    if (texto === "Contrato assinado") return "contrato";
    if (!temContrato && DO_CONTRATO.test(texto)) return "contrato";
  }
  return "dados";
}

export function pendenciasPorPasso(
  textos: string[],
  manual: boolean,
  opcoes: { temContrato?: boolean } = {},
): PendenciaCaptacao[] {
  return textos.map((texto) => ({ texto, passo: passoDaPendencia(texto, manual, opcoes) }));
}

/**
 * ✓ no passo: nenhum item pendente nele. "Revisão/Envio" fica ✓ quando a captação já saiu do
 * rascunho (enviada, em assinatura ou aprovada); "Documento assinado" é ✓ sempre que existe.
 * Manual (4º argumento): nenhum passo depois do contrato tem ✓ sem o contrato anexado, e a lista
 * recebida inclui as pendências opcionais (Documentos/Conferência só têm ✓ sem nenhuma).
 */
export function passoCompleto(
  passo: PassoCaptacao,
  pendencias: PendenciaCaptacao[],
  status: string,
  manual?: { manual: true; temContrato: boolean },
): boolean {
  if (passo === "assinado") return true;
  if (passo === "revisao") return ["enviada", "em_assinatura", "aprovada"].includes(status);
  if (manual && passo !== "contrato" && !manual.temContrato) return false;
  return !pendencias.some((p) => p.passo === passo);
}

/** Toast da leitura de um documento: aponta o passo onde conferir (manual × normal). */
export function textoDocumentoLido(campos: number, manual: boolean): string {
  const passo = manual ? "Conferência dos dados" : "Dados do contrato";
  const qtd = campos === 1 ? "campo preenchido" : "campos preenchidos";
  return `Documento lido • ${campos} ${qtd}. Confira em "${passo}".`;
}
