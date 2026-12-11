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
// Telas adicionadas depois da maquete: comparadas em seus testes próprios.
const NOVA = "/meus-sistemas";
const CONTRATOS = "/contratos-corretores";
const DADOS_BANCARIOS = "/dados-bancarios-equipe"; // t_c5e5da08: tela nova, teste próprio na rota
const PORTAIS = "/conexoes-portais";
const FORA_DA_COMPARACAO = new Set([NOVA, PORTAIS, CONTRATOS, DADOS_BANCARIOS]);
const telas = (groups: { items: { to: string; show: boolean; search?: object }[] }[]) =>
  groups
    .flatMap((g) => g.items.filter((i) => i.show && !FORA_DA_COMPARACAO.has(i.to)))
    .map((i) => `${i.to}${i.search ? JSON.stringify(i.search) : ""}`)
    .sort();

function ctxDe(roles: string[], mask: number): MenuContexto {
  const ctx: Record<string, unknown> = { roles };
  FLAGS.forEach((f, i) => (ctx[f] = Boolean(mask & (1 << i))));
  return ctx as MenuContexto;
}

// Chave do conjunto de telas visíveis (mesmo conteúdo de `telas(...)`, unido por "|"), sem os
// arrays intermediários de flatMap/filter/map: a varredura abaixo chama isto ~1,1 milhão de vezes.
function chaveTelas(groups: { items: { to: string; show: boolean; search?: object }[] }[]): string {
  const v: string[] = [];
  for (const g of groups)
    for (const i of g.items)
      if (i.show && !FORA_DA_COMPARACAO.has(i.to))
        v.push(i.search ? i.to + JSON.stringify(i.search) : i.to);
  return v.sort().join("|");
}

// As 8192 combinações de módulos, montadas uma vez só (ctxDe faz um forEach por chamada).
const MODULOS = Array.from({ length: 2 ** FLAGS.length }, (_, mask) => {
  const { roles: _r, ...flags } = ctxDe([], mask);
  return flags;
});

describe("menu reorganizado (t_90da7ff0): quem vê cada tela continua igual", () => {
  const combos: string[][] = [[], ...PAPEIS.map((p) => [p])];
  for (let i = 0; i < PAPEIS.length; i++)
    for (let j = i + 1; j < PAPEIS.length; j++) combos.push([PAPEIS[i], PAPEIS[j]]);

  it("a varredura cobre todas as combinações de papel (vazio, 11 sozinhos, 55 duplas) e de módulos", () => {
    expect(combos.length).toBe(1 + PAPEIS.length + (PAPEIS.length * (PAPEIS.length - 1)) / 2);
    expect(new Set(combos.map((c) => c.join("+"))).size).toBe(combos.length);
    expect(MODULOS.length).toBe(2 ** FLAGS.length);
    // A chave rápida é igual à forma original (telas + join), para os dois menus.
    for (const mask of [0, 1, 2 ** FLAGS.length - 1, 0b1010101010101])
      for (const roles of [["admin", "super_admin"], ["corretor"], []]) {
        const ctx = ctxDe(roles, mask);
        expect(chaveTelas(montarMenuLateral(ctx))).toBe(telas(montarMenuLateral(ctx)).join("|"));
        expect(chaveTelas(montarMenuAnterior(ctx))).toBe(telas(montarMenuAnterior(ctx)).join("|"));
      }
  });

  // Um caso por combinação de papel (t_88e09d34): antes era um único teste de ~26s que estourava o
  // limite de 30s com a VPS carregada. A varredura é a mesma: cada papel × as 8192 combinações.
  for (const roles of combos)
    it(`${roles.join("+") || "sem papel"} × ${2 ** FLAGS.length} combinações de módulos: mesmo conjunto de telas`, () => {
      let casos = 0;
      const divergencias: number[] = [];
      for (let mask = 0; mask < MODULOS.length; mask++) {
        const ctx = { ...MODULOS[mask], roles } as MenuContexto;
        if (
          chaveTelas(montarMenuAnterior(ctx)) !== chaveTelas(montarMenuLateral(ctx)) &&
          divergencias.length < 5
        )
          divergencias.push(mask);
        casos++;
      }
      expect(divergencias).toEqual([]);
      expect(casos).toBe(2 ** FLAGS.length);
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
    expect(depois.get(`${PORTAIS}{}`)).toBe("Conexões dos portais");
    depois.delete(`${PORTAIS}{}`);
    expect(depois.get(`${CONTRATOS}{}`)).toBe("Contratos dos corretores");
    depois.delete(`${CONTRATOS}{}`);
    expect(depois.get(`${DADOS_BANCARIOS}{}`)).toBe("Dados bancários da equipe");
    depois.delete(`${DADOS_BANCARIOS}{}`);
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
