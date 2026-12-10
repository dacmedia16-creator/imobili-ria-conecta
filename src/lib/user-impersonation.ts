import type { Session } from "@supabase/supabase-js";

export const IMPERSONATION_STORAGE_KEY = "adm-max:operational-impersonation:v1";
export const IMPERSONATION_EVENT = "adm-max:operational-impersonation-changed";

export type OperationalImpersonation = {
  auditId: string;
  actorUserId: string;
  actorEmail: string;
  targetUserId: string;
  targetName: string;
  targetEmail: string;
  startedAt: string;
  /** "lider" = entrada de gestor/TL (F3c): a volta é só pela credencial de retorno (cookie HttpOnly).
   *  Ausente = plataforma (fluxo anterior, JSON idêntico ao de antes). */
  modo?: "lider";
  /** F5: vencimento CANÔNICO da entrada de líder (expires_at da reserva no servidor, ISO). Só na MEMÓRIA da
   *  aba (entrada viva); nunca gravado no localStorage (lá só ids, nomes e e-mail). */
  expiresAt?: string;
};

function parseState(raw: string | null): OperationalImpersonation | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<OperationalImpersonation>;
    if (!value.auditId || !value.actorUserId || !value.targetUserId) return null;
    return {
      auditId: value.auditId,
      actorUserId: value.actorUserId,
      actorEmail: value.actorEmail ?? "",
      targetUserId: value.targetUserId,
      targetName: value.targetName ?? "",
      targetEmail: value.targetEmail ?? "",
      startedAt: value.startedAt ?? "",
      ...(value.modo === "lider" ? { modo: "lider" as const } : {}),
    };
  } catch {
    return null;
  }
}

export function readOperationalImpersonation(): OperationalImpersonation | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(IMPERSONATION_STORAGE_KEY);
  const value = parseState(raw);
  if (value && raw !== JSON.stringify(value)) {
    // Remove fields from sessions created by pre-hardening releases as soon as
    // they are encountered. Restoration uses only the auditId server-side.
    window.localStorage.setItem(IMPERSONATION_STORAGE_KEY, JSON.stringify(value));
  }
  return value;
}

export function writeOperationalImpersonation(value: OperationalImpersonation | null) {
  if (typeof window === "undefined") return;
  if (value) {
    // Explicit allowlist: legacy callers cannot reintroduce privileged tokens.
    window.localStorage.setItem(
      IMPERSONATION_STORAGE_KEY,
      JSON.stringify({
        auditId: value.auditId,
        actorUserId: value.actorUserId,
        actorEmail: value.actorEmail,
        targetUserId: value.targetUserId,
        targetName: value.targetName,
        targetEmail: value.targetEmail,
        startedAt: value.startedAt,
        ...(value.modo === "lider" ? { modo: "lider" as const } : {}),
      } satisfies OperationalImpersonation),
    );
  } else window.localStorage.removeItem(IMPERSONATION_STORAGE_KEY);
  window.dispatchEvent(new CustomEvent(IMPERSONATION_EVENT));
}

/**
 * F5 (SPEC t_00bd5f3c §7): validade FIXA da entrada de líder (Q5: 30 min, sem renovar). Quem vence a entrada é
 * o servidor (expires_at = requested_at + 30 min, gravado na RESERVA, antes do handoff). A faixa conta até esse
 * vencimento canônico (`expiresAt` da entrada viva da aba, vindo do servidor), nunca a partir do fim do handoff.
 */
export const LIDER_VALIDADE_MS = 30 * 60 * 1000;

/** ms que faltam para a entrada de líder vencer; 0 = venceu (ou vencimento ausente/ilegível: falha fechada). */
export function liderRestanteMs(value: Pick<OperationalImpersonation, "expiresAt">, agora: number) {
  const vence = Date.parse(value.expiresAt ?? "");
  if (!Number.isFinite(vence)) return 0;
  return Math.max(0, Math.min(LIDER_VALIDADE_MS, vence - agora));
}

/** Texto da contagem na faixa (só minutos: muda uma vez por minuto, sem tagarelar no leitor de tela). */
export function textoRestante(ms: number) {
  if (ms <= 0) return "tempo esgotado";
  if (ms < 60_000) return "menos de 1 min";
  return `restam ${Math.ceil(ms / 60_000)} min`;
}

/** Próxima mudança do texto da contagem (ms a partir de agora): só re-renderiza uma vez por minuto. */
export function proximaMudancaMs(ms: number) {
  if (ms <= 0) return null;
  const resto = ms < 60_000 ? ms : ms % 60_000 || 60_000;
  return Math.max(50, resto);
}

/** Aviso mostrado depois da volta automática (SPEC §5 item 4). */
export const MSG_PASSOU_30_MIN = "Passou de 30 minutos. Você voltou para a sua conta.";

export function impersonationMatchesSession(
  value: OperationalImpersonation | null,
  session: Session | null,
) {
  return !!value && !!session && session.user.id === value.targetUserId;
}
