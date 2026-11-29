import { describe, expect, it } from "vitest";
import { linhasCaptacao, linksCaptador, type CaptacaoMapaRow } from "@/lib/mapa-captacoes";
import { codigoExibicao, FILTROS_VAZIOS, filtrarCaptacoes } from "@/lib/mapa-captacoes-filtros";

// t_5b3078d4 (Denis 29/11): código do anúncio RE/MAX no lugar do nº interno, senão o nº interno.
const row = (p: Partial<CaptacaoMapaRow>): CaptacaoMapaRow => ({
  id: "c1",
  codigo: "D1E497B8",
  tipo_imovel: "casa",
  bairro: "Parque Campolim",
  cidade: "Sorocaba",
  captador: "Ana Corretora",
  geo_lat: -23.5,
  geo_lon: -47.4,
  detalhe: false,
  pode_abrir: false,
  endereco: null,
  status: null,
  signed_on: null,
  prazo_dias: null,
  estado: null,
  geo_key: null,
  captador_telefone: "(15) 99999-0001",
  ...p,
});

describe("código mostrado no mapa de captações", () => {
  it("com código RE/MAX: mostra o código do anúncio", () => {
    expect(codigoExibicao(row({ codigo_remax: "630591027-12" }))).toBe("630591027-12");
    expect(codigoExibicao(row({ codigo_remax: "  630591027-12 " }))).toBe("630591027-12");
  });

  it("sem código RE/MAX (ausente, null ou vazio): mantém o nº interno", () => {
    expect(codigoExibicao(row({}))).toBe("D1E497B8");
    expect(codigoExibicao(row({ codigo_remax: null }))).toBe("D1E497B8");
    expect(codigoExibicao(row({ codigo_remax: "   " }))).toBe("D1E497B8");
  });

  it("balão do pino usa o código RE/MAX; sem ele, o nº interno", () => {
    const hoje = "2026-11-29";
    expect(linhasCaptacao(row({ codigo_remax: "630591027-12" }), hoje)[0].text).toBe(
      "Captação 630591027-12 · casa",
    );
    expect(linhasCaptacao(row({}), hoje)[0].text).toBe("Captação D1E497B8 · casa");
  });

  it("WhatsApp do captador cita o mesmo código", () => {
    const com = linksCaptador(row({ codigo_remax: "630591027-12" }))[0].href ?? "";
    expect(decodeURIComponent(com)).toContain("Vi a captação 630591027-12 no mapa");
    const sem = linksCaptador(row({}))[0].href ?? "";
    expect(decodeURIComponent(sem)).toContain("Vi a captação D1E497B8 no mapa");
  });

  it("busca acha pelo código RE/MAX e continua achando pelo nº interno", () => {
    const rows = [
      row({ id: "a", codigo_remax: "630591027-12" }),
      row({ id: "b", codigo: "FFAA0011" }),
    ];
    const busca = (b: string) =>
      filtrarCaptacoes(rows, { ...FILTROS_VAZIOS, busca: b }).map((r) => r.id);
    expect(busca("630591027")).toEqual(["a"]);
    expect(busca("d1e497b8")).toEqual(["a"]);
    expect(busca("ffaa0011")).toEqual(["b"]);
  });
});
