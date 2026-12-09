// @vitest-environment jsdom
/**
 * F1 de Oportunidades (t_628585d9, SPEC t_041fa6ab §4 e §7): tela do mural, 3 testes.
 * Monta a PÁGINA REAL da rota /oportunidades; só a rede é simulada (leitura do mural pelo cliente
 * Supabase e a resposta da server function encaixesDoMural, no formato novo {id, nivel}).
 * Total esperado: 3, conferido no afterAll. Dados fictícios.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const agora = Date.now();
const iso = (horasAtras: number) => new Date(agora - horasAtras * 3_600_000).toISOString();
const base = {
  tipo: "Casa",
  finalidade: "Venda",
  bairro: "Mangal",
  valor_min: null,
  valor_max: null,
  valor: null,
};
const POSTS = [
  {
    ...base,
    id: "p1",
    kind: "procura",
    corretor: "Ana Fictícia",
    texto: "Casa 3 quartos no Mangal?",
    posted_at: iso(1),
  },
  {
    ...base,
    id: "o1",
    kind: "oferta",
    valor: 1_100_000,
    corretor: "Bruno Fictício",
    texto: "Casa 3 dorms",
    posted_at: iso(2),
  },
  {
    ...base,
    id: "o2",
    kind: "oferta",
    valor: 880_000,
    corretor: "Duda Fictícia",
    texto: "Casa 3 dorms",
    posted_at: iso(3),
  },
];
// O servidor manda a lista já na ordem; a tela intercala grupo × equipe por nível.
const ENCAIXES = vi.hoisted(() => ({
  grupo: {
    p1: [
      { id: "o2", nivel: "completo" },
      { id: "o1", nivel: "sem_valor" },
    ],
  },
  equipe: {
    p1: [
      {
        id: "c1",
        captor_nome: "Caio Fictício",
        bairro: "Mangal",
        municipio: "Sorocaba",
        valor: 870_000,
        nivel: "completo",
      },
      {
        id: "c2",
        captor_nome: "Eva Fictícia",
        bairro: "Mangal",
        municipio: "Sorocaba",
        valor: 1_100_000,
        nivel: "sem_valor",
      },
    ],
  },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  redirect: (o: unknown) => o,
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => ({ middleware: () => ({ handler: () => () => null }) }),
  createMiddleware: () => ({ server: (f: unknown) => f }),
}));
vi.mock("@/lib/oportunidades-encaixes.functions", () => ({
  encaixesDoMural: () => Promise.resolve(ENCAIXES),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "u-gestor" } }) }));
vi.mock("@/lib/oportunidades-module", () => ({ guardOpportunitiesRoute: () => undefined }));
vi.mock("@/integrations/supabase/client", () => {
  const q = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "gte", "order", "limit", "eq", "in"]) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: POSTS_REDE, error: null }).then(ok);
    return b;
  };
  return {
    supabase: {
      from: () => q(),
      rpc: () => Promise.resolve({ data: "org-a", error: null }),
    },
  };
});
const POSTS_REDE = vi.hoisted(() => [] as unknown[]);
POSTS_REDE.push(...POSTS);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { Route } = await import("./oportunidades");
const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

let executados = 0;
afterAll(() => expect(executados).toBe(3));
afterEach(cleanup);

async function abrirCartaoDaProcura() {
  render(createElement(Pagina));
  const selo = await screen.findByRole("button", {
    name: /Pode servir — sem faixa de valor \(2\)/,
  });
  return selo;
}

describe("mural — encaixe parcial 💡 (F1)", () => {
  it("T1: selo 'Pode servir — sem faixa de valor' aparece com a contagem dos parciais, ao lado de 🤝/⭐", async () => {
    executados++;
    const selo = await abrirCartaoDaProcura();
    expect(selo.textContent).toContain("💡");
    expect(screen.getByRole("button", { name: /possível encaixe \(1\)/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /captação da equipe \(1\)/ })).toBeTruthy();
    // alvo de toque no celular (≥ 44 px pela classe min-h-11)
    expect(selo.className).toContain("min-h-11");
  });

  it("T2: legenda ganha o 💡 e explica que não manda WhatsApp", async () => {
    executados++;
    await abrirCartaoDaProcura();
    const legendas = screen.getAllByText(/Pode servir — sem faixa de valor/);
    const daLegenda = legendas.find((el) => el.tagName === "SPAN" && !el.closest("button"));
    expect(daLegenda).toBeTruthy();
    expect(daLegenda!.parentElement!.textContent).toMatch(/não manda WhatsApp/);
  });

  it("T3: lista aberta sai na ordem completo → sem valor", async () => {
    executados++;
    const selo = await abrirCartaoDaProcura();
    fireEvent.click(selo);
    const lista = await screen.findByTestId("lista-encaixes");
    const linhas = within(lista)
      .getAllByRole("listitem")
      .map((li) => li.querySelector("span")!.textContent!);
    expect(linhas).toHaveLength(4);
    expect(linhas[0]).toMatch(/^🤝 Oferta de Duda/);
    expect(linhas[1]).toMatch(/^⭐ Captação de Caio/);
    expect(linhas[2]).toMatch(/^💡 Oferta de Bruno.*sem faixa de valor$/);
    expect(linhas[3]).toMatch(/^💡 Captação de Eva.*sem faixa de valor$/);
    await waitFor(() => expect(within(lista).getAllByText(/Não encaixa/)).toHaveLength(4));
  });
});
