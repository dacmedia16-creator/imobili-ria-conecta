/**
 * Textos da captação quando quem capta é o próprio gestor/team leader (t_489c7e76, diagnóstico
 * t_1db6efed item 5A). Só tela: a regra de envio continua em captacaoDoProprioGestor e no banco.
 * "Hub pensado para o corretor": com a captação própria, nenhum texto manda "enviar ao gestor".
 */
import type { Capture, CaptureStatus } from "./exclusive-captures";
import { captacaoDoProprioGestor, SELO_ETAPA } from "./captacoes-painel";

/**
 * Captação própria do gestor/TL, INCLUINDO o cadastro manual dele (só para textos).
 * captacaoDoProprioGestor deixa o manual de fora porque ele não gera PDF; aqui o manual entra.
 */
export function captacaoPropriaGestorTexto(
  c: Pick<Capture, "captor_id"> | null | undefined,
  userId: string | null | undefined,
  gestor: boolean,
): boolean {
  return gestor && !!c && !!userId && c.captor_id === userId;
}

/** Passo final do cadastro manual: o "Enviar" já aprova (PR3b), para todos. */
export const ROTULO_PASSO_MANUAL_ENVIO = "Envio e aprovação";

/** Destino do envio nos textos de documentos ("sem eles não dá para enviar ao gestor"). */
export function destinoEnvio(propria: boolean): string {
  return propria ? "enviar" : "enviar ao gestor";
}

/** Final da prévia do contrato (cartão no passo Revisão e diálogo da prévia). */
export function textoPdfOficial(propria: boolean): string {
  return propria
    ? "O PDF oficial é gerado no envio."
    : "O PDF oficial é gerado pelo gestor depois do envio.";
}

/** Cartão "Gerar PDF para assinatura" (captação enviada, PDF ainda a gerar ou regerar). */
export function textoGerarPdfAssinatura(propria: boolean): string {
  return propria
    ? "Gere o PDF para assinatura: só o contrato e o Plano de Marketing, sem os documentos anexados."
    : "Confira os dados enviados pelo corretor e gere o PDF para assinatura: só o contrato e o Plano de Marketing, sem os documentos anexados. Só gestor, team leader ou ADM pode gerar.";
}

/** Cadastro manual com o contrato anexado: o envio aprova na hora (vale para todos). */
export const TEXTO_MANUAL_ENVIO =
  "Contrato assinado anexado. Ao enviar, a captação é aprovada na hora: passa a contar como assinada, entra no mapa e no alerta de vencimento.";

/** Título e botão do envio no passo Revisão. */
export function textoBotaoEnvio(p: { proprioGestor: boolean; manual: boolean; dirty: boolean }) {
  if (p.proprioGestor)
    return p.dirty
      ? "Salvar, enviar e gerar PDF para assinatura"
      : "Enviar e gerar PDF para assinatura";
  if (p.manual) return p.dirty ? "Salvar, enviar e aprovar" : "Enviar e aprovar";
  return p.dirty ? "Salvar e enviar ao gestor" : "Enviar ao gestor";
}

export function tituloCartaoEnvio(p: { proprioGestor: boolean; manual: boolean }): string {
  if (p.proprioGestor) return "Enviar e gerar PDF para assinatura";
  if (p.manual) return "Enviar e aprovar";
  return "Enviar ao gestor";
}

/** As duas saídas da captação própria no passo Revisão (escolha clara pedida por Denis). */
export const OPCAO_ASSINAR_SISTEMA = {
  titulo: "Assinar pelo sistema (Clicksign)",
  texto:
    "Clique em enviar: o PDF para assinatura é gerado na hora e você manda pela Clicksign. Quando todos assinarem, a captação é aprovada sozinha.",
} as const;

export const OPCAO_JA_ASSINADO = {
  titulo: "Já tenho assinado",
  texto:
    "Contrato já assinado no papel? Use “Cadastrar exclusividade já assinada” na lista de captações: anexe o PDF ou a foto, confira e envie. A captação é aprovada no envio.",
} as const;

/** Rótulo da escolha Clicksign depois do envio (mesmo nome da opção do passo Revisão). */
export const TITULO_ESCOLHA_CLICKSIGN = OPCAO_ASSINAR_SISTEMA.titulo;

/** Pendências opcionais do cadastro manual. */
export function textoPendenciaManual(propria: boolean): string {
  return propria
    ? "Confira o que foi lido do contrato e complete o que faltar. Nada aqui é obrigatório; o que ficar vazio aparece como pendência."
    : "Confira o que foi lido do contrato e complete o que faltar. Nada aqui é obrigatório; o que ficar vazio aparece como pendência para o gestor.";
}

/** Aviso de captação ativa no mesmo endereço. */
export function textoConfiraConflito(propria: boolean): string {
  return propria
    ? "Confira antes de seguir com esta captação."
    : "Confira com o gestor antes de seguir com esta captação.";
}

/** Cartão "Conferência do gestor" (passo de aprovação): não aparece na captação própria. */
export function mostraConferenciaGestor(p: { mostraCartao: boolean; proprioGestor: boolean }) {
  return p.mostraCartao && !p.proprioGestor;
}

/** Selo da lista: captação própria `enviada` não está "Com o gestor", está pronta para assinar. */
export const SELO_PRONTA_ASSINATURA = {
  texto: "Pronta para assinatura",
  classe: "bg-sky-100 text-sky-800",
} as const;

export function seloEtapaCaptacao(
  c: Pick<Capture, "status" | "captor_id" | "manual">,
  userId: string | null | undefined,
  gestor: boolean,
): { texto: string; classe: string } {
  if (c.status === ("enviada" as CaptureStatus) && captacaoDoProprioGestor(c, userId, gestor))
    return SELO_PRONTA_ASSINATURA;
  return SELO_ETAPA[c.status];
}

/** Dica do botão "Cadastrar exclusividade já assinada" na lista: o envio aprova (PR3b). */
export const DICA_CADASTRO_MANUAL =
  "Contrato assinado no papel: envie o PDF ou a foto, confira e envie. A captação é aprovada no envio.";
