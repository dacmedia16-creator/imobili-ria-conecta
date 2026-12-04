import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { PORTAL_NAMES, portalStatusLabel, type PortalConnection } from "@/lib/portal-connections";
import { TriangleAlert } from "lucide-react";

const db = supabase as unknown as SupabaseClient;
/** Chamado apenas quando o papel da tela é admin; RLS também proíbe corretor e outra imobiliária. */
export function PortalConnectionBanner({ admin }: { admin: boolean }) {
  const [rows, setRows] = useState<PortalConnection[]>([]);
  useEffect(() => {
    if (!admin) return;
    let alive = true;
    db.from("portal_connections")
      .select(
        "organization_id,portal,status,last_checked_at,last_read_at,listings_count,expires_at,disconnected_at",
      )
      .then(({ data, error }) => {
        if (alive && !error) setRows((data ?? []) as PortalConnection[]);
      });
    return () => {
      alive = false;
    };
  }, [admin]);
  if (!admin) return null;
  const affected = rows.filter(
    (row) =>
      row.status === "disconnected" ||
      portalStatusLabel(row).startsWith("Vence") ||
      portalStatusLabel(row).startsWith("Validade"),
  );
  if (!affected.length) return null;
  return (
    <div
      role="alert"
      data-testid="portal-admin-banner"
      className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <strong>Conexão dos portais precisa de atenção.</strong>{" "}
          {affected.map((r) => `${PORTAL_NAMES[r.portal]}: ${portalStatusLabel(r)}`).join(" · ")}. O
          Feedback pode sair sem os números desses portais.
        </span>
      </span>
      <Link className="shrink-0 font-semibold underline" to="/conexoes-portais">
        Ver conexões e como reconectar
      </Link>
    </div>
  );
}
