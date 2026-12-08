import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyFilters,
  bairroLabel,
  buildDashboard,
  geoQueries,
  parseBRL,
  EMPTY_FILTERS,
  filtersActive,
  mesAssinatura,
  opcoesMesAssinatura,
  SITUATION_LABEL,
  situation,
} from "./exclusive-captures-dashboard";
import { captacaoAtiva } from "./captacao-ativa";
import { emptyForm, type Capture } from "./exclusive-captures";

const mk = (
  over: Partial<Capture> & { valor?: string; bairro?: string; endereco?: string },
): Capture => {
  const f = emptyForm();
  f.imovel.valor_imovel = over.valor ?? "";
  f.imovel.bairro = over.bairro ?? "";
  f.imovel.endereco = over.endereco ?? "";
  f.imovel.municipio = "Sorocaba";
  f.condicoes.prazo_dias_numero = "180";
  f.condicoes.comissao_percentual_numero = "6";
  return {
    id: Math.random().toString(),
    captor_id: "u",
    template: "campolim",
    status: "rascunho",
    form_data: f,
    broker_name: "Ana",
    broker_cpf: "",
    broker_creci: "",
    created_on_sp: "2026-09-01",
    created_at: "",
    archived_at: null,
    signed_on: null,
    ...over,
  } as Capture;
};

describe("painel de captações", () => {
  it("lê valores em reais nos formatos digitados", () => {
    expect(parseBRL("R$ 870.000,00 ")).toBe(870000);
    expect(parseBRL("730.000")).toBe(730000);
    expect(parseBRL("195.000,00")).toBe(195000);
    expect(parseBRL("")).toBeNull();
  });
  it("unifica a grafia do bairro", () => {
    expect(bairroLabel(mk({ bairro: "JARDIM  EUROPA" }))).toBe("Jardim Europa");
    expect(bairroLabel(mk({}))).toBe("Sem bairro");
  });
  it("soma só exclusividades em vigor e separa vencendo/vencida", () => {
    const today = "2026-10-03";
    const d = buildDashboard(
      [
        mk({ status: "aprovada", signed_on: "2026-10-01", valor: "730.000" }), // vence 30/03/2027
        mk({ status: "aprovada", signed_on: "2026-04-20", valor: "100.000" }), // vence 17/10/2026
        mk({ status: "aprovada", signed_on: "2026-01-01", valor: "999.000" }), // vencida
        mk({ status: "enviada", valor: "500.000" }),
        mk({}),
      ],
      today,
    );
    expect(d.porSituacao).toEqual({
      em_vigor: 1,
      vencendo: 1,
      vencida: 1,
      vendida: 0, // PR2b: situação nova (nenhuma vendida nesta lista)
      em_andamento: 1,
      rascunho: 1,
    });
    expect(d.valorEmVigor).toBe(830000);
    expect(d.comissaoPotencial).toBeCloseTo(49800);
    expect(d.proximosVencimentos[0].v.daysLeft).toBe(-95);
  });
  // PR2b (SPEC t_9394be96, D8), cartão t_c20f3723: "Em vigor" usa o espelho TS captacaoAtiva.
  it("Em vigor usa captacaoAtiva: vendida sai do Em vigor e do valor; vencida igual ao SQL", () => {
    const today = "2026-10-03";
    const vendida = mk({ id: "v1", status: "aprovada", signed_on: "2026-10-01", valor: "500.000" });
    const lista = [
      mk({ status: "aprovada", signed_on: "2026-10-01", valor: "730.000" }), // em vigor
      vendida,
      mk({ status: "aprovada", signed_on: "2026-01-01", valor: "999.000" }), // vencida
    ];
    const d = buildDashboard(lista, today, [], new Set(["v1"]));
    expect(d.porSituacao.em_vigor).toBe(1);
    expect(d.porSituacao.vendida).toBe(1);
    expect(d.porSituacao.vencida).toBe(1);
    expect(d.valorEmVigor).toBe(730000);
    expect(situation(vendida, today, new Set(["v1"])).s).toBe("vendida");
    // venda cancelada (não vem como vendida): volta ao Em vigor
    expect(situation(vendida, today, new Set()).s).toBe("em_vigor");
    expect(SITUATION_LABEL.vendida).toBe("Vendida");
  });
  it("Em vigor + Vence em até 30 dias = captacaoAtiva (sem prazo/sem assinatura = em vigor)", () => {
    const today = "2026-12-06";
    const casos = [
      mk({ status: "aprovada", signed_on: "2026-06-09" }), // 180 dias: vence 06/12 (hoje) -> ainda ativa
      mk({ status: "aprovada", signed_on: "2026-06-08" }), // venceu ontem
      mk({ status: "aprovada", signed_on: null }),
      mk({ id: "vv", status: "aprovada", signed_on: "2026-11-01" }),
    ];
    casos[2].form_data.condicoes.prazo_dias_numero = "";
    const vendidas = new Set(["vv"]);
    for (const c of casos) {
      const s = situation(c, today, vendidas).s;
      expect(s === "em_vigor" || s === "vencendo").toBe(
        captacaoAtiva({ ...c, vendida: vendidas.has(c.id) }, today),
      );
    }
    expect(casos.map((c) => situation(c, today, vendidas).s)).toEqual([
      "vencendo",
      "vencida",
      "em_vigor",
      "vendida",
    ]);
  });
  it("tela do painel carrega as vendidas e repassa ao filtro, ao painel e ao mapa", () => {
    const tela = readFileSync(
      resolve(process.cwd(), "src/routes/_authenticated/exclusividades.painel.tsx"),
      "utf8",
    );
    expect(tela).toContain("situacaoVendaLista()");
    expect(tela).toContain("setVendidas(idsVendidas(vendaMap.values()));");
    expect(tela).toContain("applyFilters(captures, filters, today, units, vendidas)");
    expect(tela).toContain("buildDashboard(filtered, today, units, vendidas)");
    expect(tela).toContain("situation(c, today, vendidas).s");
  });
  it("filtra por período, corretor e ignora arquivadas", () => {
    const list = [
      mk({ created_on_sp: "2026-10-01" }),
      mk({ created_on_sp: "2026-05-01" }),
      mk({ archived_at: "x" }),
      mk({ broker_name: "Bia" }),
    ];
    expect(applyFilters(list, { ...EMPTY_FILTERS, periodo: "30" }, "2026-10-03")).toHaveLength(1);
    expect(applyFilters(list, { ...EMPTY_FILTERS, corretor: "Bia" }, "2026-10-03")).toHaveLength(1);
    expect(applyFilters(list, EMPTY_FILTERS, "2026-10-03")).toHaveLength(3);
    const ruas = [
      mk({ endereco: "Rua Inglaterra, 348", bairro: "Jardim Europa" }),
      mk({ endereco: "Av. São Paulo" }),
    ];
    expect(
      applyFilters(ruas, { ...EMPTY_FILTERS, busca: "inglaterra europa" }, "2026-10-03"),
    ).toHaveLength(1);
    expect(applyFilters(ruas, { ...EMPTY_FILTERS, busca: "sao paulo" }, "2026-10-03")).toHaveLength(
      1,
    );
    expect(
      applyFilters(ruas, { ...EMPTY_FILTERS, situacao: "rascunho" }, "2026-10-03"),
    ).toHaveLength(2);
    expect(
      applyFilters(ruas, { ...EMPTY_FILTERS, situacao: "em_vigor" }, "2026-10-03"),
    ).toHaveLength(0);
  });
  it("monta buscas do mapa sem dado de proprietário, da mais precisa para a aproximada", () => {
    const c = mk({ endereco: "Rua Comendador Vicente Amaral 3333,", bairro: "Jardim Guarujá" });
    c.form_data.proprietario_1.nome_completo = "Fulano";
    const q = geoQueries(c);
    expect(q[0]).toBe("Rua Comendador Vicente Amaral 3333, Jardim Guarujá, Sorocaba, SP, Brasil");
    expect(q[1]).toBe("Rua Comendador Vicente Amaral, Sorocaba, SP, Brasil");
    expect(q[2]).toBe("Jardim Guarujá, Sorocaba, SP, Brasil");
    expect(q.join(" ")).not.toContain("Fulano");
  });
});

describe("filtro Mês (assinatura) — signed_on", () => {
  const hoje = "2026-12-08";
  it("pega o mês pelo texto da data, sem fuso (1º e último dia não escorregam)", () => {
    expect(mesAssinatura({ signed_on: "2026-12-01" })).toBe("2026-12");
    expect(mesAssinatura({ signed_on: "2026-11-30" })).toBe("2026-11");
    expect(mesAssinatura({ signed_on: null })).toBe("sem");
    expect(mesAssinatura({ signed_on: "" })).toBe("sem");
  });
  it("filtra o mês certo, inclusive na virada de ano", () => {
    const list = [
      mk({ id: "dez26", signed_on: "2026-12-01" }),
      mk({ id: "nov26", signed_on: "2026-11-30" }),
      mk({ id: "jan27", signed_on: "2027-01-01" }),
      mk({ id: "dez25", signed_on: "2025-12-31" }),
      mk({ id: "sem", signed_on: null }),
    ];
    const ids = (m: string) =>
      applyFilters(list, { ...EMPTY_FILTERS, mesAssinatura: m }, hoje).map((c) => c.id);
    expect(ids("2026-12")).toEqual(["dez26"]);
    expect(ids("2027-01")).toEqual(["jan27"]);
    expect(ids("2025-12")).toEqual(["dez25"]);
    expect(ids("sem")).toEqual(["sem"]);
    expect(ids("")).toHaveLength(5);
  });
  it("soma com os outros filtros", () => {
    const list = [
      mk({ id: "a", signed_on: "2026-12-05", broker_name: "Bia" }),
      mk({ id: "b", signed_on: "2026-12-10", broker_name: "Ana" }),
      mk({ id: "c", signed_on: "2026-11-10", broker_name: "Bia" }),
    ];
    const r = applyFilters(
      list,
      { ...EMPTY_FILTERS, mesAssinatura: "2026-12", corretor: "Bia" },
      hoje,
    );
    expect(r.map((c) => c.id)).toEqual(["a"]);
    expect(filtersActive({ ...EMPTY_FILTERS, mesAssinatura: "2026-12" })).toBe(true);
  });
  it("opções: mais recente primeiro, formato dez/2026, 'Sem data' só se houver", () => {
    expect(
      opcoesMesAssinatura([
        { signed_on: "2026-11-30" },
        { signed_on: "2027-01-01" },
        { signed_on: "2026-12-01" },
        { signed_on: "2026-12-20" },
        { signed_on: null },
      ]),
    ).toEqual([
      ["2027-01", "jan/2027"],
      ["2026-12", "dez/2026"],
      ["2026-11", "nov/2026"],
      ["sem", "Sem data de assinatura"],
    ]);
    expect(opcoesMesAssinatura([{ signed_on: "2026-03-15" }])).toEqual([["2026-03", "mar/2026"]]);
  });
});
