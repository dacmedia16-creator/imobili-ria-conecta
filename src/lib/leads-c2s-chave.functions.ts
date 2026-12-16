// t_15752e22 (F4a): server functions da chave do C2S por imobiliária. Sem tela nesta fatia (a F4b liga os botões).
// Quem pode: só administrador da imobiliária (conferido pelo banco com o JWT de quem chama). A chave nunca volta.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertNotImpersonating } from "@/lib/impersonation-guard";
import type { DepsChave } from "@/lib/leads-c2s-chave.server";

async function deps(context: { supabase: unknown; userId: string }): Promise<DepsChave> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { randomUUID } = await import("node:crypto");
  return {
    usuario: context.supabase as DepsChave["usuario"],
    admin: supabaseAdmin as unknown as DepsChave["admin"],
    userId: context.userId,
    fetchFn: fetch,
    origem: (process.env.APP_URL ?? "").trim(),
    requestId: randomUUID(),
  };
}

const GravarInput = z.object({ valor: z.string().min(16).max(512) });
const LinkInput = z.object({ acompanhar: z.boolean(), confirmarRotacao: z.boolean() });

export const gravarChaveC2sFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => GravarInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { gravarChaveC2s } = await import("@/lib/leads-c2s-chave.server");
    return gravarChaveC2s(await deps(context), data.valor);
  });

export const removerChaveC2sFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { removerChaveC2s } = await import("@/lib/leads-c2s-chave.server");
    return removerChaveC2s(await deps(context));
  });

/** Gera o link do webhook e assina os eventos no C2S. O link só aparece nesta resposta (o banco guarda o hash). */
export const gerarLinkEAssinarC2sFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => LinkInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { gerarLinkEAssinarC2s } = await import("@/lib/leads-c2s-chave.server");
    return gerarLinkEAssinarC2s(await deps(context), data);
  });
