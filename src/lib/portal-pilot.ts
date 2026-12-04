// Trava única de "Conecte seus portais" (t_b76e1142): menu "Conexões dos portais",
// rota /conexoes-portais e rota /conectar-portal usam a MESMA regra. O banco repete a checagem
// (portal_login_issue só emite janela para admin ativo da própria imobiliária, com o módulo Feedback).
// t_57203a51 (Denis 04/12, "Pode liberar para todas"): saiu a exigência da imobiliária do piloto
// (organizations.legacy_default). Vale para o admin de QUALQUER imobiliária, só na própria.
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { ownerFeedbackEnabled } from "./owner-feedback-module";

const db = supabase as unknown as SupabaseClient;

export type PortalPilotFacts = {
  hasSession: boolean;
  feedbackEnabled: boolean;
  roles: readonly string[];
  active: boolean;
};

/** Regra pura: sessão + módulo Feedback + admin/super_admin ativo na imobiliária atual. */
export function portalPilotDecision(f: PortalPilotFacts): boolean {
  return (
    f.hasSession &&
    f.feedbackEnabled &&
    f.active &&
    f.roles.some((r) => r === "admin" || r === "super_admin")
  );
}

/** Lê os fatos do banco com o JWT de quem está logado. Qualquer erro = fechado. */
export async function portalPilotAllowed(): Promise<boolean> {
  try {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return false;
    if (!(await ownerFeedbackEnabled())) return false;
    const uid = session.session.user.id;
    const { data: org, error: orgError } = await db.rpc("current_org_id");
    if (orgError || typeof org !== "string" || !org) return false;
    // Papel só na imobiliária ATUAL: admin de uma org nunca vale em outra.
    const [r, p] = await Promise.all([
      db.from("user_roles").select("role").eq("user_id", uid).eq("organization_id", org),
      db.from("profiles").select("ativo").eq("id", uid).maybeSingle(),
    ]);
    if (r.error || p.error) return false;
    return portalPilotDecision({
      hasSession: true,
      feedbackEnabled: true,
      roles: ((r.data ?? []) as { role: string }[]).map((x) => x.role),
      active: (p.data as { ativo?: boolean } | null)?.ativo === true,
    });
  } catch {
    return false;
  }
}

/** beforeLoad das rotas de conexão dos portais: quem não passa volta ao painel. */
export async function guardPortalPilotRoute() {
  if (!(await portalPilotAllowed())) throw redirect({ to: "/dashboard" });
}
