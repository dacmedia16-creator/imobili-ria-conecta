// "Cancelar envio e corrigir" da captação (SPEC t_b5013681, cartão t_56fe674e). Sem Deno: usado pela edge
// clicksign-manage (servidor) e pela tela (mesma regra para travar o botão). O banco confere de novo
// (clicksign_capture_canceled_corrigir).

export const MOTIVO_CORRIGIR_MIN = 5;
export const MOTIVO_CORRIGIR_MAX = 200;

/** CPF com ou sem pontuação (11 dígitos seguidos também). */
const CPF_RE = /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/;

/** R2: motivo obrigatório, 5 a 200 caracteres, sem e-mail nem CPF. null = válido. */
export function motivoCorrigirErro(raw: unknown): string | null {
  const m = typeof raw === "string" ? raw.trim() : "";
  if (m.length < MOTIVO_CORRIGIR_MIN)
    return `Escreva o motivo da correção (mínimo ${MOTIVO_CORRIGIR_MIN} caracteres).`;
  if (m.length > MOTIVO_CORRIGIR_MAX)
    return `Motivo muito longo (máximo ${MOTIVO_CORRIGIR_MAX} caracteres).`;
  if (m.includes("@") || CPF_RE.test(m))
    return "Não escreva e-mail nem CPF no motivo: diga só o que está errado.";
  return null;
}

/** Textos da tela e do servidor (sem jargão: "envio", nunca "envelope"). */
export const CORRIGIR_TEXTOS = {
  aviso:
    "O envio atual será cancelado na Clicksign. Depois de corrigir, gere o PDF e envie de novo: todos recebem um link novo.",
  jaAssinou: "Já há assinatura neste contrato; não dá para cancelar o envio. Fale com o gestor.",
  assinadoAnexado: "Já existe contrato assinado anexado.",
  ja: "Este envio já foi cancelado. A captação está para correção.",
  sucesso: "Envio cancelado. Corrija os dados e envie de novo.",
  falhaClicksign: "A Clicksign não confirmou o cancelamento. Nada mudou; tente de novo.",
  falhaConsulta: "Não foi possível consultar a Clicksign agora. Nada mudou; tente de novo.",
  registroFalhou:
    "Cancelado na Clicksign, mas o registro no ADM MAX falhou. Toque de novo em “Cancelar envio e corrigir”; se continuar, avise o suporte.",
  envioMudou: "Este envio mudou enquanto a janela estava aberta. Confira a tela e tente de novo.",
  devolverBloqueado:
    "Há um envio em andamento na Clicksign. Para devolver, use “Cancelar envio e corrigir”.",
  devolverPecaQuemEnviou:
    "Há um envio em andamento na Clicksign. Para devolver, peça a quem enviou (ou ao corretor captador) para usar “Cancelar envio e corrigir”.",
  devolverSending:
    "O envio para a Clicksign ainda não foi confirmado. Aguarde alguns minutos e use “Conferir na Clicksign” antes de devolver.",
  devolverSendingAguarde:
    "O envio para a Clicksign ainda não foi confirmado. Aguarde alguns minutos e atualize a página antes de devolver.",
  devolverAssinado:
    "Já há assinatura neste contrato. Não dá para cancelar o envio nem devolver a captação; fale com o gestor.",
} as const;

/** Prefixo gravado no histórico (exclusive_history.detail) pelo banco. */
export const DETALHE_CORRIGIR_PREFIXO = "Cancelado para correção: ";
