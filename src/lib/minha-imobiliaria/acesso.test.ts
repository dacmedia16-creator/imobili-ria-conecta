// Gestão Diária (t_3fb22707, correção de Denis 07/12): dono (super_admin) e administrador NÃO têm Minha carreira
// nem Gestão Diária; continuam só com Minha imobiliária. Corretor, team leader e gestor veem Minha carreira.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { podeVerMinhaCarreira, podeVerMinhaImobiliaria } from "./acesso";

describe("acesso por papel", () => {
  it.each([["corretor"], ["team_leader"], ["gestor"]])("%s vê Minha carreira", (r) => {
    expect(podeVerMinhaCarreira([r])).toBe(true);
    expect(podeVerMinhaImobiliaria([r])).toBe(false);
  });

  it.each([[["admin"]], [["super_admin"]], [["admin", "corretor"]], [["super_admin", "gestor"]]])(
    "%j NÃO vê Minha carreira (vê Minha imobiliária)",
    (roles) => {
      expect(podeVerMinhaCarreira(roles)).toBe(false);
      expect(podeVerMinhaImobiliaria(roles)).toBe(true);
    },
  );

  it("sem papel não vê nenhuma das duas", () => {
    expect(podeVerMinhaCarreira([])).toBe(false);
    expect(podeVerMinhaImobiliaria([])).toBe(false);
  });

  it("a rota /minha-carreira continua mandando dono/admin para /minha-imobiliaria", () => {
    const rota = readFileSync("src/routes/_authenticated/minha-carreira.tsx", "utf8");
    expect(rota).toMatch(
      /if \(acesso && podeVerMinhaImobiliaria\(acesso\.roles\)\)\s*throw redirect\(\{ to: "\/minha-imobiliaria" \}\)/,
    );
    // A Gestão Diária mora dentro dessa rota: não há outro caminho para ela.
    expect(rota).toContain("<GestaoDiaria");
  });
});
