// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const state = vi.hoisted(() => ({ admin: false, data: [] as unknown[], query: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  redirect: () => ({}),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      state.query(table);
      return {
        select: () => ({
          then: (cb: (result: { data: unknown[]; error: null }) => void) =>
            Promise.resolve().then(() => cb({ data: state.data, error: null })),
        }),
      };
    },
  },
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "admin" }, hasAny: () => state.admin }),
}));
import { PortalConnectionsPage } from "../routes/_authenticated/conexoes-portais";
import { PortalConnectionBanner } from "../components/feedback/PortalConnectionBanner";

afterEach(() => {
  cleanup();
  state.query.mockClear();
  state.data = [];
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
  it("admin vê conexão caída, dados e orientação sem formulário de senha", async () => {
    state.admin = true;
    state.data = [
      {
        organization_id: "org-a",
        portal: "zap",
        status: "disconnected",
        last_checked_at: new Date().toISOString(),
        last_read_at: null,
        listings_count: 8,
        expires_at: null,
        disconnected_at: new Date().toISOString(),
      },
    ];
    render(
      <>
        <PortalConnectionsPage />
        <PortalConnectionBanner admin />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId("portal-admin-banner")).toBeTruthy());
    expect(screen.getByTestId("portal-zap").textContent).toContain("Desconectado");
    expect(screen.getByTestId("portal-zap").textContent).toContain("8");
    expect(state.query).toHaveBeenCalledWith("portal_connections");
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });
  it("Reconectar explica que a equipe MAX cuida da reconexão, sem mandar usar o navegador", async () => {
    state.admin = true;
    state.data = [];
    render(<PortalConnectionsPage />);
    const botao = await screen.findAllByRole("button", { name: "Reconectar" });
    botao[0].click();
    const dialogo = await screen.findByRole("dialog");
    expect(dialogo.textContent).toContain("A equipe MAX já foi avisada");
    expect(dialogo.textContent?.toLowerCase()).not.toContain("navegador");
    expect(dialogo.textContent).not.toContain("site oficial");
  });
});
