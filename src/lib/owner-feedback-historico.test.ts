import { describe, expect, it } from "vitest";
import { historicoLeituras, maiorCadeia, trechoTexto } from "./owner-feedback-historico";
import { ownerMessage, groupByListing, type Snapshot } from "./owner-feedback";

const snap = (over: Partial<Snapshot> & Pick<Snapshot, "collected_on">): Snapshot => ({
  portal: "imovelweb",
  listing_code: "630601272-190",
  broker_id: "b1",
  window_kind: "last30",
  window_from: null,
  window_to: null,
  impressions: null,
  views: null,
  contacts: null,
  error: null,
  ...over,
});

const iw = (to: string, from: string, views: number, contacts: number) =>
  snap({ collected_on: to, window_from: from, window_to: to, views, contacts });

describe("historicoLeituras — últimos 30 dias", () => {
  it("soma só janelas que se emendam sem sobrepor (sequência real 06/10 → 05/11)", () => {
    const [h] = historicoLeituras(
      [iw("2026-10-06", "2026-09-07", 100, 3), iw("2026-11-05", "2026-10-07", 80, 2)],
      "2026-11-05",
    );
    expect(h.tipo).toBe("last30");
    expect(h.confirmado).toMatchObject({
      from: "2026-09-07",
      to: "2026-11-05",
      dias: 60,
      leituras: 2,
      views: 180,
      contacts: 5,
    });
    expect(h.aConfirmar).toEqual([]);
    expect(h.naoCoberto).toEqual([]);
  });

  it("sobreposição: NÃO soma; a leitura que sobrepõe fica 'a confirmar'", () => {
    const [h] = historicoLeituras(
      [iw("2026-10-06", "2026-09-07", 100, 3), iw("2026-10-10", "2026-09-11", 999, 99)],
      "2026-10-10",
    );
    // Só uma janela entra; nunca 100 + 999.
    expect(h.confirmado?.leituras).toBe(1);
    expect(h.confirmado?.dias).toBe(30);
    expect([100, 999]).toContain(h.confirmado?.views);
    expect(h.confirmado?.views).not.toBe(1099);
    expect(h.aConfirmar.reduce((s, x) => s + x.dias, 0)).toBe(4);
  });

  it("buraco entre leituras: não emenda e o buraco aparece como não coberto", () => {
    const [h] = historicoLeituras(
      [iw("2026-10-06", "2026-09-07", 100, 3), iw("2026-11-10", "2026-10-12", 50, 1)],
      "2026-11-10",
    );
    expect(h.confirmado?.leituras).toBe(1);
    expect(h.confirmado?.dias).toBe(30);
    expect(h.naoCoberto).toEqual([{ from: "2026-10-07", to: "2026-10-11", dias: 5 }]);
    // a outra janela (que não emenda) fica a confirmar, sem número somado
    expect(h.aConfirmar).toHaveLength(1);
    expect(h.aConfirmar[0].dias).toBe(30);
  });

  it("coleta parada: dias depois da última janela até hoje ficam como não coberto", () => {
    const [h] = historicoLeituras(
      [iw("2026-10-06", "2026-09-07", 100, 3), iw("2026-11-05", "2026-10-07", 80, 2)],
      "2026-11-12",
    );
    expect(h.confirmado?.dias).toBe(60);
    expect(h.naoCoberto).toEqual([{ from: "2026-11-06", to: "2026-11-12", dias: 7 }]);
  });

  it("caso real de produção: 8 leituras → 60 dias confirmados, resto a confirmar, buraco após 26/11", () => {
    const janelas: Array<[string, string]> = [
      ["2026-09-07", "2026-10-06"],
      ["2026-09-11", "2026-10-10"],
      ["2026-09-13", "2026-10-12"],
      ["2026-09-16", "2026-10-15"],
      ["2026-10-01", "2026-10-30"],
      ["2026-10-07", "2026-11-05"],
      ["2026-10-25", "2026-11-23"],
      ["2026-10-28", "2026-11-26"],
    ];
    const [h] = historicoLeituras(
      janelas.map(([f, t]) => iw(t, f, 10, 1)),
      "2026-12-03",
    );
    expect(h.confirmado).toMatchObject({
      from: "2026-09-07",
      to: "2026-11-05",
      dias: 60,
      leituras: 2,
      views: 20,
      contacts: 2,
    });
    expect(h.aConfirmar).toEqual([{ from: "2026-11-06", to: "2026-11-26", dias: 21 }]);
    expect(h.naoCoberto).toEqual([{ from: "2026-11-27", to: "2026-12-03", dias: 7 }]);
    expect(h.leituras).toHaveLength(8);
  });

  it("erro de coleta e janela sem datas não entram na soma", () => {
    const [h] = historicoLeituras(
      [
        iw("2026-10-06", "2026-09-07", 100, 3),
        snap({ collected_on: "2026-11-05", error: "timeout" }),
        snap({ collected_on: "2026-11-05", views: 5, contacts: 0 }),
      ],
      "2026-10-06",
    );
    expect(h.confirmado?.leituras).toBe(1);
    expect(h.confirmado?.views).toBe(100);
    expect(h.leituras).toHaveLength(1);
  });

  it("mesma janela em dois códigos equivalentes (x/hífen) soma como o número de 30 dias", () => {
    const [h] = historicoLeituras(
      [
        iw("2026-10-06", "2026-09-07", 100, 3),
        { ...iw("2026-10-06", "2026-09-07", 7, 1), listing_code: "630601272X190" },
      ],
      "2026-10-06",
    );
    expect(h.confirmado).toMatchObject({ leituras: 1, views: 107, contacts: 4 });
  });

  it("três janelas encadeadas viram 90 dias", () => {
    const c = maiorCadeia([
      { collectedOn: "", from: "2026-08-08", to: "2026-09-06", views: 1, contacts: 0 },
      { collectedOn: "", from: "2026-09-07", to: "2026-10-06", views: 1, contacts: 0 },
      { collectedOn: "", from: "2026-10-07", to: "2026-11-05", views: 1, contacts: 0 },
    ]);
    expect(c).toHaveLength(3);
  });
});

describe("historicoLeituras — desde a publicação e período desconhecido", () => {
  it("cumulative não se soma: vale a leitura mais recente", () => {
    const rows = [
      snap({
        portal: "zap",
        window_kind: "cumulative",
        collected_on: "2026-10-06",
        views: 300,
        contacts: 5,
      }),
      snap({
        portal: "zap",
        window_kind: "cumulative",
        collected_on: "2026-11-05",
        views: 420,
        contacts: 7,
      }),
    ];
    const [h] = historicoLeituras(rows, "2026-11-05");
    expect(h.tipo).toBe("cumulative");
    expect(h.confirmado).toMatchObject({ to: "2026-11-05", leituras: 1, views: 420, contacts: 7 });
  });

  it("unknown não gera número", () => {
    const [h] = historicoLeituras(
      [
        snap({
          portal: "chavesnamao",
          window_kind: "unknown",
          collected_on: "2026-11-05",
          views: 9,
        }),
      ],
      "2026-11-05",
    );
    expect(h.tipo).toBe("unknown");
    expect(h.confirmado).toBeNull();
  });
});

describe("não muda o que vai ao proprietário", () => {
  it("mensagem continua com o número de 30 dias da última leitura", () => {
    const rows = [iw("2026-10-06", "2026-09-07", 100, 3), iw("2026-11-05", "2026-10-07", 80, 2)];
    const [l] = groupByListing(rows);
    const msg = ownerMessage({ listing: l, recommendation: "" });
    expect(msg).toContain(
      "(últimos 30 dias (07/10/2026 a 05/11/2026)): 80 visualizações e 2 contatos",
    );
    expect(msg).not.toContain("180");
  });
});

describe("trechoTexto", () => {
  it("formata", () => {
    expect(trechoTexto({ from: "2026-11-27", to: "2026-12-03", dias: 7 })).toBe(
      "27/11/2026 a 03/12/2026 (7 dias)",
    );
    expect(trechoTexto({ from: "2026-11-27", to: "2026-11-27", dias: 1 })).toBe(
      "27/11/2026 (1 dia)",
    );
  });
});
