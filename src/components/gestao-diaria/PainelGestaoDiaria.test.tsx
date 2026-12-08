// @vitest-environment jsdom
/**
 * Painel por corretor da Gestão Diária (t_15372fcf, spec t_b020837b; Denis 07/12 e 08/12/2026).
 * - Um componente, dois pontos de entrada: /painel-equipe (gestor/TL, só a própria equipe) e Minha imobiliária
 *   (admin/super_admin, todas as equipes + "Empresa toda"). Minha carreira NÃO tem painel de equipe.
 * - Payload REAL do rpc (cliente Supabase mockado): {_mes:'AAAA-MM-01', _equipe_id?}; "Empresa toda" omite a chave.
 * - Só leitura: nenhum botão de lançar (+1) e nenhuma escrita no banco.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";

const chamadas = vi.hoisted(() => ({
  rpc: [] as { nome: string; args: unknown }[],
  escritas: [] as string[],
  linhas: [] as Record<string, unknown>[],
  erro: null as null | { message: string; code: string },
  /** Páginas pedidas ao painel: [de, ate] e a ordem pedida. */
  paginas: [] as { de: number; ate: number; ordem: string[] }[],
  /** Falha só a partir desta página (índice 0 = 1ª). */
  falhaNaPagina: null as null | number,
}));
const relogio = vi.hoisted(() => ({ hoje: "2026-12-08" }));

vi.mock("@/lib/minha-carreira", () => ({ periodoAtual: () => ({ hoje: relogio.hoje }) }));
vi.mock("@/integrations/supabase/client", () => {
  const escrever = (op: string) => () => {
    chamadas.escritas.push(op);
    return Promise.resolve({ data: null, error: null });
  };
  return {
    supabase: {
      rpc: (nome: string, args?: unknown) => {
        chamadas.rpc.push({ nome, args });
        if (nome === "painel_equipe_equipes")
          return Promise.resolve({
            data: [
              { id: "t1", nome: "Equipe Azul" },
              { id: "t2", nome: "Equipe Verde" },
            ],
            error: null,
          });
        // gestao_diaria_painel: builder PostgREST com .order() e .range(); simula o teto de 1000 linhas.
        const ordem: string[] = [];
        const b = {
          order: (col: string) => {
            ordem.push(col);
            return b;
          },
          range: (de: number, ate: number) => {
            const idx = chamadas.paginas.length;
            chamadas.paginas.push({ de, ate, ordem: [...ordem] });
            if (chamadas.erro) return Promise.resolve({ data: null, error: chamadas.erro });
            if (chamadas.falhaNaPagina !== null && idx >= chamadas.falhaNaPagina)
              return Promise.resolve({
                data: null,
                error: { message: "Falha na página seguinte", code: "57014" },
              });
            const n = Math.min(ate - de + 1, 1000);
            return Promise.resolve({ data: chamadas.linhas.slice(de, de + n), error: null });
          },
        };
        return b;
      },
      from: () => ({
        insert: escrever("insert"),
        delete: escrever("delete"),
        update: escrever("update"),
      }),
    },
  };
});

import { PainelGestaoDiaria } from "./PainelGestaoDiaria";
import {
  agruparPorEquipe,
  argsPainel,
  mostraEmpresaToda,
  normalizarLinhas,
  somar,
} from "@/lib/gestao-diaria-painel";

const L = (u: string, eq: string | null, n: number) => ({
  user_id: u,
  nome: `Pessoa ${u}`,
  equipe_id: eq,
  equipe_nome: eq ? `Equipe ${eq}` : null,
  ligacao: n,
  v1: 1,
  v2: 0,
  acm: 2,
  visita_comprador: 1,
  captacao: 1,
  venda: n % 3,
});

beforeEach(() => {
  chamadas.rpc = [];
  chamadas.escritas = [];
  chamadas.erro = null;
  chamadas.paginas = [];
  chamadas.falhaNaPagina = null;
  chamadas.linhas = [L("a", "t1", 4), L("b", "t1", 5), L("c", "t2", 7), L("d", null, 2)];
  relogio.hoje = "2026-12-08";
});
afterEach(cleanup);

const painelRpc = () => chamadas.rpc.filter((c) => c.nome === "gestao_diaria_painel");

describe("funções puras do painel", () => {
  it("payload: _mes no dia 1; _equipe_id só com equipe; Empresa toda omite a chave e só no modo imobiliária", () => {
    expect(argsPainel("imobiliaria", "2026-11", "__empresa__")).toStrictEqual({
      _mes: "2026-11-01",
    });
    expect(argsPainel("imobiliaria", "2026-11", "t1")).toStrictEqual({
      _mes: "2026-11-01",
      _equipe_id: "t1",
    });
    expect(argsPainel("equipe", "2026-12", "t2")).toStrictEqual({
      _mes: "2026-12-01",
      _equipe_id: "t2",
    });
    expect(argsPainel("equipe", "2026-12", "__empresa__")).toBeNull();
    expect(argsPainel("equipe", "2026-12", null)).toBeNull();
    expect(argsPainel("imobiliaria", "dez", "t1")).toBeNull();
  });
  it('"Empresa toda" só no modo imobiliária e só para ADM', () => {
    expect(mostraEmpresaToda("imobiliaria", true)).toBe(true);
    expect(mostraEmpresaToda("imobiliaria", false)).toBe(false);
    expect(mostraEmpresaToda("equipe", true)).toBe(false);
    expect(mostraEmpresaToda("equipe", false)).toBe(false);
  });
  it("totais e cartões por equipe (Sem equipe por último)", () => {
    const linhas = normalizarLinhas(chamadas.linhas);
    expect(somar(linhas).ligacao).toBe(18);
    const g = agruparPorEquipe(linhas);
    expect(g.map((x) => x.nome)).toStrictEqual(["Equipe t1", "Equipe t2", "Sem equipe"]);
    expect(g[0].total.ligacao).toBe(9);
    expect(g[0].linhas).toHaveLength(2);
  });
  it("normaliza: números inválidos/negativos viram 0; equipe nula fica nula", () => {
    const [x] = normalizarLinhas([
      { user_id: 1, nome: null, equipe_id: null, ligacao: "3", v1: -2, venda: "x" },
    ]);
    expect(x).toMatchObject({
      user_id: "1",
      nome: "",
      equipe_id: null,
      ligacao: 3,
      v1: 0,
      venda: 0,
    });
  });
});

describe("modo imobiliária (admin/super_admin em Minha imobiliária)", () => {
  it("abre em Empresa toda, mês atual: payload sem _equipe_id; tabela com total no rodapé", async () => {
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    await screen.findByTestId("pgd-tabela");
    expect(painelRpc()[0].args).toStrictEqual({ _mes: "2026-12-01" });
    const sel = screen.getByTestId("pgd-equipe") as HTMLSelectElement;
    expect(sel.value).toBe("__empresa__");
    expect([...sel.options].map((o) => o.textContent)).toStrictEqual([
      "Empresa toda",
      "Equipe Azul",
      "Equipe Verde",
    ]);
    expect(screen.getAllByTestId("pgd-linha")).toHaveLength(4);
    const total = screen.getByTestId("pgd-total");
    expect(within(total).getByText("Total (4)")).toBeTruthy();
    expect(total.querySelector('[data-col="ligacao"]')?.textContent).toBe("18");
    expect(total.querySelector('[data-col="acm"]')?.textContent).toBe("8");
  });

  it("trocar de equipe manda _equipe_id; trocar o mês manda o dia 1 do mês", async () => {
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    await screen.findByTestId("pgd-tabela");
    fireEvent.change(screen.getByTestId("pgd-equipe"), { target: { value: "t2" } });
    await waitFor(() =>
      expect(painelRpc().at(-1)?.args).toStrictEqual({ _mes: "2026-12-01", _equipe_id: "t2" }),
    );
    fireEvent.change(screen.getByTestId("pgd-mes"), { target: { value: "2026-03" } });
    await waitFor(() =>
      expect(painelRpc().at(-1)?.args).toStrictEqual({ _mes: "2026-03-01", _equipe_id: "t2" }),
    );
  });

  it("nenhum botão de lançar (+1) e nenhuma escrita no banco", async () => {
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    await screen.findByTestId("pgd-tabela");
    const painel = screen.getByTestId("painel-gestao-diaria");
    expect(painel.querySelector('[data-testid^="gd-mais1-"]')).toBeNull();
    expect(painel.querySelector('[data-testid^="registrar-"]')).toBeNull();
    expect(within(painel).queryByText(/\+1/)).toBeNull();
    expect(
      within(painel).queryByRole("button", { name: /lançar|registrar|desfazer|\+ ?1/i }),
    ).toBeNull();
    for (const b of within(painel).queryAllByRole("button")) fireEvent.click(b);
    expect(chamadas.escritas).toStrictEqual([]);
  });

  it("seletor de mês: 13 meses (atual -> 12 atrás), rótulo pt-BR, padrão = mês atual; virada de ano", async () => {
    relogio.hoje = "2027-01-03";
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    const sel = (await screen.findByTestId("pgd-mes")) as HTMLSelectElement;
    expect(sel.options).toHaveLength(13);
    expect(sel.value).toBe("2027-01");
    expect(sel.options[0].textContent).toBe("janeiro de 2027");
    expect(sel.options[1].textContent).toBe("dezembro de 2026");
    expect(sel.options[12].value).toBe("2026-01");
    await waitFor(() => expect(painelRpc()[0]?.args).toStrictEqual({ _mes: "2027-01-01" }));
  });

  it("erro do banco mostra mensagem (nunca tabela com zeros)", async () => {
    chamadas.erro = { message: "Sem acesso a esta equipe", code: "42501" };
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("pgd-tabela")).toBeNull();
  });

  it("celular: um cartão por equipe com totais; o toque expande a lista de corretores", async () => {
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    const cartoes = await screen.findAllByTestId("pgd-cartao");
    expect(cartoes).toHaveLength(3);
    expect(
      cartoes[0].querySelector('[data-testid="pgd-cartao-total"] [data-col="ligacao"]')
        ?.textContent,
    ).toBe("9");
    expect(within(cartoes[0]).queryByTestId("pgd-cartao-lista")).toBeNull();
    fireEvent.click(within(cartoes[0]).getByTestId("pgd-cartao-abrir"));
    expect(within(cartoes[0]).getByTestId("pgd-cartao-lista").querySelectorAll("li")).toHaveLength(
      2,
    );
    expect(within(cartoes[2]).getByText("Sem equipe")).toBeTruthy();
  });
});

describe("modo equipe (/painel-equipe: gestor/TL)", () => {
  it('sem "Empresa toda", mesmo se ehAdm; abre na 1ª equipe e manda _equipe_id', async () => {
    render(
      createElement(PainelGestaoDiaria, {
        modo: "equipe",
        ehAdm: true,
        equipes: [
          { id: "t1", nome: "Equipe Azul" },
          { id: "t2", nome: "Equipe Verde" },
        ],
      }),
    );
    await screen.findByTestId("pgd-tabela");
    const sel = screen.getByTestId("pgd-equipe") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toStrictEqual(["t1", "t2"]);
    expect(painelRpc().every((c) => (c.args as { _equipe_id?: string })._equipe_id)).toBe(true);
    expect(painelRpc()[0].args).toStrictEqual({ _mes: "2026-12-01", _equipe_id: "t1" });
  });
  it("uma equipe só: sem seletor de equipe; não pede a lista de equipes de novo", async () => {
    render(
      createElement(PainelGestaoDiaria, {
        modo: "equipe",
        equipes: [{ id: "t1", nome: "Equipe Azul" }],
      }),
    );
    await screen.findByTestId("pgd-tabela");
    expect(screen.queryByTestId("pgd-equipe")).toBeNull();
    expect(chamadas.rpc.some((c) => c.nome === "painel_equipe_equipes")).toBe(false);
  });
  it("sem equipe: mensagem e nenhuma chamada ao painel", async () => {
    render(createElement(PainelGestaoDiaria, { modo: "equipe", equipes: [] }));
    expect(await screen.findByTestId("pgd-sem-equipe")).toBeTruthy();
    expect(painelRpc()).toHaveLength(0);
  });
});

// Pontos de entrada por papel: src/routes/_authenticated/painel-gestao-diaria-rotas.test.tsx (guarda executada e
// página renderizada). Minha carreira sem painel de equipe: minha-carreira-abas.test.tsx (renderizada por papel).

describe("leitura completa acima do teto de 1000 linhas do PostgREST (devolução 2)", () => {
  const muitas = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...L(`u${String(i).padStart(4, "0")}`, i % 2 ? "t1" : "t2", 1),
      v1: 2,
      venda: i === n - 1 ? 7 : 0,
    }));

  it("1.001 linhas: duas páginas na ordem estável; a última linha aparece e o total soma as 1.001", async () => {
    chamadas.linhas = muitas(1001);
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    await screen.findByTestId("pgd-tabela");
    expect(chamadas.paginas.map((p) => [p.de, p.ate])).toStrictEqual([
      [0, 999],
      [1000, 1999],
    ]);
    for (const p of chamadas.paginas)
      expect(p.ordem).toStrictEqual(["equipe_nome", "nome", "user_id"]);
    const linhas = screen.getAllByTestId("pgd-linha");
    expect(linhas).toHaveLength(1001);
    expect(linhas[1000].textContent).toContain("Pessoa u1000");
    const total = screen.getByTestId("pgd-total");
    expect(within(total).getByText("Total (1001)")).toBeTruthy();
    expect(total.querySelector('[data-col="ligacao"]')?.textContent).toBe("1001");
    expect(total.querySelector('[data-col="v1"]')?.textContent).toBe("2002");
    expect(total.querySelector('[data-col="venda"]')?.textContent).toBe("7");
  });

  it("exatamente 1.000 linhas: pede a 2ª página (vazia) antes de fechar o total", async () => {
    chamadas.linhas = muitas(1000);
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    await screen.findByTestId("pgd-tabela");
    expect(chamadas.paginas).toHaveLength(2);
    expect(within(screen.getByTestId("pgd-total")).getByText("Total (1000)")).toBeTruthy();
  });

  it("falha na 2ª página: mostra erro e NENHUM subtotal (nem tabela, nem cartões)", async () => {
    chamadas.linhas = muitas(1001);
    chamadas.falhaNaPagina = 1;
    render(createElement(PainelGestaoDiaria, { modo: "imobiliaria", ehAdm: true }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(chamadas.paginas).toHaveLength(2);
    expect(screen.queryByTestId("pgd-tabela")).toBeNull();
    expect(screen.queryByTestId("pgd-total")).toBeNull();
    expect(screen.queryByTestId("pgd-cartoes")).toBeNull();
    expect(screen.queryByText(/Total \(/)).toBeNull();
  });
});
