// Trava única do piloto "Conecte seus portais" (t_b76e1142): menu "Conexões dos portais",
// rota /conexoes-portais e rota /conectar-portal usam a MESMA regra. O banco repete a checagem
// (portal_login_issue só emite janela para admin da imobiliária legacy_default).
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { ownerFeedbackEnabled } from "./owner-feedback-module";

const db = supabase as unknown as SupabaseClient;

export type PortalPilotFacts = {
  hasSession: boolean;
  feedbackEnabled: boolean;
  /** organizations.legacy_default da imobiliária ATUAL (RE/MAX Única Escolha). */
  pilotOrg: boolean;
  roles: readonly string[];
  active: boolean;
};

/** Regra pura: sessão + módulo Feedback + imobiliária do piloto + admin/super_admin ativo. */
export function portalPilotDecision(f: PortalPilotFacts): boolean {
  return (
    f.hasSession &&
    f.feedbackEnabled &&
    f.pilotOrg &&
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
    const [o, r, p] = await Promise.all([
      db.from("organizations").select("legacy_default").eq("id", org).maybeSingle(),
      db.from("user_roles").select("role").eq("user_id", uid).eq("organization_id", org),
      db.from("profiles").select("ativo").eq("id", uid).maybeSingle(),
    ]);
    if (o.error || r.error || p.error) return false;
    return portalPilotDecision({
      hasSession: true,
      feedbackEnabled: true,
      pilotOrg: (o.data as { legacy_default?: boolean } | null)?.legacy_default === true,
      roles: ((r.data ?? []) as { role: string }[]).map((x) => x.role),
      active: (p.data as { ativo?: boolean } | null)?.ativo === true,
    });
  } catch {
    return false;
  }
}

/** beforeLoad das rotas do piloto: quem não passa volta ao painel. */
export async function guardPortalPilotRoute() {
  if (!(await portalPilotAllowed())) throw redirect({ to: "/dashboard" });
}
