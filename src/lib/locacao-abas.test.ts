import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ABAS_LOCACAO,
  abaAtualLocacao,
  abaInicialLocacao,
  abaLocacao,
  veAbaLocacao,
  veAbaModelosLocacao,
  veAbaRegrasLocacao,
  type VisaoAbasLocacao,
} from "./locacao-abas";
import type { PapelExtra } from "./locacao";

const visao = (o: Partial<VisaoAbasLocacao> = {}): VisaoAbasLocacao => ({
  admin: false,
  gerencia: false,
  veComissao: false,
  papeis: [],
  soFinanceiro: false,
  ...o,
});
const ADMIN = visao({
  admin: true,
  gerencia: true,
  veComissao: true,
  papeis: ["gestora", "contratos", "vistoria", "financeiro"],
});
const CORRETOR = visao();
const SO_FIN = visao({ papeis: ["financeiro"], soFinanceiro: true });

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
    expect(tela).toContain("abaAtualLocacao(aba, { ...ctx, soFinanceiro })");
    expect(tela).not.toContain("const abaPadrao");
    expect(tela).toMatch(/\{!soFinanceiro && \(\s*<TabsTrigger\s+value="esteira"/);
  });
});

// t_e690333a (Denis 03/12): "colocar a esteira como primeira opção em destaque".
describe("Esteira primeira e em destaque na barra de abas", () => {
  const barra = tela.slice(tela.indexOf("<TabsList"), tela.indexOf("</TabsList>"));
  const ordem = [...barra.matchAll(/<TabsTrigger\s+value="([a-z]+)"/g)].map((m) => m[1]);

  it("Esteira é a primeira aba, antes de Minhas locações", () => {
    expect(ordem[0]).toBe("esteira");
    expect(ordem[1]).toBe("minhas");
  });

  it("a ordem das demais abas não muda", () => {
    expect(ordem).toEqual([
      "esteira",
      "minhas",
      "gestora",
      "contratos",
      "pos",
      "comissao",
      "financeiro",
      "visao",
      "arquivadas",
      "encerradas",
      "regras",
      "modelos",
    ]);
  });

  it("aparece só uma vez e continua escondida para quem é só Financeiro", () => {
    expect(ordem.filter((v) => v === "esteira")).toHaveLength(1);
    expect(barra).toMatch(/\{!soFinanceiro && \(\s*<TabsTrigger\s+value="esteira"/);
  });

  it("fica em destaque (negrito, cor primária e ícone) mesmo sem estar selecionada", () => {
    const esteira = barra.slice(barra.indexOf('value="esteira"'), barra.indexOf("</TabsTrigger>"));
    expect(esteira).toMatch(/className="[^"]*\bfont-semibold\b[^"]*\btext-primary\b/);
    expect(esteira).toContain("<Workflow");
  });
});

// t_a130c38d (Denis 03/12): clicar em "Locação" no menu lateral sempre volta para a Esteira
// (só-Financeiro continua em Financeiro). A aba fica no endereço (?aba=); o menu leva a /locacoes sem ?aba=.
describe("menu lateral Locação volta para a aba inicial", () => {
  const menu = readFileSync("src/lib/menu-lateral.ts", "utf8");

  it("abaLocacao aceita só as abas da tela; o resto vira aba inicial", () => {
    for (const a of ABAS_LOCACAO) expect(abaLocacao(a)).toBe(a);
    for (const v of [undefined, null, "", "xyz", 1, "Esteira"])
      expect(abaLocacao(v)).toBeUndefined();
  });

  it("as abas aceitas no endereço são as mesmas da barra", () => {
    const barra = tela.slice(tela.indexOf("<TabsList"), tela.indexOf("</TabsList>"));
    const naBarra = [...barra.matchAll(/<TabsTrigger\s+value="([a-z]+)"/g)].map((m) => m[1]);
    expect([...naBarra].sort()).toEqual([...ABAS_LOCACAO].sort());
  });

  it("fluxo: em Contratos (?aba=contratos), clicar em Locação (sem ?aba=) volta para a Esteira", () => {
    const atual = (search: Record<string, unknown>, v: VisaoAbasLocacao) =>
      abaAtualLocacao(abaLocacao(search.aba), v);
    expect(atual({ aba: "contratos" }, ADMIN)).toBe("contratos");
    expect(atual({}, ADMIN)).toBe("esteira");
    expect(atual({ aba: "contratos" }, SO_FIN)).toBe("financeiro");
    expect(atual({}, SO_FIN)).toBe("financeiro");
  });

  it("a tela lê a aba do endereço (não de estado local) e grava ao trocar de aba", () => {
    const s = tela.replace(/\s+/g, " ");
    expect(s).toContain(
      "validateSearch: (s: Record<string, unknown>): { aba?: AbaLocacao } => ({ aba: abaLocacao(s.aba), })",
    );
    expect(tela).toContain("const { aba } = Route.useSearch();");
    expect(tela).not.toMatch(/useState<Aba/);
    expect(s).toContain(
      'onValueChange={(v) => void navigate({ to: ".", search: { aba: abaLocacao(v) }, replace: true }) }',
    );
    expect(tela).toContain("const atual = abaAtualLocacao(aba, { ...ctx, soFinanceiro });");
  });

  it("o item Locação do menu lateral não leva ?aba= (cai na aba inicial)", () => {
    const itens = [...menu.matchAll(/\{[^{}]*to: "\/locacoes"[^{}]*\}/g)].map((m) => m[0]);
    expect(itens.length).toBeGreaterThan(0);
    for (const i of itens) expect(i).not.toMatch(/search:/);
  });
});

// t_a130c38d (revisão): ?aba= não pode abrir aba que a pessoa não vê na barra. Mesmas regras de antes.
describe("?aba= respeita quem vê cada aba", () => {
  const abre = (aba: string, v: VisaoAbasLocacao) => abaAtualLocacao(abaLocacao(aba), v);

  it("corretor sem veComissao com ?aba=comissao cai na Esteira", () => {
    expect(abre("comissao", CORRETOR)).toBe("esteira");
    expect(abre("comissao", visao({ veComissao: true }))).toBe("comissao");
  });

  it("?aba=contratos/gestora/pos sem o papel e sem gerência cai na Esteira", () => {
    for (const a of ["contratos", "gestora", "pos"]) expect(abre(a, CORRETOR)).toBe("esteira");
    expect(abre("contratos", visao({ papeis: ["contratos"] }))).toBe("contratos");
    expect(abre("gestora", visao({ papeis: ["gestora"] }))).toBe("gestora");
    expect(abre("pos", visao({ papeis: ["vistoria"] }))).toBe("pos");
    expect(abre("contratos", visao({ papeis: ["gestora"] }))).toBe("esteira");
    // gerência vê as filas por papel (regra de antes)
    for (const a of ["contratos", "gestora", "pos"])
      expect(abre(a, visao({ gerencia: true }))).toBe(a);
  });

  it("?aba=regras para quem não é admin cai na Esteira (inclusive gerência e contratos)", () => {
    expect(abre("regras", CORRETOR)).toBe("esteira");
    expect(abre("regras", visao({ gerencia: true }))).toBe("esteira");
    expect(abre("regras", visao({ papeis: ["contratos"] }))).toBe("esteira");
    expect(abre("regras", ADMIN)).toBe("regras");
  });

  it("?aba=modelos só para admin ou papel contratos", () => {
    expect(abre("modelos", CORRETOR)).toBe("esteira");
    expect(abre("modelos", visao({ gerencia: true }))).toBe("esteira");
    expect(abre("modelos", visao({ papeis: ["contratos"] }))).toBe("modelos");
  });

  it("?aba=financeiro só com o papel financeiro", () => {
    expect(abre("financeiro", CORRETOR)).toBe("esteira");
    expect(abre("financeiro", visao({ gerencia: true }))).toBe("esteira");
    expect(abre("financeiro", visao({ papeis: ["financeiro", "gestora"] }))).toBe("financeiro");
  });

  it("admin abre qualquer aba pelo endereço", () => {
    for (const a of ABAS_LOCACAO) expect(abre(a, ADMIN)).toBe(a);
  });

  it("só-Financeiro fica em Financeiro com qualquer ?aba=", () => {
    for (const a of [...ABAS_LOCACAO, "xyz", ""]) expect(abre(a, SO_FIN)).toBe("financeiro");
    for (const a of ["esteira", "minhas", "visao"])
      expect(veAbaLocacao(a as never, SO_FIN)).toBe(false);
  });

  it("veAbaLocacao bate com as condições de cada TabsTrigger da tela", () => {
    const s = tela.replace(/\s+/g, " ");
    expect(s).toContain('{ctx.veComissao && <TabsTrigger value="comissao">');
    expect(s).toContain('{veFinanceiro && <TabsTrigger value="financeiro">');
    expect(s).toContain('{vePapel("gestora") && ( <TabsTrigger value="gestora">');
    expect(s).toContain('{vePapel("contratos") && ( <TabsTrigger value="contratos">');
    expect(s).toContain('{vePapel("vistoria") && ( <TabsTrigger value="pos">');
    expect(s).toContain('{!soFinanceiro && <TabsTrigger value="visao">');
    expect(s).toContain('{veAbaRegrasLocacao(ctx) && <TabsTrigger value="regras">');
  });
});
