// t_ce96f5bf (Fatia 2): server functions do "Importar lote". Só quem está logado e é o titular da rodada
// (o banco confere com o JWT de quem clica). Segredo: C2S_API_TOKEN do servidor (mesmo do webhook do C2S);
// nunca vai ao navegador, a log ou a resposta.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertNotImpersonating } from "@/lib/impersonation-guard";
import type { DepsImportar } from "@/lib/reativo-importar.server";

async function deps(context: { supabase: unknown }): Promise<DepsImportar> {
  const { randomUUID } = await import("node:crypto");
  return {
    usuario: context.supabase as DepsImportar["usuario"],
    // Embrulhado: guardar `fetch` num objeto e chamar d.fetchFn() dá "Illegal invocation" no Workers.
    fetchFn: (input, init) => fetch(input, init),
    token: process.env.C2S_API_TOKEN?.trim() || undefined,
    requestId: randomUUID(),
  };
}

/** Resultado que a tela entende: erro vira {erro: texto simples} em vez de exceção sem mensagem no Worker. */
async function comoResultado<T>(
  f: () => Promise<T>,
): Promise<{ ok: T } | { erro: string; codigo: string }> {
  const { ErroImportar } = await import("@/lib/reativo-importar.server");
  try {
    return { ok: await f() };
  } catch (e) {
    if (e instanceof ErroImportar) return { erro: e.message, codigo: e.codigo };
    return { erro: "Não foi possível importar agora. Tente de novo.", codigo: "erro" };
  }
}

const PassoInput = z.object({ recomecar: z.boolean().optional() });
const IdInput = z.object({ importacao: z.string().uuid() });

export const importarPassoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => PassoInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { importarPasso } = await import("@/lib/reativo-importar.server");
    return comoResultado(async () => importarPasso(await deps(context), data));
  });

export const importarGravarFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => IdInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { importarGravar } = await import("@/lib/reativo-importar.server");
    return comoResultado(async () => importarGravar(await deps(context), data.importacao));
  });

export const importarDesfazerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => IdInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { importarDesfazer } = await import("@/lib/reativo-importar.server");
    return comoResultado(async () => importarDesfazer(await deps(context), data.importacao));
  });
