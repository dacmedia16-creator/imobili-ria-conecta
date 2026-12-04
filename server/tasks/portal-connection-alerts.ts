// Job servidor: fila própria por incidente, jamais depende do stdout/Telegram do cron da VPS.
import { createClient } from "@supabase/supabase-js";
import { defineTask } from "nitro/task";
import {
  filterPortalAdmins,
  sendPortalAlert,
  type Portal,
  type PortalPerson,
  type PortalRole,
} from "../../src/lib/portal-connections";

export default defineTask({
  meta: {
    name: "portal-connection-alerts",
    description: "Aviso ao admin da imobiliária quando a sessão do portal cai; dry-run por padrão",
  },
  async run() {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
      return { result: "config_missing" };
    const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const live = process.env.PORTAL_ALERTS_WHATSAPP === "on";
    const { data: alerts, error } = await db
      .from("portal_connection_alerts")
      .select("id,organization_id,portal,incident_at")
      .is("processed_at", null)
      .order("created_at")
      .limit(100);
    if (error) throw new Error(`portal alerts read: ${error.code}`);
    let accepted = 0,
      checked = 0,
      skipped = 0;
    for (const a of alerts ?? []) {
      const { data: connection, error: connectionError } = await db
        .from("portal_connections")
        .select("status,disconnected_at")
        .eq("organization_id", a.organization_id)
        .eq("portal", a.portal)
        .single();
      if (connectionError) throw new Error(`portal connection read: ${connectionError.code}`);
      if (
        connection.status !== "disconnected" ||
        connection.disconnected_at !== a.incident_at ||
        Date.now() - new Date(a.incident_at).getTime() > 86_400_000
      ) {
        const { error: doneError } = await db
          .from("portal_connection_alerts")
          .update({ processed_at: new Date().toISOString() })
          .eq("id", a.id);
        if (doneError) throw new Error(`portal stale finish: ${doneError.code}`);
        skipped++;
        continue;
      }
      const { data: moduleRow, error: moduleError } = await db
        .from("organization_modules")
        .select("enabled")
        .eq("organization_id", a.organization_id)
        .eq("module", "feedback_proprietario")
        .maybeSingle();
      if (moduleError) throw new Error(`portal module check: ${moduleError.code}`);
      if (!moduleRow?.enabled) {
        const { error: doneError } = await db
          .from("portal_connection_alerts")
          .update({ processed_at: new Date().toISOString() })
          .eq("id", a.id);
        if (doneError) throw new Error(`portal module skip: ${doneError.code}`);
        skipped++;
        continue;
      }
      const [p, r] = await Promise.all([
        db
          .from("profiles")
          .select("id,organization_id,ativo,telefone")
          .eq("organization_id", a.organization_id)
          .eq("ativo", true),
        db
          .from("user_roles")
          .select("user_id,organization_id,role,notificar_whatsapp")
          .eq("organization_id", a.organization_id),
      ]);
      if (p.error || r.error) throw new Error("portal admin lookup failed");
      const people = filterPortalAdmins(
        a.organization_id,
        (p.data ?? []) as PortalPerson[],
        (r.data ?? []) as PortalRole[],
      );
      if (!live) {
        checked += people.length;
        continue;
      } // não consumir fila no teste; sem fetch
      if (!process.env.ZIONTALK_API_KEY) return { result: "ziontalk_not_configured" };
      for (const person of people) {
        // A tentativa é reivindicada ANTES da rede: concorrência, timeout ou crash nunca reenviam às cegas.
        const { error: claimError } = await db.from("portal_connection_alert_attempts").insert({
          alert_id: a.id,
          organization_id: a.organization_id,
          user_id: person.id,
          status: "claimed",
        });
        if (claimError?.code === "23505") continue;
        if (claimError) throw new Error(`portal alert claim: ${claimError.code}`);
        const result = await sendPortalAlert({
          portal: a.portal as Portal,
          phone: person.telefone,
          live,
          apiKey: process.env.ZIONTALK_API_KEY,
          fetchImpl: fetch,
          appUrl: process.env.APP_URL,
        });
        const status =
          result === "accepted"
            ? "accepted"
            : result === "rejected"
              ? "rejected"
              : result === "unknown"
                ? "unknown"
                : "skipped";
        const { error: updateError } = await db
          .from("portal_connection_alert_attempts")
          .update({ status })
          .eq("alert_id", a.id)
          .eq("user_id", person.id);
        if (updateError) throw new Error(`portal alert result: ${updateError.code}`);
        if (status === "accepted") accepted++;
        else skipped++;
      }
      const { error: doneError } = await db
        .from("portal_connection_alerts")
        .update({ processed_at: new Date().toISOString() })
        .eq("id", a.id);
      if (doneError) throw new Error(`portal alert finish: ${doneError.code}`);
      checked++;
    }
    console.log(
      `portal-connection-alerts mode=${live ? "live" : "dry-run"} incidents=${(alerts ?? []).length} checked=${checked} accepted=${accepted} skipped=${skipped}`,
    );
    return { result: `${live ? "live" : "dry-run"} accepted:${accepted} checked:${checked}` };
  },
});
