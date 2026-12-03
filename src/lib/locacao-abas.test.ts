import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { abaInicialLocacao, veAbaModelosLocacao, veAbaRegrasLocacao } from "./locacao-abas";
import type { PapelExtra } from "./locacao";

// t_5cf46658 (Denis 03/12): "Regras e papéis" só admin; "Modelos de contrato" admin ou papel contratos;
// a tela abre na Esteira.
const ctx = (admin: boolean, papeis: PapelExtra[] = []) => ({ admin, papeis });
const tela = readFileSync("src/routes/_authenticated/locacoes.index.tsx", "utf8");

describe("abas Regras e papéis / Modelos de contrato da Locação", () => {
  it("admin vê as duas", () => {
    expect(veAbaRegrasLocacao(ctx(true))).toBe(true);
    expect(veAbaModelosLocacao(ctx(true))).toBe(true);
  });

  it("gerência sem admin (staff, sem papel) não vê nenhuma das duas", () => {
    expect(veAbaRegrasLocacao(ctx(false))).toBe(false);
    expect(veAbaModelosLocacao(ctx(false))).toBe(false);
  });

  it("papel contratos vê Modelos, mas não Regras e papéis", () => {
    expect(veAbaModelosLocacao(ctx(false, ["contratos"]))).toBe(true);
    expect(veAbaRegrasLocacao(ctx(false, ["contratos"]))).toBe(false);
  });

  it("gestora, vistoria e financeiro não veem nenhuma das duas", () => {
    for (const p of ["gestora", "vistoria", "financeiro"] as PapelExtra[]) {
      expect(veAbaRegrasLocacao(ctx(false, [p]))).toBe(false);
      expect(veAbaModelosLocacao(ctx(false, [p]))).toBe(false);
    }
  });

  it("a tela usa a regra nova nas duas abas (botão e conteúdo)", () => {
    expect(tela.match(/veAbaRegrasLocacao\(ctx\)/g)).toHaveLength(2);
    expect(tela.match(/veAbaModelosLocacao\(ctx\)/g)).toHaveLength(2);
    expect(tela).not.toMatch(/ctx\.gerencia && <TabsTrigger value="regras">/);
  });

  it("as demais abas seguem como estavam (gerência continua vendo as filas)", () => {
    expect(tela).toMatch(/ctx\.papeis\.includes\(p\) \|\| ctx\.gerencia/);
  });
});

describe("aba inicial da Locação", () => {
  it("abre na Esteira para todos que a veem (gerência, gestora, contratos, vistoria, corretor)", () => {
    expect(abaInicialLocacao(false)).toBe("esteira");
  });

  it("quem é só Financeiro continua abrindo em Financeiro (não vê a Esteira)", () => {
    expect(abaInicialLocacao(true)).toBe("financeiro");
  });

  it("a tela usa a aba inicial nova e a Esteira só some para quem é só Financeiro", () => {
    expect(tela).toContain("abaInicialLocacao(soFinanceiro)");
    expect(tela).not.toContain("const abaPadrao");
    expect(tela).toMatch(/\{!soFinanceiro && \(\s*<TabsTrigger value="esteira"/);
  });
});
