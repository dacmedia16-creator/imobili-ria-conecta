// "Finalizar captação" com motivo obrigatório (Denis 29/11/2026, t_bea96dd2).
// Regra do banco: migration 20270112120000 (exclusive_finalizar / exclusive_reabrir). A finalizada fica com
// archived_at marcado, por isso sai de todas as cobranças que já ignoram a arquivada. Reabrir volta a cobrar.
import type { Capture } from "@/lib/exclusive-captures";

export const MOTIVOS_FINALIZAR = [
  { id: "venda_fora", rotulo: "Venda feita fora do sistema" },
  { id: "fim_exclusividade", rotulo: "Fim da exclusividade" },
  { id: "cancelada", rotulo: "Captação cancelada (proprietário desistiu ou cancelou)" },
  { id: "outros", rotulo: "Outros" },
] as const;

export type MotivoFinalizar = (typeof MOTIVOS_FINALIZAR)[number]["id"];

export const DESCRICAO_MIN = 3;
export const DESCRICAO_MAX = 200;

export function rotuloMotivo(m: string | null | undefined): string {
  return MOTIVOS_FINALIZAR.find((x) => x.id === m)?.rotulo ?? "Motivo não informado";
}

/** Rótulo curto para o selo "Finalizada — <motivo>" (Outros mostra a descrição). */
export function seloFinalizada(
  motivo: string | null | undefined,
  descricao?: string | null,
): string {
  if (motivo === "outros" && descricao?.trim()) return `Finalizada — ${descricao.trim()}`;
  if (motivo === "cancelada") return "Finalizada — Captação cancelada";
  return `Finalizada — ${rotuloMotivo(motivo)}`;
}

/** Mesma validação do banco: motivo da lista; "Outros" exige descrição (3 a 200 letras). null = ok. */
export function validarFinalizacao(
  motivo: string | null | undefined,
  descricao: string,
): string | null {
  if (!MOTIVOS_FINALIZAR.some((m) => m.id === motivo)) return "Escolha o motivo da finalização.";
  if (motivo !== "outros") return null; // descrição só vale em "Outros"
  const d = descricao.replace(/\s+/g, " ").trim();
  if (d.length < DESCRICAO_MIN || !/[\p{L}\p{N}]/u.test(d))
    return `Em "Outros", descreva o motivo (mínimo ${DESCRICAO_MIN} letras).`;
  if (d.length > DESCRICAO_MAX) return `Descrição muito longa (máximo ${DESCRICAO_MAX} letras).`;
  return null;
}

/** Descrição enviada ao banco: só em "Outros" (espaços normalizados); nos outros motivos vai null. */
export function descricaoParaEnvio(motivo: string, descricao: string): string | null {
  if (motivo !== "outros") return null;
  const d = descricao.replace(/\s+/g, " ").trim();
  return d || null;
}

type CapturaFinalizavel = Pick<Capture, "status" | "captor_id" | "archived_at"> & {
  finalizada_at?: string | null;
};

/**
 * Pode finalizar/reabrir? Réplica na tela do banco: o corretor dono ou quem gere a captação (gestor/TL líder ou
 * admin, `gere` = podeGerirCaptacao). Outra imobiliária nem enxerga a captação (RLS + exclusive_can_view).
 */
export function podeFinalizar(
  c: CapturaFinalizavel,
  userId: string | null | undefined,
  gere: boolean,
  vendidaNoSistema: boolean,
): boolean {
  if (!userId || (c.captor_id !== userId && !gere)) return false;
  return c.status === "aprovada" && !c.archived_at && !c.finalizada_at && !vendidaNoSistema;
}

export function podeReabrir(
  c: CapturaFinalizavel,
  userId: string | null | undefined,
  gere: boolean,
): boolean {
  if (!userId || (c.captor_id !== userId && !gere)) return false;
  return !!c.finalizada_at;
}

export function estaFinalizada(c: { finalizada_at?: string | null }): boolean {
  return !!c.finalizada_at;
}

/** Abas da lista de captações: ativas, arquivadas (sem as finalizadas) e finalizadas. */
export type AbaCaptacoes = "ativas" | "arquivadas" | "finalizadas";
export function abaDaCaptacao(c: {
  archived_at?: string | null;
  finalizada_at?: string | null;
}): AbaCaptacoes {
  if (c.finalizada_at) return "finalizadas";
  return c.archived_at ? "arquivadas" : "ativas";
}
