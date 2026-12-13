// @vitest-environment jsdom
/**
 * F2 "Ações de divulgação" (SPEC t_68259b16 §8 casos 21 e 22, cartão t_a080a254) — a TELA real do Feedback
 * (rota /feedback, com guarda real) e o supabase-js real; só o transporte é simulado e devolve, por usuário, o
 * que a RLS de produção entrega (owner_feedback_can_edit e listing_paid_traffic_entries: só R/G/A veem).
 * Dados sintéticos (sem nome/telefone real). Sentinela de investimento 98765,43.
 */
import { createClient } from "@supabase/supabase-js";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterAll, afterEach, expect, it, vi } from "vitest";

const codigo = "630000001-42";
let usuario: { id: string } | null = null;
let papel = "corretor";
const chamadas: string[] = [];
/** Quem a RLS deixa ver/lançar no imóvel (owner_feedback_can_edit). */
const PODE = new Set(["corretor-a", "gestor-a", "admin-a"]);
const acoes = [
  { canal: "meta", inicio: "2026-09-10", fim: "2026-09-16", visualizacoes: 1200, contatos: 3 },
  {
    canal: "panfletagem",
    inicio: "2026-09-10",
    fim: "2026-09-16",
    visualizacoes: 500,
    contatos: 3,
  },
  { canal: "plantao", inicio: "2026-09-20", fim: "2026-09-20", visualizacoes: 12, contatos: 2 },
  // Fora do período do relatório (06/09 a 05/10): só na tela interna.
  { canal: "placa", inicio: "2026-09-01", fim: "2026-10-30", visualizacoes: 0, contatos: 4 },
].map((a, i) => ({
  id: `p${i}`,
  listing_code: codigo,
  code_key: codigo,
  canal_descricao: null,
  investimento: 98765.43,
  observacao: "NOTA-INTERNA-XYZ",
  created_by: "corretor-a",
  updated_by: "corretor-a",
  created_at: "2026-10-01T12:00:00Z",
  updated_at: "2026-10-01T12:00:00Z",
  ...a,
}));

const banco = createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const recurso = url.pathname.split("/").at(-1)!;
      chamadas.push(recurso);
      const ve = !!usuario && PODE.has(usuario.id);
      const antigas = url.searchParams.getAll("collected_on").some((x) => x.startsWith("lt."));
      const respostas: Record<string, unknown> = {
        owner_feedback_enabled: true,
        owner_feedback_can_edit: ve,
        current_org_id: "a",
        portal_listing_snapshots:
          usuario && !antigas
            ? [
                {
                  portal: "imovelweb",
                  listing_code: codigo,
                  broker_id: "corretor-a",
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
        // RLS: só quem pode editar recebe as linhas (e com investimento/observação, pela leitura interna).
        listing_paid_traffic_entries: ve ? acoes : [],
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
afterAll(() => expect(executados).toBe(2));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function abrir(id: string, role = "corretor") {
  cleanup();
  vi.setSystemTime(new Date("2026-10-06T15:00:00Z"));
  chamadas.length = 0;
  usuario = { id };
  papel = role;
  await beforeLoad();
  render(<Pagina />);
  await screen.findByText(/Imóvel 630000001-42/);
}
const LINHAS = [
  "Meta Ads (10/09 a 16/09): 1.200 visualizações, 3 contatos",
  "Panfletagem (10/09 a 16/09): 500 panfletos entregues, 3 contatos",
  "Plantão/open house (em 20/09): 12 visitantes, 2 contatos",
];

it("§8.21 quem não pode lançar (podeLancar=false: outro corretor O, vistoria/contratos V) não vê o quadro nem valor", async () => {
  executados++;
  for (const [id, role] of [
    ["outro-a", "corretor"],
    ["vistoria-a", "vistoria"],
    ["contratos-a", "contratos"],
  ]) {
    await abrir(id, role);
    // Espera a resposta de permissão chegar antes de afirmar a ausência.
    await vi.waitFor(() => expect(chamadas).toContain("owner_feedback_can_edit"));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("trafego-pago-card"), id).toBeNull();
    expect(screen.queryByRole("button", { name: /Lançar ação/ }), id).toBeNull();
    expect(screen.queryByTestId("feedback-linha-pago"), id).toBeNull();
    expect(document.body.textContent, id).not.toMatch(
      /98\.765|98765|NOTA-INTERNA|Valor \(interno\)/,
    );
  }
  // Controle positivo: R, G e A veem o quadro e o valor interno.
  for (const [id, role] of [
    ["corretor-a", "corretor"],
    ["gestor-a", "gestor"],
    ["admin-a", "admin"],
  ]) {
    await abrir(id, role);
    expect(await screen.findByTestId("trafego-pago-card"), id).toBeTruthy();
    expect(screen.getAllByTestId("trafego-pago-investido")[0].textContent).toContain("98.765,43");
  }
});

it('§8.22 resumo na tela: uma linha por ação, título "Ações de divulgação", "+ Lançar ação", sem "Tráfego pago (Meta/Google)"', async () => {
  executados++;
  await abrir("corretor-a");
  const bloco = await screen.findByTestId("feedback-linha-pago");
  expect(within(bloco).getByText("Ações de divulgação")).toBeTruthy();
  const itens = within(screen.getByTestId("feedback-acoes-linhas"))
    .getAllByRole("listitem")
    .map((li) => li.textContent?.replace(/^•\s*/, ""));
  expect(itens).toEqual(LINHAS); // Placa fora do período não entra
  expect(screen.getByText("Números dos portais e ações de divulgação")).toBeTruthy();
  // Total: views só de anúncio (120 portal + 1.200 Meta); contatos de todas (3 + 3 + 3 + 2).
  expect(screen.getByTestId("feedback-total").textContent).toContain(
    "1.320 visualizações · 11 contatos",
  );
  expect(screen.getByRole("button", { name: /Lançar ação/ })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Tráfego pago|tráfego pago/);
  expect(bloco.textContent).not.toMatch(/98\.765|NOTA-INTERNA/);
  // Mesmas linhas no WhatsApp montado pela tela.
  const link = screen.getByRole<HTMLAnchorElement>("link", { name: /Enviar pelo meu WhatsApp/ });
  const texto = new URL(link.href).searchParams.get("text") ?? "";
  for (const l of LINHAS) expect(texto).toContain(`• ${l}`);
  expect(texto).not.toMatch(/98\.765|98765|NOTA-INTERNA|Placa/);
});
