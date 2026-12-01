// t_8be64394 (Denis 01/12/2026): "Arquivar" lead com motivo obrigatório. O lead arquivado sai da lista de trabalho
// (Painel, Meus leads, CRM e fila do dia) e fica na aba "Arquivados". Só o gestor/administrador desarquiva.
// O motivo usa a mesma lista de motivos de perda da imobiliária. O banco repete todas estas regras
// (lead_arquivar / lead_desarquivar, migration 20270121120000).
import type { Lead } from "@/lib/leads";

type ComArquivo = Pick<Lead, "id"> & { arquivado_em?: string | null };

export function separarArquivados<T extends ComArquivo>(
  leads: T[],
): { ativos: T[]; arquivados: T[] } {
  const ativos: T[] = [];
  const arquivados: T[] = [];
  for (const l of leads) (l.arquivado_em ? arquivados : ativos).push(l);
  return { ativos, arquivados };
}

/** Responsável (com o lead aceito) ou gestor/admin. Nunca lead ganho, vendido, no banco ou já arquivado. */
export function podeArquivar(l: Lead, userId: string | undefined, gestor: boolean): boolean {
  if (l.arquivado_em || l.etapa === "ganho" || l.sale_id || l.no_banco_desde) return false;
  if (gestor) return true;
  return !!userId && l.responsavel_id === userId && !!l.aceito_em;
}

export const podeDesarquivar = (l: Lead, gestor: boolean) => gestor && !!l.arquivado_em;

/**
 * Erro de coluna inexistente do PostgREST/Postgres ligado ao arquivar: o site saiu antes da migration 20270121120000.
 * A tela então repete a consulta antiga (lista igual à de antes, sem quebrar).
 */
export function semColunaArquivo(error: { code?: string; message?: string }): boolean {
  const m = error.message ?? "";
  const colunaFalta =
    error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(m);
  return colunaFalta && /arquivado/i.test(m);
}

export function validarArquivar(motivoId: string, obs: string): string | null {
  if (!motivoId) return "Escolha o motivo do arquivamento.";
  if (obs.trim().length > 1000) return "A observação passa de 1000 caracteres.";
  return null;
}
