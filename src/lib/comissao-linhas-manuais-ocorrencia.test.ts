import { describe, expect, it } from "vitest";
import { commissionOverview } from "./sale-commission-overview";
import {
  manualRepetePapelAutomatico,
  visibleOccurrenceCommissions,
} from "./occurrence-commissions";
import type { SaleRow } from "./database.types";

// Erro t_aa20c873 (venda 630591114-49): linha manual da Ocorrência com o mesmo papel de uma
// linha automática zerada. O banco (calcular_distribuicao_venda) desconta a manual do saldo da
// imobiliária; a Visão geral ignorava a manual (diferença falsa) e a ficha escondia a manual
// com valor, mostrando a automática zerada.

type Row = {
  id: string;
  papel: string;
  valor: number | null;
  managed_by_sale: boolean;
  sale_commission_extra_id: string | null;
  sem_cadastro_confirmado?: boolean | null;
  nome?: string | null;
};

const auto = (id: string, papel: string, valor: number | null): Row => ({
  id,
  papel,
  valor,
  managed_by_sale: true,
  sale_commission_extra_id: null,
});
const manual = (id: string, papel: string, valor: number | null, nome = "Pessoa"): Row => ({
  id,
  papel,
  valor,
  managed_by_sale: false,
  sale_commission_extra_id: null,
  nome,
});

const sale = {
  valor_total_comissao: 21000,
  corretor_captador: "Captadora",
  lider_captador_nome: "Líder",
  valor_comissao_captador: 0,
  valor_comissao_lider_captador: 0,
  parceria_nome: "Parceira",
} as SaleRow;
// Distribuição do banco no caso real: manuais 4.725 + 2.625 já descontadas da imobiliária.
const dist = {
  comissao_bruta: 21000,
  liquido_captador: 0,
  liquido_vendedor: 0,
  parceria_externa: 10500,
  saldo_liquido_imobiliaria: 3150,
};

describe("Visão geral considera as linhas manuais da Ocorrência (t_aa20c873)", () => {
  it("manual + automática zerada do mesmo papel: fecha sem diferença falsa", () => {
    const rows = [
      auto("a1", "corretor_captador", 0),
      auto("a2", "lider_captador", 0),
      manual("m1", "corretor_captador", 4725, "Captadora"),
      manual("m2", "lider_captador", 2625, "Líder"),
    ];
    const summary = commissionOverview(sale, dist, [], rows);
    expect(summary.difference).toBe(0);
    expect(summary.lines.map((l) => l.value)).toEqual([4725, 2625, 10500, 3150]);
    expect(summary.lines[0].label).toContain("Ocorrência");
  });

  it("só automáticas: resultado idêntico ao de antes (sem linhas manuais)", () => {
    const d = { ...dist, liquido_captador: 4725, saldo_liquido_imobiliaria: 5775 };
    const s = { ...sale, valor_comissao_captador: 4725 } as SaleRow;
    const semManuais = commissionOverview(s, d, []);
    const comAuto = commissionOverview(s, d, [], [auto("a1", "corretor_captador", 4725)]);
    expect(comAuto).toEqual(semManuais);
    expect(comAuto.difference).toBe(0);
  });

  it("só manuais: soma as mesmas linhas que o banco desconta da imobiliária", () => {
    const rows = [
      manual("m1", "corretor_captador", 4725),
      manual("m2", "lider_captador", 2625),
      // Não entram no desconto do banco, logo também não entram aqui:
      { ...manual("m3", "outro", 999), sem_cadastro_confirmado: true },
      { ...manual("m4", "outro", 500), sale_commission_extra_id: "extra-1" },
    ];
    const summary = commissionOverview(sale, dist, [], rows);
    expect(summary.difference).toBe(0);
    expect(summary.lines).toHaveLength(4);
  });

  it("manual + automática com valor do mesmo papel: mostra as duas, como o banco soma", () => {
    const d = { ...dist, liquido_captador: 1000, saldo_liquido_imobiliaria: 2150 };
    const s = { ...sale, valor_comissao_captador: 1000 } as SaleRow;
    const rows = [
      auto("a1", "corretor_captador", 1000),
      manual("m1", "corretor_captador", 4725),
      manual("m2", "lider_captador", 2625),
    ];
    const summary = commissionOverview(s, d, [], rows);
    expect(summary.difference).toBe(0);
    expect(summary.lines.map((l) => l.value)).toEqual([1000, 4725, 2625, 10500, 2150]);
  });
});

describe("Visão geral sem distribuição do banco (t_aa20c873)", () => {
  it("não lista manuais quando a distribuição falhou (saldo legado não as desconta)", () => {
    const rows = [manual("m1", "corretor_captador", 4725)];
    expect(commissionOverview(sale, null, [], rows)).toEqual(commissionOverview(sale, null, []));
  });
});

describe("Ficha da ocorrência não esconde linha manual com valor (t_aa20c873)", () => {
  const ids = (rows: Row[]) => visibleOccurrenceCommissions(rows).map((r) => r.id);

  it("só automáticas: mostra todas", () => {
    expect(ids([auto("a1", "corretor_captador", 1000), auto("a2", "lider_captador", 0)])).toEqual([
      "a1",
      "a2",
    ]);
  });

  it("só manuais: mostra todas", () => {
    expect(ids([manual("m1", "corretor_captador", 4725), manual("m2", "outro", 0)])).toEqual([
      "m1",
      "m2",
    ]);
  });

  it("manual com valor + automática zerada do mesmo papel: esconde a automática zerada", () => {
    expect(
      ids([
        auto("a1", "corretor_captador", 0),
        auto("a2", "lider_captador", 0),
        auto("a3", "indicador_captador", null),
        manual("m1", "corretor_captador", 4725),
        manual("m2", "lider_captador", 2625),
      ]),
    ).toEqual(["a3", "m1", "m2"]);
  });

  it("manual com valor + automática com valor do mesmo papel: mostra as duas", () => {
    expect(
      ids([auto("a1", "corretor_captador", 1000), manual("m1", "corretor_captador", 4725)]),
    ).toEqual(["a1", "m1"]);
  });

  it("manual zerada + automática do mesmo papel: continua escondendo só a manual zerada", () => {
    expect(
      ids([auto("a1", "corretor_captador", 1000), manual("m1", "corretor_captador", 0)]),
    ).toEqual(["a1"]);
  });
});

describe("Aviso de linha manual que repete o papel de uma automática (t_aa20c873)", () => {
  const rows = [
    auto("a1", "corretor_captador", 0),
    manual("m1", "corretor_captador", 4725),
    manual("m2", "outro", 100),
    { ...manual("m3", "corretor_captador", 50), sale_commission_extra_id: "extra-1" },
    { ...manual("m4", "corretor_captador", 70), sem_cadastro_confirmado: true },
  ];
  it("avisa só na manual descontada cujo papel já tem linha automática", () => {
    expect(rows.map((r) => manualRepetePapelAutomatico(rows, r))).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });
  it("manual 'sem cadastro' com valor não esconde a automática zerada", () => {
    const ficha = [auto("a1", "corretor_captador", 0), rows[4]];
    expect(visibleOccurrenceCommissions(ficha).map((r) => r.id)).toEqual(["a1", "m4"]);
  });
});
