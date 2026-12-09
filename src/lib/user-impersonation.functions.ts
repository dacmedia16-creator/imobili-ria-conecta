import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { OrgAdminClient } from "@/lib/org-scope";

const startSchema = z.object({ targetUserId: z.string().uuid() });
const auditSchema = z.object({ auditId: z.string().uuid() });

type ImpersonationSessionRow = {
  id: string;
  actor_user_id: string;
  target_user_id: string;
  auth_session_id: string | null;
  status: string;
  requested_at: string;
  started_at: string | null;
  ended_at: string | null;
  expires_at: string | null;
};

type ImpersonationDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Tables"> & {
    Tables: Database["public"]["Tables"] & {
      operational_impersonation_sessions: {
        Row: ImpersonationSessionRow;
        Insert: Pick<ImpersonationSessionRow, "actor_user_id" | "target_user_id"> &
          Partial<Omit<ImpersonationSessionRow, "actor_user_id" | "target_user_id">>;
        Update: Partial<ImpersonationSessionRow>;
        Relationships: [];
      };
    };
  };
};

type ImpersonationClient = SupabaseClient<ImpersonationDatabase>;

/** A chave só liga com "on"; a plataforma mantém o fluxo anterior quando desligada. */
async function actorMode(admin: OrgAdminClient, userId: string, targetId: string) {
  const { data, error } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  const { decideImpersonationActor, entrarComoLideresLigado } =
    await import("@/lib/user-management-policy");
  const isPlatformAdmin = !error && Boolean(data);
  const lideresLigado = entrarComoLideresLigado(process.env.ENTRAR_COMO_LIDERES);
  // Erro na consulta de plataforma NÃO pode transformar a plataforma em líder.
  if (error) throw new Error("Não foi possível entrar agora. Tente de novo.");
  const { impersonationPodeEntrar } = await import("@/lib/user-management.server");
  const liderPodeEntrar =
    !isPlatformAdmin && lideresLigado
      ? await impersonationPodeEntrar(admin, userId, targetId)
      : false;
  const d = decideImpersonationActor({ isPlatformAdmin, lideresLigado, liderPodeEntrar });
  if (!d.allowed) throw new Error(d.reason);
  return isPlatformAdmin ? ("plataforma" as const) : ("lider" as const);
}

async function expirar(admin: OrgAdminClient) {
  const { error } = await admin.rpc("impersonation_expirar" as never);
  if (error) throw new Error("Não foi possível verificar a sessão. Tente de novo.");
}

export const startOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => startSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId: actorUserId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    const service = supabaseAdmin as unknown as OrgAdminClient;
    await expirar(service);
    const { assertNotImpersonating } = await import("@/lib/impersonation-guard");
    await assertNotImpersonating(context);
    if (data.targetUserId === actorUserId) throw new Error("Escolha outro usuário.");
    const mode = await actorMode(service, actorUserId, data.targetUserId);

    // Plataforma usa SOMENTE contexto validado no banco; líder usa a org ativa do próprio ator
    // resolvida no servidor (nunca org enviada pelo navegador). A RPC já valida mesma org/equipe.
    const { currentContextOrg, resolveActiveOrg } = await import("@/lib/org-scope");
    const orgId =
      mode === "plataforma"
        ? await currentContextOrg(supabase)
        : await resolveActiveOrg(service, actorUserId, supabase);
    if (!orgId) {
      throw new Error(
        'Entre na imobiliária pelo Painel da Plataforma antes de usar "Entrar como".',
      );
    }
    const { data: profile, error: profileError } = await (
      supabaseAdmin as unknown as OrgAdminClient
    )
      .from("profiles")
      .select("id, nome, email, ativo")
      .eq("organization_id", orgId)
      .eq("id", data.targetUserId)
      .maybeSingle();
    if (profileError || !profile)
      throw new Error(
        mode === "lider"
          ? "Não foi possível entrar agora. Tente de novo."
          : "Usuário não encontrado.",
      );
    if (profile.ativo === false)
      throw new Error(
        mode === "lider"
          ? "Não foi possível entrar agora. Tente de novo."
          : "Não é possível entrar como um usuário inativo.",
      );
    // Para líder, a RPC é a fonte única; este espelho de política só vale à plataforma.
    if (mode === "plataforma") {
      const { assertImpersonationTargetAllowed } = await import("@/lib/user-management.server");
      await assertImpersonationTargetAllowed(service, orgId, data.targetUserId);
    }

    const { data: targetAuth, error: targetError } = await admin.auth.admin.getUserById(
      data.targetUserId,
    );
    if (targetError || !targetAuth?.user?.email)
      throw new Error("O usuário não possui um acesso válido.");

    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: targetAuth.user.email,
    });
    if (linkError || !generated?.properties?.hashed_token) {
      throw new Error(
        mode === "lider"
          ? "Não foi possível entrar agora. Tente de novo."
          : (linkError?.message ?? "Não foi possível criar a sessão operacional."),
      );
    }

    const requestedAt = new Date();
    const { data: audit, error: auditError } = await service
      .from("operational_impersonation_sessions")
      .insert({
        organization_id: orgId,
        actor_user_id: actorUserId,
        target_user_id: data.targetUserId,
        status: "pending",
        // Com a chave desligada, a plataforma conserva a sessão sem prazo (como hoje/F1).
        ...(mode === "lider"
          ? {
              requested_at: requestedAt.toISOString(),
              expires_at: new Date(requestedAt.getTime() + 30 * 60 * 1000).toISOString(),
            }
          : {}),
      })
      .select("id")
      .single();
    if (auditError || !audit) {
      if (auditError?.code === "23505") throw new Error("Já existe uma entrada ativa.");
      throw new Error(
        mode === "lider"
          ? "Não foi possível entrar agora. Tente de novo."
          : (auditError?.message ?? "Falha ao iniciar auditoria."),
      );
    }

    return {
      auditId: audit.id as string,
      tokenHash: generated.properties.hashed_token as string,
      target: { id: profile.id, name: profile.nome ?? profile.email, email: targetAuth.user.email },
    };
  });

export const finalizeOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId: targetUserId, claims } = context;
    const authSessionId = typeof claims.session_id === "string" ? claims.session_id : null;
    if (!authSessionId) throw new Error("Sessão autenticada sem identificador de auditoria.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirar(supabaseAdmin as unknown as OrgAdminClient);
    const { data: row, error: rowError } = await admin
      .from("operational_impersonation_sessions")
      .select("id, target_user_id, status, expires_at")
      .eq("id", data.auditId)
      .maybeSingle();
    if (
      rowError ||
      !row ||
      row.target_user_id !== targetUserId ||
      row.status !== "pending" ||
      (row.expires_at !== null && new Date(row.expires_at).getTime() <= Date.now())
    ) {
      throw new Error("Solicitação de acesso operacional inválida ou expirada.");
    }
    const { data: updated, error } = await admin
      .from("operational_impersonation_sessions")
      .update({
        status: "active",
        auth_session_id: authSessionId,
        started_at: new Date().toISOString(),
      })
      .eq("id", data.auditId)
      .eq("target_user_id", targetUserId)
      .eq("status", "pending")
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (error || !updated)
      throw new Error("Solicitação de acesso operacional inválida ou expirada.");
    return { ok: true };
  });

export const endOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId: targetUserId, claims } = context;
    const authSessionId = typeof claims.session_id === "string" ? claims.session_id : null;
    if (!authSessionId) throw new Error("Sessão autenticada sem identificador de auditoria.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirar(supabaseAdmin as unknown as OrgAdminClient);
    const { data: ended, error } = await admin
      .from("operational_impersonation_sessions")
      .update({ status: "ended", ended_at: new Date().toISOString() })
      .eq("id", data.auditId)
      .eq("target_user_id", targetUserId)
      .eq("auth_session_id", authSessionId)
      .eq("status", "active")
      .select("id")
      .maybeSingle();
    if (error || !ended) throw new Error("Sessão operacional inválida ou expirada.");
    return { ok: true };
  });

/**
 * Generates a one-time magic-link handoff back to the actor. Actor tokens never
 * cross this server boundary and are not persisted in browser storage.
 */
export const restoreOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId: targetUserId, claims } = context;
    const authSessionId = typeof claims.session_id === "string" ? claims.session_id : null;
    if (!authSessionId) throw new Error("Sessão autenticada sem identificador de auditoria.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirar(supabaseAdmin as unknown as OrgAdminClient);
    const { data: row, error: rowError } = await admin
      .from("operational_impersonation_sessions")
      .select(
        "id, actor_user_id, target_user_id, auth_session_id, status, requested_at, ended_at, expires_at",
      )
      .eq("id", data.auditId)
      .maybeSingle();
    if (rowError || !row) throw new Error("Sessão operacional não encontrada.");

    // O JWT antigo ainda pode ser apresentado depois que o banco remove auth.sessions.
    // Não exigir senha nem prazo para voltar; exigir sempre a identidade e o session_id
    // originalmente vinculado (exceto pending, que ainda não tem sid gravado).
    const sameTarget = row.target_user_id === targetUserId;
    const sameSession = row.auth_session_id === authSessionId;
    const pending =
      (row.status === "pending" || row.status === "expired") && row.auth_session_id === null;
    const resumable =
      sameTarget &&
      (pending || (sameSession && ["active", "expired", "ended"].includes(row.status)));
    if (!resumable) {
      throw new Error("Sessão operacional inválida ou expirada.");
    }

    const { data: actorAuth, error: actorError } = await admin.auth.admin.getUserById(
      row.actor_user_id,
    );
    if (actorError || !actorAuth?.user?.email) {
      throw new Error("O usuário administrativo não possui um acesso válido.");
    }
    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: actorAuth.user.email,
    });
    if (linkError || !generated?.properties?.hashed_token) {
      throw new Error(linkError?.message ?? "Não foi possível restaurar a sessão administrativa.");
    }

    if (row.status === "pending" || row.status === "active") {
      const { data: ended, error: endError } = await admin
        .from("operational_impersonation_sessions")
        .update({ status: "ended", ended_at: new Date().toISOString() })
        .eq("id", data.auditId)
        .eq("target_user_id", targetUserId)
        .in("status", ["pending", "active"])
        .select("id")
        .maybeSingle();
      if (endError || !ended) throw new Error(endError?.message ?? "Falha ao encerrar auditoria.");
    }
    return { tokenHash: generated.properties.hashed_token as string };
  });
