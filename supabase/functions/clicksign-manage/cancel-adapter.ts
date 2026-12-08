// Adaptador real do "Cancelar envio e corrigir" (cartão t_56fe674e) entre o banco (RPCs) e o core.
// Sem Deno: o index.ts da edge usa ESTE código, e o Vitest também (com um cliente Supabase falso),
// para que o contrato testado seja o mesmo que roda (revisão 2: o adaptador antigo perdia created_at
// e recover e toda aba recebia 409).

/** Só o pedaço do cliente Supabase que o adaptador usa (rpc). */
export type RpcClient = {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export type CancelAuthorize = {
  org: string;
  envelope: string;
  /** Identidade do envio (clicksign_envelopes.created_at), a mesma que a tela recebeu. */
  created_at: string;
  already: boolean;
  recover: boolean;
};

/**
 * Lê o retorno de clicksign_capture_cancel_authorize. Falha FECHADA: sem org, envelope ou created_at
 * válido, lança (o core responde 403 sem tocar na Clicksign).
 */
export function parseCancelAuthorize(data: unknown): CancelAuthorize {
  const d = (data ?? {}) as Record<string, unknown>;
  const org = typeof d.org === "string" ? d.org : "";
  const envelope = typeof d.envelope === "string" ? d.envelope : "";
  const created = typeof d.created_at === "string" ? d.created_at : "";
  if (!org || !envelope) throw new Error("Envelope não disponível");
  if (!created || !Number.isFinite(Date.parse(created))) throw new Error("Envio não identificado");
  return {
    org,
    envelope,
    created_at: created,
    already: d.already === true,
    recover: d.recover === true,
  };
}

/** Mesmo envio? Igualdade exata ou o mesmo instante (o JSON pode vir com outra formatação). */
export function mesmoEnvio(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) && x === y;
}

/** As duas dependências do core para esta ação, ligadas às RPCs reais. */
export function cancelCorrigirDeps(user: RpcClient, admin: RpcClient, actorId: string) {
  return {
    async authorizeCancel(captureId: string): Promise<CancelAuthorize> {
      const { data, error } = await user.rpc("clicksign_capture_cancel_authorize", {
        _id: captureId,
      });
      if (error) throw new Error(error.message);
      return parseCancelAuthorize(data);
    },
    async markCanceledCorrigir(envelopeRow: string, motivo: string): Promise<string> {
      const { data, error } = await admin.rpc("clicksign_capture_canceled_corrigir", {
        _envelope: envelopeRow,
        _actor: actorId,
        _motivo: motivo,
      });
      if (error) throw new Error("cancel_record_failed");
      if (data !== "canceled" && data !== "already") throw new Error("cancel_record_failed");
      return data;
    },
  };
}
