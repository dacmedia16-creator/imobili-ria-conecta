import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ETAPAS, lerLocacao, type EtapaLocacao, type Locacao } from "./locacao";
import {
  ETAPAS_ESTEIRA,
  VEZ_OPCOES,
  buscaNaLocacao,
  etapasDaVez,
  filtrarEsteira,
  linhaNoChipDaEsteiraLocacao,
  naEsteira,
  papelDaVez,
  resumoEsteiraLocacao,
} from "./locacao-esteira";

// Esteira da Locação (t_6e44104e, pedido de Denis 03/12): igual à esteira da venda.
const AGORA = new Date("2026-12-03T12:00:00Z");
let n = 0;
function loc(
  etapa: EtapaLocacao,
  extra: Partial<{
    aluguel: number;
    situacao: string;
    devolvida: boolean;
    desde: string;
    corretor: string;
    candidato: string;
    endereco: string;
    codigo: string;
  }> = {},
): Locacao {
  n += 1;
  return lerLocacao({
    id: `id-${n}`,
    codigo: extra.codigo ?? `LOC-${String(n).padStart(4, "0")}`,
    corretor_id: `c-${n}`,
    corretor_nome: extra.corretor ?? "Ana Corretora",
    etapa,
    situacao: extra.situacao ?? "ativa",
    devolvida: extra.devolvida ?? false,
    etapa_desde: extra.desde ?? "2026-12-01T12:00:00Z",
    aluguel: extra.aluguel ?? 1000,
    endereco: extra.endereco ?? "Rua A, 10",
    candidato: { nome: extra.candidato ?? "João" },
  });
}

describe("esteira da locação — etapas e resumo por etapa", () => {
  it("esteira = todas as etapas antes da Comissão, na ordem de ETAPAS", () => {
    expect(ETAPAS_ESTEIRA.map((e) => e.key)).toEqual(
      ETAPAS.map((e) => e.key).filter((k) => k !== "comissao"),
    );
  });

  it("só locação ativa e antes da Comissão entra na esteira", () => {
    expect(naEsteira(loc("pre_analise"))).toBe(true);
    expect(naEsteira(loc("chaves"))).toBe(true);
    expect(naEsteira(loc("comissao"))).toBe(false);
    expect(naEsteira(loc("minuta", { situacao: "encerrada" }))).toBe(false);
  });

  it("resumo: quantidade e aluguel somado por etapa; total; etapas vazias somem", () => {
    const lista = [
      loc("pre_analise", { aluguel: 1000 }),
      loc("pre_analise", { aluguel: 2500.5 }),
      loc("minuta", { aluguel: 3000 }),
      loc("comissao", { aluguel: 9999 }),
      loc("assinatura", { aluguel: 100, situacao: "encerrada" }),
    ];
    const r = resumoEsteiraLocacao(lista);
    expect(r.total).toEqual({ quantidade: 3, aluguel: 6500.5 });
    expect(r.porEtapa).toEqual([
      { etapa: "pre_analise", quantidade: 2, aluguel: 3500.5 },
      { etapa: "minuta", quantidade: 1, aluguel: 3000 },
    ]);
  });

  it("chip 'todas' lista a esteira inteira; os outros só a própria etapa", () => {
    expect(linhaNoChipDaEsteiraLocacao("minuta", "todas")).toBe(true);
    expect(linhaNoChipDaEsteiraLocacao("minuta", "minuta")).toBe(true);
    expect(linhaNoChipDaEsteiraLocacao("minuta", "assinatura")).toBe(false);
  });
});

describe("esteira da locação — filtro 'vez de quem'", () => {
  it("a vez vem do papel da etapa em ETAPAS (conferência segue o que ETAPAS disser)", () => {
    for (const e of ETAPAS) expect(papelDaVez(e.key)).toBe(e.papel);
  });

  it("opções: só papéis que têm etapa na esteira, sem repetir, na ordem das etapas", () => {
    const esperado = [...new Set(ETAPAS_ESTEIRA.map((e) => e.papel))];
    expect(VEZ_OPCOES.map((o) => o.papel)).toEqual(esperado);
    expect(VEZ_OPCOES.map((o) => o.papel)).not.toContain("comissao");
    expect(VEZ_OPCOES.map((o) => o.papel)).toEqual(
      expect.arrayContaining(["corretor", "gestora", "contratos", "vistoria"]),
    );
  });

  it("etapasDaVez: corretor = pré-análise e documentação; vistoria = pós e chaves", () => {
    expect(etapasDaVez("corretor")).toEqual(["pre_analise", "documentacao"]);
    expect(etapasDaVez("vistoria")).toEqual(["pos_assinatura", "chaves"]);
    expect(etapasDaVez("contratos")).toEqual(
      ETAPAS_ESTEIRA.filter((e) => e.papel === "contratos").map((e) => e.key),
    );
  });

  it("caso real que originou o pedido: aprovada pela gestora → Documentação = vez do corretor, visível na esteira", () => {
    const l = loc("documentacao");
    const todas = filtrarEsteira([l], { chip: "todas", vez: "todas", busca: "" }, AGORA);
    expect(todas.map((x) => x.id)).toEqual([l.id]);
    expect(filtrarEsteira([l], { chip: "todas", vez: "corretor", busca: "" }, AGORA)).toHaveLength(
      1,
    );
    expect(filtrarEsteira([l], { chip: "todas", vez: "gestora", busca: "" }, AGORA)).toHaveLength(
      0,
    );
  });

  it("vez + chip combinam; resultado ordenado por dias parado (mais antigo primeiro)", () => {
    const a = loc("pre_analise", { desde: "2026-12-02T12:00:00Z" });
    const b = loc("documentacao", { desde: "2026-11-20T12:00:00Z" });
    const c = loc("minuta", { desde: "2026-11-01T12:00:00Z" });
    const d = loc("comissao", { desde: "2026-10-01T12:00:00Z" });
    const f = (chip: string, vez: string) =>
      filtrarEsteira([a, b, c, d], { chip, vez, busca: "" }, AGORA).map((x) => x.id);
    expect(f("todas", "todas")).toEqual([c.id, b.id, a.id]);
    expect(f("todas", "corretor")).toEqual([b.id, a.id]);
    expect(f("pre_analise", "corretor")).toEqual([a.id]);
    expect(f("minuta", "corretor")).toEqual([]);
  });
});

describe("esteira da locação — busca", () => {
  it("acha por código, candidato, endereço e corretor, sem diferenciar acento/maiúscula", () => {
    const l = loc("minuta", {
      codigo: "630590123-45",
      candidato: "Lúcia Ávila",
      endereco: "Av. São Paulo, 500",
      corretor: "Márcio",
    });
    for (const t of ["630590", "lucia", "AVILA", "sao paulo", "marcio", ""])
      expect(buscaNaLocacao(l, t)).toBe(true);
    expect(buscaNaLocacao(l, "inexistente")).toBe(false);
  });
});

describe("esteira da locação — visibilidade (mesma regra do banco; a tela não amplia nem corta)", () => {
  // A esteira mostra exatamente o que locacao_lista devolve. A última versão da RPC precisa filtrar por
  // locacao_pode_ver (corretor = as suas; gestor/TL = equipe; papéis/gerência/financeiro = organização).
  const dir = "supabase/migrations";
  const ultimaCom = (re: RegExp) =>
    readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => re.test(readFileSync(`${dir}/${f}`, "utf8")))
      .pop()!;

  it("a última locacao_lista filtra por organização e por locacao_pode_ver", () => {
    const f = ultimaCom(/FUNCTION public\.locacao_lista\(\)/);
    const sql = readFileSync(`${dir}/${f}`, "utf8");
    const corpo = sql.slice(sql.indexOf("FUNCTION public.locacao_lista()"));
    expect(corpo.slice(0, corpo.indexOf("END $$"))).toMatch(
      /l\.organization_id = _org AND public\.locacao_pode_ver\(l\)/,
    );
  });

  it("locacao_pode_ver: corretor só a própria; papéis e gerência a organização; líder só a equipe", () => {
    const f = ultimaCom(/FUNCTION public\.locacao_pode_ver\(/);
    const sql = readFileSync(`${dir}/${f}`, "utf8");
    const corpo = sql.slice(sql.indexOf("FUNCTION public.locacao_pode_ver("));
    const fn = corpo.slice(0, corpo.indexOf("$$;"));
    expect(fn).toMatch(/_l\.corretor_id = auth\.uid\(\)/);
    expect(fn).toMatch(/p\.papel IN \('gestora', 'contratos', 'vistoria'\)/);
    expect(fn).toMatch(/locacao_eh_gerencia\(auth\.uid\(\)\)/);
    expect(fn).toMatch(/is_lead_of\(auth\.uid\(\), _l\.corretor_id\)/);
  });

  it("a tela não filtra a esteira pelo corretor logado (mostra tudo que o banco devolveu)", () => {
    const tela = readFileSync("src/routes/_authenticated/locacoes.index.tsx", "utf8");
    const bloco = tela.slice(tela.indexOf("function Esteira("));
    expect(bloco.length).toBeGreaterThan(20);
    expect(bloco.slice(0, bloco.indexOf("\nfunction ", 10))).not.toMatch(/usuarioId/);
  });
});
