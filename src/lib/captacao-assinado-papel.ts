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
 * O que a pessoa consegue fazer na tela, para a saída do erro nunca mandar clicar num botão que ela não tem.
 * - podeTrocarClicksign: o botão "Trocar para Clicksign" aparece para ela (ClicksignEnvio: podeTrocarCaptacaoParaClicksign).
 * - gestor: gere a captação (gestor/TL da equipe ou admin).
 * - podeDevolver: o cartão "Conferência do gestor" (com o botão "Devolver") aparece para ela NESTA etapa
 *   (em_assinatura). É a única forma de refazer o PDF para assinatura: devolvida -> corretor reenvia -> o PDF é gerado.
 */
export type SaidasPapel = { podeTrocarClicksign: boolean; gestor: boolean; podeDevolver?: boolean };

/** Saída quando o papel não serve mais (etapa mudou, Clicksign ativa) — só o que a pessoa pode usar. */
function saidaSemPapel(s: SaidasPapel): string {
  if (s.podeTrocarClicksign)
    return 'Atualize a página. Se ainda aparecer "Trocar para Clicksign", use esse botão.';
  if (s.gestor) return "Atualize a página e veja a etapa da captação.";
  return "Atualize a página. Se continuar, peça ao gestor da equipe para conferir a captação.";
}

/**
 * Mensagem simples do erro do banco + a saída que ESTA pessoa pode usar (ver SaidasPapel). A ordem importa: o erro
 * "Gere o PDF para assinatura…" contém "PDF" e não pode cair no ramo do arquivo recusado.
 */
export function mensagemErroPapel(
  erro: string,
  s: SaidasPapel = { podeTrocarClicksign: false, gestor: false },
): { texto: string; saida: string | null } {
  const e = erro || "";
  if (/Gere o PDF/i.test(e))
    // Em em_assinatura o cartão "Gerar PDF para assinatura" NÃO aparece (só em 'enviada') e o banco não aceita o PDF
    // gerado nesta etapa. A recuperação real é devolver a captação (motivo obrigatório) para o PDF ser refeito.
    return {
      texto: "Esta captação ainda não tem o PDF para assinatura gerado no sistema.",
      saida: s.podeDevolver
        ? 'Escreva o motivo e toque em "Devolver" no cartão "Conferência do gestor". Quando a captação voltar, gere o PDF, escolha "Manual – papel" e anexe de novo.'
        : "Peça ao gestor da equipe (ou ao administrador) para devolver a captação e gerar o PDF de novo. Depois anexe o contrato assinado.",
    };
  if (/Informe a data|futura|01\/01\/2000/i.test(e))
    return {
      texto: "Confira a data de assinatura: não pode ser futura nem antes de 2000.",
      saida: "Corrija a data e envie de novo.",
    };
  if (/Arquivo grande demais|Arquivo vazio/i.test(e))
    return {
      texto: e.trim(),
      saida: "Escolha o PDF do contrato assinado (até 16 MB) e envie de novo.",
    };
  if (/Arquivo ausente|formato inválido|PDF de até|precisa ser PDF|Formato não aceito/i.test(e))
    return {
      texto: "O arquivo não foi aceito.",
      saida: "Escolha de novo o PDF do contrato assinado (até 16 MB) e envie.",
    };
  if (/No cadastro manual/i.test(e))
    return {
      texto: "Esta captação é um cadastro manual: o contrato assinado entra antes do envio.",
      saida: "Atualize a página.",
    };
  if (
    /Clicksign em andamento|não pode ser anexado agora|row-level security|mudou de etapa/i.test(e)
  )
    return {
      texto:
        "Não deu para anexar agora: a captação pode estar na Clicksign ou ter mudado de etapa.",
      saida: saidaSemPapel(s),
    };
  if (/não disponível/i.test(e))
    return {
      texto: "Você não tem acesso a esta captação.",
      saida: "Peça ao gestor da equipe para anexar o contrato.",
    };
  return {
    texto: "Não foi possível anexar o contrato agora.",
    saida: s.podeTrocarClicksign
      ? 'Tente de novo. Se continuar, use "Trocar para Clicksign".'
      : "Tente de novo. Se continuar, peça ao gestor da equipe para anexar.",
  };
}
