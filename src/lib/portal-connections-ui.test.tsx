// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const state = vi.hoisted(() => ({
  admin: false,
  tables: {} as Record<string, { data: unknown[] | null; error: unknown }>,
  query: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({
    children,
    to,
    search,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    search?: Record<string, string>;
  }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...rest}>
      {children}
    </a>
  ),
  redirect: () => ({}),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      state.query(table);
      const result = state.tables[table] ?? { data: [], error: null };
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "eq"]) chain[m] = () => chain;
      chain.then = (ok: (r: typeof result) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(result).then(ok, ko);
      return chain;
    },
  },
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "admin" }, hasAny: () => state.admin }),
}));
import { PortalConnectionsPage } from "../routes/_authenticated/conexoes-portais";
import { PortalConnectionBanner } from "../components/feedback/PortalConnectionBanner";
import { PORTAL_WINDOW_UNAVAILABLE } from "./portal-connector";

const hoje = new Date().toISOString();
afterEach(() => {
  cleanup();
  state.query.mockClear();
  state.tables = {};
});
describe("portais na interface", () => {
  it("corretor e proprietário não recebem nem consulta nem aviso", () => {
    state.admin = false;
    const { container } = render(
      <>
        <PortalConnectionsPage />
        <PortalConnectionBanner admin={false} />
      </>,
    );
    expect(container.textContent).toBe("");
    expect(state.query).not.toHaveBeenCalled();
  });

  it("admin vê status e última leitura com sucesso de cada portal, sem formulário de senha", async () => {
    state.admin = true;
    state.tables = {
      portal_collection_runs: {
        data: [
          { portal: "zap", status: "ok", listings_ok: 787, finished_at: hoje },
          { portal: "imovelweb", status: "failed", listings_ok: 0, finished_at: hoje },
          {
            portal: "imovelweb",
            status: "ok",
            listings_ok: 716,
            finished_at: "2026-12-01T11:00:00Z",
          },
        ],
        error: null,
      },
      portal_login_tickets: { data: [], error: null },
      // Banco sem a tabela do PR #497: a tela segue com coletas e janelas.
      portal_connections: { data: null, error: { code: "42P01" } },
    };
    render(<PortalConnectionsPage />);
    await waitFor(() =>
      expect(screen.getByTestId("portal-zap").textContent).toContain("Lido com sucesso"),
    );
    expect(screen.getByTestId("portal-zap").textContent).toContain("787");
    expect(screen.getByTestId("portal-imovelweb").textContent).toContain("Última leitura falhou");
    expect(screen.getByTestId("portal-imovelweb").textContent).toContain("716");
    expect(screen.getByTestId("portal-cliqueimudei").textContent).toContain("Ainda não lido");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(state.query).toHaveBeenCalledWith("portal_collection_runs");
    expect(state.query).toHaveBeenCalledWith("portal_login_tickets");
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it("Reconectar leva à janela segura do portal certo (/conectar-portal?portal=…)", async () => {
    state.admin = true;
    render(<PortalConnectionsPage />);
    for (const portal of ["zap", "imovelweb", "cliqueimudei", "chavesnamao"]) {
      const link = await screen.findByTestId(`reconectar-${portal}`);
      expect(link.tagName).toBe("A");
      expect(link.getAttribute("href")).toBe(`/conectar-portal?portal=${portal}`);
      expect(link.textContent).toBe("Reconectar");
    }
  });

  it("Chaves na Mão (proxy publicado, #502) abre a janela e não mostra aviso de indisponível", async () => {
    state.admin = true;
    render(<PortalConnectionsPage />);
    const link = await screen.findByTestId("reconectar-chavesnamao");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/conectar-portal?portal=chavesnamao");
    link.click();
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.body.textContent).not.toContain("ainda não está disponível");
    expect(PORTAL_WINDOW_UNAVAILABLE).toEqual({});
  });

  it("erro ao ler coletas mostra aviso de falha (fechado), sem números inventados", async () => {
    state.admin = true;
    state.tables = { portal_collection_runs: { data: null, error: { code: "42501" } } };
    render(<PortalConnectionsPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível carregar");
    expect(screen.queryByTestId("portal-zap")).toBeNull();
  });

  it("com portal_connections (PR #497) desconectado, card e aviso do Feedback mostram a queda", async () => {
    state.admin = true;
    state.tables = {
      portal_collection_runs: {
        data: [{ portal: "zap", status: "ok", listings_ok: 8, finished_at: hoje }],
        error: null,
      },
      portal_connections: {
        data: [
          {
            organization_id: "org-a",
            portal: "zap",
            status: "disconnected",
            last_checked_at: hoje,
            last_read_at: null,
            listings_count: 8,
            expires_at: null,
            disconnected_at: hoje,
          },
        ],
        error: null,
      },
    };
    render(
      <>
        <PortalConnectionsPage />
        <PortalConnectionBanner admin />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId("portal-admin-banner")).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByTestId("portal-zap").textContent).toContain("Desconectado"),
    );
  });
});
