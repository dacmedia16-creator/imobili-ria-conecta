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
import { readFileSync } from "node:fs";
import { createElement } from "react";

const chamadas = vi.hoisted(() => ({
  rpc: [] as { nome: string; args: unknown }[],
  escritas: [] as string[],
  linhas: [] as Record<string, unknown>[],
  erro: null as null | { message: string; code: string },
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
        if (chamadas.erro) return Promise.resolve({ data: null, error: chamadas.erro });
        return Promise.resolve({ data: chamadas.linhas, error: null });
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

describe("pontos de entrada (um componente só)", () => {
  const ler = (f: string) => readFileSync(f, "utf8");
  const mi = ler("src/routes/_authenticated/minha-imobiliaria.tsx");
  const pe = ler("src/routes/_authenticated/painel-equipe.tsx");
  const mc = ler("src/routes/_authenticated/minha-carreira.tsx");
  it("Minha imobiliária usa o painel em modo imobiliária (ADM), atrás da guarda podeVerMinhaImobiliaria", () => {
    expect(mi).toMatch(/<PainelGestaoDiaria modo="imobiliaria" ehAdm \/>/);
    expect(mi).toMatch(/requireRoles\(context\.auth, podeVerMinhaImobiliaria\)/);
  });
  it("/painel-equipe usa o mesmo painel em modo equipe, com as equipes que o papel já vê ali", () => {
    expect(pe).toMatch(/<PainelGestaoDiaria\s+modo="equipe"/);
    expect(pe).toMatch(/requireRoles\(context\.auth, podeAcessarPainelEquipe\)/);
    expect(pe).not.toMatch(/modo="imobiliaria"/);
  });
  it("Minha carreira NÃO tem painel de equipe (Denis 08/12)", () => {
    expect(mc).not.toMatch(/PainelGestaoDiaria/);
    expect(mc).not.toMatch(/gestao_diaria_painel/);
  });
});
