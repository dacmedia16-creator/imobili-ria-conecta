type OccurrenceCommissionLike = {
  papel: string;
  valor?: number | null;
  managed_by_sale?: boolean | null;
  sale_commission_extra_id?: string | null;
  sem_cadastro_confirmado?: boolean | null;
};

const temValor = (row: { valor?: number | null }) => Math.abs(Number(row.valor ?? 0)) >= 0.005;
const isAutomatica = (row: OccurrenceCommissionLike) =>
  row.managed_by_sale === true && !row.sale_commission_extra_id;
const isManualComum = (row: OccurrenceCommissionLike) =>
  row.managed_by_sale !== true && !row.sale_commission_extra_id;
// Mesmo critério de calcular_distribuicao_venda(): só esta manual sai do saldo da imobiliária.
const isManualDescontada = (row: OccurrenceCommissionLike) =>
  row.managed_by_sale === false && !row.sale_commission_extra_id && !row.sem_cadastro_confirmado;

/**
 * Linhas da ficha/relatório da ocorrência. Quando um papel tem linha automática (espelho da
 * revisão do gestor) E linha manual, só some a que estiver zerada (t_aa20c873):
 * - linha manual com valor nunca é escondida — calcular_distribuicao_venda() já a desconta do
 *   saldo da imobiliária, então escondê-la deixava a conta sem fechar;
 * - linha automática zerada some quando há linha manual com valor do mesmo papel;
 * - linha manual zerada (resíduo legado) continua escondida quando há automática do mesmo papel.
 * Comissões extras continuam visíveis porque carregam sale_commission_extra_id.
 */
export function visibleOccurrenceCommissions<T extends OccurrenceCommissionLike>(rows: T[]): T[] {
  const papeisAutomaticos = new Set(rows.filter(isAutomatica).map((row) => row.papel));
  const papeisManuaisComValor = new Set(
    rows.filter((row) => isManualDescontada(row) && temValor(row)).map((row) => row.papel),
  );

  return rows.filter((row) => {
    if (row.sale_commission_extra_id) return true;
    if (isAutomatica(row)) return temValor(row) || !papeisManuaisComValor.has(row.papel);
    return temValor(row) || !papeisAutomaticos.has(row.papel);
  });
}

/**
 * Mesmo filtro de calcular_distribuicao_venda() (migration 20260923160000) para as comissões
 * manuais da Ocorrência que saem do saldo da imobiliária: managed_by_sale = false, sem
 * sale_commission_extra_id e sem sem_cadastro_confirmado.
 */
export function comissoesManuaisDescontadas<T extends OccurrenceCommissionLike>(rows: T[]): T[] {
  return rows.filter(isManualDescontada);
}

/**
 * Linha manual (descontada da imobiliária) cujo papel já tem linha automática vinda da revisão
 * do gestor (Resumo). "Sem cadastro / parceiro externo" não sai da imobiliária, então não avisa.
 */
export function manualRepetePapelAutomatico<T extends OccurrenceCommissionLike>(
  rows: T[],
  row: T,
): boolean {
  return (
    isManualDescontada(row) &&
    rows.some((other) => isAutomatica(other) && other.papel === row.papel)
  );
}
