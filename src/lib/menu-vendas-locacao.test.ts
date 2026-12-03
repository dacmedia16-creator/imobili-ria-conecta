import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { itensVisiveis, montarMenuLateral, type MenuContexto } from "./menu-lateral";
import { escondeVendasDoMenu, semPapelDeVenda } from "./papel-locacao";

// Card t_7f6ba4f8 (Denis 03/12/2026): "no menu lateral do pessoal de locação não precisa ter vendas,
// nem vendas por região" — quem tem papel na Locação (gestora, contratos, vistoria) e não trabalha com venda.

const tudoLigado = (roles: string[], extra: Partial<MenuContexto> = {}): MenuContexto => ({
  roles,
  platformAdmin: false,
  exclusiveVisible: true,
  roomVisible: true,
  feedbackVisible: true,
  opportunitiesVisible: true,
  achievementsVisible: true,
  leadsVisible: true,
  crmVisible: true,
  fotosVisible: true,
  carreiraVisible: true,
  locacaoVisible: true,
  meuPlanoVisible: true,
  ...extra,
});

const VENDAS = ["/vendas", "/vendas-por-regiao"];

describe("critério: da Locação e não trabalha com venda", () => {
  it("staff (ou staff + locacao) com papel gestora, contratos ou vistoria entra no critério", () => {
    for (const papel of ["gestora", "contratos", "vistoria"]) {
      expect(escondeVendasDoMenu(["staff"], [papel]), papel).toBe(true);
      expect(escondeVendasDoMenu(["locacao", "staff"], [papel]), papel).toBe(true);
    }
  });

  it("só o papel financeiro da Locação, ou nenhum papel da Locação, não entra", () => {
    expect(escondeVendasDoMenu(["staff"], ["financeiro"])).toBe(false);
    expect(escondeVendasDoMenu(["staff"], [])).toBe(false);
    expect(escondeVendasDoMenu(["staff"], null)).toBe(false);
    expect(escondeVendasDoMenu(["staff"], undefined)).toBe(false);
  });

  it("qualquer papel de venda (ou admin) tira a pessoa do critério", () => {
    for (const papel of [
      "corretor",
      "team_leader",
      "gestor",
      "financeiro",
      "juridico",
      "lancamento",
      "admin",
      "super_admin",
    ]) {
      expect(escondeVendasDoMenu(["staff", papel], ["gestora"]), papel).toBe(false);
      expect(semPapelDeVenda([papel]), papel).toBe(false);
    }
  });

  it("sem nenhum papel de agência não esconde nada (falha aberta)", () => {
    expect(escondeVendasDoMenu([], ["gestora"])).toBe(false);
  });
});

describe("menu lateral com ocultarVendas", () => {
  it("staff da Locação não vê Vendas nem Vendas por região; o resto do menu é o mesmo", () => {
    const sem = itensVisiveis(montarMenuLateral(tudoLigado(["staff"], { ocultarVendas: true })));
    const com = itensVisiveis(montarMenuLateral(tudoLigado(["staff"])));
    for (const to of VENDAS) {
      expect(com, to).toContain(to);
      expect(sem, to).not.toContain(to);
    }
    expect(sem).toEqual(com.filter((to) => !VENDAS.includes(to)));
  });

  it("o grupo Vendas some inteiro quando não sobra item (sem cabeçalho vazio)", () => {
    const menu = montarMenuLateral(
      tudoLigado(["staff"], { ocultarVendas: true, opportunitiesVisible: false }),
    );
    const grupo = menu.find((g) => g.label === "Vendas");
    expect(grupo?.items.filter((i) => i.show) ?? []).toEqual([]);
  });

  it("admin e Administrador principal nunca perdem os itens, mesmo com a flag ligada", () => {
    for (const roles of [["admin"], ["super_admin"], ["staff", "admin"]]) {
      const itens = itensVisiveis(montarMenuLateral(tudoLigado(roles, { ocultarVendas: true })));
      for (const to of VENDAS) expect(itens, `${roles} ${to}`).toContain(to);
    }
  });

  it("corretor de venda continua vendo os dois itens", () => {
    const itens = itensVisiveis(montarMenuLateral(tudoLigado(["corretor"])));
    for (const to of VENDAS) expect(itens, to).toContain(to);
  });

  it("Mapa de captações (mesma regra de papéis de Vendas por região) não muda", () => {
    const itens = itensVisiveis(montarMenuLateral(tudoLigado(["staff"], { ocultarVendas: true })));
    expect(itens).toContain("/mapa-captacoes");
  });
});

describe("AppShell liga o critério ao menu", () => {
  const src = readFileSync("src/components/AppShell.tsx", "utf8");
  it("consulta os papéis da Locação só para quem não tem papel de venda e passa ocultarVendas ao menu", () => {
    expect(src).toMatch(
      /!locacaoVisible \|\| roles\.length === 0 \|\| !semPapelDeVenda\(roles\)\) return;/,
    );
    expect(src).toMatch(/setOcultarVendas\(escondeVendasDoMenu\(roles, papeis\)\)/);
    expect(src).toMatch(/inPlatformContext: Boolean\(platformContext\),\s*ocultarVendas,/);
  });
});
