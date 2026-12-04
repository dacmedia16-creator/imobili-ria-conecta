// "Conecte seus portais" (t_c149cd68): entrada no ADM MAX da janela segura de login nos portais.
// A tela "Conexões dos portais" (/conexoes-portais, PR #497) aponta o botão Reconectar para
// connectPortalHref(portal). Esta tela não duplica a lista de status: só abre a janela e mostra as janelas recentes.
export const PORTALS = ["zap", "imovelweb", "cliqueimudei", "chavesnamao"] as const;
export type PortalConnector = (typeof PORTALS)[number];

export const CONNECT_PORTAL_PATH = "/conectar-portal";

export function portalFromSearch(value: unknown): PortalConnector | null {
  return typeof value === "string" && PORTALS.includes(value as PortalConnector)
    ? (value as PortalConnector)
    : null;
}
export function connectPortalHref(portal: PortalConnector): string {
  return `${CONNECT_PORTAL_PATH}?portal=${portal}`;
}
/**
 * Portais cuja janela segura ainda não abre (t_b76e1142). Hoje vazio: o Chaves na Mão saiu daqui
 * quando a janela dele passou a sair pelo proxy (#502, t_57b1a6d2; liberado em t_5f3c25cc).
 */
export const PORTAL_WINDOW_UNAVAILABLE: Partial<Record<PortalConnector, string>> = {};
export function portalLabel(portal: PortalConnector): string {
  return {
    zap: "Zap / Canal Pro",
    imovelweb: "Imovelweb",
    cliqueimudei: "Cliquei Mudei",
    chavesnamao: "Chaves na Mão",
  }[portal];
}
/** Só HTTPS. Em `vite dev` (allowLocalHttp) aceita http://127.0.0.1 para testes locais sem portal real. */
export function safeConnectorOrigin(
  raw: string | undefined,
  allowLocalHttp = false,
): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = allowLocalHttp && url.protocol === "http:" && url.hostname === "127.0.0.1";
    return (url.protocol === "https:" || local) &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

export type TicketStatus = "issued" | "claimed" | "collecting" | "done" | "failed" | "revoked";
export type PortalTicket = {
  id: string;
  portal: PortalConnector;
  status: TicketStatus;
  issued_at: string;
  completed_at: string | null;
  listings_updated: number | null;
  /** Código fixo do motivo da falha (migration 20261204060000); nunca texto do portal. */
  failure_reason?: string | null;
};
/** Teto do proxy do Chaves na Mão atingido (t_57203a51). Mesmo texto da janela segura. */
export const PORTAL_DAILY_LIMIT_LABEL = "Limite diário do Chaves na Mão atingido. Tente amanhã.";
/** Teto por execução do proxy: só zera na próxima leitura automática, não à meia-noite. Mesmo texto da janela. */
export const PORTAL_EXEC_LIMIT_LABEL =
  "Limite de uso do Chaves na Mão atingido por agora. Tente de novo depois da próxima leitura automática (segunda ou quinta).";
/** Janela ainda pode ser encerrada pelo admin (botão revogar). */
export function ticketIsActive(t: Pick<PortalTicket, "status">): boolean {
  return t.status === "issued" || t.status === "claimed" || t.status === "collecting";
}
export function ticketStatusLabel(
  t: Pick<PortalTicket, "status" | "listings_updated" | "failure_reason">,
): string {
  if (t.status === "failed" && t.failure_reason === "limite_diario_proxy")
    return PORTAL_DAILY_LIMIT_LABEL;
  if (t.status === "failed" && t.failure_reason === "limite_execucao_proxy")
    return PORTAL_EXEC_LIMIT_LABEL;
  switch (t.status) {
    case "issued":
      return "Link criado, aguardando abrir";
    case "claimed":
      return "Janela aberta, aguardando login";
    case "collecting":
      return "Lendo anúncios agora";
    case "done":
      return `Pronto, ${t.listings_updated ?? 0} anúncios atualizados`;
    case "failed":
      return "Não concluída (números anteriores mantidos)";
    case "revoked":
      return "Encerrada";
  }
}

// Janela desligada enquanto a implantação HTTPS não for aprovada ("pode publicar" do Denis).
export const PORTAL_CONNECTOR_ORIGIN = safeConnectorOrigin(
  import.meta.env.VITE_PORTAL_CONNECTOR_ORIGIN as string | undefined,
  import.meta.env.DEV === true,
);
