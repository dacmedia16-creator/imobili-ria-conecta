// Previsão de recebimento da comissão: Resumo × Ocorrência (t_8f18d797).
// A previsão fica na venda (Resumo) e na Ocorrência (etapa 5). Depois que a Ocorrência existe, é a dela que o
// Finalizar confere (validar_previsao_recebimento). Editar no Resumo nessa fase grava só na venda e não chega à
// Ocorrência; por isso o Resumo passa a mostrar a previsão só para leitura, com atalho para a etapa 5.
// Só tela: regra de cálculo, banco e RLS continuam iguais.
import { formatBRL } from "@/lib/formato-moeda";
import { errorCode, errorRawMessage, mensagemErro } from "@/lib/errors";

/** Id do quadro "Previsão de recebimento da comissão" na etapa Ocorrência (alvo do atalho). */
export const ALVO_PREVISAO_OCORRENCIA = "ocorrencia-previsao-recebimento";

export const AVISO_PREVISAO_NA_OCORRENCIA = "A previsão agora é editada na Ocorrência (etapa 5)";

/** Antes da Ocorrência existir vale a regra de hoje (editableComissao); depois, o Resumo só mostra. */
export function previsaoEditavelNoResumo(
  editableComissao: boolean,
  temOcorrencia: boolean,
): boolean {
  return editableComissao && !temOcorrencia;
}

const numero = (s: string) => Number(s.replace(/\s/g, ""));

const RE_DIFERENTE =
  /Previsão de recebimento \(R\$ (-?[\d.]+)\) não bate com a comissão própria da Ocorrência \(R\$ (-?[\d.]+)/;
const RE_VAZIA = /Previsão de recebimento não informada[^;]*?R\$ (-?[\d.]+)/;

export type ErroFinalizar = { titulo: string; descricao?: string; previsao: boolean };

// O gatilho junta todas as pendências numa frase ("…desta venda: A; B"). As que não são da previsão
// continuam aparecendo, para a mensagem nova não esconder outro motivo de recusa.
function outrasPendencias(raw: string): string {
  const corpo = raw.includes(": ") ? raw.slice(raw.indexOf(": ") + 2) : raw;
  return corpo
    .split("; ")
    .map((s) => s.trim())
    .filter((s) => s && !/^Previsão de recebimento/.test(s))
    .join("; ");
}

function comOutras(texto: string, raw: string): string {
  const outras = outrasPendencias(raw);
  return outras ? `${texto} Também falta resolver: ${outras}` : texto;
}

/**
 * Mensagem do Finalizar. Quando o banco recusa (23514) porque a soma das parcelas previstas é diferente da
 * comissão própria da Ocorrência, mostra os dois valores e onde corrigir. Qualquer outro erro segue o tradutor
 * único (mensagemErro), sem mudança.
 */
export function mensagemErroFinalizar(error: unknown): ErroFinalizar {
  const raw = errorRawMessage(error);
  const code = errorCode(error);
  if (!code || code === "23514") {
    const onde =
      'Ajuste as parcelas no quadro "Previsão de recebimento da comissão", na etapa 5. Ocorrência, e finalize de novo.';
    const dif = RE_DIFERENTE.exec(raw);
    if (dif) {
      const soma = numero(dif[1]);
      const comissao = numero(dif[2]);
      return {
        titulo: `A soma das parcelas previstas (${formatBRL(soma)}) é diferente da comissão própria da Ocorrência (${formatBRL(comissao)}).`,
        descricao: comOutras(
          `${onde} A soma precisa ser igual a ${formatBRL(comissao)} (já sem a parte da parceria externa). A previsão do Resumo da venda não vale mais nesta fase.`,
          raw,
        ),
        previsao: true,
      };
    }
    const vazia = RE_VAZIA.exec(raw);
    if (vazia) {
      const comissao = numero(vazia[1]);
      return {
        titulo: `Nenhuma parcela prevista na Ocorrência (R$ 0,00), mas a comissão própria é ${formatBRL(comissao)}.`,
        descricao: comOutras(`${onde} A soma precisa ser igual a ${formatBRL(comissao)}.`, raw),
        previsao: true,
      };
    }
  }
  return { titulo: mensagemErro(error), previsao: false };
}
