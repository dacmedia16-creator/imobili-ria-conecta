// Regras puras do aviso; o job server-side é o único chamador do envio.
import { normalizePhone, paraWhatsapp } from "./sale-notifications.functions";

export const PORTALS = ["zap", "imovelweb", "cliqueimudei", "chavesnamao"] as const;
export type Portal = (typeof PORTALS)[number];
export const PORTAL_NAMES: Record<Portal, string> = {
  zap: "Zap / Canal Pro",
  imovelweb: "Imovelweb",
  cliqueimudei: "Cliquei Mudei",
  chavesnamao: "Chaves na Mão",
};
export type PortalConnection = {
  organization_id: string;
  portal: Portal;
  status: "unknown" | "connected" | "disconnected";
  last_checked_at: string;
  last_read_at: string | null;
  listings_count: number | null;
  expires_at: string | null;
  disconnected_at: string | null;
};
export function portalStatusLabel(
  p: Pick<PortalConnection, "status" | "expires_at">,
  now = new Date(),
): string {
  if (p.status === "unknown") return "Aguardando verificação";
  if (p.status === "disconnected") return "Desconectado";
  if (!p.expires_at) return "Conectado";
  const hours = Math.ceil((new Date(p.expires_at).getTime() - now.getTime()) / 3_600_000);
  return hours <= 0
    ? "Validade vencida — conferir conexão"
    : hours <= 24
      ? `Vence em ${hours} h`
      : "Conectado";
}
export type PortalRun = {
  portal: Portal;
  status: "ok" | "partial" | "failed";
  listings_ok: number | null;
  finished_at: string;
};
export type PortalTicketRow = {
  portal: Portal;
  status: string;
  issued_at: string;
  completed_at: string | null;
  listings_updated: number | null;
};
export type PortalSummary = {
  tone: "ok" | "warn" | "bad" | "none";
  label: string;
  lastOkAt: string | null;
  lastOkListings: number | null;
  lastAttemptAt: string | null;
};
/** Leitura com mais de 8 dias (a coleta é semanal) pede atenção. */
export const STALE_READ_MS = 8 * 86_400_000;
/**
 * Situação de um portal (t_b76e1142) com os dados que já existem: coletas (portal_collection_runs,
 * onde a janela "Conecte seus portais" também grava ao terminar) e janelas (portal_login_tickets).
 * portal_connections (PR #497) é opcional: só entra se existir no banco.
 */
export function summarizePortal(
  portal: Portal,
  runs: PortalRun[],
  tickets: PortalTicketRow[],
  connection: Pick<PortalConnection, "status" | "expires_at"> | null = null,
  now = new Date(),
): PortalSummary {
  const mine = runs
    .filter((r) => r.portal === portal)
    .sort((a, b) => b.finished_at.localeCompare(a.finished_at));
  const ok = mine.find((r) => r.status === "ok" || r.status === "partial") ?? null;
  const t = tickets
    .filter((x) => x.portal === portal)
    .map((x) => x.completed_at ?? x.issued_at)
    .sort()
    .reverse()[0];
  const lastAttemptAt = [mine[0]?.finished_at, t].filter(Boolean).sort().reverse()[0] ?? null;
  const base = {
    lastOkAt: ok?.finished_at ?? null,
    lastOkListings: ok?.listings_ok ?? null,
    lastAttemptAt,
  };
  if (connection?.status === "disconnected") return { ...base, tone: "bad", label: "Desconectado" };
  if (!ok)
    return mine.length
      ? { ...base, tone: "bad", label: "Sem leitura com sucesso" }
      : { ...base, tone: "none", label: "Ainda não lido" };
  if (mine[0].status === "failed") return { ...base, tone: "bad", label: "Última leitura falhou" };
  if (now.getTime() - new Date(ok.finished_at).getTime() > STALE_READ_MS)
    return { ...base, tone: "warn", label: "Leitura antiga" };
  if (connection) {
    const label = portalStatusLabel(connection, now);
    if (label.startsWith("Vence") || label.startsWith("Validade"))
      return { ...base, tone: "warn", label };
  }
  return { ...base, tone: "ok", label: "Lido com sucesso" };
}
export type PortalPerson = {
  id: string;
  organization_id: string;
  ativo: boolean | null;
  telefone: string | null;
};
export type PortalRole = {
  user_id: string;
  organization_id: string;
  role: string;
  notificar_whatsapp: boolean | null;
};
/** Qualquer opt-out da pessoa vale, mesmo se ela também tiver outro papel. */
export function filterPortalAdmins(
  orgId: string,
  people: PortalPerson[],
  roles: PortalRole[],
): PortalPerson[] {
  const ownRoles = roles.filter((r) => r.organization_id === orgId);
  const admins = new Set(
    ownRoles.filter((r) => r.role === "admin" || r.role === "super_admin").map((r) => r.user_id),
  );
  const optedOut = new Set(
    ownRoles.filter((r) => r.notificar_whatsapp === false).map((r) => r.user_id),
  );
  return people.filter(
    (p) =>
      p.organization_id === orgId && p.ativo !== false && admins.has(p.id) && !optedOut.has(p.id),
  );
}
export type SendResult =
  "dry_run" | "not_configured" | "invalid_phone" | "accepted" | "rejected" | "unknown";
/** Padrão seguro: nenhuma mensagem sai sem a chave E a flag específica. */
export async function sendPortalAlert(p: {
  portal: Portal;
  phone: string | null;
  live: boolean;
  apiKey?: string;
  fetchImpl: typeof fetch;
  appUrl?: string;
}): Promise<SendResult> {
  if (!p.live) return "dry_run";
  if (!p.apiKey) return "not_configured";
  const phone = normalizePhone(p.phone);
  if (!phone || !/^55\d{10,11}$/.test(phone)) return "invalid_phone";
  const text = paraWhatsapp(
    `*Conexao de portal interrompida*\n\n${PORTAL_NAMES[p.portal]} precisa de uma nova entrada. O Feedback ao proprietario pode sair sem os numeros deste portal. A equipe MAX ja foi avisada e cuida da reconexao. Se precisar, fale com o suporte MAX. O ADM MAX nunca pede sua senha.\n\nVeja: ${p.appUrl || "https://admmax.com.br"}/conexoes-portais`,
  );
  try {
    const response = await p.fetchImpl("https://app.ziontalk.com/api/send_message/", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${p.apiKey}:`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ msg: text, mobile_phone: phone }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    return response.status === 201 ? "accepted" : "rejected";
  } catch {
    // Timeout pode ter sido aceito pela API: não reenviar automaticamente.
    return "unknown";
  }
}
