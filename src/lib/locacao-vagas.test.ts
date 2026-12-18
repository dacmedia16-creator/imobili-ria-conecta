import { describe, expect, it } from "vitest";
import { camposDaParte, itensImovelDoLink } from "@/lib/locacao-links";
import { faltasContrato } from "@/lib/locacao-contrato";
import {
  contaPedeFoto,
  faltasFotoConta,
  faltasVaga,
  rotuloDoItem,
  temVaga,
  textoVagas,
} from "@/lib/locacao-vagas";

describe("vaga detalhada", () => {
  it("dado antigo (só texto livre) continua valendo no contrato", () => {
    expect(textoVagas({ imv_vagas: "duas vagas" })).toBe("duas vagas");
  });
  it("monta coberta/fixa/número", () => {
    expect(
      textoVagas({
        imv_vagas: "uma",
        imv_vaga_cobertura: "coberta",
        imv_vaga_uso: "fixa",
        imv_vaga_numero: "12",
      }),
    ).toBe("uma (Coberta, Fixa, nº 12)");
  });
  it("rotativa sem número não pede número", () => {
    const v = { imv_vagas: "uma", imv_vaga_cobertura: "descoberta", imv_vaga_uso: "rotativa" };
    expect(faltasVaga(v)).toEqual([]);
    expect(textoVagas(v)).toBe("uma (Descoberta, Rotativa)");
  });
  it("fixa sem número e vaga sem detalhe geram falta em linguagem simples", () => {
    expect(faltasVaga({ imv_vagas: "uma" })).toEqual([
      "informe se a vaga é coberta ou descoberta",
      "informe se a vaga é fixa ou rotativa",
    ]);
    expect(
      faltasVaga({ imv_vagas: "uma", imv_vaga_cobertura: "coberta", imv_vaga_uso: "fixa" }),
    ).toEqual(["informe o número da vaga"]);
  });
  it("sem vaga ou campo vazio não pede detalhe", () => {
    expect(temVaga({ imv_vagas: "não possui" })).toBe(false);
    expect(faltasVaga({ imv_vagas: "não possui" })).toEqual([]);
    expect(faltasVaga({})).toEqual([]);
  });
  it("entra nas faltas do contrato", () => {
    const f = faltasContrato("residencial", "fiador", { imv_vagas: "uma" });
    expect(f).toContain("informe se a vaga é coberta ou descoberta");
  });
});

describe("foto das contas", () => {
  it("pede foto só quando há código", () => {
    expect(contaPedeFoto("123456")).toBe(true);
    expect(contaPedeFoto("")).toBe(false);
    expect(contaPedeFoto("não possui")).toBe(false);
    expect(contaPedeFoto("Incluída no condomínio")).toBe(false);
  });
  it("faltas em linguagem simples e some ao anexar", () => {
    const v = { imv_energia: "111", imv_agua: "incluída no condomínio", imv_gas: "não possui" };
    expect(faltasFotoConta(v, [])).toEqual(["falta foto da conta de energia"]);
    expect(faltasFotoConta(v, ["Foto da conta de energia"])).toEqual([]);
  });
});

describe("matrícula e link do proprietário", () => {
  it("rótulo novo na tela; nome gravado do item não muda", () => {
    expect(rotuloDoItem("Matrícula atualizada do imóvel")).toBe(
      "Matrícula ou contrato de compra e venda do imóvel",
    );
    expect(rotuloDoItem("Outro item")).toBe("Outro item");
  });
  it("itens do link: foto só com código e boleto só em condomínio", () => {
    const itens = [
      { item: "Foto da conta de energia" },
      { item: "Foto da conta de água" },
      { item: "Boleto do condomínio" },
    ];
    const v = { imv_energia: "1", imv_agua: "não possui" };
    expect(itensImovelDoLink(itens, v, "condominio").map((x) => x.item)).toEqual([
      "Foto da conta de energia",
      "Boleto do condomínio",
    ]);
    expect(itensImovelDoLink(itens, v, "casa").map((x) => x.item)).toEqual([
      "Foto da conta de energia",
    ]);
  });
  it("seção do imóvel só no link do proprietário", () => {
    const chaves = (p: "proprietario" | "locatario" | "fiador") =>
      camposDaParte(p, {}).map((c) => c.k);
    expect(chaves("proprietario")).toContain("imv_vagas");
    expect(chaves("proprietario")).toContain("imv_vaga_cobertura");
    expect(chaves("locatario")).not.toContain("imv_vagas");
    expect(chaves("fiador")).not.toContain("imv_vagas");
  });
});
