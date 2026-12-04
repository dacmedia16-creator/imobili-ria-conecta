import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { ownerFeedbackEnabled } from "@/lib/owner-feedback-module";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/visual/base";
import { Link2, ShieldCheck } from "lucide-react";
import {
  PORTALS,
  PORTAL_CONNECTOR_ORIGIN,
  portalFromSearch,
  portalLabel,
  ticketIsActive,
  ticketStatusLabel,
  type PortalConnector,
  type PortalTicket,
} from "@/lib/portal-connector";

// Tabela/RPCs da migration 20261204010000 (ainda fora de types.ts).
const db = supabase as unknown as SupabaseClient;

/** Só admin/super_admin ativo da imobiliária atual, com o módulo Feedback ligado. O banco repete a checagem. */
async function guardConnectPortal() {
  const { data } = await supabase.auth.getSession();
  if (!data.session || !(await ownerFeedbackEnabled())) throw redirect({ to: "/dashboard" });
  const uid = data.session.user.id;
  const { data: org, error: orgError } = await db.rpc("current_org_id");
  if (orgError || !org) throw redirect({ to: "/dashboard" });
  const { data: roles, error } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", uid)
    .eq("organization_id", org);
  if (error || !(roles ?? []).some((r) => r.role === "admin" || r.role === "super_admin"))
    throw redirect({ to: "/dashboard" });
}

export const Route = createFileRoute("/_authenticated/conectar-portal")({
  head: () => ({ meta: [{ title: "Conectar portal" }] }),
  beforeLoad: guardConnectPortal,
  validateSearch: (raw: Record<string, unknown>): { portal?: PortalConnector } => ({
    portal: portalFromSearch(raw.portal) ?? undefined,
  }),
  component: ConnectPortalPage,
});

const fmt = (v: string | null) =>
  v
    ? new Date(v).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";

function ConnectPortalPage() {
  const { hasAny } = useAuth();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const portal = search.portal;
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tickets, setTickets] = useState<PortalTicket[]>([]);
  const isAdmin = hasAny(["admin", "super_admin"]);
  const ready = Boolean(isAdmin && portal && PORTAL_CONNECTOR_ORIGIN);

  const load = useCallback(async () => {
    const { data } = await db
      .from("portal_login_tickets")
      .select("id,portal,status,issued_at,completed_at,listings_updated")
      .order("issued_at", { ascending: false })
      .limit(8);
    setTickets((data ?? []) as PortalTicket[]);
  }, []);
  useEffect(() => {
    if (!isAdmin) return;
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [isAdmin, load]);

  async function connect() {
    if (!ready || !accepted || busy || !portal) return;
    setBusy(true);
    setError("");
    try {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session?.access_token)
        throw new Error("Sua sessão expirou; entre novamente no ADM MAX.");
      const { data: ticket, error: rpcError } = await db.rpc("portal_login_issue", {
        _portal: portal,
      });
      if (rpcError || typeof ticket !== "string" || !/^[0-9a-f]{64}$/.test(ticket)) {
        throw new Error(
          "Não foi possível preparar a janela. Verifique sua permissão e tente novamente.",
        );
      }
      // POST para a janela HTTPS: ticket e JWT não vão para URL, histórico, referer nem log de acesso.
      const form = document.createElement("form");
      form.method = "POST";
      form.action = `${PORTAL_CONNECTOR_ORIGIN}/open`;
      form.target = "_blank";
      // Só "noopener": com "noreferrer" o Chrome manda Origin: null e a janela recusa (ela confere a origem).
      form.rel = "noopener";
      for (const [name, value] of Object.entries({ ticket, jwt: auth.session.access_token })) {
        const field = document.createElement("input");
        field.type = "hidden";
        field.name = name;
        field.value = value;
        form.append(field);
      }
      document.body.append(form);
      form.submit();
      form.remove();
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível abrir a janela.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    await db.rpc("portal_login_revoke", { _id: id });
    void load();
  }

  if (!isAdmin)
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="text-xl font-semibold">Acesso restrito</h1>
        <p>Somente o administrador da imobiliária conecta portais.</p>
      </main>
    );

  return (
    <main className="mx-auto max-w-3xl px-4 py-6" data-testid="conectar-portal">
      <PageHeader
        icon={Link2}
        title="Conectar portal"
        description="Você entra no portal numa janela segura e o ADM MAX lê, na hora, as visualizações e os contatos de cada anúncio."
      />
      <div className="mt-2 text-sm">
        <Link to="/feedback" className="underline">
          Voltar ao Feedback ao proprietário
        </Link>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>1. Escolha o portal</CardTitle>
        </CardHeader>
        <CardContent>
          <div
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            role="radiogroup"
            aria-label="Portal"
          >
            {PORTALS.map((p) => (
              <Button
                key={p}
                type="button"
                role="radio"
                aria-checked={portal === p}
                variant={portal === p ? "default" : "outline"}
                onClick={() => void navigate({ search: { portal: p }, replace: true })}
              >
                {portalLabel(p)}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>2. Entre no portal na janela segura</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>Abra a janela e digite usuário e senha direto na página do portal.</li>
            <li>Se o portal pedir código ou captcha, resolva lá mesmo.</li>
            <li>Clique em “Já entrei”: os anúncios são lidos na hora e a janela fecha sozinha.</li>
          </ol>
          <p className="flex items-start gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              O ADM MAX não vê nem guarda sua senha. A janela é isolada, só da sua imobiliária, e é
              apagada ao terminar. Só lemos números: nada é publicado, editado ou apagado no portal.
            </span>
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              disabled={!ready}
            />
            Autorizo o ADM MAX a ler visualizações e contatos dos anúncios desta conta, que é da
            minha imobiliária.
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          {!PORTAL_CONNECTOR_ORIGIN && (
            <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              Janela segura ainda não ativada neste ambiente; nenhuma conexão será aberta.
            </p>
          )}
          <Button
            type="button"
            className="w-full sm:w-auto"
            onClick={connect}
            disabled={!ready || !accepted || busy}
          >
            {busy
              ? "Abrindo…"
              : portal
                ? `Abrir janela segura · ${portalLabel(portal)}`
                : "Escolha um portal"}
          </Button>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Janelas recentes</CardTitle>
        </CardHeader>
        <CardContent>
          {tickets.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma janela aberta ainda.</p>
          ) : (
            <ul className="divide-y text-sm" data-testid="portal-tickets">
              {tickets.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <strong>{portalLabel(t.portal)}</strong> · {fmt(t.issued_at)}
                    <br />
                    <span className="text-muted-foreground">{ticketStatusLabel(t)}</span>
                  </span>
                  {ticketIsActive(t) && (
                    <Button size="sm" variant="outline" onClick={() => void revoke(t.id)}>
                      Encerrar janela
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
