import { describe, expect, it } from "vitest";
import { visibleOccurrenceCommissions } from "./occurrence-commissions";

type Row = {
  id: string;
  papel: string;
  valor: number;
  managed_by_sale: boolean;
  sale_commission_extra_id: string | null;
};

describe("visibleOccurrenceCommissions", () => {
  it("só oculta linha fixa legada ZERADA quando já existe uma linha sincronizada do mesmo papel", () => {
    const rows: Row[] = [
      {
        id: "captador-legado",
        papel: "corretor_captador",
        valor: 5332.5,
        managed_by_sale: false,
        sale_commission_extra_id: null,
      },
      {
        id: "captador-atual",
        papel: "corretor_captador",
        valor: 4740,
        managed_by_sale: true,
        sale_commission_extra_id: null,
      },
      {
        id: "lider-legado-1",
        papel: "lider_vendedor",
        valor: 2370,
        managed_by_sale: false,
        sale_commission_extra_id: null,
      },
      {
        id: "lider-legado-2",
        papel: "lider_vendedor",
        valor: 592.5,
        managed_by_sale: false,
        sale_commission_extra_id: null,
      },
      {
        id: "lider-atual",
        papel: "lider_vendedor",
        valor: 2370,
        managed_by_sale: true,
        sale_commission_extra_id: null,
      },
    ];

    // t_aa20c873: desde a migration 20260923160000 o banco desconta toda linha manual do saldo da
    // imobiliária; esconder uma manual com valor deixava a ficha sem fechar. Agora só a zerada some.
    expect(visibleOccurrenceCommissions(rows).map((row) => row.id)).toEqual([
      "captador-legado",
      "captador-atual",
      "lider-legado-1",
      "lider-legado-2",
      "lider-atual",
    ]);
    expect(
      visibleOccurrenceCommissions(
        rows.map((r) => (r.managed_by_sale ? r : { ...r, valor: 0 })),
      ).map((row) => row.id),
    ).toEqual(["captador-atual", "lider-atual"]);
  });

  it("preserva comissões extras e papéis sem substituto sincronizado", () => {
    const rows: Row[] = [
      {
        id: "extra-vendedor",
        papel: "corretor_vendedor",
        valor: 1000,
        managed_by_sale: false,
        sale_commission_extra_id: "extra-1",
      },
      {
        id: "outro-legado-valido",
        papel: "outro",
        valor: 500,
        managed_by_sale: false,
        sale_commission_extra_id: null,
      },
      {
        id: "vendedor-atual",
        papel: "corretor_vendedor",
        valor: 4740,
        managed_by_sale: true,
        sale_commission_extra_id: null,
      },
    ];

    expect(visibleOccurrenceCommissions(rows).map((row) => row.id)).toEqual([
      "extra-vendedor",
      "outro-legado-valido",
      "vendedor-atual",
    ]);
  });
});
