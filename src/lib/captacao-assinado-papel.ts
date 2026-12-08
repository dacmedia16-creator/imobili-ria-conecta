/**
 * B1 (cartão t_2f8dfddf, Denis 08/12/2026): na captação NORMAL que foi para a assinatura no papel ("Manual – papel"),
 * o captador ou o gestor da captação anexa o contrato assinado com a data, e a captação é aprovada na hora.
 * Regras da tela iguais às do banco (exclusive_pode_anexar_papel / exclusive_anexar_assinado_papel). O banco sempre
 * decide de novo; aqui só mostramos o cartão para quem pode e explicamos o erro com uma saída.
 */
import { erroDataAssinatura } from "./captacao-sem-aprovacao";

/** Opções do cartão "Como vai ser assinado?" na captação normal (EscolhaAssinaturaVenda). */
export const OPCOES_ASSINATURA_CAPTACAO = ["clicksign", "manual"] as const;
export type OpcaoAssinaturaCaptacao = (typeof OPCOES_ASSINATURA_CAPTACAO)[number];

/**
 * Caminho de cada opção até a aprovação (o banco aprova sozinho no último passo). Toda opção oferecida PRECISA ter um
 * caminho: foi a falta do caminho do papel (PR3b) que deixou captações presas em "Aguardando assinatura manual".
 */
export const CAMINHO_ATE_APROVACAO: Record<OpcaoAssinaturaCaptacao, readonly string[]> = {
  clicksign: [
    "exclusive_transition('assinatura') via clicksign-send",
    "clicksign_attach_signed (webhook: todos assinaram)",
    "exclusive_aprovar_auto('clicksign')",
  ],
  manual: [
    "exclusive_transition('assinatura')",
    "exclusive_anexar_assinado_papel (cartão Anexar contrato assinado)",
    "exclusive_aprovar_auto('papel')",
  ],
};

export type SituacaoPapel = {
  manual: boolean;
  status: string;
  archived: boolean;
  /** Há envelope Clicksign em envio/assinatura (sending/running). */
  envelopeAtivo: boolean;
  /** O usuário é o captador desta captação. */
  captador: boolean;
  /** Gestor/TL/ADM (o banco confere se gere ESTA captação). */
  gestor: boolean;
  /** Já há contrato assinado válido anexado. */
  temAssinado: boolean;
};

/** Mostra o cartão "Anexar contrato assinado" (mesma regra de exclusive_pode_anexar_papel). */
export function mostraCartaoPapel(s: SituacaoPapel): boolean {
  return (
    !s.manual &&
    !s.archived &&
    s.status === "em_assinatura" &&
    !s.envelopeAtivo &&
    !s.temAssinado &&
    (s.captador || s.gestor)
  );
}

export type ArquivoPapel = { type: string; size: number } | null;

/** O que falta para enviar (null = pode enviar). PDF de até 16 MB + data válida. */
export function bloqueioAnexoPapel(p: {
  arquivo: ArquivoPapel;
  data: string;
  hoje: string;
}): string | null {
  if (!p.arquivo) return "Escolha o PDF do contrato assinado.";
  if (p.arquivo.type !== "application/pdf") return "O contrato assinado precisa ser PDF.";
  if (p.arquivo.size <= 0 || p.arquivo.size > 16 * 1024 * 1024) return "Envie um PDF de até 16 MB.";
  return erroDataAssinatura(p.data, p.hoje);
}

/**
 * Mensagem simples do erro do banco + a saída. Quando a anexação no papel não é mais possível (Clicksign em
 * andamento, etapa mudou, sem permissão), a saída é usar a Clicksign ou falar com o gestor.
 */
export function mensagemErroPapel(erro: string): { texto: string; saida: string | null } {
  const e = erro || "";
  if (/futura|2000|Informe a data/i.test(e))
    return {
      texto: "Confira a data de assinatura: não pode ser futura nem antes de 2000.",
      saida: null,
    };
  if (/Arquivo ausente|formato inválido|PDF/i.test(e))
    return { texto: "O arquivo não foi aceito. Envie o contrato assinado em PDF.", saida: null };
  if (/Gere o PDF/i.test(e))
    return {
      texto: "Esta captação ainda não tem o PDF para assinatura.",
      saida: "Peça ao gestor para gerar o PDF ou trocar para a Clicksign.",
    };
  if (/Clicksign em andamento|não pode ser anexado agora|row-level security/i.test(e))
    return {
      texto:
        "Não deu para anexar agora: a captação pode estar na Clicksign ou ter mudado de etapa.",
      saida:
        'Atualize a página. Se ainda aparecer "Trocar para Clicksign", use esse botão; senão, fale com o gestor.',
    };
  if (/não disponível/i.test(e))
    return { texto: "Você não tem acesso a esta captação.", saida: "Fale com o gestor da equipe." };
  return {
    texto: e || "Não foi possível anexar o contrato.",
    saida: 'Tente de novo ou use "Trocar para Clicksign".',
  };
}
