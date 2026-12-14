// @vitest-environment jsdom
// F3 — kit modelo-rota-real: rota e guarda reais, Supabase real com transporte sintético.
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterAll, afterEach, expect, it, vi } from "vitest";

const codigo = "630000001-42";
const dono = { id: "corretor-a" };
let usuario: { id: string } | null = dono;
let papel = "corretor";
let vinculada = false;
const chamadas: string[] = [];
let filtroLista: string | null = null;
const acoes = [
  {
    id: "m",
    list: "marketing",
    label: "Fotos do imóvel",
    category: "Divulgação",
    weight: "vital",
    sort: 1,
  },
  {
    id: "c",
    list: "checklist",
    label: "Roteiro interno",
    category: "Antes da captação",
    weight: null,
    sort: 2,
  },
];

const banco = createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const recurso = url.pathname.split("/").at(-1)!;
      chamadas.push(recurso);
      // Devolve as duas listas mesmo com o filtro para testar também o recorte local.
      if (recurso === "owner_feedback_actions") filtroLista = url.searchParams.get("list");
      // Simula o recorte que o banco entrega. Não é teste de RLS.
      const visivel = usuario && usuario.id !== "outro-a" && usuario.id !== "corretor-b";
      const antigas = url.searchParams.getAll("collected_on").some((x) => x.startsWith("lt."));
      const respostas: Record<string, unknown> = {
        owner_feedback_enabled: true,
        owner_feedback_can_edit: !!visivel,
        current_org_id: usuario?.id === "corretor-b" ? "b" : "a",
        portal_listing_snapshots:
          visivel && !antigas
            ? [
                {
                  portal: "imovelweb",
                  listing_code: codigo,
                  broker_id: dono.id,
                  collected_on: "2026-10-06",
                  window_kind: "last30",
                  window_from: "2026-09-06",
                  window_to: "2026-10-05",
                  impressions: 900,
                  views: 120,
                  contacts: 3,
                  error: null,
                },
              ]
            : [],
        owner_feedback_actions: acoes,
        owner_feedback_historico: acoes.map(({ id }) => ({
          action_id: id,
          listing_code: codigo,
          done_at: "2026-10-05T15:00:00Z",
        })),
        owner_feedback_captacao: vinculada ? { capture_id: "cap", link_status: "ativo" } : null,
        exclusive_plan_view: [
          { ...acoes[0], action_id: "m", in_plan: true, done_on: "2026-10-05" },
        ],
      };
      return Response.json(recurso in respostas ? respostas[recurso] : []);
    },
  },
});
vi.spyOn(banco.auth, "getSession").mockImplementation(
  async () =>
    ({
      data: { session: usuario ? { user: usuario } : null },
      error: null,
    }) as Awaited<ReturnType<typeof banco.auth.getSession>>,
);
vi.mock("@/integrations/supabase/client", () => ({ supabase: banco }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: usuario, hasAny: (p: string[]) => p.includes(papel) }),
}));
vi.mock("@/lib/owner-feedback.functions", () => ({ suggestOwnerRecommendation: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => ({ codigo }) }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  redirect: () => new Error("redirecionado"),
}));
const { Route } = await import("./feedback");
const { component: Pagina, beforeLoad } = Route.options as unknown as {
  component: ComponentType;
  beforeLoad: () => Promise<void>;
};

let executados = 0;
afterAll(() => expect(executados).toBe(3));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function abrir(id: string | null = dono.id, role = "corretor", comPlano = false) {
  cleanup();
  vi.setSystemTime(new Date("2026-10-06T15:00:00Z"));
  chamadas.length = 0;
  filtroLista = null;
  usuario = id ? { id } : null;
  papel = role;
  vinculada = comPlano;
  await beforeLoad();
  render(<Pagina />);
}
const plano = () => screen.findByRole("button", { name: /Plano de marketing/i });

it("F3.1 Feedback não mostra o checklist do corretor para nenhum papel", async () => {
  executados++;
  for (const role of ["corretor", "gestor", "team_leader", "admin", "super_admin"]) {
    await abrir(role === "corretor" ? dono.id : `${role}-a`, role);
    expect((await plano()).textContent).toContain("1 de 1");
    expect(chamadas).toContain("owner_feedback_historico");
    expect(document.body.textContent, role).not.toMatch(/checklist|Roteiro interno/i);
    expect(filtroLista).toBe("eq.marketing");
  }
  for (const id of ["outro-a", "corretor-b"]) {
    await abrir(id);
    await screen.findByText(/Ainda não encontramos anúncios/);
    expect(chamadas).toContain("portal_listing_snapshots");
    expect(chamadas).not.toContain("owner_feedback_historico");
    expect(document.body.textContent).not.toMatch(/checklist|Revisar e enviar/i);
  }
  await expect(abrir(null)).rejects.toThrow("redirecionado");
  expect(chamadas).toEqual([]);
});

it("F3.5 WhatsApp leva o plano da captação, sem checklist", async () => {
  executados++;
  await abrir(dono.id, "corretor", true);
  await screen.findByText("Plano de Marketing da captação");
  const link = screen.getByRole<HTMLAnchorElement>("link", { name: /Enviar pelo meu WhatsApp/ });
  const texto = new URL(link.href).searchParams.get("text");
  expect(texto).toContain("O que já fizemos: fotos do imóvel (05/10).");
  expect(texto).not.toMatch(/checklist|Roteiro interno/i);
  expect(document.body.textContent).not.toMatch(/checklist|Roteiro interno/i);
});

it("F3.6 Feedback mantém o Plano de Marketing e só promete o PDF para ações do plano", async () => {
  executados++;
  await abrir();
  fireEvent.click(await plano());
  const item = screen.getByRole("checkbox", { name: /Fotos do imóvel/ });
  expect(item.getAttribute("aria-checked")).toBe("true");
  expect(
    screen.getByText(/As ações marcadas no Plano de Marketing aparecem no PDF do proprietário/),
  ).toBeTruthy();
  expect(document.body.textContent).not.toMatch(
    /O que estiver marcado aparece no PDF|Roteiro interno/i,
  );
});
