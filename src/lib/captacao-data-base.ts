/**
 * Data base da captação manual (aprovação automática, SPEC t_29c5d321 seção 2; regra CONFIRMADA por Denis em 08/12).
 * PONTO ÚNICO da regra: o banco não decide a data, só guarda `data_base` + `data_fonte` calculados aqui.
 * - "ultima_assinatura_registro" (vigente): PDF com registro de assinaturas -> data da ÚLTIMA assinatura do
 *   registro (mesmo critério da Clicksign). A data do corpo do contrato só vale para papel/foto, ou seja, com
 *   ausência CONFIRMADA de registro. Registro presente sem data confiável (incompleto) ou falha de leitura do
 *   PDF NÃO são papel: ficam sem data base (o banco marca a trava a).
 * - "corpo_contrato" (alternativa): a data do corpo vale primeiro; o registro só quando o corpo não tem data.
 * Trocar a regra = mudar a constante abaixo + o teste dela.
 */
export type RegraDataBase = "ultima_assinatura_registro" | "corpo_contrato";
export const REGRA_DATA_BASE: RegraDataBase = "ultima_assinatura_registro";

export type FonteData = "registro" | "corpo";

/**
 * Resultado da procura pelo registro de assinaturas eletrônico no arquivo:
 * - "ausente": confirmado que NÃO há registro (foto/papel, ou PDF lido sem marca de assinatura eletrônica).
 *   Só neste estado a data do corpo vale na regra vigente.
 * - "incompleto": o registro existe, mas sem data confiável (envelope não finalizado, data inválida).
 * - "falha_leitura": o PDF não pôde ser lido no servidor (o leitor falhou). Não é papel nem foto.
 */
export type EstadoRegistro = "ausente" | "incompleto" | "falha_leitura";

export function escolherDataBase(
  leitura: {
    data_registro?: string | null;
    data_corpo?: string | null;
    estado_registro?: EstadoRegistro | null;
  },
  regra: RegraDataBase = REGRA_DATA_BASE,
): { data_base: string | null; data_fonte: FonteData | null } {
  const reg = leitura.data_registro || null;
  const corpo = leitura.data_corpo || null;
  if (regra === "ultima_assinatura_registro") {
    if (reg) return { data_base: reg, data_fonte: "registro" };
    // Corpo só para papel/foto (ausência confirmada de registro). Registro incompleto ou falha de
    // leitura ficam sem data base — nunca caem no corpo como se fossem papel.
    if (corpo && (leitura.estado_registro ?? "ausente") === "ausente")
      return { data_base: corpo, data_fonte: "corpo" };
    return { data_base: null, data_fonte: null };
  }
  // Regra alternativa: o corpo vale primeiro; o registro só quando o corpo não tem data.
  if (corpo) return { data_base: corpo, data_fonte: "corpo" };
  if (reg) return { data_base: reg, data_fonte: "registro" };
  return { data_base: null, data_fonte: null };
}
