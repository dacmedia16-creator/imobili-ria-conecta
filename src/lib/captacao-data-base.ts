/**
 * Data base da captação manual (aprovação automática, SPEC t_29c5d321 seção 2; regra CONFIRMADA por Denis em 08/12).
 * PONTO ÚNICO da regra: o banco não decide a data, só guarda `data_base` + `data_fonte` calculados aqui.
 * - "ultima_assinatura_registro" (vigente): PDF com registro de assinaturas -> data da ÚLTIMA assinatura do
 *   registro (mesmo critério da Clicksign); papel/foto sem registro -> data escrita no corpo do contrato.
 * - "corpo_contrato" (alternativa): a data do corpo vale primeiro; o registro só quando o corpo não tem data.
 * Trocar a regra = mudar a constante abaixo + o teste dela.
 */
export type RegraDataBase = "ultima_assinatura_registro" | "corpo_contrato";
export const REGRA_DATA_BASE: RegraDataBase = "ultima_assinatura_registro";

export type FonteData = "registro" | "corpo";

export function escolherDataBase(
  leitura: { data_registro?: string | null; data_corpo?: string | null },
  regra: RegraDataBase = REGRA_DATA_BASE,
): { data_base: string | null; data_fonte: FonteData | null } {
  const reg = leitura.data_registro || null;
  const corpo = leitura.data_corpo || null;
  const ordem: Array<[FonteData, string | null]> =
    regra === "ultima_assinatura_registro"
      ? [
          ["registro", reg],
          ["corpo", corpo],
        ]
      : [
          ["corpo", corpo],
          ["registro", reg],
        ];
  for (const [fonte, data] of ordem) if (data) return { data_base: data, data_fonte: fonte };
  return { data_base: null, data_fonte: null };
}
