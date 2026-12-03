import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Grupos de imobiliárias (t_f96ddf5a). Só o dono da plataforma.
 * Regras e auditoria em `platform-groups.server.ts` e no banco (platform_group_* / platform_groups_painel).
 */
async function clients(context: { userId: string; supabase: unknown }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const server = await import("@/lib/platform-groups.server");
  return {
    admin: supabaseAdmin as unknown as SupabaseClient,
    // Cliente com o JWT de quem chama: o banco confere auth.uid() de novo e grava quem fez.
    user: context.supabase as import("@/lib/platform-groups.server").UserClient,
    callerId: context.userId,
    server,
  };
}

const uuid = z.string().uuid();
const nome = z.string().trim().min(2, "Nome muito curto.").max(120, "Nome muito longo.");

export const painelGruposFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { admin, user, callerId, server } = await clients(context);
    return server.painelGrupos(admin, user, callerId);
  });

export const criarGrupoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => z.object({ nome }).parse(i))
  .handler(async ({ data, context }) => {
    const { admin, user, callerId, server } = await clients(context);
    return server.criarGrupo(admin, user, callerId, data);
  });

export const renomearGrupoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => z.object({ groupId: uuid, nome }).parse(i))
  .handler(async ({ data, context }) => {
    const { admin, user, callerId, server } = await clients(context);
    return server.renomearGrupo(admin, user, callerId, data);
  });

export const definirGrupoDaImobiliariaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => z.object({ orgId: uuid, groupId: uuid.nullable() }).parse(i))
  .handler(async ({ data, context }) => {
    const { admin, user, callerId, server } = await clients(context);
    return server.definirGrupoDaImobiliaria(admin, user, callerId, data);
  });
