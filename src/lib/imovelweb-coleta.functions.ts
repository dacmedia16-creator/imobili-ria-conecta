import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SinalColetaImovelweb } from "@/lib/owner-feedback";

/**
 * F3 (t_5b6cc20a, devolução 1): situação da última coleta do Imovelweb da imobiliária de quem chama, para o
 * cartão esconder os números também do corretor e do gestor quando a coleta falhou (portal_mark_failed não
 * grava snapshot, então o anúncio sozinho não mostra a falha).
 *
 * `portal_collection_runs` continua legível só pela administração (RLS portal_runs_admin_read, sem mudança):
 * aqui o servidor devolve apenas a data e se falhou — nunca a mensagem (motivo técnico, "Chrome/VNC").
 * Só responde a quem já lê pelo menos um número do Imovelweb pela própria RLS (portal_snap_read): quem não vê
 * nenhum cartão do Imovelweb não recebe nada. A imobiliária vem só da sessão (current_org_id no banco).
 */
export const sinalColetaImovelweb = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SinalColetaImovelweb | null> => {
    const user = context.supabase as unknown as SupabaseClient;
    const [mod, org, vis] = await Promise.all([
      user.rpc("owner_feedback_enabled"),
      user.rpc("current_org_id"),
      user
        .from("portal_listing_snapshots")
        .select("listing_code")
        .eq("portal", "imovelweb")
        .limit(1),
    ]);
    if (mod.error || mod.data !== true) return null;
    if (org.error || typeof org.data !== "string" || !org.data) return null;
    if (vis.error || !(vis.data ?? []).length) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    const { data, error } = await admin
      .from("portal_collection_runs")
      .select("collected_on,status")
      .eq("organization_id", org.data)
      .eq("portal", "imovelweb")
      .order("collected_on", { ascending: false })
      .limit(1);
    if (error) return null;
    const r = (data ?? [])[0] as { collected_on: string; status: string } | undefined;
    return r ? { collected_on: r.collected_on, falhou: r.status === "failed" } : null;
  });
