// @vitest-environment jsdom
/**
 * F1 de Oportunidades (t_628585d9, SPEC t_041fa6ab §4 e §7): tela do mural, 3 testes.
 * Monta a PÁGINA REAL da rota /oportunidades; só a rede é simulada (leitura do mural pelo cliente
 * Supabase e a resposta da server function encaixesDoMural). Revisão 1: a resposta dos encaixes
 * NÃO é escrita à mão — sai do motor real (encaixesVisiveis) com os mesmos posts e captação, como o
 * servidor calcula para um gestor. Total esperado: 3, conferido no afterAll. Dados fictícios.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { captureCandidate, encaixesVisiveis, type OpportunityPost } from "@/lib/oportunidades";

const agora = Date.now();
const iso = (horasAtras: number) => new Date(agora - horasAtras * 3_600_000).toISOString();
const base = {
  tipo: "Casa",
  finalidade: "Venda",
  bairro: "Mangal",
  valor_min: null,
  valor_max: null,
  valor: null,
} as const;
// Uma oferta (o1) e três procuras de corretores diferentes:
//   p2 e p3 com teto que cobre a oferta → completas, em datas diferentes (p3 mais nova que p2);
//   p1 sem teto, a MAIS NOVA de todas → parcial 💡. No cartão da oferta, nível vem antes da data.
const POSTS: OpportunityPost[] = [
  {
    ...base,
    id: "p1",
    kind: "procura",
    corretor: "Ana Fictícia",
    texto: "Alguém com casa 3 quartos no Mangal?",
    posted_at: iso(1),
    author_profile_id: "uAna",
  },
  {
    ...base,
    id: "p3",
    kind: "procura",
    valor_max: 950_000,
    corretor: "Davi Fictício",
    texto: "Procuro casa no Mangal até 950 mil",
    posted_at: iso(10),
    author_profile_id: "uDavi",
  },
  {
    ...base,
    id: "p2",
    kind: "procura",
    valor_max: 900_000,
    corretor: "Eva Fictícia",
    texto: "Procuro casa no Mangal até 900 mil",
    posted_at: iso(30),
    author_profile_id: "uEva",
  },
  {
    ...base,
    id: "o1",
    kind: "oferta",
    valor: 850_000,
    corretor: "Bruno Fictício",
    texto: "Casa à venda no Mangal, 3 dorms, R$ 850 mil",
    posted_at: iso(3),
    author_profile_id: "uBruno",
  },
];
const CAPTACAO = captureCandidate({
  id: "c1",
  captor_id: "uCaio",
  captor_nome: "Caio Fictício",
  tipo_imovel: "Casa",
  bairro: "Mangal",
  municipio: "Sorocaba",
  valor_imovel: "1.100.000,00",
  quartos: "3",
});
const doMotor = () =>
  encaixesVisiveis(POSTS, [CAPTACAO], new Set(), { userId: "uGestor", isStaff: true });

// Rede da server function: `falhar` chamadas seguidas antes de responder.
const rede = vi.hoisted(() => ({ falhar: 0, chamadas: 0, motor: null as null | (() => unknown) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  redirect: (o: unknown) => o,
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  // F2: contatoDoEncaixe também registra um .validator (a tela da F1 não o chama).
  createServerFn: () => ({
    middleware: () => ({
      handler: () => () => null,
      validator: () => ({ handler: () => () => null }),
    }),
  }),
  createMiddleware: () => ({ server: (f: unknown) => f }),
}));
vi.mock("@/lib/oportunidades-encaixes.functions", () => ({
  encaixesDoMural: async () => {
    rede.chamadas++;
    if (rede.falhar > 0) {
      rede.falhar--;
      throw new Error("Não foi possível calcular os encaixes.");
    }
    return rede.motor!();
  },
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "uGestor" } }) }));
vi.mock("@/lib/oportunidades-module", () => ({ guardOpportunitiesRoute: () => undefined }));
const POSTS_REDE = vi.hoisted(() => [] as unknown[]);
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
// A leitura do mural pelo navegador não traz o autor (author_profile_id fica no servidor).
POSTS_REDE.push(...POSTS.map(({ author_profile_id: _a, ...p }) => p));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { Route } = await import("./oportunidades");
const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

let executados = 0;
afterAll(() => expect(executados).toBe(3));
afterEach(cleanup);
beforeEach(() => {
  rede.falhar = 0;
  rede.chamadas = 0;
  rede.motor = doMotor;
});

const seloSemValor = (n: number) =>
  screen.findByRole("button", { name: new RegExp(`Pode servir — sem faixa de valor \\(${n}\\)`) });

describe("mural — encaixe parcial 💡 (F1)", () => {
  it("T1: selo 💡 aparece (com 🤝 ao lado); se o cálculo falha, o mural fica, avisa e 'Tentar de novo' traz o selo", async () => {
    executados++;
    rede.falhar = 1;
    render(createElement(Pagina));
    // Falha: os anúncios continuam na tela, com aviso em português e saída.
    const aviso = await screen.findByRole("alert");
    expect(aviso.textContent).toMatch(/Não deu para conferir os encaixes agora/);
    expect(await screen.findByText(/Alguém com casa 3 quartos no Mangal\?/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pode servir/ })).toBeNull();
    // Recupera: um toque, mesma página, sem recarregar.
    fireEvent.click(within(aviso).getByRole("button", { name: "Tentar de novo" }));
    // Procura p1 (sem teto): parcial com a oferta o1 e com a captação c1.
    const selo = await seloSemValor(2);
    expect(rede.chamadas).toBe(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(selo.textContent).toContain("💡");
    // Procura p3 (com teto 950 mil): completa com a oferta → 🤝 continua igual.
    expect(screen.getAllByRole("button", { name: /possível encaixe \(1\)/ })).toHaveLength(2);
    expect(selo.className).toContain("min-h-11"); // alvo de toque no celular (medido no Chrome)
  });

  it("T2: legenda ganha o 💡 e explica que não manda WhatsApp", async () => {
    executados++;
    render(createElement(Pagina));
    await seloSemValor(2);
    const legendas = screen.getAllByText(/Pode servir — sem faixa de valor/);
    const daLegenda = legendas.find((el) => el.tagName === "SPAN" && !el.closest("button"));
    expect(daLegenda).toBeTruthy();
    expect(daLegenda!.parentElement!.textContent).toMatch(/não manda WhatsApp/);
    expect(screen.queryByRole("alert")).toBeNull(); // sucesso: sem aviso de falha
  });

  it("T3: no cartão da oferta, completas antes da parcial mais nova; entre completas, a mais recente primeiro", async () => {
    executados++;
    // Conferência do motor (não da tela): o servidor manda p3, p2 (completas) e p1 (parcial).
    expect(doMotor().grupo.o1).toEqual([
      { id: "p3", nivel: "completo" },
      { id: "p2", nivel: "completo" },
      { id: "p1", nivel: "sem_valor" },
    ]);
    render(createElement(Pagina));
    await seloSemValor(2);
    fireEvent.click(screen.getByRole("button", { name: /Oferecendo/ }));
    const cartao = (await screen.findByText(/Casa à venda no Mangal, 3 dorms/)).closest(
      "[data-tom]",
    ) as HTMLElement;
    expect(within(cartao).getByRole("button", { name: /possível encaixe \(2\)/ })).toBeTruthy();
    fireEvent.click(within(cartao).getByRole("button", { name: /Pode servir.*\(1\)/ }));
    const lista = await within(cartao).findByTestId("lista-encaixes");
    const linhas = within(lista)
      .getAllByRole("listitem")
      .map((li) => li.querySelector("span")!.textContent!);
    expect(linhas).toHaveLength(3);
    expect(linhas[0]).toMatch(/^🤝 Procura de Davi/); // completa, 10 h atrás
    expect(linhas[1]).toMatch(/^🤝 Procura de Eva/); // completa, 30 h atrás
    expect(linhas[2]).toMatch(/^💡 Procura de Ana.*sem faixa de valor$/); // parcial, 1 h atrás
    await waitFor(() => expect(within(lista).getAllByText(/Não encaixa/)).toHaveLength(3));
  });
});
