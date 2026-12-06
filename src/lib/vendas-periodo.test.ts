import { describe, expect, it } from "vitest";
import { periodoInicialVendas, periodoMesAnterior, periodoMesAtual } from "./vendas-periodo";

describe("atalhos mensais da lista de vendas", () => {
  it("abre a lista de vendas com o mês atual aplicado", () => {
    expect(periodoInicialVendas(new Date(2026, 8, 2))).toEqual({
      de: "2026-09-01",
      ate: "2026-09-30",
    });
  });

  it("preenche o mês atual completo", () => {
    expect(periodoMesAtual(new Date(2026, 8, 2))).toEqual({
      de: "2026-09-01",
      ate: "2026-09-30",
    });
  });

  it("preenche o mês anterior completo inclusive na virada do ano", () => {
    expect(periodoMesAnterior(new Date(2026, 0, 10))).toEqual({
      de: "2025-12-01",
      ate: "2025-12-31",
    });
  });

  // A5-R-01: o mês vem da data civil de São Paulo, não do fuso do navegador/servidor.
  describe("fuso de São Paulo", () => {
    // 2026-10-01T02:00Z = 30/09/2026 23h em SP (UTC-3): ainda é setembro.
    const viradaMes = new Date("2026-10-01T02:00:00Z");
    // 2027-01-01T01:30Z = 31/12/2026 22h30 em SP: ainda é dezembro de 2026.
    const viradaAno = new Date("2027-01-01T01:30:00Z");

    it("mês atual na virada do mês usa setembro em SP", () => {
      expect(periodoMesAtual(viradaMes)).toEqual({ de: "2026-09-01", ate: "2026-09-30" });
      expect(periodoInicialVendas(viradaMes)).toEqual({ de: "2026-09-01", ate: "2026-09-30" });
    });

    it("mês anterior na virada do mês usa agosto em SP", () => {
      expect(periodoMesAnterior(viradaMes)).toEqual({ de: "2026-08-01", ate: "2026-08-31" });
    });

    it("virada do ano: mês atual dezembro/2026 e anterior novembro/2026 em SP", () => {
      expect(periodoMesAtual(viradaAno)).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
      expect(periodoMesAnterior(viradaAno)).toEqual({ de: "2026-11-01", ate: "2026-11-30" });
    });

    it("1º de janeiro em SP: anterior é dezembro do ano anterior", () => {
      // 2027-01-01T03:30Z = 01/01/2027 00h30 em SP.
      const inicioAno = new Date("2027-01-01T03:30:00Z");
      expect(periodoMesAtual(inicioAno)).toEqual({ de: "2027-01-01", ate: "2027-01-31" });
      expect(periodoMesAnterior(inicioAno)).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
    });

    it("fevereiro bissexto termina no dia 29", () => {
      expect(periodoMesAtual(new Date("2028-02-15T15:00:00Z"))).toEqual({
        de: "2028-02-01",
        ate: "2028-02-29",
      });
    });
  });
});
