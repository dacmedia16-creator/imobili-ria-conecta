// @vitest-environment jsdom
/**
 * Fatia 4 da SPEC t_1877a57d (item 5, §10 B1–B7), cartão t_41563569: dica "2 letras ou mais" na busca de
 * Vendas. Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts): a ROTA REAL (`vendas.index.tsx`,
 * componente montado) com o supabase-js REAL; só o `fetch` é falso e registra cada chamada à rede. A busca
 * passa pela consulta real (fetchVendasComerciaisPaginadas → rpc list_vendas_comerciais_paginadas).
 *
 * A dica aparece só quando q.trim().length === 1. A regra de 2 letras continua no banco
 * (vendas_busca_corretor_ids, migration 20270328120000) e NÃO muda: a tela não chama essa função direto
 * e manda o termo como está (B5). Nenhum dado real: ids e textos fictícios.
 */
import { createElement, type ComponentType } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = { url: string; metodo: string; corpo: Record<string, unknown> | null };
const estado = {
  chamadas: [] as Chamada[],
  externas: 0,
  // true = a lista devolve 0 vendas quando há termo de busca.
  semResultadoNaBusca: false,
};

const hoje = new Date();
const dataNoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
const UID = "a0000000-0000-4000-8000-000000000003";
const VENDA_FICTICIA = {
  id: "50000000-0000-4000-8000-000000000001",
  status: "rascunho",
  valor_negociado: 500000,
  imovel_id: null,
  codigo_interno: "C-FICT-1",
  corretor_captador: null,
  corretor_vendedor: null,
  updated_at: dataNoMes,
  created_at: dataNoMes,
  corretor_id: UID,
  modalidade: "venda",
  data_assinatura: null,
  data_venda: dataNoMes,
  corretores_ids: [UID],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return json({}, 404);
  }
  const caminho = url.slice(URL_SB.length);
  const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  estado.chamadas.push({ url: caminho, metodo: init?.method ?? "GET", corpo });
  if (
    caminho.startsWith("/rest/v1/rpc/list_vendas_comerciais_paginadas") // inclui a _fila
  ) {
    const termo = (corpo?._q as string | null) ?? null;
    if (termo !== null && estado.semResultadoNaBusca)
      return json({ rows: [], total_count: 0, total_valor: 0 });
    return json({ rows: [VENDA_FICTICIA], total_count: 1, total_valor: 500000 });
  }
  if (caminho.startsWith("/rest/v1/rpc/vendas_busca_corretor_ids")) return json([]);
  if (caminho.startsWith("/rest/v1/rpc/")) return json([]);
  return json([]); // tabelas (perfis, histórico, equipes…): nada além do mínimo
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// Cliente do app = supabase-js REAL com chave pública fictícia; só a rede é o fetch falso.
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});

// Roteador e sessão: o que o layout _authenticated entrega à tela (corretor logado).
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
  useRouter: () => ({ invalidate: vi.fn() }),
}));
vi.mock("@/lib/auth", () => {
  const roles = ["corretor"];
  const valor = {
    user: { id: UID },
    roles,
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  };
  return { useAuth: () => valor };
});

// ---------------------------------------------------------------- ajudantes
const DICA = "Para buscar pelo nome do corretor, digite 2 letras ou mais.";
const ROTULO = "Buscar por código, imóvel, endereço, bairro, cliente ou corretor";
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const chamadasLista = () =>
  estado.chamadas.filter(
    (c) =>
      c.url.startsWith("/rest/v1/rpc/list_vendas_comerciais_paginadas") &&
      c.corpo?._page_size !== 1, // pageSize 1 = contagem do atalho "Sua vez"
  );
const carregando = () => !!document.querySelector('[aria-label="Carregando vendas"]');

async function abrirTela() {
  const { Route } = await import("./vendas.index");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(Tela));
  for (let i = 0; i < 60; i++) {
    await esperar(100);
    if (!carregando() && chamadasLista().length > 0) break;
  }
  await esperar(300);
}

async function buscar(termo: string) {
  fireEvent.change(screen.getByLabelText(ROTULO), { target: { value: termo } });
  const esperado = termo.trim() || null;
  for (let i = 0; i < 40; i++) {
    await esperar(100);
    if (chamadasLista().at(-1)?.corpo?._q === esperado && !carregando()) break;
  }
  await esperar(200);
  // A consulta REAL desta busca chegou à rede com o termo aparado (prova que a rota rodou de verdade).
  expect(chamadasLista().at(-1)?.corpo?._q).toBe(esperado);
}

function celular390() {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  window.matchMedia = ((query: string) => ({
    matches: /max-width:\s*767px/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const TOTAL_ESPERADO = 7; // B1–B7 da §10 "Fatia 4". Mudou? explique no PR.
let executados = 0;
const matchMediaOriginal = window.matchMedia;

beforeEach(() => {
  Object.assign(estado, { chamadas: [], externas: 0, semResultadoNaBusca: false });
  window.history.replaceState(null, "", "/vendas");
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  window.matchMedia = matchMediaOriginal;
});

describe(
  "Vendas — dica da busca com 1 letra (rota real, supabase-js real)",
  { timeout: 90_000 },
  () => {
    it("B1: 1 letra mostra a dica com o texto exato, logo abaixo do campo", async () => {
      executados++;
      await abrirTela();
      await buscar("m");
      const dica = screen.getByTestId("vendas-busca-dica");
      expect(dica.textContent).toBe(DICA);
      // Mesma linha de busca, logo depois do campo (nada entre os dois).
      expect(screen.getByTestId("vendas-busca").nextElementSibling).toBe(dica);
      // Com resultado, a lista continua: a dica não troca a lista por tela vazia.
      expect(screen.queryByTestId("vendas-busca-vazia")).toBeNull();
      expect(estado.externas).toBe(0);
    });

    it("B2: 0 letras (campo vazio) não mostra a dica", async () => {
      executados++;
      await abrirTela();
      expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
      await buscar("m");
      expect(screen.getByTestId("vendas-busca-dica")).toBeTruthy();
      await buscar("");
      expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
      expect(document.body.textContent).not.toContain(DICA);
    });

    it("B3: 2 letras ou mais não mostram a dica", async () => {
      executados++;
      await abrirTela();
      for (const termo of ["ma", " ma ", "mar"]) {
        await buscar(termo);
        expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
        expect(document.body.textContent).not.toContain(DICA);
      }
    });

    it("B4: 1 letra e 0 resultados — a tela 'nenhuma venda encontrada' traz também a dica", async () => {
      executados++;
      estado.semResultadoNaBusca = true;
      await abrirTela();
      await buscar("m");
      const vazio = screen.getByTestId("vendas-busca-vazia");
      expect(vazio.textContent).toContain("Nenhuma venda encontrada para “m”");
      expect(vazio.textContent).toContain(DICA);
      expect(screen.getByRole("button", { name: "Limpar busca" })).toBeTruthy();
      // Controle: com 2 letras e 0 resultados, o vazio da busca vem SEM a dica.
      await buscar("ma");
      expect(screen.getByTestId("vendas-busca-vazia").textContent).not.toContain(DICA);
    });

    it("B5: 1 letra NÃO chama vendas_busca_corretor_ids e manda o termo sem mudança (regra de 2 letras intacta)", async () => {
      executados++;
      await abrirTela();
      await buscar("m");
      expect(estado.chamadas.some((c) => c.url.includes("vendas_busca_corretor_ids"))).toBe(false);
      // A tela só manda _q à RPC da lista; quem aplica o mínimo de 2 letras é o banco (não mudou).
      const ultima = chamadasLista().at(-1)!;
      expect(ultima.metodo).toBe("POST");
      expect(ultima.corpo?._q).toBe("m");
      expect(Object.keys(ultima.corpo ?? {})).not.toContain("_corretor_nome");
    });

    it("B6: 'a ' (com espaço) conta como 1 letra e mostra a dica", async () => {
      executados++;
      await abrirTela();
      await buscar("a ");
      expect(screen.getByTestId("vendas-busca-dica").textContent).toBe(DICA);
      await buscar("  a  ");
      expect(screen.getByTestId("vendas-busca-dica").textContent).toBe(DICA);
      // "a b" já tem 3 caracteres depois do trim: sem dica.
      await buscar("a b");
      expect(screen.queryByTestId("vendas-busca-dica")).toBeNull();
    });

    it("B7: 390 px — dica visível na linha inteira, sem largura fixa que force rolagem horizontal", async () => {
      executados++;
      celular390();
      await abrirTela();
      // Prova de que a tela entrou no modo celular (placeholder curto do celular).
      expect((screen.getByLabelText(ROTULO) as HTMLInputElement).placeholder).toBe(
        "Código, imóvel, cliente ou corretor…",
      );
      await buscar("m");
      const dica = screen.getByTestId("vendas-busca-dica");
      expect(dica.textContent).toBe(DICA);
      // Visível: nada a esconde (hidden / sr-only / display none) nela nem nos pais.
      for (let el: HTMLElement | null = dica; el; el = el.parentElement) {
        expect(el.className).not.toMatch(/(^|\s)(hidden|sr-only|invisible)(\s|$)/);
        expect(el.hidden).toBe(false);
        expect(window.getComputedStyle(el).display).not.toBe("none");
      }
      // Sem rolagem horizontal: ocupa a linha inteira (basis-full), quebra o texto e a linha da busca
      // pode quebrar (flex-wrap, sem nowrap a 390 px). A medida em Chrome real está no PR.
      expect(dica.className).toMatch(/(^|\s)basis-full(\s|$)/);
      expect(dica.className).not.toMatch(/whitespace-nowrap|truncate|min-w-|(^|\s)w-\[/);
      const linha = dica.parentElement!;
      expect(linha.className).toMatch(/(^|\s)flex-wrap(\s|$)/);
      expect(linha.className).not.toMatch(/(^|\s)flex-nowrap(\s|$)/);
    });

    // Último: prova que nenhum teste foi pulado (it.skip, filtro, loop vazio). Fail-closed.
    it("rodou exatamente o total esperado", () => {
      expect(executados).toBe(TOTAL_ESPERADO);
    });
  },
);
