// @vitest-environment jsdom
// Lista de Vendas multiunidade (E2b, tópico 6238). Usa o componente real da rota; só o banco é falso
// (rpc por nome). A matriz de acesso vê/não vê por imobiliária é do banco (suíte SQL da E2a);
// aqui se prova o que a TELA faz com o que o banco devolve:
// - chave desligada ou 1 imobiliária: tela de hoje (mesma RPC de hoje, sem etiqueta/filtro/texto novo);
// - ligada com 2+: etiqueta com a sigla, filtro "Imobiliária", contador, paginação por cursor;
// - sem login/erro: falha fechada (tela de hoje / aviso de erro, nenhuma venda).
import { createElement, type ComponentType } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Imob = { organization_id: string; sigla: string; nome: string };
const A: Imob = { organization_id: "org-a", sigla: "UE1", nome: "Imobiliária Exemplo Centro" };
const B: Imob = { organization_id: "org-b", sigla: "UE2", nome: "Imobiliária Exemplo Norte" };

const cenario = {
  ligada: false,
  imobs: [A, B] as Imob[],
  erroEstado: false,
  erroLista: false,
  chamadas: [] as { nome: string; args: Record<string, unknown> }[],
};

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
  useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
}));

const roles = ["admin"];
const auth = {
  user: { id: "u-teste" },
  roles,
  hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
};
vi.mock("@/lib/auth", () => ({ useAuth: () => auth }));

const hoje = new Date();
const dataNoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;

const venda = (i: number, org: Imob) => ({
  id: `s-${org.sigla}-${i}`,
  organization_id: org.organization_id,
  org_sigla: org.sigla,
  org_nome: org.nome,
  status: "rascunho",
  valor_negociado: 500000,
  imovel_id: null,
  codigo_interno: `COD-${org.sigla}-${i}`,
  updated_at: `${dataNoMes}T10:0${i}:00Z`,
  created_at: dataNoMes,
  corretor_id: "c1",
  modalidade: "venda",
  data_assinatura: null,
  data_venda: dataNoMes,
  corretores_ids: ["c1"],
  corretores: [{ id: "c1", nome: `Corretor de ${org.sigla}` }],
  lideres: [{ id: "l1", nome: `Líder de ${org.sigla}` }],
  desde_etapa: dataNoMes,
  assinada_historico: false,
});

// 12 vendas na A (atual) e 3 na B; ordem fixa A..., B...
const TODAS = [
  ...Array.from({ length: 12 }, (_, i) => venda(i, A)),
  ...Array.from({ length: 3 }, (_, i) => venda(i, B)),
];

vi.mock("@/integrations/supabase/client", () => {
  const builder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "in", "eq", "is", "order", "range", "abortSignal"]) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, erro);
    return b;
  };
  const rpc = (nome: string, args: Record<string, unknown> = {}) => {
    cenario.chamadas.push({ nome, args });
    const r = (data: unknown, error: unknown = null) => ({
      abortSignal: () => Promise.resolve({ data, error }),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve({ data, error }).then(ok, ko),
    });
    if (nome === "mu_lista_unificada_estado")
      return cenario.erroEstado
        ? r(null, { message: "falha" })
        : r({ ligada: cenario.ligada, imobiliarias: cenario.imobs });
    if (nome === "minhas_unidades")
      return r(
        cenario.imobs.map((o, i) => ({
          organization_id: o.organization_id,
          nome: o.nome,
          atual: i === 0,
          origem: i === 0,
        })),
      );
    if (nome === "vendas_lista_unificada") {
      if (cenario.erroLista) return r(null, { message: "falha" });
      const f = (args._filtros ?? {}) as { limite?: number };
      const org = args._org as string | null;
      const base = TODAS.filter((v) => !org || v.organization_id === org);
      const cursor = args._cursor as { id: string } | null;
      const ini = cursor ? base.findIndex((v) => v.id === cursor.id) + 1 : 0;
      const lim = f.limite ?? 50;
      const rows = base.slice(ini, ini + lim);
      const mais = ini + lim < base.length;
      const ultimo = rows.at(-1);
      return r({
        rows,
        tem_mais: mais,
        proximo_cursor: mais && ultimo ? { updated_at: ultimo.updated_at, id: ultimo.id } : null,
        total_count: base.length,
        total_valor: base.length * 500000,
        total_limitado: false,
      });
    }
    // Caminho de hoje (RPCs de listagem e demais).
    if (nome.startsWith("list_vendas_comerciais_paginadas"))
      return r({
        rows: [
          {
            id: "s-hoje",
            status: "rascunho",
            valor_negociado: 500000,
            imovel_id: null,
            codigo_interno: "COD-HOJE",
            updated_at: dataNoMes,
            created_at: dataNoMes,
            corretor_id: "c1",
            modalidade: "venda",
            data_assinatura: null,
            data_venda: dataNoMes,
            corretores_ids: ["c1"],
          },
        ],
        total_count: 1,
        total_valor: 500000,
      });
    return r([]);
  };
  return { supabase: { from: () => builder(), rpc } };
});

vi.mock("@/lib/financeiro-dashboard-query", () => ({
  fetchFinanceiroBundle: vi.fn(async () => {
    throw { code: "42501", message: "sem acesso", details: null, hint: null };
  }),
}));
vi.mock("@/lib/vendas-midia-filtro", async (original) => {
  const real = await original<typeof import("@/lib/vendas-midia-filtro")>();
  return { ...real, fetchSaleIdsPorMidia: vi.fn(async () => null) };
});

const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const texto = () => document.body.textContent ?? "";
const nomesRpc = () => cenario.chamadas.map((c) => c.nome);

async function abrirTela() {
  const { Route } = await import("./vendas.index");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(Tela));
  for (let i = 0; i < 60; i++) {
    await esperar(100);
    if (
      !document.querySelector('[aria-label="Carregando vendas"]') &&
      texto().includes("encontrad")
    )
      break;
  }
  await esperar(300);
}

beforeEach(() => {
  Object.assign(cenario, {
    ligada: false,
    imobs: [A, B],
    erroEstado: false,
    erroLista: false,
    chamadas: [],
  });
  window.history.replaceState(null, "", "/vendas");
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(cleanup);

const PALAVRAS_PROIBIDAS = /unidade|tenant|contexto/i;

describe(
  "Vendas multiunidade: tela de hoje (chave desligada ou 1 imobiliária)",
  { timeout: 90_000 },
  () => {
    it("chave desligada: mesma RPC de hoje, sem etiqueta, sem filtro e sem texto novo", async () => {
      cenario.ligada = false;
      await abrirTela();
      expect(nomesRpc()).toContain("list_vendas_comerciais_paginadas");
      expect(nomesRpc()).not.toContain("vendas_lista_unificada");
      expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
      expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
      expect(texto()).not.toContain("somando as");
      expect(screen.getByTestId("vendas-encontradas").textContent).toBe("1 venda encontrada");
      expect(texto()).toContain("COD-HOJE");
    });

    it("chave ligada mas com 1 imobiliária só: tela idêntica à de hoje", async () => {
      cenario.ligada = true;
      cenario.imobs = [A];
      await abrirTela();
      expect(nomesRpc()).toContain("list_vendas_comerciais_paginadas");
      expect(nomesRpc()).not.toContain("vendas_lista_unificada");
      expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
      expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
      expect(screen.getByTestId("vendas-encontradas").textContent).toBe("1 venda encontrada");
    });

    it("falha ao ler o estado (ou sem login): falha fechada, tela de hoje", async () => {
      cenario.ligada = true;
      cenario.erroEstado = true;
      await abrirTela();
      expect(nomesRpc()).not.toContain("vendas_lista_unificada");
      expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
      expect(texto()).toContain("COD-HOJE");
    });
  },
);

describe("Vendas multiunidade: chave ligada com 2+ imobiliárias", { timeout: 90_000 }, () => {
  beforeEach(() => {
    cenario.ligada = true;
  });

  it("lê pela RPC unificada, mostra a sigla de cada venda e o contador somando as imobiliárias", async () => {
    await abrirTela();
    expect(nomesRpc()).toContain("vendas_lista_unificada");
    expect(nomesRpc()).not.toContain("list_vendas_comerciais_paginadas");
    const etiquetas = screen.getAllByTestId("etiqueta-imobiliaria").map((e) => e.textContent);
    expect(etiquetas).toContain("UE1");
    expect(screen.getByTestId("filtro-imobiliaria").textContent).toContain("Imobiliária: Todas");
    expect(screen.getByTestId("vendas-encontradas").textContent).toBe(
      "15 vendas encontradas · somando as 2 imobiliárias",
    );
    // nomes vêm resolvidos pela RPC (imobiliária da venda)
    expect(texto()).toContain("Corretor de UE1");
    expect(texto()).not.toMatch(PALAVRAS_PROIBIDAS);
  });

  it("paginação por cursor: 'Próxima' manda o cursor da página anterior", async () => {
    await abrirTela();
    expect(texto()).toContain("Página 1 de 2");
    fireEvent.click(screen.getByText("Próxima →"));
    for (let i = 0; i < 40; i++) {
      await esperar(100);
      if (texto().includes("Página 2 de 2")) break;
    }
    const comCursor = cenario.chamadas.filter(
      (c) => c.nome === "vendas_lista_unificada" && c.args._cursor !== null,
    );
    expect(comCursor.length).toBeGreaterThan(0);
    expect(texto()).toContain("Página 2 de 2");
  });

  it("filtro 'Imobiliária': escolher UE2 manda _org, mostra só UE2 e '· só UE2'", async () => {
    await abrirTela();
    fireEvent.click(screen.getByTestId("filtro-imobiliaria"));
    await esperar(100);
    fireEvent.click(screen.getByRole("option", { name: /UE2/ }));
    for (let i = 0; i < 40; i++) {
      await esperar(100);
      if (texto().includes("só UE2")) break;
    }
    await esperar(300);
    expect(
      cenario.chamadas.some((c) => c.nome === "vendas_lista_unificada" && c.args._org === "org-b"),
    ).toBe(true);
    expect(screen.getByTestId("vendas-encontradas").textContent).toBe(
      "3 vendas encontradas · só UE2",
    );
    expect(
      screen.getAllByTestId("etiqueta-imobiliaria").every((e) => e.textContent === "UE2"),
    ).toBe(true);
  });

  it("venda de outra imobiliária: clique desabilitado com aviso curto (a troca é da E3)", async () => {
    await abrirTela();
    fireEvent.click(screen.getByTestId("filtro-imobiliaria"));
    await esperar(100);
    fireEvent.click(screen.getByRole("option", { name: /UE2/ }));
    for (let i = 0; i < 40; i++) {
      await esperar(100);
      if (texto().includes("só UE2")) break;
    }
    await esperar(300);
    expect(screen.getAllByTestId("venda-sem-abrir").length).toBeGreaterThan(0);
    expect(texto()).toContain("troque para esta imobiliária");
    expect(texto()).not.toMatch(PALAVRAS_PROIBIDAS);
  });

  it("erro da RPC unificada: mostra o erro, nenhuma venda", async () => {
    cenario.erroLista = true;
    await abrirTela();
    await esperar(300);
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar as vendas");
    expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
  });
});
