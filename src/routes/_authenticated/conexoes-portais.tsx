import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { guardPortalConnectionsRoute } from "@/lib/portal-connections-route";
import {
  PORTALS,
  PORTAL_NAMES,
  summarizePortal,
  type Portal,
  type PortalConnection,
  type PortalRun,
  type PortalTicketRow,
} from "@/lib/portal-connections";
import { PORTAL_WINDOW_UNAVAILABLE } from "@/lib/portal-connector";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/visual/base";
import { Link2, TriangleAlert } from "lucide-react";

export const Route = createFileRoute("/_authenticated/conexoes-portais")({
  head: () => ({ meta: [{ title: "Conexões dos portais" }] }),
  beforeLoad: guardPortalConnectionsRoute,
  component: PortalConnectionsPage,
});
const db = supabase as unknown as SupabaseClient;
const fmt = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "Ainda não houve";
const TONE: Record<string, string> = {
  ok: "rounded-full bg-emerald-100 px-3 py-1 text-xs text-emerald-800",
  warn: "rounded-full bg-amber-100 px-3 py-1 text-xs text-amber-800",
  bad: "rounded-full bg-red-100 px-3 py-1 text-xs text-red-800",
  none: "rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700",
};

/** Dados somente do banco com RLS (admin da imobiliária atual); nenhuma senha de portal passa aqui. */
export function PortalConnectionsPage() {
  const { user, hasAny } = useAuth();
  const admin = hasAny(["admin", "super_admin"]);
  const [runs, setRuns] = useState<PortalRun[]>([]);
  const [tickets, setTickets] = useState<PortalTicketRow[]>([]);
  const [conns, setConns] = useState<PortalConnection[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [aviso, setAviso] = useState<Portal | null>(null);
  useEffect(() => {
    if (!admin || !user) return;
    let alive = true;
    void Promise.all([
      db
        .from("portal_collection_runs")
        .select("portal,status,listings_ok,finished_at")
        .order("finished_at", { ascending: false })
        .limit(200),
      db
        .from("portal_login_tickets")
        .select("portal,status,issued_at,completed_at,listings_updated")
        .order("issued_at", { ascending: false })
        .limit(50),
      // Tabela do PR #497: opcional. Se ainda não existir no banco, a tela segue sem ela.
      db
        .from("portal_connections")
        .select(
          "organization_id,portal,status,last_checked_at,last_read_at,listings_count,expires_at,disconnected_at",
        ),
    ]).then(([r, t, c]) => {
      if (!alive) return;
      setError(Boolean(r.error || t.error));
      if (!r.error) setRuns((r.data ?? []) as PortalRun[]);
      if (!t.error) setTickets((t.data ?? []) as PortalTicketRow[]);
      if (!c.error) setConns((c.data ?? []) as PortalConnection[]);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [admin, user]);
  if (!admin) return null;
  const connByPortal = new Map(conns.map((r) => [r.portal, r]));
  return (
    <div className="space-y-5 p-4 md:p-6" data-testid="portal-connections">
      <PageHeader
        icon={Link2}
        title="Conexões dos portais"
        description="Situação da leitura dos anúncios de cada portal. Para reconectar, você entra no portal numa janela segura; o ADM MAX não vê nem guarda sua senha."
      />
      <Button asChild variant="outline">
        <Link to="/feedback">Voltar ao Feedback ao proprietário</Link>
      </Button>
      {error && (
        <p role="alert" className="rounded-md border border-red-300 p-3">
          Não foi possível carregar as conexões. Tente abrir a página novamente.
        </p>
      )}
      {!error && (
        <div className="grid gap-3 md:grid-cols-2">
          {PORTALS.map((portal) => {
            const s = summarizePortal(portal, runs, tickets, connByPortal.get(portal) ?? null);
            const indisponivel = PORTAL_WINDOW_UNAVAILABLE[portal];
            return (
              <Card key={portal} data-testid={`portal-${portal}`}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                    <span>{PORTAL_NAMES[portal]}</span>
                    <span className={TONE[loading ? "none" : s.tone]} data-testid="portal-status">
                      {loading ? "Carregando…" : s.label}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p>
                    Última leitura com sucesso: <strong>{fmt(s.lastOkAt)}</strong>
                  </p>
                  <p>Anúncios lidos nela: {s.lastOkListings ?? "—"}</p>
                  <p className="text-xs text-muted-foreground">
                    Última tentativa: {fmt(s.lastAttemptAt)}
                  </p>
                  {indisponivel ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAviso(portal)}
                      data-testid={`reconectar-${portal}`}
                    >
                      Reconectar
                    </Button>
                  ) : (
                    <Button asChild variant="outline" size="sm">
                      <Link
                        to="/conectar-portal"
                        search={{ portal }}
                        data-testid={`reconectar-${portal}`}
                      >
                        Reconectar
                      </Link>
                    </Button>
                  )}
                  {aviso === portal && indisponivel && (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-amber-900"
                    >
                      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span>{indisponivel}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
