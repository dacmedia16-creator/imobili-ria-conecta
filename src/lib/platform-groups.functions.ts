import { assertNotImpersonating } from "@/lib/impersonation-guard";
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  grupoCriarSchema,
  grupoDaImobiliariaSchema,
  grupoRenomearSchema,
} from "@/lib/platform-schemas";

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

export const painelGruposFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { admin, user, callerId, server } = await clients(context);
    return server.painelGrupos(admin, user, callerId);
  });

export const criarGrupoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => grupoCriarSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, user, callerId, server } = await clients(context);
    return server.criarGrupo(admin, user, callerId, data);
  });

export const renomearGrupoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => grupoRenomearSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, user, callerId, server } = await clients(context);
    return server.renomearGrupo(admin, user, callerId, data);
  });

export const definirGrupoDaImobiliariaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => grupoDaImobiliariaSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, user, callerId, server } = await clients(context);
    return server.definirGrupoDaImobiliaria(admin, user, callerId, data);
  });
