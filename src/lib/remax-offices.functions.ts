import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkOfficeOnSite, MAX_OFFICES } from "@/lib/remax-offices";

/**
 * Conferência (só leitura) dos códigos no site público remax.com.br, feita no servidor porque o navegador
 * não pode chamar o site direto. Só o admin da imobiliária (mesma regra da tela). Não grava nada.
 */
export const checkRemaxOffices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ offices: z.array(z.number().int().positive().max(999_999_999)).max(MAX_OFFICES) })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const user = context.supabase as SupabaseClient;
    const { data: allowed, error } = await user.rpc("agency_can_edit");
    if (error || allowed !== true) throw new Error("Sem permissão para conferir o código RE/MAX.");
    const fetchFn = (url: string, init: RequestInit) => fetch(url, init);
    const checks = [];
    // Um por vez: no máximo 2 consultas leves por escritório.
    for (const office of data.offices) checks.push(await checkOfficeOnSite(fetchFn, office));
    return { checks };
  });
