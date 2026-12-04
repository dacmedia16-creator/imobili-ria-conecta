import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { guardPortalConnectionsRoute } from "@/lib/portal-connections-route";
import {
  PORTALS,
  PORTAL_NAMES,
  portalStatusLabel,
  type Portal,
  type PortalConnection,
} from "@/lib/portal-connections";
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
    : "Não informada";

/** Dados somente do banco com RLS; nenhum login/senha de portal é pedido aqui. */
export function PortalConnectionsPage() {
  const { user, hasAny } = useAuth();
  const admin = hasAny(["admin", "super_admin"]);
  const [rows, setRows] = useState<PortalConnection[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [help, setHelp] = useState<Portal | null>(null);
  useEffect(() => {
    if (!admin || !user) return;
    let alive = true;
    db.from("portal_connections")
      .select(
        "organization_id,portal,status,last_checked_at,last_read_at,listings_count,expires_at,disconnected_at",
      )
      .then(({ data, error: err }) => {
        if (!alive) return;
        setError(!!err);
        if (!err) setRows((data ?? []) as PortalConnection[]);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [admin, user]);
  if (!admin) return null;
  const byPortal = new Map(rows.map((r) => [r.portal, r]));
  return (
    <div className="space-y-5 p-4 md:p-6" data-testid="portal-connections">
      <PageHeader
        icon={Link2}
        title="Conexões dos portais"
        description="Acompanhamos as leituras dos anúncios da sua imobiliária. A senha dos portais não é informada ao ADM MAX."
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
            const row = byPortal.get(portal);
            const status = row ? portalStatusLabel(row) : "Aguardando verificação";
            return (
              <Card key={portal} data-testid={`portal-${portal}`}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                    <span>{PORTAL_NAMES[portal]}</span>
                    <span
                      className={
                        row?.status === "disconnected"
                          ? "rounded-full bg-red-100 px-3 py-1 text-xs text-red-800"
                          : status.startsWith("Vence")
                            ? "rounded-full bg-amber-100 px-3 py-1 text-xs text-amber-800"
                            : "rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700"
                      }
                    >
                      {loading ? "Carregando…" : status}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p>Última leitura: {fmt(row?.last_read_at ?? null)}</p>
                  <p>Anúncios na última leitura: {row?.listings_count ?? "—"}</p>
                  <p>Conexão vale até: {fmt(row?.expires_at ?? null)}</p>
                  <p className="text-xs text-muted-foreground">
                    Última verificação:{" "}
                    {row?.status === "unknown" || !row
                      ? "não confirmada"
                      : fmt(row.last_checked_at)}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setHelp(portal)}>
                    Reconectar
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {help && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Como reconectar ${PORTAL_NAMES[help]}`}
          className="rounded-lg border border-blue-300 bg-blue-50 p-4 text-sm space-y-2"
        >
          <h2 className="font-semibold">Como reconectar {PORTAL_NAMES[help]}</h2>
          <p>
            A equipe MAX já foi avisada e cuida da reconexão deste portal. Se tiver dúvida, fale com
            o suporte MAX. Quando a conexão voltar, a próxima verificação automática atualizará esta
            página.
          </p>
          <p className="flex items-center gap-2">
            <TriangleAlert className="h-4 w-4 shrink-0" />O ADM MAX nunca pede sua senha. Este botão
            não abre um login remoto.
          </p>
          <Button variant="outline" onClick={() => setHelp(null)}>
            Entendi
          </Button>
        </div>
      )}
    </div>
  );
}
