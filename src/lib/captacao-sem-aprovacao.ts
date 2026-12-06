/**
 * PR3b (SPEC t_9394be96, item 3 / D6; cartão t_07a05e76): fim da etapa de aprovação.
 * Assinou -> aprovada, sozinha (exclusive_aprovar_auto no banco). Não existe mais botão "Aprovar".
 * Regras da tela, iguais às do banco (o banco sempre decide; aqui só esconde/explica):
 *  - cadastro manual: contrato assinado anexado + data de assinatura obrigatória (>= 2000-01-01, não futura);
 *  - assinatura fora da Clicksign: o gestor anexa o PDF assinado com a data (exclusive_anexar_assinado_externo);
 *  - desfazer uma aprovada (volta a "devolvida"): só o ADMIN, com motivo e sem venda ativa (pergunta 2);
 *  - corrigir a data de assinatura da aprovada: admin ou gestor/TL da equipe, com motivo (pergunta 11).
 */
import type { Capture, CaptureDocument } from "./exclusive-captures";

/** Menor data de assinatura aceita pelo banco. */
export const DATA_ASSINATURA_MINIMA = "2000-01-01";

/** Erro da data de assinatura (null = válida). Mesma regra de exclusive_aprovar_auto. */
export function erroDataAssinatura(data: string | null | undefined, hoje: string): string | null {
  const d = (data ?? "").trim();
  if (!d) return "Informe a data de assinatura do contrato.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T12:00:00Z`)))
    return "Data de assinatura inválida.";
  if (d > hoje) return "A data de assinatura não pode ser futura.";
  if (d < DATA_ASSINATURA_MINIMA) return "A data de assinatura não pode ser anterior a 01/01/2000.";
  return null;
}

/**
 * O que falta para o cadastro manual virar aprovada ao enviar (null = pode enviar). Sem contrato assinado ou com
 * data inválida o banco recusa (exclusive_transition 'enviar' -> exclusive_aprovar_auto 'manual').
 */
export function bloqueioCadastroManual(p: {
  docs: Pick<CaptureDocument, "kind">[];
  dataAssinatura: string | null | undefined;
  hoje: string;
}): string | null {
  if (!p.docs.some((d) => d.kind === "assinado")) return "Anexe o contrato assinado.";
  return erroDataAssinatura(p.dataAssinatura, p.hoje);
}

/** Desfazer captação aprovada (devolver ao corretor): só o admin, sem venda ativa e não arquivada. */
export function podeDesfazerAprovada(p: {
  admin: boolean;
  status: string;
  archived: boolean;
  temVendaAtiva: boolean;
}): boolean {
  return p.admin && p.status === "aprovada" && !p.archived && !p.temVendaAtiva;
}

/** Corrigir a data de assinatura (dentro de "Corrigir dados"): admin ou gestor/TL; o banco confere a equipe. */
export function podeCorrigirDataAssinatura(p: {
  manager: boolean;
  status: string;
  archived: boolean;
}): boolean {
  return p.manager && p.status === "aprovada" && !p.archived;
}

/** Cartão do gestor antes da assinatura (conferir, gerar contrato, anexar assinado de fora, devolver). */
export function mostraCartaoGestor(p: {
  manager: boolean;
  status: string;
  manual: boolean;
}): boolean {
  return p.manager && (p.status === "enviada" || p.status === "em_assinatura");
}

/** Filtros extras da lista (SPEC 9.1): "Cadastro manual" e "Sem data de assinatura". */
export type FiltroOrigem = "todas" | "manual" | "sem_data";

export function noFiltroOrigem(
  c: Pick<Capture, "manual" | "status" | "signed_on">,
  filtro: FiltroOrigem,
): boolean {
  if (filtro === "manual") return !!c.manual;
  if (filtro === "sem_data") return c.status === "aprovada" && !c.signed_on;
  return true;
}

/** Rótulo do autor no histórico de uma aprovação automática (o banco grava o captador/quem agiu). */
export function autorAprovacaoAutomatica(detail: string | null | undefined): string | null {
  const d = detail ?? "";
  if (!d.startsWith("Aprovada automaticamente")) return null;
  if (d.includes("Clicksign") && !d.includes("fora da Clicksign")) return "sistema (Clicksign)";
  return "sistema";
}
