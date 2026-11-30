import { describe, expect, it } from "vitest";
import { montarMenuLateral, type MenuContexto } from "./menu-lateral";
// Cópia congelada de src/lib/menu-lateral.ts da main ec8cdc96 (antes da reorganização t_90da7ff0).
import { montarMenuLateral as montarMenuAnterior } from "./__fixtures__/menu-lateral-anterior";

// Card t_90da7ff0 (Denis, 29/11/2026): a reorganização só pode mudar ordem, grupo e apresentação.
// Prova: para cada papel (sozinho e em dupla) e para TODAS as combinações de módulos ligados e
// desligados, o CONJUNTO de telas visíveis (rota + query) é idêntico ao do menu anterior.

const PAPEIS = [
  "corretor",
  "gestor",
  "team_leader",
  "juridico",
  "financeiro",
  "admin",
  "super_admin",
  "lancamento",
  "staff",
  "fotografo",
  "locacao",
] as const;

const FLAGS = [
  "platformAdmin",
  "exclusiveVisible",
  "roomVisible",
  "feedbackVisible",
  "opportunitiesVisible",
  "achievementsVisible",
  "leadsVisible",
  "crmVisible",
  "fotosVisible",
  "carreiraVisible",
  "locacaoVisible",
  "meuPlanoVisible",
  "inPlatformContext",
] as const;

// "/meus-sistemas" (t_2dcee9f9) é tela NOVA para todos: fica fora da comparação com o menu antigo
// e tem teste próprio abaixo. Nenhuma tela antiga entra ou sai.
const NOVA = "/meus-sistemas";
const telas = (groups: { items: { to: string; show: boolean; search?: object }[] }[]) =>
  groups
    .flatMap((g) => g.items.filter((i) => i.show && i.to !== NOVA))
    .map((i) => `${i.to}${i.search ? JSON.stringify(i.search) : ""}`)
    .sort();

function ctxDe(roles: string[], mask: number): MenuContexto {
  const ctx: Record<string, unknown> = { roles };
  FLAGS.forEach((f, i) => (ctx[f] = Boolean(mask & (1 << i))));
  return ctx as MenuContexto;
}

describe("menu reorganizado (t_90da7ff0): quem vê cada tela continua igual", () => {
  const combos: string[][] = [[], ...PAPEIS.map((p) => [p])];
  for (let i = 0; i < PAPEIS.length; i++)
    for (let j = i + 1; j < PAPEIS.length; j++) combos.push([PAPEIS[i], PAPEIS[j]]);

  it(`${combos.length} combinações de papel × ${2 ** FLAGS.length} combinações de módulos: mesmo conjunto de telas`, () => {
    let casos = 0;
    const divergencias: string[] = [];
    for (const roles of combos)
      for (let mask = 0; mask < 2 ** FLAGS.length; mask++) {
        const ctx = ctxDe(roles, mask);
        const antes = telas(montarMenuAnterior(ctx));
        const depois = telas(montarMenuLateral(ctx));
        if (antes.join("|") !== depois.join("|") && divergencias.length < 5)
          divergencias.push(`${roles.join("+") || "sem papel"} mask=${mask}`);
        casos++;
      }
    expect(divergencias).toEqual([]);
    expect(casos).toBe(combos.length * 2 ** FLAGS.length);
  });

  it("nenhuma tela aparece duas vezes no menu novo", () => {
    for (const roles of combos) {
      // Rota + query (o fotógrafo tem 3 abas da mesma rota /fotografo).
      const v = telas(montarMenuLateral(ctxDe(roles, 2 ** FLAGS.length - 1)));
      expect(new Set(v).size, roles.join("+")).toBe(v.length);
    }
  });

  it("os nomes das telas não mudaram (mesmo rótulo por rota)", () => {
    const tudo = ctxDe(["admin", "super_admin"], 2 ** FLAGS.length - 1 - (1 << 12));
    const rotulos = (gs: { items: { to: string; label: string; search?: object }[] }[]) =>
      new Map(
        gs
          .flatMap((g) => g.items)
          .map((i) => [`${i.to}${JSON.stringify(i.search ?? {})}`, i.label]),
      );
    const antes = rotulos(montarMenuAnterior(tudo));
    const depois = rotulos(montarMenuLateral(tudo));
    expect(depois.get(`${NOVA}{}`)).toBe("Meus sistemas");
    depois.delete(`${NOVA}{}`);
    // "/reativacao" (t_a740a3a1) é tela NOVA, só do dono do Reativo (reativacaoVisible, fora de FLAGS:
    // por isso nunca aparece na comparação de conjuntos acima). Teste próprio em leads-reativacao-pagina.test.ts.
    expect(depois.get("/reativacao{}")).toBe("Reativação");
    depois.delete("/reativacao{}");
    expect([...depois.entries()].sort()).toEqual([...antes.entries()].sort());
  });

  it("Meus sistemas aparece para todo papel, em qualquer combinação de módulos", () => {
    for (const roles of combos)
      for (const mask of [0, 2 ** FLAGS.length - 1]) {
        const v = montarMenuLateral(ctxDe(roles, mask))
          .flatMap((g) => g.items.filter((i) => i.show))
          .map((i) => i.to);
        expect(v, `${roles.join("+")} mask=${mask}`).toContain(NOVA);
      }
  });
});
