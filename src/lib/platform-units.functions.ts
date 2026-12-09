import { assertNotImpersonating } from "@/lib/impersonation-guard";
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  liberarUnidadeSchema,
  retirarUnidadeSchema,
  unidadesDaPessoaSchema,
} from "@/lib/platform-schemas";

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

export const unidadesDaPessoaFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => unidadesDaPessoaSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, callerId, server } = await clients(context);
    return server.unidadesDaPessoa(admin, callerId, data.userId);
  });

export const liberarSegundaUnidadeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => liberarUnidadeSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, user, callerId, server } = await clients(context);
    return server.liberarSegundaUnidade(admin, user, callerId, data);
  });

export const retirarSegundaUnidadeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => retirarUnidadeSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, user, callerId, server } = await clients(context);
    return server.retirarSegundaUnidade(admin, user, callerId, data);
  });
