// @vitest-environment jsdom
// Tela Vendas (t_aef944a2, revisão 1): busca sem correspondência NÃO é carteira vazia.
// Com termo digitado e zero resultado, a tela diz que nada casou com a busca e oferece "Limpar busca";
// não manda registrar venda (corretor) nem pedir vínculo de equipe (gestor). Sem termo, a mensagem e a
// ação de hoje continuam. Erro do servidor continua mostrando "Tentar novamente".
// Usa o componente real da rota; só a consulta ao banco é falsa (devolve vazio quando há busca).
import { createElement, type ComponentType } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cenario = {
  roles: ["corretor"] as string[],
  carteiraVazia: false,
  erro: false,
  chamadas: [] as (string | null)[],
};

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
  useRouter: () => ({ invalidate: vi.fn() }),
}));

// Mesmo objeto entre renders (como o useAuth real): hasAny estável, senão os efeitos de equipe repetem.
const authPorPapel = new Map<string, unknown>();
vi.mock("@/lib/auth", () => ({
  useAuth: () => {
    const chave = cenario.roles.join(",");
    if (!authPorPapel.has(chave)) {
      const roles = [...cenario.roles];
      authPorPapel.set(chave, {
        user: { id: "u-teste" },
        roles,
        hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
      });
    }
    return authPorPapel.get(chave);
  },
}));

vi.mock("@/integrations/supabase/client", () => {
  const builder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "in", "eq", "is", "order", "range", "abortSignal"]) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, erro);
    return b;
  };
  return {
    supabase: { from: () => builder(), rpc: () => Promise.resolve({ data: [], error: null }) },
  };
});

const hoje = new Date();
const dataNoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;

vi.mock("@/lib/financeiro-dashboard-query", () => ({
  fetchFinanceiroBundle: vi.fn(async () => {
    throw { code: "42501", message: "sem acesso", details: null, hint: null };
  }),
}));

vi.mock("@/lib/vendas-comerciais-query", () => ({
  fetchVendasComerciaisPaginadas: vi.fn(async (p: { q?: string; pageSize: number }) => {
    const termo = p.q?.trim() || null;
    // pageSize 1 = contagem do atalho "Sua vez"; só a carga da lista entra no registro.
    if (p.pageSize !== 1) cenario.chamadas.push(termo);
    if (cenario.erro) throw { code: "500", message: "falha simulada", details: null, hint: null };
    if (termo !== null || cenario.carteiraVazia)
      return { rows: [], total_count: 0, total_valor: 0 };
    return {
      rows: [
        {
          id: "s-1",
          status: "rascunho",
          valor_negociado: 500000,
          imovel_id: null,
          codigo_interno: "C1",
          corretor_captador: null,
          corretor_vendedor: null,
          updated_at: dataNoMes,
          created_at: dataNoMes,
          corretor_id: "u-teste",
          modalidade: "venda",
          data_assinatura: null,
          data_venda: dataNoMes,
          corretores_ids: ["u-teste"],
        },
      ],
      total_count: 1,
      total_valor: 500000,
    };
  }),
}));

vi.mock("@/lib/vendas-midia-filtro", async (original) => {
  const real = await original<typeof import("@/lib/vendas-midia-filtro")>();
  return { ...real, fetchSaleIdsPorMidia: vi.fn(async () => null) };
});

const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const ROTULO = "Buscar por código, imóvel, endereço, bairro, cliente ou corretor";

async function abrirTela() {
  const { Route } = await import("./vendas.index");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(Tela));
  for (let i = 0; i < 60; i++) {
    await esperar(100);
    if (!document.querySelector('[aria-label="Carregando vendas"]') && cenario.chamadas.length > 0)
      break;
  }
  await esperar(300);
}

async function buscar(termo: string) {
  fireEvent.change(screen.getByLabelText(ROTULO), { target: { value: termo } });
  for (let i = 0; i < 30; i++) {
    await esperar(100);
    if (
      cenario.chamadas.at(-1) === (termo.trim() || null) &&
      !document.querySelector('[aria-label="Carregando vendas"]')
    )
      break;
  }
  await esperar(200);
}

const texto = () => document.body.textContent ?? "";

beforeEach(() => {
  Object.assign(cenario, { roles: ["corretor"], carteiraVazia: false, erro: false, chamadas: [] });
  window.history.replaceState(null, "", "/vendas");
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe("tela Vendas: busca sem resultado x carteira vazia", { timeout: 90_000 }, () => {
  it("corretor: busca sem correspondência mostra 'Limpar busca' e não manda registrar venda", async () => {
    await abrirTela();
    await buscar("Zzqx");
    const vazio = screen.getByTestId("vendas-busca-vazia");
    expect(vazio.textContent).toContain("Nenhuma venda encontrada para “Zzqx”");
    expect(texto()).not.toContain("Você ainda não criou nenhuma venda");
    expect(screen.getByRole("button", { name: "Limpar busca" })).toBeTruthy();
  });

  it("'Limpar busca' esvazia o campo e a lista volta", async () => {
    await abrirTela();
    await buscar("Zzqx");
    fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
    for (let i = 0; i < 30; i++) {
      await esperar(100);
      if (cenario.chamadas.at(-1) === null && !screen.queryByTestId("vendas-busca-vazia")) break;
    }
    expect((screen.getByLabelText(ROTULO) as HTMLInputElement).value).toBe("");
    expect(screen.queryByTestId("vendas-busca-vazia")).toBeNull();
    expect(screen.getByTestId("vendas-encontradas").textContent).toContain("1 venda encontrada");
  });

  it("gestor: busca sem correspondência não pede para vincular corretores à equipe", async () => {
    cenario.roles = ["gestor"];
    await abrirTela();
    await buscar("Zzqx");
    expect(screen.getByTestId("vendas-busca-vazia")).toBeTruthy();
    expect(texto()).not.toContain("vincular corretores");
  });

  it("sem busca e carteira vazia: mensagem e ação de hoje continuam (corretor)", async () => {
    cenario.carteiraVazia = true;
    await abrirTela();
    expect(screen.queryByTestId("vendas-busca-vazia")).toBeNull();
    expect(texto()).toContain("Você ainda não criou nenhuma venda");
    expect(screen.queryByRole("button", { name: "Limpar busca" })).toBeNull();
  });

  it("sem busca e carteira vazia: mensagem de hoje continua (gestor)", async () => {
    cenario.roles = ["gestor"];
    cenario.carteiraVazia = true;
    await abrirTela();
    expect(texto()).toContain("vincular corretores");
    expect(screen.queryByTestId("vendas-busca-vazia")).toBeNull();
  });

  it("erro do servidor com busca ativa: mostra 'Tentar novamente', não o vazio da busca", async () => {
    await abrirTela();
    cenario.erro = true;
    await buscar("Zzqx");
    const temErro = () =>
      screen
        .queryAllByRole("alert")
        .some((a) => (a.textContent ?? "").includes("Não foi possível carregar as vendas"));
    for (let i = 0; i < 30 && !temErro(); i++) await esperar(100);
    expect(temErro()).toBe(true);
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeTruthy();
    expect(screen.queryByTestId("vendas-busca-vazia")).toBeNull();
  });
});
