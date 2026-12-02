import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ALL_MANAGED_ROLES, type ManagedRole } from "@/lib/user-management-policy";

/**
 * Liberação da 2ª unidade (Fase 3 multiunidade, t_bd292506). Só o dono da plataforma.
 * Regras e auditoria em `platform-units.server.ts` e no banco (grant_second_unit / revoke_unit).
 */
async function clients(context: { userId: string; supabase: unknown }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const server = await import("@/lib/platform-units.server");
  return {
    admin: supabaseAdmin as unknown as SupabaseClient,
    // Cliente com o JWT de quem chama: o banco confere auth.uid() de novo e grava quem liberou.
    user: context.supabase as Parameters<typeof server.liberarSegundaUnidade>[1],
    callerId: context.userId,
    server,
  };
}

const ROLES = ALL_MANAGED_ROLES as [ManagedRole, ...ManagedRole[]];
const uuid = z.string().uuid();

export const unidadesDaPessoaFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => z.object({ userId: uuid }).parse(i))
  .handler(async ({ data, context }) => {
    const { admin, callerId, server } = await clients(context);
    return server.unidadesDaPessoa(admin, callerId, data.userId);
  });

export const liberarSegundaUnidadeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) =>
    z
      .object({
        userId: uuid,
        orgId: uuid,
        roles: z.array(z.enum(ROLES)).min(1, "Escolha ao menos um papel.").max(ROLES.length),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { admin, user, callerId, server } = await clients(context);
    return server.liberarSegundaUnidade(admin, user, callerId, data);
  });

export const retirarSegundaUnidadeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => z.object({ userId: uuid, orgId: uuid }).parse(i))
  .handler(async ({ data, context }) => {
    const { admin, user, callerId, server } = await clients(context);
    return server.retirarSegundaUnidade(admin, user, callerId, data);
  });
