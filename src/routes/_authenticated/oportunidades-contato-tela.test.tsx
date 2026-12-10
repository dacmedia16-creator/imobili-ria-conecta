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
/** Aba falsa devolvida por window.open: guarda para onde foi e se foi fechada. */
type AbaFalsa = { opener: unknown; closed: boolean; location: { href: string }; close: () => void };
let abas: AbaFalsa[] = [];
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
  abas = [];
  abrir = vi.spyOn(window, "open").mockImplementation(() => {
    const a: AbaFalsa = {
      opener: {},
      closed: false,
      location: { href: "" },
      close: () => void (a.closed = true),
    };
    abas.push(a);
    return a as unknown as Window;
  });
});

/** Na aba pedida, abre a lista do cartão de `autor` e devolve a lista. */
async function abrirLista(aba: RegExp = /Procurando/, autor = "Ana Fictícia") {
  render(createElement(Pagina));
  fireEvent.click(await screen.findByRole("button", { name: aba }));
  const selos = await screen.findAllByRole("button", { name: /possível encaixe/ });
  const selo = selos.find((s) => s.closest("[data-tom]")?.textContent?.includes(`👤 ${autor}`));
  expect(selo, `selo do cartão de ${autor}`).toBeTruthy();
  fireEvent.click(selo!);
  return within(selo!.closest("[data-tom]") as HTMLElement).findByTestId("lista-encaixes");
}
const linhaDe = (lista: HTMLElement, nome: RegExp) =>
  within(lista)
    .getAllByRole("listitem")
    .find((li) => nome.test(li.textContent ?? "")) as HTMLElement;
/** Promessa que a gente resolve quando quiser (resposta lenta do servidor). */
function atrasada<T>() {
  let soltar!: (v: T) => void;
  let falhar!: (e: unknown) => void;
  const p = new Promise<T>((ok, erro) => ((soltar = ok), (falhar = erro)));
  return { p, soltar, falhar };
}

describe("mural — botão 'Falar com o corretor' (F2)", () => {
  it("T1: aparece só para quem é parte, nas DUAS abas e sempre para o colega; gestor que não é parte não vê", async () => {
    executados++;
    // Aba Procurando, cartão da procura de Ana: fala com Bruno; Davi (sem cadastro) = aviso.
    let lista = await abrirLista(/Procurando/, "Ana Fictícia");
    const botao = within(linhaDe(lista, /Bruno/)).getByRole("button", {
      name: "💬 Falar com Bruno",
    });
    expect(botao.className).toContain("min-h-11"); // alvo ≥ 44 px no celular
    expect(within(linhaDe(lista, /Davi/)).getByRole("status").textContent).toMatch(
      /chame pelo grupo/,
    );
    cleanup();
    // Aba Oferecendo, cartão da oferta de Bruno: a linha é a procura da própria Ana, e o botão
    // fala com o COLEGA (Bruno), nunca "Falar com Ana".
    lista = await abrirLista(/Oferecendo/, "Bruno Fictício");
    expect(
      within(linhaDe(lista, /Ana/)).getByRole("button", { name: "💬 Falar com Bruno" }),
    ).toBeTruthy();
    expect(within(lista).queryByRole("button", { name: /Falar com Ana/ })).toBeNull();
    cleanup();
    lista = await abrirLista(/Oferecendo/, "Davi Fictício");
    expect(within(linhaDe(lista, /Ana/)).queryByRole("button", { name: /Falar com/ })).toBeNull();
    expect(within(linhaDe(lista, /Ana/)).getByRole("status").textContent).toMatch(
      /chame pelo grupo/,
    );
    cleanup();
    // Gestor (staff) não é parte: vê os pares nas duas abas, sem botão nem aviso.
    rede.quem = "uGestor";
    rede.staff = true;
    lista = await abrirLista(/Procurando/, "Ana Fictícia");
    expect(within(lista).getAllByRole("listitem")).toHaveLength(2);
    expect(within(lista).queryByRole("button", { name: /Falar com/ })).toBeNull();
    expect(within(lista).queryByRole("status")).toBeNull();
    cleanup();
    lista = await abrirLista(/Oferecendo/, "Bruno Fictício");
    expect(within(lista).getAllByRole("listitem")).toHaveLength(1);
    expect(within(lista).queryByRole("button", { name: /Falar com/ })).toBeNull();
    expect(rede.contato).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
  });

  it("T2: um toque abre a nova aba JÁ no toque; com resposta lenta a aba recebe o wa.me e o mural fica; pop-up barrado vira link de nova aba", async () => {
    executados++;
    const mural = window.location.href;
    const lenta = atrasada<{ status: "ok"; url: string }>();
    rede.contato.mockReturnValueOnce(lenta.p);
    const lista = await abrirLista();
    fireEvent.click(
      within(linhaDe(lista, /Bruno/)).getByRole("button", { name: /Falar com Bruno/ }),
    );
    // Ainda sem resposta: a aba já foi aberta (dentro do gesto), em branco e sem opener.
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith("", "_blank");
    expect(abas[0].opener).toBeNull();
    expect(abas[0].location.href).toBe("");
    expect(within(linhaDe(lista, /Bruno/)).getByRole("button", { name: "Abrindo…" })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30)); // a rede demora
    lenta.soltar({ status: "ok", url: URL_WA });
    await waitFor(() => expect(abas[0].location.href).toBe(URL_WA));
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abas[0].closed).toBe(false);
    expect(rede.contato).toHaveBeenCalledWith({ data: { postId: "p1", targetId: "o1" } });
    expect(window.location.href).toBe(mural); // o mural não saiu do lugar
    const denovo = await within(linhaDe(lista, /Bruno/)).findByRole("button", {
      name: /Falar com Bruno/,
    });
    // Navegador barrou até no toque (open devolve null): nada de trocar o mural; aparece um link
    // que abre o wa.me em NOVA aba no próximo toque.
    abrir.mockImplementationOnce(() => null);
    rede.contato.mockResolvedValueOnce({ status: "ok", url: URL_WA });
    fireEvent.click(denovo);
    const link = await within(linhaDe(lista, /Bruno/)).findByRole("link", {
      name: /Abrir WhatsApp com Bruno/,
    });
    expect(link.getAttribute("href")).toBe(URL_WA);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.className).toContain("min-h-11");
    expect(window.location.href).toBe(mural);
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

  it("T4: erro (mesmo lento) fecha a aba aberta no toque, mostra o toast e o botão tenta de novo", async () => {
    executados++;
    const lenta = atrasada<never>();
    rede.contato.mockReturnValueOnce(lenta.p);
    const lista = await abrirLista();
    fireEvent.click(
      within(linhaDe(lista, /Bruno/)).getByRole("button", { name: /Falar com Bruno/ }),
    );
    expect(abas).toHaveLength(1);
    lenta.falhar(new Error("falha de rede"));
    await waitFor(() =>
      expect(toastErro).toHaveBeenCalledWith("Não foi possível abrir o WhatsApp. Tente de novo."),
    );
    expect(abas[0].closed).toBe(true); // sem aba órfã
    expect(abas[0].location.href).toBe("");
    const denovo = await within(linhaDe(lista, /Bruno/)).findByRole("button", {
      name: /Falar com Bruno/,
    });
    rede.contato.mockResolvedValueOnce({ status: "ok", url: URL_WA });
    fireEvent.click(denovo);
    await waitFor(() => expect(abas[1]?.location.href).toBe(URL_WA));
    expect(abrir).toHaveBeenCalledTimes(2);
  });

  it("T5: 'sem telefone' mostra o aviso 'chame pelo grupo', fecha a aba e não abre nada (do servidor e do autor sem cadastro)", async () => {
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
    expect(abas).toHaveLength(1);
    expect(abas[0].closed).toBe(true); // sem aba órfã
    expect(abas[0].location.href).toBe(""); // nada foi aberto
  });
});
