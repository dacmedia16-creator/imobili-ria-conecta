/**
 * Avisos de WhatsApp ao corretor da locação (t_8f09d406, item 7). Parte pura (testável): monta o texto e decide
 * se o aviso pode sair. O envio em si fica em locacao-avisos.server.ts (servidor, mesmo ZionTalk das vendas).
 */
export type EventoAvisoLocacao =
  | "minuta_enviada"
  | "pendencia"
  | "ajuste"
  | "devolvida"
  | "andamento"
  // t_c3ea1b18: vistoria (lembrete na véspera, ~2 h antes e laudo registrado).
  | "vistoria_vespera"
  | "vistoria_2h"
  | "vistoria_concluida"
  // t_4110c949: pedido de troca de garantia (vai ao setor de contratos) e recusa do pedido (vai ao corretor).
  | "troca_pedida"
  | "troca_recusada";

export const TITULO_AVISO_LOCACAO: Record<EventoAvisoLocacao, string> = {
  minuta_enviada: "Minuta para conferir",
  pendencia: "Pendencia na locacao",
  ajuste: "Minuta em ajuste",
  devolvida: "Locacao devolvida",
  andamento: "Andamento aguardando voce",
  vistoria_vespera: "Vistoria agendada",
  vistoria_2h: "Vistoria em 2 horas",
  vistoria_concluida: "Vistoria concluida",
  troca_pedida: "Pedido de troca de garantia",
  troca_recusada: "Pedido de troca recusado",
};

/**
 * F2A (t_cb2d39b9): avisos de mudança de VEZ do ciclo P3, gerados pelo banco (F1 `loc_ciclo.aviso`) com texto
 * fixo, sem motivo livre. `correcao_pre` vai ao titular ativo da LOC após a reativação; `reenvio_pre` às gestoras
 * habilitadas, só depois do reenvio confirmado. Só o consumidor interno (rodada do pg_cron) os transporta: a aba
 * aberta nunca os consome.
 */
export const EVENTOS_VEZ_LOCACAO = ["correcao_pre", "reenvio_pre"] as const;
export type EventoVezLocacao = (typeof EVENTOS_VEZ_LOCACAO)[number];
export const TITULO_VEZ_LOCACAO: Record<EventoVezLocacao, string> = {
  correcao_pre: "Corrigir a pre-analise",
  reenvio_pre: "Pre-analise reenviada",
};
/** Mesmo texto fixo gravado pelo F1 (`loc_ciclo.aviso`). Nunca leva o motivo da reprovação. */
export const TEXTO_VEZ_LOCACAO: Record<EventoVezLocacao, string> = {
  correcao_pre: "Reaberta na Pré-análise. Corrija os dados e reenvie à gestora.",
  reenvio_pre: "Pré-análise reenviada. Confira para decidir.",
};
export function eventoDeVez(evento: unknown): evento is EventoVezLocacao {
  return (EVENTOS_VEZ_LOCACAO as readonly unknown[]).includes(evento);
}

/**
 * Trava do envio (t_3194d2d4): os avisos de locação só saem com a variável do Worker
 * `LOCACAO_AVISOS_WHATSAPP` igual a "on". Ausente ou qualquer outro valor = DESLIGADO:
 * os avisos ficam "pendente" na fila e nada é enviado. Não mexe nos avisos de vendas.
 * Religar só com autorização do Denis (ver docs/locacao-avisos-whatsapp-religar.md).
 */
export function avisosLocacaoLigados(valor: string | undefined | null): boolean {
  return valor === "on";
}

/** Máximo de avisos enviados por chamada (sem envio em massa). Igual ao limite do banco. */
export const MAX_AVISOS_POR_CHAMADA = 5;

export type AvisoReservado = {
  aviso_id: string;
  evento: EventoAvisoLocacao | EventoVezLocacao;
  texto: string;
  codigo: string;
  endereco: string | null;
  telefone: string | null;
  ativo: boolean;
  quer_whatsapp: boolean;
  locacao_id: string;
};

export function textoAvisoLocacao(a: AvisoReservado, link: string): string {
  const titulo =
    (eventoDeVez(a.evento)
      ? TITULO_VEZ_LOCACAO[a.evento]
      : TITULO_AVISO_LOCACAO[a.evento as EventoAvisoLocacao]) ?? "Atualizacao na locacao";
  const linhas = [
    `*${titulo}*`,
    "",
    `Locacao: ${a.codigo}${a.endereco ? ` - ${a.endereco}` : ""}`,
    a.texto.trim().slice(0, 500),
    "",
    `Acesse: ${link}`,
  ];
  return linhas.join("\n");
}

/** Decide antes de chamar o ZionTalk: corretor inativo, sem telefone ou com WhatsApp desligado não recebe. */
export function motivoParaNaoEnviar(
  a: Pick<AvisoReservado, "ativo" | "quer_whatsapp">,
  telefone: string | null,
): string | null {
  if (!a.ativo) return "corretor inativo";
  if (!a.quer_whatsapp) return "WhatsApp desligado nas preferencias";
  if (!telefone) return "sem telefone";
  return null;
}
