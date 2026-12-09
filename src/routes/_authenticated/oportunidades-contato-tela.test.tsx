// @vitest-environment jsdom
/**
 * F2 de Oportunidades (t_f58842a6, SPEC t_041fa6ab §4 e §7): botão "💬 Falar com {nome}", 5 testes.
 * Monta a PÁGINA REAL da rota /oportunidades. Só a rede é simulada: a leitura do mural pelo
 * cliente Supabase e as respostas das server functions. A resposta do mural NÃO é escrita à mão:
 * sai do motor real (encaixesVisiveis + contatosDoViewer) com o mesmo cálculo do servidor para a
 * pessoa logada. window.open é espionado. Total esperado: 5, conferido no afterAll. Dados fictícios.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { encaixesVisiveis, type OpportunityPost } from "@/lib/oportunidades";
import { contatosDoViewer } from "@/lib/oportunidades-contato";

const agora = Date.now();
const iso = (h: number) => new Date(agora - h * 3_600_000).toISOString();
const base = { tipo: "Casa", finalidade: "Venda", bairro: "Mangal", valor_min: null } as const;
// p1 (Ana, com teto) casa com o1 (Bruno, cadastrado) e o2 (Davi, autor do grupo SEM cadastro).
const POSTS: OpportunityPost[] = [
  {
    ...base,
    id: "p1",
    kind: "procura",
    valor_max: 1_000_000,
    valor: null,
    corretor: "Ana Fictícia",
    texto: "Procuro casa 3 quartos no Mangal até 1 milhão",
    posted_at: iso(1),
    author_profile_id: "uAna",
  },
  {
    ...base,
    id: "o1",
    kind: "oferta",
    valor_max: null,
    valor: 900_000,
    corretor: "Bruno Fictício",
    texto: "Casa à venda no Mangal, 3 dorms",
    posted_at: iso(2),
    author_profile_id: "uBruno",
  },
  {
    ...base,
    id: "o2",
    kind: "oferta",
    valor_max: null,
    valor: 850_000,
    corretor: "Davi Fictício",
    texto: "Casa no Mangal 3 dorms, 850 mil",
    posted_at: iso(3),
    author_profile_id: null,
  },
];
/** O que o servidor manda para `quem` (mesmo motor de encaixesDoMural). */
const doMotor = (quem: string, isStaff: boolean) => {
  const v = encaixesVisiveis(POSTS, [], new Set(), { userId: quem, isStaff });
  const contatos = contatosDoViewer(POSTS, [], new Set(), quem);
  return Object.keys(contatos).length ? { ...v, contatos } : v;
};

const rede = vi.hoisted(() => ({
  quem: "uAna",
  staff: false,
  motor: null as null | ((q: string, s: boolean) => unknown),
  contato: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  redirect: (o: unknown) => o,
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => ({
    middleware: () => ({
      handler: () => () => null,
      validator: () => ({ handler: () => () => null }),
    }),
  }),
  createMiddleware: () => ({ server: (f: unknown) => f }),
}));
vi.mock("@/lib/oportunidades-encaixes.functions", () => ({
  encaixesDoMural: async () => rede.motor!(rede.quem, rede.staff),
}));
vi.mock("@/lib/oportunidades-contato.functions", () => ({
  contatoDoEncaixe: (a: unknown) => rede.contato(a),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: rede.quem } }) }));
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
    supabase: { from: () => q(), rpc: () => Promise.resolve({ data: "org-a", error: null }) },
  };
});
POSTS_REDE.push(...POSTS.map(({ author_profile_id: _a, ...p }) => p));
const toastErro = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastErro, success: vi.fn() } }));

const { Route } = await import("./oportunidades");
const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

const URL_WA = "https://wa.me/5515999990002?text=Oi%2C%20Bruno!";
let abrir: ReturnType<typeof vi.spyOn>;
let executados = 0;
afterAll(() => expect(executados).toBe(5));
afterEach(() => {
  cleanup();
  abrir.mockRestore();
});
beforeEach(() => {
  rede.quem = "uAna";
  rede.staff = false;
  rede.motor = doMotor;
  rede.contato.mockReset();
  toastErro.mockReset();
  abrir = vi.spyOn(window, "open").mockImplementation(() => ({ opener: {} }) as Window);
});

/** Abre a lista do cartão da procura p1 e devolve a lista. */
async function abrirLista() {
  render(createElement(Pagina));
  const selo = await screen.findByRole("button", { name: /possível encaixe \(2\)/ });
  fireEvent.click(selo);
  return screen.findByTestId("lista-encaixes");
}
const linhaDe = (lista: HTMLElement, nome: RegExp) =>
  within(lista)
    .getAllByRole("listitem")
    .find((li) => nome.test(li.textContent ?? "")) as HTMLElement;

describe("mural — botão 'Falar com o corretor' (F2)", () => {
  it("T1: aparece só quando a rota autoriza (parte do par); gestor que não é parte vê o selo, não o botão", async () => {
    executados++;
    const lista = await abrirLista();
    const botao = within(linhaDe(lista, /Bruno/)).getByRole("button", {
      name: "💬 Falar com Bruno",
    });
    expect(botao.className).toContain("min-h-11"); // alvo ≥ 44 px no celular
    cleanup();
    rede.quem = "uGestor";
    rede.staff = true;
    const listaGestor = await abrirLista();
    expect(within(listaGestor).getAllByRole("listitem")).toHaveLength(2); // vê os pares
    expect(within(listaGestor).queryByRole("button", { name: /Falar com/ })).toBeNull();
    expect(rede.contato).not.toHaveBeenCalled();
  });

  it("T2: um toque abre o WhatsApp em nova aba, uma vez, com a URL que o servidor devolveu", async () => {
    executados++;
    rede.contato.mockResolvedValue({ status: "ok", url: URL_WA });
    const lista = await abrirLista();
    fireEvent.click(
      within(linhaDe(lista, /Bruno/)).getByRole("button", { name: /Falar com Bruno/ }),
    );
    await waitFor(() => expect(abrir).toHaveBeenCalledTimes(1));
    expect(abrir).toHaveBeenCalledWith(URL_WA, "_blank");
    expect(rede.contato).toHaveBeenCalledTimes(1);
    expect(rede.contato).toHaveBeenCalledWith({ data: { postId: "p1", targetId: "o1" } });
    await waitFor(() =>
      expect(
        within(linhaDe(lista, /Bruno/)).getByRole("button", { name: /Falar com Bruno/ }),
      ).toBeTruthy(),
    );
  });

  it("T3: nenhum window.open nem busca de telefone antes do clique", async () => {
    executados++;
    rede.contato.mockResolvedValue({ status: "ok", url: URL_WA });
    const lista = await abrirLista();
    expect(within(lista).getByRole("button", { name: /Falar com Bruno/ })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(abrir).not.toHaveBeenCalled();
    expect(rede.contato).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/99999|wa\.me/);
  });

  it("T4: erro na busca mostra o toast em português e o botão volta para tentar de novo", async () => {
    executados++;
    rede.contato.mockRejectedValueOnce(new Error("falha de rede"));
    const lista = await abrirLista();
    fireEvent.click(
      within(linhaDe(lista, /Bruno/)).getByRole("button", { name: /Falar com Bruno/ }),
    );
    await waitFor(() =>
      expect(toastErro).toHaveBeenCalledWith("Não foi possível abrir o WhatsApp. Tente de novo."),
    );
    expect(abrir).not.toHaveBeenCalled();
    const denovo = await within(linhaDe(lista, /Bruno/)).findByRole("button", {
      name: /Falar com Bruno/,
    });
    rede.contato.mockResolvedValueOnce({ status: "ok", url: URL_WA });
    fireEvent.click(denovo);
    await waitFor(() => expect(abrir).toHaveBeenCalledTimes(1));
  });

  it("T5: 'sem telefone' mostra o aviso 'chame pelo grupo' sem abrir nada (do servidor e do autor sem cadastro)", async () => {
    executados++;
    rede.contato.mockResolvedValue({ status: "sem_telefone" });
    const lista = await abrirLista();
    // Autor do grupo sem cadastro (Davi): sem botão, já com o aviso.
    const davi = linhaDe(lista, /Davi/);
    expect(within(davi).queryByRole("button", { name: /Falar com/ })).toBeNull();
    expect(within(davi).getByRole("status").textContent).toBe(
      "Sem telefone cadastrado — chame pelo grupo",
    );
    // Cadastrado, mas o servidor respondeu sem_telefone (inativo/telefone inválido).
    fireEvent.click(
      within(linhaDe(lista, /Bruno/)).getByRole("button", { name: /Falar com Bruno/ }),
    );
    expect(await within(linhaDe(lista, /Bruno/)).findByText(/chame pelo grupo/)).toBeTruthy();
    expect(within(linhaDe(lista, /Bruno/)).queryByRole("button", { name: /Falar com/ })).toBeNull();
    expect(abrir).not.toHaveBeenCalled();
  });
});
