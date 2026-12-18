// Locação — regras puras da seção "Prazo e vencimento" da Documentação (t_0ee44044, tópico 6238).
// Mesmos dados de antes: `dia_vencimento` e `isencao_multa_meses` (o mesmo valor que a montagem lê).

/** Dias oferecidos em botão; qualquer outro dia de 1 a 28 vai por "Outro". */
export const DIAS_VENCIMENTO = [5, 10, 15, 20, 25] as const;

/** Meses de isenção que já vêm preenchidos ao escolher "Sim" (a cláusula do modelo só vale com 12). */
export const ISENCAO_PADRAO_MESES = "12";

export const MSG_DIA_INVALIDO = "Digite um dia de 1 a 28.";
export const MSG_ISENCAO_INVALIDA = "Digite os meses (número inteiro).";

/** Botão marcado para o dia salvo: um dos cinco, "outro" (valor fora dos botões) ou nenhum. */
export function botaoVencimento(valor: string | undefined): string | "outro" | "" {
  const v = (valor ?? "").trim();
  if (!v) return "";
  return (DIAS_VENCIMENTO as readonly number[]).map(String).includes(v) ? v : "outro";
}

/** Dia digitado em "Outro": só vale 1 a 28. */
export const diaOutroOk = (t: string) => /^\d{1,2}$/.test(t.trim()) && +t >= 1 && +t <= 28;

/** Isenção: valor salvo => "sim" (com o número salvo, mesmo ≠ 12); vazio => ainda sem resposta. */
export const isencaoSalva = (valor: string | undefined): "sim" | "" =>
  (valor ?? "").trim() ? "sim" : "";

/** Valor a gravar ao escolher Sim (mantém o que já havia) ou Não (vazio = contrato sem cláusula de isenção). */
export const valorAoEscolherIsencao = (sim: boolean, atual: string | undefined): string =>
  sim ? (atual ?? "").trim() || ISENCAO_PADRAO_MESES : "";

export const isencaoMesesOk = (t: string) => /^\d{1,3}$/.test(t.trim());
