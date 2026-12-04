import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { ownerFeedbackEnabled } from "./owner-feedback-module";

export async function guardPortalConnectionsRoute() {
  const { data: session } = await supabase.auth.getSession();
  if (!session.session || !(await ownerFeedbackEnabled())) throw redirect({ to: "/dashboard" });
  const uid = session.session.user.id;
  const { data: org, error: orgError } = await supabase.rpc("current_org_id");
  if (orgError || !org) throw redirect({ to: "/dashboard" });
  const [{ data: roles, error }, { data: profile, error: pError }] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", uid).eq("organization_id", org),
    supabase.from("profiles").select("ativo").eq("id", uid).maybeSingle(),
  ]);
  if (
    error ||
    pError ||
    profile?.ativo !== true ||
    !(roles ?? []).some((r) => r.role === "admin" || r.role === "super_admin")
  )
    throw redirect({ to: "/dashboard" });
}
